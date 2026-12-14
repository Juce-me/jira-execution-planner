import * as React from 'react';
import { updateCapacity } from '../api/capacityApi.js';
import { buildCapacityPatch, classifyCapacityFailure, conflictMessage, fixedErrorMessage, parseCapacityDraft } from '../eng/teamCapacityRules.js';

// My Team's Jira capacity write (#311 edit actions, Task 6): the same mechanics as Planning's pencil for the selected Team's one
// exact capacity ticket. `open` freezes the ticket the editor was opened for; `save` revalidates that frozen target and the scope
// immediately before sending, never sends for another scope or a remapped ticket, and drops a result for another scope. An
// acknowledged number is `held` until a roster read that started after the acknowledgement shows the ticket again; a failed
// read leaves it visible with an explicit `recheck`. A response lost after dispatch is `uncertain`: nothing is sent again until
// the roster read shows what Jira holds. The stored-number branch is not here: it stays in `useMyTeamStoredCapacity`.
// A plain store over the one pinned `updateCapacity` call, so it is tested without React.
export function createCapacityWriteStore({ backendUrl = '' } = {}) {
    let state = { drafts: {}, held: null };
    let target = { kind: 'blocked', reason: 'loading' };
    let scopeKey = '';
    const listeners = new Set();
    let seq = 0;
    const emit = () => listeners.forEach((listener) => listener());
    const set = (patch) => { state = { ...state, ...patch }; emit(); };
    const setDraft = (key, draft) => {
        const drafts = { ...state.drafts };
        if (draft) drafts[key] = draft; else delete drafts[key];
        set({ drafts });
    };
    const draftOf = (key) => state.drafts[key] || null;

    async function save(text, { refreshRoster = () => {} } = {}) {
        const key = scopeKey;
        const draft = draftOf(key);
        if (!draft || draft.status === 'saving' || draft.status === 'checking') return null;
        const parsed = parseCapacityDraft(String(text ?? draft.text ?? ''));
        if (!parsed.valid) { setDraft(key, { ...draft, text: String(text ?? draft.text ?? ''), status: 'invalid', error: 'Enter a valid capacity of 0 or more.' }); return null; }
        if (draft.status === 'uncertain') return null; // only `recheck` settles an uncertain write
        const frozen = draft.frozen;
        // The ticket the draft was opened for must still be this scope's one exact ticket.
        if (target.kind !== 'jira' || target.issueKey !== frozen.issueKey) { setDraft(key, { ...draft, text: String(text ?? draft.text), status: 'targetChanged', error: 'This card now maps to a different Jira capacity ticket. Cancel and reopen the editor.' }); return null; }
        const mine = ++seq;
        setDraft(key, { ...draft, text: String(text ?? draft.text), status: 'saving', error: '', seq: mine });
        try {
            const result = await updateCapacity(backendUrl, frozen.issueKey, buildCapacityPatch({ ...frozen, capacity: parsed.value }), { featureName: 'my_team' });
            if (scopeKey !== key || draftOf(key)?.seq !== mine) return null; // another scope or a newer attempt owns the result
            const saved = typeof result?.capacity === 'number' && Number.isFinite(result.capacity) && result.capacity >= 0 ? result.capacity : parsed.value;
            set({ held: { scopeKey: key, issueKey: frozen.issueKey, value: saved, ackSeq: ++seq } });
            setDraft(key, null);
            refreshRoster();
            return saved;
        } catch (error) {
            if (scopeKey !== key || draftOf(key)?.seq !== mine) return null;
            const failure = classifyCapacityFailure(error);
            const current = draftOf(key);
            if (failure.isConflict) {
                // Jira's value (blank included) is the new baseline; the typed number is kept for a deliberate re-save.
                setDraft(key, { ...current, status: 'conflict', error: conflictMessage(failure.currentCapacity ?? null), frozen: { ...frozen, expectedCapacity: failure.currentCapacity === undefined ? frozen.expectedCapacity : failure.currentCapacity } });
            } else if (failure.isUnconfirmed) {
                setDraft(key, { ...current, status: 'uncertain', error: 'Jira may have received the change. Check Jira before saving again.' });
            } else {
                setDraft(key, { ...current, status: 'failed', error: failure.isAuth ? '' : fixedErrorMessage(error) });
            }
            return null;
        }
    }

    return {
        getSnapshot: () => state,
        subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
        // The current scope and its settled target; called every render so a remap is seen by `save`.
        bind(nextScopeKey, nextTarget) { scopeKey = nextScopeKey; target = nextTarget; },
        open() {
            if (target.kind !== 'jira' || !scopeKey) return;
            const existing = draftOf(scopeKey);
            if (existing && existing.status !== 'targetChanged') return;
            const held = state.held?.scopeKey === scopeKey && state.held.issueKey === target.issueKey ? state.held.value : null;
            const shown = held ?? target.expectedCapacity;
            setDraft(scopeKey, {
                open: true, status: 'open', error: '', text: shown === null || shown === undefined ? '' : String(shown),
                frozen: { issueKey: target.issueKey, expectedCapacity: target.expectedCapacity, sprintName: target.sprintName, teamName: target.teamName },
            });
        },
        change(text) { const draft = draftOf(scopeKey); if (draft && !['saving', 'checking'].includes(draft.status)) setDraft(scopeKey, { ...draft, text, status: draft.status === 'uncertain' ? 'uncertain' : 'open', error: draft.status === 'uncertain' ? draft.error : '' }); },
        discard() { setDraft(scopeKey, null); },
        save,
        // A roster read settles what Jira holds: a held value is spent by a read after its acknowledgement that shows the ticket;
        // an uncertain draft whose ticket now shows its typed number is done, otherwise Jira's number is the new baseline.
        settle({ issueKey, readAfter, value }) {
            const held = state.held;
            if (held && held.scopeKey === scopeKey && held.issueKey === issueKey && readAfter >= held.ackSeq) set({ held: null });
            const draft = draftOf(scopeKey);
            if (draft?.status === 'checking' && draft.frozen.issueKey === issueKey) {
                const parsed = parseCapacityDraft(String(draft.text));
                if (parsed.valid && parsed.value === value) setDraft(scopeKey, null);
                else setDraft(scopeKey, { ...draft, status: 'open', error: '', frozen: { ...draft.frozen, expectedCapacity: value ?? null } });
            }
        },
        // "Check Jira": read the roster again; the settle step decides.
        startRecheck(refreshRoster) {
            const draft = draftOf(scopeKey);
            if (draft?.status === 'uncertain') setDraft(scopeKey, { ...draft, status: 'checking', error: '' });
            refreshRoster();
        },
        nextSeq: () => ++seq,
    };
}

export function useMyTeamCapacityWrite({ target, scopeKey, backendUrl, roster }) {
    const storeRef = React.useRef(null);
    if (!storeRef.current) storeRef.current = createCapacityWriteStore({ backendUrl });
    const store = storeRef.current;
    store.bind(scopeKey || '', target);
    const state = React.useSyncExternalStore(store.subscribe, store.getSnapshot);
    const draft = scopeKey ? state.drafts[scopeKey] || null : null;
    const held = state.held && state.held.scopeKey === scopeKey ? state.held : null;
    const refreshRoster = () => roster?.retry?.();
    // A roster read that settled after the acknowledgement (or the recheck) shows what Jira holds for the held ticket.
    const readAt = roster?.updatedAt || 0;
    const rosterTicket = (roster?.payload?.candidates || []).find((item) => item.ticketKey === (held?.issueKey || draft?.frozen?.issueKey));
    const readSeqRef = React.useRef({ at: 0, seq: 0 });
    if (readAt && readAt !== readSeqRef.current.at) readSeqRef.current = { at: readAt, seq: store.nextSeq() };
    React.useEffect(() => {
        if (!rosterTicket || !readAt) return;
        store.settle({ issueKey: rosterTicket.ticketKey, readAfter: readSeqRef.current.seq, value: rosterTicket.capacity ?? null });
    }, [readAt, rosterTicket?.ticketKey, rosterTicket?.capacity]);
    return {
        draft, held,
        // A held value whose roster re-read failed stays visible and offers an explicit "Check Jira".
        heldNeedsCheck: Boolean(held) && Boolean(roster?.stale || roster?.error),
        open: () => store.open(), change: (text) => store.change(text), discard: () => store.discard(),
        save: (text) => store.save(text, { refreshRoster }), recheck: () => store.startRecheck(refreshRoster),
    };
}

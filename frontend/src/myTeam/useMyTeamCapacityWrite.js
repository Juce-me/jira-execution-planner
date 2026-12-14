import * as React from 'react';
import { updateCapacity } from '../api/capacityApi.js';
import { buildCapacityPatch, classifyCapacityFailure, conflictMessage, fixedErrorMessage, parseCapacityDraft } from '../eng/teamCapacityRules.js';

// My Team's Jira capacity write (#311 edit actions, Task 6): the same mechanics as Planning's pencil for the selected Team's one
// exact capacity ticket. `open` freezes the ticket the editor was opened for; `save` revalidates that frozen target and the scope
// immediately before sending and never sends for a remapped ticket. A result settles the draft that sent it (its scope key), so a
// Team switch while a save is open cannot leave that draft locked; what is shown follows the visible scope only.
// An acknowledged number is `held` until a forced roster read of that ticket succeeds (the read never comes from the server
// cache and its result is not kept while a newer read supersedes it); a failed read leaves the number visible with an explicit
// "Check again". A response lost after dispatch is `uncertain`: nothing is sent again until a roster read shows what Jira holds.
// The stored-number branch is not here: it stays in `useMyTeamStoredCapacity`. A plain store over the one pinned `updateCapacity`
// call, so it is tested without React.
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
    const heldIs = (held) => state.held && held && state.held.scopeKey === held.scopeKey && state.held.issueKey === held.issueKey;

    async function save(text) {
        const key = scopeKey;
        const draft = draftOf(key);
        if (!draft || draft.status === 'saving' || draft.status === 'checking') return null;
        if (draft.status === 'uncertain') return null; // only `recheck` settles an uncertain write, whatever is typed
        const typed = typeof text === 'string' || typeof text === 'number' ? String(text) : String(draft.text ?? '');
        const parsed = parseCapacityDraft(typed);
        if (!parsed.valid) { setDraft(key, { ...draft, text: typed, status: 'invalid', error: 'Enter a valid capacity of 0 or more.' }); return null; }
        const frozen = draft.frozen;
        if (parsed.value === frozen.expectedCapacity) { setDraft(key, null); return parsed.value; } // unchanged: nothing to write
        // The ticket the draft was opened for must still be this scope's one exact ticket.
        if (target.kind !== 'jira' || target.issueKey !== frozen.issueKey) { setDraft(key, { ...draft, text: typed, status: 'targetChanged', error: 'This card now maps to a different Jira capacity ticket. Cancel and reopen the editor.' }); return null; }
        const mine = ++seq;
        setDraft(key, { ...draft, text: typed, status: 'saving', error: '', seq: mine });
        try {
            const result = await updateCapacity(backendUrl, frozen.issueKey, buildCapacityPatch({ ...frozen, capacity: parsed.value }), { featureName: 'my_team' });
            if (draftOf(key)?.seq !== mine) return null; // a newer attempt or a discard owns the draft
            const saved = typeof result?.capacity === 'number' && Number.isFinite(result.capacity) && result.capacity >= 0 ? result.capacity : parsed.value;
            set({ held: { scopeKey: key, issueKey: frozen.issueKey, value: saved, phase: 'reading', verifying: false } });
            setDraft(key, null);
            return saved;
        } catch (error) {
            if (draftOf(key)?.seq !== mine) return null;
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
                frozen: { issueKey: target.issueKey, expectedCapacity: held ?? target.expectedCapacity, sprintName: target.sprintName, teamName: target.teamName },
            });
        },
        change(text) { const draft = draftOf(scopeKey); if (draft && !['saving', 'checking'].includes(draft.status)) setDraft(scopeKey, { ...draft, text, status: draft.status === 'uncertain' ? 'uncertain' : 'open', error: draft.status === 'uncertain' ? draft.error : '' }); },
        discard() { setDraft(scopeKey, null); },
        save,
        // The forced roster read that spends a held number: success shows Jira's own value; a failure keeps the number and offers
        // "Check again". `refresh()` resolves to the roster body that was applied, or null.
        verifyHeld(refresh) {
            const held = state.held;
            if (!held || held.phase !== 'reading' || held.verifying) return;
            set({ held: { ...held, verifying: true } });
            refresh().then((body) => {
                if (!heldIs(held)) return;
                if (body && body.ticketKey === held.issueKey) set({ held: null });
                else set({ held: { ...held, phase: 'check', verifying: false } });
            });
        },
        checkHeld() { const held = state.held; if (held?.phase === 'check') set({ held: { ...held, phase: 'reading', verifying: false } }); },
        // "Check Jira" for an uncertain write: read the roster again; what Jira holds decides.
        startRecheck(refresh) {
            const key = scopeKey;
            const draft = draftOf(key);
            if (draft?.status !== 'uncertain') return;
            setDraft(key, { ...draft, status: 'checking', error: '' });
            refresh().then((body) => {
                const current = draftOf(key);
                if (current?.status !== 'checking') return;
                if (!body || body.ticketKey !== current.frozen.issueKey) { setDraft(key, { ...current, status: 'uncertain', error: 'Jira could not be read. Check again.' }); return; }
                const value = typeof body.capacity === 'number' ? body.capacity : null;
                const typed = parseCapacityDraft(String(current.text));
                if (typed.valid && typed.value === value) setDraft(key, null);
                else setDraft(key, { ...current, status: 'open', error: '', frozen: { ...current.frozen, expectedCapacity: value } });
            });
        },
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
    const refreshRoster = () => (roster?.refresh ? roster.refresh() : Promise.resolve(null));
    // An acknowledged number of this scope is read back once, past the server cache; a lost read is retried only on request.
    React.useEffect(() => {
        if (held?.phase === 'reading' && !held.verifying) store.verifyHeld(refreshRoster);
    }, [held?.phase, held?.verifying, held?.issueKey]);
    return {
        draft, held,
        // A held value whose read-back failed stays visible and offers an explicit "Check again".
        heldNeedsCheck: held?.phase === 'check',
        open: () => store.open(), change: (text) => store.change(text), discard: () => store.discard(),
        save: (text) => store.save(text), recheck: () => store.startRecheck(refreshRoster), checkHeld: () => store.checkHeld(),
    };
}

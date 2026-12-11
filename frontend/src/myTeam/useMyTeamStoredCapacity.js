import * as React from 'react';
import { readPlannedNumbers, saveAssigneeCapacity } from '../api/assigneeCapacityApi.js';
import { isAuthenticationRequiredError } from '../api/authRequired.js';
import { useMyTeamReadTrigger } from './useMyTeamTasks.js';
import { effectivePlanned, plannedNumber } from '../eng/planningAssigneeCapacityModel.js';

// My Team's stored Team capacity number (#311 Task 4, spec section 8; call site pinned in docs/design-system.md as
// `storedCapacity`). Application storage only: one read (`planned/read`, `{teamIds: [team]}`) and one planned-only save through
// the plain functions of `assigneeCapacityApi.js` under the signed-in user's own session and CSRF; never Planning's controller,
// the Jira capacity adapter, its mirror or reconcile, the previous-Sprint prefill or the per-person document read.
// Drafts live per (Sprint, Team) for the session and are never saved implicitly. A save completes under its own scope, and
// an acknowledgement updates only that scope. An unconfirmed PATCH re-reads and compares the Team's OWN planned value and
// source with the draft; an equal inherited number or the Team in `failedTeamIds` proves nothing.

const NUMBER = /^(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,2})?$/;
export const storedScopeKey = (scope) => JSON.stringify([String(scope?.sprintId ?? ''), String(scope?.teamId ?? '')]);

const defaultTransport = {
    read: (backendUrl, scope, options) => readPlannedNumbers(backendUrl, scope.sprintId, [scope.teamId], options),
    save: (backendUrl, scope, body) => saveAssigneeCapacity(backendUrl, scope.sprintId, body, {}),
};

// The body for a typed text: '' clears (no `source`), a number string sets it; null when the text is not a valid number.
export function plannedBody(teamId, text) {
    const value = String(text ?? '').trim();
    if (value === '') return { teamId, changes: [], planned: { value: null } };
    if (!NUMBER.test(value) || Number(value) > 10000) return null;
    return { teamId, changes: [], planned: { value, source: 'user' } };
}

const ownMatches = (document, planned) => {
    if (!document || !(document.revision > 0)) return false;
    const own = document.planned;
    if (planned.value === null) return own === null || own === undefined || own.value === null;
    return Boolean(own) && Number(own.value) === Number(planned.value) && own.source === planned.source;
};

// Nothing to send: the text is the number the editor opened on (numerically), or a clear when the Team has no own number
// (a clear there would only materialize the Sprint and end its inheritance). A resend after an unconfirmed save is never a no-op.
function isNoop(document, draft, body) {
    if (draft.resend) return false;
    const ownValue = document?.revision > 0 ? plannedNumber(document.planned) : null;
    if (body.planned.value === null) return ownValue === null;
    const initial = String(draft.initial ?? '').trim();
    return initial !== '' && Number(initial) === Number(body.planned.value);
}

export function createStoredCapacityStore({ backendUrl, transport = defaultTransport }) {
    let state = { docs: {}, drafts: {} };
    const listeners = new Set();
    const readSeq = {};
    const set = (update) => { state = update(state); listeners.forEach((listener) => listener()); };
    const setDoc = (key, doc) => set((previous) => ({ ...previous, docs: { ...previous.docs, [key]: doc } }));
    const setDraft = (key, draft) => set((previous) => {
        const drafts = { ...previous.drafts };
        if (draft) drafts[key] = draft; else delete drafts[key];
        return { ...previous, drafts };
    });
    const accept = (key, document, capabilities) => {
        const held = state.docs[key];
        // Same-scope revisions order the replies: an older document never replaces a newer one.
        if (held?.document && document && held.document.revision > document.revision) return;
        setDoc(key, { status: 'ready', document, capabilities: capabilities ?? held?.capabilities ?? null, canRead: capabilities ? capabilities.canRead !== false : held?.canRead ?? true, error: null });
    };

    async function fetchDocument(scope) {
        const result = await transport.read(backendUrl, scope, {});
        const teamId = String(scope.teamId);
        const failed = (result?.failedTeamIds || []).map(String).includes(teamId);
        return { failed, capabilities: result?.capabilities || null, document: failed ? null : (result?.byTeam?.[teamId] || null) };
    }

    async function read(scope, { force = false } = {}) {
        const key = storedScopeKey(scope);
        if (!force && state.docs[key] && state.docs[key].status !== 'error') return;
        const seq = (readSeq[key] || 0) + 1;
        readSeq[key] = seq;
        const held = state.docs[key];
        setDoc(key, held?.document || held?.status === 'ready' ? { ...held, refreshing: true } : { status: 'loading', document: null, capabilities: null, canRead: null, error: null });
        try {
            const { failed, capabilities, document } = await fetchDocument(scope);
            if (failed) {
                if (readSeq[key] === seq) setDoc(key, { ...(state.docs[key] || {}), status: state.docs[key]?.document ? 'ready' : 'error', refreshing: false, error: { code: 'failed_team' } });
                return;
            }
            if (capabilities && capabilities.canRead === false) {
                setDoc(key, { status: 'ready', document: null, capabilities, canRead: false, error: null });
                return;
            }
            accept(key, document || { revision: 0, planned: null, inherited: null }, capabilities);
        } catch (error) {
            if (isAuthenticationRequiredError(error)) throw error;
            if (readSeq[key] !== seq) return;
            const current = state.docs[key];
            // A failed refresh keeps held data; a first failure is the block's error with Retry.
            setDoc(key, current?.document ? { ...current, refreshing: false, stale: true } : { status: 'error', document: null, capabilities: null, canRead: null, error: { code: error?.code || 'network', status: error?.status || 0 } });
        }
    }

    // The editor opens on the number the block shows (mock cap-editor-open): the own number, else the inherited one, else the
    // ticket-only value the caller passes. `initial` remembers it, so saving it unchanged is a no-op close.
    const open = (scope, ticketValue = null) => {
        const key = storedScopeKey(scope);
        const held = state.drafts[key];
        if (held) { setDraft(key, { ...held, open: true }); return; }
        const document = state.docs[key]?.document;
        const effective = document ? plannedNumber(effectivePlanned(document)) : null;
        const seed = effective ?? (typeof ticketValue === 'number' && Number.isFinite(ticketValue) ? ticketValue : null);
        const text = seed === null ? '' : String(seed);
        setDraft(key, { text, initial: text, status: 'editing', open: true, error: null, resend: false });
    };
    const change = (scope, text) => {
        const key = storedScopeKey(scope);
        const held = state.drafts[key] || { open: true };
        setDraft(key, { ...held, text: String(text ?? ''), status: 'editing', error: null, resend: false });
    };
    // Escape and Discard drop the draft for that scope.
    const discard = (scope) => setDraft(storedScopeKey(scope), null);

    async function save(scope) {
        const key = storedScopeKey(scope);
        const draft = state.drafts[key];
        if (!draft || draft.status === 'saving') return;
        const body = plannedBody(String(scope.teamId), draft.text);
        if (!body) { setDraft(key, { ...draft, status: 'invalid', error: { code: 'invalid' } }); return; }
        if (isNoop(state.docs[key]?.document, draft, body)) { setDraft(key, null); return; }
        setDraft(key, { ...draft, status: 'saving', error: null, resend: false });
        try {
            const response = await transport.save(backendUrl, scope, body);
            if (response && typeof response === 'object') accept(key, { revision: response.revision, planned: response.planned ?? null, inherited: response.inherited ?? null }, response.capabilities);
            else await read(scope, { force: true }); // no document in the answer: show what was stored, not the old number
            setDraft(key, null);
        } catch (error) {
            if (isAuthenticationRequiredError(error)) throw error;
            if (!error?.unconfirmed) {
                setDraft(key, { ...(state.drafts[key] || draft), status: 'failed', error: { code: error?.code || 'failed', status: error?.status || 0 } });
                return;
            }
            setDraft(key, { ...(state.drafts[key] || draft), status: 'checking', error: null });
            await confirm(scope, body.planned);
        }
    }

    async function confirm(scope, planned) {
        const key = storedScopeKey(scope);
        try {
            const { failed, capabilities, document } = await fetchDocument(scope);
            if (!failed && ownMatches(document, planned)) {
                accept(key, document, capabilities);
                setDraft(key, null);
                return;
            }
            if (!failed && document) accept(key, document, capabilities);
            setDraft(key, { ...(state.drafts[key] || {}), status: 'uncertain', resend: true, error: null });
        } catch (error) {
            if (isAuthenticationRequiredError(error)) throw error;
            setDraft(key, { ...(state.drafts[key] || {}), status: 'uncertain', resend: true, error: null });
        }
    }

    const checkAgain = (scope) => {
        const draft = state.drafts[storedScopeKey(scope)];
        const body = draft ? plannedBody(String(scope.teamId), draft.text) : null;
        return body ? confirm(scope, body.planned) : Promise.resolve();
    };

    return {
        getSnapshot: () => state,
        subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
        read, open, change, discard, save, retry: save, checkAgain,
    };
}

// The hook: one store per mounted shell (above the mode view, so drafts survive leaving My Team). It reads the scope's number
// once when the id-bound gate admits it, then as `useMyTeamReadTrigger` says (explicit Refresh, idle return).
export function useMyTeamStoredCapacity({ backendUrl, enabled, context, read, teams }) {
    const storeRef = React.useRef(null);
    if (!storeRef.current) storeRef.current = createStoredCapacityStore({ backendUrl });
    const store = storeRef.current;
    const snapshot = React.useSyncExternalStore(store.subscribe, store.getSnapshot);
    const scope = enabled && context?.sprintId && context?.teamId ? { sprintId: context.sprintId, teamId: context.teamId } : null;
    const key = scope ? storedScopeKey(scope) : '';
    useMyTeamReadTrigger({ key, read, teams, run: (refresh) => store.read(scope, { force: refresh || Boolean(snapshot.docs[key]) }).catch(() => {}) });
    const bound = (method) => (...args) => (scope ? Promise.resolve(store[method](scope, ...args)).catch(() => {}) : undefined);
    return {
        scope,
        doc: key ? snapshot.docs[key] || { status: 'loading', document: null, capabilities: null, canRead: null } : null,
        draft: key ? snapshot.drafts[key] || null : null,
        retryRead: () => (scope ? store.read(scope, { force: true }).catch(() => {}) : undefined),
        open: bound('open'), change: bound('change'), discard: bound('discard'), save: bound('save'), retry: bound('retry'), checkAgain: bound('checkAgain'),
    };
}

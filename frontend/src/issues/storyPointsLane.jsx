import * as React from 'react';
import { parseStoryPointsDraft } from '../eng/engIssueFieldEditUtils.js';

// The visible feedback lane of an alert-row Story Points editor (#311 Task 6, spec section 7): what the lane says and the one
// or two deliberate actions it offers. Nothing here retries, reloads or checks on its own: a stale conflict offers Retry with
// the newly confirmed base (or Reload when Jira sent no value) and Discard, an unknown outcome offers Check Jira, a definite
// rejection keeps the draft with its error (Enter sends the corrected value; 429 names the wait and offers Retry), and a
// closed row that still holds a draft says so. `scoped` is a My Team editor whose draft the controller keeps; an unscoped
// (Catch Up) editor has no stored draft, so it offers only Reload and Check Jira.
const UNKNOWN = 'Jira may have received the change. Check Jira before submitting again.';
const shown = value => (typeof value === 'number' && Number.isFinite(value) ? String(value) : 'empty');
const parsedOf = text => {
    const parsed = parseStoryPointsDraft(String(text ?? ''));
    return parsed.valid ? parsed.value : undefined;
};

export function storyPointsLane({ fieldEdits, active, draft = null, scoped = false }) {
    if (!fieldEdits) return { error: '', statusMessage: '', actions: null, hold: false };
    const status = active ? fieldEdits.status : '';
    // A failed, stale or unknown write keeps the editor open on blur (`holdOnBlur`); a refusal to open (`rejected`) does not.
    const hold = ['draft', 'conflict', 'unknown'].includes(status);
    const action = (label, onClick) => (
        <button key={label} type="button" className="alert-action" onMouseDown={event => event.preventDefault()} onClick={onClick}>{label}</button>
    );
    const discard = scoped && draft ? action('Discard', () => { fieldEdits.discardDraft(); fieldEdits.closeEditor('escape'); }) : null;
    // A confirmed Retry closes its own editor the way Enter does (`saved`), never one opened meanwhile; a refused one leaves
    // the lane with its new state.
    const retryWith = text => action('Retry', async () => {
        const editorId = fieldEdits.activeEditor?.id;
        if (await fieldEdits.retryDraft(parsedOf(text))) fieldEdits.closeEditor('saved', editorId);
    });
    if (status === 'unknown') {
        return { error: fieldEdits.errorMessage || UNKNOWN, statusMessage: '', actions: action('Check Jira', () => fieldEdits.checkJira()), hold };
    }
    if (status === 'conflict') {
        const conflict = draft?.conflict || null;
        if (conflict) {
            return {
                error: `Changed in Jira to ${shown(conflict.currentValue)}.`, statusMessage: '',
                actions: <>{retryWith(draft.text)}{discard}</>, hold,
            };
        }
        return { error: fieldEdits.errorMessage, statusMessage: '', actions: <>{action('Reload', () => fieldEdits.reload())}{discard}</>, hold };
    }
    if (status === 'draft' || status === 'rejected') {
        const wait = Number.isFinite(fieldEdits.retryAfterSeconds) ? fieldEdits.retryAfterSeconds : null;
        const retry = scoped && draft && status === 'draft' ? retryWith(draft.text) : null;
        return {
            error: wait !== null ? `Jira is limiting requests. Wait ${wait} s, then Retry.` : fieldEdits.errorMessage,
            statusMessage: '', actions: <>{retry}{discard}</>, hold,
        };
    }
    if (!active && draft) {
        // A closed row keeps its draft (leaving My Team, a refresh, a collapse); focusing the input reopens it with its state.
        if (draft.status === 'dirty') return { error: '', statusMessage: 'Story Points draft not saved.', actions: null, hold: false };
        const error = draft.status === 'conflict' ? (draft.conflict ? `Changed in Jira to ${shown(draft.conflict.currentValue)}.` : 'Changed in Jira.')
            : draft.status === 'unknown' ? UNKNOWN : draft.status === 'saving' ? '' : 'Story Points not saved.';
        return { error, statusMessage: draft.status === 'saving' ? 'Saving Story Points.' : '', actions: null, hold: false };
    }
    return { error: '', statusMessage: '', actions: null, hold: false };
}

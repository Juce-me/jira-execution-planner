import * as React from 'react';
import IconButton from '../ui/IconButton.jsx';

// My Team's inline capacity editor (#311 Tasks 4 and 6). Presentational: it receives one editor model (`edit` on the shell's capacity
// model: the Jira ticket write or the stored number) and imports no API; the input sits in the capacity total's slot. Same pencil look as Planning's card
// (`team-capacity-*` classes reused as they are). Enter saves, Escape cancels, an empty field clears the number.

export function PencilIcon() {
    return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
            <path d="m15 5 4 4" />
        </svg>
    );
}

const CheckIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 6 9 17l-5-5" /></svg>;
const CloseIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>;

const STORE_NAME = { jira: 'Jira', stored: 'the database' };

export function statusLine(draft, branch) {
    const number = String(draft.text || '').trim() || 'none';
    const where = STORE_NAME[branch] || STORE_NAME.stored;
    if (draft.status === 'saving') return { role: 'status', text: 'Saving…', actions: [] };
    if (draft.status === 'checking') return { role: 'status', text: `The save may not have reached ${where}. Reading your number back…`, actions: [] };
    if (draft.status === 'uncertain') return { role: 'alert', text: draft.error || `The save may not have reached ${where}.`, actions: branch === 'jira' ? ['check', 'discard'] : ['resend', 'check', 'discard'] };
    if (draft.status === 'targetChanged') return { role: 'alert', text: draft.error, actions: ['discard'] };
    if (draft.status === 'conflict') return { role: 'alert', text: draft.error, actions: ['retry', 'discard'] };
    if (draft.status === 'failed') return { role: 'alert', text: (branch === 'jira' && draft.error) || `Could not save: ${where} refused the change. Your number ${number} is kept.`, actions: ['retry', 'discard'] };
    if (draft.status === 'invalid') return { role: 'alert', text: branch === 'jira' ? draft.error || 'Enter a number of 0 or more.' : 'Enter a number from 0 to 10000 with at most two decimals, or leave it empty to clear.', actions: [] };
    return null;
}

// The input and its save/cancel icons, in place of the capacity number.
export function CapacityTotalEditor({ inputRef, teamName, branch, draft, onChange, onSave, onCancel }) {
    const busy = draft.status === 'saving' || draft.status === 'checking' || draft.status === 'targetChanged';
    React.useEffect(() => { if (draft.open) inputRef.current?.focus(); }, [draft.open]);
    const suffix = branch === 'jira' ? '' : ' (not in Jira)';
    return (
        <form
            className="team-capacity-editor my-team-capacity-editor"
            aria-busy={busy}
            onSubmit={(event) => { event.preventDefault(); onSave(); }}
            onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onCancel(); } }}
        >
            <input
                ref={inputRef}
                className="team-capacity-input"
                type="number"
                min="0"
                step="any"
                value={draft.text}
                disabled={busy}
                onChange={(event) => onChange(event.target.value)}
                aria-label={`${teamName || 'Team'} team capacity${suffix}`}
            />
            <IconButton variant="secondary compact" className="team-capacity-editor-action" size="sm" type="submit" disabled={busy}
                aria-label={`Save team capacity${suffix}`} title={`Save team capacity${suffix}`}>
                <CheckIcon />
            </IconButton>
            <IconButton variant="secondary compact" className="team-capacity-editor-action" size="sm" type="button" disabled={busy} onClick={onCancel}
                aria-label="Cancel capacity edit" title="Cancel capacity edit">
                <CloseIcon />
            </IconButton>
        </form>
    );
}

export default function CapacityStatusLine({ draft, branch, firstSaveNote, onRetry, onCheckAgain, onDiscard }) {
    const line = draft ? statusLine(draft, branch) : null;
    const action = (kind) => {
        const [label, onClick] = { retry: ['Retry', onRetry], resend: ['Retry', onRetry], check: ['Check again', onCheckAgain], discard: ['Discard', onDiscard] }[kind];
        return <button key={kind} type="button" className="alert-action" onClick={onClick}>{label}</button>;
    };
    if (draft?.open && firstSaveNote && !line) return <div className="my-team-capacity-error is-quiet">{firstSaveNote}</div>;
    if (!line) return null;
    return (
        <div className={`my-team-capacity-error${line.role === 'status' ? ' is-quiet' : ''}`} role={line.role}>
            {line.text} {line.actions.map(action)}
        </div>
    );
}

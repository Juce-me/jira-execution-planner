import * as React from 'react';
import IconButton from '../ui/IconButton.jsx';

// My Team's number-only stored-capacity editor (#311 Task 4, spec section 8; approved mock cap-editor-*). Presentational: it
// receives the draft and handlers from `useMyTeamStoredCapacity` and imports no API. Same pencil look as Planning's card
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

function statusLine(draft) {
    const number = String(draft.text || '').trim() || 'none';
    if (draft.status === 'saving') return { role: 'status', text: 'Saving…', actions: [] };
    if (draft.status === 'checking') return { role: 'status', text: 'The save may not have reached the database. Reading your number back…', actions: [] };
    if (draft.status === 'uncertain') return { role: 'alert', text: 'The save may not have reached the database.', actions: ['resend', 'check', 'discard'] };
    if (draft.status === 'failed') return { role: 'alert', text: `Could not save: the database refused the change. Your number ${number} is kept.`, actions: ['retry', 'discard'] };
    if (draft.status === 'invalid') return { role: 'alert', text: 'Enter a number from 0 to 10000 with at most two decimals, or leave it empty to clear.', actions: [] };
    return null;
}

export default function StoredCapacityEditor({ inputRef: sharedRef = null, teamName, draft, context, firstSaveNote, onChange, onSave, onCancel, onRetry, onCheckAgain, onDiscard }) {
    const ownRef = React.useRef(null);
    const inputRef = sharedRef || ownRef;
    const busy = draft.status === 'saving' || draft.status === 'checking';
    React.useEffect(() => { if (draft.open) inputRef.current?.focus(); }, [draft.open]);
    const line = statusLine(draft);
    const action = (kind) => {
        const [label, onClick] = { retry: ['Retry', onRetry], resend: ['Retry', onRetry], check: ['Check again', onCheckAgain], discard: ['Discard', onDiscard] }[kind];
        return <button key={kind} type="button" className="alert-action" onClick={onClick}>{label}</button>;
    };
    return (
        <>
            {draft.open && (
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
                        aria-label={`${teamName || 'Team'} team capacity (not in Jira)`}
                    />
                    <IconButton variant="secondary compact" className="team-capacity-editor-action" size="md" type="submit" disabled={busy}
                        aria-label="Save team capacity (not in Jira)" title="Save team capacity (not in Jira)">
                        <CheckIcon />
                    </IconButton>
                    <IconButton variant="secondary compact" className="team-capacity-editor-action" size="md" type="button" disabled={busy} onClick={onCancel}
                        aria-label="Cancel capacity edit" title="Cancel capacity edit">
                        <CloseIcon />
                    </IconButton>
                    <span className="my-team-capacity-editor-context">{context}</span>
                </form>
            )}
            {draft.open && firstSaveNote && !line && <div className="my-team-capacity-error is-quiet">{firstSaveNote}</div>}
            {line && (
                <div className={`my-team-capacity-error${line.role === 'status' ? ' is-quiet' : ''}`} role={line.role}>
                    {line.text} {line.actions.map(action)}
                </div>
            )}
        </>
    );
}

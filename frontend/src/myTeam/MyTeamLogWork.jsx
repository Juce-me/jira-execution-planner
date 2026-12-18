import * as React from 'react';
import PlanningPopover from '../eng/PlanningPopover.jsx';
import { createMyTeamWorklog } from '../api/myTeamApi.js';
import { reportWorkContextStale } from '../workStructure/requestContext.js';
import { localDate, workStarted, workSeconds, formatLoggedPoints, SECONDS_PER_SP } from './myTeamWorklogs.js';

export default function MyTeamLogWork({ issueKey, issueId, worklogs }) {
    const [draft, setDraft] = React.useState(null);
    const [duration, setDuration] = React.useState('');
    const [date, setDate] = React.useState('');
    const [error, setError] = React.useState('');
    const activeDraft = React.useRef(null);
    React.useLayoutEffect(() => {
        activeDraft.current = draft;
        return () => { activeDraft.current = null; };
    }, [draft]);
    const close = () => { activeDraft.current = null; setDraft(null); };
    const scope = worklogs?.scope;
    const proof = worklogs?.data?.writeContext;
    React.useEffect(() => { setDraft(null); }, [scope, proof, issueKey, issueId]);
    if (!proof || !scope?.key || !/^[1-9]\d*$/.test(issueId)) return null;
    const seconds = workSeconds(duration);
    function open() {
        setError('');
        setDuration('');
        setDate(localDate());
        setDraft({ ...scope, scope, issueKey, issueId, writeContext: proof });
    }

    async function onSubmit(event) {
        event.preventDefault();
        if (!seconds) return setError('Enter whole minutes, a duration like 1d 4h, or a value like 0.5SP.');
        const started = workStarted(date, worklogs.data);
        if (!started) return setError('Choose a date in this quarter.');
        const entry = { timeSpentSeconds: seconds, started };
        const admitted = worklogs.begin(draft);
        if (!admitted) return;
        // The disabled Save button loses focus. Keep Escape routed to the open dialog.
        event.currentTarget.closest('[role="dialog"]')?.focus({ preventScroll: true });
        let dispatched = false;
        const onDispatch = () => { dispatched = true; };
        const shouldSend = () => activeDraft.current === draft && admitted();
        let result = null;
        let retrySeconds = 0;
        try {
            const response = await createMyTeamWorklog(draft.backendUrl, draft.issueKey, draft, entry, shouldSend, onDispatch);
            if (!response) return;
            const body = await response.json().catch(() => null);
            if (response.status === 201 && body?.key === draft.issueKey && body.worklogId
                && (body.inRoster === false || (body.inRoster === true && body.receipt))) {
                result = body;
            } else if (response.status === 429) {
                retrySeconds = Number(response.headers.get('Retry-After')) || 8;
                setError('Jira is busy. Wait before saving again.');
            } else if (response.status === 503 && body?.status === 'error' && body.error) {
                setError('Work was not sent. Refresh My Team or try again later.');
            } else if (response.status === 409) {
                if (body?.error === 'configuration_scope_changed') reportWorkContextStale();
                setError('This ticket or scope changed. Refresh and check it before saving.');
            } else if ([400, 422].includes(response.status)) {
                setError('Check the time and date and try again.');
            } else if ([401, 403, 404].includes(response.status)) {
                setError('You cannot log work on this ticket. Check Jira access and time tracking.');
            } else {
                result = { unknown: true, dateChanged: body?.error === 'worklog_date_changed' };
            }
        } catch {
            if (dispatched) result = { unknown: true };
            else setError('Work was not sent. Check your connection and try again.');
        } finally {
            worklogs.finish(draft, result, retrySeconds);
            if (result) close();
        }
    }

    const disabled = !worklogs.ready || worklogs.busy;
    return <PlanningPopover open={draft?.scope === scope && draft.issueKey === issueKey && draft.issueId === issueId && draft.writeContext === proof}
        label={`Log work on ${issueKey}`} onClose={close} error={error}
        trigger={<button type="button" className="planning-action-button" data-log-work={issueKey} disabled={disabled} onClick={open}>Log work</button>}>
        <form data-worklog-form onSubmit={onSubmit}>
            <strong>Log work · {issueKey}</strong>
            <span>{worklogs.viewer}{worklogs.viewer !== 'You' && ' (you)'}</span>
            <label>Time spent
                <input className="planning-review-column-name" data-autofocus required maxLength={40} autoComplete="off" disabled={worklogs.busy}
                    placeholder="2d, 1w, 40h, 30m or 3SP" value={duration} onChange={event => { setDuration(event.target.value); setError(''); }} />
            </label>
            {seconds && <output>{formatLoggedPoints(seconds / SECONDS_PER_SP)} SP</output>}
            <label>Date
                <input className="planning-review-column-name" type="date" required disabled={worklogs.busy} value={date} onChange={event => { setDate(event.target.value); setError(''); }} />
            </label>
            <div className="planning-actions">
                <button type="button" className="planning-action-button" data-review-popover-close disabled={worklogs.busy}>Cancel</button>
                <button type="submit" className="planning-action-button" disabled={disabled}>{worklogs.busy ? 'Saving…' : 'Save'}</button>
            </div>
        </form>
    </PlanningPopover>;
}

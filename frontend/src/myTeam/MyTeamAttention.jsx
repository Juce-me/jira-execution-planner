import * as React from 'react';
import LoadingRows from '../ui/LoadingRows.jsx';
import PersonAvatar from '../ui/PersonAvatar.jsx';
import TrackedExternalLink from '../components/TrackedExternalLink.jsx';
import { buildJiraBrowseLinkAnalytics, buildJiraCreateLinkAnalytics } from '../analytics/externalLinks.js';
import { initialsOf, tintOf } from './myTeamPeople.js';
import { attentionCheckedAt, attentionTitle, cohortNote, epicsRequiredNote, splitAttentionRows } from './attentionView.js';
import { trackAttentionShowMore } from './attentionActions.js';
import EpicHeaderValueReadout from '../eng/EpicHeaderValueReadout.jsx';
import StoryPointsEditor from '../issues/StoryPointsEditor.jsx';
import { storyPointsLane } from '../issues/storyPointsLane.jsx';
import { myTeamDraftKey } from '../eng/issueFieldDraftKeys.js';
import { parseStoryPointsDraft } from '../eng/engIssueFieldEditUtils.js';

// My Team "Needs your attention" (#311 Task 5d-2, spec sections 7 and 12; approved mock 04-attention). A flat list inside the
// existing alert frame (`alerts-panel-shell`, toolbar with the `alerts-panel-summary-pill total` count) under plain category
// headings that carry the verb once (`alert-section-title`); each row is the plain `alert-story` composition (title link, the
// one action as `alert-action`, dismiss as `task-remove alert-remove`) with no verb pill and no secondary action. Four rows,
// then the `sprint-dropdown-toggle` "Show N more", which stays after row four when expanded. Categories fail independently:
// a failed or held Epics Required read keeps the cohort rows, and a failed cohort keeps the Epics Required rows.

const BROWSE_EPIC = buildJiraBrowseLinkAnalytics({ issueKind: 'epic', sourceSurface: 'my_team' });
const BROWSE_INITIATIVE = buildJiraBrowseLinkAnalytics({ issueKind: 'initiative', sourceSurface: 'my_team' });
const CREATE_EPIC = buildJiraCreateLinkAnalytics({ issueKind: 'epic', sourceSurface: 'my_team' });
const clock = (time) => { const date = new Date(time); return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`; };
// Typed back to the value Jira holds (the editor's own `unchanged` rule): no draft is kept for it.
const sameAsShown = (text, metadata) => {
    const parsed = parseStoryPointsDraft(String(text ?? ''));
    return parsed.valid && typeof metadata?.currentValue === 'number' && parsed.value === metadata.currentValue;
};
const browse = (jiraUrl, key) => (jiraUrl && key ? `${String(jiraUrl).replace(/\/+$/, '')}/browse/${encodeURIComponent(key)}` : '');

function Avatar({ person }) {
    if (!person?.accountId) return null;
    const name = person.displayName || '';
    return (
        <span className="my-team-avatar" data-tint={tintOf(person.accountId)} title={name || undefined} role={name ? 'img' : undefined} aria-label={name || undefined}>
            <PersonAvatar avatarUrl={person.avatarUrl} size={20}>{initialsOf(name)}</PersonAvatar>
        </span>
    );
}

function RowAction({ item, model }) {
    const { action } = item;
    if (action.type === 'create_in_jira') {
        return <TrackedExternalLink className="alert-action" href={action.url} target="_blank" rel="noopener noreferrer" analyticsMeta={CREATE_EPIC}>Create in Jira →</TrackedExternalLink>;
    }
    if (action.type === 'open_initiative') {
        return action.url ? <TrackedExternalLink className="alert-action" href={action.url} target="_blank" rel="noopener noreferrer" analyticsMeta={BROWSE_INITIATIVE}>Open {model.names?.parent || 'Initiative'} →</TrackedExternalLink> : null;
    }
    if (action.type === 'reveal_in_catch_up' || action.type === 'edit_story_points') {
        // Decided up front: a Story Catch Up cannot show (the saved Teams leave the Team out, or Catch Up's loaded scope does
        // not hold it) gets a plain Jira link, never a reveal that could only fail.
        if (!model.canReveal?.(action.issueKey)) {
            const url = action.fallbackUrl || browse(model.jiraUrl, action.issueKey);
            return url ? <TrackedExternalLink className="alert-action" href={url} target="_blank" rel="noopener noreferrer" analyticsMeta={BROWSE_EPIC}>Open in Jira →</TrackedExternalLink> : null;
        }
        return (
            <button type="button" className="alert-action" onClick={() => model.onReveal?.(action.issueKey, { editStoryPoints: action.type === 'edit_story_points' })}>
                Open in Catch Up →
            </button>
        );
    }
    if (action.type === 'open_in_jira') {
        return action.url ? <TrackedExternalLink className="alert-action" href={action.url} target="_blank" rel="noopener noreferrer" analyticsMeta={BROWSE_EPIC}>Open in Jira →</TrackedExternalLink> : null;
    }
    if (action.type === 'focus_capacity_editor') {
        return (
            <button type="button" className="alert-action" onClick={model.setCapacity} disabled={!model.canSetCapacity}
                title={model.canSetCapacity ? undefined : 'Saving the Team capacity is unavailable'}>
                Set capacity →
            </button>
        );
    }
    return null;
}

// A Missing Story Points row holding a draft, a write or the open editor keeps it: neither dismissal nor Show less drops it.
export const rowHoldsEdit = (item, model) => item.source === 'missing_story_points' && Boolean(model.storyPoints?.heldKeys?.has(item.key));

function Row({ item, model }) {
    const key = item.source === 'set_team_capacity' ? model.sprintValue : item.key;
    const url = item.source === 'set_team_capacity' ? '' : browse(model.jiraUrl, item.key);
    const title = <><span className="epic-key">{key}</span>{' '}{item.source === 'epics_required' && model.renderPriorityIcon ? <>{model.renderPriorityIcon(item.priority, item.key)}{' '}</> : null}{item.summary}</>;
    const holds = rowHoldsEdit(item, model);
    const dismiss = () => {
        if (holds) return;
        if (item.source === 'epics_required' || item.source === 'set_team_capacity') model.onDismissComposite?.(item.identity);
        else model.onDismissIssue?.(item.key);
    };
    // Fill info · Missing Story Points edits in place (host `my_team_attention`, the row's frozen admitted scope); one issue
    // key has one open editor, matched by its scoped draft key so one issue in two Teams never shares it.
    const sp = item.source === 'missing_story_points' ? model.storyPoints : null;
    const fieldEdits = sp?.fieldEdits || null;
    const draft = fieldEdits ? fieldEdits.getDraft(sp.scope, item.key, 'storyPoints') : null;
    const active = Boolean(fieldEdits) && fieldEdits.activeEditor?.host === 'my_team_attention' && fieldEdits.activeEditor.field === 'storyPoints'
        && fieldEdits.activeEditor.draftKey === myTeamDraftKey(sp.scope, item.key, 'storyPoints');
    const lane = storyPointsLane({ fieldEdits, active, draft, scoped: true });
    return (
        <div className="alert-story" data-attention-source={item.source} data-attention-key={item.key || undefined}>
            <div className="alert-story-main">
                <div className="my-team-attention-heading">
                    {/* A clipped title shows its full text in the shared truncation readout on hover; an untruncated one shows nothing. */}
                    <EpicHeaderValueReadout value={`${key} ${item.summary || ''}`.trim()} measureSelector=".alert-story-link">
                        {({ discoveryProps }) => (
                            <span {...discoveryProps} tabIndex={undefined} className="my-team-attention-row-title">
                                {url
                                    ? <TrackedExternalLink className="alert-story-link" href={url} target="_blank" rel="noopener noreferrer" analyticsMeta={item.source === 'epics_required' ? BROWSE_INITIATIVE : BROWSE_EPIC}>{title}</TrackedExternalLink>
                                    : <span className="alert-story-link">{title}</span>}
                            </span>
                        )}
                    </EpicHeaderValueReadout>
                    <Avatar person={model.people.get(item.key)} />
                </div>
            </div>
            {item.reasonLine && <div className="alert-story-note">{item.reasonLine}</div>}
            {fieldEdits ? (
                <StoryPointsEditor
                    issueKey={item.key} currentValue={sp.valueOf(item.key)} isOpen={active} retainedDraft={draft ? draft.text : null}
                    metadata={active ? fieldEdits.metadata : null} loading={active && fieldEdits.status === 'loading'}
                    submitting={active && ['queued', 'saving'].includes(fieldEdits.status)} pending={fieldEdits.pendingIssueKeys?.has(item.key)}
                    error={lane.error} statusMessage={lane.statusMessage} lane laneActions={lane.actions} holdOnBlur={lane.hold}
                    configurationChanged={active && fieldEdits.outcome?.configurationChanged === true}
                    onOpen={() => fieldEdits.openEditor({ issueKey: item.key, field: 'storyPoints', host: 'my_team_attention', issueKind: sp.issueKind, sourceSurface: 'my_team', scope: sp.scope })}
                    onClose={(reason) => { if (reason === 'escape' || reason === 'unchanged') fieldEdits.discardDraft(); fieldEdits.closeEditor(reason); }}
                    onDraftChange={(text) => (sameAsShown(text, fieldEdits.metadata) ? fieldEdits.discardDraft() : fieldEdits.setDraft(text))}
                    onSubmit={fieldEdits.submit} triggerClassName="task-inline-sp"
                />
            ) : <RowAction item={item} model={model} />}
            <button type="button" className="task-remove alert-remove" onClick={dismiss} aria-disabled={holds || undefined} aria-label={item.source === 'set_team_capacity' ? `Dismiss Set team capacity for ${key}` : `Dismiss ${key}`} title={holds ? 'Save or discard the Story Points draft first' : 'Dismiss from alerts'}>×</button>
        </div>
    );
}

function Note({ title, text, action }) {
    return (
        <div className="my-team-attention-note">
            <b>{title}</b>{text ? ` ${text}` : ''}{action ? ' ' : ''}
            {action}
        </div>
    );
}

function Sections({ sections, model }) {
    return sections.map((section) => (
        <div className="my-team-attention-section" key={`${section.heading}|${section.items[0].identity}`}>
            <div className="alert-section-title">{section.heading}</div>
            <div className="alert-stories">{section.items.map((item) => <Row key={item.identity} item={item} model={model} />)}</div>
        </div>
    ));
}

export default function MyTeamAttention({ model }) {
    const [expanded, setExpanded] = React.useState(false);
    const { state, items, gate, held, cohort, sprintValue } = model;
    const childPlural = model.names?.childPlural || 'Epics';
    if (state === 'hidden') return null;
    if (state === 'loading') {
        return (
            <section className="my-team-attention" aria-label={`Needs your attention · ${sprintValue}`}>
                <LoadingRows className="my-team-attention-loading" ariaLabel="Loading attention" rows={2} columns={3} />
            </section>
        );
    }
    const checkedAt = attentionCheckedAt({ cohort, held });
    if (state === 'empty') {
        return (
            <section className="my-team-attention" aria-label={`Needs your attention · ${sprintValue}`}>
                <div className="my-team-message"><b>Nothing needs your attention in {sprintValue}</b>{checkedAt ? ` Checked ${clock(checkedAt)}.` : ''}</div>
            </section>
        );
    }
    const epicsHeading = `Decide · ${childPlural} required`;
    const erNote = epicsRequiredNote({ gate, held, names: { childPlural } });
    const retry = (onClick, label) => <button type="button" className="alert-action" onClick={onClick} aria-label={label}>Retry</button>;
    // Every failure names its next action: Retry, Request access, Open Settings (or who can fix it) or the manual Refresh.
    const noteAction = (next) => {
        if (next === 'retry') return retry(held.retry, `Retry ${childPlural} required`);
        if (next === 'access') {
            return erNote.recoveryUrl ? <TrackedExternalLink className="alert-action" href={erNote.recoveryUrl} target="_blank" rel="noopener noreferrer" analyticsMeta={BROWSE_INITIATIVE}>Request access →</TrackedExternalLink> : null;
        }
        if (next === 'settings') return model.openSettings ? <button type="button" className="alert-action" onClick={model.openSettings}>Open Settings</button> : ' An administrator can fix it in Settings.';
        if (next === 'refresh') return model.onRefresh ? <button type="button" className="alert-action" onClick={model.onRefresh}>Refresh</button> : null;
        return null;
    };
    const epicsNote = erNote ? <Note title={erNote.title} text={erNote.text} action={noteAction(erNote.action)} /> : null;
    const cohortProblem = cohortNote(cohort);
    const view = splitAttentionRows(items, { expanded });
    // Show less never hides a row that holds a Story Points draft, write or open editor (the list stays expanded).
    const collapseBlocked = expanded && view.after.some((section) => section.items.some((item) => rowHoldsEdit(item, model)));
    const toggle = () => {
        if (collapseBlocked) return;
        if (!expanded) trackAttentionShowMore(view.hiddenCount);
        setExpanded(!expanded);
    };
    return (
        <section className="alerts-panel-shell my-team-attention" aria-label={`Needs your attention · ${sprintValue}`}>
            <div className="alerts-panel-toolbar">
                <span className="alerts-panel-summary-pill total">{items.length}</span>
                <span className="my-team-attention-title">{attentionTitle({ roster: model.roster, sprintValue })}</span>
                {held.held && held.lastUpdated && (
                    <span className="my-team-attention-held">
                        Last updated {clock(held.lastUpdated)}
                        {held.failed && held.canRetry && retry(held.retry, `Retry ${childPlural} required`)}
                    </span>
                )}
            </div>
            <div className="my-team-attention-body"><div className="alert-panels">
                {cohortProblem && <Note title={cohortProblem.title} text={cohortProblem.text} action={cohortProblem.retry ? retry(cohort.retry, 'Retry the Team’s work') : null} />}
                {/* A note replaces the Epics Required rows (none are served while it shows), under the category's own heading. */}
                {erNote ? <div className="my-team-attention-section"><div className="alert-section-title">{epicsHeading}</div>{epicsNote}</div> : epicsNote}
                <Sections sections={view.before} model={model} />
            </div></div>
            {view.hiddenCount > 0 && (
                <div className="my-team-attention-more">
                    <div className="sprint-dropdown sprint-dropdown-compact">
                        <div className={`sprint-dropdown-toggle${expanded ? ' open' : ''}`} role="button" tabIndex={0} aria-expanded={expanded} onClick={toggle} aria-disabled={collapseBlocked || undefined}
                            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(); } }}
                            title={collapseBlocked ? 'Save or discard the Story Points draft first' : undefined}>
                            <span>{expanded ? 'Show less' : `Show ${view.hiddenCount} more`}</span>
                            <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M6 9L1 4h10z" /></svg>
                        </div>
                    </div>
                </div>
            )}
            {view.after.length > 0 && (
                <div className="my-team-attention-body"><div className="alert-panels">
                    <Sections sections={view.after} model={model} />
                </div></div>
            )}
        </section>
    );
}

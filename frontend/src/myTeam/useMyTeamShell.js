import * as React from 'react';
import { chooseDefaultMyTeam, myTeamCatalogAttempt, myTeamReadGate, orderTeams } from './myTeamModeState.js';
import { readRememberedTeam, rememberExplicitTeamPick } from './rememberedTeam.js';
import { useMyTeamTeams } from './useMyTeamTeams.js';
import { useMyTeamRoster } from './useMyTeamRoster.js';
import { useMyTeamWorklogs } from './useMyTeamWorklogs.js';
import { useMyTeamPerformance } from './useMyTeamPerformance.js';
import { useMyTeamTasks } from './useMyTeamTasks.js';
import { useMyTeamStoredCapacity } from './useMyTeamStoredCapacity.js';
import { admitSprintContext, sprintContextKey, sprintPhase } from './sprintContext.js';
import { aggregateCohort, buildPeopleRows, mergeWorklogs, cohortCompleteness, computeBars } from './capacityBars.js';
import { jiraCapacityTarget, myTeamCapacity, pencilState } from './myTeamCapacity.js';
import { useMyTeamCapacityWrite } from './useMyTeamCapacityWrite.js';
import { parseCapacityDraft } from '../eng/teamCapacityRules.js';
import { hasStoryPoints } from '../eng/alertRules.js';
import { readPendingAuthenticationRequired } from '../api/authRequired.js';
import { buildMyTeamHandoffState } from '../shareView/captureState.js';
import { encodeShareView } from '../shareView/codec.js';
import { resolveMyTeamSprint } from '../shareView/resolver.js';
import { postShareViewNotice } from '../shareView/store.js';
import { jiraCreateTargetBoundary, useJiraCreateTargets } from '../eng/jiraCreateTarget.js';
import { buildAttentionItems } from './attentionItems.js';
import { attentionBlockState } from './attentionView.js';
import { myTeamDraftKey, scopeFenceKey } from '../eng/issueFieldDraftKeys.js';

// The My Team shell controller (#311 Task 2b, spec section 4): read gates, the `teams` read, Team names, the default Team rule,
// the single-Team picker model for the shared Teams control and the hand-off links. Kept out of dashboard.jsx.
const SPRINT_VALUE = /^[0-9]{4}Q[1-4]$/;
const NO_SPRINTS = [];
// Board ignores Team scope (`teamsApply` is false), so its hand-off says it keeps the Sprint and Department only (spec section 4).
const HANDOFFS = [['catch-up', 'Catch Up'], ['planning', 'Planning'], ['board', 'Board', 'Board keeps the Sprint and Department, not the Team.'], ['statistics', 'Statistics']];

// Why a Team's capacity ticket cannot be edited here, shown on the disabled pencil. Other blocked states (loading, a failed or
// incomplete read) show no pencil: the capacity block already says what is unavailable.
const BLOCKED_WRITE_REASONS = {
    combined_ticket: 'This capacity ticket covers more than one Team. Edit it in Jira.',
    sprint_mismatch: 'This capacity ticket does not match the Sprint. Open it in Jira.',
    duplicate: 'More than one capacity ticket matches this Team. Keep one in Jira to edit it here.',
    capacity_unreadable: 'The capacity ticket’s number could not be read. Check the ticket in Jira.',
    mutation_disabled: 'Editing capacity in Jira is not enabled. Ask an administrator to verify the Capacity setup in Settings.',
    requires_resolution: 'The capacity setup needs to be resolved in Settings first.',
};

export function useMyTeamShell({
    performanceGate, active, linkApplying, backendUrl, scope, groupId, teamIds, catalogNames, configSettled, sprintValue, sprintLabel, sprintCatalogState,
    sprintCatalogReady, selectedSprint, workspaceId, sessionKey, pickerOpen, openPicker, closePicker, trackFilterChanged, onRefresh, openSettings, jiraUrl,
    workContext = null, departmentComponents = [], boardColumns = [], siblingSprints = NO_SPRINTS, siblingsSettled = false, sprintsLoading = false, onFallbackSprint = null, attention = null,
}) {
    // A My Team link with no admitted Team settles on the default rule before its Stage B shows the mode, so the shell also
    // reads while that apply runs (latched until the mode shows or the apply ends, so the hand-over sends no second read).
    const linkRef = React.useRef(false);
    if (scope.source === 'link' && !scope.settled) linkRef.current = true;
    if (active || !linkApplying) linkRef.current = false;
    const reading = active || linkRef.current;
    // Each entry into My Team reads `teams` once; a gate that closes and reopens inside one entry does not.
    const entryRef = React.useRef({ reading: false, entry: 0 });
    if (reading && !entryRef.current.reading) entryRef.current.entry += 1;
    entryRef.current.reading = reading;
    const catalogAttempt = myTeamCatalogAttempt(sprintCatalogState);
    // The one read gate: every My Team read waits for the validated catalog to hold the selected Sprint id.
    const authLocked = Boolean(readPendingAuthenticationRequired());
    const gateOpen = myTeamReadGate({ configSettled, authLocked, groupId, sprintValue, sprintCatalogReady });
    const hasTeams = teamIds.length > 0;
    // A remembered Sprint value that no catalog holds opens on the current Sprint with the not-found notice (a link does the same
    // in its apply); a value a catalog holds is left to the ordinary Sprint selection.
    const availableSprints = sprintCatalogState?.availableSprints || NO_SPRINTS;
    React.useEffect(() => {
        if (!active || linkApplying || sprintsLoading || catalogAttempt !== 'validated' || sprintCatalogReady || !SPRINT_VALUE.test(String(sprintValue ?? ''))) return;
        const found = resolveMyTeamSprint(sprintValue, { sprints: availableSprints, siblingSprints, siblingsSettled });
        if (!found?.fellBack) return;
        onFallbackSprint?.(found);
        postShareViewNotice(['sprintNotFound']);
    }, [active, linkApplying, sprintsLoading, catalogAttempt, sprintCatalogReady, sprintValue, availableSprints, siblingSprints, siblingsSettled]);
    const guard = !groupId || !hasTeams;
    // A failed or validated-empty catalog has no current Sprint to open on: the blocked state with Retry, and nothing loads.
    const catalogBlocked = reading && !guard && (catalogAttempt === 'failed' || (catalogAttempt === 'validated' && !availableSprints.length));
    // A Sprint with no `YYYYQn` value (a legacy name) cannot key the reads: ask for a Sprint instead of loading forever.
    const readBlocked = reading && !guard && !SPRINT_VALUE.test(String(sprintValue ?? ''))
        && (String(sprintLabel ?? '').trim() !== '' || catalogAttempt === 'validated' || catalogAttempt === 'failed');
    const teams = useMyTeamTeams({ backendUrl, enabled: reading && !guard && gateOpen, groupId, sprintValue, sessionKey, entry: entryRef.current.entry, read: scope.read, freshnessRef: scope.freshnessRef });
    const namesSettled = teams.settled || readBlocked || catalogBlocked;

    // Names: the Team catalog first, then the `teams` read where the name resolved; never an id.
    const names = React.useMemo(() => {
        const out = {};
        teamIds.forEach((id) => { const name = catalogNames?.[id] || teams.names[id]; if (name) out[id] = name; });
        return out;
    }, [teamIds, catalogNames, teams.names]);
    const rolesUsable = teams.status === 'ready' && teams.rolesComplete && teams.sprintState === 'current';

    const defaultKeyRef = React.useRef('');
    const { teamId, source, settled, selectTeam } = scope;
    React.useEffect(() => {
        if (!reading || !groupId) return;
        const key = `${groupId}|${sprintValue}`;
        const valid = Boolean(teamId) && teamIds.includes(teamId);
        if (valid && (source !== 'default' || defaultKeyRef.current === key)) return;
        // "Choose a Team" re-runs once a name arrives (the Team catalog can load after the rule settled).
        if (!teamId && settled && defaultKeyRef.current === key && !Object.keys(names).length) return;
        if (!hasTeams) {
            defaultKeyRef.current = key;
            selectTeam(null, 'default');
            return;
        }
        if (!teams.settled && !readBlocked) return;
        const result = chooseDefaultMyTeam({
            teamIds, names, namesSettled, roleTeamIds: teams.roleTeamIds, rolesUsable,
            rememberedTeamId: readRememberedTeam({ workspaceId, groupId, teamIds }),
            pickedTeamId: source === 'pick' || source === 'link' ? teamId : null,
        });
        if (result.status === 'waiting') return;
        defaultKeyRef.current = key;
        if (!result.teamId && !teamId && settled) return;
        selectTeam(result.teamId, result.status === 'picked' ? source : 'default');
    }, [reading, groupId, sprintValue, teamIds, names, namesSettled, teams.settled, teams.roleTeamIds, rolesUsable, readBlocked, hasTeams, teamId, source, settled, workspaceId]);

    // Task 6: the in-place Story Points editor of the attention rows. The admitted edit scope (real principal, site,
    // workspace, Department, Sprint value and id, Team, work configuration) freezes into every editor opened under it; its
    // generation moves on every change, so a switch away and back (A to B to A) is a new fence. Drafts are the controller's,
    // kept per scope: the rows this scope holds a draft, a pending write or the open editor for stay listed until settled.
    const fieldEdits = attention?.fieldEdits || null;
    const generationRef = React.useRef({ key: '', generation: 0 });
    // No principal yet (it resolves with the auth resume): no edit scope, so no draft is ever keyed under an empty principal.
    const editParts = active && fieldEdits && attention?.principal && teamId && groupId && sprintCatalogReady && /^[0-9]+$/.test(String(selectedSprint ?? '')) ? [
        String(attention.principal || ''), String(attention.site || ''), String(workspaceId || ''), String(groupId), String(sprintValue || ''),
        String(selectedSprint), String(teamId), workContext ? JSON.stringify([workContext.id, workContext.revision, workContext.quarter, workContext.digest || null]) : '',
    ] : null;
    const editPartsKey = editParts ? JSON.stringify(editParts) : '';
    if (editPartsKey !== generationRef.current.key) generationRef.current = { key: editPartsKey, generation: generationRef.current.generation + 1 };
    const editGeneration = generationRef.current.generation;
    const editScope = React.useMemo(() => (editParts ? {
        principal: editParts[0], site: editParts[1], workspace: editParts[2], group: editParts[3], sprintValue: editParts[4], sprintId: editParts[5],
        teamId: editParts[6], configuration: workContext || null, generation: editGeneration,
    } : null), [editPartsKey, editGeneration]);
    // An editor frozen under another fence (a Team or Sprint switch, A to B to A) closes: an undispatched write is abandoned,
    // a dispatched one finishes under its own fence, and the draft stays for its own scope.
    const openFence = String(fieldEdits?.activeEditor?.host || '').startsWith('my_team_') ? scopeFenceKey(fieldEdits.activeEditor.scope) : '';
    const currentFence = scopeFenceKey(editScope);
    React.useEffect(() => {
        if (openFence && openFence !== currentFence) fieldEdits?.closeEditor();
    }, [openFence, currentFence]);


    // "Choose a Team" opens the picker once per Department and Sprint value (spec section 12), only after the default rule has
    // settled on no Team with every name read; a name that arrives later picks the Team and closes the picker it opened.
    const choosing = active && !guard && !readBlocked && settled && !teamId && teams.settled && !Object.keys(names).length;
    const openedRef = React.useRef({ key: '', open: false });
    React.useEffect(() => {
        const key = `${groupId}|${sprintValue}`;
        if (choosing && openedRef.current.key !== key) {
            openedRef.current = { key, open: true };
            openPicker?.();
        } else if (teamId && openedRef.current.open) {
            openedRef.current = { ...openedRef.current, open: false };
            if (pickerOpen && source === 'default') closePicker?.();
        }
    }, [choosing, groupId, sprintValue, teamId, source, pickerOpen]);

    const onPick = React.useCallback((id) => {
        selectTeam(id, 'pick');
        rememberExplicitTeamPick({ workspaceId, groupId, teamId: id });
        trackFilterChanged?.('team', { feature_name: 'my_team', source_surface: 'my_team', selection_count_bucket: '1' });
        closePicker?.();
    }, [selectTeam, workspaceId, groupId, trackFilterChanged, closePicker]);

    const options = orderTeams(teamIds, names).map((id) => ({
        id, label: names[id] || null, placeholder: names[id] ? null : (namesSettled ? 'Team name unavailable' : 'Loading name'),
    }));
    const selectionLabel = !groupId ? 'Team' : !hasTeams ? 'No Teams' : teamId ? (names[teamId] || (namesSettled ? 'Team name unavailable' : 'Loading name')) : (settled ? 'Choose a Team' : catalogBlocked ? 'Team' : 'Loading…');
    const widthLabel = options.reduce((longest, option) => {
        const label = option.label || option.placeholder;
        return label.length > longest.length ? label : longest;
    }, selectionLabel);

    // Task 3: the selected Team's roster under the same gate (`roster` also needs the Team), after the `teams` read.
    const rosterGate = myTeamReadGate({ configSettled, authLocked, groupId, sprintValue, sprintCatalogReady, teamId }, 'roster');
    const roster = useMyTeamRoster({ backendUrl, enabled: reading && !guard && rosterGate, groupId, sprintValue, teamId, teams });

    const links = gateOpen && teamId ? HANDOFFS.map(([destination, label, disclosure]) => {
        const encoded = encodeShareView(buildMyTeamHandoffState({ destination, groupId, sprintId: selectedSprint, teamId }));
        return encoded?.ok ? { label: `${label} →`, ariaLabel: `Open in ${label}`, disclosure: disclosure || '', href: `${window.location.pathname}?${encoded.query}` } : null;
    }).filter(Boolean) : [];

    // Task 4: the Team cohort and the stored number under the same gate, read and settled under one admitted context.
    const blocksEnabled = reading && !guard && !readBlocked && gateOpen && Boolean(teamId);
    const sprintId = gateOpen ? selectedSprint : null;
    const context = React.useMemo(() => admitSprintContext({
        sprintValue, sprintId, teamId, workConfiguration: workContext ? { id: workContext.id, revision: workContext.revision } : null,
    }), [sprintValue, sprintId, teamId, workContext?.id, workContext?.revision]);
    const { measurement, startRefresh } = useMyTeamPerformance({
        reading, sessionKey, groupId, sprintValue, selectedSprint, teamId, workContext, read: scope.read, backendUrl, performanceGate,
    });
    const cohort = useMyTeamTasks({ measurement, backendUrl, enabled: blocksEnabled, context, groupId, read: scope.read, teams });
    const rawPhase = sprintPhase(sprintValue, teams.payload?.activeSprint);
    const worklogs = useMyTeamWorklogs({
        measurement, enabled: active && blocksEnabled, backendUrl, context, phase: rawPhase, groupId,
        identity: JSON.stringify([sessionKey, workspaceId, attention?.principal, attention?.site]),
        workContext, teams, roster, cohort, read: scope.read,
    });
    // Only a ticket seen without Story Points in this scope is a Missing Story Points row: a reassigned or re-estimated ticket that
    // already had a number never becomes one by being written.
    const missingSeenRef = React.useRef({ key: '', keys: new Set() });
    if (missingSeenRef.current.key !== editPartsKey) missingSeenRef.current = { key: editPartsKey, keys: new Set() };
    (cohort.payload?.issues || []).forEach((issue) => { if (issue?.key && issue.fields && !hasStoryPoints(issue)) missingSeenRef.current.keys.add(issue.key); });
    const seenMissing = missingSeenRef.current.keys;
    const heldKeys = new Set();
    if (fieldEdits && editScope) {
        fieldEdits.listDrafts(editScope.principal).forEach((draft) => {
            if (draft.draftKey === myTeamDraftKey(editScope, draft.issueKey, 'storyPoints') && seenMissing.has(draft.issueKey)) heldKeys.add(draft.issueKey);
        });
        const open = fieldEdits.activeEditor;
        if (open?.host === 'my_team_attention' && open.draftKey === myTeamDraftKey(editScope, open.issueKey, 'storyPoints') && seenMissing.has(open.issueKey)) heldKeys.add(open.issueKey);
    }
    // Rows whose Story Points were written in this scope stay listed with the new value (a confirmed save must not make the row
    // vanish under the user); a Team, Sprint or configuration change starts a new scope and clears them.
    const savedRef = React.useRef({ key: '', keys: new Set() });
    if (savedRef.current.key !== editPartsKey) savedRef.current = { key: editPartsKey, keys: new Set() };
    if (editScope) fieldEdits?.pendingIssueKeys?.forEach((issueKey) => { if (seenMissing.has(issueKey)) savedRef.current.keys.add(issueKey); });
    const stored = useMyTeamStoredCapacity({ backendUrl, enabled: blocksEnabled, context, read: scope.read, teams });
    const [peopleSort, setPeopleSort] = React.useState('name');
    // The stored-number editor's input, so Set team capacity focuses it without a page-wide selector.
    const editorInputRef = React.useRef(null);
    // The selected Team's capacity target (Jira ticket, stored number or blocked) and its Jira write, before the derived model so
    // the write store always sees this render's scope and target.
    const teamRowNow = (teams.payload?.teams || []).find((row) => String(row?.catalogTeamId ?? '') === String(teamId ?? '')) || null;
    const capacityConfiguredNow = teams.capacityProjectVisible === false ? 'capacity_unavailable' : teams.capacityState || 'ok';
    // The write target keeps the unconfigured project distinct (an empty project leaves no ticket to edit; a configuration that
    // needs resolving does not), which the verdict above folds into "unavailable".
    const jiraTarget = !teamId || guard || readBlocked || !gateOpen ? { kind: 'blocked', reason: 'loading' } : jiraCapacityTarget({
        teamRow: teamRowNow, roster: roster.payload, teamName: names[teamId] || '', sprintValue,
        capacityConfigured: teams.capacityState === 'not_configured' ? 'not_configured' : capacityConfiguredNow, capacityConfigReason: teams.payload?.capacityConfigReason || null,
        mutationEnabled: teams.payload?.capacityMutationEnabled === true, ticketsComplete: teams.payload?.ticketsComplete === true,
    });
    const capacityWrite = useMyTeamCapacityWrite({ target: jiraTarget, scopeKey: teamId && context?.sprintId ? `${groupId}|${sprintContextKey(context)}` : '', backendUrl, roster });
    // Derived each render from the held reads (at most 250 items): no request, storage or write.
    const capacityModel = (() => {
        if (!teamId || guard || readBlocked || !gateOpen) return null;
        const teamRow = (teams.payload?.teams || []).find((row) => String(row?.catalogTeamId ?? '') === String(teamId)) || null;
        const rosterPayload = roster.payload;
        const candidates = rosterPayload
            ? (rosterPayload.ticketKey ? [{ ticketKey: rosterPayload.ticketKey, capacity: rosterPayload.capacity ?? null }] : rosterPayload.candidates || [])
            : teamRow?.candidates || [];
        const capacityConfigured = capacityConfiguredNow;
        // The number being saved (or acknowledged and not yet re-read) drives the total, bars and free/over text at once.
        const draftNumber = capacityWrite.draft?.status === 'saving' ? parseCapacityDraft(String(capacityWrite.draft.text)) : { valid: false };
        const shownKey = capacityWrite.draft?.frozen?.issueKey || capacityWrite.held?.issueKey;
        const shownValue = draftNumber.valid ? draftNumber.value : (capacityWrite.held ? capacityWrite.held.value : null);
        const shownCandidates = shownKey && shownValue !== null ? candidates.map((item) => (item.ticketKey === shownKey ? { ...item, capacity: shownValue } : item)) : candidates;
        const capacity = myTeamCapacity({
            candidates: shownCandidates, capacityConfigured, sprints: sprintCatalogState?.availableSprints || [],
            // A `candidates_unavailable` roster reply lands as the hook's error (no payload): capacity is then unavailable.
            rolesState: { rowState: teamRow?.state || null, rosterStatus: rosterPayload?.rosterStatus || (roster.error?.code === 'candidates_unavailable' ? 'candidates_unavailable' : null) },
            stored: stored.doc,
        });
        // One editor model for both branches: the Jira ticket (a write through `capacityWrite`), the stored number (`stored`), or a
        // Jira ticket this view must not write (combined, another Sprint's, duplicate, unreadable): a disabled pencil with its reason.
        const stalePencil = pencilState({ sprintId: context.sprintId, capabilities: stored.doc?.capabilities || null });
        // Strictly by the target's kind: a Team with a ticket never reaches the stored editor, whatever blocks the Jira write.
        const branch = jiraTarget.kind === 'jira' ? 'jira' : jiraTarget.kind === 'stored' ? 'stored' : 'blocked';
        const refusal = branch === 'blocked' ? BLOCKED_WRITE_REASONS[jiraTarget.reason] || null : null;
        const storedOpen = () => stored.open(capacity.source === 'ticket' ? capacity.value : null);
        const edit = branch === 'jira' ? {
            branch, pencil: { visible: true, disabled: false, reason: null }, draft: capacityWrite.draft || (capacityWrite.heldNeedsCheck ? { status: 'uncertain', error: 'Jira accepted the change, but reading it back failed. Your number is shown.', text: '' } : null), held: capacityWrite.held, heldNeedsCheck: capacityWrite.heldNeedsCheck,
            open: capacityWrite.open, change: capacityWrite.change, save: () => capacityWrite.save(), discard: capacityWrite.discard, retry: () => capacityWrite.save(), checkAgain: capacityWrite.draft ? capacityWrite.recheck : capacityWrite.checkHeld,
        } : {
            branch, pencil: branch === 'blocked' ? { visible: Boolean(refusal), disabled: true, reason: refusal } : stalePencil, draft: branch === 'blocked' ? null : stored.draft, held: null, heldNeedsCheck: false,
            open: branch === 'blocked' ? () => {} : storedOpen, change: stored.change, save: stored.save, discard: stored.discard, retry: stored.retry, checkAgain: stored.checkAgain,
        };
        const phase = rawPhase || 'current';
        const issues = cohort.payload?.issues || [];
        const aggregate = aggregateCohort(issues, { boardColumns, phase });
        const baseRows = buildPeopleRows({ roster: rosterPayload, cohort: aggregate, rosterPending: !rosterPayload && roster.status !== 'error' });
        const completeness = cohortCompleteness(cohort.payload?.meta, issues.length);
        const { rows, team } = mergeWorklogs(baseRows, worklogs.data);
        const unassigned = rows.find((row) => row.unassigned) || null;
        const state = cohort.status === 'error' && !cohort.payload ? 'error' : cohort.payload ? 'ready' : 'loading';
        return {
            scopeKey: sprintContextKey(context), state, sprintValue, phase, teamName: names[teamId] || null, cohort, stored, capacity, jiraTarget, edit, rows,
            pencil: pencilState({ sprintId: context.sprintId, capabilities: stored.doc?.capabilities || null }),
            bars: computeBars({ buckets: team ? { ...aggregate.team, ...team } : aggregate.team, people: rows, unassigned, capacity: capacity.value, phase }),
            completeness, worklogs, measurement,
            // The People rows link each ticket to Jira; an Unassigned ticket can be assigned in place (null without OAuth editing).
            jiraUrl, assign: fieldEdits && editScope ? { fieldEdits, scope: editScope, issueKind: attention?.names?.childKind || 'epic' } : null,
            editorInputRef, sort: peopleSort, onSort: setPeopleSort, viewerAccountId: rosterPayload?.viewerAccountId || null,
            catchUpHref: links.find((link) => link.ariaLabel === 'Open in Catch Up')?.href || '',
            // The candidate set of the rendered Sprint, complete only when the Department's ticket search completed and the Team's row is ok.
            candidates: { complete: teams.payload?.ticketsComplete === true && teamRow?.state === 'ok', tickets: candidates },
        };
    })();

    // Task 5: the attention list over the same cohort, candidate set and capacity verdict, plus the held Department readiness
    // (re-filtered to the Team at render). Create targets: at most 8 projects per Jira site and work configuration.
    const gate = attention?.gate || null;
    const entityNames = attention?.names || {};
    const entries = capacityModel && gate?.epicsRequiredAvailable ? attention.held.teamEntries : [];
    // An open picker, or a Story Points draft or open editor of this scope whose row is listed (so the user can still reach
    // it), defers the automatic refresh (freshness guard). A held draft whose issue left this Team's cohort is kept for its
    // scope but never defers the refresh indefinitely.
    const editing = (cohort.payload?.issues || []).some((issue) => heldKeys.has(issue?.key) && String(issue?.fields?.teamId ?? issue?.fields?.team?.id ?? '') === String(teamId ?? ''));
    React.useEffect(() => {
        scope.freshnessRef.current.interaction = Boolean(active && (pickerOpen || editing));
    }, [active, pickerOpen, editing, scope.freshnessRef]);
    const createTargetFor = useJiraCreateTargets(entries.map(({ epic }) => String(epic.projectKey || '')).filter(Boolean), entityNames.child, entityNames.childTypeId, {
        boundary: jiraCreateTargetBoundary({ jiraUrl, configurationId: workContext?.id, configurationRevision: workContext?.revision }), maxProjects: 8,
        components: { names: departmentComponents, configurationId: workContext?.id, configurationRevision: workContext?.revision, quarter: sprintValue },
    });
    const attentionModel = (() => {
        if (!capacityModel || !gate || gate.block === 'hidden') return null;
        const { held } = attention;
        const scopeOfItems = { groupId, sprintId: context.sprintId, sprintName: sprintLabel, teamId, teamName: capacityModel.teamName, viewerAccountId: roster.payload?.viewerAccountId || '' };
        const items = buildAttentionItems({
            cohort: cohort.payload, readiness: gate.epicsRequiredAvailable ? held.snapshot : null, candidates: capacityModel.candidates, capacity: capacityModel.capacity,
            sprintKind: gate.sprintKind, structure: attention.structure, scope: scopeOfItems, dismissedIssueKeys: attention.dismissedIssueKeys,
            dismissedCompositeIds: attention.dismissedCompositeIds, jiraUrl, createTargetFor, names: attention.names,
            catchUpIssueKeys: attention.catchUpIssueKeys, holdKeys: heldKeys, savedKeys: savedRef.current.keys,
        });
        // Avatars: the leaf's assignee from the cohort, the Initiative's from the readiness snapshot.
        const people = new Map();
        const points = new Map();
        (cohort.payload?.issues || []).forEach((issue) => {
            if (issue?.fields?.assignee?.accountId) people.set(issue.key, issue.fields.assignee);
            if (issue?.key) points.set(issue.key, issue.fields?.customfield_10004 ?? null);
        });
        entries.forEach(({ epic }) => { if (epic.assignee?.accountId) people.set(epic.key, epic.assignee); });
        const { edit: capacityEdit } = capacityModel;
        return {
            key: `${capacityModel.scopeKey}|${sprintLabel}`, gate, held, cohort, items, people, names: attention.names, jiraUrl, sprintValue, roster: roster.payload,
            state: attentionBlockState({ gate, cohort, held, items }),
            onDismissIssue: attention.onDismissIssue, onDismissComposite: attention.onDismissComposite, onReveal: attention.onReveal, renderPriorityIcon: attention.renderPriorityIcon,
            // A Story opens in Catch Up only when Catch Up can show it (`catchUpIssueKeysFor`); any other gets a plain Jira link.
            canReveal: (key) => !(attention.catchUpIssueKeys instanceof Set) || attention.catchUpIssueKeys.has(key),
            onRefresh, openSettings,
            // The in-place Story Points editor of Missing Story Points rows (null without OAuth editing: the row reveals in Catch Up).
            storyPoints: fieldEdits && editScope ? { fieldEdits, scope: editScope, issueKind: entityNames.childKind || 'epic', valueOf: (key) => points.get(key) ?? null, heldKeys } : null,
            // Set team capacity focuses the My Team number editor (the draft of this scope is kept if one is open).
            canSetCapacity: capacityEdit.pencil.visible && !capacityEdit.pencil.disabled,
            setCapacity: () => {
                // A closed editor focuses itself on opening; an open one (a kept draft) is focused through its ref.
                capacityEdit.open();
                window.requestAnimationFrame(() => editorInputRef.current?.focus());
            },
        };
    })();

    return {
        startRefresh, teams, teamId, settled, guard, readBlocked, catalogBlocked, onRefresh, openSettings, capacity: capacityModel, attention: attentionModel, attentionGate: gate ? (gate.reason || 'ok') : 'none', editScope,
        strip: {
            roster, jiraUrl, sprintValue, teamName: teamId ? names[teamId] || null : null,
            join: {
                backendUrl, groupId, teamId, sprintValue, onSettled: teams.recheck,
                scenarioSizeCounted: Boolean((teams.payload?.teams || []).find((row) => String(row?.catalogTeamId ?? '') === String(teamId ?? ''))?.scenarioSizeCounted),
            },
        },
        handoff: { links },
        // The picker that opens by itself for "Choose a Team" keeps the focus where the user has it.
        picker: { options, selectedId: teamId, selectionLabel, widthLabel, disabled: guard, autoFocus: !choosing, onPick },
    };
}

import * as React from 'react';
import { SHARE_VIEW_PHASES, dismissShareViewNotice, getShareViewSnapshot, subscribeShareView } from './store.js';
import { createApplyController } from './applyController.js';
import { armInteractionGuard } from './interactionGuard.js';
import { buildMyTeamShareViewState, buildShareViewState } from './captureState.js';
import { encodeShareView } from './codec.js';
import { readPlanningRowsMode } from './focusCapture.js';
import { getPlanningRowMode, getPlanningSort } from '../eng/planningRowModeChannel.js';
import { groupHasScope } from '../settings/groupConfigUtils.js';
import { readPendingAuthenticationRequired } from '../api/authRequired.js';

// Refs have no notifications, so a pending link is stepped on every commit and on this interval.
const APPLY_TICK_MS = 50;

const isApplyTerminal = snapshot => snapshot.terminal || snapshot.phase === SHARE_VIEW_PHASES.ABSENT;
const selectHold = () => getShareViewSnapshot().hold;
const selectApplyTerminal = () => isApplyTerminal(getShareViewSnapshot());
const ROWS_SEEDED_STAGES = new Set(['C', 'D']);
const selectPlanningTableKey = () => (ROWS_SEEDED_STAGES.has(getShareViewSnapshot().stage) ? 1 : 0);

// Declared early in App, before the ENG task-load effect: a pending link holds the default-scope load.
export function useShareViewHold() {
    return React.useSyncExternalStore(subscribeShareView, selectHold, selectHold);
}

// Declared early as well, before the onboarding controller: the Catch Up tour waits for the link to settle.
export function useShareViewApplyTerminal() {
    return React.useSyncExternalStore(subscribeShareView, selectApplyTerminal, selectApplyTerminal);
}

// Only a link that actually encountered mandatory setup defers automatic tours for this visit.
// Retain the ID after the link settles, never across a reload.
export function useFirstRunShareGroup({ groupPreferences, groupsConfig, groupsLoading, groupsError, boardGroupsReadFailed, saveFirstRunGroupPreferences }) {
    const [visitGroup, setVisitGroup] = React.useState(null);
    const [needsPicker, setNeedsPicker] = React.useState(false);
    const attempted = React.useRef(false);
    const snapshot = getShareViewSnapshot();
    const pendingGroup = groupPreferences.onboardingRequired && snapshot.phase === SHARE_VIEW_PHASES.PENDING
        ? snapshot.entry?.state.group : null;
    const autoSave = Boolean(pendingGroup && !needsPicker && !groupsError && !boardGroupsReadFailed
        && !groupPreferences.preferenceExists && !groupPreferences.customized
        && groupsConfig.source === 'workspace_db'
        && groupsConfig.groups?.some(group => group.id === pendingGroup && groupHasScope(group)));

    React.useEffect(() => {
        if (pendingGroup) setVisitGroup(pendingGroup);
        // Never repeat a private write after a rerender or failure. Recovery is an explicit choice.
        if (groupsLoading || !autoSave || attempted.current || readPendingAuthenticationRequired()) return;
        attempted.current = true;
        saveFirstRunGroupPreferences({ selectedGroupId: pendingGroup }).then(result => {
            if (!result?.ok) setNeedsPicker(true);
        });
    }, [pendingGroup, groupsLoading, autoSave, saveFirstRunGroupPreferences]);
    return { linkedGroupId: pendingGroup || visitGroup, autoSave };
}

// Stage C seeds the Planning table's Epics/Stories rows for its next mount, and a mounted table never re-reads the seed.
// The App keys the table on this value, which changes once, when Stage C begins and the scope has loaded.
export function useShareViewPlanningTableKey() {
    return React.useSyncExternalStore(subscribeShareView, selectPlanningTableKey, selectPlanningTableKey);
}

// Sharing needs a settled scope: a Sprint, loaded Departments, a validated catalog and no pending apply, and, where a task list loads, a
// hydrated Team selection. A source-only Statistics view and a strict Board scope load no tasks, so no Team hydrate ever runs there.
// My Team (#311) shares by Sprint value: it needs the value, not an admitted id, a validated catalog or a Team hydrate.
const isShareDisabled = (o, applyTerminal) => (o.activeEngMode === 'my-team'
    ? !applyTerminal || !o.myTeamSprintValue || o.groupsLoading || o.onboardingRequired || o.adminSettingsGate.status === 'missing'
        || o.selectedView !== 'eng' || Boolean(readPendingAuthenticationRequired())
    : !applyTerminal
    || o.selectedSprint === null || o.groupsLoading || o.onboardingRequired || o.adminSettingsGate.status === 'missing'
    || !o.teamSelectionScopeKey || (o.engLoadsTasks && o.teamSelectionHydratedScopeRef.current !== o.teamSelectionScopeKey)
    || o.sprintCatalogState.authority !== 'validated' || o.selectedView !== 'eng'
    || Boolean(readPendingAuthenticationRequired()));

// One transient copy owner per mounted dashboard, shared by every header/Epic control.
export function createShareViewCopyOwner() {
    let generation = 0;
    const listeners = new Set();
    return {
        getSnapshot: () => generation,
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        begin() { generation += 1; listeners.forEach(listener => listener()); return generation; },
    };
}

export function useShareViewApply(options) {
    const snapshot = React.useSyncExternalStore(subscribeShareView, getShareViewSnapshot, getShareViewSnapshot);
    const optionsRef = React.useRef(options);
    const controllerRef = React.useRef(null);
    const copyOwnerRef = React.useRef(null);
    if (!copyOwnerRef.current) copyOwnerRef.current = createShareViewCopyOwner();
    if (!controllerRef.current) controllerRef.current = createApplyController({ readOptions: () => optionsRef.current });
    const controller = controllerRef.current;
    const [shareDisabled, setShareDisabled] = React.useState(true);
    const active = snapshot.phase === SHARE_VIEW_PHASES.PENDING || snapshot.phase === SHARE_VIEW_PHASES.RUNNING;

    // After every commit, so the apply reads state that React has committed and the refs the earlier effects just wrote.
    React.useEffect(() => {
        optionsRef.current = options;
        controller.noteCommit();
        controller.evaluate();
        controller.flushTrack(options.trackShareViewAction, options.analyticsReady);
        // This effect runs after every commit; a same-value setState would still queue an update that costs a render (#323).
        const nextShareDisabled = isShareDisabled(options, selectApplyTerminal());
        if (nextShareDisabled !== shareDisabled) setShareDisabled(nextShareDisabled);
    });

    React.useEffect(() => {
        if (!active) return undefined;
        const timer = setInterval(() => controller.evaluate(), APPLY_TICK_MS);
        const disarm = armInteractionGuard({
            onInteraction: (kind) => { controller.noteInterrupt(kind); controller.evaluate(); },
            isPaused: () => controller.isPaused(),
        });
        return () => { clearInterval(timer); disarm(); };
    }, [active, controller]);

    const captureShareUrl = React.useCallback((focus = null) => {
        const o = optionsRef.current;
        if (isShareDisabled(o, selectApplyTerminal())) return { ok: false, reason: 'disabled' };
        if (o.activeEngMode === 'my-team') {
            if (focus) return { ok: false, reason: 'invalid_state' };
            const encodedMyTeam = encodeShareView(buildMyTeamShareViewState({ groupId: o.activeGroupId, sprintValue: o.myTeamSprintValue, teamId: o.myTeamTeamId }));
            return encodedMyTeam.ok ? { ok: true, url: `${window.location.origin}/?${encodedMyTeam.query}`, dropped: encodedMyTeam.dropped } : { ok: false, reason: encodedMyTeam.reason };
        }
        // A quarter without an admitted physical Sprint has no Sprint-backed payload; the v1 format never carries a placeholder.
        if (o.selectedSprint === null || o.selectedSprint === undefined) return { ok: false, reason: 'invalid_state' };
        if (focus && (!['epic', 'story', 'alertTeam'].includes(focus.kind) || !['catch-up', 'planning', 'board'].includes(o.activeEngMode) || (focus.kind === 'alertTeam' && o.activeEngMode !== 'catch-up') || (focus.kind === 'story' && o.activeEngMode !== 'planning'))) return { ok: false, reason: 'invalid_state' };
        const rowsMode = getPlanningRowMode() || readPlanningRowsMode(document);
        const state = buildShareViewState({
            mode: o.activeEngMode, groupId: o.activeGroupId, sprintId: o.selectedSprint, snapshot: o.buildGroupStateSnapshot(),
            searchQuery: o.searchQuery, sort: o.engEpicSort, rowsMode, planningSort: getPlanningSort(), boardStrictScope: o.boardStrictScope,
            sprintRange: { start: o.excludedCapacityStartSprintId, end: o.excludedCapacityEndSprintId },
            alertFlags: o.alertFlags, alertCounts: o.alertCounts, combinedWorkModel: Boolean(o.combinedWorkModel),
            focus,
        });
        const encoded = encodeShareView(state);
        if (focus && encoded.ok && encoded.dropped.includes('focus')) return { ok: false, reason: 'too_long' };
        return encoded.ok ? { ok: true, url: `${window.location.origin}/?${encoded.query}`, dropped: encoded.dropped } : { ok: false, reason: encoded.reason };
    }, []);

    return {
        notice: snapshot.notice, dismissNotice: dismissShareViewNotice, captureShareUrl, shareDisabled,
        applyTerminal: isApplyTerminal(snapshot), copyOwner: copyOwnerRef.current,
    };
}

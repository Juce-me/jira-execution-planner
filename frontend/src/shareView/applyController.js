import {
    SHARE_VIEW_PHASES, beginShareViewStage, finishShareView, getShareViewSnapshot,
    markShareViewScopeCommitted, setPendingPlanningRowMode, setPendingPlanningSort,
} from './store.js';
import { SHARE_VIEW_ALERT_KEYS, SHARE_VIEW_KEYS_BY_MODE, SHARE_VIEW_MY_TEAM_MODE } from './viewDefaults.js';
import {
    buildShareViewFieldPlan, resolveShareViewFacets, resolveShareViewFocus, resolveShareViewMyTeam, resolveShareViewScope, resolveShareViewTeams,
} from './resolver.js';
import { revealShareViewFocus } from './focusReveal.js';
import { createApplyMachine, stepApplyMachine } from './applyMachine.js';
import { LEAD_TIMES_DEFAULT_STATUS_TOGGLES, LEAD_TIMES_LAST_N_OPTIONS, LEAD_TIMES_STATUS_KEYS, getCurrentQuarterLabel } from '../cohort/cohortUtils.js';
import { STATS_RANGE_KIND } from './captureState.js';
import { readPendingAuthenticationRequired } from '../api/authRequired.js';
import { selectedTeamSelectionsEqual } from '../teamSelectionUtils.mjs';

// Drives one shareable-link apply. Each tick reads the committed App state through `readOptions()`, steps the
// pure machine and executes its actions with raw setters and refs only: never applyEngMode, the filter-reset
// helpers or the alert navigation helpers, whose analytics, resets and Jira fallbacks a link must not trigger.

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const has = (object, key) => Object.hasOwn(object, key);
const unique = values => [...new Set(values)];
const SURFACE_BY_MODE = new Map([['catch-up', 'catch_up'], ['planning', 'planning'], ['board', 'board'], ['statistics', 'statistics'], [SHARE_VIEW_MY_TEAM_MODE, 'my_team']]);
// The apply event's surface: the link's resolved mode, else the recipient's current ENG mode, else Catch Up.
const surfaceFor = (mode, currentMode) => SURFACE_BY_MODE.get(mode) ?? SURFACE_BY_MODE.get(currentMode) ?? 'catch_up';
const ANALYTICS_RESULT = Object.freeze({ done: 'success', partial: 'partial', dropped: 'rejected', cancelled: 'rejected' });
const BOARD_TARGET_TIMEOUT_MS = 18000;   // under Stage D's own 20s budget
const isVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
// What an action that did not finish leaves unapplied.
const STEP_CATEGORIES = Object.freeze({ A: ['group', 'sprint'], B: ['mode', 'filters'], Cteams: ['teams'], Cfacets: ['filters'], D: ['focus'] });

export function readFacetOptionIds(model) {
    const ids = facetId => ((model?.facets || []).find(facet => facet.id === facetId)?.options || []).map(option => option.id);
    return { status: ids('status'), priority: ids('priority'), track: ids('track') };
}

// The resolver reads each Sprint's start date to order a Statistics range, so the catalog entries go in as they are. My Team (#311)
// also searches the sibling configurations' rows; a value no catalog holds opens on the current Sprint.
const resolverContext = o => ({
    visibleGroups: o.visibleControlGroups || [],
    sprints: o.sprintCatalogState.availableSprints || [],
    siblingSprints: o.siblingSprints || [], siblingsSettled: Boolean(o.siblingsSettled),
});

// Re-run before every stage, so a settings save or a refresh that removed the group or Sprint mid-apply stops the link.
export function resolveApplyPlan(o, state) {
    const context = resolverContext(o);
    const scope = resolveShareViewScope(state, context);
    if (!scope.ok) return { ok: false, pending: Boolean(scope.pending), categories: scope.reported };
    if (scope.mode === SHARE_VIEW_MY_TEAM_MODE) {
        const myTeam = resolveShareViewMyTeam(state, scope.group);
        return {
            ok: true, scope, myTeam, teams: { teams: null, reported: [] },
            reported: [...scope.reported, ...myTeam.reported],
            plan: { c: { teams: false, facets: false }, d: false },
        };
    }
    // The resolved mode, not the link's: a Planning link for a closed Sprint that fell back to Catch Up is applied as Catch Up.
    const teams = resolveShareViewTeams(state, scope.group, scope.mode);
    return {
        ok: true, scope, teams, reported: [...scope.reported, ...teams.reported],
        plan: { c: { teams: teams.teams !== null, facets: SHARE_VIEW_KEYS_BY_MODE[scope.mode].includes('status') }, d: resolveShareViewFocus(state, scope.mode) !== null },
    };
}

function runStageA(o, state, { scope, teams, myTeam }, scopeChange) {
    o.setSelectedView('eng');
    o.restoredInitialEpmViewRef.current = true;
    // My Team commits the group, Sprint value, admitted id and Team in one batch, before any role default.
    if (scope.mode === SHARE_VIEW_MY_TEAM_MODE) {
        o.setActiveGroupId(scope.group.id);
        o.commitMyTeamScope({ sprintValue: scope.sprint.value, sprintId: scope.sprint.id, sprintName: scope.sprint.name, teamId: myTeam.team });
        return;
    }
    if (!scopeChange) return;
    o.setActiveGroupId(scope.group.id);
    o.commitSprintSelection(scope.sprint, {
        groupId: scope.group.id, teams: teams.teams ?? undefined,
        projectTrackRange: scope.mode === 'statistics' && state.stats === 'projectTrack',
    });
}

// Lead Times writes every mode's own selection: the link's for the mode it names, the default for the others,
// so a link never inherits the viewer's previous Closed range or count.
function writeLeadTimes(o, apply) {
    const { range, lead, n } = apply;
    const defaultRange = { from: getCurrentQuarterLabel(), to: getCurrentQuarterLabel() };
    const created = lead === 'created' ? range : defaultRange;
    const closed = lead === 'closed' ? range : defaultRange;
    o.setCohortMode(lead);
    o.setCohortStartQuarter(created.from);
    o.setCohortEndQuarter(created.to);
    o.setCohortClosedStartQuarter(closed.from);
    o.setCohortClosedEndQuarter(closed.to);
    o.setCohortLastN(lead === 'last_n' ? n : LEAD_TIMES_LAST_N_OPTIONS[0]);
}

// The filters travel with the view: the link's value or the model default, so a recipient's saved choice never leaks into a link. The
// status toggles the link's mode does not show keep their defaults.
function writeLeadTimesFilters(o, apply) {
    const shown = LEAD_TIMES_STATUS_KEYS[apply.lead];
    o.setCohortProjectFilter(apply.lproject);
    o.setCohortExcludeAdHoc(apply.lexclude.includes('adhoc'));
    o.setCohortExcludeCapacity(apply.lexclude.includes('capacity'));
    o.setCohortGroupBy(apply.lgroupby);
    o.setCohortStatusToggles(Object.fromEntries(Object.entries(LEAD_TIMES_DEFAULT_STATUS_TOGGLES)
        .map(([status, fallback]) => [status, shown.includes(status) ? apply.lstatus.includes(status) : fallback])));
}

function writeRange(o, apply) {
    const { stats: view, range } = apply;
    const kind = has(STATS_RANGE_KIND, view) ? STATS_RANGE_KIND[view] : null;
    if (kind === 'quarter') {
        writeLeadTimes(o, apply);
        writeLeadTimesFilters(o, apply);
    } else if (kind === 'sprint') {
        o.setExcludedCapacityStartSprintId(String(range.from));
        o.setExcludedCapacityEndSprintId(String(range.to));
    }
}

// Mode booleans first, then every key of the mode: its default or the link's value. Returns what the link leaves unapplied
// and the Planning rows mode to seed once the scope has loaded.
function runStageB(o, state, scope) {
    const boardScopeReady = (_groupId, token) => (token === 'allocation' ? o.engSprintSelectorState.allocationReadiness : token === 'component' ? o.engSprintSelectorState.componentReadiness : o.engSprintSelectorState.allWorkReadiness) === 'ready';
    const { apply, reported } = buildShareViewFieldPlan(state, scope, { ...resolverContext(o), boardScopeReady });
    o.setShowPlanning(scope.mode === 'planning');
    o.setShowStats(scope.mode === 'statistics');
    o.setShowBoard(scope.mode === 'board');
    o.setShowMyTeam(scope.mode === SHARE_VIEW_MY_TEAM_MODE);
    if (has(apply, 'find')) { o.setSearchInput(apply.find); o.setSearchQuery(apply.find); }
    if (has(apply, 'lanes')) { o.setShowProduct(apply.lanes.product); o.setShowTech(apply.lanes.tech); }
    if (has(apply, 'initiatives')) o.setGroupByInitiativeChoice(apply.initiatives);
    if (has(apply, 'sort')) o.setEngEpicSort(apply.sort);
    if (has(apply, 'stats')) o.setStatsView(apply.stats);
    if (apply.range) writeRange(o, apply);
    if (has(apply, 'alerts')) {
        o.setShowAlertsPanel(apply.alerts.panel);
        SHARE_VIEW_ALERT_KEYS.forEach(key => o.alertFlags[key][1](Boolean(apply.alerts.expanded[key])));
    }
    if (has(apply, 'scope')) o.setBoardStrictScope(apply.scope);
    else if ((state.scope === 'component' && o.engSprintSelectorState.componentReadiness === 'scope_model_mismatch') || (state.scope === 'allocation' && o.engSprintSelectorState.allocationReadiness === 'scope_model_mismatch')) o.setBoardStrictScope('');
    if (has(apply, 'boardFilters')) {
        o.setEngBoardFilterSelection(apply.boardFilters);
        o.setBoardView(apply.boardColumn ? { fromLink: true, focusedId: apply.boardColumn } : null);
    }
    return { reported, rows: has(apply, 'rows') ? apply.rows : null, sort: has(apply, 'psort') ? apply.psort : null };
}

// A scope-changing link left the Team carry-forward for the hydrate effect to consume; this only corrects what it did not set.
function runStageCTeams(o, fresh) {
    const { teams } = fresh.teams;
    if (teams === null || selectedTeamSelectionsEqual(o.selectedTeams, teams)) return;
    o.persistTeamSelection(teams);
    o.setSelectedTeams(teams);
}

function runStageCFacets(o, state, mode) {
    const { apply, reported } = resolveShareViewFacets(state, readFacetOptionIds(o.engCatchUpFacetModel), mode);
    if (has(apply, 'status')) o.setEngStatusFilter(apply.status);
    if (has(apply, 'priority')) o.setEngPriorityFilter(apply.priority);
    if (has(apply, 'track')) o.setEngProjectTrackFilter(apply.track);
    if (has(apply, 'alloc')) o.setEngAllocationFilter(apply.alloc);
    return reported;
}

function readGate(o) {
    const catalog = o.sprintCatalogState;
    const validated = catalog.authority === 'validated';
    const unrecoverable = catalog.authority === 'auth_locked'
        || (!validated && !catalog.validatedSnapshot && (catalog.status === 'error' || catalog.status === 'exhausted'));
    return {
        configSettled: Boolean(o.sharedConfigReady), groupsLoading: Boolean(o.groupsLoading), groupsFailed: Boolean(o.groupsFailed),
        onboardingRequired: Boolean(o.onboardingRequired), adminGate: o.adminSettingsGate.status,
        catalog: o.catalogCurrent === false ? 'pending' : validated ? ((catalog.availableSprints || []).length ? 'validated' : 'failed') : unrecoverable ? 'failed' : 'pending',
        capsulesPending: Boolean(o.pendingShellAuthResumeRef.current || o.pendingPlanningAuthResumeRef.current),
        epmHomeReadReady: !o.savedViewIsEpm || Boolean(o.epmHomeReadReady),
    };
}

const isApplyPaused = o => Boolean(o.onboardingRequired || o.tourRunning);

export function createApplyController({ readOptions, now = clock }) {
    let machine = createApplyMachine();
    let commit = 0;
    let interrupt = null;
    let focusResult = null;
    let focusReached = false;
    let reveal = null;
    let revealCancelled = false;
    let seeded = false;
    let locked = null;
    let resolved = null;
    let planningRows = null;
    let planningSort = null;
    let pendingTrack = null;
    let trackQueued = false;
    let scopeGuard = null, scopeApproval = null;
    const reported = new Set();
    const addReported = categories => (categories || []).forEach(category => reported.add(category));

    const queueTrack = (result, sourceSurface) => {
        if (trackQueued) return;
        trackQueued = true;
        pendingTrack = { workflowAction: 'apply_link', result: ANALYTICS_RESULT[result], sourceSurface };
    };

    const focusScopeMatches = o => o.selectedView === 'eng' && String(o.activeGroupId) === locked.target.groupId
        && String(o.selectedSprint) === locked.target.sprintId && o.activeEngMode === locked.mode;
    const cohortSettled = (o, scopeKey) => o.catchUpAlertScopeKey === scopeKey
        && o.catchUpAlertLoadRef.current === scopeKey && o.alertCohortRef.current === null;

    const buildInput = (o, state) => {
        const preScope = !machine.ran.A;
        resolved = preScope ? resolveApplyPlan(o, state) : resolved;
        const target = preScope ? (resolved.ok ? targetOf(resolved.scope) : null) : locked.target;
        const mode = preScope ? resolved.scope?.mode : locked.mode;
        // The link's own mode: a My Team link still waiting for a sibling catalog has no resolved scope yet.
        const myTeam = (preScope ? state.mode : locked.mode) === SHARE_VIEW_MY_TEAM_MODE;
        const admittedTeam = preScope ? resolved.myTeam?.team ?? null : locked.team;
        const boardToken = mode === 'board' && ['component', 'allocation', 'all_work'].includes(state.scope) ? state.scope : null;
        const readiness = boardToken === 'allocation' ? o.engSprintSelectorState.allocationReadiness : boardToken === 'component' ? o.engSprintSelectorState.componentReadiness : o.engSprintSelectorState.allWorkReadiness;
        const teamsHydrated = Boolean(o.teamSelectionScopeKey) && o.teamSelectionHydratedScopeRef.current === o.teamSelectionScopeKey;
        const focus = resolveShareViewFocus(state, mode);
        const epochReady = machine.scopeChange ? o.loadEpochRef.current > machine.epochAtA : o.loadEpochRef.current >= machine.epochAtA;
        const scopeMatches = !preScope && focusScopeMatches(o);
        const tasksReady = scopeMatches && epochReady && !o.tasksLoading && o.tasksFetched
            && String(o.lastLoadedSprintRef.current ?? '') === target.sprintId && teamsHydrated;
        const alertsReady = mode !== 'catch-up' || cohortSettled(o, o.catchUpAlertScopeKey);
        return {
            now: now(), commit, paused: isApplyPaused(o), authLocked: Boolean(readPendingAuthenticationRequired()),
            reviewBusy: Boolean(o.planningReviewBusy), interrupt, reported: [...reported],
            gate: readGate(o),
            resolution: preScope ? (resolved.ok ? { ok: true, plan: resolved.plan } : { ok: false, pending: resolved.pending, categories: resolved.categories }) : null,
            myTeam,
            scope: { equal: Boolean(target) && String(o.activeGroupId) === target.groupId && (myTeam
                ? o.myTeamSprintValue === target.sprintValue && String(o.selectedSprint) === target.sprintId
                : String(o.selectedSprint) === target.sprintId) },
            b: {
                // The admitted link Team, or the completed default-Team rule when the link's Team was rejected.
                myTeamSettled: admittedTeam ? o.myTeamTeamId === admittedTeam : Boolean(o.myTeamSettled),
                groupApplied: o.activeGroupRef.current === o.activeGroupId,
                planningHydrated: Boolean(o.planningScopeKey) && o.planningHydratedScopeRef.current === o.planningScopeKey,
                restoring: Boolean(o.restoringGroupRef.current),
                scopePending: Boolean(boardToken) && (readiness === 'catalog_pending' || readiness === 'loading'),
            },
            c: {
                epoch: o.loadEpochRef.current, lanesLoading: Boolean(o.tasksLoading), tasksFetched: Boolean(o.tasksFetched),
                lastLoadedMatches: Boolean(target) && String(o.lastLoadedSprintRef.current ?? '') === target.sprintId,
                teamsHydrated, expected: Boolean(o.engLoadsTasks),
            },
            d: {
                cohortSettled: alertsReady, targetReady: focus?.kind === 'alertTeam' ? alertsReady : mode === 'board' ? scopeMatches : tasksReady, scopeMatches,
                recoveryIdle: !o.pendingConnectionRecoveryRef.current, visible: isVisible(),
            },
            focusResult, focusReached,
        };
    };

    const conclude = ({ result, categories }) => {
        revealCancelled = true;
        reveal?.cancel();
        // The store ends an apply once; only the call that ended it reports the apply event.
        if (!finishShareView(result, categories)) return;
        queueTrack(result, surfaceFor(locked?.mode, readOptions().activeEngMode));
    };

    const abort = (categories) => {
        machine = { ...machine, finished: true };
        conclude({ result: 'partial', categories: unique([...reported, ...categories]) });
    };

    const targetOf = scope => (scope.mode === SHARE_VIEW_MY_TEAM_MODE
        ? { groupId: scope.group.id, sprintId: String(scope.sprint.id), sprintValue: scope.sprint.value }
        : { groupId: scope.group.id, sprintId: String(scope.sprint.id) });
    const scopeKey = o => JSON.stringify([String(o.activeGroupId), String(o.selectedSprint)]);
    const targetKey = resolution => JSON.stringify([String(resolution.scope.group.id), String(resolution.scope.sprint.id)]);
    const currentGuard = guard => {
        const snapshot = getShareViewSnapshot();
        return !machine.finished && !readPendingAuthenticationRequired() && !snapshot.terminal
            && snapshot.entry === guard.entry && scopeKey(readOptions()) === guard.origin;
    };
    const requestScopePermission = (o, entry, target) => {
        const guard = { entry, target, origin: scopeKey(o), accepted: false };
        scopeGuard = guard;
        const finish = allowed => {
            if (scopeGuard !== guard) return;
            scopeGuard = null;
            if (!currentGuard(guard)) return;
            if (allowed !== true || !guard.accepted) {
                machine = { ...machine, finished: true };
                conclude({ result: 'cancelled', categories: [] });
                return;
            }
            scopeApproval = guard;
            controller.evaluate();
        };
        try {
            Promise.resolve(o.guardPlanningScopeChange(() => { if (currentGuard(guard)) guard.accepted = true; }))
                .then(finish, () => finish(false));
        } catch { finish(false); }
    };

    // Returns false when the link no longer resolves, which ends it.
    const runStage = (action, o, state) => {
        // The Planning table is unmounted by the first ENG load, which the hold delays until after Stage B, so its Epics/Stories
        // rows are seeded once that load is done. The seed comes first: the table remounts when Stage C begins (a key on the table).
        if (action.stage === 'C' && planningRows) { setPendingPlanningRowMode(planningRows); planningRows = null; }
        if (action.stage === 'C' && planningSort) { setPendingPlanningSort(planningSort); planningSort = null; }
        beginShareViewStage(action.stage);
        const replanned = action.stage === 'A' ? resolved : resolveApplyPlan(o, state);
        // A My Team scope change re-keys the sibling catalogs; while they answer again, the plan locked at Stage A stands.
        const fresh = replanned.pending ? resolved : replanned;
        if (!fresh.ok) { setPendingPlanningRowMode(null); setPendingPlanningSort(null); abort(fresh.categories); return false; }
        addReported(fresh.reported);
        if (action.stage === 'A') {
            locked = { target: targetOf(fresh.scope), mode: fresh.scope.mode, team: fresh.myTeam?.team ?? null };
            runStageA(o, state, fresh, action.scopeChange);
        } else if (action.stage === 'B') {
            const applied = runStageB(o, state, fresh.scope);
            addReported(applied.reported);
            planningRows = applied.rows;
            planningSort = applied.sort;
        } else if (action.stage === 'C') {
            if (action.part === 'teams') runStageCTeams(o, fresh);
            else addReported(runStageCFacets(o, state, fresh.scope.mode));
        } else {
            const target = resolveShareViewFocus(state, fresh.scope.mode);
            if (!target) { focusResult = 'missing'; return true; }
            // Cancelled by the machine, by an interaction the guard reported since the last tick, or by the terminal auth lock.
            const initialAlertScope = o.catchUpAlertScopeKey;
            reveal = revealShareViewFocus(target, {
                mode: fresh.scope.mode,
                // A Board loads its columns progressively, so its Epic card may take longer to appear than a task list's.
                timeoutMs: fresh.scope.mode === 'board' ? BOARD_TARGET_TIMEOUT_MS : undefined,
                onReached: () => { focusReached = true; controller.evaluate(); },
                isLayoutSettled: () => locked.mode !== 'catch-up' || target.kind === 'alertTeam'
                    || cohortSettled(readOptions(), initialAlertScope),
                isCancelled: () => {
                    const current = readOptions();
                    return revealCancelled || interrupt !== null || Boolean(readPendingAuthenticationRequired())
                        || !focusScopeMatches(current) || Boolean(current.pendingConnectionRecoveryRef.current);
                },
            });
            reveal.done.catch(() => 'missing').then((result) => { focusResult = result; controller.evaluate(); });
        }
        return true;
    };

    const controller = {
        noteCommit() { commit += 1; },
        noteInterrupt(kind) { if (kind === 'deliberate' || interrupt === null) interrupt = kind; },
        isPaused: () => { const o = readOptions(); return Boolean(scopeGuard || scopeApproval && o.planningReviewBusy) || isApplyPaused(o); },
        evaluate() {
            const snapshot = getShareViewSnapshot();
            const active = snapshot.phase === SHARE_VIEW_PHASES.PENDING || snapshot.phase === SHARE_VIEW_PHASES.RUNNING;
            if (!active) {
                if (snapshot.phase === SHARE_VIEW_PHASES.DROPPED && !snapshot.entry) queueTrack('dropped', surfaceFor(undefined, readOptions().activeEngMode));
                return;
            }
            if (machine.finished || !snapshot.entry) return;
            if (!seeded) { seeded = true; addReported(snapshot.entry.reported); }
            const state = snapshot.entry.state;
            let failing = null;
            try {
                const o = readOptions();
                // Setup has already explained a missing Department or a deliberate switch.
                // Finish before the normal resolver can report that choice as an access failure.
                if (!machine.ran.A && o.firstRunChoice && o.firstRunChoice !== state.group) {
                    conclude({ result: 'cancelled', categories: [] });
                    return;
                }
                const input = buildInput(o, state);
                if (scopeGuard && scopeGuard.entry !== snapshot.entry) scopeGuard = null;
                if (scopeApproval && !currentGuard(scopeApproval)) scopeApproval = null;
                // Save/Discard inside the guard owns this wait. Its dialog interactions and
                // asynchronous save time must not cancel or consume the link's active budget.
                if (scopeGuard || scopeApproval && input.reviewBusy) {
                    input.paused = true;
                    input.reviewBusy = false;
                }
                interrupt = null;
                const stepped = stepApplyMachine(machine, input);
                const scopeAction = stepped.actions.find(action => action.type === 'run' && action.stage === 'A' && action.scopeChange);
                if (scopeAction && typeof o.guardPlanningScopeChange === 'function'
                    && (!scopeApproval || scopeApproval.entry !== snapshot.entry || scopeApproval.target !== targetKey(resolved))) {
                    // Do not commit the tentative Stage A state until permission resolves.
                    machine = { ...machine, active: stepped.state.active, lastNow: input.now, lastPaused: true };
                    requestScopePermission(o, snapshot.entry, targetKey(resolved));
                    return;
                }
                machine = stepped.state;
                for (const action of stepped.actions) {
                    if (action.type === 'releaseHold') markShareViewScopeCommitted();
                    else if (action.type === 'cancelReveal') { revealCancelled = true; reveal?.cancel(); }
                    else if (action.type === 'run') { failing = action; if (!runStage(action, o, state)) break; if (action.stage === 'A') scopeApproval = null; failing = null; }
                    else conclude(action);
                }
            } catch (error) {
                // A link must never take the dashboard down: stop applying and keep whatever was already written.
                console.error('Shareable link apply failed', error);
                machine = { ...machine, finished: true };
                const unfinished = [...(failing ? STEP_CATEGORIES[`${failing.stage}${failing.part || ''}`] : []), ...machine.skipped, ...machine.owed.flatMap(entry => entry.categories)];
                conclude({ result: machine.ran.A ? 'partial' : 'dropped', categories: unique([...reported, ...unfinished]) });
            }
        },
        // The apply event is sent once, and only when analytics is ready (earlier events are dropped).
        flushTrack(track, analyticsReady) {
            if (!pendingTrack || !analyticsReady) return;
            track(pendingTrack);
            pendingTrack = null;
        },
    };
    return controller;
}

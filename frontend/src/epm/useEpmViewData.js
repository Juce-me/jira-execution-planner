import * as React from 'react';
import { isAuthenticationRequiredError } from '../api/authRequired.js';
import { contextKey } from '../workStructure/configurationContext.js';
import { useActiveWorkContext } from '../workStructure/useActiveWorkContext.js';
import {
    fetchEpmProjects,
    fetchEpmProjectRollup,
    fetchEpmAllProjectsRollup,
} from '../api/epmApi.js';
import { classifyEpmReadError, describeEpmReadError } from '../dashboardRuntime.js';
import {
    buildAggregateRollupBoards,
    buildRollupTree,
    filterEpmProjectsForTab,
    filterEpmRollupBoardsForSearch,
    getEpmProjectDisplayName,
    getEpmProjectIdentity,
    normalizeEpmScopeSubGoalKeys,
    sortEpmRollupBoards,
} from './epmProjectUtils.mjs';
import { createEpmLoadReporter } from './epmLoadMeasurement.js';

const { useState, useEffect, useRef } = React;

const epmRollupMilliseconds = () => globalThis.performance?.now?.() ?? Date.now();

// The all-projects response carries each project's server rollup time; a project the server skipped has none.
function recordAggregateProjectLanes(measurement, payload) {
    if (!measurement) return;
    const timings = payload?.projectTimings && typeof payload.projectTimings === 'object' ? payload.projectTimings : {};
    (Array.isArray(payload?.projects) ? payload.projects : []).forEach(entry => {
        const id = getEpmProjectIdentity(entry?.project);
        if (id && Number.isFinite(timings[id])) measurement.lane(id, getEpmProjectDisplayName(entry.project), timings[id]);
    });
}

function getRuntimeEpmSubGoalKeys(selectedSubGoalKeys, savedSubGoalKeys) {
    const savedKeys = normalizeEpmScopeSubGoalKeys({ subGoalKeys: savedSubGoalKeys });
    const selectedKeys = normalizeEpmScopeSubGoalKeys({ subGoalKeys: selectedSubGoalKeys })
        .filter(key => savedKeys.includes(key));
    if (!selectedKeys.length) return [];
    if (selectedKeys.length === savedKeys.length && selectedKeys.every(key => savedKeys.includes(key))) {
        return [];
    }
    return selectedKeys;
}

export function useEpmViewData({
    backendUrl,
    initialEpmTab = 'active',
    initialEpmSelectedProjectId = '',
    selectedView,
    enabled = true,
    epmConfigLoaded,
    hasSavedEpmScope,
    savedEpmSubGoalKeys = [],
    selectedSprint,
    workContext: workContextInput,
    epmProjectSearch,
    epmProjectSort,
    searchQuery,
    onHomeAccessDenied,
    onServerConnectionFailure,
    performanceGate,
}) {
    const [epmTab, setEpmTab] = useState(initialEpmTab ?? 'active');
    const [epmProjects, setEpmProjectsState] = useState([]);
    const [epmProjectsLoading, setEpmProjectsLoading] = useState(false);
    const [epmProjectsError, setEpmProjectsError] = useState('');
    const [epmSelectedProjectId, setEpmSelectedProjectId] = useState(initialEpmSelectedProjectId ?? '');
    const [epmRollupTree, setEpmRollupTree] = useState(null);
    const [epmRollupBoards, setEpmRollupBoards] = useState(null);
    const [epmDuplicates, setEpmDuplicates] = useState({});
    const [epmAggregateTruncated, setEpmAggregateTruncated] = useState(false);
    const [epmAggregateFallback, setEpmAggregateFallback] = useState(false);
    const [epmRollupLoading, setEpmRollupLoading] = useState(false);
    const [epmProjectRollupLoadingIds, setEpmProjectRollupLoadingIds] = useState(() => new Set());
    const [epmSelectedSubGoalKeys, setEpmSelectedSubGoalKeys] = useState([]);
    const [epmProjectsAcceptedScope, setEpmProjectsAcceptedScope] = useState('');
    const setEpmProjects = React.useCallback((projects) => {
        setEpmProjectsState(projects);
        setEpmProjectsAcceptedScope('');
    }, []);
    const selectedRollupRef = useRef(null);
    const automaticProjectsRef = useRef(null);
    const automaticRollupScopeRef = useRef('');
    const explicitChecksRef = useRef([]);
    const epmProjectsPendingSelectionRef = useRef(false);
    const epmProjectsRequestIdRef = useRef(0);
    const epmRollupRequestIdRef = useRef(0);
    const epmRollupRetryAfterProjectsRef = useRef(false);
    const epmLoadReporter = React.useMemo(() => createEpmLoadReporter(backendUrl, { gate: performanceGate }), [backendUrl, performanceGate]);
    const epmPendingMeasurementRef = useRef(null);
    // `enabled` false pauses project reads without clearing anything: nothing new starts, in-flight reads are aborted,
    // and `pausedRefetchRef` records that the retained rollup needs one refetch on resume (aborted or deferred read).
    const enabledRef = useRef(enabled);
    enabledRef.current = enabled;
    const inFlightReadsRef = useRef(new Set());
    const pausedRefetchRef = useRef(false);
    const pausedIdentityRef = useRef(null);
    const beginRead = () => {
        const controller = new AbortController();
        inFlightReadsRef.current.add(controller);
        return controller;
    };
    const endRead = (controller) => { inFlightReadsRef.current.delete(controller); };
    const selectedSprintRef = useRef(selectedSprint);
    selectedSprintRef.current = selectedSprint;
    const normalizedSavedEpmSubGoalKeys = React.useMemo(
        () => normalizeEpmScopeSubGoalKeys({ subGoalKeys: savedEpmSubGoalKeys }),
        [savedEpmSubGoalKeys]
    );
    const runtimeEpmSubGoalKeys = React.useMemo(
        () => getRuntimeEpmSubGoalKeys(epmSelectedSubGoalKeys, normalizedSavedEpmSubGoalKeys),
        [epmSelectedSubGoalKeys, normalizedSavedEpmSubGoalKeys]
    );

    const epmProjectsScopeKey = JSON.stringify([backendUrl, epmTab, normalizedSavedEpmSubGoalKeys, runtimeEpmSubGoalKeys]);
    const epmProjectsLoaded = epmConfigLoaded && hasSavedEpmScope && epmProjectsAcceptedScope === epmProjectsScopeKey;
    // filterEpmProjectsForTab owns the `project.tabBucket === epmTab` check.
    const visibleEpmProjects = React.useMemo(() => filterEpmProjectsForTab(epmProjects, epmTab), [epmProjects, epmTab]);
    const selectedEpmProject = visibleEpmProjects.find((project) => getEpmProjectIdentity(project) === epmSelectedProjectId) || null;
    const filteredEpmProjects = React.useMemo(() => {
        const query = epmProjectSearch.trim().toLowerCase();
        const projects = visibleEpmProjects.filter(project => getEpmProjectIdentity(project));
        if (!query) return projects;
        return projects.filter(project => {
            const projectId = getEpmProjectIdentity(project).toLowerCase();
            const name = getEpmProjectDisplayName(project).toLowerCase();
            const label = String(project?.label || '').toLowerCase();
            return projectId.includes(query) || name.includes(query) || label.includes(query);
        });
    }, [visibleEpmProjects, epmProjectSearch]);
    const visibleEpmRollupBoards = React.useMemo(() => {
        let boards = epmRollupBoards;
        if (epmRollupLoading) {
            // Only preview accepted Home metadata. A previous scope's Jira data must stay hidden.
            if (!epmProjectsLoaded || epmProjectsLoading || epmSelectedProjectId || epmTab === 'archived') return null;
            boards = visibleEpmProjects.map(project => ({ project, tree: null }));
        }
        if (!Array.isArray(boards)) return boards;
        return sortEpmRollupBoards(filterEpmRollupBoardsForSearch(boards, searchQuery), epmProjectSort);
    }, [epmRollupBoards, epmProjectSort, searchQuery, epmRollupLoading, epmProjectsLoaded, epmProjectsLoading, epmSelectedProjectId, epmTab, visibleEpmProjects]);
    const invalidateEpmRollupRequest = React.useCallback(() => {
        epmRollupRequestIdRef.current += 1;
        setEpmProjectRollupLoadingIds(new Set());
    }, []);

    // The accepted work-configuration context scopes every rollup; a change refetches and drops late answers.
    const activeWorkContext = useActiveWorkContext();
    const workContextKey = contextKey(workContextInput === undefined ? activeWorkContext : workContextInput);
    const automaticScopeKey = JSON.stringify([epmTab, epmSelectedProjectId, selectedSprint, runtimeEpmSubGoalKeys, workContextKey]);
    const refreshEpmProjects = React.useCallback(async (options = {}) => {
        if (!enabledRef.current) {
            pausedRefetchRef.current = true;
            return [];
        }
        const background = Boolean(options.background);
        const tab = options.tab || epmTab;
        epmProjectsRequestIdRef.current += 1;
        const requestId = epmProjectsRequestIdRef.current, requestStartedAtMs = Date.now();
        if (!background) {
            epmProjectsPendingSelectionRef.current = true;
        }
        setEpmProjectsLoading(true);
        setEpmProjectsError('');
        const readController = beginRead();
        try {
            const payload = await fetchEpmProjects(backendUrl, { tab, subGoalKeys: runtimeEpmSubGoalKeys, signal: readController.signal, suppressAbortResult: true });
            if (epmProjectsRequestIdRef.current !== requestId) {
                return [];
            }
            const nextProjects = Array.isArray(payload.projects) ? payload.projects : [];
            explicitChecksRef.current.push({ source: 'epm_projects', status: 'ok', checkKind: payload.cacheHit === false ? 'forced' : payload.cacheHit === true ? 'cached' : 'unknown', coverage: 'unknown', requestStartedAtMs: requestStartedAtMs });
            if (!background) epmPendingMeasurementRef.current?.projectsListed();
            setEpmProjects(nextProjects);
            setEpmProjectsAcceptedScope(JSON.stringify([backendUrl, tab, normalizedSavedEpmSubGoalKeys, runtimeEpmSubGoalKeys]));
            return nextProjects;
        } catch (err) {
            if (isAuthenticationRequiredError(err)) throw err;
            if (epmProjectsRequestIdRef.current !== requestId) {
                return [];
            }
            const failure = classifyEpmReadError(err);
            if (failure.invalidateHomeAvailability) onHomeAccessDenied?.(err);
            const handledServerConnection = onServerConnectionFailure?.(err) === true;
            if (!handledServerConnection) {
                console.error('Failed to fetch EPM projects:', err);
            }
            // Throttled or denied reads keep the loaded projects; only a plain failure clears them.
            if (!background && failure.outcome === 'failed') {
                setEpmProjects([]);
            }
            setEpmProjectsError(describeEpmReadError(err, 'Failed to load EPM projects.'));
            return [];
        } finally {
            endRead(readController);
            if (epmProjectsRequestIdRef.current === requestId) {
                if (!background) {
                    epmProjectsPendingSelectionRef.current = false;
                }
                setEpmProjectsLoading(false);
            }
        }
    }, [backendUrl, epmTab, normalizedSavedEpmSubGoalKeys, onHomeAccessDenied, onServerConnectionFailure, runtimeEpmSubGoalKeys, setEpmProjects]);

    const refreshEpmRollup = React.useCallback(async (projectOverride = selectedEpmProject, projectIdOverride = epmSelectedProjectId) => {
        const currentProject = projectOverride || null;
        const currentProjectId = projectIdOverride || getEpmProjectIdentity(currentProject);
        if (selectedView !== 'epm') {
            invalidateEpmRollupRequest();
            setEpmRollupTree(null);
            setEpmRollupBoards(null);
            setEpmDuplicates({});
            setEpmAggregateTruncated(false);
            setEpmAggregateFallback(false);
            setEpmRollupLoading(false);
            return;
        }
        if (!enabledRef.current) {
            pausedRefetchRef.current = true;
            return;
        }
        if (!epmConfigLoaded) {
            setEpmRollupLoading(false);
            return;
        }
        if (!hasSavedEpmScope) {
            invalidateEpmRollupRequest();
            setEpmRollupTree(null);
            setEpmRollupBoards(null);
            setEpmDuplicates({});
            setEpmAggregateTruncated(false);
            setEpmAggregateFallback(false);
            setEpmRollupLoading(false);
            return;
        }
        if (epmTab === 'active' && !selectedSprint) {
            if (!epmRollupRetryAfterProjectsRef.current) {
                setEpmRollupLoading(false);
            }
            return;
        }
        if (epmProjectsPendingSelectionRef.current) {
            epmRollupRetryAfterProjectsRef.current = true;
            setEpmRollupLoading(true);
            return;
        }
        epmRollupRetryAfterProjectsRef.current = false;
        epmRollupRequestIdRef.current += 1;
        const requestId = epmRollupRequestIdRef.current, requestStartedAtMs = Date.now();
        setEpmProjectRollupLoadingIds(new Set());
        // Archived boards are metadata only, so there is no rollup to time.
        const pendingMeasurement = epmPendingMeasurementRef.current;
        epmPendingMeasurementRef.current = null;
        const takeMeasurement = () => epmTab === 'archived' ? null
            : pendingMeasurement || epmLoadReporter.start({ tab: epmTab, sprintId: selectedSprint });
        if (epmSelectedProjectId === '' && currentProjectId === '') {
            const measurement = takeMeasurement();
            setEpmRollupLoading(true);
            const readController = beginRead();
            try {
                const payload = await fetchEpmAllProjectsRollup(backendUrl, {
                    tab: epmTab,
                    sprint: selectedSprint,
                    subGoalKeys: runtimeEpmSubGoalKeys,
                    signal: readController.signal,
                    suppressAbortResult: true,
                });
                if (epmRollupRequestIdRef.current !== requestId) {
                    measurement?.cancel();
                    return;
                }
                explicitChecksRef.current.push({ source: 'epm_rollup', status: 'ok', checkKind: 'unknown', coverage: 'unknown', requestStartedAtMs });
                const aggregate = buildAggregateRollupBoards(payload);
                setEpmRollupTree(null);
                setEpmRollupBoards(aggregate.boards);
                setEpmDuplicates(aggregate.duplicates);
                setEpmAggregateTruncated(aggregate.truncated);
                setEpmAggregateFallback(aggregate.fallback);
                recordAggregateProjectLanes(measurement, payload);
                void measurement?.finish();
            } catch (err) {
                if (isAuthenticationRequiredError(err) || err?.code === 'configuration_context_changed' || epmRollupRequestIdRef.current !== requestId) {
                    measurement?.cancel();
                    return;
                }
                measurement?.error();
                const failure = classifyEpmReadError(err);
                if (failure.invalidateHomeAvailability) onHomeAccessDenied?.(err);
                const handledServerConnection = onServerConnectionFailure?.(err) === true;
                if (!handledServerConnection) {
                    console.error('Failed to fetch EPM all-projects rollup:', err);
                }
                if (failure.outcome === 'failed') {
                    setEpmRollupBoards(null);
                    setEpmDuplicates({});
                    setEpmAggregateTruncated(false);
                    setEpmAggregateFallback(false);
                }
            } finally {
                endRead(readController);
                if (epmRollupRequestIdRef.current === requestId) {
                    setEpmRollupLoading(false);
                }
            }
            return;
        }
        if (!currentProject) {
            setEpmRollupTree(null);
            setEpmRollupBoards(null);
            setEpmDuplicates({});
            setEpmAggregateTruncated(false);
            setEpmAggregateFallback(false);
            setEpmRollupLoading(false);
            return;
        }
        if (currentProject.matchState === 'metadata-only' && !currentProject.label) {
            setEpmRollupTree(buildRollupTree({ metadataOnly: true }));
            setEpmRollupBoards(null);
            setEpmDuplicates({});
            setEpmAggregateTruncated(false);
            setEpmAggregateFallback(false);
            setEpmRollupLoading(false);
            return;
        }
        const measurement = takeMeasurement();
        const projectStartedMs = epmRollupMilliseconds();
        setEpmRollupLoading(true);
        const readController = beginRead();
        try {
            const payload = await fetchEpmProjectRollup(backendUrl, currentProjectId, {
                tab: epmTab,
                sprint: selectedSprint,
                subGoalKeys: runtimeEpmSubGoalKeys,
                signal: readController.signal,
                suppressAbortResult: true,
            });
            if (epmRollupRequestIdRef.current !== requestId) {
                measurement?.cancel();
                return;
            }
            explicitChecksRef.current.push({ source: 'epm_rollup', status: 'ok', checkKind: 'unknown', coverage: 'unknown', requestStartedAtMs });
            setEpmRollupTree(buildRollupTree(payload));
            setEpmRollupBoards(null);
            setEpmDuplicates({});
            setEpmAggregateTruncated(false);
            setEpmAggregateFallback(false);
            measurement?.lane(currentProjectId, getEpmProjectDisplayName(currentProject), epmRollupMilliseconds() - projectStartedMs);
            void measurement?.finish();
        } catch (err) {
            if (isAuthenticationRequiredError(err) || err?.code === 'configuration_context_changed' || epmRollupRequestIdRef.current !== requestId) {
                measurement?.cancel();
                return;
            }
            measurement?.error();
            const failure = classifyEpmReadError(err);
            if (failure.invalidateHomeAvailability) onHomeAccessDenied?.(err);
            const handledServerConnection = onServerConnectionFailure?.(err) === true;
            if (!handledServerConnection) {
                console.error('Failed to fetch EPM rollup:', err);
            }
            if (failure.outcome === 'failed') setEpmRollupTree(null);
        } finally {
            endRead(readController);
            if (epmRollupRequestIdRef.current === requestId) {
                setEpmRollupLoading(false);
            }
        }
    }, [backendUrl, epmConfigLoaded, epmLoadReporter, epmSelectedProjectId, epmTab, hasSavedEpmScope, invalidateEpmRollupRequest, onHomeAccessDenied, onServerConnectionFailure, runtimeEpmSubGoalKeys, selectedEpmProject, selectedSprint, selectedView, workContextKey]);

    const loadArchivedEpmProjectRollup = React.useCallback(async (project) => {
        if (epmTab !== 'archived' || !enabledRef.current) return;
        const projectId = getEpmProjectIdentity(project);
        if (!projectId || !project?.label) return;
        const currentBoard = (epmRollupBoards || []).find((board) => getEpmProjectIdentity(board?.project) === projectId);
        if (currentBoard?.tree?.kind === 'tree' || currentBoard?.tree?.kind === 'emptyRollup') return;
        if (epmProjectRollupLoadingIds.has(projectId)) return;
        const requestId = epmRollupRequestIdRef.current;
        setEpmProjectRollupLoadingIds((prev) => {
            const next = new Set(prev);
            next.add(projectId);
            return next;
        });
        const readController = beginRead();
        try {
            const payload = await fetchEpmProjectRollup(backendUrl, projectId, {
                tab: epmTab,
                sprint: selectedSprint,
                subGoalKeys: runtimeEpmSubGoalKeys,
                signal: readController.signal,
                suppressAbortResult: true,
            });
            if (epmRollupRequestIdRef.current !== requestId) {
                return;
            }
            const tree = buildRollupTree(payload);
            setEpmRollupBoards((prev) => Array.isArray(prev)
                ? prev.map((board) => (
                    getEpmProjectIdentity(board?.project) === projectId
                        ? { ...board, tree }
                        : board
                ))
                : prev);
        } catch (err) {
            if (isAuthenticationRequiredError(err) || err?.code === 'configuration_context_changed') return;
            if (epmRollupRequestIdRef.current === requestId) {
                if (classifyEpmReadError(err).invalidateHomeAvailability) onHomeAccessDenied?.(err);
                const handledServerConnection = onServerConnectionFailure?.(err) === true;
                if (!handledServerConnection) {
                    console.error('Failed to fetch archived EPM project rollup:', err);
                }
            }
        } finally {
            endRead(readController);
            if (epmRollupRequestIdRef.current === requestId) {
                setEpmProjectRollupLoadingIds((prev) => {
                    const next = new Set(prev);
                    next.delete(projectId);
                    return next;
                });
            }
        }
    }, [backendUrl, epmProjectRollupLoadingIds, epmRollupBoards, epmTab, onHomeAccessDenied, onServerConnectionFailure, runtimeEpmSubGoalKeys, selectedSprint]);

    const refreshEpmView = React.useCallback(async (options = {}) => {
        const job = options.job;
        if (!enabledRef.current) {
            pausedRefetchRef.current = true;
            return job ? job.pendingSources.map(source => ({ source, status: 'ignored', checkKind: 'unknown', coverage: 'unknown', requestStartedAtMs: Date.now(), retryAtMs: null })) : undefined;
        }
        if (job) {
            const started = Date.now(), checks = [], editState = options.issueEditState;
            const token = editState?.beginRead({ aggregate: true });
            const current = () => job.shouldApply() && !job.signal.aborted && (!editState || editState.isCurrentAggregateRead(token));
            const check = (source, status, checkKind = 'unknown') => ({ source, status, checkKind, coverage: 'unknown', requestStartedAtMs: started, retryAtMs: null });
            try {
                if (!current() || !epmConfigLoaded || !hasSavedEpmScope || (epmTab === 'active' && !selectedSprint)) return job.pendingSources.map(source => check(source, 'ignored'));
                const requestOptions = { tab: epmTab, subGoalKeys: runtimeEpmSubGoalKeys, signal: job.signal, suppressAbortResult: true };
                const metadata = job.pendingSources.includes('epm_projects') ? await fetchEpmProjects(backendUrl, requestOptions) : { projects: epmProjects };
                if (!metadata || !Array.isArray(metadata.projects)) throw new Error('EPM metadata returned no project list');
                if (!current()) return job.pendingSources.map(source => check(source, 'ignored'));
                if (job.pendingSources.includes('epm_projects')) checks.push(check('epm_projects', 'ok', metadata.cacheHit === false ? 'forced' : metadata.cacheHit === true ? 'cached' : 'unknown'));
                const project = filterEpmProjectsForTab(metadata.projects, epmTab).find(value => getEpmProjectIdentity(value) === epmSelectedProjectId);
                const selectedProjectRemoved = Boolean(epmSelectedProjectId && !project);
                const payload = job.pendingSources.includes('epm_rollup') && !selectedProjectRemoved
                    ? epmSelectedProjectId ? await fetchEpmProjectRollup(backendUrl, epmSelectedProjectId, { ...requestOptions, sprint: selectedSprint })
                        : await fetchEpmAllProjectsRollup(backendUrl, { ...requestOptions, sprint: selectedSprint }) : null;
                if (job.pendingSources.includes('epm_rollup') && !selectedProjectRemoved && (!payload || typeof payload !== 'object')) throw new Error('EPM rollup returned no data');
                if (!current()) return job.pendingSources.map(source => check(source, 'ignored'));
                const aggregate = !epmSelectedProjectId && payload ? buildAggregateRollupBoards(payload) : null;
                if (aggregate) {
                    const members = new Map(filterEpmProjectsForTab(metadata.projects, epmTab).map(value => [getEpmProjectIdentity(value), value]));
                    aggregate.boards = aggregate.boards.filter(board => members.has(getEpmProjectIdentity(board.project))).map(board => ({ ...board, project: members.get(getEpmProjectIdentity(board.project)) }));
                    aggregate.duplicates = Object.fromEntries(Object.entries(aggregate.duplicates).map(([key, ids]) => [key, Array.isArray(ids) ? ids.filter(id => members.has(String(id))) : []]).filter(([, ids]) => ids.length > 1));
                }
                const tree = epmSelectedProjectId && payload ? buildRollupTree(payload) : null;
                options.beforeCommit?.(aggregate ? aggregate.boards : [{ project, tree }]);
                // Record the accepted array so its selection effect cannot start a duplicate read or reset the held selection.
                automaticProjectsRef.current = metadata.projects;
                automaticRollupScopeRef.current = automaticScopeKey;
                if (job.pendingSources.includes('epm_projects')) {
                    setEpmProjects(metadata.projects);
                    setEpmProjectsAcceptedScope(epmProjectsScopeKey);
                }
                if (job.pendingSources.includes('epm_rollup')) {
                    setEpmRollupTree(tree);
                    setEpmRollupBoards(aggregate ? aggregate.boards : null);
                    setEpmDuplicates(aggregate ? aggregate.duplicates : {});
                    setEpmAggregateTruncated(Boolean(aggregate?.truncated));
                    setEpmAggregateFallback(Boolean(aggregate?.fallback));
                    checks.push(check('epm_rollup', selectedProjectRemoved ? 'denied' : 'ok'));
                }
                return checks;
            } catch (error) {
                if (isAuthenticationRequiredError(error)) throw error;
                const failure = classifyEpmReadError(error);
                if (current() && failure.invalidateHomeAvailability) onHomeAccessDenied?.(error);
                const status = !current() ? 'ignored' : failure.outcome;
                // Metadata and rollup are one commit; an unsuccessful stage cannot publish a partial project array.
                return job.pendingSources.map(source => check(source, status));
            } finally { if (token) editState.finishRead(token); }
        }
        automaticProjectsRef.current = null;
        explicitChecksRef.current = [];
        if (!epmConfigLoaded) {
            setEpmProjectsLoading(false);
            setEpmRollupLoading(false);
            return;
        }
        if (!hasSavedEpmScope) {
            setEpmProjects([]);
            setEpmRollupTree(null);
            setEpmRollupBoards(null);
            setEpmDuplicates({});
            setEpmAggregateTruncated(false);
            setEpmAggregateFallback(false);
            setEpmRollupLoading(false);
            return;
        }
        // One measurement spans the project list and the rollup it leads to; the rollup refresh takes it over.
        epmPendingMeasurementRef.current = epmTab === 'archived' ? null
            : epmLoadReporter.start({ tab: epmTab, sprintId: selectedSprintRef.current });
        if (epmSelectedProjectId === '') {
            try {
                await refreshEpmProjects();
            } catch (err) {
                epmPendingMeasurementRef.current = null;
                if (isAuthenticationRequiredError(err)) return;
                throw err;
            }
            await refreshEpmRollup(null, '');
            epmPendingMeasurementRef.current = null;
            return explicitChecksRef.current;
        }
        let nextProjects;
        try {
            nextProjects = await refreshEpmProjects();
        } catch (err) {
            epmPendingMeasurementRef.current = null;
            if (isAuthenticationRequiredError(err)) return;
            throw err;
        }
        const nextVisibleProjects = filterEpmProjectsForTab(nextProjects, epmTab);
        const nextSelectedProject = nextVisibleProjects.find((project) => getEpmProjectIdentity(project) === epmSelectedProjectId) || null;
        // The metadata commit also changes selectedEpmProject. This transaction owns its Jira read.
        selectedRollupRef.current = { project: nextSelectedProject, scope: automaticScopeKey };
        await refreshEpmRollup(nextSelectedProject, epmSelectedProjectId);
        epmPendingMeasurementRef.current = null;
        return explicitChecksRef.current;
    }, [backendUrl, epmProjects, epmConfigLoaded, epmLoadReporter, epmSelectedProjectId, epmTab, hasSavedEpmScope, onHomeAccessDenied, refreshEpmProjects, refreshEpmRollup, runtimeEpmSubGoalKeys]);

    useEffect(() => {
        setEpmSelectedSubGoalKeys((prev) => {
            const next = normalizeEpmScopeSubGoalKeys({ subGoalKeys: prev })
                .filter(key => normalizedSavedEpmSubGoalKeys.includes(key));
            if (next.length === prev.length && next.every((key, index) => key === prev[index])) {
                return prev;
            }
            return next;
        });
    }, [normalizedSavedEpmSubGoalKeys]);

    useEffect(() => {
        if (selectedView !== 'epm') return;
        if (!enabledRef.current) return;
        if (!epmConfigLoaded) return;
        if (!hasSavedEpmScope) {
            setEpmProjects([]);
            return;
        }
        automaticProjectsRef.current = null;
        void refreshEpmView();
    }, [selectedView, epmConfigLoaded, hasSavedEpmScope, epmSelectedProjectId, epmTab, runtimeEpmSubGoalKeys]);

    useEffect(() => {
        if (selectedView !== 'epm') return;
        if (!epmSelectedProjectId) return;
        if (epmProjectsPendingSelectionRef.current) return;
        if (automaticProjectsRef.current === epmProjects) return;
        if (!epmProjectsLoaded) return;
        if (!selectedEpmProject) {
            setEpmSelectedProjectId('');
        }
    }, [selectedView, epmSelectedProjectId, selectedEpmProject, epmProjectsLoaded]);

    useEffect(() => {
        const selectedRead = selectedRollupRef.current;
        selectedRollupRef.current = null;
        if (selectedEpmProject && selectedRead?.project === selectedEpmProject && selectedRead.scope === automaticScopeKey) return;
        if (automaticProjectsRef.current === epmProjects && automaticRollupScopeRef.current === automaticScopeKey) return;
        void refreshEpmRollup();
    }, [selectedView, epmConfigLoaded, hasSavedEpmScope, epmSelectedProjectId, selectedEpmProject, epmTab, runtimeEpmSubGoalKeys, selectedSprint, workContextKey]);

    // Pause aborts in-flight reads (the loaded rollup stays); resume does not refetch by itself, only when the
    // rollup identity changed during the pause or a read was aborted or deferred.
    const pauseIdentityKey = JSON.stringify([automaticScopeKey, normalizedSavedEpmSubGoalKeys, hasSavedEpmScope, epmConfigLoaded]);
    useEffect(() => {
        if (!enabled) {
            pausedIdentityRef.current = pauseIdentityKey;
            if (inFlightReadsRef.current.size) {
                pausedRefetchRef.current = true;
                epmProjectsRequestIdRef.current += 1;
                epmRollupRequestIdRef.current += 1;
                epmProjectsPendingSelectionRef.current = false;
                epmRollupRetryAfterProjectsRef.current = false;
                inFlightReadsRef.current.forEach(controller => controller.abort());
                inFlightReadsRef.current.clear();
                setEpmProjectsLoading(false);
                setEpmRollupLoading(false);
                setEpmProjectRollupLoadingIds(new Set());
            }
            return;
        }
        if (pausedIdentityRef.current === null) return;
        const identityChanged = pausedIdentityRef.current !== pauseIdentityKey;
        pausedIdentityRef.current = null;
        const refetch = identityChanged || pausedRefetchRef.current;
        pausedRefetchRef.current = false;
        if (refetch && selectedView === 'epm') void refreshEpmView();
    }, [enabled]);

    useEffect(() => {
        if (!epmRollupRetryAfterProjectsRef.current) return;
        if (selectedView !== 'epm') return;
        if (epmProjectsLoading || epmProjectsPendingSelectionRef.current) return;
        void refreshEpmRollup();
    }, [selectedView, epmProjectsLoading, refreshEpmRollup]);

    return {
        epmTab,
        setEpmTab,
        epmProjects,
        setEpmProjects,
        epmProjectsLoading,
        epmProjectsLoaded,
        epmProjectsError,
        setEpmProjectsError,
        epmSelectedProjectId,
        setEpmSelectedProjectId,
        visibleEpmProjects,
        selectedEpmProject,
        filteredEpmProjects,
        visibleEpmRollupBoards,
        epmRollupTree,
        epmRollupBoards,
        epmDuplicates,
        epmAggregateTruncated,
        epmAggregateFallback,
        epmRollupLoading,
        epmProjectRollupLoadingIds,
        epmSelectedSubGoalKeys,
        setEpmSelectedSubGoalKeys,
        runtimeEpmSubGoalKeys,
        refreshEpmProjects,
        refreshEpmRollup,
        refreshEpmView,
        loadArchivedEpmProjectRollup,
    };
}

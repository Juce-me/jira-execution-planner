import * as React from 'react';
import { normalizeScenarioDraftOverrides, scenarioDraftOverridesSignature } from './scenarioDraftOverrides.js';
import { applyScenarioConnectionRecovery, useConnectionScenarioRecovery } from './connectionScenarioRecovery.js';
import { isAuthenticationRequiredError } from '../api/authRequired.js';
import { settingsDiscardedRecoveryNotice } from '../api/useConnectionRecovery.js';
import { fetchScenarioDraft as requestScenarioDraft, fetchScenarioDraftVersion as requestScenarioDraftVersion, fetchScenarioRun as requestScenarioRun, pollScenarioDraftEvents as requestScenarioDraftEvents, postScenarioRealtimeJson as requestScenarioRealtimeJson, reloadScenarioDraftFromJira as requestReloadScenarioDraftFromJira, rollbackScenarioDraft as requestRollbackScenarioDraft, saveScenarioDraftVersion as requestSaveScenarioDraftVersion } from '../api/scenarioApi.js';
import { fetchCsrfToken } from '../api/authApi.js';
import { analyticsToken, bucketCount } from '../analytics/dashboardAnalytics.js';
import { isCombinedWorkModel } from '../eng/engWorkModel.js';
import { buildScenarioDraftScopeKey } from './scenarioUtils.js';
import { resolveScenarioTeamIds, SCENARIO_TEAMS_REQUIRED_MESSAGE } from './scenarioTeamScope.mjs';
import { useEffect } from 'react';

export function useScenarioDraft({
    scenarioState,
    BACKEND_URL,
    pendingConnectionRecoveryRef,
    releaseConnectionRecoveryOwnership,
    connectionRecoveryScenarioStartedRef,
    setConnectionRecoveryNotice,
    setConnectionRecoveryStatus,
    connectionRecoveryStagedRevision,
    selectedSprint,
    availableSprints,
    sprintsLoading,
    groupsLoading,
    activeGroupId,
    showScenario,
    epmScenarioUnavailable,
    pendingShellAuthResumeRef,
    selectedSprintInfo,
    trackScenarioAction,
    visibleControlGroups,
    selectedSprintState,
    isCompletedSprintSelected,
    registerSprintFetch,
    cleanupSprintFetch,
    activeGroup,
    activeGroupTeamIds,
    teamOptions,
    selectedTeamSet,
    isAllTeamsSelected,
    excludedEpicSet,
    workModel,
    workConfigurationId,
}) {
    const {
        setScenarioLoading,
        setScenarioError,
        scenarioData,
        setScenarioData,
        scenarioLaneMode,
        scenarioTimelineRef,
        scenarioOverrides,
        setScenarioOverrides,
        scenarioActiveDraftIdRef,
        scenarioScopeKeyRef,
        scenarioDraftMeta,
        setScenarioDraftMeta,
        setScenarioDraftEvents,
        setScenarioDraftPresence,
        setScenarioDraftLocks,
        setScenarioDraftRealtimeStatus,
        setScenarioDraftLastEventNumber,
        setScenarioEditMode,
        scenarioUndoStackRef,
        setScenarioUndoVersion,
    } = scenarioState;
    const scenarioRunControllerRef = React.useRef(null);
    const fetchScenarioCsrfToken = () =>
        fetchCsrfToken(BACKEND_URL).then(({ csrfToken }) => csrfToken || '');

    const fetchScenarioDraft = (scopeKey, signal) =>
        requestScenarioDraft(BACKEND_URL, scopeKey, { signal });

    const pauseScenarioRealtime = (message) => {
        setScenarioDraftRealtimeStatus({
            mode: 'paused',
            paused: true,
            message: message || 'Realtime paused; keep editing local-only until the session is refreshed.'
        });
    };

    const postScenarioRealtimeJson = async (draftId, path, payload) => {
        const postWithToken = async (csrfToken) => {
            return requestScenarioRealtimeJson(BACKEND_URL, draftId, path, payload, { csrfToken });
        };
        try {
            return await postWithToken(await fetchScenarioCsrfToken());
        } catch (err) {
            if (err.status === 403 && err.payload?.error === 'csrf_required') {
                try {
                    return await postWithToken(await fetchScenarioCsrfToken());
                } catch (retryErr) {
                    if (isAuthenticationRequiredError(retryErr)) throw retryErr;
                    pauseScenarioRealtime('Realtime paused; session security expired. Keep editing local-only, then refresh or sign in again.');
                    throw retryErr;
                }
            }
            throw err;
        }
    };

    const pollScenarioDraftEvents = (draftId, sinceEventNumber, signal) =>
        requestScenarioDraftEvents(BACKEND_URL, draftId, sinceEventNumber, { signal });

    const saveScenarioDraftVersion = async (scopeKey, name, baseDraftRevision, scope, overrides) => {
        const payload = {
            scope_key: scopeKey,
            name,
            baseDraftRevision,
            scope,
            scenarioOverrides: normalizeScenarioDraftOverrides(overrides),
            overrides: normalizeScenarioDraftOverrides(overrides)
        };
        const postScenarioDraft = async (csrfToken) => {
            return requestSaveScenarioDraftVersion(BACKEND_URL, payload, { csrfToken });
        };
        const csrfToken = await fetchScenarioCsrfToken();
        try {
            return await postScenarioDraft(csrfToken);
        } catch (err) {
            if (err.status === 403 && err.payload?.error === 'csrf_required') {
                const freshCsrfToken = await fetchScenarioCsrfToken();
                try {
                    return await postScenarioDraft(freshCsrfToken);
                } catch (csrfRetry) {
                    if (isAuthenticationRequiredError(csrfRetry)) throw csrfRetry;
                    csrfRetry.message = 'Session security check expired. Try saving again.';
                    throw csrfRetry;
                }
            }
            throw err;
        }
    };

    const fetchScenarioDraftVersion = (draftId, versionNumber, signal) =>
        requestScenarioDraftVersion(BACKEND_URL, draftId, versionNumber, { signal });

    const rollbackScenarioDraft = async (draftId, targetVersionNumber, baseDraftRevision, signal) => {
        const csrfToken = await fetchScenarioCsrfToken();
        return requestRollbackScenarioDraft(
            BACKEND_URL,
            draftId,
            {
                targetVersionNumber,
                baseDraftRevision
            },
            { csrfToken, signal }
        );
    };

    const reloadScenarioDraftFromJira = async (draftId, baseDraftRevision, signal) => {
        const csrfToken = await fetchScenarioCsrfToken();
        return requestReloadScenarioDraftFromJira(
            BACKEND_URL,
            draftId,
            {
                baseDraftRevision
            },
            { csrfToken, signal }
        );
    };

    const buildScenarioDraftScope = () => ({
        groupId: activeGroupId || '',
        groupName: activeGroup?.name || '',
        sprintId: selectedSprint ? String(selectedSprint) : '',
        sprintName: selectedSprintInfo?.name || '',
        ...(isCombinedWorkModel(workModel) && workConfigurationId ? { configurationId: workConfigurationId } : {})
    });

    const buildScenarioPayload = () => {
        const isActiveSprint = selectedSprintState === 'active';
        const anchorDate = isActiveSprint
            ? new Date().toISOString().slice(0, 10)
            : null;
        return {
            config: {
                lane_mode: scenarioLaneMode,
                anchor_date: anchorDate,
                excluded_capacity_epics: Array.from(excludedEpicSet)
            },
            filters: {
                sprint: selectedSprint || null,
                teams: scenarioTeamIds
            }
        };
    };

    const scenarioDraftIdleActionState = () => ({
        loadingVersionNumber: null,
        loadingActiveDraft: false,
        rollingBackVersionNumber: null,
        reloadingFromJira: false,
        pendingHistoryAction: null,
        pendingActiveDraftReload: false,
        pendingReloadFromJira: false,
        writebackPreviewing: false,
        writebackChecking: false,
        writebackPreview: null,
        writebackBlocked: null
    });

    const runScenario = async ({ recovery = null } = {}) => {
        if (!recovery) trackScenarioAction('compute', { lane_mode: analyticsToken(scenarioLaneMode), team_count_bucket: bucketCount(scenarioTeamIds.length) });
        if (!selectedSprint) {
            setScenarioError('Select a sprint to build a scenario.');
            if (!recovery) trackScenarioAction('compute_result', { result: 'failure', blocking_reason: 'missing_sprint' });
            return;
        }
        if (isCompletedSprintSelected) {
            setScenarioError('Scenario planner is disabled for completed sprints.');
            if (!recovery) trackScenarioAction('compute_result', { result: 'failure', blocking_reason: 'completed_sprint' });
            return;
        }
        if (!scenarioTeamIds.length) {
            setScenarioError(SCENARIO_TEAMS_REQUIRED_MESSAGE);
            if (!recovery) trackScenarioAction('compute_result', { result: 'failure', blocking_reason: 'missing_teams' });
            return;
        }
        if (!recovery && scenarioHasUnsavedChanges) {
            setScenarioDraftMeta(prev => ({
                ...prev,
                pendingScopeChange: { scopeKey: scenarioScopeKey },
                error: ''
            }));
            setScenarioError('Save or discard scenario draft changes before reloading scenario data.');
            trackScenarioAction('compute_result', { result: 'failure', blocking_reason: 'dirty_draft' });
            return;
        }
        setScenarioLoading(true);
        setScenarioError('');
        const controller = registerSprintFetch();
        const startedScope = scenarioScopeSignature;
        const isScopeCurrent = () => scenarioScopeSignatureRef.current === startedScope;
        scenarioRunControllerRef.current = controller;
        try {
            const data = await requestScenarioRun(BACKEND_URL, buildScenarioPayload(), {
                signal: controller.signal
            });
            if (!isScopeCurrent()) return;
            const scopePayload = buildScenarioDraftScope();
            setScenarioOverrides({});
            setScenarioDraftEvents([]);
            setScenarioDraftPresence([]);
            setScenarioDraftLocks([]);
            setScenarioDraftLastEventNumber(0);
            setScenarioDraftRealtimeStatus({ mode: 'idle', paused: false, message: '' });
            setScenarioDraftMeta(prev => ({
                ...prev,
                activeDraft: null,
                versions: [],
                loadedVersionNumber: null,
                baseDraftRevision: null,
                savedOverrides: {},
                scopePayload,
                scopeKey: scenarioScopeKey,
                dirtyState: 'clean',
                pendingScopeChange: null,
                loadingHistory: Boolean(scenarioScopeKey),
                ...scenarioDraftIdleActionState(),
                staleDraft: null,
                conflict: null,
                message: '',
                error: ''
            }));
            setScenarioData(data);
            // Reset scroll so stale content height doesn't leave empty space
            if (scenarioTimelineRef.current) {
                scenarioTimelineRef.current.scrollTop = 0;
            }
            if (!recovery) trackScenarioAction('compute_result', { result: 'success', issue_count_bucket: bucketCount((data?.issues || []).length) });
            // Load the active draft for this scope unless the user has dirty edits from another scope.
            if (scenarioScopeKey) {
                try {
                    const draftData = await fetchScenarioDraft(scenarioScopeKey, controller.signal);
                    if (!isScopeCurrent()) return;
                    const activeDraft = draftData.activeDraft || null;
                    const versions = Array.isArray(draftData.versions) ? draftData.versions : [];
                    if (recovery?.scenario) {
                        applyScenarioConnectionRecovery({
                            activeDraft, idleActionState: scenarioDraftIdleActionState(), recovery,
                            pendingRecoveryRef: pendingConnectionRecoveryRef,
                            releaseOwnership: releaseConnectionRecoveryOwnership,
                            scenarioScopeKey, scopePayload, setConnectionRecoveryNotice,
                            setScenarioDraftMeta, setScenarioEditMode,
                            setScenarioOverrides, setScenarioUndoVersion, scenarioTimelineRef,
                            scenarioUndoStackRef, settingsDiscardedNotice: settingsDiscardedRecoveryNotice(), versions,
                        });
                    } else if (activeDraft) {
                        const overrides = normalizeScenarioDraftOverrides(activeDraft.overrides || {});
                        setScenarioOverrides(overrides);
                        setScenarioDraftMeta(prev => ({
                            ...prev,
                            activeDraft,
                            versions,
                            loadedVersionNumber: activeDraft.versionNumber || null,
                            baseDraftRevision: activeDraft.draftRevision || null,
                            savedOverrides: overrides,
                            scopePayload: activeDraft.scopePayload || scopePayload,
                            scopeKey: scenarioScopeKey,
                            dirtyState: 'clean',
                            pendingScopeChange: null,
                            loadingHistory: false,
                            ...scenarioDraftIdleActionState(),
                            staleDraft: null,
                            conflict: null,
                            message: '',
                            error: ''
                        }));
                    } else {
                        setScenarioOverrides({});
                        setScenarioDraftMeta(prev => ({
                            ...prev,
                            activeDraft: null,
                            versions,
                            loadedVersionNumber: null,
                            baseDraftRevision: null,
                            savedOverrides: {},
                            scopePayload,
                            scopeKey: scenarioScopeKey,
                            dirtyState: 'clean',
                            pendingScopeChange: null,
                            loadingHistory: false,
                            ...scenarioDraftIdleActionState(),
                            staleDraft: null,
                            conflict: null,
                            message: '',
                            error: ''
                        }));
                    }
                } catch (err) {
                    if (err.name === 'AbortError') throw err;
                    if (isAuthenticationRequiredError(err) || !isScopeCurrent()) return;
                    setScenarioOverrides({});
                    setScenarioDraftMeta(prev => ({
                        ...prev,
                        activeDraft: null,
                        versions: [],
                        loadedVersionNumber: null,
                        baseDraftRevision: null,
                        savedOverrides: {},
                        scopePayload,
                        scopeKey: scenarioScopeKey,
                        dirtyState: 'clean',
                        pendingScopeChange: null,
                        loadingHistory: false,
                        ...scenarioDraftIdleActionState(),
                        staleDraft: null,
                        conflict: null,
                        error: err.message || 'Failed to load scenario draft.'
                    }));
                }
            }
        } catch (err) {
            if (err.name === 'AbortError') {
                return;
            }
            if (isAuthenticationRequiredError(err) || !isScopeCurrent()) return;
            setScenarioError(err.message || 'Failed to run scenario.');
            if (!recovery) trackScenarioAction('compute_result', { result: 'failure' });
        } finally {
            cleanupSprintFetch(controller);
            if (scenarioRunControllerRef.current === controller) scenarioRunControllerRef.current = null;
            // A scope change already cleared the loading flag; a newer run owns it afterwards.
            if (isScopeCurrent()) setScenarioLoading(false);
        }
    };

    const scenarioTeamIds = React.useMemo(() => {
        // A Department with configured Teams only ever posts its own ids; the task-derived list stays for the legacy ENG Scenario of a Department without any.
        if (activeGroupTeamIds?.length) return resolveScenarioTeamIds({ isAllTeamsSelected, selectedTeamSet, activeGroupTeamIds });
        if (isAllTeamsSelected) {
            return teamOptions.filter(team => team.id !== 'all').map(team => team.id);
        }
        return Array.from(selectedTeamSet);
    }, [isAllTeamsSelected, selectedTeamSet, teamOptions, activeGroupTeamIds]);
    const scenarioScopeKey = React.useMemo(() => buildScenarioDraftScopeKey({
        sprintId: selectedSprint, groupId: activeGroupId, workModel, configurationId: workConfigurationId,
    }), [selectedSprint, activeGroupId, workModel, workConfigurationId]);
    // Request-generation guard: any change of Department, Sprint, work configuration or effective Team ids (the draft key omits Teams)
    // invalidates in-flight Scenario work. The ref follows the render, so a result arriving before the effect below still sees it.
    const scenarioScopeSignatureRef = React.useRef('');
    const scenarioScopeSignature = JSON.stringify([activeGroupId || '', selectedSprint || '', workModel || '', workConfigurationId || '', activeGroupTeamIds?.length ? scenarioTeamIds : null]);
    scenarioScopeSignatureRef.current = scenarioScopeSignature;
    const abortedScopeSignatureRef = React.useRef(scenarioScopeSignature);
    useEffect(() => {
        if (abortedScopeSignatureRef.current === scenarioScopeSignature) return;
        abortedScopeSignatureRef.current = scenarioScopeSignature;
        scenarioRunControllerRef.current?.abort();
        scenarioRunControllerRef.current = null;
        setScenarioLoading(false);
    }, [scenarioScopeSignature]);
    const scenarioOverridesSignature = React.useMemo(
        () => scenarioDraftOverridesSignature(scenarioOverrides),
        [scenarioOverrides]
    );
    const savedScenarioOverridesSignature = React.useMemo(
        () => scenarioDraftOverridesSignature(scenarioDraftMeta.savedOverrides),
        [scenarioDraftMeta.savedOverrides]
    );
    useEffect(() => {
        const dirtyState = scenarioOverridesSignature === savedScenarioOverridesSignature ? 'clean' : 'dirty';
        setScenarioDraftMeta(prev => {
            if (prev.dirtyState === 'conflict_remote' && prev.conflict) return prev;
            return prev.dirtyState === dirtyState ? prev : { ...prev, dirtyState };
        });
    }, [scenarioOverridesSignature, savedScenarioOverridesSignature]);
    const scenarioHasUnsavedChanges = scenarioOverridesSignature !== savedScenarioOverridesSignature;
    useConnectionScenarioRecovery({
        activeGroupId, availableSprints, groupsLoading,
        pendingRecoveryRef: pendingConnectionRecoveryRef,
        pendingShellRef: pendingShellAuthResumeRef,
        runScenario, scenarioScopeKey,
        releaseOwnership: releaseConnectionRecoveryOwnership,
        scenarioStartedRef: connectionRecoveryScenarioStartedRef,
        selectedSprint, setNotice: setConnectionRecoveryNotice,
        setStatus: setConnectionRecoveryStatus, showScenario, epmScenarioUnavailable, sprintsLoading,
        stagedRevision: connectionRecoveryStagedRevision, visibleControlGroups,
    });
    const scenarioHasStoredDraftScope = Boolean(
        scenarioDraftMeta.scopeKey
        && scenarioDraftMeta.scopePayload
        && Object.keys(scenarioDraftMeta.scopePayload).length > 0
    );
    const scenarioCanSaveDraft = scenarioHasUnsavedChanges
        && !scenarioDraftMeta.loadingHistory
        && !scenarioDraftMeta.saving
        && scenarioDraftMeta.dirtyState !== 'conflict_remote'
        && !scenarioDraftMeta.conflict
        && Boolean((scenarioData && scenarioScopeKey) || scenarioHasStoredDraftScope);
    const scenarioActiveDraftId = scenarioDraftMeta.activeDraft?.draftId || '';
    scenarioActiveDraftIdRef.current = scenarioActiveDraftId;
    scenarioScopeKeyRef.current = scenarioScopeKey;
    const isScenarioScopeDraftCurrent = React.useCallback((expectedScopeKey, expectedDraftId = '') => {
        if (scenarioScopeKeyRef.current !== expectedScopeKey) return false;
        if (expectedDraftId && scenarioActiveDraftIdRef.current !== expectedDraftId) return false;
        return true;
    }, []);
    const scenarioActiveDraftReady = Boolean(
        showScenario
        && scenarioData
        && scenarioActiveDraftId
        && scenarioDraftMeta.scopeKey === scenarioScopeKey
    );
    return {
        fetchScenarioDraft,
        pauseScenarioRealtime,
        postScenarioRealtimeJson,
        pollScenarioDraftEvents,
        saveScenarioDraftVersion,
        fetchScenarioDraftVersion,
        rollbackScenarioDraft,
        reloadScenarioDraftFromJira,
        buildScenarioDraftScope,
        runScenario,
        scenarioScopeKey,
        scenarioHasUnsavedChanges,
        scenarioCanSaveDraft,
        scenarioActiveDraftId,
        isScenarioScopeDraftCurrent,
        scenarioActiveDraftReady,
    };
}

import * as React from 'react';
import { streamEngBoard } from '../api/engBoardApi.js';
import { recordPerformanceLoad } from '../api/performanceApi.js';
import { createBoardLoadMeasurement, isAcceptedBoardTerminalSample } from './loadPerformance.js';
import { useEngBoardData } from './useEngBoardData.js';
import { buildStrictEngBoardViewModel } from './engBoardViewModel.js';
import { matchesEngBoardSearch } from './engBoardSearch.js';
import { useEngBoardFilters } from './useEngBoardFilters.js';
import { createEngBoardMutationCoordinator } from './engBoardMutationCoordinator.js';

const strictProjectClassifier = task => task.projectClassification;
const canonicalKeys = values => [...new Set((values || [])
    .map(value => String(value || '').trim().toUpperCase())
    .filter(value => /^[A-Z][A-Z0-9_]*-\d+$/.test(value)))].sort();

export function reconcileStrictBoardPatches(patches, data, pendingKeys = new Set()) {
    const accepted = { ...data.epicsByKey, ...data.childrenByKey };
    return Object.fromEntries(Object.entries(patches).flatMap(([key, fields]) => {
        if (pendingKeys.has(key) || !accepted[key]) return [[key, fields]];
        const retained = Object.fromEntries(Object.entries(fields).filter(([field, value]) => {
            const canonical = accepted[key][field === 'customfield_10004' ? 'storyPoints' : field];
            return JSON.stringify(canonical) !== JSON.stringify(value);
        }));
        return Object.keys(retained).length ? [[key, retained]] : [];
    }));
}

export function retainPendingBoardPatches(patches, pendingKeys) {
    return Object.fromEntries(Object.entries(patches || {}).filter(([key]) => pendingKeys?.has(key)));
}

export function useStrictEngBoardOwner({ active, backendUrl, departmentId, sprintId, groupRevision, strictScope = null,
    resolvedFocusColumnId, performanceGate, trackApiResult, onAuthRequired, freshnessBridge, workContext = null }) {
    const [issuePatchesByKey, setIssuePatchesByKey] = React.useState({});
    const mutationCoordinatorRef = React.useRef(null);
    if (!mutationCoordinatorRef.current) mutationCoordinatorRef.current = createEngBoardMutationCoordinator();
    const streamBoard = React.useCallback(
        options => streamEngBoard({ backendUrl, ...options }), [backendUrl]);
    const createMeasurement = React.useCallback(options => createBoardLoadMeasurement({
        enabled: performanceGate.enabled, ...options,
        emit: sample => {
            void recordPerformanceLoad(backendUrl, sample).catch(() => {});
            if (isAcceptedBoardTerminalSample(sample)) trackApiResult('eng_board', {
                featureName: 'eng_board', method: 'GET', status: sample.outcome === 'success' ? 200 : 503,
                durationMs: sample.durationMs, cacheState: sample.cacheState, scopeType: sample.scopeType,
            });
        },
    }), [backendUrl, performanceGate, trackApiResult]);
    const data = useEngBoardData({ active, departmentId, inheritedSprintId: sprintId, groupRevision, strictScope,
        resolvedFocusColumnId, streamBoard, createMeasurement, onAuthRequired,
        beforeCommit: (data, guard, deniedEpicKeys, observation) => freshnessBridge?.current?.beforeCommit?.(data, deniedEpicKeys || observation ? { deniedEpicKeys, ...observation } : null, guard),
        afterCommit: (bridge, data) => {
            setIssuePatchesByKey(previous => reconcileStrictBoardPatches(previous, data, freshnessBridge?.current?.pendingKeys?.()));
            return freshnessBridge?.current?.afterCommit?.(bridge);
        } });
    const refresh = React.useCallback(async options => {
        const outcome = await data.refresh(options);
        if (outcome === 'success' && options?.source !== 'automatic') setIssuePatchesByKey(previous => retainPendingBoardPatches(previous, freshnessBridge?.current?.pendingKeys?.() ?? new Set()));
        return outcome;
    }, [data.refresh]);
    React.useEffect(() => setIssuePatchesByKey({}),
        [departmentId, data.scope?.type, data.scope?.sprintId, workContext?.digest]);
    const applyIssueField = React.useCallback((issueKey, fieldName, fieldValue) => {
        if (!active) return false;
        setIssuePatchesByKey(previous => ({ ...previous,
            [issueKey]: { ...(previous[issueKey] || {}), [fieldName === 'customfield_10004' ? 'storyPoints' : fieldName]: fieldValue } }));
        return true;
    }, [active]);
    return { data, issuePatchesByKey, refresh, applyIssueField,
        mutationCoordinator: active ? mutationCoordinatorRef.current : null };
}

export function useStrictEngBoardPresentation({ active, owner, savedBoard, legacyFilterInput,
    searchQuery, showBoard, visibleTaskCount, trackSearch, workModel, entityNames }) {
    const model = React.useMemo(() => buildStrictEngBoardViewModel(owner.data.displayData, {
        savedBoard, issuePatchesByKey: owner.issuePatchesByKey,
    }), [owner.data.displayData, savedBoard, owner.issuePatchesByKey]);
    const filterState = useEngBoardFilters({ ...legacyFilterInput,
        isTechTask: active ? strictProjectClassifier : legacyFilterInput.isTechTask,
        strictEpicGroups: active ? model.epicGroups : null,
        filtersEnabled: !active || model.authoritative, workModel, names: entityNames || undefined,
    });
    React.useEffect(() => {
        if (active && !model.membershipAuthoritative) return;
        const count = filterState.boardEpicGroups.filter(group => matchesEngBoardSearch(
            { key: group.key, ...group.epic }, searchQuery)).length;
        trackSearch(searchQuery, showBoard ? count : visibleTaskCount);
    }, [active, model.membershipAuthoritative, filterState.boardEpicGroups,
        searchQuery, showBoard, visibleTaskCount, trackSearch]);
    const workItemKeys = React.useMemo(() => active && model.childrenAuthoritative
        ? canonicalKeys(filterState.boardEpicGroupsFiltered.flatMap(
            group => (group.tasks || []).map(task => task.key))) : [],
    [active, model.childrenAuthoritative, filterState.boardEpicGroupsFiltered]);
    return { ...filterState, model, workItemKeys };
}

export function strictEngBoardViewProps({ active, owner, model, legacyLoading, legacyError, legacyRetry }) {
    const errorCode = owner.data.error?.code;
    const setupError = {
        board_scope_model_mismatch: 'This Board scope is unavailable for the viewed quarter. Choose a Sprint or the available Board scope.',
        board_allocations_required: 'Add Allocation values in Department settings, then retry.',
        board_allocation_field_required: 'Ask a workspace tool administrator to configure the Initiative Allocation field, then retry.',
    }[errorCode];
    const strictError = setupError || (errorCode === 'scope_too_large'
        ? model.stale
            ? 'Refresh reached the Board limit.'
            : 'Board limit reached; this result is incomplete.'
        : owner.data.error
            ? `Board load failed: ${String(errorCode || 'jira_unavailable').replaceAll('_', ' ')}.`
            : null);
    return {
        strictColumns: active ? model.columns : null,
        loading: active ? owner.data.status === 'loading' : legacyLoading,
        error: active ? strictError : legacyError,
        onRetry: active ? owner.data.retry : legacyRetry,
        authorityPending: active && !model.authoritative,
        stale: active && model.stale,
        onResolvedFocusChange: active ? owner.data.setResolvedFocus : undefined,
    };
}

export function strictEngBoardMutationProps({ active, scopeType, coordinator, refresh, sourceSurface,
    loadLegacy, retrySubtasks }) {
    return {
        status: { mutationCoordinator: coordinator,
            onTransitionSuccessRefresh: async ({ affectedSubtaskStoryKeys = [] } = {}) => {
                // One confirmed move never reloads the Board: the settled local patch already places
                // the card, and the next scheduled read reconciles and drops it.
                if (!active && sourceSurface !== 'board') loadLegacy();
                if (!active) affectedSubtaskStoryKeys.forEach(key => retrySubtasks({ key }));
            } },
        priority: { mutationCoordinator: coordinator,
            onPrioritySuccessRefresh: async () => {
                if (active) await refresh();
                else if (sourceSurface !== 'board') loadLegacy();
            } },
        projectTrack: { mutationCoordinator: coordinator,
            onProjectTrackSuccessRefresh: () => active ? refresh() : Promise.resolve() },
        onFieldConfirmed({ issueKey, field, value, response, role, sourceSurface: editSurface }, applyField) {
            applyField(issueKey, field === 'storyPoints' ? 'customfield_10004' : field, value, ...(field === 'assignee' ? [{ role, sourceSurface: editSurface, outcome: response?.result }] : []));
            if (editSurface !== 'board' || !['sprint', 'storyPoints'].includes(field)) return;
            if (response?.updated) applyField(issueKey, 'updated', response.updated);
            if (field !== 'sprint' || response?.result === 'unchanged') return;
            if (!active) loadLegacy();
            else if (scopeType === 'sprint') refresh();
        },
    };
}

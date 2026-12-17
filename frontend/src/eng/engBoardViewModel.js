// Pure adapter between the strict Board frame owner and the existing Board presentation model.
// Wire identity and membership stay authoritative here; presentation-only saved settings are
// joined by stable column id. No fetch, React state, capability decision or legacy fallback lives
// in this module.

import { computeEpicStatusCountProgress } from './engBoardCardModel.js';
import { buildBoardColumns, resolveBoardColumnOwner, UNCONFIGURED_COLUMN_ID } from './engBoardColumns.js';
import { epicStatusName, sumEpicStoryPoints } from './engTaskUtils.js';

function adaptColumn(column, savedById) {
    const saved = savedById.get(column.id) || {};
    return {
        id: column.id,
        name: column.name,
        colour: column.color,
        statuses: (column.statusNames || []).slice(),
        terminal: Boolean(column.terminal),
        star: Boolean(saved.star),
        ...(saved.defaultDropStatus ? { defaultDropStatus: saved.defaultDropStatus } : {}),
        min: saved.min ?? null,
        max: saved.max ?? null,
        isUnconfigured: column.id === UNCONFIGURED_COLUMN_ID,
    };
}

export function adaptStrictBoardChild(child, patch = null) {
    const current = patch ? { ...child, ...patch } : child;
    return {
        key: current.key,
        projectClassification: current.projectClassification,
        fields: {
            epicKey: current.epicKey,
            summary: current.summary,
            status: current.status,
            priority: current.priority,
            issuetype: current.issueType,
            assignee: current.assignee,
            updated: current.updated,
            customfield_10004: current.storyPoints,
            team: current.team,
            teamId: current.team?.id || '',
            teamName: current.team?.name || '',
            project: current.project,
            sprintIds: (current.sprintIds || []).slice(),
            ...(patch?.sprint ? { sprint: patch.sprint } : {}),
        },
    };
}

function adaptEpic(epic) {
    const parentType = String(epic.parent?.issueType?.name || '').trim().toLowerCase();
    return {
        ...epic,
        initiative: parentType === 'initiative'
            ? { key: epic.parent.key, summary: epic.parent.summary }
            : null,
    };
}

function provisionalMembership(columns, epics) {
    const result = Object.fromEntries(columns.map((column) => [column.id, []]));
    Object.values(epics).forEach((epic) => {
        if (Object.prototype.hasOwnProperty.call(result, epic.columnId)) result[epic.columnId].push(epic.key);
    });
    return result;
}

export function buildStrictEngBoardViewModel(
    displayData = {}, { savedBoard = null, issuePatchesByKey = {} } = {},
) {
    const wireColumns = displayData.columns || [];
    const savedById = new Map((savedBoard?.columns || []).map((column) => [column.id, column]));
    const columnConfigs = wireColumns.map((column) => adaptColumn(column, savedById));
    const epicsByKey = {
        ...(displayData.candidateEpicsByKey || {}),
        ...(displayData.epicsByKey || {}),
    };
    const childrenByEpic = {};
    Object.values(displayData.childrenByKey || {}).forEach((child) => {
        if (!childrenByEpic[child.epicKey]) childrenByEpic[child.epicKey] = [];
        childrenByEpic[child.epicKey].push(adaptStrictBoardChild(child, issuePatchesByKey[child.key]));
    });
    const progressByEpic = Object.fromEntries(Object.values(displayData.progressByColumn || {})
        .flatMap(column => (column.byEpic || []).map(progress => [progress.epicKey, progress])));
    const epicGroups = Object.values(epicsByKey).map((epic) => {
        const tasks = childrenByEpic[epic.key] || [];
        const childrenIncomplete = !displayData.childrenAuthoritative
            && displayData.columnAuthority?.[epic.columnId] !== true;
        const progress = progressByEpic[epic.key];
        return {
            childrenIncomplete,
            childrenLoading: childrenIncomplete && !displayData.terminal && !displayData.columnErrors?.[epic.columnId],
            childProgress: childrenIncomplete && progress
                ? computeEpicStatusCountProgress(progress.statusCounts, progress.loadedChildren) : null,
            key: epic.key,
            epic: adaptEpic({ ...epic, ...(issuePatchesByKey[epic.key] || {}) }),
            tasks,
            storyPoints: sumEpicStoryPoints(tasks),
            parentSummary: epic.parent?.summary || null,
        };
    });
    const derivedMembership = provisionalMembership(wireColumns, epicsByKey);
    const explicitMembership = displayData.columnEpicKeys || {};
    const columnEpicKeys = Object.fromEntries(wireColumns.map((column) => [
        column.id,
        Object.prototype.hasOwnProperty.call(explicitMembership, column.id)
            ? explicitMembership[column.id].slice()
            : derivedMembership[column.id],
    ]));

    // A status edit is shown before the refetch confirms it, so a patched Epic moves to the column
    // that owns its new status now, by the same ownership rule the server applies. Unpatched Epics
    // keep the server's membership, which stays authoritative.
    const ownerOf = resolveBoardColumnOwner(columnConfigs);
    if (ownerOf) {
        Object.entries(issuePatchesByKey).forEach(([key, patch]) => {
            if (!patch || !Object.prototype.hasOwnProperty.call(patch, 'status') || !epicsByKey[key]) return;
            const target = ownerOf(epicStatusName(patch));
            const source = wireColumns.find((column) => columnEpicKeys[column.id].includes(key));
            if (!source || source.id === target) return;
            columnEpicKeys[source.id] = columnEpicKeys[source.id].filter((member) => member !== key);
            columnEpicKeys[target].push(key);
        });
    }

    return {
        columns: buildBoardColumns({ columns: columnConfigs, epicGroups, columnEpicKeys }),
        epicGroups,
        columnEpicKeys,
        progressByColumn: displayData.progressByColumn || {},
        columnErrors: displayData.columnErrors || {},
        membershipAuthoritative: Boolean(displayData.membershipAuthoritative),
        childrenAuthoritative: Boolean(displayData.childrenAuthoritative),
        authoritative: Boolean(displayData.membershipAuthoritative && displayData.childrenAuthoritative),
        stale: Boolean(displayData.stale),
    };
}

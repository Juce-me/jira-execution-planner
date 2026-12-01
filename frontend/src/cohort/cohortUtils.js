import { catalogContextKey } from '../workStructure/configurationContext.js';

const TERMINAL_STATUS_KEYS = new Set(['done', 'killed', 'incomplete', 'postponed']);

export const LEAD_TIMES_MODES = Object.freeze(['created', 'closed', 'last_n']);
export const LEAD_TIMES_LAST_N_OPTIONS = Object.freeze([30, 50, 60]);

// The status toggles each mode shows, in button order. Closed and Last N list closed Epics only, so they have no In Progress or Postponed toggle.
export const LEAD_TIMES_STATUS_KEYS = Object.freeze({
    created: Object.freeze(['done', 'open', 'killed', 'incomplete', 'postponed']),
    closed: Object.freeze(['done', 'killed', 'incomplete']),
    last_n: Object.freeze(['done', 'killed', 'incomplete']),
});
// The toggles a Lead Times view starts with; useStatsState.js and statsGroupState.js hold the same literal, pinned by tests/test_share_view_codec.js.
export const LEAD_TIMES_DEFAULT_STATUS_TOGGLES = Object.freeze({ done: true, open: true, killed: false, incomplete: false, postponed: false });

export function resolveLeadTimesMode(value) {
    return LEAD_TIMES_MODES.includes(value) ? value : 'created';
}

export function resolveLeadTimesLastN(value) {
    const parsed = Number(value);
    return LEAD_TIMES_LAST_N_OPTIONS.includes(parsed) ? parsed : LEAD_TIMES_LAST_N_OPTIONS[0];
}

// The Created body is exactly what Lead Times has always sent (frozen by the request-contract specs);
// only the closed modes add `mode`. Last N takes no quarters: after promotion it names the selected
// configuration instead, and the viewed quarter only selects it (N stays client-only). `context` is the
// accepted work-configuration context; null keeps every unpromoted body byte-identical.
export function buildCohortRequest({ mode, startQuarter, endQuarter, teamIds, components, adHocCapacityEpics, context = null }) {
    if (mode === 'last_n') {
        const selector = context
            ? { quarter: context.quarter, configurationId: context.id, configurationRevision: String(context.revision) }
            : {};
        return { mode, ...selector, teamIds, components, adHocCapacityEpics, refresh: false };
    }
    const body = { startQuarter, endQuarter, teamIds, components, adHocCapacityEpics, refresh: false };
    return mode === 'closed' ? { mode, ...body } : body;
}

// Browser cache identity. Unpromoted keys are unchanged. Promoted keys add the selected configuration's
// id/revision/digest; the viewed quarter is intent, not a cache dimension, so a quarter change inside one
// unchanged configuration reuses the fetched window and an era or revision change never does.
export function buildCohortQueryKey({ mode, startQuarter, endQuarter, closedStartQuarter, closedEndQuarter, scopeKey, context = null }) {
    const configuration = context ? `::cfg:${catalogContextKey(context)}` : '';
    if (mode === 'last_n') return context ? `last_n${configuration}::${scopeKey}` : `last_n::::::${scopeKey}`;
    const closedMode = mode === 'closed';
    const start = String((closedMode ? closedStartQuarter : startQuarter) || '').trim();
    const end = String((closedMode ? closedEndQuarter : endQuarter) || '').trim();
    if (!start || !end) return '';
    const key = `${start}::${end}::${scopeKey}${configuration}`;
    return closedMode ? `closed::${key}` : key;
}

// A late Last N completion is admitted only for the configuration and report scope that requested it.
export const admitCohortResult = (requestedKey, currentKey) => Boolean(requestedKey) && requestedKey === currentKey;

export const COHORT_CONFIGURATION_CODES = Object.freeze(['configuration_required', 'configuration_scope_changed', 'configuration_incomplete']);
const COHORT_CONFIGURATION_MESSAGES = Object.freeze({
    configuration_required: 'Choose a quarter with a configured project structure to load Lead Times.',
    configuration_scope_changed: 'The project configuration changed. Refresh to load Lead Times for the current configuration.',
    configuration_incomplete: 'This quarter\u2019s project configuration is incomplete. Finish its setup in admin settings.',
});

// The configuration failure a 409 carries, or null. Callers keep held data and never replay the request.
export function cohortConfigurationFailure(status, payload) {
    if (status !== 409) return null;
    const code = payload?.error;
    return COHORT_CONFIGURATION_CODES.includes(code) ? { code, message: COHORT_CONFIGURATION_MESSAGES[code] } : null;
}

export function parseIsoDate(value) {
    if (!value || typeof value !== 'string') return null;
    const parsed = new Date(`${value}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed;
}

export function toIsoDate(value) {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) return '';
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

export function getCurrentQuarterLabel(referenceDate = new Date()) {
    const quarter = Math.floor(referenceDate.getMonth() / 3) + 1;
    return `${referenceDate.getFullYear()}Q${quarter}`;
}

export function shiftQuarterLabel(label, delta) {
    const match = String(label || '').match(/^(\d{4})Q([1-4])$/i);
    if (!match) return label;
    const year = Number(match[1]);
    const quarter = Number(match[2]);
    const absolute = (year * 4) + (quarter - 1) + Number(delta || 0);
    const nextYear = Math.floor(absolute / 4);
    const nextQuarter = (absolute % 4) + 1;
    return `${nextYear}Q${nextQuarter}`;
}

function quarterOrdinal(label) {
    const match = String(label || '').trim().match(/^(\d{4})Q([1-4])$/i);
    if (!match) return null;
    return (Number(match[1]) * 4) + Number(match[2]) - 1;
}

export function compareQuarterLabels(left, right) {
    const leftOrdinal = quarterOrdinal(left);
    const rightOrdinal = quarterOrdinal(right);
    if (leftOrdinal === null || rightOrdinal === null) return null;
    return Math.sign(leftOrdinal - rightOrdinal);
}

export function buildQuarterOptions(endQuarter, total = 12) {
    const safeTotal = Math.max(1, Number(total) || 12);
    const anchor = String(endQuarter || '').trim() || getCurrentQuarterLabel();
    const options = [];
    for (let offset = safeTotal - 1; offset >= 0; offset -= 1) {
        options.push(shiftQuarterLabel(anchor, -offset));
    }
    return options;
}

export function normalizeCohortStatus(value) {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw) return 'open';
    if (raw === 'done') return 'done';
    if (raw === 'killed') return 'killed';
    if (raw === 'incomplete') return 'incomplete';
    if (raw === 'postponed') return 'postponed';
    return 'open';
}

function normalizeCohortJiraStatus(value) {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function getCohortDisplayStatus(issue, fallback = 'Open') {
    const jiraStatus = String(issue?.jiraStatus || '').trim();
    if (jiraStatus) return jiraStatus;
    const status = normalizeCohortStatus(issue?.status);
    if (status === 'done') return 'Done';
    if (status === 'killed') return 'Killed';
    if (status === 'incomplete') return 'Incomplete';
    if (status === 'postponed') return 'Postponed';
    return String(issue?.status || fallback).trim() || fallback;
}

export function isTerminalCohortStatus(statusKey) {
    return TERMINAL_STATUS_KEYS.has(normalizeCohortStatus(statusKey));
}

export function periodKeyFromDate(dateValue, groupBy) {
    if (!(dateValue instanceof Date) || Number.isNaN(dateValue.getTime())) return '';
    if (groupBy === 'month') {
        const month = String(dateValue.getMonth() + 1).padStart(2, '0');
        return `${dateValue.getFullYear()}-${month}`;
    }
    const quarter = Math.floor(dateValue.getMonth() / 3) + 1;
    return `${dateValue.getFullYear()}Q${quarter}`;
}

export function computeElapsedPeriods(createdDate, terminalDate, groupBy) {
    if (!(createdDate instanceof Date) || Number.isNaN(createdDate.getTime())) return null;
    if (!(terminalDate instanceof Date) || Number.isNaN(terminalDate.getTime())) return null;
    if (terminalDate < createdDate) return null;
    if (groupBy === 'month') {
        const createdIndex = (createdDate.getFullYear() * 12) + createdDate.getMonth();
        const terminalIndex = (terminalDate.getFullYear() * 12) + terminalDate.getMonth();
        return Math.max(0, terminalIndex - createdIndex);
    }
    const createdQuarter = Math.floor(createdDate.getMonth() / 3);
    const terminalQuarter = Math.floor(terminalDate.getMonth() / 3);
    const createdIndex = (createdDate.getFullYear() * 4) + createdQuarter;
    const terminalIndex = (terminalDate.getFullYear() * 4) + terminalQuarter;
    return Math.max(0, terminalIndex - createdIndex);
}

export function elapsedLabel(index, groupBy) {
    return `${groupBy === 'month' ? 'M' : 'Q'}+${index}`;
}

function startOfPeriod(dateValue, groupBy) {
    if (!(dateValue instanceof Date) || Number.isNaN(dateValue.getTime())) return null;
    if (groupBy === 'month') {
        return new Date(dateValue.getFullYear(), dateValue.getMonth(), 1);
    }
    const quarterStartMonth = Math.floor(dateValue.getMonth() / 3) * 3;
    return new Date(dateValue.getFullYear(), quarterStartMonth, 1);
}

function nextPeriodStart(dateValue, groupBy) {
    if (!(dateValue instanceof Date) || Number.isNaN(dateValue.getTime())) return null;
    if (groupBy === 'month') {
        return new Date(dateValue.getFullYear(), dateValue.getMonth() + 1, 1);
    }
    return new Date(dateValue.getFullYear(), dateValue.getMonth() + 3, 1);
}

export function filterCohortIssues(issues, filters = {}) {
    const source = Array.isArray(issues) ? issues : [];
    const projectFilter = String(filters.projectKey || 'all');
    const excludeAdHoc = Boolean(filters.excludeAdHoc);
    const closedOnly = Boolean(filters.closedOnly);
    const statusToggles = filters.statusToggles || {};
    const excludedKeys = filters.excludeEpicKeys instanceof Set
        ? filters.excludeEpicKeys
        : new Set(Array.isArray(filters.excludeEpicKeys) ? filters.excludeEpicKeys : []);
    return source.filter((issue) => {
        const issueKey = String(issue?.key || '').trim();
        if (issueKey && excludedKeys.has(issueKey)) {
            return false;
        }
        // A collapsed lineage row (statsLineage.js) is hidden when any member is excluded and matches any member's project.
        const memberKeys = Array.isArray(issue?.lineage?.memberKeys) ? issue.lineage.memberKeys : [];
        if (memberKeys.some((key) => excludedKeys.has(key))) {
            return false;
        }
        const projects = Array.isArray(issue?.memberProjectKeys) ? issue.memberProjectKeys : [String(issue?.projectKey || '')];
        if (projectFilter !== 'all' && !projects.includes(projectFilter)) {
            return false;
        }
        if (excludeAdHoc && String(issue?.capacityType || '') === 'ad_hoc') {
            return false;
        }
        const status = normalizeCohortStatus(issue?.status);
        if (closedOnly && (status === 'open' || status === 'postponed')) {
            return false;
        }
        if (statusToggles && Object.prototype.hasOwnProperty.call(statusToggles, status)) {
            return Boolean(statusToggles[status]);
        }
        return true;
    });
}

export function aggregateCohortSummary(issues) {
    const source = Array.isArray(issues) ? issues : [];
    const summary = {
        total: source.length,
        done: 0,
        killed: 0,
        incomplete: 0,
        postponed: 0,
        open: 0,
        inProgress: 0,
        awaitingValidation: 0,
        resolvedWithDate: 0,
        lineages: 0,
        heldBack: 0
    };
    source.forEach((issue) => {
        const status = normalizeCohortStatus(issue?.status);
        summary[status] += 1;
        if (issue?.lineage?.headKey) summary.lineages += 1;
        if (issue?.lineage?.state === 'ambiguous') summary.heldBack += 1;
        const jiraStatus = normalizeCohortJiraStatus(issue?.jiraStatus || issue?.status);
        if (jiraStatus === 'in progress') {
            summary.inProgress += 1;
        }
        if (jiraStatus === 'awaiting validation') {
            summary.awaitingValidation += 1;
        }
        if (status !== 'open' && issue?.terminalDate) {
            summary.resolvedWithDate += 1;
        }
    });
    return summary;
}

export function deriveProjectOptions(issues) {
    const source = Array.isArray(issues) ? issues : [];
    const map = new Map();
    // Lineage members count before the collapse, so a Legacy project stays selectable for its DELIVERY-headed rows.
    const keys = source.flatMap((issue) => [issue?.projectKey, ...(Array.isArray(issue?.lineage?.members) ? issue.lineage.members.map((item) => item?.projectKey) : [])]);
    keys.forEach((value) => {
        const key = String(value || '').trim();
        if (!key || map.has(key)) return;
        map.set(key, { value: key, label: key });
    });
    return [{ value: 'all', label: 'All Projects' }, ...Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label))];
}

const compareKeys = (left, right) => {
    const a = String(left || '');
    const b = String(right || '');
    if (a < b) return -1;
    return a > b ? 1 : 0;
};

// Newest terminal day first, ties by Epic key in codepoint order (the server ranks the same way).
export function selectLastClosedEpics(issues, count) {
    const limit = Math.max(0, Math.floor(Number(count)) || 0);
    return (Array.isArray(issues) ? issues : [])
        .map((issue) => ({ issue, day: parseIsoDate(issue?.terminalDate) }))
        .filter((entry) => entry.day)
        .sort((a, b) => (b.day - a.day) || compareKeys(a.issue?.key, b.issue?.key))
        .slice(0, limit)
        .map((entry) => entry.issue);
}

export function createdRangeOf(issues) {
    let earliest = null;
    let latest = null;
    (Array.isArray(issues) ? issues : []).forEach((issue) => {
        const created = parseIsoDate(issue?.createdDate);
        if (!created) return;
        if (!earliest || created < earliest) earliest = created;
        if (!latest || created > latest) latest = created;
    });
    return earliest ? { startDate: toIsoDate(earliest), endDate: toIsoDate(latest) } : null;
}

export function buildCohortGridModel(issues, options = {}) {
    const source = Array.isArray(issues) ? issues : [];
    const groupBy = options.groupBy === 'month' ? 'month' : 'quarter';
    const maxColumnsBudget = Math.max(1, Number(options.maxColumns) || (groupBy === 'month' ? 30 : 12));
    const overflowColumn = Boolean(options.overflowColumn);
    let overflowUsed = false;
    const rangeStartDate = parseIsoDate(options.rangeStartDate);
    const rangeEndDate = parseIsoDate(options.rangeEndDate);
    const rowMap = new Map();
    let maxElapsed = 0;

    source.forEach((issue) => {
        const createdDate = parseIsoDate(issue?.createdDate);
        if (!createdDate) return;
        const periodStart = startOfPeriod(createdDate, groupBy);
        const rowKey = periodKeyFromDate(createdDate, groupBy);
        if (!rowKey) return;
        const row = rowMap.get(rowKey) || {
            key: rowKey,
            label: rowKey,
            startDate: periodStart || createdDate,
            totalCreated: 0,
            openCount: 0,
            cells: new Map(),
            sampleByCell: new Map(),
            statusByCell: new Map(),
            overflow: null
        };
        row.totalCreated += 1;
        if (createdDate < row.startDate) {
            row.startDate = createdDate;
        }

        const status = normalizeCohortStatus(issue?.status);
        const terminalDate = parseIsoDate(issue?.terminalDate);
        if (status === 'open') {
            row.openCount += 1;
        } else if (terminalDate) {
            const elapsed = computeElapsedPeriods(createdDate, terminalDate, groupBy);
            if (overflowColumn && elapsed !== null && elapsed >= maxColumnsBudget) {
                // Elapsed past the budget is summed into one trailing column instead of vanishing from every cell.
                const bucket = row.overflow || (row.overflow = {
                    count: 0, samples: [], statusCounts: { done: 0, killed: 0, incomplete: 0, postponed: 0 }
                });
                bucket.count += 1;
                bucket.statusCounts[status] = (bucket.statusCounts[status] || 0) + 1;
                if (bucket.samples.length < 5) {
                    bucket.samples.push({ key: issue?.key || '', summary: issue?.summary || '', status, terminalDate: issue?.terminalDate || '' });
                }
                overflowUsed = true;
            } else if (elapsed !== null && elapsed <= maxColumnsBudget) {
                maxElapsed = Math.max(maxElapsed, elapsed);
                row.cells.set(elapsed, (row.cells.get(elapsed) || 0) + 1);
                const statusCounts = row.statusByCell.get(elapsed) || {
                    done: 0,
                    killed: 0,
                    incomplete: 0,
                    postponed: 0
                };
                statusCounts[status] = (statusCounts[status] || 0) + 1;
                row.statusByCell.set(elapsed, statusCounts);
                const sampleList = row.sampleByCell.get(elapsed) || [];
                if (sampleList.length < 5) {
                    sampleList.push({
                        key: issue?.key || '',
                        summary: issue?.summary || '',
                        status,
                        terminalDate: issue?.terminalDate || ''
                    });
                    row.sampleByCell.set(elapsed, sampleList);
                }
            }
        }

        rowMap.set(rowKey, row);
    });

    const sequenceStart = startOfPeriod(rangeStartDate, groupBy);
    const sequenceEnd = startOfPeriod(rangeEndDate, groupBy);
    if (sequenceStart && sequenceEnd && sequenceStart <= sequenceEnd) {
        let cursor = new Date(sequenceStart.getTime());
        while (cursor <= sequenceEnd) {
            const rowKey = periodKeyFromDate(cursor, groupBy);
            if (rowKey && !rowMap.has(rowKey)) {
                rowMap.set(rowKey, {
                    key: rowKey,
                    label: rowKey,
                    startDate: new Date(cursor.getTime()),
                    totalCreated: 0,
                    openCount: 0,
                    cells: new Map(),
                    sampleByCell: new Map(),
                    statusByCell: new Map(),
                    overflow: null
                });
            }
            const next = nextPeriodStart(cursor, groupBy);
            if (!next) break;
            cursor = next;
        }
    }

    const rows = Array.from(rowMap.values()).sort((a, b) => a.startDate - b.startDate);
    const columns = Array.from({ length: maxElapsed + 1 }).map((_, index) => ({
        index,
        key: elapsedLabel(index, groupBy),
        label: elapsedLabel(index, groupBy)
    }));
    if (overflowUsed) {
        // Appended at its array position, so columns[i].index === i holds for every consumer.
        const overflowLabel = `${elapsedLabel(maxColumnsBudget, groupBy)}+`;
        columns.push({ index: columns.length, key: overflowLabel, label: overflowLabel, overflow: true });
    }

    let maxCellCount = 0;
    const normalizedRows = rows.map((row) => {
        const cells = columns.map((column) => {
            if (column.overflow) {
                const bucket = row.overflow;
                const overflowCount = bucket ? bucket.count : 0;
                maxCellCount = Math.max(maxCellCount, overflowCount);
                return {
                    index: column.index,
                    count: overflowCount,
                    samples: bucket ? bucket.samples : [],
                    statusCounts: bucket ? bucket.statusCounts : { done: 0, killed: 0, incomplete: 0, postponed: 0 }
                };
            }
            const count = row.cells.get(column.index) || 0;
            maxCellCount = Math.max(maxCellCount, count);
            return {
                index: column.index,
                count,
                samples: row.sampleByCell.get(column.index) || [],
                statusCounts: row.statusByCell.get(column.index) || {
                    done: 0,
                    killed: 0,
                    incomplete: 0,
                    postponed: 0
                }
            };
        });
        return {
            key: row.key,
            label: row.label,
            totalCreated: row.totalCreated,
            openCount: row.openCount,
            cells
        };
    });

    const resolvedCount = normalizedRows.reduce((sum, row) => {
        return sum + row.cells.reduce((rowSum, cell) => rowSum + cell.count, 0);
    }, 0);

    return {
        groupBy,
        columns,
        rows: normalizedRows,
        maxCellCount,
        totals: {
            created: source.length,
            resolvedWithDate: resolvedCount
        }
    };
}

// A collapsed lineage row's Legacy sources, for its `· from …` text; nothing for any other row.
const lineageSources = (issue) => (Array.isArray(issue?.lineage?.sourceKeys) ? { lineageSourceKeys: issue.lineage.sourceKeys } : {});

export function buildOpenEpicsBars(issues, options = {}) {
    const source = Array.isArray(issues) ? issues : [];
    const groupBy = options.groupBy === 'month' ? 'month' : 'quarter';
    const rowKey = options.rowKey || null;
    const todayDate = options.today instanceof Date ? options.today : new Date();
    const explicitLimit = Number(options.limit);
    const limit = Number.isFinite(explicitLimit) && explicitLimit > 0
        ? Math.max(1, explicitLimit)
        : null;

    const rows = source
        .filter((issue) => {
            const status = normalizeCohortStatus(issue?.status);
            if (status !== 'open') return false;
            const createdDate = parseIsoDate(issue?.createdDate);
            if (!createdDate) return false;
            if (!rowKey) return true;
            return periodKeyFromDate(createdDate, groupBy) === rowKey;
        })
        .map((issue) => {
            const createdDate = parseIsoDate(issue?.createdDate);
            const daysOpen = createdDate
                ? Math.max(0, Math.floor((todayDate.getTime() - createdDate.getTime()) / (1000 * 60 * 60 * 24)))
                : 0;
            return {
                key: issue?.key || '',
                summary: issue?.summary || '',
                status: getCohortDisplayStatus(issue, 'Open'),
                projectKey: issue?.projectKey || '',
                teamName: issue?.team?.name || 'Unknown Team',
                assigneeName: issue?.assignee?.name || 'Unassigned',
                daysOpen,
                ...lineageSources(issue)
            };
        })
        .sort((a, b) => b.daysOpen - a.daysOpen);
    return limit ? rows.slice(0, limit) : rows;
}

export function buildCompletedEpicsBars(issues, options = {}) {
    const source = Array.isArray(issues) ? issues : [];
    const groupBy = options.groupBy === 'month' ? 'month' : 'quarter';
    const rowKey = options.rowKey || null;
    const explicitLimit = Number(options.limit);
    const limit = Number.isFinite(explicitLimit) && explicitLimit > 0
        ? Math.max(1, explicitLimit)
        : null;

    const rows = source
        .filter((issue) => {
            const status = normalizeCohortStatus(issue?.status);
            if (status === 'open') return false;
            if (!Number.isFinite(Number(issue?.leadTimeDays))) return false;
            const createdDate = parseIsoDate(issue?.createdDate);
            if (!createdDate) return false;
            if (!rowKey) return true;
            return periodKeyFromDate(createdDate, groupBy) === rowKey;
        })
        .map((issue) => ({
            key: issue?.key || '',
            summary: issue?.summary || '',
            status: getCohortDisplayStatus(issue, ''),
            projectKey: issue?.projectKey || '',
            teamName: issue?.team?.name || 'Unknown Team',
            assigneeName: issue?.assignee?.name || 'Unassigned',
            daysOpen: Math.max(0, Number(issue?.leadTimeDays || 0)),
            ...lineageSources(issue)
        }))
        .sort((a, b) => b.daysOpen - a.daysOpen);
    return limit ? rows.slice(0, limit) : rows;
}

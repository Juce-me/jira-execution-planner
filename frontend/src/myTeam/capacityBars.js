import { showsPersonRow } from './myTeamPeople.js';
import { SECONDS_PER_SP, formatLoggedPoints } from './myTeamWorklogs.js';
import { deriveDefaultBoardColumns, resolveBoardColumnOwner } from '../eng/engBoardColumns.js';

// My Team capacity bars and the Team cohort's buckets and People rows (#311 Task 4, spec sections 6 and 8). Pure functions.
// Buckets follow the Department's board status mapping (the #262 helper): the first live column is Left (To Do work), the
// last is Done, any column between them is In progress; with no board, the default To Do / In Progress / Done rule.
// Killed work is not counted (the #262 Team-mode rule).

const DEFAULT_BUCKETS = { 'To Do': 'left', 'In Progress': 'inProgress', Done: 'done' };
const statusOf = (issue) => String(issue?.fields?.status?.name || '').trim();

// Story Points from the shaped item; a missing or non-numeric value is null, never 0.
export function storyPointsOf(issue) {
    const raw = issue?.fields?.customfield_10004;
    if (raw === null || raw === undefined || raw === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
}

function statusBucketer(boardColumns, issues) {
    const configured = (boardColumns || []).filter((column) => (column?.statuses || []).length > 0);
    if (configured.length) {
        const owner = resolveBoardColumnOwner(configured);
        const ids = configured.map((column) => column.id);
        return (status) => {
            const id = owner(status);
            if (ids.length > 1 && id === ids[ids.length - 1]) return 'done';
            return id === ids[0] ? 'left' : 'inProgress';
        };
    }
    const observed = [...new Set(issues.map(statusOf).filter(Boolean))];
    const defaults = deriveDefaultBoardColumns((observed.length ? observed : ['To Do']).map((name) => ({ name })));
    const owner = resolveBoardColumnOwner(defaults);
    const bucketById = Object.fromEntries(defaults.map((column) => [column.id, DEFAULT_BUCKETS[column.name]]));
    return (status) => bucketById[owner(status)] || 'left';
}

const emptyLoad = (outcomes = false) => ({ done: 0, inProgress: 0, left: 0, total: 0, ...(outcomes ? { incomplete: 0, killed: 0 } : {}) });
// Incomplete and Killed get their own bar segments in a completed and in the current Sprint (a future Sprint has neither).
export const showsOutcomes = (phase) => phase === 'previous' || phase === 'current';
const isKilledStatus = (status) => status.toLowerCase() === 'killed';

const outcomesOf = (load) => (load.killed === undefined ? {} : { incomplete: load.incomplete, killed: load.killed });

// One pass over the cohort: Team buckets, per-assignee loads with their issues (exact account id), Unassigned.
// A completed or current Sprint (`showsOutcomes`) splits two outcomes out for the bar: `incomplete` (the Incomplete status, taken
// out of whatever bucket the board gave it, so `total` is unchanged) and `killed` (Killed work, never part of `total`).
// A future Sprint drops Killed and keeps Incomplete in its board bucket, exactly as before.
export function aggregateCohort(issues = [], { boardColumns = [], phase = null } = {}) {
    const outcomes = showsOutcomes(phase);
    const counted = (issues || []).filter((issue) => !isKilledStatus(statusOf(issue)));
    const bucketOf = statusBucketer(boardColumns, counted);
    const team = emptyLoad(outcomes);
    const people = new Map();
    const unassigned = { ...emptyLoad(outcomes), issues: [] };
    let missingStoryPoints = 0;
    (outcomes ? issues || [] : counted).forEach((issue) => {
        const killed = outcomes && isKilledStatus(statusOf(issue));
        const sp = storyPointsOf(issue);
        if (sp === null && !killed) missingStoryPoints += 1;
        const points = sp || 0;
        const bucket = killed ? 'killed' : outcomes && statusOf(issue).toLowerCase() === 'incomplete' ? 'incomplete' : bucketOf(statusOf(issue));
        const assignee = issue?.fields?.assignee;
        let load = unassigned;
        if (assignee?.accountId) {
            if (!people.has(assignee.accountId)) {
                people.set(assignee.accountId, { accountId: assignee.accountId, displayName: assignee.displayName || null, avatarUrl: assignee.avatarUrl || null, ...emptyLoad(outcomes), issues: [] });
            }
            load = people.get(assignee.accountId);
        }
        load[bucket] += points;
        if (!killed) load.total += points;
        load.issues.push({ key: issue.key, issueId: issue.id, summary: issue?.fields?.summary || '', status: statusOf(issue), storyPoints: sp });
        team[bucket] += points;
        if (!killed) team.total += points;
    });
    return { team, people: [...people.values()], unassigned, count: (issues || []).length, missingStoryPoints };
}

// The People rows: the roster (watchers, lead, delivery owner) joined to the cohort by exact account id, the assignees who
// are not on the roster ("Not in current roster"), and Unassigned. A restricted or missing roster falls back to the cohort's
// assignees labelled "from work" (plus any readable roster person).
// `rosterPending`: the roster read has not settled yet, so work assignees carry no roster label until it does.
export function buildPeopleRows({ roster, cohort, rosterPending = false }) {
    const status = roster?.rosterStatus || null;
    const readable = status === 'ok' || status === 'partial' || status === 'empty';
    const loads = new Map((cohort?.people || []).map((entry) => [entry.accountId, entry]));
    const rows = [];
    const seen = new Set();
    const rosterPeople = [...(roster?.people || [])];
    [[roster?.lead, 'team_lead'], [roster?.deliveryOwner, 'delivery_owner']].forEach(([person, role]) => {
        if (!person?.accountId) return;
        const index = rosterPeople.findIndex((candidate) => candidate.accountId === person.accountId);
        if (index < 0) rosterPeople.push({ ...person, roles: [role] });
        else if (!(rosterPeople[index].roles || []).includes(role)) rosterPeople[index] = { ...rosterPeople[index], roles: [...(rosterPeople[index].roles || []), role] };
    });
    rosterPeople.forEach((person) => {
        if (!person?.accountId || seen.has(person.accountId)) return;
        seen.add(person.accountId);
        const load = loads.get(person.accountId);
        rows.push({ ...person, roles: person.roles || [], ...(load ? { done: load.done, inProgress: load.inProgress, left: load.left, total: load.total, ...outcomesOf(load), issues: load.issues } : { ...emptyLoad(), issues: [] }) });
    });
    (cohort?.people || []).forEach((load) => {
        if (seen.has(load.accountId)) return;
        seen.add(load.accountId);
        rows.push({ ...load, roles: [], ...(rosterPending ? {} : readable ? { notInRoster: true } : { fromWork: true }) });
    });
    const unassigned = cohort?.unassigned || { ...emptyLoad(), issues: [] };
    rows.push({ accountId: null, displayName: 'Unassigned', unassigned: true, roles: [], done: unassigned.done, inProgress: unassigned.inProgress, left: unassigned.left, total: unassigned.total, ...outcomesOf(unassigned), issues: unassigned.issues || [] });
    return rows;
}

// Join only on verified identities. A confirmed local reassignment supersedes the owner
// from discovery, but leaves every author's seconds on the same account.
export function mergeWorklogs(baseRows, data, cohortPartial = false) {
    const rows = baseRows.filter((row) => !row.unassigned || row.issues.length).map((row) => ({
        ...row, issues: row.issues.map((issue) => ({ ...issue })), contributions: [],
    }));
    const byKey = new Map();
    const authors = new Map();
    for (const row of rows) {
        for (const issue of row.issues) byKey.set(issue.key, { row, issue });
        if (row.accountId && (row.roles.includes('team_lead') || row.roles.includes('member'))) authors.set(row.accountId, row);
    }
    const verified = new Set(data?.verifiedIssueKeys);
    const team = {};
    let partial = cohortPartial || !data?.complete;
    // The independently refreshed roster may have gained or lost a watcher since the shell read.
    const eligible = data?.eligibleAccountIds ? new Set(data.eligibleAccountIds) : null;
    if (eligible && (eligible.size !== authors.size || [...eligible].some((id) => !authors.has(id)))) partial = true;
    for (const entry of data?.issues || []) {
        const match = byKey.get(entry.key);
        // A missing or replaced ticket cannot classify an author's otherwise valid work.
        const replaced = match?.issue.issueId && entry.issueId && match.issue.issueId !== entry.issueId;
        if (replaced) verified.delete(entry.key);
        const unresolved = replaced || (!match && entry.inSelectedTeam !== false);
        if (unresolved) partial = true;
        for (const { accountId, seconds } of entry.authors) {
            const row = authors.get(accountId);
            if (eligible ? !eligible.has(accountId) : !row) {
                partial = true;
                continue;
            }
            // A newly eligible author contributes to the Team even before their roster row arrives.
            const assigned = match?.row.accountId === accountId;
            const bucket = assigned ? 'assignedSeconds' : 'contributedSeconds';
            for (const target of row ? [row, team] : [team]) {
                if (!unresolved) target[bucket] = (target[bucket] || 0) + seconds;
                target.logged = (target.logged || 0) + seconds;
            }
            if (!row || unresolved) continue;
            if (assigned) match.issue.logged = seconds;
            else {
                const { key, issueId, summary, status } = match?.issue || entry;
                row.contributions.push({ key, issueId, summary, status, logged: seconds });
            }
        }
    }
    for (const row of authors.values()) {
        if (row.issues.some(issue => !verified.has(issue.key))) partial = true;
    }
    for (const target of [team, ...authors.values()]) {
        target.loggedPartial = partial;
        target.logged ??= partial ? null : 0;
        for (const issue of [...(target.issues || []), ...(target.contributions || [])]) {
            const eligibleAuthor = !eligible || eligible.has(target.accountId);
            issue.loggedPartial = !eligibleAuthor || !verified.has(issue.key);
            issue.logged ??= issue.loggedPartial ? null : 0;
        }
    }
    return { rows, team };
}

export function loggedText(seconds, partial) {
    if (seconds == null || (!seconds && partial)) return '—';
    return formatLoggedPoints(seconds / SECONDS_PER_SP);
}

// The two scales and the team bar (spec section 6). `phase === 'future'` draws taken (Done + In progress) and the rest;
// a completed or current Sprint (`showsOutcomes`) also draws Incomplete and Killed. Killed is drawn but never part of
// `total` (the capacity comparison), so it only widens the scale.
export function computeBars({ buckets, people = [], unassigned = null, capacity = null, phase = null }) {
    const done = buckets?.done || 0;
    const inProgress = buckets?.inProgress || 0;
    const left = buckets?.left || 0;
    const incomplete = buckets?.incomplete || 0;
    const killed = buckets?.killed || 0;
    const total = done + inProgress + left + incomplete;
    const hasCapacity = typeof capacity === 'number' && Number.isFinite(capacity);
    const teamScale = Math.max(total + killed, hasCapacity ? capacity : 0, (buckets?.logged || 0) / SECONDS_PER_SP);
    const parts = phase === 'future' ? [['taken', done + inProgress], ['left', left]]
        : showsOutcomes(phase) ? [['done', done], ['incomplete', incomplete], ['inProgress', inProgress], ['left', left], ['killed', killed]]
            : [['done', done], ['inProgress', inProgress], ['left', left]];
    const segments = parts.filter(([, sp]) => sp > 0).map(([key, sp]) => {
        const width = teamScale > 0 ? (sp / teamScale) * 100 : 0;
        return { key, sp, width };
    });
    const markerAt = hasCapacity && total > capacity && teamScale > 0 ? (capacity / teamScale) * 100 : null;
    let delta = null;
    if (hasCapacity) {
        if (capacity === 0) delta = { kind: 'zero_capacity', sp: total };
        else if (total < capacity) delta = { kind: 'free', sp: capacity - total };
        else if (total === capacity) delta = { kind: 'equal', sp: 0 };
        else delta = { kind: 'over', sp: total - capacity };
    }
    const personScale = [...people, unassigned].filter(showsPersonRow).reduce((max, row) =>
        Math.max(max, (row?.total || 0) + (row?.killed || 0), (row?.logged || 0) / SECONDS_PER_SP), 0);
    const personWidth = (value) => (personScale > 0 && value > 0 ? (value / personScale) * 100 : 0);
    return { total, killed, teamScale, personScale, segments, markerAt, delta, personWidth,
        logged: buckets?.logged, loggedPartial: buckets?.loggedPartial,
        assignedSeconds: buckets?.assignedSeconds, contributedSeconds: buckets?.contributedSeconds };
}

// Partial when the cap stopped the read or no terminal page was confirmed; the two notes never mix (spec section 7).
export function cohortCompleteness(meta, renderedCount) {
    if (meta && meta.complete === true && meta.capped !== true) return { partial: false, kind: 'complete', note: '', retry: false };
    if (meta?.capped === true) return { partial: true, kind: 'capped', note: 'Showing the first 250 items. Totals are “at least”.', retry: false };
    return { partial: true, kind: 'incomplete', note: `Some items could not be loaded. Totals are “at least” (rendered: ${renderedCount} items).`, retry: true };
}

export const formatPoints = (value) => {
    const number = Number(value) || 0;
    return Number.isInteger(number) ? String(number) : String(Math.round(number * 10) / 10);
};

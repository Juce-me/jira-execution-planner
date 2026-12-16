// Lead Times view of Legacy <-> DELIVERY lineages (plan EXEC-stats-lineage-migration, D-L4 and D-L7). The server
// annotates each member row of a valid lineage with the same `lineage` object (head identity, start, end, status and
// lead time already resolved, D-L2/D-L3); the client only collapses the members into one row and words the result.
// Rows without `lineage` (none, ambiguous or incomplete) pass through unchanged, as the same objects.
import { pluralizeEntityName } from '../eng/engWorkModel.js';
import { isTerminalCohortStatus, normalizeCohortStatus, parseIsoDate } from '../cohort/cohortUtils.js';

const outside = (day, range) => Boolean(day && range && ((range.startDate && day < range.startDate) || (range.endDate && day > range.endDate)));

// One row per valid lineage, at the position of its first member row. Created mode places it by the lineage start
// (where the work began), Closed mode by its end (the head's, D-L3); Last N has no range and ranks by that end.
// Operator 2026-12-01 ("hold back"): a Legacy row the server marks `{state: 'ambiguous', headKeys}` (related to two or
// more DELIVERY items) never merges; while its own status is Done, Killed or Incomplete it counts as open work, with no
// end and lead time to `today`, keeping its own identity and created date.
const HELD_BACK_STATUSES = new Set(['done', 'killed', 'incomplete']);
// Whole calendar days, as the server counts them (`date` differences), so a daylight-saving change never drops a day.
const startOfDay = day => new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
function holdBack(issue, today) {
    if (!HELD_BACK_STATUSES.has(normalizeCohortStatus(issue?.status))) return issue;
    const created = parseIsoDate(issue?.createdDate);
    const leadTimeDays = created ? Math.max(0, Math.round((startOfDay(today) - created.getTime()) / 86400000)) : null;
    return { ...issue, status: 'open', terminalDate: null, leadTimeDays, terminalDateSource: null };
}

export function collapseCohortLineages(issues, { mode = 'created', range = null, today = new Date() } = {}) {
    const source = Array.isArray(issues) ? issues : [];
    const byKey = new Map(source.map(issue => [issue?.key, issue]));
    const seen = new Set();
    const rows = [];
    source.forEach((issue) => {
        const lineage = issue?.lineage;
        if (lineage?.state === 'ambiguous') { rows.push(holdBack(issue, today)); return; }
        if (!lineage || !lineage.headKey || !Array.isArray(lineage.members)) { rows.push(issue); return; }
        const id = lineage.id || lineage.headKey;
        if (seen.has(id)) return;
        seen.add(id);
        if (mode === 'created' ? outside(lineage.startDate, range) : mode === 'closed' && outside(lineage.endDate, range)) return;
        // Identity is the head's: its own row when fetched, else the head the server read for it.
        const head = byKey.get(lineage.headKey) || lineage.head || {};
        const headMember = lineage.members.find(item => item?.key === lineage.headKey);
        // D-L3 rule 3: a closed head whose lineage ends Done (a Legacy source is Done) shows the lineage status, so the
        // status text agrees with the counts; any other head keeps its own Jira status.
        const headJiraStatus = head.jiraStatus || lineage.headStatus || '';
        const jiraStatus = isTerminalCohortStatus(headJiraStatus) && normalizeCohortStatus(headJiraStatus) !== normalizeCohortStatus(lineage.status)
            ? lineage.status : headJiraStatus;
        const collapsed = {
            key: lineage.headKey,
            summary: head.summary || '',
            team: head.team ?? null,
            assignee: head.assignee ?? null,
            jiraStatus,
            projectKey: headMember?.projectKey || String(lineage.headKey).split('-')[0],
            memberProjectKeys: Array.from(new Set(lineage.members.map(item => item?.projectKey).filter(Boolean))).sort(),
            createdDate: lineage.startDate,
            createdQuarter: lineage.startQuarter,
            createdMonth: lineage.startMonth,
            terminalDate: lineage.endDate,
            status: lineage.status,
            leadTimeDays: lineage.leadTimeDays,
            terminalDateSource: lineage.terminalDateSource,
        };
        if (lineage.members.some(item => item?.capacityType === 'ad_hoc')) collapsed.capacityType = 'ad_hoc';
        collapsed.lineage = lineage;
        rows.push(collapsed);
    });
    return rows;
}

// `<n> <parents>` with the singular word for one.
const countOf = (count, words) => `${count} ${count === 1 ? words.parent : words.parents}`;

// The one Lead Times note. `shown` counts the collapsed lineage rows on display (after placement and filters), named in
// `headWords`, the heads' (DELIVERY) parent words; `heldBack` counts the ambiguous Legacy rows on display, named in the
// Legacy parent word; the unread count comes from `meta.lineage` and uses `words`, the viewed scope's.
export function lineageNoteText(meta, { shown = 0, heldBack = 0, words, headWords = null, legacyParentWord = null } = {}) {
    if (!meta || !meta.computed) return '';
    const valid = Number(shown) || 0, held = Number(heldBack) || 0, incomplete = Number(meta.incomplete) || 0;
    const heads = headWords || words;
    const parts = [];
    if (valid) parts.push(`${countOf(valid, heads)} ${valid === 1 ? 'includes its' : 'include their'} earlier Legacy history.`);
    if (held) {
        const legacy = legacyParentWord || words.parent;
        parts.push(`${held} Legacy ${held === 1 ? legacy : pluralizeEntityName(legacy)} ${held === 1 ? 'is' : 'are'} related to more than one DELIVERY ${heads.parent} and ${held === 1 ? 'is' : 'are'} counted as open until one is kept.`);
    }
    if (incomplete) parts.push(`Couldn\u2019t read the Legacy history of ${countOf(incomplete, words)}.`);
    // Task 13: Legacy <-> DELIVERY pairs linked only by another link type are never combined; say so with the next action.
    const otherType = Number(meta.otherTypeLinked) || 0;
    if (otherType) parts.push(`${otherType} Legacy\u2013DELIVERY ${otherType === 1 ? 'pair is' : 'pairs are'} linked with a type other than Relates, so ${otherType === 1 ? 'it is' : 'they are'} not combined. If the work continues in DELIVERY, link the pair with Relates in Jira.`);
    return parts.join(' ');
}

// The `· from …` suffix of a collapsed row's meta line: its one Legacy key, or a count in the Legacy parent word.
export function lineageFromText(sourceKeys, legacyParentWord) {
    const keys = Array.isArray(sourceKeys) ? sourceKeys.filter(Boolean) : [];
    if (!keys.length) return '';
    return keys.length === 1 ? ` · from ${keys[0]}` : ` · from ${keys.length} Legacy ${pluralizeEntityName(legacyParentWord)}`;
}

// ---- Stats-source views (D-L5). The server annotates a leaf with `fields.lineage` and its parent with
// `fields.epicLineage`: `{id, headKey, headStatus, memberKeys, sourceKeys}`, or `{state: 'ambiguous', headKeys}` on an
// ambiguous Legacy row. Each side's lineage comes from its own links, so the two sides of one pair can carry different
// `id`s: the head key is the shared identity. Without these fields every helper returns its input unchanged.
const upperKey = value => String(value || '').trim().toUpperCase();
const validStatsLineage = lineage => (lineage && lineage.state !== 'ambiguous' && lineage.headKey ? lineage : null);

// Views that group by the parent group by the valid parent lineage's head, else by the parent's own key.
export function parentGroupKey(task, epicKey) {
    const parent = validStatsLineage(task?.fields?.epicLineage);
    return parent ? upperKey(parent.headKey) : epicKey;
}

// U2 (range-once views): one member per valid leaf lineage, the one `rankOf` places earliest (a tie counts the head);
// `rankOf` returns null for a member outside the range. The counted member keeps its own placement (Sprint, Team,
// Story Points, parent) and takes the head's status, read from the link stub. View filters run on the result.
export function collapseRangeLineages(tasks, rankOf) {
    const source = Array.isArray(tasks) ? tasks : [];
    if (!source.some(task => validStatsLineage(task?.fields?.lineage))) return source;
    const picks = new Map();
    source.forEach((task) => {
        const lineage = validStatsLineage(task?.fields?.lineage);
        const rank = lineage ? rankOf(task) : null;
        if (rank == null) return;
        const headKey = upperKey(lineage.headKey);
        const isHead = upperKey(task?.key) === headKey;
        const current = picks.get(headKey);
        if (!current || rank < current.rank || (rank === current.rank && isHead && !current.isHead)) picks.set(headKey, { task, rank, isHead });
    });
    // D-L3 rule 3 (as Lead Times): a Killed, Incomplete or Postponed head with a loaded Done Legacy member is Done.
    const legacyDone = new Set();
    source.forEach((task) => {
        const lineage = validStatsLineage(task?.fields?.lineage);
        if (lineage && upperKey(task?.key) !== upperKey(lineage.headKey) && normalizeCohortStatus(task?.fields?.status?.name) === 'done') legacyDone.add(upperKey(lineage.headKey));
    });
    const countedStatus = (lineage) => {
        const head = normalizeCohortStatus(lineage.headStatus);
        return legacyDone.has(upperKey(lineage.headKey)) && (head === 'killed' || head === 'incomplete' || head === 'postponed') ? 'Done' : lineage.headStatus;
    };
    const out = [];
    source.forEach((task) => {
        const lineage = validStatsLineage(task?.fields?.lineage);
        if (!lineage) { out.push(task); return; }
        const pick = picks.get(upperKey(lineage.headKey));
        if (!pick || pick.task !== task) return;
        const status = countedStatus(lineage);
        const unchanged = !status || (pick.isHead && status === lineage.headStatus);
        out.push(unchanged ? task : { ...task, fields: { ...task.fields, status: { ...(task.fields.status || {}), name: status } } });
    });
    return out;
}

// U1 (per-Sprint views): each member counts in its own bucket, like a rollover; two members of one valid leaf lineage
// in the same bucket count once, as the head when it is loaded, else the first. `bucketKeysOf(task)` lists a task's
// buckets (`parentGroupKey::sprint`). Returns `counts(task, bucketKey)`.
export function countsOncePerBucket(tasks, bucketKeysOf) {
    const source = Array.isArray(tasks) ? tasks : [];
    if (!source.some(task => validStatsLineage(task?.fields?.lineage))) return () => true;
    const winners = new Map();
    source.forEach((task) => {
        const lineage = validStatsLineage(task?.fields?.lineage);
        if (!lineage) return;
        const headKey = upperKey(lineage.headKey);
        bucketKeysOf(task).forEach((bucketKey) => {
            const slot = `${bucketKey}|${headKey}`;
            if (!winners.has(slot) || upperKey(task?.key) === headKey) winners.set(slot, task);
        });
    });
    return (task, bucketKey) => {
        const lineage = validStatsLineage(task?.fields?.lineage);
        return !lineage || winners.get(`${bucketKey}|${upperKey(lineage.headKey)}`) === task;
    };
}

// Project Track counting fields (D-L3 counting rule, D-L5): a Legacy row under a valid parent lineage takes the parent
// head's status as its parent status (the closed-parent gate) and, with `headTrack` (Epic mode) and the head's own rows
// loaded, the head's track and owner. Task 4's hold-back: an ambiguous Legacy row whose own status (leaf) or parent status (parent) is
// Done, Killed or Incomplete counts as open; `lineageCountsOpen` exempts such a leaf from the Killed drop, and the
// parent's closed status is cleared. Returns the input array when no row carries lineage.
export function withLineageCountingFields(tasks, { headTrack = false } = {}) {
    const source = Array.isArray(tasks) ? tasks : [];
    if (!source.some(task => task?.fields?.lineage || task?.fields?.epicLineage)) return source;
    const headParents = new Map();
    source.forEach((task) => {
        const key = upperKey(task?.fields?.epicKey);
        if (key && !headParents.has(key)) headParents.set(key, task.fields);
    });
    const closed = value => HELD_BACK_STATUSES.has(String(value?.name ?? value ?? '').trim().toLowerCase());
    return source.map((task) => {
        const fields = task?.fields || {};
        const patch = {};
        if (fields.lineage?.state === 'ambiguous' && closed(fields.status)) patch.lineageCountsOpen = true;
        const parent = fields.epicLineage;
        if (parent?.state === 'ambiguous') {
            if (closed(fields.epicStatus)) patch.epicStatus = null;
        } else if (validStatsLineage(parent) && upperKey(parent.headKey) !== upperKey(fields.epicKey)) {
            if (parent.headStatus) patch.epicStatus = parent.headStatus;
            const head = headTrack ? headParents.get(upperKey(parent.headKey)) : null;
            if (head) Object.assign(patch, { epicProjectTrack: head.epicProjectTrack, epicAssignee: head.epicAssignee });
        }
        return Object.keys(patch).length ? { ...task, fields: { ...fields, ...patch } } : task;
    });
}

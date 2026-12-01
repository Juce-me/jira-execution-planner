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
    return parts.join(' ');
}

// The `· from …` suffix of a collapsed row's meta line: its one Legacy key, or a count in the Legacy parent word.
export function lineageFromText(sourceKeys, legacyParentWord) {
    const keys = Array.isArray(sourceKeys) ? sourceKeys.filter(Boolean) : [];
    if (!keys.length) return '';
    return keys.length === 1 ? ` · from ${keys[0]}` : ` · from ${keys.length} Legacy ${pluralizeEntityName(legacyParentWord)}`;
}

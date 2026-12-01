// Lead Times view of Legacy <-> DELIVERY lineages (plan EXEC-stats-lineage-migration, D-L4 and D-L7). The server
// annotates each member row of a valid lineage with the same `lineage` object (head identity, start, end, status and
// lead time already resolved, D-L2/D-L3); the client only collapses the members into one row and words the result.
// Rows without `lineage` (none, ambiguous or incomplete) pass through unchanged, as the same objects.
import { pluralizeEntityName } from '../eng/engWorkModel.js';

const outside = (day, range) => Boolean(day && range && ((range.startDate && day < range.startDate) || (range.endDate && day > range.endDate)));

// One row per valid lineage, at the position of its first member row. Created mode places it by the lineage start
// (where the work began), Closed mode by its end (the head's, D-L3); Last N has no range and ranks by that end.
export function collapseCohortLineages(issues, { mode = 'created', range = null } = {}) {
    const source = Array.isArray(issues) ? issues : [];
    const byKey = new Map(source.map(issue => [issue?.key, issue]));
    const seen = new Set();
    const rows = [];
    source.forEach((issue) => {
        const lineage = issue?.lineage;
        if (!lineage || !lineage.headKey || !Array.isArray(lineage.members)) { rows.push(issue); return; }
        if (seen.has(lineage.id)) return;
        seen.add(lineage.id);
        if (mode === 'created' ? outside(lineage.startDate, range) : mode === 'closed' && outside(lineage.endDate, range)) return;
        // Identity is the head's: its own row when fetched, else the head the server read for it.
        const head = byKey.get(lineage.headKey) || lineage.head || {};
        const headMember = lineage.members.find(item => item?.key === lineage.headKey);
        const collapsed = {
            key: lineage.headKey,
            summary: head.summary || '',
            team: head.team ?? null,
            assignee: head.assignee ?? null,
            jiraStatus: head.jiraStatus || lineage.headStatus || '',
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

// The one Lead Times note from `meta.lineage`; each sentence only with a non-zero count. `words` are the viewed scope's.
export function lineageNoteText(meta, words) {
    if (!meta || !meta.computed) return '';
    const valid = Number(meta.valid) || 0, ambiguous = Number(meta.ambiguous) || 0, incomplete = Number(meta.incomplete) || 0;
    const parts = [];
    if (valid) parts.push(`${countOf(valid, words)} ${valid === 1 ? 'includes its' : 'include their'} earlier Legacy history.`);
    if (ambiguous) parts.push(`${ambiguous} ${ambiguous === 1 ? 'has' : 'have'} more than one DELIVERY item related and ${ambiguous === 1 ? 'is' : 'are'} shown separately.`);
    if (incomplete) parts.push(`Couldn’t read the Legacy history of ${countOf(incomplete, words)}.`);
    return parts.join(' ');
}

// The `· from …` suffix of a collapsed row's meta line: its one Legacy key, or a count in the Legacy parent word.
export function lineageFromText(sourceKeys, legacyParentWord) {
    const keys = Array.isArray(sourceKeys) ? sourceKeys.filter(Boolean) : [];
    if (!keys.length) return '';
    return keys.length === 1 ? ` · from ${keys[0]}` : ` · from ${keys.length} Legacy ${pluralizeEntityName(legacyParentWord)}`;
}

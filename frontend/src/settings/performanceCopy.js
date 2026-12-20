import { formatLoadEvidence } from './performanceLoadEvidence.js';
import { count, seconds } from './performanceFormat.js';

// The clipboard is a separate output boundary. Only public enum labels and numeric
// measurements may cross it. In particular project names and revision strings are free text.
export const surfaceLabels = { eng_board: 'Board', eng_sprint: 'Catch Up', epm: 'EPM', my_team: 'My Team' };
const scopes = { all_work: 'All work', component: 'Component', allocation: 'Allocation', sprint: 'Sprint',
    initial: 'Initial', refresh: 'Refresh', active: 'Active', backlog: 'Backlog', archived: 'Archived' };
const caches = { hit: 'Hit', miss: 'Miss', mixed: 'Mixed', unknown: 'Unknown' };
const safe = (labels, key) => Object.hasOwn(labels, key) ? labels[key] : 'Selected';
const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : 'Unknown date';
const latest = (weeks, key) => (weeks || []).filter(w => w[key] > 0).sort((a, b) => b.weekStart.localeCompare(a.weekStart))[0];
const period = week => 'Week of ' + date(week.weekStart) + (week.partial ? ' (partial)' : '');
const volume = n => count(n) + ' loads' + (n < 20 ? ' (preliminary)' : '');
const distribution = row => 'average ' + seconds(row?.avgMs) + ' · median ' + seconds(row?.medianMs ?? row?.p50Ms) + ' · p95 ' + seconds(row?.p95Ms);

function boardWeek({ weeks, scopeType }) {
    const w = latest(weeks, 'loads');
    const scope = safe(scopes, scopeType);
    if (!w) return scope + ' · No complete phase measurements';
    const p = w.phases;
    return [
        [scope, period(w), volume(w.loads), 'median ' + seconds(w.medianMs), 'p95 ' + seconds(w.p95Ms)].join(' · '),
        ['Phase medians', 'before first byte ' + seconds(p?.waitMs), 'index ' + seconds(p?.indexMs),
            'focused ' + seconds(p?.focusedMs), 'other + render ' + seconds(p?.restMs)].join(' · '),
    ].join('\n');
}

function weeklyMetric(weeks, label, key, countKey) {
    const w = latest(weeks, countKey);
    return w ? [label, period(w), volume(w[countKey]), distribution(w[key])].join(' · ') : label + ' · No measurements';
}

function latestMetrics(data, surface) {
    if (surface === 'my_team') {
        const weeks = data.myTeamWeekly?.weeks;
        return [weeklyMetric(weeks, 'SP', 'sp', 'spLoads'), weeklyMetric(weeks, 'Time Logged', 'logged', 'loggedLoads')];
    }
    if (surface === 'eng_board') {
        const board = data.weekly || {};
        return (board.mixedScopes ? board.splits : [board]).map(boardWeek);
    }
    if (surface === 'epm' || surface === 'eng_sprint') {
        const epm = surface === 'epm';
        const weeks = (epm ? data.epmWeekly : data.catchUpWeekly)?.weeks;
        return [
            weeklyMetric(weeks, epm ? 'Projects listed' : 'List loaded', epm ? 'projectsListed' : 'listLoaded', 'listLoads'),
            weeklyMetric(weeks, epm ? 'Rollup loaded' : 'Fully loaded', epm ? 'rollupLoaded' : 'fullyLoaded', 'loads'),
        ];
    }
    const day = (data.trend || []).filter(row => Number.isFinite(row.avgMs) && Number.isFinite(row.p95Ms))
        .sort((a, b) => b.date.localeCompare(a.date))[0];
    const row = day || data.summary;
    return [[day ? date(day.date) : 'Overall', count(row.sampleCount) + ' observations', volume(row.eligibleCount) + ' eligible', distribution(row)].join(' · ')];
}

export function formatPerformanceCopy(data, f) {
    const s = data?.summary;
    if (!data?.enabled || !(s?.sampleCount > 0)) return '';
    const filters = [
        f.surface && safe(surfaceLabels, f.surface),
        f.surface === 'epm' ? f.projectId && 'Selected project' : f.groupId && 'Selected department',
        f.scopeType && safe(scopes, f.scopeType), f.sprintId && 'Selected Sprint',
        f.cacheState && 'Cache ' + safe(caches, f.cacheState),
        f.revision && 'Selected revision', f.scopeCohortDigest && 'Selected configuration',
    ].filter(Boolean);
    const recent = (data.samples || []).filter(row => Number.isFinite(Date.parse(row.recordedAt)))
        .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt)).slice(0, 5);
    const lines = filters.length ? [filters.join(' · ')] : [];
    if (recent.length) {
        const project = f.surface === 'epm' && f.projectId;
        for (const row of recent) {
            const parts = [new Date(row.recordedAt).toISOString().replace('.000Z', 'Z')];
            if (!f.surface) parts.push(safe(surfaceLabels, row.surface));
            parts.push(formatLoadEvidence(row, project));
            lines.push(parts.join(' · '));
        }
        return lines.join('\n');
    }
    // Aggregate-only reports still have usable measurements.
    lines.push(...latestMetrics(data, f.surface));
    if (s.mixedCohorts) lines.push('Mixed cohorts');
    if ((s.contextual || data.contextual) && (!s.mixedCohorts || s.unknownCount > 0)) lines.push('Completeness unverified');
    return lines.join('\n');
}

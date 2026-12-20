import * as React from 'react';
import { fetchAdminPerformance } from '../api/performanceApi.js';
import { isAuthenticationRequiredError } from '../api/authRequired.js';
import PerformanceBoardWeeks from './PerformanceBoardWeeks.jsx';
import PerformanceCatchUpWeeks, { PerformanceWeeksView, SERIES } from './PerformanceCatchUpWeeks.jsx';
import PerformanceEpmWeeks from './PerformanceEpmWeeks.jsx';
import PerformanceFilters from './PerformanceFilters.jsx';
import { count, seconds, weekLabel } from './performanceFormat.js';

const teamMetrics = [{ key: 'sp', countKey: 'spLoads', title: 'SP' }, { key: 'logged', countKey: 'loggedLoads', title: 'Time Logged' }];
const teamCharts = {
    label: 'My Team', metrics: teamMetrics,
    notes: { sp: 'Time until complete Assigned SP first appears.', logged: 'Time until verified worklog totals first appear as Logged SP.' },
    about: ['Both timers start together on open or scope change. Use Scope to separate initial loads from manual refreshes timed from the click.',
        'Weeks start Monday UTC. Each chart counts successful paints independently. A dash means no measurements.'],
    extras: week => 'SP ' + week.spLoads + ' · Time Logged ' + week.loggedLoads,
    table: weeks => <details className="performance-methodology" open><summary>Weekly table</summary>
        <div className="performance-table-scroll"><table>
            <thead><tr><th scope="col">Week</th>{teamMetrics.flatMap(m => ['loads', 'avg', 'median', 'p95'].map(label =>
                <th scope="col" className="num" key={m.key + label}>{m.title} {label}</th>))}</tr></thead>
            <tbody>{weeks.map(w => <tr key={w.weekStart}><td>{weekLabel(w.weekStart)}{w.partial && '*'}</td>
                {teamMetrics.map(m => <React.Fragment key={m.key}><td className="num">{w[m.countKey]}</td>
                    {SERIES.map(s => <td className="num" key={s.key}>{w[m.countKey] ? seconds(w[m.key][s.key]) : '—'}</td>)}
                </React.Fragment>)}</tr>)}</tbody>
        </table></div></details>,
};

export function PerformanceTrend({ trend = [] }) {
    const rows = trend.filter(row => Number.isFinite(row.avgMs) && Number.isFinite(row.p95Ms));
    if (!rows.length) return <p>No successful non-capped loads in this selection yet.</p>;
    const maximum = Math.max(5000, ...rows.map(row => Math.max(row.avgMs, row.p95Ms))) * 1.1;
    const y = value => 176 - value / maximum * 152;
    const offset = Math.max(0, (16 - (y(2000) - y(4000))) / 2);
    const x = index => rows.length === 1 ? 340 : 60 + index / (rows.length - 1) * 560;
    return <div className="performance-trend" data-settings-help="performanceTrend">
        <svg viewBox="0 0 680 210" role="img" aria-label="Daily average and p95 load duration. Exact values follow in the table.">
            {[2000, 4000].map(value => <g key={value} className="performance-reference">
                <line x1="60" x2="620" y1={y(value)} y2={y(value)} />
                <text x="64" y={y(value) - 5 + (value === 2000 ? offset : -offset)}>{value === 2000 ? '2s target' : '4s SLO'}</text>
            </g>)}
            <text x="4" y="24">{seconds(maximum)}</text><text x="20" y="180">0s</text>
            {['avgMs', 'p95Ms'].map(metric => <g key={metric} className={`performance-series-${metric}`}>
                <polyline points={rows.map((row, index) => `${x(index)},${y(row[metric])}`).join(' ')} />
                {rows.map((row, index) => <circle key={`${row.date}-${index}`} cx={x(index)} cy={y(row[metric])} r="4" />)}
            </g>)}
            <text x="60" y="202">{rows[0].date}</text><text x="620" y="202" textAnchor="end">{rows[rows.length - 1].date}</text>
        </svg>
        <p className="performance-legend"><span className="performance-average">Average</span><span className="performance-p95">p95</span></p>
        <details><summary>Daily values</summary><div className="performance-table-scroll"><table>
            <thead><tr><th scope="col">Date</th><th scope="col">Samples</th><th scope="col">Average</th><th scope="col">p95</th></tr></thead>
            <tbody>{rows.map(row => <tr key={row.date}><td>{row.date}</td><td>{row.sampleCount}</td><td>{seconds(row.avgMs)}</td><td>{seconds(row.p95Ms)}</td></tr>)}</tbody>
        </table></div></details>
    </div>;
}

function LoadDetails({ sample }) {
    if (sample.surface === 'my_team') return <p>{sample.recordedAt} · My Team · {sample.scopeType} · {sample.lanes[0].metric === 'sp' ? 'SP' : 'Time Logged'} · {seconds(sample.durationMs)}</p>;
    return <details className="performance-sample">
        <summary>{sample.recordedAt} · {sample.groupId} · {sample.sprintId || 'No sprint'} · {seconds(sample.durationMs)} · {sample.outcome}</summary>
        <p>{sample.surface} · Revision {sample.revision || 'Unknown'} · {sample.environment || 'Unknown environment'}</p>
        <p>{sample.surface === 'eng_board' ? 'First focused content' : 'First lane rendered'}: {seconds(sample.firstFocusedContentMs ?? sample.firstContentMs)}</p>
        <p>Requested dependency loading: {seconds(sample.dependencyDurationMs)}</p>
        {sample.surface === 'eng_board' && <>
            <p>Scope {sample.scopeType || 'Unknown'} · Index {seconds(sample.indexMs)} · Focused column complete {seconds(sample.focusedCompleteMs)}</p>
            <p>{count(sample.issueCount)} work items · {count(sample.epicCount)} Epics · {count(sample.payloadBytes)} bytes · {sample.cacheState || 'unknown'} cache · {sample.completeness || 'unknown'} completeness · peak child searches {count(sample.peakChildSearches)}</p>
            <p>Jira requests / pages / retries: {count(sample.jiraRequests)} / {count(sample.jiraPages)} / {count(sample.jiraRetries)}</p>
        </>}
        <div className="performance-table-scroll"><table>
            <thead><tr>{['Lane', 'Time', 'Issues', 'Epics', 'Stories', 'Bytes', 'Cache', 'Completeness', 'Jira requests / pages / retries'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
            <tbody>{(sample.lanes || []).map((lane, index) => <tr key={index}>
                <th scope="row">{lane.project}</th><td>{seconds(lane.durationMs)}</td><td>{count(lane.issueCount)}</td><td>{count(lane.epicCount)}</td><td>{count(lane.storyCount)}</td><td>{count(lane.payloadBytes)}</td><td>{lane.cacheState || 'unknown'}</td><td>{lane.completeness || 'unknown'}</td><td>{count(lane.jiraRequests)} / {count(lane.jiraPages)} / {count(lane.jiraRetries)}</td>
            </tr>)}</tbody>
        </table></div>
        {(sample.lanes || []).map((lane, index) => <p key={index}>{lane.project} stages: {Object.entries(lane.stages || {}).map(([stage, duration]) => `${stage}: ${seconds(duration)}`).join(' · ') || 'Unknown'}</p>)}
    </details>;
}

export default function PerformanceSettings({ backendUrl }) {
    const [filters, setFilters] = React.useState({ groupId: '', sprintId: '', surface: '', scopeType: '',
        cacheState: '', revision: '', scopeCohortDigest: '', projectId: '' });
    const [report, setReport] = React.useState(null);
    const [options, setOptions] = React.useState({ groups: [], sprints: [], surfaces: [], scopeTypes: [],
        cacheStates: [], revisions: [], scopeCohortDigests: [], projects: [] });
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState('');
    const [refresh, setRefresh] = React.useState(0);
    React.useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setError('');
        setReport(null);
        fetchAdminPerformance(backendUrl, filters, { signal: controller.signal }).then(result => {
            if (controller.signal.aborted) return;
            setReport({ result, filters, refresh, backendUrl });
            if (result.filters) setOptions(result.filters);
        }).catch(failure => {
            if (controller.signal.aborted || isAuthenticationRequiredError(failure)) return;
            setError('Performance history could not be loaded. Try refreshing.');
        }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [backendUrl, filters, refresh]);
    const data = report?.filters === filters && report.refresh === refresh && report.backendUrl === backendUrl
        ? report.result : null;
    const summary = data?.summary;
    const mixed = summary?.mixedCohorts;
    const unverified = (data?.contextual || summary?.contextual) && (!mixed || summary?.unknownCount > 0);
    const epmSurface = filters.surface === 'epm';
    const selectedProject = (options.projects || []).find(project => project.id === filters.projectId);
    return <section className="performance-settings" aria-label="Load performance" aria-busy={loading} data-settings-help="performance">
        <div className="performance-header"><h3>Load performance</h3>
            <details className="performance-intro">
                <summary>Timing notes</summary>
                <p>Last 30 days in UTC. Target 2s, p95 limit 4s.</p>
                {mixed && <p>Results combine different load conditions. Narrow the filters to compare similar loads.</p>}
                {unverified && <p>Some loads could not be verified as complete.</p>}
            </details>
        </div>
        <PerformanceFilters filters={filters} setFilters={setFilters} options={options} loading={loading}
            onRefresh={() => setRefresh(value => value + 1)} data={data} requestKey={JSON.stringify([filters, refresh, backendUrl])} />
        {loading && <p role="status">Loading performance history…</p>}
        {error && <p role="alert">{error}</p>}
        {data?.enabled === false && <p role="status">Collection is paused or database storage is unavailable.</p>}
        {data?.enabled && summary?.sampleCount === 0 && <p role="status">No loads recorded in this selection yet. Open {filters.surface === 'my_team' ? 'My Team' : epmSurface ? 'EPM' : 'ENG'} and refresh {epmSurface ? 'the board' : 'a Department'} to collect a measurement.</p>}
        {data?.truncated && <p role="status">History reached the {data.queryLimit} observation limit. Narrow the filters before comparing trends.</p>}
        {data?.filterOptionsTruncated && <p role="status">Only some filter values are available. Narrow the selection.</p>}
        {data?.samplesTruncated && <p>Showing the 200 most recent observations. Narrow the filters to investigate older loads.</p>}
        {data?.enabled && summary?.sampleCount > 0 && (filters.surface === 'eng_board'
            ? <PerformanceBoardWeeks weekly={data.weekly} samples={data.samples || []} />
            : filters.surface === 'my_team' ? <PerformanceWeeksView weeks={data.myTeamWeekly?.weeks || []} config={teamCharts} />
            : epmSurface
            ? <PerformanceEpmWeeks weekly={data.epmWeekly} projects={data.epmProjects || []} projectName={selectedProject?.name || filters.projectId} />
            : <>
            {mixed && !filters.surface && <p role="status">Aggregate timings and breach counts unavailable. Choose one surface, scope, cache, revision and configuration cohort before comparing latency percentiles.</p>}
            {!mixed && filters.surface !== 'eng_sprint' && <p className="performance-summary">Average <strong>{seconds(summary.avgMs)}</strong> · p50 {seconds(summary.p50Ms)} · p95 <strong>{seconds(summary.p95Ms)}</strong> · {summary.eligibleCount} complete successful samples / {summary.sampleCount} observations</p>}
            {filters.surface === 'eng_sprint' && <PerformanceCatchUpWeeks weekly={data.catchUpWeekly} />}
            <p>{!mixed && `${summary.breachCount} loads above 4s · `}{summary.errorCount} errors · {summary.cancelledCount} cancelled · {summary.cappedCount} capped · {summary.unknownCount || 0} completeness unverified</p>
            {filters.surface !== 'eng_sprint' && <details className="performance-methodology"><summary>About these measurements</summary>
                {summary.eligibleCount < 20 && <p>Fewer than 20 complete successful loads: percentiles are preliminary.</p>}
                <p>Timing includes data collection through rendering. Failed, cancelled and capped loads are excluded from latency summaries. Unverified loads do not establish that the full-load SLO passes.</p>
                <p>Compare the same group, sprint, cache state and revision. Expand a load to inspect issue counts and backend stages.</p>
            </details>}
            {summary.p95Ms > 4000 && <p className="performance-breach" role="status">p95 exceeds the 4s SLO. Expand slow loads below to compare lane times, issue counts, cache state and backend stages.</p>}
            {!mixed && filters.surface !== 'eng_sprint' && <PerformanceTrend trend={data.trend} />}
            <h4>Recent load evidence</h4>
            {(data.samples || []).map(sample => <LoadDetails key={sample.loadId} sample={sample} />)}
            {!data.samples?.length && <p>No observations in this selection.</p>}
        </>)}
    </section>;
}

import { seconds } from './performanceFormat.js';

// Copy measured fields only. Raw lane names, IDs and metadata can contain private data.
export function formatLoadEvidence(row, project) {
    const lanes = row.lanes || [];
    const selected = project && lanes.find(lane => lane.project === project);
    const outcome = ['success', 'error', 'cancelled'].includes(row.outcome) ? row.outcome : 'unknown';
    const parts = [outcome, project ? 'project rollup ' + seconds(selected?.durationMs) : seconds(row.durationMs)];
    const timing = (label, ms) => {
        if (Number.isFinite(ms)) parts.push(label + ' ' + seconds(ms));
    };
    if (row.surface === 'my_team') {
        parts.push(row.scopeType === 'refresh' ? 'Refresh' : 'Initial', lanes[0]?.metric === 'sp' ? 'SP' : 'Time Logged');
    } else if (row.surface === 'eng_sprint') {
        // Match catch_up_list_ms: the last required list to arrive, even if a later stage failed.
        const projects = lanes.map(lane => lane.project).sort().join(',');
        if (['all', 'product,tech'].includes(projects) && outcome !== 'unknown'
            && lanes.every(lane => lane.payloadBytes > 0 && lane.completeness !== 'capped' && Number.isFinite(lane.durationMs))) {
            timing('list', Math.max(...lanes.map(lane => lane.durationMs)));
        } else {
            timing('first content', row.firstContentMs);
        }
        timing('dependencies', row.dependencyDurationMs);
    } else if (row.surface === 'eng_board') {
        timing('wait', row.phases?.waitMs);
        timing('index', row.phases?.indexMs ?? row.indexMs);
        timing('focused', row.phases?.focusedMs);
        timing('other + render', row.phases?.restMs);
    } else if (row.surface === 'epm' && !project) {
        timing('projects listed', row.indexMs);
    }
    const evidence = project ? (selected ? [selected] : []) : row.surface === 'eng_sprint' ? lanes : [row];
    const states = new Set(evidence.map(item => item.cacheState));
    if (states.size === 1 && ['hit', 'miss', 'mixed'].includes(evidence[0].cacheState)) parts.push('cache ' + evidence[0].cacheState);
    if (evidence.some(item => item.completeness === 'capped')) parts.push('capped');
    else if (evidence.some(item => item.completeness === 'unknown')) parts.push('unverified');
    return parts.join(' · ');
}

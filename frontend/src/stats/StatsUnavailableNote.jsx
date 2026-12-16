import React from 'react';
import { classifyPeriods, sourceFailureSentence, unavailablePeriodNames } from './statsScope.js';
import { SOURCE_FAILURE_REASONS } from './excludedCapacityStats.js';

// The one "unavailable, not zero" note for the Sprint-range views (Excluded Capacity, Mono vs Cross, Project Track):
// the unavailable periods, then one recovery sentence per failed Sprint. The failure code is kept for diagnostics in
// the hover title only. While loading, Sprints still pending are progress, not failures, so only failed ones count.
export default function StatsUnavailableNote({ sprints, meta, loading = false, audience = null, parentlessCount = 0 }) {
    const loadedIds = Array.isArray(meta?.loadedSprintIds) ? meta.loadedSprintIds : null;
    const reasons = meta?.unavailableReasons || {};
    const failedIds = (meta?.unavailableSprintIds || []).map(String);
    const classified = loadedIds ? classifyPeriods(sprints, loading ? (sprints || []).map(sprint => sprint?.id).filter(id => !failedIds.includes(String(id))) : loadedIds, failedIds) : [];
    const unavailable = unavailablePeriodNames(classified);
    const failed = classified.filter(period => period.state === 'unavailable' && failedIds.includes(period.id));
    if (!unavailable.length && !(parentlessCount > 0)) return null;
    return (
        <>
            {unavailable.length > 0 && (
                <div className="stats-note" data-stats-unavailable-note="true">Unavailable periods (not zero): {unavailable.join(', ')}</div>
            )}
            {failed.map((period) => {
                const code = SOURCE_FAILURE_REASONS.includes(reasons[period.id]) ? reasons[period.id] : 'unknown';
                return (
                    <div className="stats-note" key={period.id} data-stats-unavailable-sprint={period.id} title={code}>
                        {period.name}: {sourceFailureSentence(code, audience || {})}
                    </div>
                );
            })}
            {parentlessCount > 0 && (
                <div className="stats-note" data-stats-parentless="true">{parentlessCount} {parentlessCount === 1 ? 'item has' : 'items have'} no parent in Jira and {parentlessCount === 1 ? 'is' : 'are'} not counted. Set their parent in Jira.</div>
            )}
        </>
    );
}

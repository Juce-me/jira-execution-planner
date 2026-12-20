import * as React from 'react';
import { afterLoadPaint } from '../eng/loadPerformance.js';
import { recordPerformanceLoad } from '../api/performanceApi.js';

// Keep the opening clock while the default Department, Sprint and Team resolve.
// A refresh token is captured before the catalog read and belongs only to this scope.
export function useMyTeamPerformance({ reading, sessionKey, groupId, sprintValue, selectedSprint, teamId, workContext, read, backendUrl, performanceGate }) {
    const current = React.useRef(null);
    const previous = current.current;
    const keys = [sessionKey, groupId, sprintValue, selectedSprint, teamId, workContext?.id, workContext?.revision];
    if (!reading) current.current = null;
    else if (!previous || keys.some((value, i) => previous.keys[i] && previous.keys[i] !== value)) {
        current.current = { keys, started: performance.now() };
    } else previous.keys = keys;
    const scope = current.current;
    const refresh = scope && read.refresh?.scope === scope ? read.refresh : null;
    const measurement = React.useMemo(() => {
        if (!scope || !groupId || !selectedSprint || !teamId || !performanceGate?.enabled) return null;
        const started = refresh?.started ?? scope.started;
        const sent = new Set();
        return {
            refreshing: Boolean(refresh), cancelled: document.hidden,
            async paint(metric, visible) {
                try {
                    if (this.cancelled || sent.has(metric)) return;
                    await afterLoadPaint();
                    if (!visible() || this.cancelled || document.hidden || sent.has(metric)) return;
                    sent.add(metric);
                    const durationMs = Math.max(0, performance.now() - started);
                    await performanceGate.ready;
                    if (performanceGate.enabled) await recordPerformanceLoad(backendUrl, {
                        surface: 'my_team', loadId: crypto.randomUUID(), outcome: 'success', metric, durationMs,
                        groupId: String(groupId), sprintId: String(selectedSprint), scopeType: refresh ? 'refresh' : 'initial',
                    });
                } catch { /* Diagnostics never interrupt My Team. */ }
            },
        };
    }, [scope, refresh, groupId, selectedSprint, teamId, performanceGate, backendUrl]);
    React.useLayoutEffect(() => {
        if (!measurement) return;
        const hide = () => { if (document.hidden) measurement.cancelled = true; };
        document.addEventListener('visibilitychange', hide);
        return () => document.removeEventListener('visibilitychange', hide);
    }, [measurement]);
    return { measurement, startRefresh: () => ({ scope, started: performance.now() }) };
}

export function useCapacityPaint(measurement, metric, ready) {
    React.useLayoutEffect(() => {
        if (!measurement || !ready) return;
        let visible = true;
        measurement.paint(metric, () => visible);
        return () => { visible = false; };
    }, [measurement, metric, ready]);
}

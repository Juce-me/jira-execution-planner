import * as React from 'react';
import { analyticsToken } from '../analytics/dashboardAnalytics.js';

// Pure precedence chain for the ENG mode SegmentedControl: statistics beats planning beats board beats
// my-team beats the catch-up default. Missing/undefined flags behave like false.
export function deriveActiveEngMode({ showStats, showPlanning, showBoard, showMyTeam } = {}) {
    if (showStats) return 'statistics';
    if (showPlanning) return 'planning';
    if (showBoard) return 'board';
    if (showMyTeam) return 'my-team';
    return 'catch-up';
}

// Owns the four mutual-exclusion effects between Planning/Stats/Board/My Team and derives the
// active mode plus an applyEngMode setter usable as the SegmentedControl's onChange prop.
export function useEngModeState({
    showPlanning, setShowPlanning,
    showStats, setShowStats,
    showBoard, setShowBoard,
    showMyTeam = false, setShowMyTeam = () => {},
    trackSelectContent,
    onEnterCatchUp,
}) {
    React.useEffect(() => {
        if (showPlanning) {
            setShowStats(false);
            setShowBoard(false);
            setShowMyTeam(false);
        }
    }, [showPlanning]);

    React.useEffect(() => {
        if (showStats) {
            setShowPlanning(false);
            setShowBoard(false);
            setShowMyTeam(false);
        }
    }, [showStats]);

    React.useEffect(() => {
        if (showBoard) {
            setShowPlanning(false);
            setShowStats(false);
            setShowMyTeam(false);
        }
    }, [showBoard]);

    React.useEffect(() => {
        if (showMyTeam) {
            setShowPlanning(false);
            setShowStats(false);
            setShowBoard(false);
        }
    }, [showMyTeam]);

    const activeEngMode = deriveActiveEngMode({ showStats, showPlanning, showBoard, showMyTeam });

    const applyEngMode = React.useCallback((mode) => {
        const nextMode = String(mode || 'catch-up');
        trackSelectContent('eng_mode', nextMode, { from_mode: analyticsToken(activeEngMode), dashboard_view: 'eng' });
        // Same batch as the mode change, so the alert effect and readiness each load once when Catch Up opens.
        if (nextMode === 'catch-up') onEnterCatchUp?.();
        setShowPlanning(nextMode === 'planning');
        setShowStats(nextMode === 'statistics');
        setShowBoard(nextMode === 'board');
        setShowMyTeam(nextMode === 'my-team');
    }, [activeEngMode, trackSelectContent, onEnterCatchUp, setShowPlanning, setShowStats, setShowBoard, setShowMyTeam]);

    return { activeEngMode, applyEngMode };
}

import * as React from 'react';
import SegmentedControl from '../ui/SegmentedControl.jsx';

export function EpmSurfaceControl({ activeSurface, onChange, scenarioAvailability, accessHold = false }) {
    return (
        <SegmentedControl
            className="eng-mode-control"
            ariaLabel="EPM surface"
            value={activeSurface}
            onChange={onChange}
            options={[
                {
                    value: 'projects',
                    label: 'Projects',
                    disabled: accessHold,
                    title: accessHold ? 'EPM access was lost. Save or discard your Scenario changes first.' : 'Show EPM projects',
                },
                {
                    value: 'scenario',
                    label: 'Scenario',
                    disabled: scenarioAvailability.disabled,
                    title: scenarioAvailability.reason || 'Show scenario planner',
                },
            ]}
        />
    );
}

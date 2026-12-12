import * as React from 'react';
import SegmentedControl from '../ui/SegmentedControl.jsx';

export default function EngModeControl({
    activeMode,
    isCompletedSprintSelected,
    onChange,
    selectedSprint,
}) {
    return (
        <SegmentedControl
            className="eng-mode-control"
            ariaLabel="ENG view mode"
            value={activeMode}
            onChange={onChange}
            containerProps={{ 'data-onboarding-target': 'eng-mode-control' }}
            options={[
                { value: 'my-team', label: 'My Team', title: 'Show one Team of the Department' },
                { value: 'catch-up', label: 'Catch Up', title: 'Return to default state' },
                {
                    value: 'planning',
                    label: 'Planning',
                    disabled: !selectedSprint || isCompletedSprintSelected,
                    title: 'Show sprint planning panel',
                },
                {
                    value: 'board',
                    label: 'Board',
                    title: 'Show the group board',
                },
                {
                    value: 'statistics',
                    label: 'Statistics',
                    title: 'Show sprint statistics',
                }
            ]}
        />
    );
}

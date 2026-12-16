import * as React from 'react';

import { adminTabIdsFor, effectiveAdminTab } from './settingsTabIds.js';

const HELP_KEYS = {
    project: 'adminProject', scope: 'adminScope', source: 'adminSource', mapping: 'adminMapping',
    capacity: 'adminCapacity', priorityWeights: 'adminWeights', access: 'adminAccess', performance: 'performance',
};

const ADMIN_TABS = [
    ['project', 'Project config'],
    ['scope', 'Scope projects'],
    ['source', 'Jira source'],
    ['mapping', 'Field mapping'],
    ['capacity', 'Capacity source'],
    ['priorityWeights', 'Priority weights'],
    ['access', 'Access'],
    ['performance', 'Performance'],
];

export default function AdminSettingsTabs({ activeTab: requestedTab, onSelect, onKeyDown, performanceAvailable = false, accessAvailable = true, workConfigMode = 'legacy' }) {
    const activeTab = effectiveAdminTab(workConfigMode, requestedTab);
    const visible = adminTabIdsFor(workConfigMode, { accessAvailable, performanceAvailable });
    return (
        <div
            className="group-modal-tabs epm-settings-tabs"
            role="tablist"
            aria-label="Admin settings sections"
            aria-orientation="vertical"
            onKeyDown={event => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return onKeyDown(event);
                event.preventDefault();
                const step = event.key === 'ArrowDown' ? 1 : -1;
                const next = visible[(visible.indexOf(activeTab) + step + visible.length) % visible.length];
                onSelect(next);
                window.requestAnimationFrame(() => document.getElementById(`admin-settings-${next}-tab`)?.focus());
            }}
        >
            {ADMIN_TABS.filter(([id]) => visible.includes(id)).map(([id, label]) => (
                <button
                    className={`group-modal-tab ${activeTab === id ? 'active' : ''}`}
                    onClick={() => onSelect(id)}
                    role="tab"
                    data-settings-help={HELP_KEYS[id]}
                    tabIndex={activeTab === id ? 0 : -1}
                    aria-selected={activeTab === id}
                    aria-controls={`admin-settings-${id}-panel`}
                    id={`admin-settings-${id}-tab`}
                    type="button"
                    key={id}
                >{label}</button>
            ))}
        </div>
    );
}

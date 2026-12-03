// Mount harness for today's Department editor.
//
// Mounts the real TeamGroupsSettings inside the real SettingsModal shell (so `.group-modal` keeps
// its production height, min(86vh, 720px), and `.group-pane-right` scrolls as in the app) with the
// three-tab row DepartmentsSettingsTab renders above it. Props come from the reference fixture;
// every callback is a no-op because the harness only measures and photographs the saved view.

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import SettingsModal from '../../frontend/src/settings/SettingsModal.jsx';
import TeamGroupsSettings from '../../frontend/src/settings/TeamGroupsSettings.jsx';
import { referenceDepartmentEditorProps } from '../fixtures/departmentEditorReference.mjs';

function Harness() {
    const props = referenceDepartmentEditorProps(window.__departmentEditorHarnessOverrides || {});
    return (
        <SettingsModal
            activeTab="groups"
            tabs={[
                { id: 'groups', label: 'Departments' },
                { id: 'epm', label: 'EPM' },
            ]}
            onRequestClose={() => {}}
            onSave={() => {}}
        >
            <div
                className="group-modal-tabs epm-settings-tabs"
                role="tablist"
                aria-label="Departments settings sections"
            >
                <button className="group-modal-tab active" role="tab" aria-selected="true" type="button">Department setup</button>
                <button className="group-modal-tab" role="tab" aria-selected="false" type="button">Department labels</button>
                <button className="group-modal-tab" role="tab" aria-selected="false" type="button">Boards</button>
            </div>
            <div id="department-settings-teams-panel" role="tabpanel">
                <TeamGroupsSettings {...props} />
            </div>
        </SettingsModal>
    );
}

createRoot(document.getElementById('harness-root')).render(<Harness />);

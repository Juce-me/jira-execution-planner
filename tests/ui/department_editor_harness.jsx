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
import FirstRunGroupConfigurationGuide, { FIRST_RUN_CONFIGURATION_GUIDE_STEPS } from '../../frontend/src/settings/FirstRunGroupConfigurationGuide.jsx';
import { referenceDepartmentEditorProps } from '../fixtures/departmentEditorReference.mjs';

// Overrides beyond the editor props: `labelsTabEnabled` (default true) mirrors DepartmentsSettingsTab's tab bar,
// and `guideStep` (a first-run guide step name) mounts the real guide over the editor with Back/Continue wired.
function Harness() {
    const overrides = window.__departmentEditorHarnessOverrides || {};
    const props = referenceDepartmentEditorProps(overrides);
    const labelsTabEnabled = overrides.labelsTabEnabled !== false;
    const [guideStep, setGuideStep] = React.useState(overrides.guideStep || null);
    const stepIndex = FIRST_RUN_CONFIGURATION_GUIDE_STEPS.indexOf(guideStep);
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
            <div className="work-config-tabbar">
                <div
                    className="group-modal-tabs epm-settings-tabs"
                    role="tablist"
                    aria-label="Departments settings sections"
                >
                    <button className="group-modal-tab active" role="tab" aria-selected="true" type="button">Department setup</button>
                    <button
                        className="group-modal-tab"
                        role="tab"
                        aria-selected="false"
                        type="button"
                        disabled={!labelsTabEnabled}
                        aria-describedby={labelsTabEnabled ? undefined : 'department-labels-reason'}
                    >Department labels</button>
                    <button className="group-modal-tab" role="tab" aria-selected="false" type="button">Boards</button>
                </div>
                {!labelsTabEnabled && (
                    <span
                        className="group-modal-meta"
                        id="department-labels-reason"
                        style={{ alignSelf: 'center', flexShrink: 0, padding: '0 0.9rem', whiteSpace: 'nowrap' }}
                    >Save a Department first</span>
                )}
            </div>
            <div id="department-settings-teams-panel" role="tabpanel">
                <TeamGroupsSettings {...props} />
                {guideStep && (
                    <FirstRunGroupConfigurationGuide
                        step={guideStep}
                        entityNames={props.entityNames}
                        group={props.activeGroupDraft}
                        groups={props.groupDraft.groups}
                        onBack={() => setGuideStep(FIRST_RUN_CONFIGURATION_GUIDE_STEPS[Math.max(0, stepIndex - 1)])}
                        onContinue={() => setGuideStep(FIRST_RUN_CONFIGURATION_GUIDE_STEPS[Math.min(FIRST_RUN_CONFIGURATION_GUIDE_STEPS.length - 1, stepIndex + 1)])}
                        onCancel={() => {}}
                        onRetry={() => {}}
                        onReturn={() => {}}
                    />
                )}
            </div>
        </SettingsModal>
    );
}

createRoot(document.getElementById('harness-root')).render(<Harness />);

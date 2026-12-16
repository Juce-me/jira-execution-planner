import * as React from 'react';
import admin from './adminHelp.js';
import departments from './departmentHelp.js';
import performance from './performanceHelp.js';

const hints = {
    ...admin,
    ...departments,
    ...performance,
    admin: ['Admin', 'Manage shared project configuration, field mapping and workspace settings.'],
    departments: ['Departments', 'Choose a Department to edit its teams, capacity, allocation and board.'],
    connections: ['Connections', 'Control your EPM view and check access with your Atlassian sign-in.'],
    epm: ['EPM', 'Choose your goals and map projects to Jira labels. These choices apply only to you.'],
    replay: ['Onboarding', 'Replay the guided setup after saving or discarding pending changes.'],
    test: ['Test configuration', 'Check the Jira connection using saved settings. Draft edits are excluded.'],
    cancel: ['Cancel', 'Close settings. You can review or discard pending edits before leaving.'],
    save: ['Save', 'Apply pending edits across sections. Completed personal preference changes are already saved.'],
    visibility: ['EPM view', 'Read goals and projects with your Atlassian sign-in. Turning off the view keeps your saved goals and labels.'],
    scope: ['Scope', 'Choose which Home goals supply your projects. Save changes to update your EPM view.'],
    hierarchy: ['Work hierarchy', 'This quarter uses the workspace hierarchy. Edit shared mappings in Admin if permitted.'],
    site: ['Atlassian site', 'The site is detected from the Jira connection. Check that connection if the site is missing.'],
    prefix: ['Label prefix', 'Filter Home tags and label suggestions. Each mapped project uses one exact Jira label.'],
    root: ['Main goal', 'Changing or clearing the main goal removes its selected sub-goals from this draft.'],
    children: ['Sub-goals', 'Select one or more child goals. Projects under nested goals are included.'],
    projects: ['Projects', 'Review Home projects or add custom projects. Unmapped Home projects show metadata only.'],
    projectView: ['Project status', 'Show current, archived or all projects without changing your mappings.'],
    refresh: ['Refresh', 'Reload projects from Home and restore temporarily hidden rows.'],
    custom: ['Custom project', 'Choose a name and a Jira label for a project outside your Home goals.'],
    projectName: ['Display name', 'Rename the project in your EPM view. Its name in Home stays the same.'],
    label: ['Jira label', 'Choose one exact label for the rollup. Search all labels to go beyond the prefix.'],
    hide: ['Hide project', 'Hide this Home row until refresh. The project remains in Home.'],
    remove: ['Delete custom project', 'Remove this entry from your draft. Save to apply the change to your EPM view.'],
};
const controls = 'button,summary,input,textarea,select,a[href],[tabindex],[role="combobox"]';
const targetFor = node => node.closest?.('[data-settings-help]');

export default function SettingsFieldHelp({ section }) {
    const id = React.useId();
    const row = React.useRef(null);
    const [expanded, setExpanded] = React.useState(false);
    const [current, setCurrent] = React.useState(section);

    React.useLayoutEffect(() => {
        const dialog = row.current.closest('[data-settings-dialog]');
        let active = null;
        let key = section;
        setCurrent(section);
        function show(target) {
            active = target;
            const next = target?.dataset.settingsHelp || section;
            if (next !== key) {
                key = next;
                setCurrent(key);
            }
        }
        // Picker menus may be portalled outside the modal. Only opt-in targets carry hints.
        function inspect(event) {
            const target = targetFor(event.target);
            if (target && hints[target.dataset.settingsHelp]) {
                if (!dialog.contains(target)) bind(target);
                show(target);
            }
        }
        function describe(control) {
            const name = targetFor(control)?.dataset.settingsHelp;
            const old = control.getAttribute('aria-describedby') || '';
            const refs = old.split(/\s+/).filter(ref => ref && !ref.startsWith(id + '-'));
            if (hints[name]) refs.push(id + '-' + name);
            if (old === refs.join(' ')) return;
            if (refs.length) control.setAttribute('aria-describedby', refs.join(' '));
            else control.removeAttribute('aria-describedby');
        }
        function bind(node) {
            if (node.matches?.(controls)) describe(node);
            node.querySelectorAll?.(controls).forEach(describe);
        }
        bind(dialog);
        const observer = new MutationObserver(records => {
            for (const change of records) {
                if (change.attributeName === 'aria-selected' && change.target.matches('[role="tab"][aria-selected="true"]')) {
                    // A correction action can focus the new field in the same commit as the tab change.
                    show(targetFor(document.activeElement) || targetFor(change.target));
                } else if (change.attributeName === 'aria-describedby') describe(change.target);
                else if (change.attributeName) bind(change.target);
                else change.addedNodes.forEach(bind);
            }
            if (active && (!active.isConnected || active.dataset.settingsHelp !== key)) show(null);
        });
        observer.observe(dialog, { subtree: true, childList: true, attributeFilter: ['aria-describedby', 'data-settings-help', 'aria-selected'] });
        document.addEventListener('focusin', inspect);
        document.addEventListener('pointermove', inspect);
        return () => {
            observer.disconnect();
            document.removeEventListener('focusin', inspect);
            document.removeEventListener('pointermove', inspect);
        };
    }, [id, section]);

    const [title, body] = hints[current] || ['Field help', 'Point to a setting or focus it with the keyboard.'];
    return <>
        <button type="button" className="secondary compact" aria-expanded={expanded} aria-controls={id}
            onClick={() => setExpanded(value => !value)}>Field help <span aria-hidden="true">{expanded ? '−' : '+'}</span></button>
        <div ref={row} id={id} data-field-help-row hidden={!expanded}>
            <strong>{title}</strong> {body}
        </div>
        <div hidden>{Object.entries(hints).map(([name, [, hint]]) => <span key={name} id={id + '-' + name}>{hint}</span>)}</div>
    </>;
}

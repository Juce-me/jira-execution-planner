import * as React from 'react';
import { searchComponents, searchProjects } from '../api/jiraCatalogApi.js';
import { fetchAvailableIssueTypes } from '../api/configApi.js';
import { resolveBackendUrl } from '../api/backendUrl.js';

// The numeric project id and issue type id Jira's create screen needs, read through the existing project search and issue type
// metadata helpers and kept for the session under a boundary (the Jira site and work configuration the caller names; '' when it
// names none): one project request per project key and boundary, one issue-types request per boundary. A project that does not
// exist is kept (the row falls back without asking again); a failed request is not: the next ask for that key (a row change or
// a remount) reads it again, once. Nothing is requested until a row asks. The issue type id is the saved work configuration's
// own id when it has one; otherwise it is found by name and only when exactly one type has that name, because a site can hold
// several types called "Epic" and the link must never guess which one the project uses.
const projects = new Map();   // `${boundary}\u0000${KEY}` -> { state: 'pending' | 'done' | 'failed', id }
const issueTypes = new Map(); // boundary -> { state: 'pending' | 'done' | 'failed', ids: Map(lower-case name -> id) }
let version = 0;
const componentIds = new Map(); // `${boundary}\u0000${lower-case name}` -> { state: 'pending' | 'done' | 'failed', id }
const listeners = new Set();
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
const settle = () => { version += 1; listeners.forEach(listener => listener()); };
const projectEntry = (boundary, key) => `${boundary}\u0000${key}`;

// The cache boundary for a caller: the Jira site plus the work configuration (id and revision) its ids belong to.
export function jiraCreateTargetBoundary({ jiraUrl = '', configurationId = '', configurationRevision = '' } = {}) {
    return JSON.stringify([String(jiraUrl || '').trim().replace(/\/+$/, '').toLowerCase(), String(configurationId ?? ''), String(configurationRevision ?? '')]);
}

// Admitted project keys of one caller and boundary: earlier admissions stay, new keys are added in on-screen (row) order up to
// `max`, so the first rows get their links.
export function capProjectKeys(admitted, wanted, max) {
    const next = new Set(admitted);
    for (const key of new Set(wanted)) {
        if (next.size >= max) break;
        next.add(key);
    }
    return next;
}

// '' when the project does not exist (or has no numeric id), null when the request failed.
async function readProjectId(backendUrl, key) {
    try {
        const response = await searchProjects(backendUrl, { query: key });
        if (!response.ok) return null;
        const match = ((await response.json())?.projects || []).find(project => String(project?.key || '').toUpperCase() === key);
        return /^\d+$/.test(String(match?.id || '')) ? String(match.id) : '';
    } catch (error) {
        return null;
    }
}

// The id of the component with exactly this name in the configuration's projects: {} when none, null when the request failed.
async function readComponentId(backendUrl, name, scope) {
    try {
        const response = await searchComponents(backendUrl, { query: name, ...scope });
        if (!response.ok) return null;
        const match = ((await response.json())?.components || []).find(component => String(component?.name || '').trim().toLowerCase() === name.toLowerCase());
        return /^\d+$/.test(String(match?.id || '')) ? { id: String(match.id), projectKey: String(match.projectKey || '').toUpperCase() } : {};
    } catch {
        return null;
    }
}

// The name -> id map, or null when the request failed.
async function readIssueTypeIds(backendUrl) {
    const ids = new Map();
    try {
        const response = await fetchAvailableIssueTypes(backendUrl);
        if (!response.ok) return null;
        for (const type of (await response.json())?.issueTypes || []) {
            const name = String(type?.name || '').trim().toLowerCase();
            // Only the scoped catalog carries ids. A name shared by several non-subtask types maps to '' (ambiguous: no link).
            if (!name || type.subtask || !/^\d+$/.test(String(type?.id || ''))) continue;
            ids.set(name, ids.has(name) ? '' : String(type.id));
        }
    } catch (error) {
        return null;
    }
    return ids;
}

function ensure(boundary, projectKeys, needIssueTypes, componentNames = [], componentScope = {}) {
    const backendUrl = resolveBackendUrl(window);
    const types = issueTypes.get(boundary);
    if (needIssueTypes && (!types || types.state === 'failed')) {
        issueTypes.set(boundary, { state: 'pending', ids: new Map() });
        readIssueTypeIds(backendUrl).then(ids => {
            issueTypes.set(boundary, ids ? { state: 'done', ids } : { state: 'failed', ids: new Map() });
            settle();
        });
    }
    for (const name of componentNames) {
        const entryKey = projectEntry(boundary, name.toLowerCase());
        const entry = componentIds.get(entryKey);
        if (entry && entry.state !== 'failed') continue;
        componentIds.set(entryKey, { state: 'pending', id: '' });
        readComponentId(backendUrl, name, componentScope).then(match => {
            componentIds.set(entryKey, match === null ? { state: 'failed', id: '' } : { state: 'done', ...match });
            settle();
        });
    }
    for (const key of projectKeys) {
        const entryKey = projectEntry(boundary, key);
        const entry = projects.get(entryKey);
        if (entry && entry.state !== 'failed') continue;
        projects.set(entryKey, { state: 'pending', id: '' });
        readProjectId(backendUrl, key).then(id => {
            projects.set(entryKey, id === null ? { state: 'failed', id: '' } : { state: 'done', id });
            settle();
        });
    }
}

// `targetFor(projectKey)` gives { projectId, issueTypeId } once both are known, else null (still loading, unavailable, failed,
// ambiguous or beyond the cap). `projectKeys` are the projects of the rows on screen; with none, nothing is requested.
// `configuredTypeId` is the saved configuration's id for the type; when it is a numeric id the issue-types list is not
// requested at all. Options: `boundary` (from `jiraCreateTargetBoundary`; Planning uses the selected configuration for DELIVERY) and `maxProjects`, an opt-in cap
// on the distinct projects this caller looks up per boundary across row expansion and scope switches (My Team passes 8;
// without it every on-screen project is looked up, as before).
export function useJiraCreateTargets(projectKeys, issueTypeName, configuredTypeId = null, { boundary = '', maxProjects = Infinity, components = null } = {}) {
    const savedTypeId = /^\d+$/.test(String(configuredTypeId || '')) ? String(configuredTypeId) : '';
    React.useSyncExternalStore(subscribe, () => version, () => 0);
    const normalized = [...new Set(projectKeys.map(key => String(key || '').trim().toUpperCase()).filter(Boolean))];
    const admittedRef = React.useRef({ boundary, keys: new Set() });
    if (admittedRef.current.boundary !== boundary) admittedRef.current = { boundary, keys: new Set() };
    if (Number.isFinite(maxProjects)) admittedRef.current.keys = capProjectKeys(admittedRef.current.keys, normalized, maxProjects);
    const admitted = Number.isFinite(maxProjects) ? admittedRef.current.keys : null;
    const wanted = normalized.filter(key => !admitted || admitted.has(key)).sort().join('|');
    // `components` (My Team or Planning): { names, configurationId, configurationRevision, quarter } of the Department's components, looked up by
    // name in the configuration's projects once per boundary; an unresolved name is left out of the link.
    const componentNames = [...new Set((components?.names || []).map(name => String(name || '').trim()).filter(Boolean))];
    const componentKey = JSON.stringify([componentNames, components?.configurationId ?? '', components?.configurationRevision ?? '', components?.quarter ?? '']);
    React.useEffect(() => {
        if (wanted) ensure(boundary, wanted.split('|'), !savedTypeId, componentNames, { configurationId: components?.configurationId || '', configurationRevision: components?.configurationRevision ?? null, quarter: components?.quarter || '' });
    }, [wanted, savedTypeId, boundary, componentKey]);
    return (projectKey, includeComponents = true) => {
        const key = String(projectKey || '').trim().toUpperCase();
        if (admitted && !admitted.has(key)) return null;
        const projectId = projects.get(projectEntry(boundary, key))?.id;
        const issueTypeId = savedTypeId || issueTypes.get(boundary)?.ids.get(String(issueTypeName || '').trim().toLowerCase());
        if (!projectId || !issueTypeId) return null;
        if (!components || !includeComponents) return { projectId, issueTypeId };
        const matches = componentNames.map(name => componentIds.get(projectEntry(boundary, name.toLowerCase())));
        // Planning waits for its single fallback lookup. A component from a different Jira project is never usable.
        if (components.projectOnly && matches.some(match => !match || match.state === 'pending')) return null;
        return { projectId, issueTypeId, componentIds: matches.filter(match => match?.id && (!components.projectOnly || match.projectKey === key)).map(match => match.id) };
    };
}

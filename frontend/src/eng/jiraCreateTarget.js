import * as React from 'react';
import { searchProjects } from '../api/jiraCatalogApi.js';
import { fetchAvailableIssueTypes } from '../api/configApi.js';
import { resolveBackendUrl } from '../api/backendUrl.js';

// The numeric project id and issue type id Jira's create screen needs, read through the existing project search and issue type
// metadata helpers and kept for the session: one project request per project key, one issue-types request, and a failure is kept
// too, so a row falls back to plain text without asking again. Nothing is requested until a row asks. The issue type id is the
// saved work configuration's own id when it has one; otherwise it is found by name and only when exactly one type has that name,
// because a site can hold several types called "Epic" and the link must never guess which one the project uses.
const projects = new Map();   // KEY -> { state: 'pending' | 'done', id }
let issueTypes = null;        // { state: 'pending' | 'done', ids: Map(lower-case name -> id) }
let version = 0;
const listeners = new Set();
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
const settle = () => { version += 1; listeners.forEach(listener => listener()); };

async function readProjectId(backendUrl, key) {
    try {
        const response = await searchProjects(backendUrl, { query: key });
        if (!response.ok) return '';
        const match = ((await response.json())?.projects || []).find(project => String(project?.key || '').toUpperCase() === key);
        return /^\d+$/.test(String(match?.id || '')) ? String(match.id) : '';
    } catch (error) {
        return '';
    }
}

async function readIssueTypeIds(backendUrl) {
    const ids = new Map();
    try {
        const response = await fetchAvailableIssueTypes(backendUrl);
        if (!response.ok) return ids;
        for (const type of (await response.json())?.issueTypes || []) {
            const name = String(type?.name || '').trim().toLowerCase();
            // Only the scoped catalog carries ids. A name shared by several non-subtask types maps to '' (ambiguous: no link).
            if (!name || type.subtask || !/^\d+$/.test(String(type?.id || ''))) continue;
            ids.set(name, ids.has(name) ? '' : String(type.id));
        }
    } catch (error) {
        return ids;
    }
    return ids;
}

function ensure(projectKeys, needIssueTypes) {
    const backendUrl = resolveBackendUrl(window);
    if (needIssueTypes && !issueTypes) {
        issueTypes = { state: 'pending', ids: new Map() };
        readIssueTypeIds(backendUrl).then(ids => { issueTypes = { state: 'done', ids }; settle(); });
    }
    for (const key of projectKeys) {
        if (projects.has(key)) continue;
        projects.set(key, { state: 'pending', id: '' });
        readProjectId(backendUrl, key).then(id => { projects.set(key, { state: 'done', id }); settle(); });
    }
}

// `targetFor(projectKey)` gives { projectId, issueTypeId } once both are known, else null (still loading, unavailable or ambiguous).
// `projectKeys` are the projects of the placeholder rows on screen; with none, nothing is requested. `configuredTypeId` is the
// saved configuration's id for the type; when it is a numeric id the issue-types list is not requested at all.
export function useJiraCreateTargets(projectKeys, issueTypeName, configuredTypeId = null) {
    const savedTypeId = /^\d+$/.test(String(configuredTypeId || '')) ? String(configuredTypeId) : '';
    React.useSyncExternalStore(subscribe, () => version, () => 0);
    const wanted = [...new Set(projectKeys.map(key => String(key || '').trim().toUpperCase()).filter(Boolean))].sort().join('|');
    React.useEffect(() => { if (wanted) ensure(wanted.split('|'), !savedTypeId); }, [wanted, savedTypeId]);
    return projectKey => {
        const projectId = projects.get(String(projectKey || '').trim().toUpperCase())?.id;
        const issueTypeId = savedTypeId || issueTypes?.ids.get(String(issueTypeName || '').trim().toLowerCase());
        return projectId && issueTypeId ? { projectId, issueTypeId } : null;
    };
}

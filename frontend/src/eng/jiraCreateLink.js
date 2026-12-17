// Jira field ids of this deployment's classic create screen (`/secure/CreateIssueDetails!init.jspa`): Epic Name, Team and Sprint.
// Custom field ids are site-specific, so they live here and nowhere else; Team and Sprint match the backend defaults
// (`TEAM_FIELD_DEFAULT`, `SPRINT_FIELD_DEFAULT`).
export const JIRA_CREATE_FIELDS = Object.freeze({
    epicName: 'customfield_10608',
    team: 'customfield_30101',
    sprint: 'customfield_10101',
});

const CREATE_PATH = '/secure/CreateIssueDetails!init.jspa';
const SUMMARY_MAX = 255;
const URL_MAX = 1800;
const text = value => String(value ?? '').trim();
const bounded = (value, max) => value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;

// The Team's mnemonic for the title prefix: an acronym word (BSW, UI, AAEW) stays whole, any other word gives its first letter,
// "R&D", "Team" and "v-team" are dropped: Data Science -> DS, BSW UI -> BSWUI, Distribution -> D. '' when nothing is left.
export function teamMnemonic(name) {
    const words = text(name).replace(/\bR&D\b/gi, ' ').replace(/\bv-?team\b/gi, ' ').replace(/\bteams?\b/gi, ' ').split(/[^A-Za-z0-9]+/).filter(Boolean);
    return words.map(word => (/^[A-Z0-9]{2,}$/.test(word) ? word : word[0].toUpperCase())).join('').slice(0, 8);
}

// The new item's title and Epic Name: the parent's title without a leading "Request:", behind the Team's mnemonic in brackets.
function titleFor(parentSummary, teamName) {
    const mnemonic = teamMnemonic(teamName);
    const base = text(parentSummary).replace(/^request\s*[:\-–]\s*/i, '');
    return mnemonic && !base.startsWith(`[${mnemonic}]`) ? `[${mnemonic}] ${base}`.trim() : base;
}

// The plain-text description: where the new item belongs, so the user can check or pick the parent when Jira did not prefill it.
function describe({ parent, team, sprint, names }) {
    const lines = [];
    const parentKey = text(parent?.key), parentSummary = text(parent?.summary);
    if (parentKey || parentSummary) lines.push(`Part of ${[parentKey, parentSummary].filter(Boolean).join(': ')}`);
    if (text(team?.name)) lines.push(`Team: ${text(team.name)}`);
    if (text(sprint?.name)) lines.push(`Sprint: ${text(sprint.name)}`);
    if (text(names?.parent) && text(names?.child)) lines.push(`Created from Planning: this ${text(names.parent)} has no ${text(names.child)} for this Team in this Sprint.`);
    return lines.join('\n');
}

// Only inherit a project-local ID from a component still on the parent. Department order breaks ties.
export function planningEpicDefaults(parent, departmentComponents = []) {
    const normalize = name => text(name).toLowerCase();
    const available = new Map((parent?.components || []).map(component => {
        const name = text(component?.name ?? component);
        return [normalize(name), text(component?.id ?? parent.componentIdsByName?.[name])];
    }));
    const componentId = departmentComponents.map(name => available.get(normalize(name))).find(id => /^\d+$/.test(id));
    return { priorityId: parent?.priority?.id, componentIds: componentId ? [componentId] : [] };
}

// A link to Jira's own create screen with the Team, Sprint, parent and a title filled in. The user confirms in Jira; nothing is
// written from here. Returns '' when the site, project id or issue type id is unknown. Params with no value are left out; the
// description is shortened first when the URL would pass a safe length. `parent` (the system Parent select, the old Parent Link field is retired) takes the parent's key, else its issue id. The reporter (the signed-in account) and the Department's component ids are sent when known (the key and summary stay in the description either way).
export function buildJiraCreateEpicUrl({ jiraUrl, projectId, issueTypeId, parent, team, sprint, names, reporterAccountId = '', priorityId = '', componentIds = [], fields = JIRA_CREATE_FIELDS } = {}) {
    const base = text(jiraUrl).replace(/\/+$/, '');
    const pid = text(projectId), type = text(issueTypeId);
    if (!base || !pid || !type) return '';
    const summary = bounded(titleFor(parent?.summary, team?.name), SUMMARY_MAX);
    const parentId = text(parent?.id);
    const sprintId = /^\d+$/.test(text(sprint?.id)) ? text(sprint.id) : '';
    const build = description => {
        const params = new URLSearchParams();
        const add = (name, value) => { if (value) params.set(name, value); };
        add('pid', pid);
        add('issuetype', type);
        add('summary', summary);
        add(fields.epicName, summary);
        add('description', description);
        add(fields.team, text(team?.id));
        add(fields.sprint, sprintId);
        add('parent', text(parent?.key) || parentId);
        add('reporter', text(reporterAccountId));
        if (/^\d+$/.test(text(priorityId))) add('priority', text(priorityId));
        for (const id of componentIds || []) if (/^\d+$/.test(text(id))) params.append('components', text(id));
        return `${base}${CREATE_PATH}?${params.toString()}`;
    };
    let description = describe({ parent, team, sprint, names });
    let url = build(description);
    while (url.length > URL_MAX && description) {
        description = description.slice(0, Math.floor(description.length * 0.8));
        url = build(description);
    }
    return url;
}

// Jira field ids of this deployment's classic create screen (`/secure/CreateIssueDetails!init.jspa`): Epic Name, Team, Sprint and
// Parent Link. Custom field ids are site-specific, so they live here and nowhere else; Team and Sprint match the backend defaults
// (`TEAM_FIELD_DEFAULT`, `SPRINT_FIELD_DEFAULT`). Parent Link is unconfirmed on a real site: the create form was not seen to show it.
export const JIRA_CREATE_FIELDS = Object.freeze({
    epicName: 'customfield_10608',
    team: 'customfield_30101',
    sprint: 'customfield_10101',
    parentLink: 'customfield_30102',
});

const CREATE_PATH = '/secure/CreateIssueDetails!init.jspa';
const SUMMARY_MAX = 255;
const URL_MAX = 1800;
const text = value => String(value ?? '').trim();
const bounded = (value, max) => value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;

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

// A link to Jira's own create screen with the Team, Sprint, parent and a title filled in. The user confirms in Jira; nothing is
// written from here. Returns '' when the site, project id or issue type id is unknown. Params with no value are left out; the
// description is shortened first when the URL would pass a safe length. `parent` and the Parent Link field are sent only when the
// parent's issue id is known (the key and summary stay in the description either way).
export function buildJiraCreateEpicUrl({ jiraUrl, projectId, issueTypeId, parent, team, sprint, names, fields = JIRA_CREATE_FIELDS } = {}) {
    const base = text(jiraUrl).replace(/\/+$/, '');
    const pid = text(projectId), type = text(issueTypeId);
    if (!base || !pid || !type) return '';
    const summary = bounded(text(parent?.summary), SUMMARY_MAX);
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
        add('parent', parentId);
        add(fields.parentLink, parentId);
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

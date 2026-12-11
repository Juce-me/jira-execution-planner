// My Team people helpers (#311, spec sections 5, 6 and 8): pure functions shared by the Team strip (Task 3) and the People block
// (Task 4). A person is `{accountId, displayName, avatarUrl, roles}` as the roster route returns it (roles `team_lead`,
// `delivery_owner`, `member`); People rows may add load keys (`total`, `done`, `inProgress`, `left`), `fromWork`, and the
// Unassigned row carries `unassigned: true`.

const ROLE_ORDER = [['team_lead', 'Lead'], ['delivery_owner', 'Delivery owner'], ['member', 'Member']];
const STACK_SIZE = 5;
const NUMERIC_SORTS = new Set(['total', 'done', 'inProgress', 'left']);

export function roleLabels(roles = []) {
    return ROLE_ORDER.filter(([role]) => roles.includes(role)).map(([, label]) => label);
}

// A delivery owner who only holds that role and has no assigned work has no capacity to show: no bar and no number
// (operator, 2026-12-11). Work assigned to them, or a member or lead role, keeps the column.
export const showsPersonCapacity = (row) => {
    const roles = row?.roles || [];
    return !(roles.includes('delivery_owner') && !roles.includes('member') && !roles.includes('team_lead') && !(row.total > 0));
};

const fold = (person) => String(person?.displayName || '').toLowerCase();
const isUnassigned = (person) => Boolean(person?.unassigned) || !person?.accountId;
function byName(a, b) {
    const nameA = fold(a);
    const nameB = fold(b);
    if (nameA !== nameB) return nameA < nameB ? -1 : 1;
    const idA = String(a?.accountId || '');
    const idB = String(b?.accountId || '');
    return idA < idB ? -1 : idA > idB ? 1 : 0;
}

// The viewer first whenever they are in the list (a member or a contributor, even one not on the roster), then the rest by the
// chosen key (Name ascending; Total, Done, In progress and Left descending), ties by name, and Unassigned pinned last.
export function orderPeople(people, viewerAccountId, sort = 'name') {
    const key = NUMERIC_SORTS.has(sort) ? sort : 'name';
    const rank = (person) => (isUnassigned(person) ? 2 : (viewerAccountId && person.accountId === viewerAccountId ? 0 : 1));
    return [...(people || [])].sort((a, b) => {
        const rankDiff = rank(a) - rank(b);
        if (rankDiff) return rankDiff;
        if (key !== 'name') {
            const diff = (Number(b?.[key]) || 0) - (Number(a?.[key]) || 0);
            if (diff) return diff;
        }
        return byName(a, b);
    });
}

const hasRole = (person, role) => Array.isArray(person?.roles) && person.roles.includes(role);
const isOther = (person) => hasRole(person, 'member') && !hasRole(person, 'team_lead') && !hasRole(person, 'delivery_owner');

// "N other members" is the watcher set minus the lead and the delivery owner, who are shown separately.
export function countOtherMembers(roster) {
    return (roster?.people || []).filter(isOther).length;
}

// The strip model: the lead and delivery owner chips ("Not set" when missing; one chip with both labels when one person holds
// both), the other members in display order (viewer first), the first five for the stack, the "+N" rest, and the members line.
export function buildStripModel(roster, viewerAccountId = roster?.viewerAccountId ?? null) {
    const status = roster?.rosterStatus || 'unavailable';
    const people = roster?.people || [];
    const lead = roster?.lead || null;
    const owner = roster?.deliveryOwner || null;
    const leads = [];
    if (lead && owner && lead.accountId === owner.accountId) {
        leads.push({ person: lead, labels: ['Lead', 'Delivery owner'], lead: true });
    } else {
        leads.push({ person: lead, labels: ['Lead'], lead: true });
        leads.push({ person: owner, labels: ['Delivery owner'], lead: false });
    }
    const named = status === 'ok' || status === 'partial';
    const others = named ? orderPeople(people.filter(isOther), viewerAccountId) : [];
    const otherCount = others.length;
    const rest = others.slice(STACK_SIZE);
    let membersText;
    if (status === 'empty') membersText = 'Members not set yet';
    else if (status === 'restricted') membersText = 'Roster unavailable';
    else if (status === 'partial') {
        const namedWatchers = people.filter((person) => hasRole(person, 'member')).length;
        membersText = `Showing ${namedWatchers} of ${roster?.watcherCount ?? namedWatchers} members`;
    } else if (otherCount === 0) membersText = 'No other members';
    else membersText = `${otherCount} other ${otherCount === 1 ? 'member' : 'members'}`;
    return {
        status,
        complete: status === 'ok' || status === 'empty',
        leads,
        others,
        otherCount,
        stack: others.slice(0, STACK_SIZE),
        more: rest.length ? { count: rest.length, title: rest.map((person) => person.displayName || 'Unnamed').join(', ') } : null,
        membersText,
    };
}

// The duplicate-ticket pick is sent only when the server listed it among the Team's candidates for the rendered Sprint.
export function duplicatePick(candidates, pick) {
    if (!pick) return null;
    return (candidates || []).some((candidate) => candidate?.ticketKey === pick) ? pick : null;
}

// Two letters for the avatar's initials fallback and one of five fixed tints chosen by the account id.
export function initialsOf(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return (parts.length === 1 ? parts[0].slice(0, 2) : `${parts[0][0]}${parts[parts.length - 1][0]}`).toUpperCase();
}

export function tintOf(accountId) {
    let hash = 0;
    for (const char of String(accountId || '')) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return hash % 5;
}

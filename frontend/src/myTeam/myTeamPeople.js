// My Team people helpers (#311, spec sections 5, 6 and 8): pure functions shared by the Team strip (Task 3) and the People block
// (Task 4). A person is `{accountId, displayName, avatarUrl, roles}` as the roster route returns it (roles `team_lead`,
// `delivery_owner`, `member`); People rows may add load keys (`total`, `done`, `inProgress`, `left`), `fromWork`, and the
// Unassigned row carries `unassigned: true`.

const ROLE_ORDER = [['team_lead', 'Lead'], ['delivery_owner', 'Delivery owner'], ['member', 'Member']];
const NUMERIC_SORTS = new Set(['total', 'done', 'inProgress', 'left']);

export function roleLabels(roles = []) {
    return ROLE_ORDER.filter(([role]) => roles.includes(role)).map(([, label]) => label);
}

// A delivery owner has no capacity, so no People row, unless they are also a watcher (member) or the lead (operator,
// 2026-12-11). Work assigned to them still counts in the Team totals; only the row is dropped.
export const showsPersonRow = (row) => {
    const roles = row?.roles || [];
    return !(roles.includes('delivery_owner') && !roles.includes('member') && !roles.includes('team_lead'));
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
// both), the other members in display order (viewer first), every one of them in the stack, and the members line.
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
    let membersText;
    if (status === 'empty') membersText = 'Members not set yet';
    else if (status === 'restricted') membersText = 'Roster unavailable';
    else if (status === 'partial') {
        const namedWatchers = people.filter((person) => hasRole(person, 'member')).length;
        membersText = `Showing ${namedWatchers} of ${roster?.watcherCount ?? namedWatchers} members`;
    } else if (otherCount === 0) membersText = 'No Team Members';
    else membersText = `${otherCount} Team ${otherCount === 1 ? 'Member' : 'Members'}`;
    return {
        status,
        complete: status === 'ok' || status === 'empty',
        leads,
        others,
        otherCount,
        stack: others,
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

// One reassignment at a time (EXEC-my-team-edit-actions Task 1): the shared field-edit controller keeps one active editor, so a second
// drop while one is open is refused (a visible busy note), never queued. A drop's cleanup is bound to its own token.
export function createDropGate() {
    let open = null;
    let sequence = 0;
    return {
        begin(issueKey) {
            if (open) return null;
            open = { token: ++sequence, issueKey };
            return open;
        },
        current: () => open,
        isCurrent: (token) => open?.token === token,
        end(token) { if (open?.token === token) open = null; },
    };
}

// The drop flow: `open()` is the component's one pinned openEditor call (docs/design-system.md `myTeamAssign`). It opens this drop's own
// editor; the flow waits for its metadata, sends the person through that editor and closes that editor only.
// `superseded`: another opener replaced the editor first, so nothing was sent. `unconfirmed`: the write was refused or not confirmed;
// the editor stays open with the controller's own error. `busy`: another drop is open.
export async function runAssignDrop({ gate, edits, issueKey, person, open, onStart, onEnd }) {
    const drop = gate.begin(issueKey);
    if (!drop) return { status: 'busy', busyKey: gate.current()?.issueKey || '' };
    onStart?.(drop);
    let result = { status: 'superseded', drop };
    try {
        const opening = open();
        const editor = edits.getState().activeEditor; // opened synchronously: this drop's own editor
        const metadata = await opening;
        if (metadata && edits.getState().activeEditor?.id === editor.id) {
            const response = await edits.submit(person, { editorId: editor.id });
            if (response) {
                edits.closeEditor(undefined, editor.id);
                result = { status: 'confirmed', drop, editor, response };
            } else result = { status: 'unconfirmed', drop, editor };
        }
        return result;
    } finally {
        gate.end(drop.token);
        onEnd?.(drop, result);
    }
}


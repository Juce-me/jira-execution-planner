// The My Team attention list, view layer (#311 Task 5d-2, spec sections 7 and 12; approved mock 04-attention): which block state
// renders, the per-category notes (Epics Required and the cohort categories fail independently), the four-row split around
// the "Show N more" toggle, the role-worded title and the check time. Pure: no request, no React.

export const ATTENTION_VISIBLE_ROWS = 4;

// Consecutive rows under one plain heading. The toggle sits after row four and stays there when expanded: a category that
// continues past it repeats its heading below the toggle.
function sections(items) {
    return items.reduce((out, item) => {
        const last = out[out.length - 1];
        if (last && last.heading === item.heading) last.items.push(item);
        else out.push({ heading: item.heading, items: [item] });
        return out;
    }, []);
}

export function splitAttentionRows(items = [], { expanded = false } = {}) {
    const hiddenCount = Math.max(0, items.length - ATTENTION_VISIBLE_ROWS);
    return {
        before: sections(items.slice(0, ATTENTION_VISIBLE_ROWS)),
        after: expanded ? sections(items.slice(ATTENTION_VISIBLE_ROWS)) : [],
        hiddenCount,
    };
}

const note = (kind, title, { text = '', action = null, recoveryUrl = '' } = {}) => ({ kind, title, text, action, recoveryUrl });
const CONFIGURATION_CODES = new Set(['story_readiness_configuration_invalid', 'configuration_incomplete']);

// The Epics Required category line when it has no rows to show: unavailable for this Sprint (the catalog state disagrees; from
// the gate), still checking (loading, or `idle` before the hook's first request: never counted as checked), access denied (403,
// with its recovery link) or failed. Every failure names its next action (`action`): `retry` when the hook allows one,
// `settings` for a Department or work-configuration gap, `refresh` for any other refused scope (the Department or Sprint
// changed; the manual Refresh re-reads the catalog and the scope). A held copy keeps its rows (the toolbar says "Last
// updated"); `off` shows nothing.
export function epicsRequiredNote({ gate, held, names = { childPlural: 'Epics' } } = {}) {
    const title = `${names.childPlural} required unavailable`;
    if (!gate?.epicsRequiredAvailable) return note('sprint', 'Unavailable for this Sprint');
    if (held?.state === 'loading' || held?.state === 'idle') return note('loading', `Checking ${names.childPlural} required…`);
    if (held?.state === 'access_denied') {
        return note('access', title, { text: 'Jira project access could not be confirmed.', action: 'access', recoveryUrl: String(held.error?.recoveryUrl || '') });
    }
    if (held?.state === 'unavailable') {
        if (held.canRetry) return note('failed', title, { action: 'retry' });
        if (CONFIGURATION_CODES.has(String(held.error?.code || ''))) return note('failed', title, { text: 'The Department or work configuration needs attention.', action: 'settings' });
        return note('failed', title, { text: 'The Department or Sprint changed.', action: 'refresh' });
    }
    return null;
}

// The cohort categories (Blocked, Missing Story Points, Set team capacity) when their read failed or is incomplete: no claim
// that nothing is left, and the next action where one can help.
export function cohortNote(cohort) {
    if (cohort?.status === 'error' && !cohort.payload) {
        return { title: 'Blocked and Missing Story Points unavailable', text: 'The Team’s work could not be read.', retry: true };
    }
    const meta = cohort?.payload?.meta;
    if (!cohort?.payload || !meta) return null;
    if (meta.capped === true) return { title: 'Showing the first 250 items', text: 'More of the Team’s work may need attention.', retry: false };
    if (meta.complete !== true) return { title: 'Some items could not be loaded', text: '', retry: true };
    return null;
}

const cohortChecked = cohort => cohort?.status !== 'error' && cohort?.payload?.meta?.complete === true && cohort.payload.meta.capped !== true;
const epicsChecked = (gate, held) => Boolean(gate?.epicsRequiredAvailable) && ['ready', 'held'].includes(held?.state) && !held?.failed;

// 'hidden' (previous Sprint, or the Sprint state is unavailable: an unresolved active Sprint or no admitted id, spec section 12
// "no attention block"), 'not_available' (Legacy structure), 'loading' (the cohort has not answered and nothing is held),
// 'empty' (every source read completely, Epics Required included, and nothing qualifies) or 'list'.
export function attentionBlockState({ gate, cohort, held, items = [] } = {}) {
    if (gate?.block === 'hidden' || gate?.block === 'unavailable') return 'hidden';
    if (gate?.block === 'not_available') return 'not_available';
    if (!items.length && cohort?.status !== 'error' && !cohort?.payload) return 'loading';
    if (!items.length && cohortChecked(cohort) && epicsChecked(gate, held)) return 'empty';
    return 'list';
}

// "items need your attention" for the Team's lead or delivery owner, "items need attention" for a member or anyone else; the
// scope label names the rendered Sprint.
export function attentionTitle({ roster, sprintValue } = {}) {
    const viewer = roster?.viewerAccountId;
    const leads = viewer && [roster?.lead?.accountId, roster?.deliveryOwner?.accountId].includes(viewer);
    return `items need ${leads ? 'your ' : ''}attention in ${sprintValue}`;
}

export function attentionCheckedAt({ cohort, held } = {}) {
    return Math.max(Number(cohort?.updatedAt) || 0, Number(held?.lastUpdated) || 0) || null;
}

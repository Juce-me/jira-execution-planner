import { effectivePlanned, plannedNumber } from '../eng/planningAssigneeCapacityModel.js';
import { formatPoints } from './capacityBars.js';

// My Team's effective Team capacity (#311 Task 4, the table of spec section 8). Its own predicate, independent of Planning's
// `resolvePlannedCapacity`: keyed by Team id, sharing only the pure `effectivePlanned`. `candidates` are the Team's capacity
// tickets for the rendered Sprint (`[{ticketKey, capacity}]`, the roster's pick when there are several), `rolesState` the
// Team's `teams` row state and roster status, `stored` the stored-number read (`{status, canRead, document}`), and
// `capacityConfigured` the `teams` capacity state.

const UNAVAILABLE_CAPACITY = new Set(['capacity_unavailable', 'failed']);
const UNAVAILABLE_ROW = new Set(['incomplete', 'unresolved_name', 'duplicate']);
// `candidates_unavailable`: the roster could not check the capacity tickets, so an empty list proves nothing (never guessed).
const UNAVAILABLE_ROSTER = new Set(['duplicate', 'ticket_unreadable', 'candidates_unavailable']);

export const FIRST_SAVE_NOTE = 'The first save for this Sprint copies the earlier Sprint’s people and their capacity into it; from then on this Sprint keeps its own numbers.';

function storedNumber(stored, sprints) {
    const document = stored?.document;
    const planned = document ? effectivePlanned(document) : null;
    const value = plannedNumber(planned);
    if (value === null) return { value: null, source: null, label: null };
    if (document.revision > 0) return { value, source: 'stored', label: null };
    const fromId = String(document.inherited?.fromSprintId ?? '');
    const sprint = (sprints || []).find((entry) => String(entry?.id) === fromId);
    return { value, source: 'inherited', label: sprint?.name ? `Inherited from ${sprint.name}` : 'Inherited from an earlier Sprint' };
}

export function myTeamCapacity({ candidates = [], rolesState = {}, stored = null, capacityConfigured = 'ok', sprints = [] } = {}) {
    const number = storedNumber(stored, sprints);
    const separate = number.value === null ? null : `Stored number ${formatPoints(number.value)}`;
    const rowState = rolesState?.rowState || null;
    const rosterStatus = rolesState?.rosterStatus || null;
    const reason = UNAVAILABLE_CAPACITY.has(capacityConfigured) ? capacityConfigured
        : UNAVAILABLE_ROSTER.has(rosterStatus) ? rosterStatus
            : UNAVAILABLE_ROW.has(rowState) ? rowState
                : (candidates || []).length > 1 ? 'duplicate' : null;
    if (reason) return { value: null, source: null, storedLabel: separate, unavailableReason: reason };
    const ticket = capacityConfigured === 'ok' && (candidates || []).length === 1 ? candidates[0]?.capacity : null;
    if (typeof ticket === 'number' && Number.isFinite(ticket)) {
        return { value: ticket, source: 'ticket', storedLabel: number.value !== null && number.value !== ticket ? separate : null, unavailableReason: null };
    }
    if (number.value !== null) return { value: number.value, source: number.source, storedLabel: number.label, unavailableReason: null };
    if (stored?.status === 'ready' && stored.canRead === false) return { value: null, source: null, storedLabel: null, unavailableReason: 'stored_unreadable' };
    if (!stored || stored.status === 'loading' || stored.status === 'idle') return { value: null, source: null, storedLabel: null, unavailableReason: 'loading' };
    if (stored.status === 'error') return { value: null, source: null, storedLabel: null, unavailableReason: 'stored_failed' };
    return { value: null, source: null, storedLabel: null, unavailableReason: null };
}

// The pencil: shown only with an admitted Sprint id and known capabilities; disabled with the server's reason when
// `canSave !== true`; unknown capabilities are "unavailable", never "cannot save".
export function pencilState({ sprintId, capabilities }) {
    if (!sprintId || !capabilities) return { visible: false, disabled: true, reason: null };
    if (capabilities.canSave === true) return { visible: true, disabled: false, reason: null };
    return { visible: true, disabled: true, reason: capabilities.reason || null };
}

// Where a capacity edit goes for the selected Team (#311 edit actions, the Jira mechanics of Planning's pencil). `jira` only when
// the settled Team row and the readable roster prove exactly one capacity ticket for this Sprint whose WHOLE summary suffix is
// this Team (a combined "Alpha, Beta" ticket is refused by the server for Alpha, so it is blocked here) and whose Sprint token
// is the selected Sprint's; `expectedCapacity` is the raw ticket value (a blank ticket is `null`, a zero ticket `0`). `stored`
// only for a confirmed missing ticket on a complete read, or the deliberately unconfigured capacity project; a failed or
// unresolved read, duplicates, unreadable or combined tickets and unsettled state are `blocked` with the reason the pencil shows.
// The server's `normalize_capacity_team_name` (backend/services/capacity.py), so the selected Team compares with a ticket's
// `wholeMatchKey` the way the capacity route does.
export const normalizeCapacityTeamName = (name) => String(name ?? '').replace(/\u00a0/g, ' ').trim()
    .replace(/^\[archived\]\s*/i, '').replace(/^r&d\s+/i, '').replace(/^(product|tech)\s*-\s*/i, '').replace(/\s+/g, ' ').trim();

export function jiraCapacityTarget({ teamRow = null, roster = null, selectedTeamKey = '', teamName = '', sprintValue = '', mutationEnabled = false, capacityConfigured = 'ok', ticketsComplete = false } = {}) {
    const blocked = (reason) => ({ kind: 'blocked', reason });
    if (capacityConfigured === 'not_configured') return { kind: 'stored', reason: 'unconfigured' };
    if (capacityConfigured !== 'ok') return blocked(capacityConfigured || 'loading');
    if (!teamRow || !roster) return blocked('loading');
    if (UNAVAILABLE_ROW.has(teamRow.state)) return blocked(teamRow.state);
    if (UNAVAILABLE_ROSTER.has(roster.rosterStatus)) return blocked(roster.rosterStatus);
    const tickets = Array.isArray(roster.candidates) ? roster.candidates : [];
    if (tickets.length === 0) return teamRow.state === 'missing_ticket' && roster.rosterStatus === 'missing_ticket' && ticketsComplete === true ? { kind: 'stored', reason: 'confirmed_missing' } : blocked('no_ticket');
    if (tickets.length > 1) return blocked('duplicate');
    const [ticket] = tickets;
    if (mutationEnabled !== true) return blocked('mutation_disabled');
    const folded = (value) => String(value ?? '').trim().toLowerCase();
    if (!ticket?.ticketKey || !selectedTeamKey || folded(ticket.wholeMatchKey) !== folded(normalizeCapacityTeamName(selectedTeamKey))) return blocked('combined_ticket');
    if (!ticket.sprintToken || !sprintValue || folded(ticket.sprintToken) !== folded(sprintValue)) return blocked('sprint_mismatch');
    const raw = ticket.capacity;
    if (raw !== null && !(typeof raw === 'number' && Number.isFinite(raw))) return blocked('capacity_unreadable');
    return { kind: 'jira', issueKey: ticket.ticketKey, expectedCapacity: raw, sprintName: ticket.sprintToken, teamName: String(teamName || '') };
}

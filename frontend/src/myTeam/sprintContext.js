// The My Team Sprint context (#311 Task 4, spec sections 7, 8 and 10): one immutable record admitted per rendered scope. The
// cohort and the stored number are read and settled under it, so a reply for another Team, Sprint or work configuration is
// recognised as late and discarded. `sprintId` is the admitted numeric Jira id or null (a value-only Sprint has no cohort).
const SPRINT_VALUE = /^([0-9]{4})Q([1-4])$/;

const admittedId = (value) => {
    const text = String(value ?? '').trim();
    return /^[0-9]+$/.test(text) ? text : null;
};

export function admitSprintContext({ sprintValue = null, sprintId = null, workConfiguration = null, teamId = null, generation = 0 } = {}) {
    return Object.freeze({
        sprintValue: sprintValue ? String(sprintValue) : null,
        sprintId: admittedId(sprintId),
        workConfiguration: workConfiguration || null,
        teamId: teamId ? String(teamId) : null,
        generation,
    });
}

export function sprintContextKey(context) {
    if (!context) return '';
    const configuration = context.workConfiguration;
    return JSON.stringify([context.sprintValue, context.sprintId, configuration ? [configuration.id, configuration.revision] : null, context.teamId, context.generation]);
}

export const isCurrentContext = (context, latest) => Boolean(context && latest) && sprintContextKey(context) === sprintContextKey(latest);

// Whether the id-bound blocks (cohort, bars, People, stored number) can read for this context.
export function idBoundState(context) {
    if (!context?.teamId) return 'no_team';
    return context.sprintId ? 'admitted' : 'unavailable_for_sprint';
}

// Previous, current or future by the `YYYYQn` value order against the server's active Sprint value; never the Jira `state`.
export function sprintPhase(sprintValue, activeSprintValue) {
    const value = SPRINT_VALUE.exec(String(sprintValue ?? ''));
    const active = SPRINT_VALUE.exec(String(activeSprintValue ?? ''));
    if (!value || !active) return null;
    const order = (match) => Number(match[1]) * 4 + Number(match[2]);
    const diff = order(value) - order(active);
    return diff === 0 ? 'current' : diff < 0 ? 'previous' : 'future';
}

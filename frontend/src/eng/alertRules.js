// Pure Catch Up alert rules shared with other surfaces (My Team, #311). No React, no scope, no requests: every rule takes plain values.
export const normalizeStatus = (status) => {
    return (status || '').toLowerCase().replace(/\s+/g, ' ').trim();
};

// Zero, negative, non-numeric and blank Story Points all read as missing.
export const hasStoryPoints = (task) => {
    const sp = task.fields.customfield_10004;
    if (sp === null || sp === undefined || sp === '') {
        return false;
    }
    const numeric = parseFloat(sp);
    return !Number.isNaN(numeric) && numeric > 0;
};

export const isExcludedStatus = (status) => status === 'killed' || status === 'postponed' || status === 'done';

// Substring rule on a normalized status ("unblocked" qualifies today).
export const isBlockedStatus = (status) => status.includes('blocked');

// Blocked alert qualification for a normalized status (dismissal is the caller's).
export const isBlockedAlertStatus = (status) => {
    if (!status) return false;
    if (isExcludedStatus(status)) return false;
    return isBlockedStatus(status);
};

// DELIVERY Missing Labels: fine with a Component in the Department list OR an Allocation Category in its Allocation values;
// flagged only with neither. A Department with no configured tags cannot be validated, so it is silent.
export const isMissingLabelsInitiative = (epic, { departmentComponentSet, departmentAllocationSet }) => {
    if (!departmentComponentSet.size && !departmentAllocationSet.size) return false;
    const hasComponent = (epic.components || []).some(name => departmentComponentSet.has(String(name || '').trim().toLowerCase()));
    const hasAllocation = departmentAllocationSet.has(String(epic.allocation ?? '').trim());
    return !hasComponent && !hasAllocation;
};

// Legacy Missing Labels: the Sprint label or the Team label is absent.
export const isMissingLabelsLegacyEpic = ({ hasSprintLabel, hasTeamLabel }) => !hasSprintLabel || !hasTeamLabel;

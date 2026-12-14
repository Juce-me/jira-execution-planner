// Capacity-save rules shared by Planning's Team capacity cards and My Team's Team capacity editor: the draft parser, the
// failure-code vocabulary, the fixed messages and the PATCH body. Moved out of Planning with its text unchanged; each caller
// keeps its own state machine.
export const CAPACITY_ERROR_MESSAGES = {
    invalid_capacity: 'Enter a valid capacity of 0 or more.',
    capacity_target_changed: 'This card now maps to a different Jira capacity ticket. Cancel and reopen the editor.',
    capacity_read_failed: 'Capacity could not be refreshed. Retry before editing.',
    capacity_forbidden: 'Jira did not allow this capacity change.',
    capacity_issue_not_found: 'This capacity ticket is no longer available. Refresh Planning.',
    capacity_config_missing: 'Capacity editing is no longer configured. Refresh Planning.',
    capacity_config_unverified: 'Capacity editing needs an Admin to verify the Jira Capacity field. Refresh after it is saved.',
    capacity_config_conflict: 'Capacity configuration needs Admin resolution. Refresh after it is resolved.',
    capacity_issue_mismatch: 'This card no longer matches its Jira capacity ticket. Refresh Planning.',
    capacity_field_not_editable: 'The configured Capacity field cannot be edited on this Jira issue.',
    config_storage_unavailable: 'Capacity configuration is temporarily unavailable. Try again.',
    jira_oauth_required: 'Sign in with Atlassian to edit capacity.',
    jira_capacity_update_conflict: 'Jira could not apply the capacity change yet. Review and try again.',
    jira_capacity_update_failed: 'Capacity could not be updated in Jira. Try again.',
    auth_required: 'Your Jira sign-in expired. Sign in again to edit capacity.',
    missing_oauth_scope: 'Your Jira sign-in needs updated permissions.',
};

export const TARGET_FAILURE_CODES = new Set([
    'invalid_issue_key',
    'capacity_issue_not_found',
    'capacity_issue_mismatch',
    'capacity_field_not_editable',
]);

export const CONFIG_FAILURE_CODES = new Set([
    'capacity_config_missing',
    'capacity_config_unverified',
    'capacity_config_conflict',
]);

export function displayCapacity(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) : '';
}

export function fixedErrorMessage(error) {
    const code = typeof error?.code === 'string' && error.code ? error.code : 'jira_capacity_update_failed';
    return CAPACITY_ERROR_MESSAGES[code] || CAPACITY_ERROR_MESSAGES.jira_capacity_update_failed;
}

export function conflictMessage(currentCapacity) {
    if (currentCapacity === null) {
        return 'Capacity is now blank in Jira. Review and save again, or cancel.';
    }
    return `Capacity changed in Jira to ${displayCapacity(currentCapacity)}. Review and save again, or cancel.`;
}

export function parseCapacityDraft(text) {
    if (typeof text !== 'string' || text.trim() === '') {
        return { valid: false, value: null };
    }
    const parsedValue = Number(text);
    const value = parsedValue === 0 ? 0 : parsedValue;
    return Number.isFinite(value) && value >= 0
        ? { valid: true, value }
        : { valid: false, value: null };
}


// The one PATCH body (`updateCapacity` forwards exactly these four keys).
export function buildCapacityPatch({ sprintName, teamName, expectedCapacity, capacity }) {
    return { sprintName, teamName, expectedCapacity, capacity };
}

// What a failed save means, without any UI: `currentCapacity` is a number, `null` (Jira's value is now blank, kept as
// an explicit null) or `undefined` (not a conflict, or Jira sent none).
export function classifyCapacityFailure(error) {
    const code = typeof error?.code === 'string' && error.code ? error.code : 'jira_capacity_update_failed';
    const isConflict = code === 'capacity_conflict';
    const isAuth = error?.name === 'AuthenticationRequiredError' || code === 'auth_required';
    const hasCurrent = isConflict && error && Object.prototype.hasOwnProperty.call(error, 'currentCapacity');
    return {
        code, isConflict, isAuth,
        // No code at all is a lost response (network, abort after dispatch): Jira may or may not have applied it.
        isUnconfirmed: !(typeof error?.code === 'string' && error.code) && !isAuth,
        currentCapacity: hasCurrent ? (error.currentCapacity === null ? null : (Number.isFinite(error.currentCapacity) ? error.currentCapacity : undefined)) : undefined,
        configSuppress: CONFIG_FAILURE_CODES.has(code),
        invalidTarget: TARGET_FAILURE_CODES.has(code),
    };
}

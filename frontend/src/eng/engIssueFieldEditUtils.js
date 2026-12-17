import { AVATAR_HOSTS } from '../ui/avatarHosts.js';

const STORY_POINTS_LEXEME = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;

// Rounds decimal text half-up to hundredths on its digits, so 1.005 -> 1.01 where binary floats give 1.
function roundStoryPointsText(text) {
    const [whole, fraction = ''] = text.split('.');
    let hundredths = BigInt(whole) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, '0'));
    if (fraction.length > 2 && fraction[2] >= '5') hundredths += 1n;
    const cents = String(hundredths % 100n).padStart(2, '0').replace(/0+$/, '');
    return `${hundredths / 100n}${cents ? `.${cents}` : ''}`;
}

export function parseStoryPointsDraft(draft) {
    const text = typeof draft === 'string' ? draft.trim() : '';
    if (!STORY_POINTS_LEXEME.test(text)) return { valid: false, value: null };
    const value = Number(roundStoryPointsText(text));
    return Number.isFinite(value) && value >= 0
        ? { valid: true, value }
        : { valid: false, value: null };
}

// A Story's own points: up to two decimals, trailing zeros trimmed (0.75, 1, 0.5).
export function formatStoryPointsValue(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '';
    const text = String(value);
    return STORY_POINTS_LEXEME.test(text) ? roundStoryPointsText(text) : text;
}

export function unicodeLength(value) {
    return Array.from(String(value || '').trim()).length;
}

export function hasIssueUserSearchThreshold(query) {
    return unicodeLength(query) >= 3;
}

function normalizedPerson(person) {
    const accountId = typeof person?.accountId === 'string' ? person.accountId.trim() : '';
    const displayName = typeof person?.displayName === 'string' ? person.displayName.trim() : '';
    if (!accountId || !displayName) return null;
    return {
        accountId,
        displayName,
        ...(typeof person.emailAddress === 'string' && person.emailAddress ? { emailAddress: person.emailAddress } : {}),
        ...(typeof person.eligibility === 'string' ? { eligibility: person.eligibility } : {}),
    };
}

export function matchesIssueUserQuery(person, query) {
    const text = String(query || '').trim().toLocaleLowerCase();
    return [person?.displayName, person?.emailAddress].some(value => String(value || '').toLocaleLowerCase().includes(text));
}

export function normalizeIssueUserSuggestions(me, options, maximum = 5, query = '') {
    const result = [];
    const seen = new Set();
    const append = person => {
        const normalized = normalizedPerson(person);
        if (!normalized || !matchesIssueUserQuery(normalized, query) || seen.has(normalized.accountId) || result.length >= maximum) return;
        seen.add(normalized.accountId);
        result.push(normalized);
    };
    append(me);
    (Array.isArray(options) ? options : []).forEach(append);
    return result;
}

// A late acknowledgement for a write dispatched under another scope: only Story Points have a local value to patch (by issue key,
// never into the current My Team cohort); every other field is left to the stale mark's re-read.
export function staleAckAction(ack) {
    if (!ack || ack.field !== 'storyPoints' || !ack.issueKey) return { kind: 'none' };
    return { kind: 'patch', issueKey: ack.issueKey, jiraField: 'customfield_10004', value: ack.value, cohort: false };
}

export function assigneeIdentity(person) {
    if (person === null) return null;
    return typeof person?.accountId === 'string' ? person.accountId.trim() || undefined : undefined;
}

export function assigneePerson(person) {
    const accountId = assigneeIdentity(person);
    const displayName = typeof person?.displayName === 'string' ? person.displayName.trim() : '';
    if (!accountId || !displayName || person.active === false || person.synthetic) return null;
    const avatarUrl = person.avatarUrl;
    const safe = typeof avatarUrl === 'string' && AVATAR_HOSTS.some(host => avatarUrl.startsWith(`https://${host}/`));
    return Object.freeze({ accountId, displayName, ...(safe ? { avatarUrl } : {}) });
}

export function assigneeSuggestions(me, candidates, query) {
    const seen = new Set();
    const matches = [];
    for (const candidate of [me, ...candidates]) {
        if (!matchesIssueUserQuery(candidate, query)) continue;
        const person = assigneePerson(candidate);
        if (!person || seen.has(person.accountId)) continue;
        seen.add(person.accountId);
        const eligibility = person.accountId === me?.accountId ? me.eligibility : candidate.eligibility;
        matches.push({ ...person, eligibility: eligibility || 'unverified' });
        if (matches.length === 5) break;
    }
    return matches;
}

export function validAssigneeMetadata(editor, result) {
    return result?.issueKey === editor.issueKey && result.field === 'assignee'
        && typeof result.mappingRevision === 'string' && Boolean(result.mappingRevision.trim())
        && typeof result.baseUpdated === 'string' && Boolean(result.baseUpdated.trim())
        && assigneeIdentity(result.currentValue) !== undefined;
}

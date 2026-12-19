export const SECONDS_PER_SP = 288000;
const minutesPerPoint = SECONDS_PER_SP / 60;
const formatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: false });

export function formatLoggedPoints(sp) {
    if (!Number.isFinite(sp)) return '—';
    return sp > 0 && sp < 0.01 ? String(Number(sp.toPrecision(1))) : formatter.format(sp);
}

// Parse decimal SP as a fraction so floating point rounding cannot accept a fractional minute.
export function workSeconds(input) {
    const text = input.trim().toLowerCase();
    if (!text || text.length > 40) return null;
    const points = text.match(/^(\d+)(?:\.(\d+))?\s*sp$/);
    let minutes;
    if (points) {
        const digits = points[2] || '';
        const numerator = BigInt(points[1] + digits) * BigInt(minutesPerPoint);
        const denominator = 10n ** BigInt(digits.length);
        if (numerator % denominator) return null;
        minutes = Number(numerator / denominator);
    } else if (/^\d+$/.test(text)) {
        minutes = Number(text);
    } else {
        const parts = text.match(/^(?:(\d+)\s*w\s*)?(?:(\d+)\s*d\s*)?(?:(\d+)\s*h\s*)?(?:(\d+)\s*m)?$/);
        if (!parts) return null;
        const [, weeks = 0, days = 0, hours = 0, mins = 0] = parts;
        minutes = ((weeks * 5 + Number(days)) * 8 + Number(hours)) * 60 + Number(mins);
    }
    return minutes > 0 && Number.isSafeInteger(minutes * 60) ? minutes * 60 : null;
}

export function localDate(date = new Date()) {
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(value => String(value).padStart(2, '0')).join('-');
}

export function workStarted(value, { startDate, endDate }) {
    const noon = new Date(value + 'T12:00:00');
    if (!value || localDate(noon) !== value) return null;
    if (!(startDate?.slice(0, 10) <= value && value < endDate?.slice(0, 10))) return null;
    const offset = -noon.getTimezoneOffset();
    const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
    const minutes = String(Math.abs(offset) % 60).padStart(2, '0');
    return `${value}T12:00:00.000${offset < 0 ? '-' : '+'}${hours}:${minutes}`;
}

// Validate the independent issue and author ledgers before admitting any display value.
export function validWorklogSnapshot(snapshot, eligible) {
    if (snapshot?.complete !== true || !Array.isArray(snapshot.issues) || !Array.isArray(snapshot.verifiedIssues)
        || !snapshot.memberSeconds || typeof snapshot.memberSeconds !== 'object' || Array.isArray(snapshot.memberSeconds)
        || Object.keys(snapshot.memberSeconds).length !== eligible.length) return false;
    const verified = new Map();
    const ids = new Set();
    for (const ticket of snapshot.verifiedIssues) {
        if (typeof ticket?.issueId !== 'string' || !/^[1-9]\d*$/.test(ticket.issueId) || typeof ticket.key !== 'string'
            || !ticket.key.trim() || verified.has(ticket.key) || ids.has(ticket.issueId)) return false;
        verified.set(ticket.key, ticket.issueId);
        ids.add(ticket.issueId);
    }
    const sums = new Map(eligible.map(id => [id, 0]));
    if (sums.size !== eligible.length) return false;
    let total = 0;
    for (const issue of snapshot.issues) {
        if (!issue?.issueId || verified.get(issue.key) !== issue.issueId || !verified.delete(issue.key)
            || typeof issue.inSelectedTeam !== 'boolean' || !Array.isArray(issue.authors)) return false;
        const seen = new Set();
        for (const author of issue.authors) {
            if (!sums.has(author?.accountId) || seen.has(author.accountId)
                || !Number.isSafeInteger(author.seconds) || author.seconds <= 0) return false;
            seen.add(author.accountId);
            total += author.seconds;
            sums.set(author.accountId, sums.get(author.accountId) + author.seconds);
        }
    }
    return Number.isSafeInteger(total) && total === snapshot.teamSeconds
        && eligible.every(id => Object.hasOwn(snapshot.memberSeconds, id) && snapshot.memberSeconds[id] === sums.get(id));
}

export function validWorklogResponse(body, scope, eligible, now = Date.now()) {
    if (body?.version !== 2 || body.viewerAccountId !== scope.viewerAccountId || body.rosterTicket !== scope.ticket
        || String(body.sprintId) !== scope.sprintId || body.teamId !== scope.teamId
        || typeof body.scopeDigest !== 'string' || !body.scopeDigest
        || !Number.isSafeInteger(body.scanGeneration) || body.scanGeneration < 0
        || !Number.isSafeInteger(body.step) || body.step < 0
        || !['running', 'waiting', 'paused', 'complete'].includes(body.scanState)
        || !Array.isArray(body.eligibleAccountIds) || body.eligibleAccountIds.length !== eligible.length
        || body.eligibleAccountIds.slice().sort().some((id, i) => id !== eligible[i])) return false;
    const snapshot = body.snapshot;
    if (snapshot === null) return body.scanState !== 'complete';
    const checkedAt = Date.parse(snapshot?.checkedAt);
    const expiresAt = Date.parse(snapshot?.expiresAt);
    return validWorklogSnapshot(snapshot, eligible)
        && Number.isSafeInteger(snapshot.generation) && snapshot.generation >= 0 && snapshot.generation <= body.scanGeneration
        && Date.parse(snapshot.startedAt) <= checkedAt && checkedAt < expiresAt
        && expiresAt - checkedAt <= 300000 && expiresAt > now;
}

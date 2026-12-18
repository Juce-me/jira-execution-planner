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

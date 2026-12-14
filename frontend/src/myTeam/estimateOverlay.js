// The My Team cohort's Story Points overlay (#311 edit actions, Task 3). A confirmed or optimistic estimate is held by
// issue key until a read that started after it arrives, so a slower read that started earlier never shows the old number
// again. The overlay belongs to one scope (group, Sprint, Team); `useMyTeamTasks` makes a new one per scope, so
// Team A -> B -> A starts clean and Catch Up reads never see it. Sequence numbers, never number comparison, decide
// when an entry is spent: an equal number from a newer read still clears it.
export function createEstimateOverlay() {
    let seq = 0;
    const entries = new Map();
    const keyOf = (issueKey) => String(issueKey || '').trim().toUpperCase();
    return {
        // A read stamps itself with this when it is dispatched.
        nextSeq: () => ++seq,
        // An optimistic or confirmed value; it applies to every read dispatched before this call.
        // A `pending` value (optimistic, Jira not yet answered) outlives every read until it is confirmed or reverted: a read
        // dispatched after the edit may still have raced it, so it proves nothing about Jira's answer.
        record(issueKey, value, { pending = false } = {}) {
            entries.set(keyOf(issueKey), { value, seq: ++seq, pending });
        },
        // A rollback drops the entry only where it still holds the value being rolled back.
        revert(issueKey, expected) {
            const key = keyOf(issueKey);
            if (entries.get(key)?.value === expected) entries.delete(key);
        },
        // A read dispatched at `readSeq` shows the held value for every entry recorded after it was dispatched; entries
        // recorded before it are spent (the read already saw them).
        apply(payload, readSeq) {
            if (!payload || !Array.isArray(payload.issues) || !entries.size) return payload;
            let changed = false;
            const issues = payload.issues.map((issue) => {
                const entry = entries.get(keyOf(issue?.key));
                if (!entry) return issue;
                if (!entry.pending && entry.seq <= readSeq) { entries.delete(keyOf(issue.key)); return issue; }
                if (issue.fields?.customfield_10004 === entry.value) return issue;
                changed = true;
                return { ...issue, fields: { ...issue.fields, customfield_10004: entry.value } };
            });
            return changed ? { ...payload, issues } : payload;
        },
    };
}

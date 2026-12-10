// The My Team entry stays closed until Task 2b of #311 ships the visible shell (the G2 mock gate). While it is closed, the only
// places that could set `showMyTeam` from outside the mode segment treat `my-team` as an unknown mode: shareView/viewDefaults.js
// (a `mode=my-team` link), api/authResumeState.js (a capsule) and the restore and resume mapping in dashboard.jsx. Task 2b
// deletes this module and those three checks.
let openForTests = false;

export function isMyTeamEntryOpen() {
    return openForTests;
}

// Node tests open the entry to exercise the mechanics; a source guard confines every caller to tests/. Returns the closer.
export function openMyTeamEntryForTests() {
    openForTests = true;
    return () => { openForTests = false; };
}

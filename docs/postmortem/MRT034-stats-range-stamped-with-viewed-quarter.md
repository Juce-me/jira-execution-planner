# Postmortem MRT034: Statistics Range Requests Stamped With the Viewed Quarter

**Date**: 2026-12-16
**Severity**: High
**Status**: Resolved (2026-12-16); fix implemented on `feature/statistics-fixes-and-delivery-compat` (`a7becc7c`, `11407ded`, `fd1172f7`, `f7dc4104`, `349a8633`), merged in [#386](https://github.com/Juce-me/jira-execution-planner/pull/386), verified by client, backend and Chromium tests and by the operator's read-only replay of the reported range (3 of 3 Sprints loaded per view) (design: [`SUPPORT-statistics-source-fixes-and-era-compatibility-design.md`](../plans/SUPPORT-statistics-source-fixes-and-era-compatibility-design.md))
**Author**: Team

## Impact

In a promoted workspace (two work configurations, Legacy and DELIVERY), every Sprint-range Statistics view loaded only the Sprint of the quarter being viewed. With 2026Q4 (Legacy) viewed and the range 2026Q2–2026Q4:

- Excluded Capacity listed 2026Q2 and 2026Q3 as "Unavailable periods (not zero)" with a raw `sprint_catalog_mismatch` warning per Sprint.
- Mono vs Cross showed those quarters as `0.0 cross / 0.0 total / 0.00%` and drew the Team Cross Share line at 0, which reads as "no work" rather than "not loaded" (see the second issue below).
- Project Track uses the same source and is affected the same way.

The DELIVERY era has the same defect for any range of more than one DELIVERY quarter (viewing 2027Q2, the 2027Q1 Sprint is rejected). Unpromoted workspaces send no configuration stamp and are not affected. No data was changed or lost; the views were wrong.

## Root cause

- `sprintScoped` in `frontend/src/stats/useStatsData.js` stamps a request when `sprintInContext(sprint, workContext)` is true, which holds for every Sprint inside the viewed configuration's quarter range, not only the viewed quarter.
- `fetchExcludedCapacityStatsSource` (`frontend/src/api/engApi.js`) then applies `stampBody`, whose `contextSelector` adds `quarter` = **the viewed quarter** to every Sprint's body.
- The server (`admit_sprint_source`, `backend/routes/work_structure_routes.py`) treats `quarter` as a narrowing selector by documented contract and rejects a Sprint whose name differs from it with `sprint_catalog_mismatch`. That contract is right; the client stated the wrong quarter.
- Introduced by `ea574ed7` ("Resolve project configuration from the viewed quarter", 2026-10-31), behind the work-configuration feature flag; it surfaces once a workspace is promoted.

A second, independent issue made the failure look like data: Mono vs Cross renders neither the unavailable-periods note nor the warnings, and counts failed Sprints as zero, breaking the "unavailable, not zero" rule the other range views follow.

## Why tests missed it

- The only client builder test sends one same-era Sprint ("same-era requests are stamped, a mixed-era range is not" in `tests/test_work_structure_write_builders.js`), so the stamped quarter always equalled the Sprint's quarter.
- Server tests pin the strict mismatch (`tests/test_work_structure_catalogs.py`) but never combine it with the body the client actually sends.
- No browser spec loads a multi-quarter range in a promoted workspace.

## Timeline

- 2026-10-31: `ea574ed7` adds per-request configuration stamping with the viewed quarter.
- 2026-12-16: the operator reports Excluded Capacity and Mono vs Cross broken for 2026Q2–2026Q4. A node reproduction of the stamping shows a 2026Q2 Sprint sent with `quarter: "2026Q4"`; a read-only count probe of the local app database shows the failing Sprints are present in the Legacy catalog and inside its range, ruling out catalog and range causes.

## Resolution

Implemented (design sections 1 and 2; plan Tasks 1–4): `sprintRequestContext` in `frontend/src/stats/statsScope.js` stamps each Sprint read with its own quarter while keeping the configuration id, revision and digest; the server contract is unchanged and still strict. A failed Sprint keeps its reason (`meta.unavailableReasons`), a partial range is never cached, unloaded Sprints draw as gaps in every range view, and `StatsUnavailableNote.jsx` gives one sentence per failed Sprint with the next action for the viewer's role. Originally planned: each Sprint request keeps the configuration id, revision and digest but carries the Sprint's own quarter; the server contract stays strict. Mono vs Cross gains the shared unavailable-periods note and warnings and omits failed Sprints instead of drawing zeros; raw codes become sentences with a next action.

## Verification

Done: the reproduction and the read-only probe above; with the fix, `tests/test_use_stats_data.js` (each Sprint of a Legacy and of a DELIVERY multi-quarter range sends its own quarter), `tests/test_work_structure_catalogs.py` (an own-quarter body is admitted per Sprint, a mismatched quarter still fails), and `tests/ui/work_structure_stats_epm.spec.js` (a three-quarter range loads in all three views; a forced failure shows a labelled gap; 10 of its 11 new cases fail on the pre-fix source). Pending: the operator replay below. Originally planned: a client test that every Sprint of a same-era multi-quarter range sends its own quarter (both eras), a backend test that an own-quarter stamped body is admitted per Sprint while a mismatched quarter still fails, and a Chromium spec for a three-quarter range in Excluded Capacity, Mono vs Cross and Project Track, plus a forced single-Sprint failure that shows a gap, never a zero.

## Lessons learned

- A request stamp must describe the item requested, not the view the user is looking at. "Viewed quarter" and "the Sprint's quarter" are equal only in the one-Sprint case every test used.
- A strict server contract only protects when a test feeds it the client's real body.
- A view that cannot load a period must say so; a zero is a claim about the data.

## Prevention

- The regression tests listed under Verification, one per era.
- One shared unavailable-periods component for every range view, so a new range view cannot skip it.

## Action items

- [x] Send each Sprint's own quarter in range requests (design section 1; `a7becc7c`).
- [x] Shared unavailable-periods note and gaps in Mono vs Cross (design section 2; `fd1172f7`, `f7dc4104`).
- [x] Add the client, backend and Chromium regressions (`a7becc7c`, `349a8633`).
- [x] Replay the reported range in the local dashboard after the fix and update this postmortem's status.

## Related Issues

- [MRT030](./MRT030-sprint-catalog-page-limit.md): another strict Sprint-catalog check that rejected valid input because one side of the contract described something else.

## References

- Commit `ea574ed7`
- [`SUPPORT-statistics-source-fixes-and-era-compatibility-design.md`](../plans/SUPPORT-statistics-source-fixes-and-era-compatibility-design.md)
- `frontend/src/stats/useStatsData.js`, `frontend/src/api/engApi.js`, `frontend/src/workStructure/configurationContext.js`, `backend/routes/work_structure_routes.py`
- [`test_work_structure_write_builders.js`](../../tests/test_work_structure_write_builders.js), [`test_work_structure_catalogs.py`](../../tests/test_work_structure_catalogs.py)

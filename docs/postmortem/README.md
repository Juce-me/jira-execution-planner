# Postmortem Index

This directory contains postmortem analyses of significant issues discovered and resolved in the Jira Delivery Planner project.

## Purpose

Postmortems serve to:
- Document root causes and resolutions
- Share lessons learned across the team
- Prevent similar issues in the future
- Build institutional knowledge
- Improve development practices
- Capture misses and near-misses while they are fresh
- Guide agents to review relevant postmortems before touching related code

## Postmortem List

| ID | Title | Created | Severity | Status | Summary |
|---|-------|---------|----------|--------|---------|
| [MRT001](./MRT001-missing-teams-stats.md) | Missing Teams in Stats View | 2026-01-22 | Medium | Resolved | Teams with zero issues were omitted from selector and stats tables |
| [MRT002](./MRT002-perf-idle-cpu.md) | Scenario Planner Idle CPU Spike | 2026-01-22 | High | Resolved | Idle render loop pegged CPU due to unstable memo defaults |
| [MRT003](./MRT003-scenario-planner-regressions.md) | Scenario Planner Regressions | 2026-01-22 | High | Resolved | Scroll-linked updates and layout regressions caused timeouts and wrong deps |
| [MRT004](./MRT004-performance-degradation-page-load.md) | Performance Degradation on Page Load | 2026-01-27 | High | Resolved | Page load time increased due to missing guards and memo deps |
| [MRT005](./MRT005-false-conflict-detection.md) | False Conflict Detection | 2026-01-27 | Medium | Resolved | Conflicts flagged from excluded tasks and O(n²) comparisons |
| [MRT006](./MRT006-lane-stacking-assignee-interleaving.md) | Lane Stacking Assignee Interleaving | 2026-01-27 | High | Resolved | Tasks merged across assignees due to lane stacking bug |
| [MRT007](./MRT007-bundled-frontend-regression.md) | Bundled Frontend Regression | 2026-01-28 | High | In Progress | Bundled frontend failed to load due to static route gaps and runtime TDZ errors |
| [MRT008](./MRT008-scenario-task-set-mismatch.md) | Scenario Planner Missing Valid Stories | 2026-01-29 | High | Resolved | Scenario planner omitted valid stories due to sprint filter mismatch and pagination gaps |
| [MRT009](./MRT009-sticky-layering-regressions.md) | Sticky Layering Regressions | 2026-02-06 | High | Resolved | Sticky UI layers overlapped or stacked incorrectly after layout changes |
| [MRT010](./MRT010-startup-api-load-fanout-and-overscoped-payloads.md) | Startup API Load Fan-Out and Overscoped Payloads | 2026-02-23 | High | Resolved | Slow cold loads caused by heavy endpoint reuse, overscoped preload requests, and redundant backend query passes |
| [MRT011](./MRT011-epm-settings-overgeneralized-selection-ux.md) | EPM Settings Overgeneralized Selection UX | 2026-04-21 | High | In Progress | Persistent search controls and heavy live fetch reuse made EPM settings slow, unreadable, and misleading |
| [MRT012](./MRT012-epm-active-sprint-value-hidden.md) | EPM Active Sprint Value Hidden | 2026-04-27 | High | In Progress | EPM Active used hidden sprint state without showing the selected sprint value or selector |
| [MRT013](./MRT013-epm-active-home-projects-hidden.md) | EPM Active Home Projects Hidden | 2026-04-30 | High | Resolved | Home project pagination and status-label normalization hid Active projects before rollup rendering |
| [MRT014](./MRT014-epm-cold-load-cache-race.md) | EPM Cold Load Cache Race | 2026-04-30 | Medium | Resolved | EPM cold load could race Home project discovery with all-project rollup and lacked timing visibility |
| [MRT015](./MRT015-epm-first-load-home-fanout-overfetch.md) | EPM First Load Home Fan-Out and Overfetch | 2026-05-01 | High | Resolved | Slow first EPM load came from per-project Home enrichment fan-out and unscoped all-project metadata fetches |
| [MRT016](./MRT016-exec-02-plan-file-map-drift.md) | EXEC-02 Plan File Map Drift | 2026-05-11 | Medium | Resolved | EXEC-02 frontend task referenced future files as existing files and crossed task boundaries |
| [MRT017](./MRT017-chart-hover-readout-placement.md) | Chart Hover Readout Placement Regression | 2026-05-20 | Medium | Resolved | Chart hover readouts were offset by transformed containers and clipped by center-only edge clamping |
| [MRT018](./MRT018-lead-times-stats-panel-overflow.md) | Lead Times Stats Panel Overflow | 2026-06-12 | High | Resolved | Lead Times long lists clipped inside nested stats view caps and lacked load-more validation |
| [MRT019](./MRT019-ready-to-close-truncated-child-scan.md) | Ready-to-Close Truncated Child Scan | 2026-06-21 | Medium | Resolved | Silent 250-cap truncation let Ready-to-Close fire on epics with open future-sprint children; fixed with an authoritative open-child count |
| [MRT020](./MRT020-project-track-filter-bar-bespoke-controls.md) | Project Track Filter Bar Reinvented Existing Controls | 2026-07-01 | Medium | Resolved | New tab's Exclusions group used bespoke CSS/markup instead of existing control patterns; clipped heading + label overflow overlapped MODE; a bounding-box-only Playwright check passed while the render was broken. Fixed by reusing shell.css control typography + element-level render assertions |
| [MRT021](./MRT021-project-track-segmented-control-override.md) | Project Track Segmented Controls Overridden Instead of Reused | 2026-07-02 | Medium | Resolved | Recurrence of MRT020 on the sibling controls: Capacity/Mode reused SegmentedControl but a local CSS override forced wrap/auto-height and they missed the `eng-mode-control` class; shipped through a "READY TO MERGE" sign-off. Introduced by Claude, fixed by Codex (`c3fe99c`) with `eng-mode-control` reuse + single-row/fixed-height Playwright assertions |
| [MRT022](./MRT022-agent-branded-branch-names.md) | Agent-Branded Branch Names Ignored Git Conventions | 2026-07-08 | Low | Resolved | Sessions repeatedly started on auto-generated `claude/*` branches despite AGENTS.md forbidding tool branding and requiring typed branch prefixes; fixed with a session-start rename rule in AGENTS.md section 11 |
| [MRT023](./MRT023-alert-enrichment-blocked-first-screen.md) | Alert Enrichment Blocked the First Screen | 2026-08-08 | High | Resolved | Alert-only Epic distribution work consumed 10.367 seconds on the primary ENG task response and alert sources ran outside Catch Up |
| [MRT024](./MRT024-head-stamped-schema-drift.md) | Head-Stamped Schema Drift | 2026-09-02 | High | Resolved | Alembic reported head while a preserved local PostgreSQL volume had duplicate onboarding columns and missing auth/capacity schema objects |
| [MRT025](./MRT025-pr-publication-transaction-failures.md) | PR Publication Transaction Failures | 2026-09-08 | High | In Progress | A repeated publication failure mixed unrelated commit history into a feature PR and rendered JSON-escaped newlines literally because remote range and rendered-body gates ran too late |
| [MRT026](./MRT026-issue-137-delivery-scope-deviation.md) | Issue 137 Delivery Scope Deviation | 2026-09-07 | High | In Progress | Recovery now includes accepted in-app measurements and a reviewed gated implementation plan; planning acceptance remains pending |
| [MRT027](./MRT027-board-catalog-pagination.md) | Board Scope Interpretation and Loading Regressions | 2026-09-09 | High | Monitoring | Unconfirmed UX/data-source assumptions and over-strict Jira projection caused duplicate controls, redundant loading, incomplete ownership discovery, and live Board failures |
| [MRT028](./MRT028-epic-header-instruction-drift.md) | Epic Header Regression and Instruction Drift | 2026-09-10 | High | Monitoring | A scoped local correction now implements the validated single-row visual/readout contract with painted-item and interaction checks; user acceptance and publication remain pending |
| [MRT029](./MRT029-eng-alert-style-reinvention.md) | ENG Alert Row Reinvented Existing Styles | 2026-09-16 | High | Resolved | Stories Required reinvented the row, exposed Team UUIDs, and could not reveal targets hidden by the default Killed exclusion; style, catalog, and navigation boundaries were corrected |
| [MRT030](./MRT030-sprint-catalog-page-limit.md) | Sprint Catalog Rejected a Jira-Capped Board Page | 2026-09-23 | High | In Progress | Strict DB/OAuth Sprint fetch required response `maxResults` to equal the request, so a valid capped page yielded `catalog_incomplete`; local red/green coverage added while live attribution remains open |
| [MRT031](./MRT031-board-discovery-page-token-budget.md) | Board Discovery Exclusion Clause Outgrew Its Own Page Token | 2026-09-23 | High | Resolved | An Epic-key exclusion clause inflated the `all_work` discovery JQL to 4,290 chars; Jira's `nextPageToken` scales with the JQL, so page two would have been 11,744 bytes against a 7,000-byte cap and the scope terminated `scope_too_large` after three pages. Clause removed and every paged GET splitter now budgets via `paged_search_bytes` |
| [MRT032](./MRT032-lazy-view-rejection-loop.md) | Lazy View Rejection Loop | 2026-10-13 | Medium | Resolved locally | Evicting rejected lazy components before error handling committed repeated imports during parent updates; retain the rejection until explicit Retry and provide a working Reload page action |
| [MRT033](./MRT033-review-columns-hidden-after-migration.md) | Review Columns Hidden After an Auto-Migrating Release | 2026-10-22 | High | Resolved | A migration that moved review storage left the data move to a manual script, so auto-migrating environments hid saved columns, adoption refused once a group row existed and `--list` said `adopted`; `--merge` restores without overwriting live data, and revision `20261023_0020` now adopts automatically on upgrade |
| [MRT034](./MRT034-stats-range-stamped-with-viewed-quarter.md) | Statistics Range Requests Stamped With the Viewed Quarter | 2026-12-16 | High | Open | Range requests in a promoted workspace carried the viewed quarter instead of each Sprint's own, so the server rejected every other quarter with `sprint_catalog_mismatch`; Mono vs Cross also drew the failed quarters as zero. Fix implemented and test-verified on `feature/statistics-fixes-and-delivery-compat`; open until the operator replays the range. |

## Success Analyses

Successes worth repeating are recorded as `PSxxx-short-title.md` (what it was before, what was done, why it worked, practices to repeat). They are not incidents: they carry no severity and do not count in the statistics below.

| ID | Title | Created | Status | Summary |
|---|-------|---------|--------|---------|
| [PS001](./PS001-catch-up-lane-and-board-load-speed.md) | Catch Up Lane, Board Load and Planning Edit Speed | 2026-12-04 | Reviewed | Overlapped bounded Jira reads, cached Epic Link id, duplicate Board request removed, Planning edits shown before Jira answers; lane medians 31-46% lower (local and production, small samples); Board not faster in production (Component same work, no gain) |

## Postmortem Template

Each postmortem follows this structure:

```markdown
# Postmortem MRTXXX: [Title]

**Date**: YYYY-MM-DD
**Severity**: [Critical/High/Medium/Low]
**Status**: [Resolved/In Progress/Monitoring]
**Author**: [Name]

## Summary
Brief description of the incident

## Impact
- Users affected
- Duration
- Symptoms

## Root Cause
Technical details of what went wrong

## Timeline
Chronological events

## Resolution
How it was fixed

## Verification
How the fix was validated

## Lessons Learned
- What went well
- What could be improved

## Action Items
- [x] Completed items
- [ ] Pending items

## Prevention
How to avoid similar issues

## Related Issues
Links to related postmortems

## References
Commits, files, documentation
```

## Statistics

- **Total postmortems**: 34
- **Metadata complete (Date/Severity/Status)**: 34 (MRT001-MRT034)

## Common Themes

### Issues Found
1. **Testing Gaps**: Insufficient testing with empty/edge case data
2. **Algorithm Validation**: Need peer review for complex algorithms
3. **Backend/Frontend Alignment**: Frontend didn't match backend logic
4. **Performance**: Missing optimization guards in React hooks
5. **Plan/Execution Boundary**: Blocked execution was incorrectly treated as permission to omit a requested plan artifact
6. **Publication Hygiene**: Local cleanliness and successful CLI exits were mistaken for a correct remote commit range and rendered PR
7. **Strategic Ambiguity**: A detailed plan was treated as permission to choose a new UI/state/data boundary instead of pausing for user confirmation
8. **Existing UI Reuse**: New behavior repeatedly introduced bespoke composition or overrides instead of preserving an established component's visual contract

### Action Items Summary
Across all postmortems, key actions needed:

**Immediate** (Already Done):
- ✅ Add early return guards to expensive computations
- ✅ Fix missing memoization dependencies
- ✅ Optimize conflict detection from O(n²) to O(n)
- ✅ Implement assignee-aware lane stacking

**Short Term** (TODO):
- [ ] Add ESLint rule: `react-hooks/exhaustive-deps` enforcement
- [ ] Add performance tests for empty data states
- [ ] Add integration tests with real Jira data
- [ ] Add visual regression tests
- [ ] Document algorithm design decisions

**Medium Term** (TODO):
- [ ] Performance budget metrics in CI
- [ ] Conflict detection accuracy metric
- [ ] Consider moving conflict detection to backend
- [ ] Add assignee labels to lane rows

## Contributing

When creating a new postmortem:

1. **Review related postmortems first**: Apply relevant lessons before touching related code
2. **Follow local instructions**: Use [docs/postmortem/AGENTS.md](./AGENTS.md) for directory-specific agent guidance
3. **Name it sequentially**: `MRTXXX-short-title.md` (oldest first, then increment)
4. **Use the template** above
5. **Be blameless**: Focus on systems, not people
6. **Be specific**: Include code snippets, data, screenshots
7. **Be verified**: Include how the fix or conclusion was validated
8. **Be actionable**: List concrete action items
9. **Update this README**: Add entry to the table whenever adding or renaming a postmortem
10. **Keep docs aligned**: Update `README.md`, `AGENTS.md`, and `docs/postmortem/README.md` together when workflow or structure changes

## Related Documentation

- [SCENARIO_PLANNER_ANALYSIS.md](../SCENARIO_PLANNER_ANALYSIS.md): Original feature analysis
- [SCENARIO_BUG_ANALYSIS.md](../SCENARIO_BUG_ANALYSIS.md): Detailed bug analysis for MRT006

## Questions?

For questions about postmortems or to discuss issues, contact the development team.

---

*Last Updated: 2026-12-16*
*Total Postmortems: 34*

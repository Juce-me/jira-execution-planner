# Open a shared view on the first visit · #381

> **Status:** Done on `bugfix/381-first-run-share-links`. Verified on 2026-12-15 with signed-in synthetic users sharing the same workspace access. Live sign-in and differing access levels were outside scope.

[GitHub issue #381](https://github.com/Juce-me/jira-execution-planner/issues/381) · [Current sharing contract](../features/shareable-view-links.md) · [Code map](../ontology.md#shareable-view-links)

## Outcome

A new user opens another person's link and lands directly in the shared view. An eligible linked Department becomes their first private favorite. No picker or tour interrupts arrival. Existing favorites, the sender’s preferences and the shared workspace default remain unchanged. Lead Times waits for the initial Department and Sprint scope so a late response cannot clear the results.

## Current Accuracy

The implementation follows the 2026-12-15 decision to use automatic first-favorite saving for eligible shared links. This supersedes the earlier one-click confirmation design. The searchable picker remains available on ordinary first visits, for unavailable Departments, after a failed save and when existing preferences need repair.

The baseline at `e46b049c` required a choice before any Department work. Selecting Alpha for a Beta link saved only Alpha. The link resolver then received only Alpha in `visibleControlGroups`. The user saw two unavailable-Department notices and an onboarding tour. The fix resolves the linked Department against the loaded workspace list before the first private save. It keeps the resolver's scope restrictions intact.

## Implementation and validation

Assume two signed-in users with the same workspace access. Keep the existing URL format, access checks, OAuth handling and server API. Use independent browser contexts with synthetic preferences. See [the code map](../ontology.md#shareable-view-links) and [the UI map](../design-system.md).

1. **Identify a new user.** In `frontend/src/shareView/useShareViewApply.js`, capture the decoded pending group only during mandatory setup. Require workspace DB, no existing or customized preferences and an exact Department with a Team. Never render an unverified raw link value.
2. **Save once.** Call `saveFirstRunGroupPreferences` with that ID. Verify the canonical snapshot and the private favorite before Sprint discovery. The Department remains the first favorite even if later Sprint validation fails. Show only “Opening shared view…” while waiting. Never retry a write automatically.
3. **Recover.** Keep search visible at all list sizes, wrap names, focus the error after a failed save, and preserve the original link for an explicit retry. The recovery picker uses **Open shared view** and **Continue without link**. A confirmed switch drops the link quietly. Missing Departments get one explanation. Settings cancellation preserves selections and explicit clears.
4. **Apply the link.** Wait for the current Sprint catalog. Restore mode and fields before task loading, then filters and targets. Show a single global notice even with multiple copy controls. Show the Department as read-only when the switch is hidden. Defer automatic onboarding for this visit, allow manual replay and retain eligibility on the next ordinary visit.
5. **Exercise two users.** In `tests/ui/shareable_view_links.spec.js`, seed the sender with a known filtered Beta view, switch Priority and Status sort, enter a search with spaces and an ampersand, then copy through the real control. Give the fresh recipient only that URL. Check no transient picker, one private save, no early reads, Beta/42 requests only and matching ordered Epic keys. Repeat with a copied Epic. Verify saved favorites survive and switches during recovery are respected.
6. **Check the picker.** In `tests/ui/shared_department_groups.spec.js`, cover small and empty lists, below-fold selection, search, clear, Settings cancellation, failed save, retry and ordinary reload. At 980 px the long name wraps to three lines while the Team count, star, search and actions remain visible.

## Dependency and recovery checks

| Hold or perturb | Required evidence |
| --- | --- |
| Slow config or groups, saved EPM or conflicting browser defaults | Strip link keys before analytics and keep the pending intent in memory. One bootstrap read per key on success. No group work, Sprint discovery or terminal apply during mandatory setup. Verify the picker still works after more than 90 seconds of simulated user time. |
| Save pending, 500, mismatched snapshot, then Retry | Keep selection and focus the inline error. No scope work until the verified workspace snapshot agrees with the private favorite. No duplicate save in flight. A 401 instead locks the app and prevents late commits. |
| Slow Sprint discovery, stale cache, refresh arriving out of order | Stage A needs clear admin/config and resume gates plus a validated nonempty catalog. In a configuration switch, supply a validated previous catalog containing only 41, delay the current catalog containing 42 and deliver a late old response. Check `catalogContextKey` against the current work context as in `dashboard.jsx` for quarter mode. A previous catalog must neither reject 42 nor start work for 41. Verify the current catalog admits 42 once and the late result cannot reset it. Stage B commits mode and fields before releasing the task and Statistics holds. No saved-scope read or late reset. |
| Slow Teams, facets, tasks or target | Stage C uses matching group and Sprint, hydrated Teams and the correct load epoch. A changed scope requires a newer epoch. Stage D reveals the requested target once after mount. Hold each response independently and assert no premature success. |
| Exhausted or empty catalog, unknown Sprint | Preserve bounded rejection and usable ordinary recovery. Explain how to retry loading and reopen the link after a terminal drop. Never replay a stripped link on refresh. Preserve the My Team missing-value exception below. |
| Missing Team, filter or target | Keep the valid remainder, show one category-only notice and preserve the user’s filters. No lookup outside authorized data and no automatic Jira navigation. |
| Deliberate input after setup, navigation, auth loss or reload | Picker interaction never cancels. Once applying, retain existing interruption and dirty-review guards. No late scroll or overwrite after cancellation. A fresh ordinary reload has no pending link. |

Keep existing active-time budgets of 90 seconds overall, 5 seconds each for A and B, and 20 seconds each for C and D. Assert boundaries with the machine clock. Exercise both cold and warm starts. Reuse scoped requests and compare counts with the same returning-user link. The recipient’s resolved workspace/site and Jira authorization remain authoritative. No ACL, URL version, OAuth, backend, shared default, Jira write or permission changes.

## Desktop Chromium acceptance

Run each supported mode from a fresh context. Compare the settled destination with a returning recipient opening the same link. Verify visible controls **and** matching content, then release delayed responses and repeat the assertions. Use concrete expected requests with positive counts wherever data is required.

| Case | Pass condition |
| --- | --- |
| Catch Up `FULL_LINK` | Only Beta/42 task reads. Beta One, search “story”, In Progress and Blocked, Product only, Status sort and blocked alerts. Extend the single-Epic fixture for this case. Give two Beta Epics matching child rows that survive all filters, with Epic priorities and statuses producing opposite orders. Start with reversed input. Assert exactly the two expected Epic keys, then their explicit Status order in the DOM on both sides. Prove switching to Priority reverses them. No Alpha rows. Verify explicit Epic and alert links separately. |
| Planning | Table opens with the requested Epics or Stories selection. Legacy List resolves to Table. A closed Sprint falls back to Catch Up with one notice. No draft or selection sent. |
| Board | Correct scope, filters, column and card after delayed Board data. No premature focus or scroll after interruption. |
| Statistics | Correct subview, range and applicable Teams. Check Lead Times filters with a conflicting saved scope. Source-only views issue zero ENG task requests. |
| My Team | Resolve the Sprint value and one Team before role defaults. Verify unknown value falls back to the active Sprint with one notice. |
| Plain startup and returning user | No-link picker remains unselected, gates stay mandatory and normal tours still run. A returning recipient’s favorite remains unchanged. |

Inspect settled screenshots at 1280×720 and a narrow desktop width with long names and a below-fold suggestion. Check focus ring, checked radio and star agreement, readable wrapping, visible actions, Tab containment, arrow keys, Enter, Escape, error recovery and loading announcement. Show the active Department even when its single-option switch is hidden. Compare picker, changed choice, loading, landing and partial notice. Require zero overlapping dialogs, hidden actions or duplicate notices.

With analytics enabled expect one `userevent`, `event_type=event`, `event_name=share_view_action`, `feature_name=share_view`, `workflow_action=apply_link`, existing `source_surface` and enum `result` (success, partial or rejected, including silent cancellation as rejected). No synthetic filter or sort clicks, tour completion, raw query, names or IDs. Verify disabled transport stays silent. The existing first-run selection event records the verified favorite. No new GA4 fields or runbook changes.

## Local verification on 2026-12-15

The build, 732 focused Node tests, 14 documentation and structure checks, hook interfaces and whitespace checks passed. Six Chromium specs passed 333 cases. Three headed-only glyph checks were skipped. Scenario-specific cases were excluded. The two-user case held the private save and Sprint response separately, then verified only Beta/42 task requests and matching ordered results. The copied Epic was in the viewport after direct arrival.

The before screenshot showed the mandatory picker. Afterward the link opened the filtered view without a picker or tour. See the [shared landing](../../assets/pr/first-run-share-links-381/landing.png) and the [searchable fallback picker](../../assets/pr/first-run-share-links-381/narrow-picker.png). ESLint reported zero errors and the same 102 warnings by file and message on the base and candidate. The existing limit is 101. Live-account testing was outside this run. The matrix above is a validation plan, not evidence that every timing permutation was exercised.

### Full-suite investigation

Delaying the Department list reproduced a Lead Times request with empty Team IDs. Delaying Sprint discovery let group restoration clear an already loaded cohort. The dashboard now defers the initial cohort request until both dependencies settle. The two controlled cases in `tests/ui/codebase_structure_smoke.spec.js` require exactly one scoped request and a visible Epic. The original filter test still checks local filtering and persistence. No analytics changes are needed because the same view and actions remain in use.

The full `make verify` run passed with four workers per stage. The backend ran 4,101 tests with one skip, 4,295 frontend unit tests passed and Chromium passed 2,704 cases with 33 skips. Both new startup checks and all five previously failing cases passed together. Separate production-bundle checks covered delayed configuration and Department responses, saved EPM, disabled analytics, invalid Sprint, no Teams and a mismatched save snapshot.

## Verification commands

Use Node 20 and the isolated Python runner for application tests. Check extraction lint against the base.

```sh
npm run build
node --test tests/test_share_view_*.js tests/test_group_visibility_utils.js tests/test_first_run*.js tests/test_use_first_run_configuration.js tests/test_use_shared_config_save.js tests/test_onboarding_*.js
npm run test:frontend:ui -- shareable_view_links.spec.js onboarding_tour.spec.js shared_department_groups.spec.js early_bootstrap.spec.js share_view_control.spec.js share_view_focus.spec.js --grep-invert "[Ss]cenario"
.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_agents_md_learnings
make verify
git diff --check
```

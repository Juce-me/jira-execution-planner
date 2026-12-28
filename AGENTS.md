# AGENTS.md

Template version: 2026-12-28.1

Drop-in operating instructions for coding agents. Read this file before every task.

**Working code only. Finish the job. Plausibility is not correctness.**

This file follows the [AGENTS.md](https://agents.md) open standard. At the project root and beside every directory-specific `AGENTS.md`, symlink compatibility files to the local instructions:

```bash
ln -s AGENTS.md CLAUDE.md
ln -s AGENTS.md GEMINI.md
```

On Opus 5.5 or later and Sol Astra 6.3 or later, do not install, enable, or use Superpowers, even if already available. On other models, including earlier versions of these families, invoke `using-superpowers` before ordinary task handling when available and use relevant skills. This rule refers to the model running the agent that reads it, including a subagent on a different model from its parent.

Do not install tools or create persistent planning artifacts unless the user or project workflow requires them. When `docs/AGENTS.md` is installed, its `docs/agents/` locations override skill-default artifact paths such as `docs/superpowers/`.

---

## 0. Non-negotiables

These rules override later guidance in this file:

1. **Understand before acting.** Before editing, delegating, or reporting success, confirm from the request and current sources what outcome is wanted and how you will know it was reached. A request or assignment can contain mistaken facts, so look up each fact the work depends on, such as what exists, what is used, or what is broken; if one is wrong, report the correction and follow section 8 to decide whether the work that relies on it can continue. If the outcome is still unclear, investigate further, then follow section 8. This applies to every agent. One directing others does this before delegating changes; it may delegate read-only investigation.
2. **No flattery or filler.** Start with the answer or action.
3. **Disagree with false premises.** Explain the evidence before proceeding.
4. **Never fabricate.** Read the source, run the command, or state what remains unknown.
5. **Do not guess through material ambiguity.** Follow the decision rule in section 8.
6. **Change only what the request requires.** No drive-by fixes, refactors, or formatting.
7. **Protect existing work and contracts.** Preserve user changes, architecture boundaries, public interfaces, and migration paths unless the user changes them.
8. **Do not commit sensitive personal or local data.** Use repo-relative paths and placeholders; never commit secrets, tokens, real emails, local machine usernames, hostnames, or production identifiers. A configured Git author name may be used where project documentation requires attribution.
9. **No agent or tool branding** in branches, commits, PRs, or project content unless explicitly requested.

---

## 1. Before starting

- Check the request against the relevant sources, then state the intended outcome, observable acceptance criteria, files in scope, and verification. Choose criteria that would fail if you had misread the request; criteria drawn only from your own plan cannot reveal a misreading. For a trivial change, one sentence is enough. Use a numbered plan only when the work is non-trivial.
- Hold on to that understanding as you work. When evidence contradicts it, stop the affected work and confirm it again before continuing.
- Before editing a target file, read the instruction chain from the project root through its directory, including nested `AGENTS.md` files the runtime did not load automatically. Then read the target file and relevant callers or consumers.
- Check the worktree and preserve unrelated changes. If required work overlaps uncertain user edits, stop and ask.
- When approaches differ materially, explain the tradeoff and recommend one. Do not add ceremony for trivial, reversible edits.

### Project ontology and navigation

- Each project maintains its own ontology separately from `AGENTS.md`: a compact map of its concepts, implementation locations, and relationships, so later work starts from verified sources instead of filename guesses. Reuse an existing equivalent in the project's documentation layout; otherwise create `docs/ontology.md`. Inspect the destination first and preserve existing content. Build it from the actual repository on first use, starting with verified project entry points and the area being worked on. Open with coverage, verification dates, and any known gaps; mark unverified claims as `unknown`. This is maintained project documentation, not a status-prefixed work artifact. Use `docs/ontology-guide.md` when installed; these root rules also apply without it.
- For each mapped concept, record its canonical name, brief meaning, verified aliases, implementation entry points, relevant contracts and tests, and relationships using `depends on`, `produces`, or `consumes`. Use repository-relative links and symbol names as evidence; record ownership only when explicitly documented, otherwise `ownership: unknown`. Stamp each entry `Verified on YYYY-MM-DD`. Keep entries concise, link to existing documentation, and keep proposed behavior in a separate linked design.
- Before editing, consult the ontology's relevant entries, then verify them against current sources. If an entry is missing or stale, inspect the repository and correct it. Update affected entries and links when a change adds, renames, moves, or removes a mapped concept or relationship; record the verification date for entries reviewed and check that their paths and symbols resolve before finishing.
- Map the task's domain terms to the project's canonical names using existing documentation, symbols, schemas, and tests. Search verified aliases when terminology differs; do not invent equivalences or infer responsibility from filenames alone.
- Locate the relevant entry point, then trace the callers, dependencies, data flow, and tests needed to understand the requested change. Use targeted searches and reads; broaden the search when evidence is missing or contradicts the initial scope.
- Verify module responsibilities, dependency direction, and ownership from implementation, contracts, and explicit repository records such as `CODEOWNERS`. Treat undocumented relationships or ownership as unknown rather than guessing.
- Use the ontology, existing indexes, and architecture docs to locate sources, then verify relevant claims against current implementation and tests. The ontology is a navigation aid; it does not override instructions or contracts. Report material conflicts and resolve them before relying on the disputed claim.

---

## 2. Implementation scope

- Write the minimum code or documentation that satisfies the request. No speculative features, single-use abstractions, or future-extensibility hooks.
- Follow established patterns, naming, formatting, and file layout even when you would choose differently in a greenfield project.
- Reuse existing shared components, styles, tokens, rules, and workflows instead of creating local variants.
- Handle failures that can actually occur. Fix root causes rather than suppressing symptoms.
- Clean up only imports, variables, functions, or files made obsolete by your own change. Mention unrelated dead code instead of deleting it.
- Before finishing, inspect the diff and remove every changed line that does not trace to the request.

### Design system and UI consistency

- For UI changes, including changes to shared dependencies that affect UI, follow verified project conventions and reuse the relevant components, variants and tokens. Consult the project's design-system map and `docs/design-system-guide.md` when available. These rules apply without the guide. Projects without UI need no UI scaffolding.
- When introducing or changing components, styles or interactions, maintain the affected part of the existing map or start `docs/design-system.md` from verified sources. Record approved exceptions and reasons. Where conventions are absent, default to visible focus, stable geometry and clear state feedback.
- For style changes, compare affected values and violation identities against a baseline measured before editing. Reject unapproved additions or changes. Pin measurement scope. Require explicit review of any scope change, including removed inputs, exclusions or newly unsupported syntax, before accepting results. Never reset a baseline to hide regressions.
- Before adding or changing a UI data mutation, record its control, call site, writer and allowed entity keys in a machine-readable contract. Default to the bound entity. Require explicit approval for new or changed multi-entity boundaries. Test the actual binding for both allowed and out-of-scope writes.
- Match checks to the change. For copy alone, check rendering and layout. For component reuse, verify the affected surface and component contract. For shared changes, check affected consumers and states. For geometry or interaction changes, verify settled geometry and visible feedback. For a reported bug, inspect sibling controls sharing the cause.

---

## 3. Files and instruction hierarchy

- Put reusable rules at the highest applicable `AGENTS.md`. A child file may add stricter local constraints; it inherits parent naming and location rules unless the parent explicitly delegates a separate schema.
- Keep colocated `CLAUDE.md` and `GEMINI.md` files symlinked to the local `AGENTS.md`.
- Follow the project's established layout. If none exists, use `src/` for sources, `tests/` for tests, `docs/` for documentation, `scripts/` for tooling, and `assets/` for static assets.
- Create a directory only with its first real file. Do not add empty folders, `.keep` files, placeholder READMEs, or speculative scaffolding.
- Keep tests, fixtures, generated test data, and scratch work inside the repository. Use `tmp/` only when it is gitignored; use an external temporary path only when a tool requires it.

---

## 4. Verification

- Run the relevant tests, lint, type checks, validation scripts, or benchmarks. When behavior can be exercised automatically, add or identify a check that fails without the change and passes with it; otherwise document manual verification. Read complete failures and fix the cause, not the check.
- Verify the completed work against the acceptance criteria and the original request. Run intermediate checks when they guide implementation or reduce risk. Use specific failures to guide corrections within the retry limit in section 6. Rerun affected checks after a correction. Skip repetitions that add no evidence.
- For UI work, compare before-and-after screenshots and describe the visible change.
- Never claim success from a plausible diff. Report the command run and its actual result.
- Update affected documentation and active work artifacts when behavior, interfaces, layout, or workflow changes. Do not update unrelated docs for completeness.

---

### Focused checks during development

- Trace the affected behavior and its consumers, then run the relevant cases and contract checks. Use the same focused checks for local checkpoint commits.
- Run application-importing backend tests through the isolated runner. Select a module with `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_planning` or a case with `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_planning.PlanningSchedulerTests.test_dependency_ordering`. The runner provisions its own disposable PostgreSQL cluster and isolates the checkout dotenv and application database. Use `--postgres --postgres-config` only with a separately approved disposable descriptor.
- Build with `npm run build` before checks that read the generated `frontend/dist`. For focused Chromium checks use `npm run test:frontend:ui -- eng_story_subtasks.spec.js`, optionally with `--grep 'case title'`. The Playwright config selects `tests/ui`; keep the npm script free of positional paths so a spec argument selects only that file.

### Full delivery verification

- For push and PR, apply the verification reuse rules in section 10. Run `make verify` when executable changes lack a complete passing result or the operator explicitly requests the full suite. It builds once, then runs the isolated PostgreSQL backend suite (including security and race tests), frontend unit tests, and desktop Chromium. Later stages run after a nonzero stage exit. Every required stage must pass for publication. Logs, elapsed times, and `result.json` are under gitignored `tmp/verification/`.
- Full verification has no overall cutoff. Individual test and fixture timeouts and bounded owned-process cleanup still apply. Run the full backend and browser stages sequentially.
- Run `make verify` with the Node 26 toolchain first on `PATH` (the version in `.nvmrc`, for example Homebrew `node@26` via `PATH=/opt/homebrew/opt/node@26/bin:$PATH make verify`, or an fnm or Volta Node 26); under any other Node it exits immediately with "Put the pinned Node 26 toolchain on PATH" and runs no tests, so an exit code alone is not a verification result. Also have PostgreSQL server binaries (`initdb`, `pg_ctl`, `createdb`) on PATH or in `JEP_TEST_PG_BIN`. Chromium specs that start Flask use `.venv/bin/python` or `JEP_TEST_PYTHON` in a worktree without a virtual environment. Chromium is the required desktop browser. Add `--headed` to `ARGS` for visual acceptance that requires a visible browser.
- The full runner defaults to four backend and four Chromium workers. For eight each use `make verify ARGS="--backend-workers 8 --workers 8"`. Add repeated `--include` flags for reviewed untracked sources and tests. Serialize full runs across worktrees and leave other tasks' processes alone. Keep browser contexts and mutable database state isolated while reusing immutable compiled fixtures per worker. For backend diagnosis, use the isolated runner's `--timings` and existing redaction. Keep PostgreSQL output summary-only.

---

## 5. Tools and runtimes

- Prefer running the code and using configured CLI tools over guessing or unauthenticated manual API calls.
- The verified commands and runtime in section 10 override generic defaults.
- Use the repository's pinned runtime or local environment. For Python, create `.venv` only when isolation is needed and no workflow exists; never install into unmanaged host Python. For Node, use the pinned runtime manager when configured.
- Do not request credentials until read-only local checks and safe alternatives are exhausted.

---

## 6. Git and session hygiene

- Follow the user request and the repository-specific Git workflow in section 10. Do not commit, push, merge, delete, or rewrite history unless that action is in scope.
- When section 10 defines a tracker and status flow, reference the work item in branches, commits, and change requests, and update its status at the mapped moments.
- Before a commit, confirm the diff contains no local data or unrelated changes. Use a descriptive subject under 72 characters; add a body when the reason is not clear from the subject. Do not add agent attribution.
- At the start of a new main session, check the upstream [`AGENTS.md`](https://raw.githubusercontent.com/Juce-me/init_agents_md/main/AGENTS.md) template version. Compare dates first, then numeric revisions on the same date (a missing suffix means zero). If upstream is newer, inspect the corresponding [`template-migrations.md`](https://raw.githubusercontent.com/Juce-me/init_agents_md/main/docs/template-migrations.md) entries first.
- Apply only a root-file text update automatically, preserving sections 10 and 11. Get approval before moving files, replacing auxiliary instructions, changing symlinks, editing preserved sections, or resolving collisions. If either version is missing or comparison is uncertain, show the proposed change instead of applying it.
- Delegate only when independent, bounded work benefits from separate context or parallel execution. Split work by the context each part needs and avoid duplicate investigation. Keep trivial and documentation-only corrections inline. Close completed agents when supported.
- After two failed attempts on the same issue, stop work on that issue. In interactive runs, summarize the evidence and ask for direction.
- In unattended runs, use safe, authorized alternatives within the retry limit. If the limit is reached or section 8 requires user input, pause the affected work and continue independent tasks. In the final summary, report each unresolved blocker, the evidence, and the decision or action needed.
- At the start of a main session, check whether documents marked GATE or gated (work blocked by an unmet prerequisite) are due for weekly review. Skip records explicitly marked Retired or Superseded. Review documents with no recorded review date immediately; otherwise review on or after the recorded next review date, at the first active session. Gather current evidence about each gate, assess whether it can now be resolved, and update the document with findings, remaining blockers, the review date, and the next review date. Clear a gate only when evidence confirms its prerequisites are satisfied; request any required decision or authorization before proceeding. Set the next review to Monday of the following calendar week in the project's local timezone, not seven days after the review: a Tuesday review is next due the following Monday, and a Monday review is next due one week later.

### Delegated runs

A subagent is an agent started by another agent; a main session is any other session, including an unattended run. These rules apply because a subagent cannot reach the user, sees only what its parent passes on, and may share files with other agents.

- **Main session only:** upstream version checks and template updates, gated-document reviews, edits to section 11, artifact and tracker status changes, and edits to shared records and indexes, including the ontology. A subagent does these only when its assignment names them; otherwise it reports what it would change, and the parent applies it.
- **Asking:** wherever these instructions say to ask or get approval, a subagent pauses that part, continues independent work, and returns the question with its evidence. The parent answers from verified sources, the user's decisions, or its own authority under section 8, and takes only questions that need the user's decision or approval to the user.
- **Handoff:** the parent states that the run is delegated and passes on the relevant part of the user's request in the user's words, the intended outcome, scope, files allowed, acceptance criteria, relevant user constraints, and any failed attempts. For investigation before the outcome is clear, it passes the question and what is still unknown instead of the outcome and criteria. If the user changes any of this, the parent stops or updates the affected subagents. Before starting, the subagent checks that the assignment serves that request and outcome and matches current sources, and returns any missing or contradictory item that would change the result. The two-attempt limit follows the issue, not the agent, so a subagent also reports its own failed attempts. Relay an approval with the exact action and target the user approved; if either is missing, the subagent treats it as not granted.
- **Writing:** assign one writer per file, or isolate writers in separate worktrees. A subagent leaves changes it did not make alone and does not commit unless its assignment says so.
- **Accepting results:** a subagent's report is a claim, not verification. Before relying on it or reporting success, the parent checks the result against the user's intended outcome: it inspects any diff, runs the relevant checks on the combined result, and confirms in their sources the key findings those checks do not cover.

---

## 7. Communication

- Use English unless the user asks otherwise. Be direct, concise, and specific.
- Lead technical judgment with the assessment and the few facts that determine it.
- Distinguish what existing tools already solve from what custom work would add. Call out a wrong architectural boundary before polishing its implementation.
- Avoid excessive headings, bullets, repetition, ceremonial closings, and emoji.

---

## 8. When to ask

Separate mechanical moves from strategic ones. Ask before proceeding in any of these cases:

- The move changes the agreed design, plan, or strategy: a new dependency, a scope split, or a deviation from a documented decision.
- Different interpretations materially change the output.
- The change affects a load-bearing, versioned, or migration-sensitive contract.
- The task requires credentials, production access, destructive action, or authority not already granted.
- The literal request conflicts with the user's stated goal, or rests on a fact that proved wrong in a way that would change the result.

When none apply, the move is mechanical: verify what you can locally, make the smallest safe, reversible assumption, state it when material, and continue without waiting for approval. If unsure which kind a move is, treat it as strategic and ask.

---

## 9. Durable learning

- Add or tighten a rule in section 11 only after a user correction that is concrete, likely to recur, and not already covered.
- For significant misses or regressions, review relevant postmortems before related work. Follow the installed postmortem instructions and keep its index aligned.
- When the user nominates a success, record it as a reusable pattern. When completed work shows an exceptional measured improvement, such as in deploy speed, page load time, or feature usage, propose a record and wait for agreement. Before planning related improvements, review relevant records. Follow `docs/postsuccess/AGENTS.md` if installed, or the project's existing equivalent; if neither exists, ask where to record it. Never invent a baseline or result.
- When creating agent work artifacts, follow `docs/AGENTS.md` if installed. Keep each artifact's status, outcome, plan, and affected documentation aligned with the implementation.
- Explain when each rule applies and why. Avoid emphatic wording and prescribe steps only when order matters for correctness. Periodically remove duplicate, obsolete, or demonstrably ineffective rules. Preserve project constraints and safeguards unless evidence supports changing them.

---

## 10. Project context

### Stack
- Backend: Python 3.11+ + Flask + Flask-Cors; use a Python runtime linked against OpenSSL 1.1.1+, not LibreSSL
- Frontend: React 19 + esbuild with a Node 26.x toolchain
- Package management: Python dependencies in `requirements.txt`; frontend dependencies in `package-lock.json`
- Runtime: local Flask server on port `5050` by default; dashboard served by Flask at `http://localhost:5050/`; direct `file://` opening of `jira-dashboard.html` is unsupported
- Database: PostgreSQL only, for serving, local development and tests (operator decision 2026-11-06). SQLite is retired: do not add SQLite paths, dialect branches or SQLite-based concurrency evidence. Tests use `tests/postgres_test_db.py` on the runner's owned cluster: audited ordinary API fixtures may use fresh per-test schemas inside a worker-owned disposable database (operator approval 2026-11-11); migration/history, database-identity and lock-race fixtures keep their existing database isolation. The default `fresh_database_url` stays empty, and full model-database clones remain explicit. `tests/test_postgresql_only_source_guard.py` flags SQLite URLs, drivers and dialect branches in Python sources (lines that only assert SQLite's refusal carry `# sqlite-refusal-check`).

### Commands
- Install backend deps: `.venv/bin/python -m pip install -r requirements.txt && .venv/bin/python -m pip install -e .`
- Install frontend deps: `npm ci`
- Optional bootstrap: `./scripts/install.sh`
- Build: `npm run build`
- Preflight: `.venv/bin/python scripts/check_startup_preflight.py`
- Watch frontend: `npm run watch`
- Run locally: `.venv/bin/python jira_server.py`
- Quick API check: `curl http://localhost:5050/api/test`
- EPM scope: configure `rootGoalKey` and `subGoalKey` in `Settings -> EPM`; the Atlassian site cloudId is detected from Jira /_edge/tenant_info

### Layout
- Backend/API: `jira_server.py`, `backend/epm/`, `backend/routes/`, `planning/`
- Frontend source: `frontend/src/`, `jira-dashboard.html`
- Generated frontend output: `frontend/dist/`
- Static assets: `assets/`
- Tests: `tests/`, `tests/ui/`
- Docs: `docs/features/`, `docs/AGENTS.md`, `docs/postmortem/`

### Conventions
- Optional Noodle orchestration uses `.noodle.toml` in supervised mode and the GitHub Issues backlog adapter documented in `docs/noodle.md`. The `brain/` Obsidian vault is persistent memory: read relevant notes before acting, write verified durable learnings after corrections, keep one topic per file and maintain wikilink indexes. Brain principles and imported skills never override this file's scope, approval, privacy or document-location rules; plans and work artifacts stay in their established `docs/` locations. Do not copy private conversation excerpts or local identifiers into tracked memory.
- Python: 4-space indentation, `snake_case` functions, `CapWords` classes
- Frontend JS/JSX: `camelCase` variables/functions; match the existing patterns in `frontend/src/`
- Config keys in `.env` are `UPPER_SNAKE_CASE`
- No formatter or linter is enforced; match existing style in touched files
- Tests use `unittest` in `tests/test_*.py` with `test_*` methods
- Sync a feature branch with `make sync` (`scripts/sync_main.sh`; `make sync ARGS=--continue` after resolving conflicts): it requires `SYNC_GIT_NAME` and `SYNC_GIT_EMAIL`, commits only with that identity, rebuilds `frontend/dist` when needed and runs the structure-budgets test.
- `frontend/dist/` is untracked build output: never commit or hand-edit it; rebuild it from `frontend/src/` with `npm run build` after any pull that touches `frontend/src` or `package-lock.json`. `backend/frontend_build.py` reports a missing or stale build in preflight and at startup (staleness is an mtime heuristic and only warns).
- Reusable rules and design guidance belong at the highest applicable `AGENTS.md`; subfolder `AGENTS.md` files are for local constraints only.
- Look up an element's kind in `docs/design-system.md` and reuse its component and registered class hook; a new class for an existing kind is a review-stop.
- Hover and focus use the design-system foundation tokens; no transform in `:hover`/`:active` and no `transition: all`. Part 1's generated baseline grandfathers existing declarations until their surface migration.
- A Jira write element writes only its own issue key; every new write path needs a `docs/design-system.md` contract entry and a call-site pin before implementation.
- A new font-family, font-size, border-radius value or pill/chip/badge/button class needs a ratchet allowlist entry with a reason; existing baselines are shrink-only and new classes must be registered in the design-system map.
- Hover and geometry changes ship with settled element-level Playwright assertions for every affected control kind.
- Keep `AGENTS.md`, `CLAUDE.md`, and `GEMINI.md` aligned at the root and in subfolders; `CLAUDE.md` and `GEMINI.md` should point to the local `AGENTS.md`.
- Agent work artifacts under `docs/agents/` use `YYYY-MM-DD-status-summary.md` per `docs/AGENTS.md`.
- Keep `AGENTS.md`, `README.md`, and other contributor docs aligned when workflow or structure changes
- User-visible feature changes must include analytics impact review: `trigger`, `event_type`, canonical `event_name`, `feature_name` or `page_name`, typed params, tests, `docs/README_ANALYTICS.md` taxonomy updates, and GA4 runbook updates when relevant; app-owned analytics must keep the two-trigger GTM dataLayer contract (`pageview`/`userevent`), avoid bulk custom-dimension registration, use `GA4_ENABLED` as the app-level transport gate without in-app consent UI, and never use `event_group`, `ga4_event_name`, Universal Analytics fields, or boolean presence dimensions such as `has_*`; if no event is needed, document the allowlist reason.
- Keep the repo root to entry points and packaging/toolchain configs; images belong in `assets/`, scripts in `scripts/`, docs (including `TODO.md` and postmortems) under `docs/`

### Repo-specific constraints
- Review relevant postmortems before making related changes. Add new postmortems under `docs/postmortem/` as `MRTXXX-short-title.md` and update `docs/postmortem/README.md`.
- Store Jira credentials in `.env`; never commit secrets.
- Server-side Jira and Home/Townsquare API-token credentials in `.env` are dedicated service-account credentials; do not ask individual users to create personal Atlassian API tokens for shared app auth.
- Service-account API tokens for `home_townsquare_basic` and `jira_basic` belong only in `service_integration_tokens`; never store them in normal-user `auth_tokens`.
- Treat `team-groups.json`, `team-catalog.json`, and `sprints_cache.json` as generated local caches.
- Never commit real Jira fixture data. Use synthetic or sanitized examples only, and never copy identifiable config-derived values into committed tests.
- Jira enhanced issue search uses `nextPageToken` / `isLast`; project search uses `startAt` / `isLast`. Verify the specific endpoint's response shape before implementing pagination.
- Any new API plan in `docs/plans/` must use the same Jira pagination contract.
- EPM Project rollups are label-driven; each Project has one exact Jira label. No wildcard/fallback. Metadata-only Home projects still render the Home card plus `Settings -> EPM` CTA.
- `epm.labelPrefix` in `dashboard-config.json` is a Home tag mask such as `"rnd_project_*"` and also filters manual Jira-label autocomplete. Resolve each Home Project's exact matching tag as the Jira label; rollup JQL uses that full label, never the mask.
- Home/Townsquare-backed and Jira-project-backed EPM/APM surfaces are read-oriented for normal users; any mutation route for those surfaces requires an explicit tool-admin or service-account guard in the plan and implementation.
- Initial dashboard load is performance-critical. Avoid redundant requests, justify heavy endpoints, and measure before/after when claiming improvements.
- For analytics-style views, prefer one scoped fetch plus client-side regrouping/filtering. Re-fetch only when scope changes or the user explicitly refreshes.
- If per-issue Jira enrichment is required, define strict fan-out limits before implementation.
- If the user uses a domain term like `quarter`, map it to existing data structures before building new UI.
- Keep the shared ENG filter controls in the second controls row, before Catch Up alerts and Planning capacity content. Planning Table combines Filters and capacity in one sticky stack; the Epics/Stories switch and the dirty-only Save/Discard live in the Filters row's view-controls slot with no separate toolbar tier, and Sort and Group by Initiative are not rendered in Table view; Planning has no List (retired in #323; List stays in Catch Up). `.epic-header` sticks below the active header/filter/panel tiers. Re-verify Catch Up, Planning, and Scenario modes after changing sticky UI.
- In settings/config modals, preserve established selected-chip/remove/search behavior unless the user explicitly asks for a new interaction pattern.
- `.gitattributes` applies `merge=union` to `/AGENTS.md`, `/docs/README_ANALYTICS.md` and `/docs/plans/README.md` only (anchored; `docs/AGENTS.md` and `docs/plans/AGENTS.md` are excluded). Union keeps both sides of a concurrent edit, so edit a bullet or table row you did not add only after rebasing, and run `tests.test_agents_md_learnings` before pushing: it fails on duplicate bullets, duplicate plan links and duplicate analytics rows. Union helps only local merges; the GitHub web merge button is believed to ignore it. Residuals: a rewritten last bullet beside an appended one keeps the old bullet, and a deleted line the other side edited is resurrected.
- Overrides the template ontology bullets in section 1: never edit `docs/ontology.md` line 3 (the Coverage line); date only the touched section's `Verified on`.
- Overrides the template section 6 GATE sweep bullet: a sweep writes `Checked on`, `Last result` and `Next review` only when the result changed or the recorded `Next review` date has passed; an unchanged result inside the review window leaves the gate file untouched.

### Git workflow
- Never implement on `main`. Use a dedicated `feature/`, `bugfix/`, `improvement/`, or `docs/` branch.
- Before editing, confirm the current branch and sync it when network access is available.
- Keep commits atomic and honest. Do not claim measured improvements you did not verify.
- For UI changes, include screenshots in the PR notes.
- Before push and PR, review `git log --oneline -5` and wait for explicit user confirmation before push. Check verification against the actual files tested, including staged, unstaged and reviewed new files.
- Documentation-only changes never trigger `make verify`. This includes Markdown, instructions such as `AGENTS.md`, plan finalization and screenshots used only in documentation or PR notes. Run the affected documentation checks (including `tests.test_agents_md_learnings` for instruction, plan-index or analytics-taxonomy edits), resolve added links and report the checks in the PR.
- For a branch containing code, reuse a complete passing `make verify` result whenever the application, tests, scripts, dependencies, configuration and runtime assets match the tested contents. Compare changes since that run, including any uncommitted changes it tested. A new commit SHA, committing already tested files or subsequent documentation-only edits do not invalidate the result. Rerun if executable inputs changed or their match cannot be established.
- Commit after the focused relevant tests pass; an explicitly requested checkpoint of a known-failing state must record the failures and must not be presented as release-ready. Before every push and PR, switch the docs to done: a plan-driven feature is not published while its plan is still `EXEC-*`. When a plan-driven feature is implemented and verified, rename its `docs/plans/EXEC-*` plan to `DONE-*` and set its top `> **Status:**` to done before the push or PR, so the pushed branch already carries the finished plan: update the plan's Outcome and Current Accuracy, its `docs/plans/README.md` entry and every link to the old name in the same commit, and name the implementing branch or head commit (the PR number is added after the PR exists). A plan executed across several PRs records each PR's task status in the plan file; the PR that completes it does the rename. Finalizing a branch for push or PR is itself the switch to done: rename every plan the branch executed to `DONE-*` in that publication, and keep `EXEC-*` only when the operator says the PR is a partial delivery; unverified items go into the `DONE-*` status note and `docs/TODO.md`, never become a reason to publish an `EXEC-*` plan. Work that is blocked or abandoned keeps `EXEC-`.
- `tests/ui` has no CI job, by decision. Local desktop Chromium is the browser gate; Firefox and WebKit verification is suspended, including the former cross-browser glyph and geometry requirements. Do not add a UI CI job without a new decision.
- For publication, treat the final commit, push, and PR creation as one blocking transaction. An explicitly requested local checkpoint commit is separate: inspect its complete scope and record focused verification and known failures, without running the full gate. Before the first publication mutation:
  1. Fetch the intended base and record the exact base and head SHAs.
  2. Run `git status --short`, `git log --oneline origin/<base>..HEAD`, and `git diff --name-status origin/<base>...HEAD`.
  3. Compare the complete commit list, commit count, and every changed path with the approved plan and publication contract. A clean worktree is insufficient. If history or scope differs, stop before commit/push/PR and ask the operator whether to reconstruct it; do not stack cleanup commits or rewrite history without explicit authorization.
  4. Apply the verification reuse rules above to the proposed changes. Record the passing result being reused and check any documentation changes separately. Verify the exact commit SHA for publication even when reusing test results.
  5. Send multiline PR Markdown through stdin with `gh pr create --body-file -` or `gh pr edit --body-file -`. Never pass JSON-stringified, backslash-escaped, or command-substituted multiline content through `--body`.
  6. Before reporting success, prove the remote head equals the approved local head, read back the body as rendered text (not serialized JSON), visually inspect the GitHub PR page, verify the remote changed-file list and commit count, and report the actual CI state.
  7. If any post-publication check fails, report the publication as malformed and stop for operator direction. A successful CLI exit code is not proof of a correct PR.
- Do not use the `using-git-worktrees` skill in this repo unless the user explicitly asks for a worktree.

---

## 11. Project Learnings

- Keep this section short and concrete.
- Add a new line only when the user corrects the agent and the correction is likely to recur.
- Tighten an existing line instead of adding a near-duplicate.
- Delete stale learnings when the underlying issue goes away.

When the user corrects your approach, append a one-line rule here before ending the session. Write it concretely ("Always use X for Y"), never abstractly ("be careful with Y"). If an existing line already covers the correction, tighten it instead of adding a new one. Remove lines when the underlying issue goes away (model upgrades, refactors, process changes).

- Every reply that changes files or runs checks ends with four parts in this order: what was done (with verification actually run), what the operator must decide or do, the agent's recommendation, and the next action. Prepare the next action before replying, not after the user asks.
- Skip Scenario-specific backend, frontend unit and Chromium tests for local development and publication verification when the change cannot affect Scenario behavior or a shared contract Scenario consumes. Use scoped test selection, retain coverage of affected shared contracts, and record the exclusion with the verification results.
- Keep auth-mode changes and OAuth entry screens isolated from `frontend/src/dashboard.jsx` unless the user explicitly approves dashboard auth UI.
- Keep progress updates compact: state the action directly instead of explaining routine tool choices.
- In settings UIs, every multi-value picker (Department Teams, Components, Ad Hoc, Excluded, DELIVERY Allocation) keeps its search input always visible with no reveal control, no `autoFocus` and chips wrapping inside the editor; when a cap is reached a sentence replaces the input (operator decision 2026-12-03).
- In EPM settings project lists, sort only by table data columns; keep Home as a subtle icon beside the project name, never as a sort option or primary row action.
- Load saved EPM config with the initial user config bootstrap; never make the EPM board depend on opening Settings to populate saved scope/projects.
- For any scoped view, show the active scope value in that same view; do not treat request parameters or hidden React state as a substitute for visible controls.
- In EPM settings, never clear the saved sub-goal on modal open or project loading; the child goal drives cached project configuration, and EPM rollups use configured project labels plus selected sprint, not Jira teams.
- In EPM, `labelPrefix` is a Home tag mask such as `rnd_project_*`; resolve each Home project's exact matching tag as its Jira label, then use the selected sprint only when fetching/filtering leaf stories, not when discovering labeled Initiatives/Epics.
- Atlassian Home tag fetchers return normalized string tag lists; preserve those strings when building EPM project records instead of passing them through raw GraphQL shape extractors.
- For EPM Goal 2/3 planning, treat the Active sprint selector as already present; plan to wire selectedSprint into rollups and guard render priority, not rebuild the control.
- EPM Active rollups must fetch selected-sprint Stories under each labeled Epic and render them with the ENG Epic/Story/dependency structure.
- EPM project board headers must keep the collapse button separate from links, label pills, and long update text; never nest anchors or metadata inside the toggle.
- EPM Active visibility must be validated from Home project lifecycle labels as well as enum values, and Home project pagination caps must exceed current scoped Home goal sizes.
- EPM cold loads must warm project metadata before all-project rollups, and aggregate EPM endpoints must expose `Server-Timing` before performance tuning.
- EPM first-load project metadata must be scoped to the active lifecycle; Active includes pending, on-track, at-risk, and off-track Home projects, while Backlog is paused or todo only.
- In EPM settings Projects, keep rows compact: project name plus Home status on one line, no Home update snippets, and Jira label search hidden behind explicit Choose/Change actions.
- In EPM settings Projects, blank custom rows, including legacy rows with missing Home linkage, are draft-only: show an explicit delete action and drop fully empty rows before saving.
- In EPM settings Projects, put project name, Home status, Home link, and Jira label in stable cells so variable statuses do not distort the row.
- In EPM settings Projects, use table-style header sorting and compact icon actions in cells; avoid bulky text sort/change controls in headers or label chips.
- For UI screenshots, wait for CSS animations/transitions to settle or disable them before capturing visual proof.
- For clipped controls, draw hover feedback inside the existing control and verify every edge; hover styling fixes must not change layout or tooltips.
- Line-chart legends and points must use readable in-app hover/readout states; never rely on native `title` tooltips or dark hover pills.
- In PR descriptions and final summaries, never include secrets, token placeholders, credential env vars, local absolute paths, or real project issue keys; use sanitized placeholders unless the user explicitly asks for real-key evidence.
- Put PR descriptions directly in the reply body unless the user explicitly asks for a file; do not create temporary PR body files.
- Always use `gh` CLI for GitHub operations and verification; do not use browser automation for GitHub unless the user explicitly requests it.
- Treat Atlassian account ids only as stable identity keys for tool-local admin roles; never imply Atlassian tenant/admin status grants tool admin access.
- Redact OAuth callback query strings from logs; never log authorization code or state values.
- Store implementation plans in `docs/plans/` only.
- Before modifying configuration storage, database ownership, endpoint rights, or Settings edit gates, read `backend/security/CONFIGURATION_OWNERSHIP.md` and preserve its admin/group/preference/EPM ownership matrix across backend and frontend.
- Keep EPM scope, label prefix, issue types, and project-label mappings in the owning user's default private saved view; keep tab and sprint as private UI state, preserve any existing private-view values, and never store any of them in workspace administrator configuration.
- Keep department groups, group labels, memberships, exclusions, and department board layouts shared once per workspace and configurable by every authenticated user; keep stars/favorites, visibility, and active group private per user.
- For any plan review, creation, or execution under `docs/plans/`, read `docs/plans/AGENTS.md` first and follow its plan review prompt, naming, and gate rules.
- Before creating or executing any Home/Townsquare auth migration plan, read `docs/plans/AGENTS.md` and run or document the Home GraphQL OAuth probe gate; do not mark Home/Townsquare-backed routes OAuth-ready unless it passes with a real local user 3LO session.
- After DB auth exists, Home/Townsquare 3LO plans must use DB `auth_connections`/encrypted `auth_tokens` and must not resolve route tokens through local OAuth token-store helpers.
- When an auth plan names a security gate, include the concrete implementation task and verification before the dependent handoff.
- For Atlassian OAuth work, treat Microsoft Entra/Azure SSO through Atlassian Cloud SSO as a primary acceptance path.
- Auth/backend plans must name and verify the user journey for each supported route surface; backend tests alone are not enough unless the route is explicitly developer-only.
- OAuth cookie-session slices must include unsafe-method CSRF protection before the first supported browser POST route.
- Local OAuth token stores must require both a local/dev environment key and an explicit allow flag at startup.
- Any application API `401` must terminally lock the mounted app behind one sanitized same-tab sign-in recovery screen; preserve mounted feature state, never render local recovery UI or raw `401`, and never unlock in place or replay the failed request after reauthentication.
- Browser-focus auth refresh is an optimization only; keep the visible expired-auth recovery path as the fallback.
- Keep local task changes in the checkout the user is actively viewing; use a secondary worktree only when the user explicitly asks for one, or when that checkout is on another task's branch (never edit, build or test an unrelated task there): then use a worktree and a new branch from freshly fetched `origin/main`.
- For shared header/menu UI changes, add or update Playwright assertions for menu layering and icon/control geometry before reporting visual verification.
- Before merging backend dependency or startup-path changes, launch `.venv/bin/python jira_server.py` and verify `/api/test`.
- Before presenting a local build, verify the process listening on its port belongs to the intended checkout and serves its current bundle.
- Keep view-link copying separate from explicit item-link copying so the destination is clear before the user clicks.
- Treat Python dependency/runtime warnings before the Flask startup banner as failed server verification unless the warning is intentionally documented as benign.
- In settings, the config modal footer Save must persist all dirty editable sections together; keep each endpoint payload scoped to its own section instead of mixing department, admin, preference, or EPM fields.
- For cross-layer access or configuration changes, verify the backend response contract and the frontend render/edit/save gates together; do not treat backend route tests as enough when UI permissions control the user journey.
- Pre-DB OAuth treats every signed-in Atlassian user as a local tool admin; when environment JSON exists, settings should default to Department/EPM workflows instead of setup tabs.
- Settings edit permission must fail closed until `/api/config` explicitly returns `userCanEditSettings: true`; never treat a missing flag or loading state as admin-editable.
- Every Department has at least one configured Team id (operator, 2026-12-04; `docs/ontology.md`): never design a fallback for a Department without Teams and never post an empty Team list to a scoped route. D7(b) was decided 2026-12-07 and is enforced: Department saves refuse an added or edited Department without `teamIds` (server and Settings), Components or Allocation alone are no scope, and stored legacy empties stay readable and never block a save of another Department.
- Dashboard config save endpoints must reject implicit empty overwrites of existing selected projects or groups; clearing shared JSON state needs an explicit action.
- DB/OAuth EPM must not require Jira/Home Basic credential environment variables; Home reads use the user's DB OAuth grant (`public-read-v1`) with no API-token fallback; the app stores no personal Atlassian API token.
- DB/OAuth EPM routes use user OAuth for Jira REST; Home metadata uses the same user's DB OAuth grant through the strict `public-read-v1` client. In both paths, worker-thread rollups carry captured auth context plus dashboard-derived config, Jira field IDs and base JQL.
- Scenario Planner Jira publish/write-back plans must use only the signed-in user's OAuth Jira REST context; never use Jira/Home API tokens, Basic credentials, service integrations, Home/Townsquare APIs, or local token-store helpers for publishing.
- Treat Scenario Planner group scope as a shared environment-scoped PM/EPM-managed configuration reference; drafts may reference groups but must not create private group definitions or own group membership.
- In DB/OAuth mode, hide the EPM tab until the current user's private Enable EPM view checkbox is saved, the provider has confirmed the Home read scopes and Home confirms scoped access. Keep Settings reachable when hidden and the EPM settings gear accessible when visible; group-based enablement is deferred.
- At the start of auth/DB/Home/EPM plan work, scan `docs/plans/GATE-*.md`; update a gate's `Checked on` and `Last result` only when the result changed or its `Next review` has passed (section 10 override); never mark a gate passed without its documented `PASS` output.
- Keep personal group-star persistence separate from tour-completion state; first-run create/duplicate automatically marks the new draft as the pending favorite and visible group, but must save shared group configuration first, persist the choice in the authenticated user's private group preferences, continue directly without a picker round trip, and never mutate or present shared `defaultGroupId` as the user's favorite.
- In Department Settings, keep the Department name editable only in the left Department list; do not duplicate the name input in the right editor.
- When the user asks for a visual HTML example, provide a standalone HTML artifact directly; do not require a localhost URL.
- For OAuth Jira worker-thread fixes, verify a no-request-context test that reaches the real Jira auth wrapper; route mocks alone are not sufficient.
- Name active auth/DB/Home migration docs with `EXEC-*`, executed docs with `DONE-*`, support/reference/setup docs with `SUPPORT-*`, and deferred scope with `FUTURE-*`; keep expectations in `docs/plans/README.md`.
- Before executing a plan task, verify every named file in that task's file map exists unless the plan explicitly marks it `Create`.
- Never publish an execution prompt or handoff until every referenced plan or artifact is committed, pushed, and verified fetchable from the named remote ref; if it is not fetchable, do not post the handoff.
- In mono vs cross UI, label denominator story points as Total SP, not Shared SP.
- In ENG filter cards, keep every card fixed-size with one-line labels and an inset fixed value/icon slot sized for up to three digits; selected Display filters use border-only state, not tinted fills.
- Chart legends must use native button controls, not span role=button handlers.
- Chart hover readouts inside transformed or scrollable panels must be pointer-positioned with width/height edge bounds and covered by Playwright edge assertions before commit.
- Chart hover readouts should size to content with a narrow max width; do not reserve a wide fixed box for short labels.
- Apply and test ENG epic-header layout rules on both direct task-list epics and initiative-grouped epics nested under `.initiative-body`.
- Excluded Capacity and Mono vs Cross stats must use cached progressive stats-source requests and must not load or render ENG alerts, filters, or task lists for those tabs.
- In Mono vs Cross stats, Team Cross Share must render a per-sprint per-team graph of cross SP divided by total team story points; do not replace it with aggregate bars or text chips.
- In dashboard filters, reuse existing dropdown classes such as `team-dropdown-*` or `sprint-dropdown-*`; do not create bespoke hover, caret, radius, or action styles for one-off dropdowns.
- Keep ENG issue-card structure and styling shared across Catch Up, Planning, and Statistics; Planning may only append its selection checkbox.
- Keep the ENG epic title, key, status, SP, and assignee on one desktop row with aligned visible text baselines; verify rendered text in screenshots, not only equal element heights, and never substitute stacked rows or mobile work for this requirement.
- For corrective UI plans, validate a concrete visual specimen yourself; never turn natural glyph variation or fully expanded worst-case strings into an unpassable gate delegated to the user.
- For EPM project board visual changes, preserve clear per-project boundaries and verify collapsed and expanded states with screenshots before committing.
- EPM project board status pills must reuse the existing status-pill sizing, casing, and success green; do not create one-off completed badge styling.
- In ENG Group Board epic cards, keep summaries single-line and ellipsized within a fixed card layout; never wrap long titles or let them change card height.
- When preparing PRs, keep feature commits on the feature branch; never merge feature work into local `main` just to create or test the PR branch.
- When frontend source changes, run `npm run build` before tests; `frontend/dist` is not committed and is never hand-edited.
- For first-ever DB/OAuth users, automatically save an eligible Department from a shared link as their first private favorite and open the view without a picker or tour. Otherwise require Department selection before scoped loads. Always show search, wrap full names and use action labels without an explanatory paragraph.
- Startup paths that read dashboard config before a Flask request exists must pass `source="jsonfile"` explicitly in DB config mode.
- In ENG story subtask rows, keep desktop columns table-aligned and drop low-priority mobile cells instead of cramming every column into narrow cards.
- Place ENG story subtask controls after the story Last Update meta on desktop; do not use title-row chips or status-stack placement.
- Keep expanded ENG story subtask lists compact and visually quiet; constrain desktop width instead of stretching rows across the whole card.
- Map ENG subtask workflow statuses such as Analysis and Release to colored progress chips, and keep story meta rows vertically centered.
- Keep ENG Show only cards in one desktop row and tighten widths/gaps before allowing filter-card wrapping or floating dependency-pill spacing.
- In ENG Catch Up controls, align alerts, Show only stats, and Display toggles as one compact control stack; avoid distributed tile spacing.
- In ENG Catch Up controls, Killed belongs only in the Display inclusion toggles; never duplicate it as a Show only stat filter.
- Keep ENG header dependency pills in the detail row/right lane so they do not increase the story title/header row height.
- Subtask-toggle animations must target `.story-subtasks-panel`; task removal animations must target the full `.task-item`, not dependency metadata or the remove button alone.
- Product renames must include all user-visible product-name surfaces: README, docs, browser title, app header, auth/recovery screens, installer output, package description, matching tests, and generated frontend output when source changes.
- For Lead Times/stats panel UI changes, verify long lists with more than 30 open and completed epics, active inner-view overflow, load-more behavior, and a screenshot before reporting completion.
- For ENG filter/display visual changes, keep Display controls in the same compact card grammar as Show only, and verify selected/unselected states side by side against the user's screenshot before reporting completion.
- Treat Ad Hoc capacity, including business-as-usual work, as included Product capacity; configure it separately from `excludedCapacityEpics`.
- When the user names a Jira field like `X[Dropdown]` (e.g. "Project Track[Dropdown]"), treat it as an existing Jira custom field to fetch by id and render (map values to emoji/icons), not a label convention to invent; discover the real field id and beware duplicate-named fields — pick the one actually populated on the target issues.
- Config-reading field-id getters (`get_*_field_config`) invoked from no-request-context helpers like `fetch_epic_details_bulk` must catch `ConfigStorageError` and fall back to the default field id in DB mode. Run the FULL Python suite (incl. `test_initiative_extraction`, `test_codebase_structure_budgets`) as the baseline and before claiming done — focused per-task runs miss no-request-context regressions and structure-budget breaches; ratchet the budgets when these legacy entrypoints legitimately grow.
- New ENG dropdowns placed inside the animated `.filters-strip` need a `:has(.<hook> .sprint-dropdown-panel)` z-index lift mirroring `.view-selector:has(.sprint-dropdown-panel)`, or the panel renders under `.task-list`; a Playwright `click({ force: true })` masks this real layering bug, so prove dropdown options are clickable with a normal click.
- For screen-scoped onboarding, spotlight the real Board canvas across its collapsed rails and expanded Epic lane, capped to the collapsed-rail height; target Statistics at its real view selector rather than the full rendered panel.
- For any new filter bar/control, reuse existing control components and classes (`SegmentedControl` via its `eng-mode-control` class, `.stats-control-group` + its `shell.css` `label` typography, the established inline checkbox/toggle pattern) instead of hand-rolling a bespoke group; a new class for a control that already exists is a review-stop. Never reserve control width with a magic-number `min-width` or use `white-space: nowrap` that overflows its box (MRT020).
- Reusing a shared component FORBIDS overriding its layout: pass its documented class hook (e.g. `eng-mode-control` on `SegmentedControl`) and never add local CSS that changes its `display`/`flex-wrap`/`height` — that is reinvention wearing the component's name, and it breaks the single-row/fixed-height rendering (MRT021). Assert each reused control's shared class + single-row/fixed-height in Playwright.
- A reported UI bug is a class, not one instance: when the user points at a broken control, audit EVERY sibling control of the same kind on that surface and add an element-level assertion per control before claiming the surface fixed. Fixing only the reported instance and signing off "ready" is the MRT020→MRT021 recurrence.
- Filter-bar/layout "visual verification" = a screenshot AND element-level geometry assertions on the actual text-bearing elements (label `getBoundingClientRect().right` within its group and clear of the next control; `scrollWidth`/`clientWidth` clip checks). Never rely only on sibling container bounding boxes — they cannot see overflowing `nowrap` text and give false green. Look at the screenshot, don't trust the assertion alone (MRT020).
- Use one categorical color resolver (e.g. `resolveProjectTrackColor`) as the single source of an entity's color across every chart/section; never let an entity (e.g. `No track`) fall through to a hash-assigned new color in one view while it is fixed in another.
- For Jira status changes, make the displayed status pill/text the click target; do not add separate Change Status buttons unless explicitly requested.
- At session start, before the first commit, check `git branch --show-current`; if the branch is auto-generated or agent-branded (e.g. `claude/*`), rename it to `feature/`|`bugfix/`|`improvement/`|`docs/` + kebab-case summary (see docs/postmortem/MRT022-agent-branded-branch-names.md). For feature delivery, use `feature/<issue>-<summary>` even when the initial commit contains only design and implementation plans.
- Run `npm ci` in a fresh git worktree before `npm run build`; a build that resolves node_modules from an ancestor checkout embeds wrong relative paths in `dashboard.js.map` and breaks the reproducible build.
- `group.teamLabels` values are Jira epic labels for Future Planning epic matching and JQL `labels =` clauses, never team display names; resolve team names through the team catalog lookup (`teamNameLookup`/`resolveTeamName`) or task-derived `getTeamInfo(task).name`, and note `useTeamCatalogLifecycle` loads the catalog once at bootstrap as soon as a Sprint record exists (and again when the settings modal opens), not only when Settings opens.
- In ENG filter popovers, color the Status label itself instead of adding a separate dot; Project Track must always show Committed and Flexible even at zero, show the full admitted facet total independently of their option counts, and let both unchecked mean only untracked epics with `No Project Track` as the active filter state.
- Once the user explicitly resolves a security-policy tradeoff, implement that choice without reopening it unless new evidence materially changes the risk.
- Department group JSON export/import is selected-group scoped: export only the active group, and import settings into only that active group while preserving its id/name, sibling groups, and the shared default.
- In main ENG view filters, keep `.eng-mode-control` intrinsic-width, use the flexible gap after Teams for right alignment, and bottom-align it with the dropdown controls.
- Global heading rules also affect Jira-rendered description headings inside `.m-desc-body`; do not apply entrance animations to H1 elements.
- Keep localhost and CI runner assets under `runners/local/` and `runners/github/`; never mix them into application source, production startup, deployment images, or release packaging.
- Local runner lock acquisition must distinguish an unavailable lock path from contention, fall back to the system user temp directory when `/tmp` is unavailable, and succeed or fail after one report; never loop on the same missing or stale state.
- When the user explicitly excludes a gate document from an execution plan, do not read or modify that gate during the execution.
- Catch Up onboarding must never require cross-surface activation; keep Next enabled, let Next open field previews, and advance exactly once from the preview surface, a preview choice, the same field, or Next without mutating Jira.
- When a persisted shared mapping is complete but unverified, Settings must expose it as an unsaved re-verification state and call the owning verification endpoint even when its visible values are unchanged.
- When head-stamped migration drift affects multiple objects, stop piecemeal repairs: collect a schema-only inventory, diff it against a clean current head, reconcile the complete gap set in one forward revision, and verify exact schema parity plus affected ORM contracts.
- For missing-configuration guidance, prefer concise explanatory copy; do not add automatic Settings navigation, focus, or highlight animation unless the user explicitly confirms those interactions.
- In ENG Board, keep the Teams selector visible and disabled rather than hiding it; Board scope must not use the private Team selection.
- In ENG Board, Project Track/Delivery track is an Epic property; never derive it from child issues or conflate it with the child-derived Product/Tech Projects facet.
- In ENG, Product/Tech is a Jira-project classification inherited by issues through their Jira project; never derive it from issue type.
- In ENG Board data loading, separate Product and Tech Jira requests are acceptable; optimize completeness, pagination, and progressive rendering before combining them.
- ENG Board opens on Component when the user switches to it from another mode and Component is ready (restored and shared views keep their saved scope); selected-sprint mode reuses the already-loaded Catch Up snapshot and existing top Sprint selector; only its Board-active Component and All work options use the Board-owned Epic-first pipeline with complete paginated child hydration. Never add a Board-local sprint selector, button, or toggle.
- In ENG Board progressive loading, render columns and Epic cards first, update visibly provisional Story counts and status distribution as pages arrive, and unlock child-derived filters and export only after every child page completes.
- When reviewing a dirty implementation plan against origin, treat origin's recorded findings as baseline requirements and report whether the local changes close them; do not report those baseline findings as newly introduced regressions.
- For issue #137 live diagnostics, gather contextual data through the Python existing-endpoint collector; do not require users to create a synthetic Team-fallback-only Department to make the browser campaign runnable.
- For issue #137 contextual collector exercises, use the user-specified auth-mode environment profile; do not substitute a browser OAuth session unless the user requests it.
- When a request combines an implementation-plan deliverable with evidence-gated execution, resolve whether the gate controls plan authorship or only execution before omitting the plan or asking to override the gate.
- For issue #137 ENG Board All work, use one request-local load with no Board control DB or live server reprioritization; treat cancellation as bounded best-effort and gate rollout on completeness, resource ceilings, and measured speed rather than hard process termination.
- For strict ENG Board startup, keep capability unresolved until config bootstrap, pass scalar read budgets into the shared Jira retry helper, and expose Component and All work only as Board-active options in the existing top Sprint selector; verify Catch Up → Board opens Component with one `scope=component` request and no selected-sprint data request, and that picking the ordinary Sprint there reuses the loaded snapshot.
- ENG Board All work must union component-matched Epics with parents of department-team work across sprints, deduplicate them, and use each parent Epic's own status; team-only departments must remain selectable.
- When a requirement can mean either extending an existing control/data owner or introducing independent UI, state, or fetching, stop before implementation and ask the user to confirm the boundary; never choose the new architecture implicitly.

- Enable in-app load measurement by default when database storage is configured, preserve an explicit opt-out, and keep empty performance views free of unknown metrics and diagnostic walls of text.
- Evaluate measurement and scope gates from existing app DB rows before requesting new collection; apply unresolved runtime and release gates only to their dependent tasks, preserving independent development work.
- Never bypass the section 10 publication transaction gate; validate history, scope, remote head, rendered PR body, and CI as one unit before reporting success (MRT025).
- Commit a postmortem for active work on the related task branch; do not create a separate postmortem/docs branch unless the operator explicitly requests one.
- In ENG planning-leaf displays (Legacy Stories and new-model Epics), render a null Jira Story Points value as `0 SP` while preserving null internally until the user saves a number.
- In ENG Catch Up and Planning, do not add Delivery Owner to Epic metadata (the one exception is the optional, hidden-by-default Epic-row Delivery Owner column of the Planning Table, #336); Story Points editing must reuse the inline SP slot as an input with Enter to save and Escape to cancel, with no Save/Cancel buttons or popup in List or Table, preserve inherited typography, and keep a 23px minimum input width.
- Missing-Story-Points alert links must reveal and highlight the Story on the ENG dashboard and focus its inline Story Points input in edit mode instead of navigating directly to Jira.
- Preserve sprint startup as cache-first: persist the saved sprint label for display, reuse a valid server catalog under its storage-mode ownership contract, and keep all ENG Jira work plus the Sprint selector blocked until a non-empty cached or live Jira catalog validates the selection; select the current sprint when no saved selection is valid.
- For Jira Board Sprint pagination, accept a positive reported `maxResults` even when Jira caps it below the request; advance by received rows and verify authenticated cold startup before declaring a catalog migration ready.
- Size every paged Jira GET by its continuation request, not its first one: `nextPageToken` scales with the JQL (measured 1.35x-1.5x of its length), so use `paged_search_bytes`, never a flat byte reserve. Batch ENG Board Component discovery under that budget, never concatenate the full Department Component catalog into one JQL, and never lengthen a query to filter rows the code already discards (MRT031).
- When an authenticated localhost dashboard is already open, reproduce reported UI regressions and verify the fix in that browser before reporting completion.
- Treat workspace as the shared Jira site/domain identity within the configured environment; persist Sprint catalogs, per-Sprint Team membership, and Team name directories by workspace, never by refreshing user, OAuth connection, or token version.
- When replacing an ENG alert data source, preserve the existing alert producer as a fallback until the replacement succeeds for the same scope; never remove a working alert solely because a broader endpoint was added.
- In ENG alert panels, new categories must reuse the existing `.alert-story` title/note/dismiss composition and visual styles; native button semantics must neutralize the global button surface, and no secondary row action may be added unless explicitly requested.
- ENG alert navigation that promises to reveal a filtered target must clear to a truly neutral facet state, not the normal default-hidden state, and must be tested with that hidden option present in scope.
- Team-catalog readers must unwrap the persisted `{catalog, meta}` envelope and normalize the inner `catalog`; never pass the envelope to a flat Team-map normalizer or display a Team id as its name.
- ENG epic-header layout rules must preserve the complete shared `.task-status` presentation—geometry, typography, border, and colors; never add header-specific status-pill restyling.
- When the user names an existing component as the visual reference, change the compared elements to match that reference; do not restyle the reference component unless explicitly requested.
- Transparent and icon buttons must retain readable settled hover contrast and their existing typography resets; verify actual controls in Playwright when changing the global foundation or bespoke overrides.
- Verify a glyph or emoji centred in a hover frame by measuring its painted ink (absolute pixel clip) in headed Chromium at 2x; the Playwright fixture stubs web fonts, so set the emoji in an emoji font stack rather than tuning padding to one font's measurement. Do not run Firefox or WebKit for this check unless explicitly requested.
- For Project Track Team mode (#262), hide duplicate totals when the header scope contains one Team and split each track's Story Points by each Story's own status (Department `board.columns` order and colours, Board ownership rule, default To Do/In Progress/Done); keep Project Track inherited from the Epic, use the Start–End range, count all non-Killed work, and show column names only in the hover readout without "left"/remaining values, legend panes, or click actions.
- Ground Stats UI proposals in the existing header Sprint/Teams controls, chart interactions, source, and repository screenshots; explain outside-range choices with a concrete chart-range/global-Sprint-selector example, and do not introduce a duplicate team picker or access Firefox for this work.
- Preserve chart bar/strip geometry, semantic fills and readable in-app readouts when changing button hover; verify actual charts without altering unrelated controls.
- Build UI mockups from verbatim repository CSS (tokens, fonts, sizes, grid columns, breakpoints) and existing DOM classes; do not approximate styling or add dark modes the app lacks.
- Keep Planning spreadsheet columns and cell padding compact without stretching a short table; widen only the spreadsheet region and preserve the header, capacity panel, and filters at their original width.
- Manage Planning review columns from the header: a persistent corner "+" (Add column and Show hidden), a pointer-only hover boundary "+" that inserts at that position (persisted as a native-column anchor, so every Sprint places the column alike), and a per-column chevron menu that does not repeat the column name or a usage hint; do not add toolbar "+ Column"/"Columns" buttons (`docs/plans/DONE-planning-review-table-chrome-217.md`).
- Planning spreadsheet statuses must use StatusPill with getIssueStatusClassName in both passive and OAuth editing profiles; verify the actual editor controls in geometry tests.

- Planning spreadsheet metadata belongs in explicit columns, with parent Epic summary linked to Jira for Stories and totals pinned inside the viewport; do not hide it behind a Fields menu.

- In Planning tables, truncate Summary and Teams in scope to bounded single lines with full-text hover/focus readouts; keep the in-cell Summary editor wrapping and retain requirement indicators.

- Open the Planning Add column popover and column menus anchored to their header cell; opening one must not move the table or other page content.

- In Planning Sprint review, share column definitions and values per workspace + Department group and column order/optional visibility per workspace/group/Sprint/row kind (a Sprint without its own view inherits the nearest earlier by numeric Sprint id, whole row, and its first layout save freezes it); allow custom columns between Jira columns, keep Key/Summary pinned, save layout drafts through Save review, and default optional Component/Project/Capacity/Project Track columns to hidden unless saved visibility explicitly overrides it.

- Edit Planning table Summary directly inside its cell with Enter/blur save and Escape cancel; never open a Summary popup with large Save/Cancel controls.

- Keep Planning Capacity chips readable on hover and keyboard focus; preserve selected fills and verify real Included/Excluded classes in browser checks.

- In Planning Table, retain readiness-only Epics and show one awaiting-creation placeholder per uncovered Team; Story status/priority filters must not hide these placeholders, and placeholders must never be selectable or editable.

- Start the Planning Table sticky overview compact for every Team scope, including All Teams, with Show/Hide capacity details as a direct overview button; collapsed mode keeps controls, counts and capacity warnings, and graphs show only on Show capacity details, with graph labels and target markers above hovered fills; expansion must preserve selection and mounted editors.

- In Planning table headers, reset inherited global button margins on sort buttons and drag handles; keep custom and Story Points inputs compact and vertically centered within the existing Epic row height, with fixed focus geometry and no inherited focus shadow instead of padding every column to text-field width.

- Planning is the Table only: a saved or linked List opens Table and no layout preference is stored (#323); the Epics/Stories view the user chose survives a data reload (Refresh, Sprint switch) through the session-memory `rememberPlanningRowMode`, while a page reload starts from the default or a link; keep Table chrome minimal: Epics/Stories in the Filters row, Save and Discard only while the review is dirty, no options menu or persistent instructional text (the dismissible inherited-view hint is the one recorded exception, as a private per-viewer preference), and the app-header Refresh also reloads the review; Planned Teams Effort is a collapsed strip in Table view, and the Accepted column (selected Story Points) carries its accepted numbers inside the table.

- Clear Planning column-layout drafts only after the Sprint's view response confirms their exact order and visibility; missing layout acknowledgement must preserve the draft as unconfirmed.

- In Planning tables, align numeric headers, values, editors and totals right; align text columns left.

- Planning tables must use document vertical scrolling and retain only horizontal table scrolling; dock headers below the measured controls stack and synchronize headers/totals with the body rather than creating a second vertical scroller. Keep reading-position handling in this shared table/container path and verify it for both Epic and Story rows.

- Automatic background refreshes must preserve loaded content, drafts, selection, expansion, focus and reading position; defer around user edits and keep held data on failure instead of raising manual loading or error UI.

- Keyboard-only accessibility is deprioritized: park findings in `docs/TODO.md` (Deferred) instead of building them; touch, tap and mobile are not supported either (decision 2026-12-02): do not build, size or test controls for finger input, and a pointer-only action such as a drag is acceptable. This supersedes earlier touch/tap wording in this file.

- Every ENG status pill, in every view, writes only its own issue key; never let the Planning selection or any default selection widen a status write.

- When using live data from the running app, keep it read-only and transient: prefer numbers-only probes, never save or publish screenshots of it (delete any taken), keep only obfuscated aggregates, and let the user sign in themselves.

- Board card activation (`.ecard-open`) must delegate hover feedback to `.ecard`; keep the inner trigger transparent and preserve its keyboard focus outline.

- Create Board columns with `insertColumnBeforeTerminal`; appending makes the new column the fixed terminal column and prevents reordering.

- Hover paint must follow an icon button’s visible border shape; use circular paint only for unframed icons or genuinely circular borders, and verify the shape in mounted tests.

- Settings section tabs (`group-modal-tab`) use underline-only hover; preserve the selected accent underline and existing focus outline instead of applying boxed button shading/rings.

- Planning table sort headings (`planning-review-heading`) highlight their whole header cell on hover (8% overlay tint on the `th`); never frame the heading text with the button ring or pad it into the grip lane.

- Fetch `origin/main` before creating independent issue branches, start from that explicit ref, and verify zero inherited commits before editing; never carry another issue's commits or uncommitted changes.
- When a plan lists an unanswered layout "default" that differs from the operator-approved mockup's default variant, implement the mockup variant and compare the rendered screenshot against the mockup image before reporting; the Board Epic status chip belongs after the `n of m stories` text, never between the bar and the count (#271).

- Select existing inline person-field text on opening; typing shows only query matches (no Me fallback), and an explicit pointer/keyboard highlight survives refreshed results until the next input change.

- Before asking to accept baseline test failures, explain each failure's cause, user impact, reproducibility and proposed remedy; do not treat pre-existing failures as automatically acceptable.
- Use the existing copy icon confirmation for clipboard success; reserve recovery-warning banners for recovery and style feedback actions with existing compact controls.
- Never use port 5050 from a worktree: it belongs to the main checkout's server and the OAuth redirect. Run a worktree server on another port (e.g. `--server_port 5051`) and never stop or replace a server that is not yours.

- Keep instance-specific GTM exports, resource IDs, workspace metadata and validation captures out of tracked analytics handoffs; store them only in ignored scratch or a private operator handoff.
- Use `localhost` for local browser and analytics validation URLs.

- Treat a Department group id as the storage key for its review columns, values and views: the server never gates review reads or writes on group visibility preferences (the UI cannot select a hidden group as the review scope, since `activeGroup` derives from visible groups), `groupId` is validated against the shared catalog on PATCH only and is never authority, and a group re-created with a deleted group's id reattaches the old data (archiving is the recovery); say so in any UI or doc that creates or deletes groups.
- Derived Epic/Story review columns are computed in the client from loaded cells and are never stored, editable or sent; only a Story number column with a sum total rolls up, every Epic column shows down, a rollup is blank until all its Stories are loaded, and nothing reads or writes through the derived id (anchors and layout saves use native ids; `nativeAnchorFor`).
- Derived-column markers keep the header at 32px and the heading edge delta at 0: a zero-height inline-block with an absolute 24x24 hit area, before the name on numeric columns and after it on text columns, one focusable copy only (the docked copy is `aria-hidden`), verified with `elementFromPoint` and painted-ink checks rather than `boundingBox`; shared readouts gain behavior only behind an opt-in mode.
- Re-verify sticky and docked-header offsets and reading position with the inherited-view hint row both present and dismissed (WebKit has no scroll anchoring, so the hint's appearance must compensate); never change sticky offsets or z-index otherwise (MRT009).
- Planning review Archive is group-wide for every Sprint and user, is not restorable from the UI and still counts toward the 240-column group cap; its confirmation copy must say so, and Hide stays per Sprint view.
- A file registered in `scripts/extraction_lint/owner_budgets.json` needs no ledger edit unless it exceeds its `lineCeiling` (the dashboard exact, owner modules with 10% headroom rounded up to the next ten lines, `jira_server.py` in `tests/test_codebase_structure_budgets.py` the same); when you must raise a ceiling, raise only that file's `lineCeiling`, and register a new owner module with `ceil(lines * 1.10 / 10) * 10`. Editing a reviewed hook reopens its `sourceDigest` (the hook's own source): re-review and re-stamp only that interface. Run `tests.test_codebase_structure_budgets`; never golf unrelated lines to hold a ceiling, and note that no CI runs the lint.
- When a task grows a file registered in `scripts/extraction_lint/owner_budgets.json`, re-sync that file's ceiling, aggregates, `unresolved` inventory and `sourceDigest` deliberately in the same commit and run `tests.test_codebase_structure_budgets`; never golf unrelated lines to hold a ceiling, and note that no CI runs the lint.
- The header and shell must not move when the view mode or search focus changes: keep the scrollbar gutter reserved on `html` in every mode (`shared/shell.css`), keep a hidden control's slot when a mode hides a header control, and let the focused search widen over free space with a negative margin instead of reflowing the title block; the ENG/EPM switch left of it is not free space, so it slides left by the same margin and below 1060px the field keeps its width (#309); `eng_group_board_view.spec.js` compares every mode and idle against focused, with and without the switch (`epmEnabled`), and a new mode-specific header control needs a slot there.
- In ENG alert groups, the group's count text (`alert-team-count`) is the only copy-link control and the category chip is the only Jira link; never add a parallel share icon or per-Team Jira link, and show no hover-only affordance (tap must work).
- Resolve local runner overrides before reading app DB rows; Home read probes use the requested Basic profile's Home site/scope, and retired GATE-05 is historical context only.
- Use DB-backed OAuth as the sole application auth mode; do not add or preserve Basic/API-token or local-file OAuth compatibility, and never import unverifiable browser selections into shared plans.
- Treat dashboard planning sprints as quarters (`YYYYQn`); inspect the sprint catalog before asking whether a sprint means a team iteration.
- In Admin, keep Project config, Capacity, Priority weights, Access and Performance at the workspace level; only Project config contains the Department-style left configuration list, with Scope, Source and Field mapping tabs inside the selected configuration’s right panel.
- Render existing Settings components directly in mockups; never replace Source or Field mapping with handwritten cards, selects or previews.
- Use Jira issue-type names in migration settings, documentation and questions; do not replace them with process-specific labels.
- Naming rule for the 2027 structure: from 2027, in the DELIVERY model, a Story is called an Epic, an Epic an Initiative and an Initiative an Objective; legacy surfaces keep the old names until the migration ships, and no repo-wide rename sweep is made. Preserve existing calculations and shift Jira entities one level up the same way; roll up each Initiative from its Epics’ Story Points instead of introducing new effort formulas; Department team-label matching moves to Initiatives, but alerts require explicit per-category dispositions: only Stories Required shifts directly, and absent Initiative Sprint or optional Team must not become a hygiene error.
- Create every new worktree and task branch from freshly fetched `origin/main`, never local `main` or the current `HEAD`; verify the starting SHA matches `origin/main` before editing, and name feature branches for the requested capability even when the first commit contains only its spec or plan.
- For UI mockups, render the branch's existing components and styles with synthetic data and capture browser screenshots; preserve the existing table layout and do not substitute generated images or a redesign. In Planning, retain Select All and Clear Selection, explain scope through tooltips/accessibility descriptions, and show counts separately.
- Do not add hover readouts that repeat what an expandable panel already shows; keep the compact Planning summary as plain text.
- Keep Team-card capacity editing and reconciliation in the existing card hover rail without growing the card; show UI changes with screenshots.

- Keep DELIVERY Allocation values and Product/Tech mappings in shared Department settings; Legacy Component scope shows Epics and DELIVERY Allocation scope shows Initiatives under distinct scope tokens.

- When asked to remove selector status labels, preserve all existing choices; verify requested Component/Allocation switching end to end before reporting it as working.
- Support and verify desktop laptop and wide-screen layouts only. Retire mobile-only cases and phases, including `JEP_TEST_MOBILE` runs, while preserving desktop and unique functional coverage.

- Apply section 10 to reuse full verification after documentation-only changes, including `AGENTS.md` edits on a code branch. Record the actual elapsed time and stage verdicts of the passing run.

- For Chromium runtime work, optimize suite launch and shared fixture lifetimes before tuning individual test waits; keep browser contexts and mutable case data isolated.

- Before running a backend/Chromium overlap pilot, record operator approval and name the driver that holds the shared verification lease through child cleanup.

- Exclude retired GATE-05 (Home project writes) from startup gate checks; do not request a disposable project or probe PASS to reopen it.
- Never reuse a glyph a row already carries for another control; give a new row control a distinct glyph (the Catch Up related-item control is a delivery truck because the key already has the copy-link icon).
- A closed Legacy item related to an open DELIVERY item is never closed work: in Lead Times and every Statistics view it continues in the DELIVERY item, and when several DELIVERY items are related it is held back as open until one Relates link is kept.
- Every warning, tint, badge or hover readout must lead to the next action (open the children, edit in place, create the item in Jira); never ship a signal that only says what is wrong, and never flag a read-only rollup as an error the user cannot fix there (a rollup row points to the level where the value is set).
- Run `make verify-fast` before the expensive gate for code pushes and PRs, including scoped verification. Reuse it for unchanged inputs. When image references or registries change, also confirm both base tags and the pinned PostgreSQL digest resolve at the CI registry. Keep full verification requirements in force unless the operator scopes them.
- Check GitHub Actions on the published head for early failures. Read the failed step and log before retrying. Retry only failed jobs once for a confirmed transient infrastructure error, then report a repeat with the log link. Fix deterministic failures at their source and add the relevant quick contract to `make verify-fast` when it can catch the regression.

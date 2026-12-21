# Stack Update, Clean-up And Refresh Plan

> **Status:** Done locally on 2026-12-21 for [#397](https://github.com/Juce-me/jira-execution-planner/issues/397) on `improvement/397-runtime-upgrade`, initially tested at `40d49f16b4ae464628bbee14a71dce40ea53aa57`. Publication and hosted CI remain open in [TODO](../TODO.md).

## Outcome

[PR #362](https://github.com/Juce-me/jira-execution-planner/pull/362) merged the plan and layer A at `d749d167`. The two npm manifests and requirements were unchanged from that merge through baseline `be87f0f24396689e31fa553a9aa2b92bb1c13195`. Layer C changed only the Node engine in those manifests. React 19.2.9, esbuild 0.27.2 and Playwright 1.59.1 remain pinned. No application dependency was added.

| Layer | Revision | Disposition |
| --- | --- | --- |
| A | [PR #362](https://github.com/Juce-me/jira-execution-planner/pull/362) | Delivered. Node 20 verification passed in 2,309 s per the PR. |
| B | — | Deferred. No behavior-changing package major was approved. |
| C | `40d49f16` | Delivered locally. Node 26, Python minimum 3.11, CI 3.11 and 3.13, container Python 3.11. The browser upgrade is deferred to keep the runtime comparison on the same Chromium build. |
| D | — | Unnecessary for this change. C replaced the old pins and guards. No separate orphan was established or removed. |

Both clean revisions passed `make verify-fast` (47 and 48 checks) and `make verify` on Python 3.13.7 with disposable PostgreSQL 18.7 and desktop Chromium. Times below are seconds.

| Revision | Node | Build | Backend | Frontend unit | Chromium | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `be87f0f2` | 20.20.2 | 2.663 | 1160.023 | 20.812 | 1468.417 | 2652.241 |
| `40d49f16` | 26.14.0 | 1.720 | 1067.500 | 16.360 | 1319.573 | 2405.382 |

- Clean `npm ci` passed on both versions. The new pin check failed against 20 and passed on 26. All 18 non-map outputs matched after normalizing the build ID derived from both manifests. Both release zips had 383 entries, with only the lazy manifest filename changing.
- A fresh Python 3.13 environment passed installation and `pip check`. Both CI-registry Docker builds passed (24.093 s and 11.745 s). Python 3.11 passed `pip check` in both images. Both base tags and the CI PostgreSQL 16 digest resolved.
- Each revision passed startup preflight on Flask and Gunicorn using synthetic OAuth configuration. Fresh PostgreSQL 16 migrations reached `20261218_0025` and container schema dumps matched after removing dump restriction tokens. Container health returned 200. Both servers returned 401 `auth_required` at `/api/test`. Each signed-out Chromium landing made two requests, zero API requests and no console errors. No live sign-in was attempted.

### Review fixes and final verification

On 2026-12-21 the local runner gained a Python version check before lock takeover and Docker access. Source installation checks Node 26 and stops on npm errors. Both verification entry points reject prereleases. The upgrade instructions cover existing Python 3.10 environments and lockfile changes.

The reviewed patch on `60749363` passed 49 quick checks and 85 focused tests. Two backend subprocess timeouts passed individually. A complete `make verify ARGS="--backend-workers 2"` rerun passed in 2,791.375 s with unchanged test timeouts and coverage. Build took 2.461 s, backend 1,338.979 s, frontend unit 23.893 s and Chromium 1,425.883 s.

## Current Accuracy

Use Node 26 for `make verify`. The original December 2 inventory, commands, candidate versions and task sequence below are historical. Hosted CI and its PostgreSQL parity job have no local verdict.

## Original proposal

**Goal:** Bring the toolchain and dependencies current in reviewable layers (patch/minor, approved majors, runtimes, clean-up) without changing application behavior.

**Architecture:** One PR per layer, no mixed PRs. Each PR runs the full delivery gate on the exact proposed head under the Node version named in that layer, records the before/after measurements defined below, and publishes only after the section 10 publication transaction and explicit operator confirmation.

**Tech Stack:** Node 20 (current pin), esbuild, React 19, Playwright; Python 3.10+/Flask/SQLAlchemy/Alembic/psycopg; PostgreSQL 16 in CI and the local runner image.

## Global constraints

- Branch from freshly fetched `origin/main`; verify the starting SHA equals `origin/main` and zero commits are inherited. Use `improvement/` or `docs/` names. No worktree unless asked (this plan's branch, `improvement/stack-update-cleanup-refresh`, was authored in the session's pre-created worktree).
- Never commit `frontend/dist`. No attribution trailers, no agent branding, no absolute local paths or personal data. Commit with the repo's noreply identity through one-shot `-c` flags (merges too).
- Local and CI runner assets stay separate under `runners/local` and `runners/github`.
- Preserve architecture constraints and public contracts: `backend/security/CONFIGURATION_OWNERSHIP.md`, migration paths (MRT024), startup and build paths (MRT007, MRT010, MRT031). Review these postmortems before each layer.
- Use throwaway databases only; never run migrations against the operator's local database.
- No new dependency and no behavior-changing major without the operator's decision. Ontology: no mapped concept changes. Analytics: no user-visible change, so no event needed.
- Wait for explicit operator confirmation before each push.

## PR sequence and plan lifecycle

The plan landed with layer A in [PR #362](https://github.com/Juce-me/jira-execution-planner/pull/362). See the outcome above for the final disposition of each layer.

## Which Node runs `make verify`

`make verify` and the isolated backend runner reject any other Node, so the version is part of every layer:

| Stage | Command | Node |
| --- | --- | --- |
| Today and layers a, b | `fnm exec --using=20 make verify` | 20 |
| After layer c adopts Node N | `fnm exec --using=N make verify` | N |

After layer c merges, the documented command is `fnm exec --using=N make verify`; `--using=20` stops working by design. `result.json` records the Node version, so the Node a run proves is the one it names.

Layer c changes every pin in one PR. Node pins (verified): `package.json` `engines`; `.nvmrc`; `Dockerfile` (`FROM node:20-bookworm-slim`); `node-version` in `.github/workflows/release-latest.yml` and `.github/workflows/verify-frontend-build.yml` (the only two workflows that set it; `verify-container.yml` gets Node through the Dockerfile); the guards `scripts/verify_tests.py` (docstring line 4, check at 125, message at 126) and `tests/run_isolated_runtime_tests.py` (messages at 288/295, regex at 294, `--node` help at 494); the guard's test `tests/test_isolated_runtime_runner.py:585`; `scripts/install.sh:21`; wording in `AGENTS.md` (lines 92, 155), `README.md`, `INSTALL.md` and `tests/README.md` (lines 58-76, `fnm exec --using 20`). Verification of the sweep: `rg -n "20\.x|node:20|using[= ]20|v20|Node 20|node-version: 20"` returns only historical postmortems and `DONE-*` plans.

Python pins (if decision 2 is approved): `requires-python` in `pyproject.toml`; the CI matrix in `verify-frontend-build.yml`; `python-version` in `release-latest.yml` and `verify-postgresql.yml`; `Dockerfile` (`python:3.11-slim`); `scripts/check_startup_preflight.py:58`; the tests that assert them, `tests/test_project_packaging.py:12` and `tests/test_env_config_docs.py:47-48`; wording in `README.md` (72, 118), `INSTALL.md:11`, `AGENTS.md:154`. PostgreSQL pins (only if changed): `runners/local/compose.yaml:5`, `.github/workflows/verify-postgresql.yml`, and `tests/test_postgresql_runner_contract.py`.

## Current state

Baseline (unmodified head, Node 20.20.0, Python 3.14.10, PostgreSQL 18.6): build passed in 2.3 s; backend passed (3810 tests, 2129 s); frontend unit passed (3836 tests, 69 s); Chromium failed 5 of 2363 run (2358 passed, 33 skipped, 1833 s). The run was contended: another full verify from a different checkout was running on the same machine. Each of the five passes when rerun alone on the same head and Node:

| Failure | Cause | Alone |
| --- | --- | --- |
| `codebase_structure_smoke` Lead Times closed modes | assertion timed out under load | passes (2.0 s) |
| `db_oauth_lifecycle` rejected callback | fixture startup exceeded 90 s | passes |
| `eng_board_measurement_runner` CSP runner | fixture setup exceeded 120 s | passes |
| `eng_board_stream` real Flask stream | fixture startup exceeded 90 s | passes |
| `global_auth_lock` queued claim | navigation race during `page.evaluate` | passes (1.7 s) |

User impact: none observed; these are test-fixture and timing failures with no product behavior change. Reproducibility: they appeared only in the contended full run. Remedy: run each layer's gate on an idle machine (`pgrep -fl verify_tests.py` returns nothing first). Section 4 requires every stage to pass for publication, so a layer with a failing stage is not publishable unless you accept rerun-alone evidence for it (Decision 6); the plan does not decide that.

Refresh result: clean `npm ci` (9 packages, 0 vulnerabilities); fresh `.venv` from `requirements.txt` plus `pip install -e .`; two consecutive `npm run build` runs produce byte-identical output (34 files), and preflight reports `frontend_build: PASS`. No stale-build warning.

### npm (lockfile v3; `package.json` uses carets, the lockfile pins exact versions)

| Item | Current | Latest | Ladder | Risk |
| --- | --- | --- | --- | --- |
| react, react-dom | 19.2.4 | 19.3.1 | a (minor) | Move together. Bundled into the single large app; check TDZ-style startup errors (MRT007). Changelog read pending (A1). |
| esbuild | 0.27.2 | 0.27.7 | a (patch) | Bundler output feeds the whole app. |
| esbuild | 0.27.x | 0.28.2 | b (0.x minor) | Can change bundling/minification semantics; separate PR. |
| @playwright/test | 1.59.1 | 1.65.2 | a (minor) | Requires Node >= 20. Can need a different Chromium build, which moves the revision every geometry and glyph assertion was baselined on; the browser download needs your approval. No CI job runs `tests/ui`, so this bump has no CI protection. |

### Python (`requirements.txt`, exact pins; none has a known vulnerability at its pin, per OSV on 2026-12-02)

| Item | Current | Latest | Ladder | Risk |
| --- | --- | --- | --- | --- |
| flask / werkzeug / urllib3 / openpyxl | 3.1.3 / 3.1.9 / 2.8.0 / 3.1.5 | same | none | already latest |
| flask-cors | 6.0.2 | 6.0.5 | a | CORS behavior; security header tests cover it |
| requests | 2.33.0 | 2.34.2 | a | requires Python >= 3.10; Jira paging and `paged_search_bytes` tests (MRT031) |
| python-dotenv | 1.2.2 | 1.2.4 | a | requires Python >= 3.10; startup config path |
| google-auth | 2.56.2 | 2.63.2 | a | requires Python >= 3.10; GA4 tooling only |
| cryptography | 50.0.0 | 50.0.2 (51.0.0 exists) | a / b | token encryption; 51 is a major, decision |
| SQLAlchemy | 2.0.44 | 2.0.58 (2.1.9 exists) | a / b | 2.1 requires Python >= 3.11; decision |
| alembic | 1.14.0 | 1.20.1 | a, own commit | six minors; migrations and MRT024 |
| psycopg[binary] | 3.2.13 | 3.3.9 | a, own commit | connection and lock paths (advisory locks, row locks) |
| gunicorn | 23.0.0 | 27.0.1 | b | four majors; no concrete benefit identified, hold |

Changelog risk for the layer-a items is a gate, not an assumption: task A1 records, per package, the release notes read and the behaviors that touch this repository, before any pin changes. Where notes are not found the item stays out of the PR. No dependabot or renovate config exists, so nothing automatic competes.

### Runtimes (end-of-life per endoflife.date on 2026-12-02; re-verify at C1)

| Runtime | In repo | Status |
| --- | --- | --- |
| Node 20 | engines, `.nvmrc`, Dockerfile, CI | **End of life since 2026-04-30** |
| Python 3.10 | `requires-python`, CI matrix | **End of life since 2026-10-01** |
| Python 3.11 | CI release/PostgreSQL, Dockerfile | supported to 2027-10-31 |
| PostgreSQL 16 | CI service image, local runner image | supported to 2028-11-09 |
| local `.venv` | Python 3.14.10 | differs from CI and Docker (3.11); 3.10 and 3.11 are not installed locally |

### Node candidate matrix

| Candidate | Support | End of life | esbuild / Playwright | Measured here |
| --- | --- | --- | --- | --- |
| 20 (current) | end of life | 2026-04-30 | ok / ok (>= 20) | full baseline above |
| 22 | maintenance LTS | 2027-04-30 | ok / ok | not measured: not installed; installing downloads a Node binary and needs your approval |
| 24 | maintenance LTS | 2028-04-30 | ok / ok | not measured: same |
| 26 | active LTS since 2026-10-28 | 2029-04-30 | ok (engines >= 18 and >= 20) | system 26.13.0: build output byte-identical to Node 20 (34 files); frontend unit 3836/3836 passed in 25 s (Node 20: 69 s, contended). Same `MODULE_TYPELESS_PACKAGE_JSON` warning as Node 20 (unrelated, report only). Backend and Chromium stages not run: both runners hard-reject non-20 Node. |

Changes for any candidate: the pin list above, plus `release-latest.yml` builds the shipped `frontend/dist` with this Node (identical dist output on 26 is the evidence the artifact would not change). Before C2, confirm the candidate image exists (`docker manifest inspect node:N-bookworm-slim`).

## Decisions for the operator

1. **Node target. Decided 2026-12-02: 26** (layer c still lands only if its full gate passes on 26; the fallback to 24 needs a new decision; layers a and b stay on 20 until layer c merges). Original recommendation: leave Node 20 (end of life) in layer c, target 26 if the full gate passes on 26, otherwise 24 after recording the cause of the failure. 26 is active LTS to 2029 and its dist output is already identical. Evidence for the decision is the C1 run on the exact layer-c head; an uncommitted guard relaxation may be used only as an exploratory probe and is never the evidence.
2. **Python. Decided 2026-12-02: as recommended, in layer c; CI matrix 3.11 and 3.13** (layer a changes no Python pin). Recommendation: raise `requires-python` to `>=3.11`, drop 3.10 from the matrix, keep CI and Docker on 3.11, and rebuild the local `.venv` on the CI Python. Needs a decision because it changes who can install the app. Decide this before layer a is published: until then layer a is verified on 3.10 and 3.11 as described under "Shared verification".
3. **Majors that change behavior. Decided 2026-12-02: none now; each needs a concrete justification first.** Items: esbuild 0.28, cryptography 51, SQLAlchemy 2.1, gunicorn 27, and any Flask/werkzeug/alembic/psycopg/React major. Recommendation: none now without a concrete benefit; revisit cryptography 51 and gunicorn only with a reason from the release notes.
4. **PostgreSQL. Decided 2026-12-02: stay on 16.** CI and the local runner pin 16 (supported to 2028-11); local verification uses 18. Recommendation: leave CI at 16; evaluate 17/18 separately.
5. **New dependencies. Decided 2026-12-02: none.** none planned; any addition needs approval.
6. **Test-flake acceptance. Decided 2026-12-02: a failed test is accepted only if it passes rerun alone, with the rerun result recorded in the PR notes; a test that also fails alone blocks the gate.** Superseded recommendation below. Whether a layer may publish with load-flake failures that pass alone (see baseline table). Recommendation: no; require a full green `make verify` on an idle machine, rerunning a failed stage in full.
7. **Downloads. Decided 2026-12-02: the Playwright Chromium build is approved; state its filename, source and size before downloading; nothing else.** Chromium for Playwright 1.65.2 and any Node binary you want measured; state size and source when asked.

## Shared verification (every PR)

Run on the exact proposed head; record the command and result. Node per the table above. Check the machine first: `pgrep -fl verify_tests.py` must print nothing.

- Full gate: `fnm exec --using=20 make verify`.
- Structure and learnings: `.venv/bin/python -m unittest tests.test_codebase_structure_budgets tests.test_agents_md_learnings`; `git status --short` shows no `frontend/dist`.
- **Measurements, baseline taken on unmodified `origin/main` before each layer with the same Node and a fresh `npm ci`, compared after:** per-file sizes and gzip sizes of `frontend/dist/dashboard.js`, `dashboard.css` and the chunk total (`*.map` compared separately for absolute-path leaks and excluded from byte comparison); file count (34); `time npm run build`; cold start time (server launch to first `/api/test` 200) and the initial dashboard request count read from the browser network log. Dist comparison is attributable per package: build once per commit, so react-only and esbuild-only effects are separate, and an esbuild-only commit must show an identical bundle apart from the version banner or list each difference. Numbers go in PR notes only.
- **Server start (worktree port 5051, never 5050):** confirm the port is free; start `.venv/bin/python jira_server.py --server_port 5051` with stderr captured under `tmp/`; poll `/api/test` up to 30 times; assert no Python warning before the Flask banner; kill only that PID. The browser check is limited to the unauthenticated landing or recovery screen (console free of errors); the app needs DB/OAuth sign-in, and the operator signs in for anything deeper. No screenshots of live data are saved.
- **Container:** `docker build -t jira-execution-planner:test .`, then start it against a disposable PostgreSQL container on a private Docker network with `RUN_DB_MIGRATIONS=true`, published on 5051, and check `/health` and `/api/test`. This also exercises gunicorn and the Python 3.11 runtime.
- **CI Python coverage:** the local `.venv` is 3.14 and 3.10/3.11 are not installed. Until decision 2 drops 3.10, run `docker run --rm python:3.10-slim` and `python:3.11-slim` containers that `pip install -r requirements.txt && pip install -e . && pip check` and `python scripts/check_startup_preflight.py` (proves resolution and import, not the suite); the CI jobs are the suite verdict on those interpreters and must be green after publication.
- **PostgreSQL gate:** `runners/github/run-postgresql-tests.sh` refuses to run unless `GITHUB_ACTIONS=true` and both URLs equal exactly `postgresql+psycopg://jep:jep@127.0.0.1:5432/jep_ci`, it calls bare `python`, and it migrates whatever listens on 5432. Local use therefore needs: a throwaway container from the workflow's pinned `postgres:16-alpine` image publishing `127.0.0.1:5432` with user/password `jep` and database `jep_ci`, nothing else listening on 5432 (the operator has had a second PostgreSQL there), `.venv/bin` first on PATH, and `GITHUB_ACTIONS=true` exported for that one command. Otherwise the `verify-postgresql` CI job is the proof, and layers a and b are not called verified until it is green. The concurrency proofs (`tests.test_token_refresh_race`, `test_user_view_config_concurrency`, `test_sprint_review_postgresql`) live only in this script.
- **Release zip:** run the zip steps of `release-latest.yml` locally (build, copy list, `test -f frontend/dist/dashboard.js`, `zip`), list contents and compare against a zip produced the same way from unmodified `origin/main`. Run it for layer a, every esbuild bump, and layer c.
- Publication per `AGENTS.md` section 10, steps 1-7: fetch the base; record base and head SHAs; run `git status --short`, `git log --oneline origin/<base>..HEAD` and `git diff --name-status origin/<base>...HEAD` and compare against the layer's allowed files below; run the full gate at that head; send the PR body through stdin with `gh pr create --body-file -`; then prove remote head equals local, read back the rendered body, check the remote changed-file list and commit count, and report the real CI state. The first CI run after a lockfile change has a cold npm/pip cache and is slow.

## Layer tasks

### Layer a: patch and minor within current majors (one PR, commits per package group)

Allowed files: `package.json`, `package-lock.json`, `requirements.txt`, `tests/test_cloud_sql_iam.py` (it asserts the exact `google-auth` and `psycopg[binary]` pins; found by the first full gate, which failed two tests there), and this plan with its status table. Expected behavior: no user-visible change, identical `/api/test` and preflight output, request count unchanged, dist differences limited to what the bumped packages explain.

- A1: read each package's release notes for the layer-a rows; record behaviors that touch this repo in this plan. Verify: the plan lists, per package, the note read and the verdict.
- A1 result (read 2026-12-02 from the upstream release pages; esbuild and React notes verbatim from the changelog and GitHub releases, Playwright 1.60 only as a summary):
  - react / react-dom: 19.3.1 is not a patch bump. 19.3.0 is a feature release with behavior changes that touch this app's client rendering: transitions render independently instead of entangled, resize-event updates are batched to the next frame, StrictMode effect and Fast Refresh double-invoke changes, Activity/useSyncExternalStore changes, new DEV warning for conditionally unblocked `use()`, `useActionState` error text changed. 19.3.1 and the 19.2.5 to 19.2.9 releases list only React Server Components changes (this app uses no RSC). Verdict: 19.2.9 is the patch-only target for layer a; 19.3.1 is a behavior-changing bump and needs its own decision.
  - esbuild 0.27.7: changes CSS output (data-URL fragments kept in `url()`, `@scope` parsing and minification, media-query `or` parentheses restored) and fixes a `for await` lowering minification bug; no sourcemap, JSX or IIFE entries; the 0.27.6 entry is absent from the changelog and must be checked on the releases page. Verdict: the CSS and JS dist will differ; compare `dashboard.css` and the bundles before and after and explain each difference.
  - @playwright/test 1.65.2: Playwright no longer tests on Node 20 (it supports 22, 24, 26), so the bump belongs after the Node 26 move. Behavior changes that could break specs: actions wait for "not inert" elements, accessible names exclude unrendered text (affects `getByRole` with a name), actions treat elements in hidden iframes as hidden (1.64), `screen` forwarded from device descriptors (1.64). Chromium moves from the 1.59 build to 159.0.8154.6 (1.65.1); the download size and source are not documented. Verdict: move A2's Playwright commit to layer c, after the Node 26 pin; the plan's "approved Chromium download" applies there.
- A2: npm, one commit per package so effects are attributable: `fnm exec --using=20 npm install react@19.2.9 react-dom@19.2.9` (decided 2026-12-02; 19.3.1 is a separate later decision). esbuild stays at 0.27.2 and @playwright/test at 1.59.1 in layer a (see the A2 outcome below). Verify after each: `git diff --stat package.json package-lock.json` shows only the intended packages and their transitive deps; `rm -rf node_modules && fnm exec --using=20 npm ci` installs cleanly; `npm ls` and `npm audit` clean; build and measurements per Shared verification; record the Chromium version before and after Playwright and run the geometry-sensitive specs headed once. The Playwright commit is droppable on its own if the browser shift breaks assertions.
- A2 outcome (2026-12-02): react and react-dom 19.2.9 done in one commit (lockfile changes only those two packages; clean `npm ci`, `npm audit` 0, 3840/3840 frontend unit tests, `dashboard.css`, `auth-focus-refresh.js` and `early-bootstrap.js` byte-identical to base, `dashboard.js` differs as the React code is bundled). esbuild 0.27.7 was tried and dropped: `npm audit` flags esbuild 0.27.3 to 0.28.0 (GHSA-g7r4-m6w7-qqqr, dev server file read on Windows, low severity, fixed only in 0.28.2), so 0.27.2 is the last advisory-free 0.27 release; esbuild moves to layer b as 0.28.2 if you decide it is worth a major, and this app uses esbuild as a build tool only. Playwright moved to layer c (needs Node 22+).
- A3: Python low-risk group: flask-cors, requests, python-dotenv, google-auth. Verify: security and startup tests, the Jira paging and `paged_search_bytes` tests, `/api/test`, preflight output unchanged.
- A4: DB/crypto group: cryptography 50.0.2, SQLAlchemy 2.0.58, alembic 1.20.1, psycopg 3.3.9, each its own commit and droppable to its own PR. Proofs: schema-only parity per MRT024 (migrate an empty PostgreSQL to head with the old and new alembic and diff `pg_dump --schema-only`, same single `alembic heads`, `alembic_version` content identical); packaged `alembic.ini` and migrations still load; a token encrypted with 50.0.0 decrypts with 50.0.2 and the reverse, using a fixed synthetic key; the PostgreSQL gate above; `tests.test_token_encryption`.
- A3/A4 outcome (2026-12-02): five commits, `requirements.txt` only: the four low-risk pins together, then cryptography 50.0.2, SQLAlchemy 2.0.58, alembic 1.20.1 and psycopg 3.3.9 one each. `pip check` clean and `pip freeze` differs from the base only in these packages (no transitive change). Per commit on a throwaway PostgreSQL 18 cluster: `alembic upgrade head` succeeds, `alembic heads` and `alembic_version` stay `20261106_0024`, and `pg_dump --schema-only` (random `\\restrict` nonce lines filtered) is identical to the base. A token encrypted with a fixed synthetic key under cryptography 50.0.0 decrypts under 50.0.2 and the reverse. 89 targeted startup, security, OAuth client, token and packaging tests pass through the isolated runner. Full-gate, Docker Python 3.10/3.11 and CI-parity results are recorded in the PR notes.
- Rollback: revert the PR, `rm -rf node_modules && npm ci`, and rebuild `.venv` from scratch (pip does not downgrade transitive packages). Lockfile edits come only from `fnm exec --using=20 npm`, never from the system npm.

### Layer b: majors, one PR each, only if approved

Allowed files: the item's pin plus its migration fix. Expected behavior: unchanged. Per item: record the concrete benefit or security/end-of-life reason, the migration notes, the shared verification, and item-specific proof (bundle diff for esbuild; encryption round trip for cryptography; ORM and migration suites for SQLAlchemy; container start under gunicorn for gunicorn). Rollback: revert the PR; rebuild `.venv` or `node_modules`.

### Layer c: runtimes, only for approved decisions

Allowed files: the pin lists above for the approved runtime only. Expected behavior: the shipped dist and `/api/test` unchanged; local and CI use the same runtime.

- C1: first commit on the layer-c branch changes the Node pins and both guards together (the guards and the pins are one diff). Then run `fnm exec --using=N make verify` on that exact head and record elapsed time and stage verdicts. If it fails, record the cause before any fallback to 24.
- C2: finish the pin sweep and add a check that `engines`, `.nvmrc`, Dockerfile, workflows and guards agree (an existing test file, named in the PR). Verify: the `rg` sweep above, Docker build and start, release-zip comparison.
- C3: Python pins, only after decision 2: `requires-python`, matrix, workflows, Dockerfile, preflight, the three tests that assert them, wording; rebuild the local `.venv`. Verify: the Python containers, CI jobs, and the full gate on the rebuilt `.venv`.
- Rollback: revert the PR (this restores the guards); reinstall Node 20 and rebuild `.venv`. Write lockfiles only with the Node the layer pins.

### Layer d: clean-up of what layers a to c orphan

Candidate list, to be confirmed against the merged state: the Python 3.10 matrix entry and `sys.version_info < (3, 10)` branch if decision 2 dropped 3.10; version-specific wording that layer c made stale; workaround pins the bumps made obsolete. `.playwright-mcp/` tracked files are not orphaned by a to c and are a separate item needing your approval. If nothing is orphaned, D1 is empty and this PR is skipped. D1 never touches `requires-python` or the CI matrix unless decision 2 is approved. Unrelated dead code is reported, not deleted. Verify: full gate; `rg` shows no references to removed items. Rollback: revert.

## Root clutter inventory (nothing deleted without your approval)

Inspected in the main checkout, read-only except where noted. Status is from `git check-ignore` and `git ls-files`.

| Item | Status | Size | Recommendation |
| --- | --- | --- | --- |
| `.env`, `.env.backup`, `.env.backup_auth`, `.env.backup_basic` | ignored | small | keep; your decision (secrets, live-probe credentials) |
| `.oauth-token-store.json`, `secrets/` | ignored | small | keep; your decision (token material) |
| `dashboard-config.json`, `team-catalog.json`, `scenario-overrides.json` | ignored generated caches | small | keep |
| `.venv`, `node_modules` | ignored | 109 MB, 32 MB | keep; rebuild `.venv` on the decided Python |
| `jira_execution_planner.egg-info`, `__pycache__`, `.DS_Store` | ignored | small | safe and regenerable; confirm first |
| `.pytest_cache` | self-ignoring (its own `.gitignore`) | small | safe and regenerable; confirm first |
| `tmp/` | ignored | about 5 GB before the 2026-12-02 clean-up, 826 MB after | cleaned at your request on 2026-12-02 (entries older than a day, not in use by running sessions, and `tmp/verification/` kept for the shared verify lock) |
| `test-results/` | ignored | 24 MB | safe and regenerable; confirm first |
| `.worktrees/` | ignored | 87 MB | keep; may hold your work (two named worktrees) |
| `.superpowers/` | ignored | 130 MB | keep; session data, larger than `.venv` |
| `.playwright-mcp/` | whole directory ignored, but 5 `page-2026-07-15*` files are tracked; the rest is 21 console logs and one untracked page snapshot | 112 KB | untrack the 5 files and delete the untracked ones: a separate item, your approval |
| `.nvmrc`, `.dockerignore`, `.env.example` | tracked | tiny | keep |

Reported, not changed: the `MODULE_TYPELESS_PACKAGE_JSON` warning from ESM test files under a typeless `package.json` (appears on Node 20 and 26); stale git worktree entries outside the repo (two prunable under the system temp directory, several under other tools' worktree folders).

## Forbidden regressions

Startup-path or dependency changes that alter `/api/test`, preflight results, initial dashboard request count, migration behavior, token encryption, or committed `frontend/dist`. Any bump that changes runtime behavior without an operator decision. Migrations run only against throwaway databases.

## Acceptance criteria

Each PR: full gate green on an idle machine at the exact head (or Decision 6 approved with rerun evidence recorded), the PostgreSQL and container checks run or their absence stated, the before/after measurement table in the PR notes, plan status table and README entry aligned, and the publication transaction verified.

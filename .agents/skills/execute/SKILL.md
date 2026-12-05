---
name: execute
description: Use when a Noodle order assigns an approved, bounded implementation or maintenance task in this repository.
schedule: "When a backlog item has clear acceptance criteria, resolved dependencies and any required design approval."
---

# Execute

The order defines what to do; this skill defines how. Read root `AGENTS.md`, instructions through each target directory, relevant `docs/ontology.md` entries, the assigned task/approved plan, current callers/tests and related postmortems. Use relevant installed skills. State outcome, files in scope and verification before editing. Preserve unrelated work and stop on uncertain overlapping edits or material ambiguity.

## Isolate and implement

Never edit on `main`. Inspect status, branch and base. Reuse an existing Noodle worktree only after verifying its dedicated task branch, clean starting state and approved base. Otherwise fetch `origin/main`, record its SHA and use `noodle worktree create <branch-prefix>/<task-name> --from origin/main`; verify the starting SHA equals that ref. Worktree creation must be authorized for the task; never invoke the using-git-worktrees skill unless explicitly requested. Use absolute paths or `noodle worktree exec`; do not keep a shell inside a worktree that can be removed. Follow the repository's feature/bugfix/improvement/docs branch names without tool attribution; inspect the branch Noodle created before editing and resolve naming conflicts first.

Trace the affected behavior, add meaningful failing coverage when behavior changes, and implement the smallest change. Reuse repository contracts and components. No new dependencies, design deviations, contract changes or expanded scope without the required decision. Keep scratch in ignored `tmp/`, credentials and real Jira data out of tracked content. Use a separate server port for worktrees; port 5050 belongs to the main checkout. Do not stop another task's processes.

## Verify and deliver

Use Node 20 and the project's Python environment. In a worktree without `.venv`, use `JEP_TEST_PYTHON` pointing to the existing environment. Application-importing backend cases use the isolated runner, for example `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_planning`; it owns disposable PostgreSQL. Build with `npm run build` before checks consuming `frontend/dist`; never edit or commit generated output. Run affected frontend unit tests and desktop Chromium specs via `npm run test:frontend:ui -- <spec>`. UI changes require synthetic before/after screenshots and settled assertions. Exclude Scenario-specific tests only when no Scenario behavior/shared contract is affected, and record the reason.

Run focused checks during development. Run `make verify` with Node 20 and PostgreSQL binaries before publication or when explicitly requested, serializing full runs across worktrees. Record actual commands, stage verdicts and elapsed times; no overall cutoff. Follow root AGENTS for permitted scoped exclusions. Fix failures, do not claim a plausible diff passes. After two failed attempts on one issue, report evidence and ask for direction.

Review the complete diff for scope and sensitive data. Update affected docs, ontology and user-visible analytics contracts; follow `docs/AGENTS.md` for work artifacts. Commit only when in the authorized task scope and focused checks pass. Use an atomic descriptive subject under 72 characters and reference the work item when applicable. Do not push without explicit confirmation. Before push/PR follow the complete root publication transaction, including exact base/head scope, done-plan lifecycle, full verification and remote/rendered checks. Do not manually run `noodle worktree merge` without explicit merge authorization; keep Noodle supervised so integration requires human approval.

On verified success, report work, evidence, remaining decisions, recommendation and next action, then emit `noodle event emit stage_yield --session "$NOODLE_SESSION_ID" --payload '{"message":"Implemented and verified; awaiting any required integration approval"}'` when a session ID is available. If blocked or verification fails, report failure and do not emit a successful yield or mark the backlog item done.

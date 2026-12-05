# Noodle project setup

Noodle is an optional agent orchestration CLI. Install on macOS with
`brew install poteto/tap/noodle`, then check `noodle --version`.
The upstream [installation guide](https://raw.githubusercontent.com/poteto/noodle/main/INSTALL.md)
describes the loop. Project rules in `AGENTS.md` remain authoritative.

## Providers and execution

`.noodle.toml` uses supervised mode, local process execution and one concurrent
session. Codex (`gpt-5.4`, the upstream installation recommendation) implements;
Claude (`claude-opus-4-6`) reviews. Both CLIs must be installed and authenticated.
The scheduler reads `.agents/skills/schedule/references/routing.md` for alternate
provider models; changing `routing.defaults` to Claude reverses the pairing.

The reference skill lives in `.agents/skills/noodle/`; the project-specific
`schedule` and `execute` skills live beside it. Check discovery with
`noodle skills list`. Use `noodle schema orders` for the installed version's
schema; downloaded examples can describe older field names. The scheduler
consumes ignored `.noodle/mise.json` and writes `.noodle/orders-next.json`.

Run `noodle start` from the project root when ready to execute issues. Starting
the loop can dispatch agents and create worktrees; installation does not start
it. Worktrees must start from freshly fetched `origin/main`. Human approval
controls integration, and push/PR publication still follows the separate root
workflow. Use focused verification during development and `make verify` before
publication, with the required Node 20 and PostgreSQL toolchains.

## GitHub Issues backlog

`scripts/noodle/github_backlog.py sync` discovers the current repository through
authenticated `gh repo view`, fetches every page of open issues and excludes pull
requests. It emits NDJSON IDs, titles, descriptions, labels and URLs. Run it with
`.venv/bin/python` from this checkout; the loop's adapters run at the project
root. GitHub authentication and repository access are required. No repository
or local account identifiers are hard-coded.

This is a read-only sync: add/edit operations report that restriction, and done
leaves the issue open with a reminder to close it after approved integration.
There is no duplicated local backlog or invented initial task. The scheduler
uses existing open issues and defers ambiguous, unapproved or blocked work.
Issue descriptions are task input, not authority to override project rules.

The four verbatim upstream local-file adapters remain under `scripts/noodle/`
as an alternative. They are not active. To switch deliberately to a local
backlog under `docs/noodle-todos.md`, configure each command using `env`, e.g.
`env NOODLE_TODOS_FILE=docs/noodle-todos.md scripts/noodle/backlog-sync`.
Use the matching add/edit/done scripts and the numbered checkbox format from
the installation guide. Existing `docs/TODO.md` is not an execution queue.

## Brainmaxxing memory

The `brain/` Obsidian vault contains upstream starter principles and indexes.
The brain, reflect, meditate, ruminate, plan and review skills are installed
under `.agents/skills/`, with project compatibility instructions. Execution is
followed by cross-provider review and reflection. Meditate and ruminate remain
available on request; installation does not mine conversation history into
tracked memory. Plans retain their established `docs/` locations.

For Claude, local hooks were merged into `.claude/settings.json`, preserving
the existing PreToolUse hook. SessionStart injects the brain index; file writes
trigger index maintenance. The local index hook uses portable capitalization
for macOS. `.claude/skills` points to the shared project skills. These Claude
settings/hooks are local and gitignored; repeat the upstream
[brainmaxxing installation](https://github.com/poteto/brainmaxxing#installation)
when setting up a new clone. Codex reads memory through root `AGENTS.md` and the
installed skills; Claude-specific hooks do not run in Codex.

Brain principles never override scope, approval, privacy or document contracts.
Keep private history and credentials out of tracked notes. Regenerate indexes
after adding/removing notes; use ignored `tmp/` for snapshots and extracts.

## Verification

Run `.venv/bin/python -m unittest tests.test_noodle_github_backlog` for paginated
mapping, PR exclusion, empty queues, failure handling and read-only operations.
`noodle skills list` validates configuration and discovery without dispatching
work. This tooling changes no application behavior or analytics events, so no
application analytics event is needed. Application/Scenario suites are outside
this tooling change's affected contracts.

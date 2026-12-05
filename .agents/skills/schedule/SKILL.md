---
name: schedule
description: Use when Noodle needs orders after backlog changes, an empty queue, or session history requiring re-evaluation.
schedule: "When orders are empty, after backlog changes, or when session history suggests re-evaluation. Schedule only actionable, authorized work."
---

# Schedule

Read root `AGENTS.md`, `.noodle.toml`, `.noodle/mise.json`, and any linked task/plan before scheduling. Require `mode = "supervised"` and an explicitly configured provider/model before dispatch; otherwise report the missing setup and schedule nothing. The backlog in mise is adapter output; do not treat unrelated `docs/TODO.md` entries as authorization. Inspect existing orders, active sessions, recent history and registered task types.

Run `noodle schema mise` and `noodle schema orders`; the installed CLI schema overrides downloaded examples. Only write `.noodle/orders-next.json`, never `.noodle/orders.json` or `mise.json`. Use valid JSON and the installed fields (`do`, `with`, `model`, `runtime`, `prompt`); do not emit legacy `task_key`, `provider`, `skill` or `status` fields.

Select one bounded, highest-priority actionable backlog item at a time. Skip completed/in-progress work and unmet dependencies. Do not invent tasks or change an approved design to fill capacity. Ambiguity, missing decisions, credentials or publication authority require human action: put the item ID in `action_needed`, record the concrete blocker in the response, and leave it unscheduled. After two failed attempts on the same issue, stop retrying and request direction.

Create one order using the backlog ID, title, linked approved plan paths, and rationale. Schedule only registered skills. Read [provider routing](references/routing.md). Use `do: "execute"` for implementation; set `with` from `routing.defaults.provider` and `model` from `routing.defaults.model` and set `runtime: "process"`. Follow execution with a sequential `review` stage on the other provider, then `reflect` on the default provider. Use the routing reference for the alternate model. Do not schedule reflect/meditate/ruminate independently without an explicit request; reflection stays within verified learnings from the assigned work. Include the actual acceptance criteria, scope and links in the prompt. Never hard-code a model or invent a plan path. Work needing design approval stays pending until that approval exists.

Keep dependent stages sequential. Do not schedule competing edits or concurrent full verification runs. Emit `{"orders":[],"action_needed":[]}` when nothing is actionable (include blocked IDs when applicable). Validate the JSON against the printed schema before returning. Scheduling grants no authority to push, publish a PR, merge, or access production.

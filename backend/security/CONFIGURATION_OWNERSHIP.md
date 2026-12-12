# Configuration Ownership And Access Contract

Read this contract before changing configuration persistence, database models or migrations,
endpoint policies, Settings visibility, or configuration save flows. Storage scope, read access,
write access, bootstrap precedence, and frontend edit gates must change together.

## Ownership Matrix

| Configuration | Canonical storage | Read access | Write access | Sharing rule |
| --- | --- | --- | --- | --- |
| Administrator settings | `workspace_dashboard_configs` | Authenticated workspace users | `shared_admin_write` | One effective value per workspace; only tool admins configure it when `SETTINGS_ADMIN_ONLY=true` |
| Department groups, group labels, memberships, DELIVERY Allocation values and Product/Tech mappings, exclusions, and department board layouts | `workspace_group_configs` | `authenticated_read` | `user_write` | One shared catalog per workspace; every authenticated user sees and may configure it. A group's id is also the storage key for its Sprint review columns, values and views; the server never gates that data on the group's visibility (the UI cannot pick a hidden group as the review scope, because the active group resolves only from visible groups), and a group re-created with a deleted group's id reattaches the old review data |
| Quarterly work configurations (`workConfigurations` bundle) | `workspace_dashboard_configs.payload` (one revisioned key, server-owned `promotionRevision`) | Authenticated workspace users (virtual capture before promotion; no write on GET) | `shared_admin_write` via the dedicated bundle transaction only | One bundle per workspace: exactly Legacy then DELIVERY; after promotion it replaces the flat projects/Board/Sprint/Story Points/parent-name/Team/Project Track/Delivery owner/issue-type keys; Capacity, priority weights, groups and private payloads stay where they are |
| Group visibility, favorite/star, and active group | `user_group_preferences` | Current user | `user_write` | Private to one user in one workspace; never copied into shared group configuration |
| EPM scope, label prefix, issue types, and project-label mappings | Current user's default private `view_configs` payload | Current user | `user_write` | Private to the owning user; never stored in workspace administrator configuration |
| EPM tab and selected sprint UI state | Private browser preferences; preserve existing private-view values | Current user | Current user only | Never stored in workspace administrator or shared group configuration |
| Personal connections and tokens | User-owned auth connection/token tables | Current user | `user_write` | Private credentials; never configuration payload fields |
| EPM view enablement (`view.epm.viewEnabled`) | Current user's default private `view_configs` payload | Current user | `user_write` via `/api/epm/preferences` only | Private; defaults to off; never stored in workspace administrator configuration |
| Derived Team name directory | `workspace_team_catalogs` | `authenticated_read` | Authenticated `user_write` for names only; catalog refresh may merge discovered names | One shared name directory per workspace; names do not grant Sprint membership or mutate administrator settings |
| Derived Sprint catalog | `workspace_sprint_catalogs` | `authenticated_read` | Authenticated Jira refresh runtime only | Shared per workspace and configured Jira source Board; complete validated empty lists are authoritative |
| Derived per-Sprint Team membership | `workspace_sprint_team_catalogs` | `authenticated_read` | Authenticated Jira refresh runtime only | Shared per workspace and Sprint, but valid only for the persisted effective-scope digest; membership is distinct from Team names |
| Workspace user directory and tool-admin grants | `users`, `auth_connections` (via `/api/admin/users*`) | Explicit tool admin only, regardless of `SETTINGS_ADMIN_ONLY` | `tool_admin`, explicit tool admin only | Non-admins never read other users; the only exposure is `adminContacts` (tool-admin display names) in `/api/config` while the workspace is unconfigured |
| ENG Sprint review columns, values and Sprint views | `workspace_group_review_schemas`, `group_review_cells`, `group_sprint_review_views` (legacy `workspace_sprint_reviews`, `sprint_review_cells` retired from reading) | Authenticated workspace users, cells additionally require current-user Jira issue authorization | `user_write` with requested-with and CSRF | Columns and values are shared per workspace + Department group + review namespace (NULL `configuration_id` is the Legacy namespace; each quarterly work configuration has its own, see Quarterly Work Configurations); views (column order and hidden columns) per workspace + group + Sprint + namespace; independent Epic/Story cells use immutable Jira IDs; Team is a filter, never a storage key |
| ENG Planning assignee capacity (Capacity, Vacations, Notes, removed flag per person; stored team capacity `planned_capacity`/`planned_source`, "Team capacity (not in Jira)", never written to Jira by this store) | `planning_team_sprint_capacity` | Authenticated workspace users | `user_write` with requested-with and CSRF; read `authenticated_read`; the read-only batch Team-number read `POST /api/eng/sprints/<sprint_id>/assignee-capacity/planned/read` (`eng-assignee-capacity-planned-read`, body exactly `teamIds`, at most 500 ids, writes nothing) is `user_write` for token-bound CSRF | Shared per workspace + Sprint + Team (a Team is part of this store's key, unlike review data, where Team stays a filter); no user columns; not stored in `workspace_dashboard_configs` or `shared_capacity_config`; a Sprint without a document reads the nearest earlier one, including its stored team capacity as `inherited` |
| Debug load observations | `load_performance` | Explicit tool admin in the current workspace/environment | Authenticated `user_write`, debug-enabled only | Derived operational history, retained 30 days; workspace identity comes from auth context, never the browser payload; no configuration or issue content |
| Shareable view link `team` key (My Team, #311) and the remembered My Team Team | None on the server: the `team` key lives only in the link URL; the remembered Team is browser-local (`localStorage` key `jira_dashboard_my_team_v1`, per workspace + Department group), written only by an explicit pick in the Teams picker | Current user (the link's opener; the browser that stored the pick) | None (no server write; a link is not a permission) | Never stored in saved views, UI preferences, workspace or group configuration; `team` is accepted only on `mode=my-team` and only for a Team of the link's Department |
| My Team views (candidate set, viewer roles, roster; `GET /api/my-team/teams`, `GET /api/my-team/roster`) | None: derived per user from Jira at read time; no new stored state (process-local cache only, TTL 300 s, partitioned per user connection and token version) | Current user, `authenticated_read` (`my-team-teams`, `my-team-roster`) | None (read-only; the routes never write configuration, never create the shared group row and never write Jira) | Private per user and Department group; reads the shared group and Team catalog read-only; only the caller's own role and Jira-readable data are returned |
| My Team Join team (#311 Task 7; `POST /api/my-team/join`) | None in application storage: a user-initiated Jira watcher write for the signed-in user's own account only, on the one capacity ticket the server resolves for the selected Team. Process-local only: a per-(workspace, user, Department) Join evidence record (TTL 10 minutes, provisional) and an 8 s cooldown, both lost on restart | Current user, the signed-in user's own OAuth Jira REST context (never a service credential, Home/Townsquare or the capacity adapter); Jira decides whether the user may watch | `user_write` with requested-with and token-bound CSRF (`my-team-join`) | The body is exactly `{group, team, sprint}`: the browser never sends a ticket key or an account id; the route never reads, repairs or publishes the candidate cache; private per user and Department group, never configuration |

## Application Profile and Artifact Boundary

The supported application profile is DB-backed Atlassian OAuth only. Omitted, empty or whitespace selectors default to `atlassian_oauth` and `db`; `db`, `database`, `postgres` and `postgresql` select the same storage backend. Local-loopback supported profiles may retain inert legacy credential/token-store keys without file access or import. Hosted/network local-store opt-in, cookie, origin, database connection and encryption constraints remain enforced.

Browser authority comes from DB users, auth connections and opaque browser sessions; user tokens remain encrypted in `auth_tokens`. Legacy DB-cookie upgrades retain their validated version/recovery behavior. Basic headers, local-file cookies and old token files grant no authority. Existing historical service-integration rows stay preserved and unused as application authentication or Jira/Home read credentials.

Explicit developer JSON artifact import/export is retained under its ownership and validation contracts. Automatic runtime JSON fallback/import is retired: a missing workspace configuration remains unconfigured, not a source of authority from operator files. No migration may infer a shared configuration owner from a private view or move EPM settings into workspace administrator storage.

## Exact Boundaries

Administrator settings contain workspace Jira planning inputs: selected Jira projects, Jira source
board, capacity mapping, Jira field mappings, priority weights, dashboard issue-type
configuration outside EPM.
There is no Scenario planner access switch (removed 2026-12-04, decision D6): Scenario routes need only an
authenticated workspace user, and a legacy stored `scenarioPlanner` payload key is tolerated on read, never
exposed or validated, and dropped by the next section write.
They do **not** contain EPM settings, department groups, group preferences, personal view state,
connections, credentials, or derived catalog payloads. The selected Jira source Board, projects,
Sprint/Team fields, and base JQL remain administrator inputs; they identify derived catalogs but do
not transfer catalog ownership into administrator configuration.

In DB/OAuth mode, `resolve_effective_catalog_config` also reports `missing_admin_settings`: `scope`
when no selected projects and no `JQL_QUERY` exist, and `source` when no numeric Jira source Board
resolves. `/api/config` returns it as `adminSettingsMissing`; while it is non-empty the dashboard starts
no ENG Jira work, opens Admin settings for editors, and shows non-editors the `adminContacts` display
names (never emails or ids). DB-backed OAuth is the sole serving profile; retired Basic/API-token and live JSON/local-file OAuth selections fail closed before feature routes.

In DB/OAuth mode, `resolve_effective_catalog_config` is the canonical resolver for Sprint and Team
catalog identity. Sprint rows are keyed by `workspace_id + board_id`. Per-Sprint Team rows are keyed
by `workspace_id + sprint_id`, and their validated payload is usable only when `scope_digest` matches
the effective Board/projects/base-JQL/Team-field scope. `workspace_team_catalogs` remains the separate
workspace-wide name directory. A Team name from that directory or loaded Jira work never proves that
the Team belongs to the selected Sprint.

Catalog claim and publication share the workspace configuration advisory fence with administrator
configuration updates, capacity updates, and legacy promotion. Publication re-resolves the effective
configuration and revalidates the authenticated refresh actor, including the BrowserSession lock,
before atomically replacing a complete payload. A complete validated empty list is therefore a real
snapshot that clears old choices. A failed refresh keeps a matching prior validated snapshot and its
version while recording failure metadata; it never publishes partial discovery as membership.

Browser persistence is display-only until a response with matching server-produced catalog identity,
browser context, validation timestamp, and catalog version establishes authority in the current
document. Catalog completion reads are bound to the original attempt and identity, are bounded by the
server attempt deadline and browser lifecycle, and cannot be combined with a forced refresh. Auth,
Board, effective-scope, or document-generation changes retire stale completion work.

The frontend grants administrator-section editing only when `GET /api/config` returns the explicit boolean `userCanEditSettings: true`; a successful (200) response always carries both `userCanEditSettings` and `settingsAdminOnly` as booleans, and a missing, mistyped or false grant (including while the response is loading) denies editing regardless of `settingsAdminOnly`, which is metadata only. Department groups and private EPM settings keep their own independent rights.

Department group configuration is deliberately collaborative. A non-admin user must be able to
read and save `/api/groups-config`. Concurrent saves use `configRevision` and return `409` rather
than silently overwriting another user's change. Department Allocation `allocationTypes: [{value,type}]` belongs to this shared payload (optional version-2 field; missing old data reads as empty). Jira Allocation field mapping stays administrator-owned. Existing global value maps remain dormant history; stale Project edits cannot change or clear them. Missing-field Department saves preserve the current saved map under the same revision transaction; explicit `[]` clears it. Allocation-only Departments can use strict DELIVERY Allocation Board, while Sprint-bound DELIVERY work still requires Teams.

Department board layouts belong to this shared
group payload; they are distinct from the administrator-owned Jira source board.

The shared group payload's `teamLabels` field is `Record<TeamId, JiraLabel[]>`: each configured
Team maps to zero to three ordered, case-insensitively distinct Jira Epic-label aliases (any alias
matches the Team). The payload version for this shape is `2` (`GROUPS_PAYLOAD_VERSION` /
`GROUPS_CONFIG_VERSION`); a stored or imported legacy scalar label normalizes to a one-item array on
read without a write. This is a value-shape clarification only — ownership, read/write access, and
the collaborative-save contract above are unchanged. The unrelated personal group-preference row
(`user_group_preferences`) keeps its own `GROUP_PREFERENCES_PAYLOAD_VERSION = 1`.

Stars/favorites are represented by the current user's group preferences (`visibleGroupIds` and
`activeGroupId`). They must not update shared `defaultGroupId` or any workspace group row.

EPM configuration belongs to the current user's default private saved view. This includes EPM goal
scope, label prefix, EPM issue-type grouping, and project-label mappings. `/api/epm/config` must read
and update only those settings in that user's view payload, preserve unrelated private view fields and
any existing private EPM tab/sprint state, and never require tool-admin permission. Dashboard UI choices
that remain in private browser preferences must never be promoted to workspace configuration. EPM
Home/Townsquare and Jira REST reads use the user's DB OAuth context only (Home through the fixed
`public-read-v1` query set). The app stores no personal Atlassian API token and has no API-token fallback.
Whether the EPM view is shown is the owner-private `view.epm.viewEnabled` boolean in the same default
private view, written only by `POST /api/epm/preferences` (`user_write`, token-bound CSRF); it is never
workspace or group configuration, and downgrade cleanup removes only that key.

Every projects, issues, and rollup cache key includes a SHA-256 digest of the canonical normalized
five-key EPM settings object. The digest, never raw configuration text, supplements the existing
workspace/user/token partition. A mutation that changes the effective default EPM configuration evicts
only that current partition, and only after its database transaction commits. Non-default or metadata-
only edits, no-ops, conflicts, validation failures, exhausted retries, and rollbacks do not invalidate.

Legacy import sends EPM only to the importing user's default private view and group definitions only to
the shared workspace group payload. Top-level `teamCatalog` is a derived cache and is discarded during
import; an existing `workspace_team_catalogs` row is not replaced. Sprint and per-Sprint Team catalog
tables are populated only by their explicit migration/refresh paths, never inferred from private views
or group configuration. Misplaced EPM formerly stored in
`workspace_dashboard_configs` is removed into `workspace_epm_config_migration_archive`. The migration
does not infer a private owner, and downgrade restores the archived value without overwriting newer
administrator fields.

## ENG Sprint Reviews

ENG custom review columns, values and Sprint views use dedicated review tables, separate from administrator
configuration, the Department group catalog, private views, and Scenario drafts. A Department group id is
the one key they take from the catalog: review rows belong to a workspace and a group id, never to a user,
and review code never reads or writes group configuration or preference rows beyond the read-only check of
a `groupId` selector. A group hidden by a user's visibility preference stays fully readable and writable.
GET returns the schema, the Sprint's layouts, `viewRevision`, `inheritedFrom` and capabilities only. Batched values reads and saves authorize every requested immutable issue ID
through the current user's OAuth Jira REST context; workspace sharing never grants Jira access.
Inaccessible or nonexistent issues cannot expose saved cells. No Basic, service integration, Home,
or local token-store fallback is supported. Retired application profiles receive sanitized runtime-profile rejection before feature routing.

A workspace/group schema-row transaction fence protects first-create, schema, view, and cell races.
Schema changes require the current schema revision; layout changes require the Sprint's current view revision. Cell changes require only their own current
revisions, so disjoint saves may succeed despite another user's cell changes. Conflicts roll back
the complete transaction. Archived column definitions and values retain their immutable identity.
Bounds are 30 active columns per row kind and 240 columns per group (archived ones included, no purge),
500 saved Sprint views per group, a `groupId` of 1-128 characters, 100 changed cells, 500 read issues,
256 KiB requests, 1 MiB responses, and ten enhanced Jira search pages within a cooperative fifteen-second
budget. No request can return partially authorized data. Browser-supplied workspace/user authority is
rejected; the one browser-supplied selector is `groupId`, checked against the shared Department group
catalog on PATCH only (reads never consult it), and it is a storage key, never authority.

## Quarterly Work Configurations

The bundle (`backend/services/work_structure.py`) lives under `workConfigurations` in the workspace
payload and is written only by `save_work_configurations` through
`workspace_dashboard_config.update_workspace_config_keys`: one advisory-fence transaction that rechecks
the global revision, recaptures first-save input from the locked row (DB-only; no JSON, ambient getter
or request-cache read), validates, writes the bundle and the server-owned `promotionRevision`, removes
only the moved flat keys, bumps changed entry revisions and the global revision once, and audits. It
never touches Capacity, its verification columns, priority weights, groups or private views.

- `WORK_CONFIGURATIONS_ENABLED` defaults off. Durable state decides behavior, not the flag alone:
  unpromoted/off keeps the flat editor and writers; unpromoted/on shows the virtual two-entry editor
  while work reads stay Legacy until an explicit Save; promoted/on reads the bundle; promoted/off fails
  structural reads and bundle writes with `409 configuration_feature_disabled` and never falls back to
  flat keys. A seeded bundle without `promotionRevision` is unpromoted. Nothing writes on GET or startup.
- After promotion the old partial structural writers (`update_workspace_config_section` for the moved
  keys, therefore `settings_routes._persist_shared_section` and `jira_server._save_field_config`) reject
  `409 configuration_bundle_required`. Browser input never carries authority: ids, models, revisions,
  captured compatibility and display metadata and `promotionRevision` are server-owned; a non-empty to
  empty project scope needs an explicit `clearProjectsForConfigurationIds` entry.
- `/api/config` is the intentional no-quarter metadata read: it adds `workConfigurationsEnabled`,
  `workConfigurationsPromoted`, `workConfigurationSummaries` (id, name, revision, model, ranges, the
  entry `digest`, which write stamps need, and `roleTypes`) and `adminSettingsMissingByConfiguration`; after
  promotion it omits the unscoped moved projections. `roleTypes` (`planning`, `parent`, `ancestor`,
  `optionalAncestor`, each `null` or `{id, name, hierarchyLevel}`) comes from the server-owned workspace key
  `workConfigurationTypeNames`: every bundle Save reads `/rest/api/3/issuetype` outside the fence and captures
  the names of the saved ids (a failed read keeps an unchanged id's previous capture). It is display metadata
  beside the bundle: never browser input, never in a digest, the editor envelope or `sharedConfig`; a
  names-only change writes it without moving any entry `revision`. Legacy compatibility slots report
  `Epic`/`Initiative` and a name-filtered planning slot reports its single name or `Story`. `GET/POST /api/work-structure/config` are `authenticated_read` /
  `shared_admin_write` (`backend/security/policy.py`). `GET /api/work-structure/sprint-values` is an `authenticated_read`
  metadata read for the Scope boundary pickers: no query parameters (400 `unsupported_catalog_parameter`), no viewed quarter,
  no Jira call (stored Sprint snapshots only), DB/OAuth only (409 `work_configuration_setup_required`), 409
  `configuration_feature_disabled` while the flag is off and the workspace is unpromoted or promoted; it returns only Sprint
  value, canonical flag, state, Jira Sprint ids and configuration ids.
- Own-key Jira writes, write-option reads and Sprint review calls carry a `{id, revision, quarter, digest}`
  stamp that `backend/services/work_write_scope.py` re-resolves against the current workspace before any Jira
  call: a stale or wrong-model stamp answers `409 configuration_scope_changed`. The stamp is optional for an
  unpromoted workspace and refused while the flag is off. Scenario source work runs for a complete context of
  either model; new-model drafts are namespaced `<configurationId>:<sprintId>:<groupId>` with a server-checked
  `configurationId` in their scope and never save or reload under another configuration
  (`409 scenario_configuration_mismatch`). Capacity `PATCH` carries no stamp.
- Sprint review rows are namespaced by `configuration_id` (migration `20261030_0022`): NULL is Legacy, a
  configuration id is its own namespace. The storage key stays workspace + group (+ namespace); the group
  is still the common fence and the 30/240/500 caps are per group across namespaces.
- `scripts/check_work_configuration_rollback.py --workspace-id <id>` reads the selected workspace row
  read-only and refuses any promoted bundle. It never flattens or mutates.

## HTTP Meaning

- Every application API `401` means the current document requires authentication recovery. The frontend
  must enter one global blocking auth-required state, preserve mounted drafts, and offer a sanitized
  same-origin sign-in action. Feature and Settings panels must never render raw `401` text.
- `401` must not mean "not an admin." The lock is terminal for the current document; same-tab sign-in
  creates a newly bootstrapped document, and failed writes are never replayed automatically.
- `403 admin_required` is reserved for authenticated users attempting administrator-only writes.
- Shared group writes and user-owned EPM writes require authenticated `user_write` plus the normal
  requested-with and token-bound CSRF checks, but no administrator check.
- Token-bound CSRF tokens are single-use rows in `browser_csrf_tokens` (hash only, deleted with their
  browser session). `GET /api/auth/csrf` requires `X-Requested-With: jira-execution-planner`; a CSRF
  storage failure is `503 config_storage_unavailable` and the route is not dispatched.
- `409` represents a revision conflict and must preserve the losing user's unsaved draft.

## Change Checklist

Before merging a database, rights, or configuration change, verify all of these together:

1. The model/table key matches the ownership scope (`workspace_id`, `workspace_id + user_id`, `workspace_id + group_id` for Sprint review data, whose legacy tables have no user columns, or `workspace_id + sprint_id + team_id` for Planning assignee capacity).
2. Route policies match the matrix above for both reads and writes.
3. Request identity comes from `RequestAuthContext`, never the payload.
4. `/api/config` and section GET routes resolve the same canonical source.
5. Private payloads cannot override workspace settings, and workspace payloads cannot absorb private state.
6. Frontend tabs, edit gates, save payloads, and the global auth-required lock match backend permissions.
7. Tests cover two users in one workspace, two workspaces, non-admin access, `401` versus `403`,
   concurrency, and preservation of unrelated private/shared fields.
8. Migrations do not infer private-to-shared ownership or publish one user's configuration to others.

Sprint review column order and optional visibility are shared per workspace/group/Sprint in `GroupSprintReviewView.layouts` (one row per Sprint holding both row kinds), under the same authenticated-user save rights as custom definitions and an optimistic per-view revision. A Sprint without a view of its own inherits the nearest earlier saved view by numeric Sprint id, whole row, and its first layout save freezes that inheritance. They are not private user preferences. Key and Summary stay pinned first; every column except Summary can be hidden, and Key is never part of the saved order.

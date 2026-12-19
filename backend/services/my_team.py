"""My Team candidate set, roles and roster (spec sections 5, 8, 12 and 14).

Read-only: every Jira call goes through an injected callable (the route binds the My Team
transport and the captured auth context), so this module never imports ``jira_server`` or a
routes module and never holds a credential. The candidate set is one server-side search per
(workspace, group, Sprint value) over the Department's Team names; roles come from a second
search over the active Sprint's tickets; the roster reads one issue and one watchers list.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
from collections import OrderedDict
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from dataclasses import dataclass, field

from backend.auth.jira_auth import AuthError
from backend.security.avatar_urls import sanitize_avatar_url
from backend.services.capacity import _jira_capacity_value, normalize_capacity_team_name
from backend.services.eng_board import MAX_ENCODED_REQUEST_BYTES, encoded_search_bytes, paged_search_bytes
from backend.services.my_team_transport import MyTeamBudgetExhausted, retry_after_seconds
from backend.services.workspace_catalog_cache import (
    in_range_sprints,
    load_scoped_sprint_catalog,
    load_sprint_catalog,
)

SPRINT_VALUE_RE = re.compile(r'[0-9]{4}Q[1-4]\Z')
ISSUE_KEY_RE = re.compile(r'^[A-Z][A-Z0-9_]+-[0-9]+\Z')
MAX_CHUNK_NAMES = 20
PAGE_SIZE = 200
PAGE_LIMIT = 10
MAX_IN_FLIGHT = 3
ROLE_CLAUSE = '(reporter = currentUser() OR assignee = currentUser() OR watcher = currentUser())'
ROLE_PRECEDENCE = ('team_lead', 'delivery_owner', 'member')
JOIN_EVIDENCE_TTL_SECONDS = 600
SCOPED_ISSUES_SOURCE_MODE = 'scoped_issues'

# Module pool: the request thread waits on these futures and discards stragglers at its deadline.
MY_TEAM_EXECUTOR = ThreadPoolExecutor(max_workers=4, thread_name_prefix='my-team')
_UNFINISHED = object()
UNFINISHED = _UNFINISHED
ROUTE_WAIT_SECONDS = 21.0
TERMINAL_DRAIN_SECONDS = 0.5
logger = logging.getLogger(__name__)


def log_failure(route, error):
    """Log the failure class only: no ticket key, account id or Jira text."""
    logger.warning('My Team %s failed: %s', route, type(error).__name__)


class MyTeamError(Exception):
    """A typed refusal the route maps to its status and body; no Jira read follows."""

    def __init__(self, code, status, message, **extra):
        super().__init__(code)
        self.code = code
        self.status = status
        self.message = message
        self.extra = extra


class MyTeamRateLimited(Exception):
    """A Jira 429 anywhere in the request: terminal, never retried or waited on."""

    def __init__(self, retry_after):
        super().__init__('jira_rate_limited')
        self.retry_after = retry_after


def invalid_input(message='The My Team request is not valid.'):
    return MyTeamError('invalid_input', 400, message)


# ---------------------------------------------------------------------------------------------
# Scope: group, Teams and the active Sprint (no Jira read)


@dataclass(frozen=True)
class TeamScope:
    team_id: str
    name: str | None
    key: str | None
    unresolved: bool


@dataclass(frozen=True)
class Scope:
    group_id: str
    group_revision: int
    teams: tuple
    sprint_value: str
    active_sprint: str | None
    sprint_state: str
    sprint_state_reason: str | None
    catalog_digest: tuple = field(default_factory=tuple)

    def team(self, team_id):
        return next((team for team in self.teams if team.team_id == team_id), None)


def default_snapshot_loader(context, config):
    """Board row or issue-scan store by the source's identity (``sprint_source_snapshot``)."""
    if config.source_mode == SCOPED_ISSUES_SOURCE_MODE:
        return load_scoped_sprint_catalog(context, config=config)
    return load_sprint_catalog(context, config=config)


def resolve_active_sprint(context, sources, load_snapshot):
    """Return ``(name | None, reason | None, digest)`` from the server's own Sprint catalog."""
    names = set()
    pending = False
    identities = False
    digest = []
    for config in sources or ():
        if config is None or not getattr(config, 'sprint_identity', None):
            continue
        identities = True
        snapshot = load_snapshot(context, config)
        if snapshot.payload is None:
            pending = True
            continue
        digest.append((config.sprint_identity, snapshot.catalog_version))
        for row in in_range_sprints(config, snapshot.payload):
            name = str(row.get('name') or '').strip()
            if str(row.get('state') or '').lower() == 'active' and SPRINT_VALUE_RE.match(name):
                names.add(name)
                digest.append((config.sprint_identity, str(row.get('id')), name, 'active'))
    digest = tuple(sorted(digest, key=repr))
    if not identities:
        return None, 'board_not_configured', digest
    if len(names) == 1:
        return next(iter(names)), None, digest
    if len(names) > 1:
        return None, 'ambiguous_active_sprint', digest
    if pending:
        return None, 'catalog_pending', digest
    return None, 'no_active_sprint', digest


def sprint_state(sprint_value, active_sprint):
    if active_sprint is None:
        return 'unavailable'
    if sprint_value == active_sprint:
        return 'current'
    return 'previous' if sprint_value < active_sprint else 'future'


def resolve_scope(context, group, sprint_value, *, sources, load_snapshot, max_teams, groups, team_catalog):
    """Admit the request scope from server data; the browser supplies only ids and the value.

    ``groups`` is the read-only shared groups payload (``current_shared_groups_config``) and
    ``team_catalog`` the unwrapped ``{id: {name}}`` catalog; both are read by the route.
    """
    group_id = str(group or '').strip()
    value = str(sprint_value or '').strip()
    if not group_id or not SPRINT_VALUE_RE.match(value):
        raise invalid_input()
    match = next((item for item in (groups or {}).get('groups') or []
                  if isinstance(item, dict) and str(item.get('id') or '').strip() == group_id), None)
    if match is None:
        raise invalid_input('The Department is not one of this workspace.')
    team_ids = []
    for raw in match.get('teamIds') or []:
        team_id = str(raw or '').strip()
        if team_id and team_id not in team_ids:
            team_ids.append(team_id)
    if not team_ids:
        raise invalid_input('The Department has no Teams.')
    if len(team_ids) > int(max_teams):
        raise MyTeamError('scope_too_large', 422, 'The Department has more Teams than My Team reads.',
                          limit=int(max_teams))
    keys = {}
    teams = []
    for team_id in team_ids:
        name = str(((team_catalog or {}).get(team_id) or {}).get('name') or '').strip() or None
        key = normalize_capacity_team_name(name) if name else None
        teams.append([team_id, name, key])
        if key:
            keys.setdefault(key.casefold(), []).append(team_id)
    scoped = tuple(
        TeamScope(team_id, name, key, not key or ',' in key or len(keys[key.casefold()]) > 1)
        for team_id, name, key in teams
    )
    active, reason, digest = resolve_active_sprint(context, sources, load_snapshot)
    return Scope(
        group_id=group_id, group_revision=int((groups or {}).get('configRevision') or 0), teams=scoped,
        sprint_value=value, active_sprint=active,
        sprint_state=sprint_state(value, active), sprint_state_reason=reason, catalog_digest=digest,
    )


# ---------------------------------------------------------------------------------------------
# Searches


def _search_term(value):
    return re.sub(r'[\\"]', ' ', str(value)).strip()


def candidate_jql(project, sprint_value, keys, *, role=False):
    project_clause = str(project).replace('\\', '').replace('"', '')
    names = ' OR '.join(f'summary ~ "\\"{_search_term(key)}\\""' for key in keys)
    jql = (f'project = "{project_clause}" AND summary ~ "\\"Team info {_search_term(sprint_value)}\\"" '
           f'AND ({names})')
    return f'{jql} AND {ROLE_CLAUSE}' if role else jql


def candidate_fields(capacity_field_id):
    return ['summary', 'reporter', 'assignee'] + ([capacity_field_id] if capacity_field_id else [])


ROLE_FIELDS = ['summary']


def plan_chunks(project, sprint_value, keys, fields):
    """Greedy chunks of at most 20 names whose role query (the longer one) fits a continuation page.

    Returns ``(chunks, over_budget_keys)``; a name that alone exceeds the budget is never sent.
    """
    chunks = []
    current = []
    over = []

    def fits(trial):
        return (len(trial) <= MAX_CHUNK_NAMES
                and paged_search_bytes(candidate_jql(project, sprint_value, trial, role=True), fields)
                <= MAX_ENCODED_REQUEST_BYTES)

    for key in keys:
        if not fits([key]):
            over.append(key)
            continue
        if fits(current + [key]):
            current.append(key)
            continue
        chunks.append(tuple(current))
        current = [key]
    if current:
        chunks.append(tuple(current))
    return chunks, over


@dataclass
class ChunkResult:
    issues: list
    complete: bool
    truncated: bool = False
    reason: str | None = None  # page_limit | token | byte_budget | budget | deadline | error | status | stopped
    status: int | None = None
    first_page_status: int | None = None
    pages: int = 0


def search_chunk(jira_search, jql, fields, *, stop=None, page_limit=PAGE_LIMIT):
    """Enhanced paging (``nextPageToken``/``isLast``); never raises for a typed incomplete outcome."""
    issues = []
    token = None
    seen = set()
    for page in range(page_limit):
        if stop is not None and stop.is_set():
            return ChunkResult(issues, False, reason='stopped', pages=page)
        payload = {'jql': jql, 'fields': list(fields), 'maxResults': PAGE_SIZE}
        if token is not None:
            if encoded_search_bytes(jql, fields, token) > MAX_ENCODED_REQUEST_BYTES:
                return ChunkResult(issues, False, truncated=True, reason='byte_budget', pages=page)
            payload['nextPageToken'] = token
        try:
            response = jira_search(payload)
            status = response.status_code
        except MyTeamBudgetExhausted as exc:
            return ChunkResult(issues, False, truncated=True, reason='deadline' if str(exc) == 'deadline' else 'budget',
                               pages=page)
        except (AuthError, MyTeamRateLimited):
            raise
        except Exception:
            return ChunkResult(issues, False, reason='error', pages=page)
        if status == 429:
            raise MyTeamRateLimited(retry_after_seconds(response))
        if status == 401:
            raise AuthError('auth_required', 'Atlassian authentication is required.')
        if status != 200:
            return ChunkResult(issues, False, reason='status', status=status,
                               first_page_status=status if page == 0 else None, pages=page)
        try:
            data = response.json() or {}
            page_issues = data.get('issues') or []
        except Exception:
            return ChunkResult(issues, False, reason='error', pages=page + 1)
        if not isinstance(data, dict) or not isinstance(page_issues, list) or len(page_issues) > PAGE_SIZE:
            return ChunkResult(issues, False, reason='error', pages=page + 1)
        issues.extend(item for item in page_issues if isinstance(item, dict))
        raw = data.get('nextPageToken')
        if data.get('isLast') is True or (data.get('isLast') is None and not raw):
            return ChunkResult(issues, True, pages=page + 1)
        if not isinstance(raw, str) or not raw.strip() or raw in seen:
            return ChunkResult(issues, False, reason='token', pages=page + 1)
        seen.add(raw)
        token = raw
    return ChunkResult(issues, False, truncated=True, reason='page_limit', pages=page_limit)


def run_bounded(tasks, budget, *, pool=None, max_in_flight=MAX_IN_FLIGHT):
    """Run callables on the module pool, at most ``max_in_flight`` at once, until the deadline.

    At the deadline the budget is expired, unstarted work is never submitted and a running
    worker's result is discarded (its slot reads ``_UNFINISHED``). A 429 or an auth failure in
    any task propagates to the caller.
    """
    pool = pool or MY_TEAM_EXECUTOR
    results = [_UNFINISHED] * len(tasks)
    pending = list(enumerate(tasks))
    running = {}
    while pending or running:
        while pending and len(running) < max_in_flight and not budget.expired:
            index, task = pending.pop(0)
            running[pool.submit(task)] = index
        if not running:
            break
        remaining = budget.remaining_seconds()
        done, _ = wait(list(running), timeout=remaining, return_when=FIRST_COMPLETED)
        if not done:
            budget.expire()
            for future in running:
                future.cancel()
            return results
        for future in done:
            index = running.pop(future)
            error = future.exception()
            if error is not None:
                # Terminal (a 429 or auth): refuse every later reservation, never start queued work,
                # and give calls already on the wire a short, bounded drain before answering.
                budget.expire()
                for other in running:
                    other.cancel()
                wait(list(running), timeout=min(TERMINAL_DRAIN_SECONDS, budget.remaining_seconds()))
                raise error
            results[index] = future.result()
    return results


def call_with_deadline(fn, budget, *, pool=None):
    """One injected call on the pool; ``_UNFINISHED`` when the request deadline passes first."""
    return run_bounded([fn], budget, pool=pool, max_in_flight=1)[0]


# ---------------------------------------------------------------------------------------------
# Candidate set


def _summary_pattern(sprint_value):
    return re.compile(rf'^Team info\s+(?P<token>{re.escape(sprint_value)})\s*-\s*(?P<suffix>.+)$', re.IGNORECASE)


def _person(raw):
    if not isinstance(raw, dict) or not raw.get('accountId'):
        return None
    urls = raw.get('avatarUrls') if isinstance(raw.get('avatarUrls'), dict) else {}
    return {
        'accountId': str(raw.get('accountId')),
        'displayName': str(raw.get('displayName')) if raw.get('displayName') else None,
        'avatarUrl': sanitize_avatar_url(urls.get('48x48') or urls.get('32x32')),
    }


@dataclass
class CandidateSet:
    sprint_value: str
    capacity_state: str
    capacity_config_reason: str | None
    complete: bool
    truncated: bool
    team_states: dict
    candidates: dict  # team_id -> [candidate dict]
    pages_read: int = 0

    def team_complete(self, team_id):
        return self.team_states.get(team_id) not in ('incomplete', 'unresolved_name')


def _capacity_readable(raw):
    """A blank field is a legitimate blank; a present value that is not a finite number of 0 or more is unreadable, never a blank."""
    return raw is None or _jira_capacity_value(raw) is not None


def capacity_config_state(capacity_config):
    config = capacity_config or {}
    if config.get('requiresResolution'):
        return 'not_configured', 'requires_resolution'
    if not str(config.get('project') or '').strip():
        return 'not_configured', 'empty_project'
    if not str(config.get('fieldId') or '').strip():
        return 'field_missing', None
    return 'ok', None


def candidate_tasks(scope, sprint_value, capacity_config, jira_search):
    """``(plan, tasks)`` for one Sprint value's candidate search; no task when unconfigured."""
    state, _reason = capacity_config_state(capacity_config)
    project = str((capacity_config or {}).get('project') or '').strip()
    field_id = str((capacity_config or {}).get('fieldId') or '').strip()
    fields = candidate_fields(field_id)
    keys = [team.key for team in scope.teams if not team.unresolved]
    if state == 'not_configured' or not keys:
        return {'chunks': [], 'over': [], 'fields': fields}, []
    chunks, over = plan_chunks(project, sprint_value, keys, fields)
    tasks = [
        (lambda jql=candidate_jql(project, sprint_value, chunk): search_chunk(jira_search, jql, fields))
        for chunk in chunks
    ]
    return {'chunks': chunks, 'over': over, 'fields': fields}, tasks


def assemble_candidate_set(scope, sprint_value, capacity_config, plan, results):
    """Typed candidate set from chunk results (``_UNFINISHED`` is a chunk the deadline cut)."""
    state, reason = capacity_config_state(capacity_config)
    field_id = str((capacity_config or {}).get('fieldId') or '').strip()
    over = {key.casefold() for key in plan['over']}
    unresolved = {team.team_id for team in scope.teams if team.unresolved or (team.key or '').casefold() in over}
    if state == 'not_configured':
        return CandidateSet(sprint_value, state, reason, False, False,
                            {team.team_id: ('unresolved_name' if team.team_id in unresolved else 'incomplete')
                             for team in scope.teams}, {team.team_id: [] for team in scope.teams})
    incomplete_keys = set()
    truncated = False
    capacity_state = state
    pages = 0
    issues = {}
    any_page_failure = False
    for chunk, result in zip(plan['chunks'], results):
        if result is _UNFINISHED:
            incomplete_keys.update(key.casefold() for key in chunk)
            truncated = True
            continue
        pages += result.pages
        for issue in result.issues:
            if issue.get('key'):
                issues[str(issue['key'])] = issue
        if result.complete:
            continue
        incomplete_keys.update(key.casefold() for key in chunk)
        if result.reason in ('page_limit', 'byte_budget', 'budget', 'deadline'):
            truncated = True
        if result.first_page_status == 400:
            capacity_state = 'capacity_unavailable'
        elif result.reason not in ('budget', 'deadline'):
            any_page_failure = True
    if capacity_state != 'capacity_unavailable' and (any_page_failure or (incomplete_keys and pages == 0)):
        capacity_state = 'failed'
    pattern = _summary_pattern(sprint_value)
    by_key = {}
    for issue_key, issue in sorted(issues.items()):
        fields = issue.get('fields') or {}
        match = pattern.match(str(fields.get('summary') or '').strip())
        if not match:
            continue  # a fuzzy summary hit that is not this Sprint's ticket
        suffix = match.group('suffix')
        whole = (normalize_capacity_team_name(suffix) or '').casefold()
        parts = {(normalize_capacity_team_name(part) or '').casefold() for part in suffix.split(',')}
        parts.discard('')
        candidate = {
            'ticketKey': issue_key,
            'capacity': _jira_capacity_value(fields.get(field_id)) if field_id else None,
            'capacityReadable': _capacity_readable(fields.get(field_id)) if field_id else True,
            'wholeMatchKey': whole,
            'sprintToken': match.group('token'),
            'reporter': _person(fields.get('reporter')),
            'assignee': _person(fields.get('assignee')),
        }
        for part in parts | ({whole} if whole else set()):
            by_key.setdefault(part, {})[issue_key] = candidate
    team_states = {}
    candidates = {}
    for team in scope.teams:
        if team.team_id in unresolved:
            team_states[team.team_id] = 'unresolved_name'
            candidates[team.team_id] = []
            continue
        folded = team.key.casefold()
        found = list((by_key.get(folded) or {}).values())
        candidates[team.team_id] = found
        if folded in incomplete_keys or capacity_state == 'capacity_unavailable':
            team_states[team.team_id] = 'incomplete'
        elif not found:
            team_states[team.team_id] = 'missing_ticket'
        else:
            team_states[team.team_id] = 'duplicate' if len(found) > 1 else 'ok'
    complete = not incomplete_keys and capacity_state in ('ok', 'field_missing')
    return CandidateSet(sprint_value, capacity_state, reason, complete, truncated, team_states, candidates, pages)


def build_candidate_set(scope, *, jira_search, capacity_config, budget, sprint_value=None, pool=None):
    """One candidate set for ``sprint_value`` (default the rendered value)."""
    value = sprint_value or scope.sprint_value
    plan, tasks = candidate_tasks(scope, value, capacity_config, jira_search)
    results = run_bounded(tasks, budget, pool=pool)
    return assemble_candidate_set(scope, value, capacity_config, plan, results)


# ---------------------------------------------------------------------------------------------
# Roles


@dataclass
class RoleSearch:
    complete: bool
    rejected: bool
    ticket_keys: set


def role_tasks(scope, active_sprint, capacity_config, jira_search, stop):
    project = str((capacity_config or {}).get('project') or '').strip()
    keys = [team.key for team in scope.teams if not team.unresolved]
    if capacity_config_state(capacity_config)[0] == 'not_configured' or not keys or not active_sprint:
        return [], []
    field_id = str((capacity_config or {}).get('fieldId') or '').strip()
    chunks, _over = plan_chunks(project, active_sprint, keys, candidate_fields(field_id))

    def task(chunk):
        result = search_chunk(jira_search, candidate_jql(project, active_sprint, chunk, role=True), ROLE_FIELDS,
                              stop=stop)
        if result.reason == 'status' and result.status is not None and 400 <= result.status < 500:
            stop.set()  # a rejected role clause: the remaining role chunks are not sent
        return result

    return chunks, [(lambda chunk=chunk: task(chunk)) for chunk in chunks]


def assemble_role_search(results, active_sprint):
    if not results:
        return RoleSearch(False, False, set())
    rejected = any(result is not _UNFINISHED and result.reason == 'status'
                   and result.status is not None and 400 <= result.status < 500 for result in results)
    complete = not rejected and all(result is not _UNFINISHED and result.complete for result in results)
    pattern = _summary_pattern(active_sprint)
    keys = set()
    if not rejected:
        for result in results:
            if result is _UNFINISHED:
                continue
            for issue in result.issues:
                if pattern.match(str((issue.get('fields') or {}).get('summary') or '').strip()):
                    keys.add(str(issue.get('key')))
    return RoleSearch(complete, rejected, keys)


@dataclass
class RoleResult:
    roles: dict
    complete: bool
    reason: str | None


def resolve_roles(candidate_set_active, role_search, *, join_evidence, viewer_account_id, scope):
    """Viewer role per Team from the active Sprint's tickets, plus the local Join evidence overlay.

    A negative role is complete only when both searches are complete and every Department Team
    is covered (no ``unresolved_name`` or ``incomplete`` Team).
    """
    roles = {team.team_id: None for team in scope.teams}
    if candidate_set_active is not None and not role_search.rejected:
        for team in scope.teams:
            found = set()
            for candidate in candidate_set_active.candidates.get(team.team_id) or []:
                if (candidate.get('reporter') or {}).get('accountId') == viewer_account_id:
                    found.add('team_lead')
                if (candidate.get('assignee') or {}).get('accountId') == viewer_account_id:
                    found.add('delivery_owner')
                if candidate['ticketKey'] in role_search.ticket_keys:
                    found.add('member')
            roles[team.team_id] = next((role for role in ROLE_PRECEDENCE if role in found), None)
    if join_evidence is not None and join_evidence.get('teamId') in roles and roles[join_evidence['teamId']] is None:
        roles[join_evidence['teamId']] = 'member'
    covered = candidate_set_active is not None and all(
        candidate_set_active.team_complete(team.team_id) for team in scope.teams)
    complete = bool(candidate_set_active is not None and candidate_set_active.complete
                    and role_search.complete and covered)
    reason = None if complete else ('rejected' if role_search.rejected else 'incomplete')
    return RoleResult(roles, complete, reason)


class JoinEvidenceStore:
    """Process-local Join evidence per (workspace, user, group); written by Join (Task 7)."""

    def __init__(self, ttl_seconds=JOIN_EVIDENCE_TTL_SECONDS, clock=time.monotonic, max_entries=4096):
        self._ttl = float(ttl_seconds)
        self._clock = clock
        self._max = int(max_entries)
        self._records = OrderedDict()
        self._lock = threading.Lock()

    @staticmethod
    def key(context, group_id):
        return (str(context.workspace_id), str(context.user_id), str(group_id))

    def record(self, context, group_id, *, team_id, ticket_key, sprint_value, status):
        with self._lock:
            key = self.key(context, group_id)
            self._records[key] = {'teamId': team_id, 'ticketKey': ticket_key, 'sprintValue': sprint_value,
                                  'status': status, 'recordedAt': self._clock()}
            self._records.move_to_end(key)
            while len(self._records) > self._max:
                self._records.popitem(last=False)

    def get(self, context, group_id):
        with self._lock:
            key = self.key(context, group_id)
            record = self._records.get(key)
            if record is not None and self._clock() - record['recordedAt'] >= self._ttl:
                self._records.pop(key, None)
                return None
            return dict(record) if record else None

    def drop(self, context, group_id, ticket_key=None):
        with self._lock:
            key = self.key(context, group_id)
            record = self._records.get(key)
            if record is not None and (ticket_key is None or record['ticketKey'] == ticket_key):
                self._records.pop(key, None)

    def clear(self):
        with self._lock:
            self._records.clear()


JOIN_EVIDENCE = JoinEvidenceStore()


def reconcile_join_evidence(context, scope, role_search, evidence_store, verify_watching, budget, pool=None):
    """Return the evidence that still counts after the search and one reserved ``isWatching`` read.

    Dropped when the role search returns the ticket (the source caught up) or one read says
    ``false``; a failed read (an error, a timeout, a refused reservation) keeps it.
    """
    record = evidence_store.get(context, scope.group_id)
    if record is None or record.get('sprintValue') != scope.active_sprint:
        return None
    if record['ticketKey'] in role_search.ticket_keys:
        evidence_store.drop(context, scope.group_id, record['ticketKey'])
        return None
    try:
        watching = call_with_deadline(lambda: verify_watching(record['ticketKey']), budget, pool=pool)
    except MyTeamRateLimited:
        watching = None
    except AuthError:
        raise
    except Exception:
        watching = None
    if watching is False:
        evidence_store.drop(context, scope.group_id, record['ticketKey'])
        return None
    return record


def is_watching(response):
    """``True``/``False`` from an ``?fields=watches`` read; ``None`` for anything not definite."""
    if response is None or getattr(response, 'status_code', None) != 200:
        return None
    try:
        value = ((response.json() or {}).get('fields') or {}).get('watches', {}).get('isWatching')
    except Exception:
        return None
    return value if isinstance(value, bool) else None


# ---------------------------------------------------------------------------------------------
# Teams payload


def join_verdict(scope, team_id, team_state, roles):
    """Provisional verdict in ``teams`` (it may only hide the button)."""
    if scope.sprint_state == 'unavailable':
        return False, 'sprint_state_unavailable'
    if scope.sprint_state != 'current':
        return False, 'not_current_sprint'
    if not roles.complete:
        return False, 'roles_incomplete'
    if any(role is not None for role in roles.roles.values()):
        return False, 'already_has_role'
    if team_state == 'duplicate':
        return False, 'duplicate_tickets'
    if team_state != 'ok':
        return False, 'no_ticket_for_team'
    return True, None


def teams_payload(scope, candidate_set, roles):
    rows = []
    for team in scope.teams:
        state = candidate_set.team_states.get(team.team_id, 'incomplete')
        candidates = candidate_set.candidates.get(team.team_id) or []
        eligible, refusal = join_verdict(scope, team.team_id, state, roles)
        rows.append({
            'catalogTeamId': team.team_id,
            'teamName': team.name,
            'nameResolved': team.name is not None,
            'role': roles.roles.get(team.team_id),
            'state': state,
            'joinEligible': eligible,
            'joinRefusal': refusal,
            'scenarioSizeCounted': bool(state == 'ok' and candidates[0]['wholeMatchKey'] == team.key.casefold()),
            'candidates': [{'ticketKey': item['ticketKey'], 'capacity': item['capacity']} for item in candidates],
        })
    rows.sort(key=lambda row: ((row['teamName'] or '').casefold(), row['catalogTeamId']))
    capacity_state = candidate_set.capacity_state
    if capacity_state in ('not_configured', 'capacity_unavailable'):
        status = 'unavailable'
    elif not candidate_set.complete or not roles.complete or candidate_set.truncated:
        status = 'partial'
    else:
        status = 'ok'
    return {
        'status': status,
        'enabled': capacity_state != 'not_configured',
        'capacityProjectVisible': capacity_state not in ('not_configured', 'capacity_unavailable'),
        'sprintState': scope.sprint_state,
        'sprintStateReason': scope.sprint_state_reason,
        'capacityState': capacity_state,
        'capacityConfigReason': candidate_set.capacity_config_reason,
        'activeSprint': scope.active_sprint,
        'rolesComplete': roles.complete,
        'rolesReason': roles.reason,
        'ticketsComplete': candidate_set.complete,
        'truncated': candidate_set.truncated,
        'teams': rows,
    }


@dataclass
class TeamsBuild:
    payload: dict
    candidate_set: CandidateSet
    roles: RoleResult
    # False when the payload is incomplete for a transient reason (deadline, attempt budget, a
    # failed page or 5xx); deterministic partial states (unresolved_name, sprintState
    # unavailable, a rejected role search) stay cacheable.
    cacheable: bool = False


def build_teams(context, scope, *, jira_search, verify_watching, capacity_config, budget,
                evidence_store=None, pool=None):
    """The whole ``teams`` computation: rendered candidates, active candidates and roles."""
    evidence_store = evidence_store or JOIN_EVIDENCE
    stop = threading.Event()
    active = scope.active_sprint
    rendered_plan, rendered = candidate_tasks(scope, scope.sprint_value, capacity_config, jira_search)
    if active and active != scope.sprint_value:
        active_plan, active_tasks = candidate_tasks(scope, active, capacity_config, jira_search)
    else:
        active_plan, active_tasks = None, []
    _role_chunks, roles_tasks = role_tasks(scope, active, capacity_config, jira_search, stop)
    results = run_bounded(rendered + active_tasks + roles_tasks, budget, pool=pool)
    first, second = len(rendered), len(rendered) + len(active_tasks)
    candidate_set = assemble_candidate_set(scope, scope.sprint_value, capacity_config, rendered_plan,
                                           results[:first])
    if active_plan is not None:
        active_set = assemble_candidate_set(scope, active, capacity_config, active_plan, results[first:second])
    else:
        active_set = candidate_set if active else None
    role_search = assemble_role_search(results[second:], active) if active else RoleSearch(False, False, set())
    evidence = None
    if active:
        evidence = reconcile_join_evidence(context, scope, role_search, evidence_store, verify_watching,
                                           budget, pool=pool)
    roles = resolve_roles(active_set, role_search, join_evidence=evidence,
                          viewer_account_id=context.atlassian_account_id, scope=scope)
    transient = (budget.expired or not candidate_set.complete
                 or (active_plan is not None and not active_set.complete)
                 or (bool(roles_tasks) and not role_search.complete and not role_search.rejected))
    if budget.expired:
        candidate_set.truncated = True
    payload = teams_payload(scope, candidate_set, roles)
    # The Jira capacity write is allowed only on a verified configuration (the route's `mutationEnabled` check), so My Team can offer it.
    payload['capacityMutationEnabled'] = bool(capacity_config) and capacity_config.get('mutationEnabled') is True and not capacity_config.get('requiresResolution')
    if budget.expired:  # deadline or attempt exhaustion: a 200 partial envelope, never a 502
        payload.update(status='partial' if payload['status'] != 'unavailable' else 'unavailable',
                       truncated=True, ticketsComplete=False, rolesComplete=False,
                       rolesReason=payload['rolesReason'] or 'incomplete')
        if candidate_set.pages_read == 0 and payload['capacityState'] in ('ok', 'field_missing'):
            payload['capacityState'] = 'failed'
    return TeamsBuild(payload, candidate_set, roles, cacheable=not transient)


# ---------------------------------------------------------------------------------------------
# Roster


@dataclass
class RosterResult:
    roster_status: str
    ticket_key: str | None
    capacity: float | None = None
    lead: dict | None = None
    delivery_owner: dict | None = None
    people: list = field(default_factory=list)
    watcher_count: int | None = None
    issue_read_ok: bool = False
    capacity_readable: bool = True
    ticket_id: str | None = None


def _roster_people(lead, delivery_owner, watchers):
    people = OrderedDict()

    def add(person, role):
        if not person:
            return
        entry = people.setdefault(person['accountId'], {**person, 'roles': []})
        if role and role not in entry['roles']:
            entry['roles'].append(role)

    add(lead, 'team_lead')
    add(delivery_owner, 'delivery_owner')
    for watcher in watchers:
        add(watcher, 'member')
    return sorted(people.values(), key=lambda person: ((person['displayName'] or '').casefold(), person['accountId']))


def fetch_roster(candidate, *, jira_get, viewer_account_id, capacity_field_id=None, progress=None):
    """One issue read and one watchers read for ``candidate``; typed states, never a guess.

    ``progress`` (a ``RosterResult``) receives what was read so a deadline can return it.
    """
    key = candidate['ticketKey']
    result = progress if progress is not None else RosterResult('unavailable', key)
    result.ticket_key = key
    result.capacity = candidate.get('capacity')
    fields = 'reporter,assignee,watches' + (f',{capacity_field_id}' if capacity_field_id else '')
    try:
        issue = jira_get(f'/rest/api/3/issue/{key}', params={'fields': fields})
    except MyTeamBudgetExhausted:
        result.roster_status = 'unavailable'
        return result
    if issue.status_code == 429:
        raise MyTeamRateLimited(retry_after_seconds(issue))
    if issue.status_code == 401:
        raise AuthError('auth_required', 'Atlassian authentication is required.')
    if issue.status_code in (403, 404):
        result.roster_status = 'ticket_unreadable'
        return result
    if issue.status_code != 200:
        result.roster_status = 'unavailable'
        return result
    try:
        issue_fields = (issue.json() or {}).get('fields') or {}
    except Exception:
        result.roster_status = 'unavailable'
        return result
    result.issue_read_ok = True
    result.lead = _person(issue_fields.get('reporter'))
    result.delivery_owner = _person(issue_fields.get('assignee'))
    if capacity_field_id and capacity_field_id in issue_fields:
        result.capacity = _jira_capacity_value(issue_fields.get(capacity_field_id))
        result.capacity_readable = _capacity_readable(issue_fields.get(capacity_field_id))
    watches = issue_fields.get('watches') if isinstance(issue_fields.get('watches'), dict) else {}
    watch_count = watches.get('watchCount') if isinstance(watches.get('watchCount'), int) else None
    result.people = _roster_people(result.lead, result.delivery_owner, [])
    try:
        response = jira_get(f'/rest/api/3/issue/{key}/watchers')
    except MyTeamBudgetExhausted:
        result.roster_status = 'unavailable'
        return result
    if response.status_code == 429:
        raise MyTeamRateLimited(retry_after_seconds(response))
    if response.status_code == 401:
        raise AuthError('auth_required', 'Atlassian authentication is required.')
    if response.status_code == 403:
        result.roster_status = 'restricted'
        result.watcher_count = watch_count
        return result
    if response.status_code != 200:
        result.roster_status = 'unavailable'
        return result
    try:
        body = response.json() or {}
        raw_watchers = body.get('watchers') or []
    except Exception:
        result.roster_status = 'unavailable'
        return result
    if isinstance(body.get('watchCount'), int):
        watch_count = body['watchCount']
    watchers = [person for person in (_person(item) for item in raw_watchers) if person]
    result.watcher_count = watch_count
    result.people = _roster_people(result.lead, result.delivery_owner, watchers)
    if not watchers:
        result.roster_status = 'restricted' if (watch_count or 0) > 0 else 'empty'
    elif watch_count is not None and len(watchers) < watch_count:
        result.roster_status = 'partial'
    else:
        result.roster_status = 'ok'
    return result


# ---------------------------------------------------------------------------------------------
# Cache, epochs, generations


def digest(value):
    encoded = json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, default=str)
    return hashlib.sha256(encoded.encode('utf-8')).hexdigest()


class MyTeamCache:
    """LRU + TTL entries, in-flight futures, per-key epochs and per-(workspace, user, group) generations.

    Every check-and-write of a publication happens under one lock (the ``publish_result``
    pattern), so a computation that started before a forced read or a Join invalidation never
    overwrites a newer entry.
    """

    def __init__(self, ttl_seconds=300, max_entries=128, clock=time.monotonic, marker_entries=1024):
        self.ttl = float(ttl_seconds)
        self.max_entries = int(max_entries)
        self._clock = clock
        self._marker_entries = int(marker_entries)
        self.lock = threading.RLock()
        self.entries = OrderedDict()
        self.inflight = {}
        # Bounded like the markers. Values come from one monotonic counter; a dropped key reads
        # the floor (the largest value ever dropped), so work that started under an older value
        # can never publish after its key was dropped.
        self.epochs = OrderedDict()
        self.generations = OrderedDict()
        self._counter = 0
        self._epoch_floor = 0
        self._generation_floor = 0
        self.evicted = OrderedDict()
        self.failed = OrderedDict()

    def _mark(self, store, key):
        store[key] = True
        store.move_to_end(key)
        while len(store) > self._marker_entries:
            store.popitem(last=False)

    def _next(self):
        self._counter += 1
        return self._counter

    def _epoch(self, key):
        return self.epochs.get(key, self._epoch_floor)

    def _generation(self, partition):
        return self.generations.get(partition, self._generation_floor)

    def _trim_epochs(self):
        if len(self.epochs) <= self._marker_entries:
            return
        busy = {key for key, _epoch in self.inflight}
        for key in [key for key in self.epochs if key not in busy]:
            if len(self.epochs) <= self._marker_entries:
                break
            self._epoch_floor = max(self._epoch_floor, self.epochs.pop(key))

    def _trim_generations(self):
        while len(self.generations) > self._marker_entries:
            _partition, value = self.generations.popitem(last=False)
            self._generation_floor = max(self._generation_floor, value)

    def generation(self, partition):
        with self.lock:
            return self._generation(partition)

    def bump_generation(self, partition):
        """A Join that records evidence: drop the user's Department entries and fence old work."""
        with self.lock:
            value = self.generations[partition] = self._next()
            self.generations.move_to_end(partition)
            for key in [key for key in self.entries if key[:len(partition)] == partition]:
                self.entries.pop(key, None)
            self._trim_generations()
            return value

    def epoch(self, key):
        with self.lock:
            return self._epoch(key)

    def bump_epoch(self, key):
        with self.lock:
            value = self.epochs[key] = self._next()
            self.epochs.move_to_end(key)
            self._trim_epochs()
            return value

    def get(self, key):
        """``(entry, None)`` or ``(None, 'missing'|'evicted'|'failed')``."""
        with self.lock:
            entry = self.entries.get(key)
            if entry is not None and self._clock() - entry['storedAt'] >= self.ttl:
                self.entries.pop(key, None)
                self._mark(self.evicted, key)
                entry = None
            if entry is not None:
                self.entries.move_to_end(key)
                return entry, None
            if key in self.failed:
                return None, 'failed'
            if key in self.evicted:
                return None, 'evicted'
            return None, 'missing'

    def publish(self, key, value, *, epoch, partition, generation, epoch_keys=()):
        """Store ``value`` only if the epoch(s) and generation it started under are current."""
        with self.lock:
            if self._generation(partition) != generation:
                return False
            if self._epoch(key) != epoch:
                return False
            for other_key, other_epoch in epoch_keys:
                if self._epoch(other_key) != other_epoch:
                    return False
            self.entries[key] = {**value, 'storedAt': self._clock()}
            self.entries.move_to_end(key)
            self.failed.pop(key, None)
            self.evicted.pop(key, None)
            while len(self.entries) > self.max_entries:
                old_key, _ = self.entries.popitem(last=False)
                self._mark(self.evicted, old_key)
            return True

    def mark_failed(self, key, *, epoch, partition, generation):
        with self.lock:
            if self._generation(partition) == generation and self._epoch(key) == epoch:
                self.entries.pop(key, None)
                self._mark(self.failed, key)

    def inflight_future(self, key, epoch):
        """``(future, owner)``: an ordinary request joins the future of the current epoch only."""
        with self.lock:
            future = self.inflight.get((key, epoch))
            if future is not None:
                return future, False
            future = Future()
            self.inflight[(key, epoch)] = future
            return future, True

    def retire(self, key, epoch, future):
        with self.lock:
            if self.inflight.get((key, epoch)) is future:
                self.inflight.pop((key, epoch), None)

    def clear(self):
        with self.lock:
            self.entries.clear()
            self.inflight.clear()
            self.epochs.clear()
            self.generations.clear()
            self._counter = self._epoch_floor = self._generation_floor = 0
            self.evicted.clear()
            self.failed.clear()


# One store for candidate and roster entries so epochs and generations share one lock.
CANDIDATE_CACHE = MyTeamCache()
ROSTER_CACHE = CANDIDATE_CACHE


def generation_partition(context, group_id):
    return (str(context.workspace_id), str(context.user_id), str(group_id))


def invalidate_my_team(context, group_id):
    """A Join that recorded evidence: bump the user's Department generation (Task 7 calls this)."""
    return CANDIDATE_CACHE.bump_generation(generation_partition(context, group_id))

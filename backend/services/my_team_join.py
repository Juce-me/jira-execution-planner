"""My Team Join team: the signed-in user's own watcher entry on one capacity ticket (spec sections 5 and 8).

Every Jira call goes through an injected callable (the route binds the My Team transport and the
captured auth context), so this module never imports ``jira_server`` or a routes module and holds
no credential. The write is one attempt; the pre-write role and ticket checks are always live and
never read, repair or publish the candidate cache. The browser sends only ``{group, team, sprint}``:
the ticket key and the account id are resolved here, on the server.
"""

import threading
from collections import OrderedDict
from datetime import datetime, timezone

from backend.auth.jira_auth import AuthError
from backend.services import my_team as team_service
from backend.services.capacity import normalize_capacity_team_name
from backend.services.my_team import MyTeamError, MyTeamRateLimited
from backend.services.my_team_transport import MyTeamBudgetExhausted, clamp_write_timeout, retry_after_seconds

JOIN_COOLDOWN_SECONDS = 8.0
# Provisional starting values (decided 2026-12-10); Task 7 Step 0 records the final ones.
DISPATCH_MIN_REMAINING_SECONDS = 12.0
LOCK_WAIT_SECONDS = 25.0

REFUSAL_MESSAGES = {
    'not_current_sprint': 'You can join a Team only for the current Sprint.',
    'sprint_state_unavailable': 'The Sprint state is unavailable, so Join is paused.',
    'roles_incomplete': 'Your roles could not be fully checked, so Join is paused.',
    'already_has_role': 'You already have a role in this Department.',
    'no_ticket_for_team': 'This Team has no capacity ticket for the Sprint.',
    'duplicate_tickets': 'More than one capacity ticket matches this Team.',
    'ticket_unreadable': 'The capacity ticket could not be read.',
    'stale_ticket': 'This ticket changed. Recheck to read it again.',
}


def refusal(code):
    return MyTeamError(code, 409, REFUSAL_MESSAGES[code])


class JoinLocks:
    """One process-local lock per (workspace, user, group); joins of one user and Department serialize."""

    def __init__(self, max_entries=2048):
        self._locks = OrderedDict()
        self._guard = threading.Lock()
        self._max = int(max_entries)

    def lock(self, context, group_id):
        key = team_service.generation_partition(context, group_id)
        with self._guard:
            lock = self._locks.get(key)
            if lock is None:
                lock = self._locks[key] = threading.Lock()
            self._locks.move_to_end(key)
            # Only an unheld lock is ever dropped, so a waiting Join never loses its lock.
            for stale in [name for name, held in self._locks.items() if not held.locked()]:
                if len(self._locks) <= self._max:
                    break
                self._locks.pop(stale, None)
            return lock


JOIN_LOCKS = JoinLocks()


def _now():
    return datetime.now(timezone.utc)


def catalog_authorizes_write(context, sources, load_snapshot, now=None):
    """True only when every required Sprint source holds a payload that is not pending, not failed and fresh.

    ``admit_sprint_source`` serves a stale held payload and fails closed only when none is held, so a
    stale catalog must not authorize a write (spec section 8).
    """
    now = now or _now()
    identities = False
    for config in sources or ():
        if config is None or not getattr(config, 'sprint_identity', None):
            continue
        identities = True
        snapshot = load_snapshot(context, config)
        if snapshot.payload is None or getattr(snapshot, 'refresh_status', None) in ('pending', 'failed'):
            return False
        due = getattr(snapshot, 'next_refresh_at', None)
        if due is None or due <= now:
            return False
    return identities


def _classify(results):
    """``'deadline' | 'upstream' | None`` for an unfinished or failed search; a 429 or 401 raised already."""
    worst = None
    for result in results:
        if result is team_service.UNFINISHED:
            return 'deadline'
        if result.complete:
            continue
        if result.reason in ('budget', 'deadline'):
            return 'deadline'
        if result.reason == 'error' or (result.reason == 'status' and (result.status or 0) >= 500):
            worst = 'upstream'
    return worst


def _ticket_names_team(summary, sprint_value, team_key):
    """The anchored ``Team info <Sprint> - <Team>`` summary, the Team being the whole suffix or one comma part."""
    match = team_service._summary_pattern(sprint_value).match(str(summary or '').strip())
    if not match or not team_key:
        return False
    suffix = match.group('suffix')
    names = {(normalize_capacity_team_name(suffix) or '').casefold()}
    names.update((normalize_capacity_team_name(part) or '').casefold() for part in suffix.split(','))
    names.discard('')
    return team_key.casefold() in names


def _read_ticket(jira_get, ticket_key, capacity_config, scope, team):
    """Live read of the single ticket: its project and anchored summary must still name this Team and Sprint."""
    field_id = str((capacity_config or {}).get('fieldId') or '').strip()
    fields = 'project,summary' + (f',{field_id}' if field_id else '')
    try:
        response = jira_get(f'/rest/api/3/issue/{ticket_key}', params={'fields': fields})
    except MyTeamBudgetExhausted:
        raise MyTeamError('jira_my_team_failed', 502, 'Jira could not complete the request.', reason='deadline')
    status = response.status_code
    if status == 429:
        raise MyTeamRateLimited(retry_after_seconds(response))
    if status == 401:
        raise AuthError('auth_required', 'Atlassian authentication is required.')
    if status in (403, 404):
        raise refusal('ticket_unreadable')
    if status != 200:
        raise MyTeamError('jira_my_team_failed', 502, 'Jira could not complete the request.', reason='upstream')
    try:
        fields_body = (response.json() or {}).get('fields') or {}
        project = str((fields_body.get('project') or {}).get('key') or '').strip().upper()
        summary = fields_body.get('summary')
    except Exception:
        raise MyTeamError('jira_my_team_failed', 502, 'Jira could not complete the request.', reason='upstream')
    expected = str((capacity_config or {}).get('project') or '').strip().upper()
    if not expected or project != expected or not _ticket_names_team(summary, scope.active_sprint, team.key):
        raise refusal('stale_ticket')


def check_eligibility(context, scope, team, *, jira_search, jira_get, verify_watching, capacity_config, budget,
                      evidence_store, pool=None):
    """The live pre-write recheck; returns the Team's single ticket key or raises a typed refusal.

    The active-Sprint candidate set is rebuilt here, never read from the cache; the complete active-Sprint
    role search and the one evidence read share the pre-write attempts that are not reserved.
    """
    stop = threading.Event()
    plan, candidate_tasks = team_service.candidate_tasks(scope, scope.active_sprint, capacity_config, jira_search)
    _chunks, role_task_list = team_service.role_tasks(scope, scope.active_sprint, capacity_config, jira_search, stop)
    results = team_service.run_bounded(candidate_tasks + role_task_list, budget, pool=pool)
    failure = _classify(results)
    if failure is not None or budget.expired:
        raise MyTeamError('jira_my_team_failed', 502, 'Jira could not complete the request.',
                          reason='upstream' if failure == 'upstream' and not budget.expired else 'deadline')
    active_set = team_service.assemble_candidate_set(scope, scope.active_sprint, capacity_config, plan,
                                                     results[:len(candidate_tasks)])
    role_search = team_service.assemble_role_search(results[len(candidate_tasks):], scope.active_sprint)
    evidence = team_service.reconcile_join_evidence(context, scope, role_search, evidence_store, verify_watching,
                                                    budget, pool=pool)
    if budget.expired:
        raise MyTeamError('jira_my_team_failed', 502, 'Jira could not complete the request.', reason='deadline')
    roles = team_service.resolve_roles(active_set, role_search, join_evidence=evidence,
                                       viewer_account_id=context.atlassian_account_id, scope=scope)
    state = active_set.team_states.get(team.team_id, 'incomplete')
    eligible, code = team_service.join_verdict(scope, team.team_id, state, roles)
    if not eligible:
        raise refusal(code)
    ticket_key = active_set.candidates[team.team_id][0]['ticketKey']
    _read_ticket(jira_get, ticket_key, capacity_config, scope, team)
    return ticket_key


def _unknown(retry_after=None):
    extra = {'retry_after': retry_after} if retry_after is not None else {}
    return MyTeamError('join_outcome_unknown', 503,
                       'Jira did not confirm the change. Your role is being checked before Join is offered again.',
                       **extra)


def write_and_confirm(context, scope, team, ticket_key, *, jira_write, confirm_watching, budget, evidence_store,
                      invalidate):
    """One write attempt, then the readback of the viewer's own ``watches.isWatching``."""
    # The dispatch gate: enough of the deadline and the reserved confirmation attempts left.
    if (budget.expired or budget.remaining_seconds() < DISPATCH_MIN_REMAINING_SECONDS
            or budget.limit - budget.attempts < budget.reserved):
        raise MyTeamError('jira_my_team_failed', 502, 'Jira could not complete the request.', reason='deadline')
    timeout = clamp_write_timeout(budget)
    record = dict(team_id=team.team_id, ticket_key=ticket_key, sprint_value=scope.active_sprint)
    try:
        response = jira_write(ticket_key, context.atlassian_account_id, timeout)
    except AuthError:
        raise  # sent nothing Jira accepted: a terminal 401, no evidence
    except Exception:
        response = None  # a timeout or a connection error: the write may have landed
    status = getattr(response, 'status_code', None)
    if status == 429:
        raise MyTeamRateLimited(retry_after_seconds(response))  # Jira sends it before processing
    if status == 401:
        raise AuthError('auth_required', 'Atlassian authentication is required.')
    if status == 403:
        raise MyTeamError('not_permitted_by_jira', 403, 'Jira did not allow you to watch this ticket. Nothing was changed.')
    if status == 404:
        raise refusal('stale_ticket')
    if status is not None and 400 <= status < 500:
        raise MyTeamError('jira_my_team_failed', 502, 'Jira could not complete the request.', reason='upstream')
    # Accepted (2xx), a 5xx or no answer: the write may have landed. Evidence first, before the lock is released.
    evidence_store.record(context, scope.group_id, status='pending', **record)
    invalidate(context, scope.group_id)
    retry_after = None
    watching = None
    try:
        confirmation = confirm_watching(ticket_key)
        if getattr(confirmation, 'status_code', None) == 429:
            retry_after = retry_after_seconds(confirmation)
        else:
            watching = team_service.is_watching(confirmation)
    except AuthError:
        raise
    except Exception:
        watching = None
    if watching is True:
        evidence_store.record(context, scope.group_id, status='confirmed', **record)
        invalidate(context, scope.group_id)
        return {'status': 'joined', 'role': 'member'}
    raise _unknown(retry_after)


JOIN_BODY_KEYS = frozenset({'group', 'team', 'sprint'})
MAX_BODY_VALUE_LENGTH = 128


def parse_body(payload):
    """The exact ``{group, team, sprint}`` body; anything else (a ticket key, an account id) is refused."""
    if not isinstance(payload, dict) or set(payload) != JOIN_BODY_KEYS:
        raise team_service.invalid_input()
    values = {}
    for name in sorted(JOIN_BODY_KEYS):
        value = payload[name]
        if not isinstance(value, str) or not value.strip() or len(value.strip()) > MAX_BODY_VALUE_LENGTH:
            raise team_service.invalid_input()
        values[name] = value.strip()
    if len(values['team']) > 80 or not team_service.SPRINT_VALUE_RE.match(values['sprint']):
        raise team_service.invalid_input()
    return values['group'], values['team'], values['sprint']


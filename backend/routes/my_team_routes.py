"""My Team routes for Teams, roster, worklogs and Join.

Signed-in user's OAuth context only. Every response, failures included, carries
``Cache-Control: no-store``. The route layer reads the shared groups (read-only), the Team
catalog, the Capacity configuration and the Sprint catalog sources, then hands injected Jira
callables bound to the My Team transport to ``backend.services.my_team``.
"""

import dataclasses
import re
import threading
from concurrent.futures import TimeoutError as FutureTimeoutError
from time import perf_counter
from dataclasses import dataclass
from datetime import datetime, time, timedelta, timezone

from flask import Blueprint, current_app, jsonify, make_response, request
from sqlalchemy.exc import OperationalError

from backend.auth.cache_policy import build_jira_home_process_cache_key, jira_home_partitioned_process_cache_enabled
from backend.auth.jira_auth import AuthError
from backend.config.repository import ConfigStorageError
from backend.db import engine as db_engine
from backend.db.engine import DatabaseConfigurationError
from backend.services import my_team as service
from backend.services import my_team_join as join_service
from backend.services import my_team_worklogs as worklogs
from backend.services import my_team_snapshot_reads as snapshots
from backend.services import shared_group_config
from backend.services.epic_refresh import EpicRefreshLimiter
from backend.services.my_team_transport import MyTeamBudget, my_team_call
from backend.services.team_catalog import normalize_team_catalog, normalize_team_catalog_meta
from backend.services.work_structure import WorkConfigError
from backend.services.workspace_dashboard_config import WorkspaceConfigFenceUnavailable, load_workspace_team_catalog
from . import bind_server_globals, work_request, work_structure_routes

bp = Blueprint('my_team_routes', __name__)

REFRESH_INTERVAL_SECONDS = 8.0
BUSY_RETRY_AFTER_SECONDS = 2
TEAMS_LIMITER = EpicRefreshLimiter(REFRESH_INTERVAL_SECONDS)
ROSTER_LIMITER = EpicRefreshLimiter(REFRESH_INTERVAL_SECONDS)
WORKLOG_LIMITER = EpicRefreshLimiter(REFRESH_INTERVAL_SECONDS)
WORKLOG_MISS_LIMITER = EpicRefreshLimiter(REFRESH_INTERVAL_SECONDS)
# A double-click throttle per (workspace, user, Department); it carries no uniqueness guarantee (spec section 5).
JOIN_LIMITER = EpicRefreshLimiter(join_service.JOIN_COOLDOWN_SECONDS)
COLD_BUILDS = threading.BoundedSemaphore(8)
MAX_GROUP_ID_LENGTH = 128
MAX_TEAM_ID_LENGTH = 80
_STORAGE_ERRORS = (ConfigStorageError, DatabaseConfigurationError, WorkspaceConfigFenceUnavailable, OperationalError)


def _server():
    """The bound ``jira_server`` names (its constants and dispatchers), read at call time."""
    bound = {}
    server = bind_server_globals(bound)
    return server, bound


@bp.after_request
def _no_store(response):
    response.headers['Cache-Control'] = 'no-store'
    return response


def _respond(payload, status=200, *, retry_after=None):
    response = jsonify(payload)
    response.status_code = status
    response.headers['Cache-Control'] = 'no-store'
    if retry_after is not None:
        response.headers['Retry-After'] = str(int(retry_after))
    return response


def _error(code, status, message, *, retry_after=None, **extra):
    body = {'error': code, 'status': 'error', 'message': message, **extra}
    if retry_after is not None:
        body['retryAfterSeconds'] = int(retry_after)
    return _respond(body, status, retry_after=retry_after)


def _service_error(error):
    extra = dict(error.extra)
    retry_after = extra.pop('retry_after', None)
    return _error(error.code, error.status, error.message, retry_after=retry_after, **extra)


def _auth_error(error):
    if error.code == 'auth_required':
        payload, status = _server()[0].oauth_auth_required_payload()
        return _respond(payload, status)
    return _error(error.code, 401, 'Your Jira connection needs to be reconnected.')


def _storage_unavailable():
    return _error('config_storage_unavailable', 503, 'Configuration storage is unavailable.')


def _rate_limited(error):
    return _error('jira_rate_limited', 429, 'Jira is rate limiting requests.', retry_after=error.retry_after)


def _upstream_failed():
    return _error('jira_my_team_failed', 502, 'Jira could not complete the request.', reason='upstream')


def _args(allowed, required):
    if set(request.args) - set(allowed) or any(len(request.args.getlist(name)) != 1 for name in request.args):
        raise service.invalid_input()
    values = {name: request.args.get(name, '').strip() for name in allowed}
    if any(not values[name] for name in required):
        raise service.invalid_input()
    if values.get('refresh', '') not in ('', 'true', 'false'):
        raise service.invalid_input('refresh must be true or false.')
    if len(values['group']) > MAX_GROUP_ID_LENGTH or not service.SPRINT_VALUE_RE.match(values['sprint']):
        raise service.invalid_input()
    if 'team' in values and len(values['team']) > MAX_TEAM_ID_LENGTH:
        raise service.invalid_input()
    if values.get('ticket') and not service.ISSUE_KEY_RE.match(values['ticket']):
        raise service.invalid_input('The ticket is not one of this Team\'s candidates.')
    values['refresh'] = values.get('refresh') == 'true'
    return values


@dataclass(frozen=True)
class Inputs:
    groups: dict
    sources: list
    catalog: dict
    catalog_meta: dict
    capacity_config: dict


def load_inputs(context):
    """Read-only reads of the group, catalog sources, Team names and Capacity config."""
    server, _bound = _server()
    with db_engine.session_scope() as session:
        groups = shared_group_config.current_shared_groups_config(session, context)
        sources = server.resolve_request_catalog_sources(session, context)
        if sources is None:
            sources = [server.resolve_request_effective_catalog_config(session, context)]
    raw = load_workspace_team_catalog(context) or {}
    catalog = raw.get('catalog') if isinstance(raw, dict) and 'catalog' in raw else raw
    meta = raw.get('meta') if isinstance(raw, dict) else None
    capacity = server.load_request_capacity_config(context) or {}
    return Inputs(groups or {}, list(sources or []), normalize_team_catalog(catalog or {}),
                  normalize_team_catalog_meta(meta), dict(capacity))


def snapshot_loader(context, config):
    return service.default_snapshot_loader(context, config)


def _admit(names, required, *, args=None, before_scope=None):
    """Validate input, resolve the context and the scope; ``(state, None)`` or ``(None, response)``.

    ``args`` are already-validated values (the Join body); ``before_scope(context)`` may refuse after the
    context is admitted and before any group, catalog or Jira read (the Join cooldown).
    """
    if args is None:
        try:
            args = _args(names, required)
        except service.MyTeamError as error:
            return None, _service_error(error)
    server, bound = _server()
    try:
        context = server.current_request_auth_context()
    except AuthError as error:
        return None, _auth_error(error)
    if not jira_home_partitioned_process_cache_enabled(context):
        return None, _error('my_team_context_unsupported', 503, 'My Team is not available for this sign-in.')
    if before_scope is not None:
        refused = before_scope(context)
        if refused is not None:
            return None, refused
    try:
        inputs = load_inputs(context)
        scope = service.resolve_scope(
            context, args['group'], args['sprint'], sources=inputs.sources, load_snapshot=snapshot_loader,
            max_teams=bound['GROUPS_MAX_TEAMS'], groups=inputs.groups, team_catalog=inputs.catalog)
    except service.MyTeamError as error:
        return None, _service_error(error)
    except AuthError as error:
        return None, _auth_error(error)
    except WorkConfigError as error:
        body, status = error.response()
        return None, _respond(body, status)
    except _STORAGE_ERRORS:
        return None, _storage_unavailable()
    partition = service.generation_partition(context, scope.group_id)
    generation = service.CANDIDATE_CACHE.generation(partition)
    auth_part = build_jira_home_process_cache_key(context, 'my-team')
    scope_digest = service.digest({
        'teams': [[team.team_id, team.name] for team in scope.teams],
        'groupRevision': scope.group_revision,
        'catalogMeta': inputs.catalog_meta,
        'capacity': {key: inputs.capacity_config.get(key) for key in ('project', 'fieldId', 'configRevision',
                                                                     'requiresResolution', 'mutationEnabled')},
        'activeSprint': scope.active_sprint,
        'sprintCatalog': scope.catalog_digest,
        'sources': sorted(repr((getattr(item, 'configuration_id', None), getattr(item, 'configuration_revision', None),
                                getattr(item, 'config_digest', None), getattr(item, 'source_digest', None)))
                          for item in inputs.sources),
    })
    key = partition + (generation, auth_part, scope_digest, scope.sprint_value)
    return {
        'args': args, 'server': server, 'context': context, 'inputs': inputs, 'scope': scope,
        'partition': partition, 'generation': generation, 'key': key, 'limiter_scope': repr(auth_part),
    }, None


def _limit(limiter, state, bucket):
    if not state['args']['refresh']:
        return None
    wait_seconds = limiter.retry_after(state['limiter_scope'], bucket)
    if wait_seconds:
        return _error('my_team_refresh_rate_limited', 429, 'Refresh was just requested; try again shortly.',
                      retry_after=wait_seconds)
    return None


class _Busy(Exception):
    pass


def _jira_callables(state, budget):
    server, context = state['server'], state['context']

    def jira_search(payload):
        return my_team_call(budget, server.current_jira_search, payload, context=context)

    def jira_get(path, params=None):
        return my_team_call(budget, server.current_jira_get, path, params=params, context=context)

    def verify_watching(ticket_key):
        return service.is_watching(my_team_call(
            budget, server.current_jira_get, f'/rest/api/3/issue/{ticket_key}', params={'fields': 'watches'},
            context=context, use_reserve=True))

    return jira_search, jira_get, verify_watching


@bp.route('/api/my-team/teams', methods=['GET'])
def my_team_teams():
    state, failure = _admit(('group', 'sprint', 'refresh'), ('group', 'sprint'))
    if failure is not None:
        return failure
    scope, key, cache = state['scope'], state['key'], service.CANDIDATE_CACHE
    limited = _limit(TEAMS_LIMITER, state, f'teams:{scope.group_id}:{scope.sprint_value}')
    if limited is not None:
        return limited
    refresh = state['args']['refresh']
    if not refresh:
        entry, _reason = cache.get(key)
        if entry is not None and entry['payloadCacheable']:
            return _respond(entry['payload'])
        epoch = cache.epoch(key)
    else:
        epoch = cache.bump_epoch(key)  # a forced read never joins work that started before it
    future, owner = cache.inflight_future(key, epoch)
    if not owner:
        try:
            return _respond(future.result(timeout=service.ROUTE_WAIT_SECONDS))
        except FutureTimeoutError:
            return _upstream_failed()
        except Exception as error:  # the owner's outcome, mapped the same way
            return _teams_failure(error)
    if not COLD_BUILDS.acquire(blocking=False):
        cache.retire(key, epoch, future)
        future.set_exception(_Busy())
        return _error('my_team_busy', 429, 'My Team is busy; try again shortly.',
                      retry_after=BUSY_RETRY_AFTER_SECONDS)
    try:
        payload = _build_teams(state, epoch)
        future.set_result(payload)
        return _respond(payload)
    except Exception as error:
        # A 429, an auth failure or an unexpected error: a following roster reports 'failed'.
        cache.mark_failed(key, epoch=epoch, partition=state['partition'], generation=state['generation'])
        future.set_exception(error)
        return _teams_failure(error)
    finally:
        COLD_BUILDS.release()
        cache.retire(key, epoch, future)


def _teams_failure(error):
    if isinstance(error, _Busy):
        return _error('my_team_busy', 429, 'My Team is busy; try again shortly.', retry_after=BUSY_RETRY_AFTER_SECONDS)
    if isinstance(error, service.MyTeamRateLimited):
        return _rate_limited(error)
    if isinstance(error, AuthError):
        return _auth_error(error)
    service.log_failure('teams', error)
    return _upstream_failed()


def _build_teams(state, epoch):
    server, scope, key, cache = state['server'], state['scope'], state['key'], service.CANDIDATE_CACHE
    budget = MyTeamBudget('teams', base_session=server.HTTP_SESSION)
    jira_search, _jira_get, verify_watching = _jira_callables(state, budget)
    build = service.build_teams(
        state['context'], scope, jira_search=jira_search, verify_watching=verify_watching,
        capacity_config=state['inputs'].capacity_config, budget=budget)
    payload = build.payload
    if build.candidate_set.complete and not budget.expired:
        value = {
            'payload': payload,
            'payloadCacheable': build.cacheable,
            'candidateSet': build.candidate_set,
            'teamRows': {row['catalogTeamId']: row for row in payload['teams']},
            'capacityFieldId': str(state['inputs'].capacity_config.get('fieldId') or '').strip(),
        }
        published = cache.publish(key, value, epoch=epoch, partition=state['partition'],
                                  generation=state['generation'])
    else:
        cache.mark_failed(key, epoch=epoch, partition=state['partition'], generation=state['generation'])
        published = False
    if not published and not state['args']['refresh'] and cache.epoch(key) != epoch:
        newer, _reason = cache.get(key)  # an ordinary build that lost adopts the newer forced result
        if newer is not None:
            return newer['payload']
    return payload


def _roster_body(roster_status, *, candidates_reason=None, join=(False, None), ticket_key=None, candidates=(),
                 sprint, result=None, viewer):
    unavailable = roster_status in ('unavailable', 'candidates_unavailable')
    return {
        'status': 'unavailable' if unavailable else 'ok',
        'rosterStatus': roster_status,
        'candidatesReason': candidates_reason,
        'joinEligible': bool(join[0]),
        'joinRefusal': join[1],
        'ticketKey': ticket_key,
        'candidates': [{'ticketKey': item['ticketKey'], 'capacity': item['capacity'], 'wholeMatchKey': item.get('wholeMatchKey'),
                        'sprintToken': item.get('sprintToken'), 'capacityReadable': item.get('capacityReadable', True)} for item in candidates],
        'sprint': sprint,
        'capacity': result.capacity if result is not None else None,
        'capacityReadable': result.capacity_readable if result is not None else True,
        'lead': result.lead if result is not None else None,
        'deliveryOwner': result.delivery_owner if result is not None else None,
        'people': list(result.people) if result is not None else [],
        'watcherCount': result.watcher_count if result is not None else None,
        'viewerAccountId': viewer,
    }


@bp.route('/api/my-team/roster', methods=['GET'])
def my_team_roster():
    state, failure = _admit(('group', 'sprint', 'team', 'ticket', 'refresh'), ('group', 'sprint', 'team'))
    if failure is not None:
        return failure
    args, scope, key = state['args'], state['scope'], state['key']
    viewer = state['context'].atlassian_account_id
    team = scope.team(args['team'])
    if team is None:
        return _service_error(service.invalid_input('The Team is not one of this Department.'))
    limited = _limit(ROSTER_LIMITER, state, f'roster:{scope.group_id}:{scope.sprint_value}:{team.team_id}')
    if limited is not None:
        return limited
    candidate_epoch = service.CANDIDATE_CACHE.epoch(key)
    entry, reason = service.CANDIDATE_CACHE.get(key)
    if entry is None:  # roster never searches: the cold build belongs to teams
        return _respond(_roster_body('candidates_unavailable', candidates_reason=reason, sprint=scope.sprint_value,
                                     viewer=viewer))
    row = entry['teamRows'].get(team.team_id) or {}
    candidates = entry['candidateSet'].candidates.get(team.team_id) or []
    if args['ticket']:
        chosen = next((item for item in candidates if item['ticketKey'] == args['ticket']), None)
        if chosen is None:
            return _service_error(service.invalid_input('The ticket is not one of this Team\'s candidates.'))
    elif row.get('state') == 'ok':
        chosen = candidates[0]
    elif row.get('state') == 'duplicate':
        return _respond(_roster_body('duplicate', join=(row.get('joinEligible'), row.get('joinRefusal')),
                                     candidates=candidates, sprint=scope.sprint_value, viewer=viewer))
    else:
        return _respond(_roster_body('missing_ticket', join=(False, row.get('joinRefusal')),
                                     sprint=scope.sprint_value, viewer=viewer))
    roster_key = key + (team.team_id, chosen['ticketKey'])
    if not args['refresh']:
        cached, _reason = service.ROSTER_CACHE.get(roster_key)
        if cached is not None:
            return _respond(cached['payload'])
        roster_epoch = service.ROSTER_CACHE.epoch(roster_key)
    else:
        roster_epoch = service.ROSTER_CACHE.bump_epoch(roster_key)
    budget = MyTeamBudget('roster', base_session=state['server'].HTTP_SESSION)
    _search, jira_get, _verify = _jira_callables(state, budget)
    progress = service.RosterResult('unavailable', chosen['ticketKey'])
    try:
        result = service.call_with_deadline(lambda: service.fetch_roster(
            chosen, jira_get=jira_get, viewer_account_id=viewer, capacity_field_id=entry['capacityFieldId'],
            progress=progress), budget)
    except service.MyTeamRateLimited as error:
        return _rate_limited(error)
    except AuthError as error:
        return _auth_error(error)
    except Exception as error:
        service.log_failure('roster', error)
        return _upstream_failed()
    if result is service.UNFINISHED:  # the worker may still write to progress: serialize a snapshot
        result = dataclasses.replace(progress, roster_status='unavailable', people=list(progress.people))
    if not args['refresh'] and (service.CANDIDATE_CACHE.epoch(key) != candidate_epoch
                                or service.ROSTER_CACHE.epoch(roster_key) != roster_epoch
                                or service.CANDIDATE_CACHE.generation(state['partition']) != state['generation']):
        return _respond(_roster_body('candidates_unavailable', candidates_reason='superseded',
                                     sprint=scope.sprint_value, viewer=viewer))
    if result.roster_status == 'ticket_unreadable':
        join = (False, 'ticket_unreadable')
    elif result.issue_read_ok and row.get('joinEligible'):
        join = (True, None)
    else:
        join = (False, row.get('joinRefusal'))
    payload = _roster_body(result.roster_status, join=join, ticket_key=chosen['ticketKey'], candidates=candidates,
                           sprint=scope.sprint_value, result=result, viewer=viewer)
    if result.roster_status in ('ok', 'empty', 'partial', 'restricted') and not budget.expired:
        service.ROSTER_CACHE.publish(
            roster_key, {'payload': payload}, epoch=roster_epoch, partition=state['partition'],
            generation=state['generation'], epoch_keys=((key, candidate_epoch),))
    return _respond(payload)


def _join_limited(context, group_id):
    wait_seconds = JOIN_LIMITER.retry_after(f'{context.workspace_id}|{context.user_id}', f'join:{group_id}')
    if wait_seconds:
        return _error('join_rate_limited', 429, 'Join was just requested; try again shortly.', retry_after=wait_seconds)
    return None


@bp.route('/api/my-team/join', methods=['POST'])
def my_team_join():
    """Add the signed-in user as a watcher of the selected Team's one capacity ticket (spec section 8).

    The body is exactly ``{group, team, sprint}``. The ticket key and the account id are resolved here; the
    candidate set and the role search are rebuilt live (the cache is neither read nor written), and the
    write is a single attempt through the signed-in user's OAuth Jira REST context.
    """
    try:
        group_id, team_id, sprint_value = join_service.parse_body(request.get_json(silent=True))
    except service.MyTeamError as error:
        return _service_error(error)
    args = {'group': group_id, 'sprint': sprint_value, 'team': team_id, 'refresh': False, 'ticket': ''}
    state, failure = _admit((), (), args=args, before_scope=lambda context: _join_limited(context, group_id))
    if failure is not None:
        return failure
    scope, context = state['scope'], state['context']
    team = scope.team(team_id)
    if team is None:
        return _service_error(service.invalid_input('The Team is not one of this Department.'))
    lock = join_service.JOIN_LOCKS.lock(context, scope.group_id)
    if not lock.acquire(timeout=join_service.LOCK_WAIT_SECONDS):
        return _error('jira_my_team_failed', 502, 'Jira could not complete the request.', reason='deadline')
    try:
        return _join_locked(state, team)
    except service.MyTeamError as error:
        return _service_error(error)
    except service.MyTeamRateLimited as error:
        return _rate_limited(error)
    except AuthError as error:
        return _auth_error(error)
    except Exception as error:
        service.log_failure('join', error)
        return _upstream_failed()
    finally:
        lock.release()


def _join_locked(state, team):
    scope, context, server, inputs = state['scope'], state['context'], state['server'], state['inputs']
    if scope.sprint_state == 'unavailable':
        raise join_service.refusal('sprint_state_unavailable')
    if scope.sprint_state != 'current':
        raise join_service.refusal('not_current_sprint')
    if not join_service.catalog_authorizes_write(context, inputs.sources, snapshot_loader):
        raise join_service.refusal('sprint_state_unavailable')
    budget = MyTeamBudget('join', base_session=server.HTTP_SESSION)
    jira_search, jira_get, _verify = _jira_callables(state, budget)

    def verify_watching(ticket_key):  # the evidence read is one of the pre-write attempts
        return service.is_watching(my_team_call(
            budget, server.current_jira_get, f'/rest/api/3/issue/{ticket_key}', params={'fields': 'watches'},
            context=context))

    def confirm_watching(ticket_key):  # the readback draws on the reserved attempts
        return my_team_call(budget, server.current_jira_get, f'/rest/api/3/issue/{ticket_key}',
                            params={'fields': 'watches'}, context=context, use_reserve=True)

    def jira_write(ticket_key, account_id, timeout):
        return server.current_jira_request('POST', f'/rest/api/3/issue/{ticket_key}/watchers', json_body=account_id,
                                           timeout=timeout, context=context)

    ticket_key = join_service.check_eligibility(
        context, scope, team, jira_search=jira_search, jira_get=jira_get, verify_watching=verify_watching,
        capacity_config=inputs.capacity_config, budget=budget, evidence_store=service.JOIN_EVIDENCE)
    def invalidate(context, group_id):
        service.invalidate_my_team(context, group_id)
        snapshots.invalidate(context)

    return _respond(join_service.write_and_confirm(
        context, scope, team, ticket_key, jira_write=jira_write, confirm_watching=confirm_watching, budget=budget,
        evidence_store=service.JOIN_EVIDENCE, invalidate=invalidate))


def _worklog_scope(state, work):
    """Resolve the same local authority for GET and for the pre-dispatch proof check."""
    args, context, server = state['args'], state['context'], state['server']
    sources = state['inputs'].sources
    if not state['scope'].team(args['team']) or not re.fullmatch('[1-9][0-9]{0,17}', args['sprintId']):
        raise service.invalid_input()
    if work:
        config = work.context
        if config.quarter != args['sprint']:
            raise WorkConfigError('sprint_catalog_mismatch')
        matches = [s for s in sources if s.configuration_id == config.configuration_id]
        if len(matches) != 1 or matches[0].configuration_revision != config.revision:
            raise WorkConfigError('configuration_scope_changed')
        source, row, roles = matches[0], work.sprint, work.roles
        stamp = (config.configuration_id, config.revision, config.digest)
    else:
        source, row = work_structure_routes.admit_sprint_source(
            context, sources, args['sprintId'], quarter=args['sprint'], snapshot_loader=snapshot_loader)
        roles, stamp = None, (source.config_digest,)
    if not row or str(row.get('id')) != args['sprintId'] or row.get('name') != args['sprint']:
        raise WorkConfigError('sprint_catalog_mismatch')
    try:
        # The admitted Sprint identifies tickets. Its name sets the accounting quarter.
        first, last = server.quarter_dates_from_label(args['sprint'])
        start = datetime.combine(first, time.min, timezone.utc)
        end = datetime.combine(last + timedelta(days=1), time.min, timezone.utc)
        if (state['scope'].sprint_state not in ('current', 'previous') or
                start >= end or start.year == 1 or end.year == 9999 or
                str(row.get('state')).lower() not in ('active', 'closed')):
            raise ValueError()
    except (ValueError, OverflowError):
        raise service.MyTeamError('worklog_window_unavailable', 503, 'Quarter or Sprint phase unavailable.') from None
    secret = current_app.secret_key
    if not secret:
        raise service.MyTeamError('worklog_scope_unavailable', 503, 'Worklog scope unavailable.')
    types = roles.legacy_planning_names if roles else server.get_configured_issue_types()
    try:
        base, order = worklogs.base_parts(roles.base_jql(server.JQL_QUERY) if roles else server.build_base_jql(),
                                          server.JQL_QUERY_TEMPLATE)
        if any(re.search(r'["\\\x00-\x1f]', name) for name in types or ()):
            raise ValueError()
        scope = worklogs.Scope(
            start, end, int(args['sprintId']), source, tuple(t.team_id for t in state['scope'].teams), args['team'],
            roles.team_field_id if roles else server.get_team_field_id(),
            roles.sprint_field_id if roles else server.get_sprint_field_id(),
            tuple(types) if types is not None else None, roles, base, order, context.atlassian_account_id,
            tuple(map(str, (context.workspace_id, context.cloud_id, context.site_url,
                            context.user_id, context.auth_connection_id))),
            (args['group'], state['scope'].group_revision, args['sprint'], stamp),
            secret if isinstance(secret, bytes) else secret.encode())
        scope.predicate()
        return scope
    except ValueError:
        raise service.MyTeamError('worklog_scope_unavailable', 503, 'Invalid planning scope.') from None


def _worklog_roster(state, scope, candidate, get):
    """Check current capacity identity on the same live read that supplies the roster."""
    team = state['scope'].team(scope.selected)
    expected = str(state['inputs'].capacity_config.get('project') or '').strip().upper()
    ticket = candidate['ticketKey']
    identity = None

    def checked_get(path, params=None):
        nonlocal identity
        if path != f'/rest/api/3/issue/{ticket}':
            return get(path, params=params)
        response = get(path, params={**params, 'fields': params['fields'] + ',project,summary'})
        if response.status_code == 200:
            issue = response.json()
            fields = issue.get('fields') or {}
            project = str((fields.get('project') or {}).get('key') or '').strip().upper()
            identity = issue.get('id')
            if (not isinstance(identity, str) or not re.fullmatch('[1-9][0-9]*', identity) or
                    issue.get('key') != ticket or not expected or project != expected or
                    not join_service._ticket_names_team(fields.get('summary'), state['args']['sprint'], team.key)):
                raise service.MyTeamError('worklog_context_changed', 409, 'Refresh My Team before logging work.')
        return response

    roster = worklogs.fetch_roster(candidate, jira_get=checked_get, viewer_account_id=scope.viewer)
    roster.ticket_id = identity
    return roster


def _worklog_candidate(state, scope, budget, search):
    args, cache = state['args'], service.CANDIDATE_CACHE
    candidate_key = state['key'] + ('worklog_candidates',)
    entry, _ = cache.get(state['key'])
    if not entry and not args['refresh']:
        entry, _ = cache.get(candidate_key)
    if entry:
        candidate_set = entry['candidateSet']
    else:
        # A long-lived view can outlast the Teams cache, including during save
        # confirmation. Rebuild only candidate evidence under this same budget.
        epoch = cache.epoch(candidate_key)
        department = state['scope']
        capacity = state['inputs'].capacity_config
        plan, tasks = service.candidate_tasks(department, args['sprint'], capacity, search)
        results = service.run_bounded(tasks, budget, pool=worklogs.POOL, max_in_flight=2)
        candidate_set = service.assemble_candidate_set(department, args['sprint'], capacity, plan, results)
        if not candidate_set.complete or not candidate_set.team_complete(scope.selected):
            raise service.MyTeamError('roster_unavailable', 503, 'Cannot resolve the roster.')
        cache.publish(candidate_key, {'candidateSet': candidate_set}, epoch=epoch,
                      partition=state['partition'], generation=state['generation'])
    candidates = candidate_set.candidates.get(scope.selected) or []
    chosen = next((item for item in candidates if item['ticketKey'] == args['ticket']), None)
    if args['ticket'] and not chosen:
        raise service.invalid_input()
    if not chosen and candidate_set.team_states.get(scope.selected) == 'ok':
        chosen = candidates[0]
    if not chosen:
        raise service.MyTeamError('roster_unavailable', 503, 'Select a roster ticket.')
    return chosen


def _worklog_read(state, scope, receipts, lock):
    args, cache = state['args'], service.CANDIDATE_CACHE
    budget = MyTeamBudget('worklogs', base_session=state['server'].HTTP_SESSION)
    search, get, _ = _jira_callables(state, budget)
    with snapshots.timed('candidate'):
        chosen = _worklog_candidate(state, scope, budget, search)
    meta = {'sprintId': scope.sprint_id, 'teamId': scope.selected, 'viewerAccountId': scope.viewer,
            'startDate': scope.start.isoformat(), 'endDate': scope.end.isoformat()}

    def current_roster():
        roster = service.call_with_deadline(lambda: _worklog_roster(state, scope, chosen, get),
                                            budget, pool=worklogs.POOL)
        status = 'unavailable' if roster is service.UNFINISHED else roster.roster_status
        if status in ('partial', 'restricted'):
            raise service.MyTeamError('roster_restricted', 403, 'Request View voters and watchers access in Jira.')
        if status == 'ticket_unreadable':
            raise service.MyTeamError('forbidden', 403, 'Jira denied access to the roster.')
        if status not in ('ok', 'empty') or not roster.ticket_id:
            raise service.MyTeamError('roster_unavailable', 503, 'Roster unavailable.')
        return roster

    with snapshots.timed('roster'):
        roster = current_roster()
    authors = worklogs.eligible(roster.people)

    def verify():
        fresh = current_roster()
        if (fresh.ticket_id != roster.ticket_id or snapshots.roles(fresh) != snapshots.roles(roster) or
                cache.generation(state['partition']) != state['generation']):
            raise snapshots.conflict()

    limiter = WORKLOG_LIMITER if args['refresh'] else WORKLOG_MISS_LIMITER
    result = snapshots.read(state['context'], scope, roster, args, receipts, budget, search, get, verify, limiter, lock)
    if result == snapshots.IDLE:
        return _respond(result)
    oversized = len(authors) > worklogs.MAX_AUTHORS
    return _respond(dict(meta, rosterTicket=roster.ticket_key, eligibleAccountIds=list(authors),
                         writeContext=None if oversized else scope.proof(roster.ticket_key),
                         writeUnavailableReason='roster_too_large' if oversized else None,
                         inRoster=scope.viewer in authors, **result))


_WORKLOG_REQUIRED = ('group', 'team', 'sprint', 'sprintId')
_WORKLOG_SELECTORS = ('quarter', 'configurationId', 'configurationRevision', 'configurationDigest')
_WORKLOG_ARGS = _WORKLOG_REQUIRED + _WORKLOG_SELECTORS + ('ticket', 'refresh', 'continuation', 'restart', 'check')


def _worklog_request(state):
    """Validate a worklog read and resolve its scope; return (scope, receipts, failure)."""
    args = state['args']
    if (request.stream.read(1) or not re.fullmatch('[1-9][0-9]{0,17}', args['sprintId']) or
            any(not request.args[name].strip() for name in request.args)):
        raise service.invalid_input()
    if args['continuation'] and ('refresh' in request.args or not re.fullmatch(
            r'[0-9]{1,10}\.[0-9a-f]{64}', args['continuation'])):
        raise service.invalid_input()
    # Manual Refresh starts a new scan instead of resuming one; only a refresh may ask for it.
    if args['restart'] not in ('', 'true') or (args['restart'] and not args['refresh']):
        raise service.invalid_input()
    args['restart'] = args['restart'] == 'true'
    raw = request.headers.get('X-Worklog-Receipts')
    if raw is not None and not re.fullmatch('[0-9a-f]{64}(?:,[0-9a-f]{64}){0,15}', raw):
        raise service.invalid_input()
    receipts = tuple(sorted(set(raw.split(',')))) if raw else ()
    # T7: a check read serves the authorized snapshot and never scans, so it takes no scan selector.
    if args['check'] not in ('', '1') or (args['check'] and (
            receipts or args['continuation'] or 'refresh' in request.args or 'restart' in request.args)):
        raise service.invalid_input()
    args['check'] = args['check'] == '1'
    if args['quarter'] and args['quarter'] != args['sprint']:
        raise WorkConfigError('sprint_catalog_mismatch')
    work, failure = work_request.admit(request.args, state['context'], sprint_id=args['sprintId'])
    if failure is not None:
        return None, None, failure
    if work:
        if (not args['configurationRevision'] or not args['configurationId'] or
                (args['configurationDigest'] and args['configurationDigest'] != work.context.digest)):
            raise WorkConfigError('configuration_scope_changed')
    elif any(args[name] for name in _WORKLOG_SELECTORS):
        raise service.invalid_input()
    scope = _worklog_scope(state, work)
    return scope, receipts, None


@bp.route('/api/my-team/worklogs', methods=['GET'])
def my_team_worklogs():
    timings, started = {}, perf_counter()
    token = snapshots.TIMINGS.set(timings)
    try:
        response = make_response(_my_team_worklogs())
    finally:
        snapshots.TIMINGS.reset(token)
    response.headers['Server-Timing'] = snapshots.server_timing(timings, perf_counter() - started)
    return response


def _my_team_worklogs():
    with snapshots.timed('admit'):
        state, failure = _admit(_WORKLOG_ARGS, _WORKLOG_REQUIRED)
    if failure is not None:
        return failure
    try:
        with snapshots.timed('scope'):
            scope, receipts, failure = _worklog_request(state)
        if failure is not None:
            return failure
        with snapshots.admission(state['context'], scope) as lock:
            return _worklog_read(state, scope, receipts, lock)
    except snapshots.Admitting:
        return _respond({'version': 2, 'scanState': 'admitting', 'retryAfterSeconds': 1})
    except service.MyTeamError as error:
        if error.status in (401, 403):
            snapshots.invalidate(state['context'])
        return _service_error(error)
    except service.MyTeamRateLimited as error:
        return _rate_limited(error)
    except AuthError as error:
        snapshots.invalidate(state['context'])
        return _auth_error(error)
    except WorkConfigError as error:
        return work_structure_routes.work_error_response(error)
    except work_structure_routes.SprintCatalogPending:
        return _error('sprint_catalog_pending', 503, 'Sprint catalog pending.')
    except _STORAGE_ERRORS:
        return _storage_unavailable()
    except Exception as error:
        service.log_failure('worklogs', error)
        return _upstream_failed()


def _discovery_run(state, scope, authors, progress):
    """Collect one complete in-memory scan. Nothing is stored and no snapshot changes."""
    requests, reads, started = 0, set(), perf_counter()
    for _ in range(60):
        budget = MyTeamBudget('worklogs', base_session=state['server'].HTTP_SESSION)
        search, jira_get, _ = _jira_callables(state, budget)

        def get(path, params=None, _get=jira_get):
            if path.endswith('/worklog'):
                reads.add(path)
            return _get(path, params=params)
        try:
            result = worklogs.advance(scope, authors, search, get, budget, progress, lambda _: None)
        finally:
            requests += budget.attempts
        if result is not None:
            counted = {item['issueId']: sorted((row['accountId'], row['seconds']) for row in item['authors'])
                       for item in result['issues']}
            return result, counted, {'seconds': round(perf_counter() - started, 1), 'requests': requests,
                                     'issuesListed': progress.get('total'), 'issuesRead': len(reads)}
    raise service.MyTeamError('worklog_discovery_stalled', 503, 'The comparison did not finish.')


@bp.route('/api/dev/my-team-worklog-discovery', methods=['GET'])
def my_team_worklog_discovery():
    """Local-only check: exact direct reads versus the D9 narrowed read set. Numbers and flags only."""
    from backend.routes import get_jira_server
    from backend.security.guards import _require_dev_local
    blocked = _require_dev_local(get_jira_server())
    if blocked is not None:
        return blocked
    state, failure = _admit(_WORKLOG_ARGS, _WORKLOG_REQUIRED)
    if failure is not None:
        return failure
    try:
        scope, _, failure = _worklog_request(state)
        if failure is not None:
            return failure
        budget = MyTeamBudget('worklogs', base_session=state['server'].HTTP_SESSION)
        search, get, _ = _jira_callables(state, budget)
        roster = _worklog_roster(state, scope, _worklog_candidate(state, scope, budget, search), get)
        if roster.roster_status not in ('ok', 'empty') or not roster.ticket_id:
            raise service.MyTeamError('roster_unavailable', 503, 'Roster unavailable.')
        authors = worklogs.eligible(roster.people)
        if not authors:
            raise service.MyTeamError('roster_empty', 409, 'The roster has no eligible authors.')
        author, author_counted, author_stats = _discovery_run(state, scope, authors, {'narrow': True})
        direct, direct_counted, direct_stats = _discovery_run(state, scope, authors, {})
        return jsonify({
            'author': author_stats, 'direct': direct_stats, 'members': len(authors),
            'countedIssues': len(direct_counted),
            'countedIssuesOnlyDirect': len(direct_counted.keys() - author_counted.keys()),
            'countedIssuesOnlyAuthor': len(author_counted.keys() - direct_counted.keys()),
            'sameCountedIssues': direct_counted == author_counted,
            'sameMemberSeconds': direct['memberSeconds'] == author['memberSeconds'],
            'sameTeamSeconds': direct['teamSeconds'] == author['teamSeconds'],
        })
    except service.MyTeamError as error:
        return _service_error(error)
    except service.MyTeamRateLimited as error:
        return _rate_limited(error)
    except AuthError as error:
        return _auth_error(error)
    except WorkConfigError as error:
        return work_structure_routes.work_error_response(error)
    except Exception as error:
        service.log_failure('worklog_discovery', error)
        return _upstream_failed()


@bp.route('/api/my-team/worklogs/<issue_key>', methods=['POST'])
def my_team_log_work(issue_key):
    from .my_team_log_work import handle_append
    return handle_append(issue_key)

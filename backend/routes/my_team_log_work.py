"""Log work as the signed-in viewer. Never retry an append."""

import hmac
import re
import threading
from contextlib import contextmanager

from flask import request
from werkzeug.datastructures import MultiDict

from backend.auth.jira_auth import AuthError
from backend.auth.scope_policy import missing_context_oauth_scopes
from backend.services import my_team as team, my_team_join, my_team_log_work as log, my_team_worklogs as logs
from backend.services import work_write_scope
from backend.services.my_team_transport import MyTeamBudget, MyTeamBudgetExhausted
from . import my_team_routes as routes, work_request, work_structure_routes as work_routes

_SELECTORS = ('group', 'team', 'sprint', 'sprintId', 'ticket')


_pending = set()
_guard = threading.Lock()


@contextmanager
def _reserve_append(context, key):
    """Exclude overlapping submissions across tabs without suppressing later intentional entries."""
    target = (context.cloud_id, context.atlassian_account_id, key)
    with _guard:
        if target in _pending:
            raise team.MyTeamError('worklog_pending', 409, 'Another save is still in progress.')
        _pending.add(target)
    try:
        yield
    finally:
        with _guard:
            _pending.remove(target)


def _authorize(state, stamp, body):
    context, args = state['context'], state['args']
    if not work_routes.db_oauth_request(context) or missing_context_oauth_scopes(context, {'write:jira-work'}):
        raise team.MyTeamError('worklog_forbidden', 403, 'Jira write permission is required.')
    # The editor snapshot is request-cached. Re-read durable state on both passes.
    write = work_write_scope.resolve_scope(
        stamp, db_request=True, snapshot_loader=lambda: work_routes.workspace_config_storage.load_workspace_config(
            context, fallback_loader=None))
    selectors = MultiDict()
    if write:
        if write.quarter != args['sprint'] or not stamp['digest']:
            raise log.conflict()
        selectors.update({'configurationId': write.configuration_id, 'configurationRevision': str(write.revision),
                          'quarter': write.quarter})
    elif stamp is not None:
        raise team.invalid_input()
    work = work_request.resolve(selectors, context, sprint_id=args['sprintId'])
    if bool(work) != bool(write) or (work and work.context.digest != write.digest):
        raise log.conflict()
    scope = routes._worklog_scope(state, work)
    if not hmac.compare_digest(scope.proof(args['ticket']), body['writeContext']):
        raise log.conflict()
    if not my_team_join.catalog_authorizes_write(context, [scope.source], routes.snapshot_loader):
        raise log.unavailable()
    if not scope.includes(body['started']):
        raise team.MyTeamError('invalid_started', 422, 'Enter a date in this quarter.')
    return scope


def _preflight(state, scope, key, body, budget):
    search, get, _ = routes._jira_callables(state, budget)
    args = state['args']
    candidates = team.build_candidate_set(state['scope'], jira_search=search,
                                          capacity_config=state['inputs'].capacity_config, budget=budget,
                                          pool=logs.POOL)
    if not candidates.complete:
        raise log.unavailable()
    candidate = next((item for item in candidates.candidates.get(args['team'], ())
                      if item['ticketKey'] == args['ticket']), None)
    if not candidate:
        raise log.conflict()
    roster = routes._worklog_roster(state, scope, candidate, get)
    if roster.roster_status == 'unavailable':
        raise log.unavailable()
    if roster.roster_status not in ('ok', 'empty'):
        raise log.conflict()
    authors = logs.eligible(roster.people)
    if len(authors) > logs.MAX_AUTHORS:
        raise log.conflict()
    log.verify_target(key, body['issueId'], args['team'], scope, authors, get)
    return authors, log.jira_noon(body['started'], get)


def _create(key):
    if not team.ISSUE_KEY_RE.fullmatch(key) or not request.is_json:
        raise team.invalid_input()
    args = routes._args(_SELECTORS, _SELECTORS)
    if not re.fullmatch('[1-9][0-9]{0,17}', args['sprintId']) or args['ticket'] == key:
        raise team.invalid_input()
    body, stamp = work_write_scope.split_body_stamp(log.parse_body(request.get_data()))
    state, failure = routes._admit((), (), args=args)
    if failure is not None:
        return failure
    if not state['scope'].team(args['team']):
        raise team.invalid_input()
    scope = _authorize(state, stamp, body)
    with _reserve_append(state['context'], key):
        return _save(key, state, scope, body, stamp)


def _save(key, state, scope, body, stamp):
    args = state['args']
    budget = MyTeamBudget('log_work', base_session=state['server'].HTTP_SESSION)
    authors, started = _preflight(state, scope, key, body, budget)
    fresh, failure = routes._admit((), (), args=args)
    if failure is not None:
        return failure
    if fresh['key'] != state['key']:
        raise log.conflict()
    _authorize(fresh, stamp, body)
    if team.CANDIDATE_CACHE.generation(state['partition']) != state['generation']:
        raise log.conflict()
    result = log.append(key, body['issueId'], scope, authors, dict(body, started=started), budget, state['context'],
                        state['server'].current_jira_request, args['group'])
    return routes._respond(result, 201)


def handle_append(issue_key):
    try:
        return _create(issue_key)
    except team.MyTeamError as error:
        return routes._service_error(error)
    except team.MyTeamRateLimited as error:
        return routes._rate_limited(error)
    except AuthError as error:
        return routes._auth_error(error)
    except work_routes.WorkConfigError as error:
        return work_routes.work_error_response(error)
    except routes._STORAGE_ERRORS:
        return routes._storage_unavailable()
    except (work_routes.SprintCatalogPending, MyTeamBudgetExhausted):
        return routes._service_error(log.unavailable())
    except Exception as error:
        team.log_failure('log_work', error)
        return routes._service_error(log.unavailable())

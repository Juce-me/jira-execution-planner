"""Fresh single-issue evidence and a single, signed-in Jira worklog append."""

import json
import re
from datetime import datetime, time
from urllib.parse import urlencode
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from backend.services import my_team as team, my_team_worklogs as logs, my_team_snapshot_store as store
from backend.services.eng_board import MAX_ENCODED_REQUEST_BYTES
from backend.services.my_team_transport import AppendSession, JOIN_WRITE_TIMEOUT, retry_after_seconds


def conflict():
    return team.MyTeamError('worklog_context_changed', 409, 'Refresh My Team before logging work.')


def unavailable():
    return team.MyTeamError('worklog_unavailable', 503, 'Worklog evidence is unavailable.')


def _unique(items):
    result = dict(items)
    if len(result) != len(items):
        raise team.invalid_input()
    return result


def parse_body(data):
    try:
        body = json.loads(data, object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        raise team.invalid_input() from None
    if not isinstance(body, dict) or set(body) - {'configuration'} != {'timeSpentSeconds', 'started', 'writeContext', 'issueId'}:
        raise team.invalid_input()
    if not isinstance(body['issueId'], str) or not re.fullmatch('[1-9][0-9]{0,18}', body['issueId']):
        raise team.invalid_input()
    if not isinstance(body['writeContext'], str) or not re.fullmatch('[a-f0-9]{64}', body['writeContext']):
        raise team.invalid_input()
    seconds = body['timeSpentSeconds']
    if type(seconds) is not int or not 0 < seconds < 2**53 or seconds % 60:
        raise team.MyTeamError('invalid_duration', 422, 'Enter a positive whole number of minutes.')
    body['started'] = _instant(body['started'])
    return body


def _instant(value):
    if isinstance(value, str) and re.fullmatch(
            r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,3})?(?:Z|[+-][0-9]{2}:?[0-5][0-9])', value):
        try:
            return datetime.strptime(value, '%Y-%m-%dT%H:%M:%S' + ('.%f' if '.' in value else '') + '%z')
        except ValueError:
            pass
    raise team.MyTeamError('invalid_started', 422, 'Enter a valid date in this quarter.')


def _check_response(response):
    status = response.status_code
    if status == 429:
        raise team.MyTeamRateLimited(retry_after_seconds(response))
    if status in (400, 401, 403, 404, 409, 422):
        raise team.MyTeamError('worklog_rejected', status, 'Jira rejected this worklog request.')


def _get_evidence(get, path, params):
    response = get(path, params=params)
    _check_response(response)
    if response.status_code != 200:
        raise unavailable()
    return response.json()


def jira_noon(requested, get):
    """Keep the selected calendar day in Jira's REST timezone, including across DST."""
    info = _get_evidence(get, '/rest/api/3/serverInfo', {})
    try:
        zone = ZoneInfo(info.get('serverTimeZone') or '')
    except (ZoneInfoNotFoundError, ValueError):
        # Older responses may expose only the server clock. Noon tolerates a DST shift.
        try:
            zone = logs.instant(info.get('serverTime')).tzinfo
        except ValueError:
            raise unavailable() from None
    return datetime.combine(requested.date(), time(12), zone)


def verify_target(key, issue_id, selected, scope, authors, get):
    # Resolve the canonical key without relying on search's eventually consistent index.
    fields = ','.join(['issuetype', scope.team_field, scope.sprint_field])
    current = _get_evidence(get, f'/rest/api/3/issue/{key}', {'fields': fields})
    current_team, reason = logs.issue_scope(scope, current.get('fields'))
    if reason or not current_team:
        raise conflict()
    if current.get('key') != key or str(current.get('id')) != issue_id:
        raise conflict()

    # The generic search wrapper drops reconcileIssues. Send the exact counted GET
    # so the entire predicate (including arbitrary configured JQL) is reconciled.
    params = {'jql': f'({scope.predicate()}) AND key = "{key}"',
              'fields': fields + ',worklog',
              'maxResults': 2, 'reconcileIssues': issue_id}
    if len(urlencode(params).encode('ascii')) > MAX_ENCODED_REQUEST_BYTES:
        raise unavailable()
    data = _get_evidence(get, '/rest/api/3/search/jql', params)
    issues = data.get('issues')
    if not isinstance(issues, list) or data.get('isLast') is not True or data.get('nextPageToken'):
        raise conflict()
    if not issues:
        raise team.MyTeamError('issue_unavailable', 404, 'Issue is unavailable.')
    issue = issues[0]
    if len(issues) != 1 or issue.get('key') != key or str(issue.get('id')) != issue_id:
        raise conflict()
    actual, reason = logs.issue_scope(scope, issue['fields'])
    if reason or actual != current_team:
        raise conflict()
    if actual != selected:
        pages = iter((True, True))
        entries, reasons = logs.visible_entries(issue, scope, authors, get, lambda: next(pages, False))
        if not entries or reasons:
            raise conflict()


def append(key, issue_id, scope, authors, body, budget, context, write, group_id):
    started = body['started']
    payload = {'timeSpentSeconds': body['timeSpentSeconds'],
               'started': started.isoformat(timespec='milliseconds')[:-6] + started.strftime('%z')}
    transport = AppendSession(budget)
    unknown = team.MyTeamError('worklog_outcome_unknown', 502, 'Check Jira before logging again.')
    revision = store.reserve(context, issue_id)
    uncertain, evidence = False, None
    try:
        try:
            response = write('POST', f'/rest/api/3/issue/{issue_id}/worklog', context=context, transport=transport,
                             json_body=payload, params={'adjustEstimate': 'leave'}, timeout=JOIN_WRITE_TIMEOUT)
        except Exception:
            if not transport.dispatched:
                raise
            uncertain = True
            raise unknown from None
        _check_response(response)
        uncertain = True
        if response.status_code != 201:
            raise unknown
        try:
            result = response.json()
            identifier = str(result['id'])
            confirmed = _instant(result['started'])
            if (not re.fullmatch('[1-9][0-9]*', identifier) or result['author']['accountId'] != scope.viewer
                    or type(result['timeSpentSeconds']) is not int or result['timeSpentSeconds'] != body['timeSpentSeconds']
                    or confirmed != started):
                raise unknown
        except Exception:
            raise unknown from None
        if confirmed.date() != started.date():
            raise team.MyTeamError('worklog_date_changed', 502, 'Jira saved work on another date. Check Jira before logging again.')
        included = scope.viewer in authors
        day = started.date().isoformat()
        receipt = scope.receipt(issue_id, identifier, day) if included else None
        if included:
            evidence = {'date': day, 'receipt': team.digest(receipt), 'origin': store.origin(scope),
                        'identity': scope._sign('my-team-log-id-v1', issue_id, identifier),
                        'tuple': scope._sign('tuple', issue_id, identifier, scope.viewer, day, body['timeSpentSeconds'])}
        uncertain = False
        return {'key': key, 'worklogId': identifier, 'receipt': receipt, 'inRoster': included}
    finally:
        try:
            store.settle(context, issue_id, revision, evidence=evidence, uncertain=uncertain)
        except Exception:
            if transport.dispatched:
                raise unknown from None
            raise

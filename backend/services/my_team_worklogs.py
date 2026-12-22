"""Viewer-scoped, bounded Jira discovery and direct worklog aggregation."""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import time
from collections import Counter
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlencode, urlsplit

from backend.auth.jira_auth import AuthError
from backend.services import eng_board, my_team, planning_scope
from backend.services.my_team_transport import MyTeamBudgetExhausted, retry_after_seconds
from backend.services.planning_work import quote_jql
from backend.services.workspace_catalog_config import _top_level_parts

POOL = ThreadPoolExecutor(max_workers=24, thread_name_prefix='my-team-worklogs')
# Worklog reads in flight per scan. Load time is about issues / DETAIL_CONCURRENCY round trips.
DETAIL_CONCURRENCY = 12
MAX_AUTHORS = 250
MAX_SAFE_SECONDS = 2 ** 53 - 1


def _account(row):
    value = row.get('accountId') if isinstance(row, dict) else None
    return value if isinstance(value, str) and value and value == value.strip() else None


def fetch_roster(chosen, *, jira_get, viewer_account_id):
    """The ordinary roster can show a subset. Never certify a subset as complete."""
    expected = None

    def checked_get(path, params=None):
        nonlocal expected
        response = jira_get(path, params=params)
        if response.status_code != 200:
            return response
        body = response.json()
        if path.endswith('/watchers'):
            rows = body.get('watchers') if isinstance(body, dict) else None
            ids = [_account(row) for row in rows] if isinstance(rows, list) else []
            count = body.get('watchCount') if isinstance(body, dict) else None
            if (not isinstance(rows, list) or type(count) is not int or count < len(ids)
                    or None in ids or len(ids) != len(set(ids))):
                raise my_team.MyTeamError('roster_unavailable', 503, 'Roster evidence unavailable.')
            if count == len(ids) and expected is not None and count != expected:
                raise my_team.MyTeamError('roster_unavailable', 503, 'Watcher counts changed.')
        else:
            fields = body.get('fields') if isinstance(body, dict) else None
            if (not isinstance(fields, dict) or 'reporter' not in fields
                    or (fields['reporter'] is not None and not _account(fields['reporter']))):
                raise my_team.MyTeamError('roster_unavailable', 503, 'Team lead unavailable.')
            watches = fields.get('watches')
            if isinstance(watches, dict) and 'watchCount' in watches:
                expected = watches['watchCount']
                if type(expected) is not int or expected < 0:
                    raise my_team.MyTeamError('roster_unavailable', 503, 'Invalid watcher count.')
        return response

    return my_team.fetch_roster(chosen, jira_get=checked_get, viewer_account_id=viewer_account_id)


def eligible(people):
    return tuple(sorted({p['accountId'].strip() for p in people if
                         {'member', 'team_lead'}.intersection(p['roles']) and
                         isinstance(p.get('accountId'), str) and p['accountId'].strip()}))


def instant(value):
    if not isinstance(value, str) or 'T' not in value:
        raise ValueError('Missing timestamp')
    return datetime.strptime(value, '%Y-%m-%dT%H:%M:%S' + ('.%f' if '.' in value else '') + '%z')


def base_parts(base, template):
    """Split ordering before using the task helpers, whose ORDER BY split is literal."""
    raw = (template or base).strip()
    if not raw:
        return '', ''
    predicate = planning_scope._candidate_predicate(raw)
    order = raw[len(predicate):]
    team = r'"Team\[Team\]"\s*'
    if template or re.search(team, predicate, re.I):
        parts = _top_level_parts(predicate, 'AND')
        pattern = (r'in\s*\(\s*\{TEAM_IDS\}\s*\)' if template else
                   r'(?:in\s*\([\w, "\-]+\)|=\s*["\w-]+)')
        matches = [part for part in parts if re.fullmatch(team + pattern, part, re.I)]
        if (len(matches) != 1 or len(re.findall(team, predicate, re.I)) != 1 or
                len(_top_level_parts(predicate, 'OR')) > 1 or predicate.count('{TEAM_IDS}') != int(bool(template))):
            raise ValueError('Ambiguous Team replacement')
        if not template:
            predicate = ' AND '.join(part for part in parts if part != matches[0])
    return predicate, order


@dataclass(frozen=True)
class Scope:
    start: datetime
    end: datetime
    sprint_id: int
    source: object
    team_ids: tuple
    selected: str
    team_field: str
    sprint_field: str
    issue_types: tuple | None
    roles: object
    base: str
    order: str
    viewer: str
    identity: tuple
    configuration: tuple
    secret: bytes = field(repr=False)

    def includes(self, started):
        # Use the calendar date in Jira's supplied offset, before any UTC conversion.
        return self.start.date() <= started.date() < self.end.date()

    def predicate(self, team_ids=None):
        ids = team_ids or self.team_ids
        # Compile restrictions separately so even quoted ORDER BY in the base
        # and a configured Team template cannot swallow a mandatory conjunct.
        compiled = planning_scope.compile_planning_inclusion_scope(
            {'base_jql': '', 'issue_types': self.issue_types}, {'teamIds': ids},
            {'id': self.sprint_id}, self.roles.context if self.roles else None)
        base = self.base.replace('{TEAM_IDS}', ', '.join(map(quote_jql, ids)))
        predicate = (f'({base}) AND ' if base else '') + compiled['candidate_jql']
        if self.issue_types == ():
            predicate += ' AND issuetype not in subTaskIssueTypes()'
        return predicate

    def _sign(self, *values):
        return hmac.new(self.secret, json.dumps(values, separators=(',', ':')).encode(), hashlib.sha256).hexdigest()

    def proof(self, ticket):
        return self._sign('my-team-log-work-v1', self.identity, self.viewer, self.configuration, self.selected,
                          ticket, self.team_field, self.sprint_field, self.sprint_id,
                          self.start.isoformat(), self.end.isoformat(), self.predicate())

    def receipt(self, issue_id, worklog_id, started_date):
        return self._sign('my-team-worklog-receipt-v1', self.identity, self.viewer, str(issue_id), str(worklog_id),
                          started_date)


def _body(response):
    if response.status_code == 429:
        raise my_team.MyTeamRateLimited(retry_after_seconds(response))
    if response.status_code == 401:
        raise AuthError('auth_required', 'Atlassian authentication is required.')
    if response.status_code == 403:
        raise my_team.MyTeamError('forbidden', 403, 'Jira denied access.')
    if response.status_code != 200:
        raise my_team.MyTeamError('jira_my_team_failed', 502, 'Jira could not complete the request.')
    data = response.json()
    return data if isinstance(data, dict) else {}


def _page(data, offset, total, seen, scope, authors):
    if not isinstance(data, dict):
        return None
    rows, count = data.get('worklogs'), data.get('total')
    if (type(data.get('startAt')) is not int or data['startAt'] != offset or type(count) is not int or
            not isinstance(rows, list) or offset + len(rows) > count or (total is not None and count != total)
            or (not rows and offset < count)):
        return None
    found = {}
    valid = True
    for row in rows:
        try:
            key = row['id']
            if not isinstance(key, str) or not key.strip() or key in seen:
                valid = False
                continue
            seen.add(key)
            author, seconds = row['author']['accountId'], row['timeSpentSeconds']
            started = instant(row['started'])
            if not isinstance(author, str) or not author or type(seconds) is not int or seconds <= 0:
                valid = False
            elif scope.includes(started) and author in authors:
                found[key] = (author, seconds, started.date().isoformat())
        except (TypeError, KeyError, ValueError, OverflowError):
            valid = False
    return found, offset + len(rows), count, valid


def visible_entries(issue, scope, authors, jira_get, claim_page):
    fields = issue['fields']
    # Enhanced search can omit worklog. Only an explicit empty direct time
    # value can establish zero without a page. Never assign the issue total to a user.
    if fields.get('worklog') is None and 'timespent' in fields and fields['timespent'] in (None, 0):
        return {}, set()
    embedded = _page(fields.get('worklog'), 0, None, set(), scope, authors)
    if embedded and embedded[3] and embedded[1] == embedded[2]:
        return embedded[0], set()
    offset, total, seen, entries = 0, None, set(), {}

    # Keep validated embedded evidence until a direct page supersedes it.
    def partial(reason):
        return (entries if offset or not embedded else embedded[0]), {reason}

    # Detail filters are UTC instants. Cover every offset, then check each entry's date.
    pad = timedelta(days=1)
    params = {'startedAfter': int((scope.start - pad).timestamp() * 1000) - 1,
              'startedBefore': int((scope.end + pad).timestamp() * 1000), 'maxResults': 100}
    while claim_page():
        try:
            response = jira_get(f"/rest/api/3/issue/{issue['id']}/worklog", params={**params, 'startAt': offset})
            if response.status_code in (403, 404):
                return {}, {'worklog_restricted'}
            page = _page(_body(response), offset, total, seen, scope, authors)
        except MyTeamBudgetExhausted:
            return partial('deadline')
        except (AuthError, my_team.MyTeamRateLimited):
            raise
        except (my_team.MyTeamError, OSError, ValueError):
            return partial('incomplete_page')
        if page is None:
            return partial('incomplete_page')
        found, offset, total, valid = page
        entries.update(found)
        if not valid:
            return partial('incomplete_page')
        if offset == total:
            return entries, set()
    return partial('detail_limit')


def issue_scope(scope, fields):
    """Check current field values independently of the search index match."""
    raw = fields.get(scope.team_field) if isinstance(fields, dict) else None
    team = raw.get('id') if isinstance(raw, dict) else raw
    if team not in scope.team_ids:
        return None, 'team_unverified'
    sprints = fields.get(scope.sprint_field)
    if not isinstance(sprints, list) or not any(
            isinstance(row, dict) and str(row.get('id')) == str(scope.sprint_id) for row in sprints):
        return None, 'sprint_unverified'
    kind = fields.get('issuetype')
    if not isinstance(kind, dict) or kind.get('subtask') is True:
        return None, 'type_unverified'
    if scope.issue_types is None:
        if str(kind.get('id') or '') != scope.roles.planning_type_id():
            return None, 'type_unverified'
    elif not kind.get('name') or (scope.issue_types and kind['name'] not in scope.issue_types):
        return None, 'type_unverified'
    return team, None


def _invalid(reason='incomplete_page'):
    error = my_team.MyTeamError(reason, 502, 'Jira returned inconsistent worklog evidence. Retry worklogs.')
    error.invalid_evidence = True
    return error


def _discovery_clause(scope, authors):
    """Tickets with an eligible author's worklog in the padded quarter (D9). Jira's worklog index
    decides this, so it only chooses which listed tickets to read; it never lists the Team's tickets."""
    pad = timedelta(days=1)
    names = ', '.join(quote_jql(author) for author in authors)
    return (f'worklogAuthor in ({names}) AND worklogDate >= "{scope.start - pad:%Y-%m-%d}" '
            f'AND worklogDate < "{scope.end + pad:%Y-%m-%d}"')


def _enumeration_jql(scope, teams, ids, authors=()):
    jql = scope.predicate(teams)
    if ids:
        return f'({jql}) AND id in ({",".join(ids)})'
    return f'({jql}) AND {_discovery_clause(scope, authors)}' if authors else jql


def _search_batches(scope, fields, teams, ids=(), authors=(), span=None):
    """Bound the actual encoded GET including reconciliation IDs and token headroom.

    A discovery batch keeps only the slice bounds of the sorted author list, never account IDs."""
    if authors and span is None:
        span = (0, len(authors))
    names = authors[span[0]:span[1]] if authors else ()
    jql = _enumeration_jql(scope, teams, ids, names)
    extra = 0
    if ids:
        extra = 1 + len(urlencode({'reconcileIssues': ids}, doseq=True))
    if eng_board.paged_search_bytes(jql + scope.order, fields) + extra <= eng_board.MAX_ENCODED_REQUEST_BYTES:
        yield {'teams': list(teams), 'ids': list(ids), **({'authors': list(span)} if authors else {})}
        return
    if names and len(names) > 1:
        # The author list is what grows a discovery query; split it before the Teams.
        middle = span[0] + len(names) // 2
        for part in ((span[0], middle), (middle, span[1])):
            yield from _search_batches(scope, fields, teams, ids, authors, part)
    elif len(teams) > 1:
        middle = len(teams) // 2
        for group in (teams[:middle], teams[middle:]):
            yield from _search_batches(scope, fields, group, ids, authors, span)
    elif len(ids) > 1:
        middle = len(ids) // 2
        for group in (ids[:middle], ids[middle:]):
            yield from _search_batches(scope, fields, teams, group)
    else:
        raise _invalid('worklog_query_too_large')


def _candidate(scope, issue, batch):
    identity = issue.get('id') if isinstance(issue, dict) else None
    if (not isinstance(identity, str) or not re.fullmatch('[1-9][0-9]*', identity)
            or (batch['ids'] and identity not in batch['ids'])
            or not my_team.ISSUE_KEY_RE.fullmatch(str(issue.get('key') or ''))):
        raise _invalid()
    fields = issue.get('fields')
    team, reason = issue_scope(scope, fields)
    if reason or team not in batch['teams']:
        raise _invalid(reason or 'team_unverified')
    status, owner = fields.get('status'), fields.get('assignee')
    return identity, {'issueId': identity, 'key': issue['key'], 'summary': fields.get('summary') or '',
                      'status': status.get('name') if isinstance(status, dict) else '',
                      'inSelectedTeam': team == scope.selected, 'assigneeAccountId': _account(owner),
                      'updated': fields.get('updated'), 'team': team}


def _search_page(scope, fields, search, get, state, checkpoint, authors=()):
    batch = state['batches'][0]
    ids = batch['ids']
    span = batch.get('authors')
    jql = _enumeration_jql(scope, batch['teams'], ids, authors[span[0]:span[1]] if span else ())
    payload = {'jql': jql + scope.order, 'fields': fields, 'maxResults': eng_board.PAGE_SIZE}
    if batch.get('token'):
        payload['nextPageToken'] = batch['token']
    params = dict(payload, fields=','.join(fields))
    if ids:
        params['reconcileIssues'] = ids
    if len(urlencode(params, doseq=True)) > eng_board.MAX_ENCODED_REQUEST_BYTES:
        raise _invalid('worklog_query_too_large')
    response = get('/rest/api/3/search/jql', params=params) if ids else search(payload)
    if response.status_code == 400 and batch.get('token'):
        repeated = batch.get('restarted')
        batch.update(token=None, seen=[], restarted=True, rows={})
        if repeated:
            checkpoint(state)
            error = my_team.MyTeamError('worklog_cursor_expired', 502, 'The Jira cursor expired. Retry worklogs.')
            error.operation = 'cursor:' + my_team.digest([state['phase'], batch['teams'], ids])
            raise error
        return
    data = _body(response)
    rows, token, last = data.get('issues'), data.get('nextPageToken'), data.get('isLast')
    if (data.get('warnings') or data.get('warningMessages') or not isinstance(rows, list)
            or len(rows) > eng_board.PAGE_SIZE or type(last) is not bool
            or (last and token is not None)
            or (not last and (not rows or not isinstance(token, str) or not token.strip()))):
        raise _invalid()
    seen = batch.setdefault('seen', [])
    if not last and my_team.digest(token) in seen:
        raise _invalid('worklog_stalled')
    current = batch.setdefault('rows', {})
    for row in rows:
        identity, item = _candidate(scope, row, batch)
        if identity in current:
            raise _invalid()
        current[identity] = item
    if not last:
        seen.append(my_team.digest(token))
        batch['token'] = token
        return
    target = state['membership']
    if span:
        # Author batches overlap on tickets several members logged on; only the IDs matter here.
        for identity, item in current.items():
            target.setdefault(identity, item)
    elif target.keys() & current.keys():
        raise _invalid()
    else:
        target.update(current)
    if batch.get('restarted'):
        operation = 'cursor:' + my_team.digest([state['phase'], batch['teams'], ids])
        state.get('retryCounts', {}).pop(operation, None)
    state['batches'].pop(0)


def _read_page(scope, get, identity, offset, target):
    pad = timedelta(days=1)
    params = {'startedAfter': int((scope.start - pad).timestamp() * 1000) - 1,
              'startedBefore': int((scope.end + pad).timestamp() * 1000),
              'maxResults': 5000, 'startAt': offset}
    if target:
        params = {'startAt': offset, 'maxResults': 5000}
    response = get(f'/rest/api/3/issue/{identity}/worklog', params=params)
    if response.status_code in (403, 404):
        raise my_team.MyTeamError('worklog_restricted', 403, 'Check Jira worklog access.')
    return _body(response)


def _consume_page(scope, authors, identity, page, data):
    """Persist only keyed evidence. Stabilize a paged issue independently of other tickets."""
    offset = page.get('offset', 0)
    # A deletion may move the end of the list behind the committed cursor.
    # Revalidate from zero, even when that makes the old offset invalid.
    if (offset and type(data.get('total')) is int and data['total'] >= 0
            and data['total'] != page.get('total')):
        raise _invalid('worklog_total_changed')
    parsed = _page(data, offset, None, set(), scope, authors)
    if not parsed or not parsed[3]:
        raise _invalid()
    found, end, total, _ = parsed
    fingerprints = page.setdefault('fingerprints', {})
    entries = page.setdefault('entries', {})
    unstable = False
    for row in data['worklogs']:
        key = row['id']
        if (key.strip() != key or not _account(row['author'])
                or ('issueId' in row and str(row['issueId']) != identity)):
            raise _invalid()
        digest = scope._sign('worklog-id', key)
        if digest in fingerprints:
            unstable = True
        fingerprints[digest] = scope._sign('tuple', identity, key, row['author']['accountId'],
                                           row['started'], row['timeSpentSeconds'])
        if key in found:
            author, seconds, day = found[key]
            receipt = scope.receipt(identity, key, day) if author == scope.viewer else None
            entries[digest] = [authors[author], seconds, receipt]
    if not unstable and end < total:
        page.update(offset=end, total=total)
        return None
    fingerprint = my_team.digest(fingerprints)
    if not unstable and ((not offset and 'previous' not in page) or page.get('previous') == fingerprint):
        return entries
    attempts = page.get('attempts', 0) + 1
    page.clear()
    if attempts > 3:
        raise _invalid('worklog_unstable')
    page.update(previous=None if unstable else fingerprint, attempts=attempts)
    return None


def _details(scope, authors, get, state, checkpoint, can_submit):
    pending = state['queue']
    pages = state['pages']
    state.setdefault('observedAt', datetime.now(timezone.utc).isoformat())
    # Keep up to DETAIL_CONCURRENCY reads in flight and start the next issue as soon as any
    # read finishes. Never return with an outstanding socket: after a failure stop submitting
    # and drain. The transport clamps every request to the slice budget. Only this thread
    # writes checkpoints.
    running, errors, denial = {}, [], None
    while True:
        if not errors and denial is None:
            for identity in pending:
                if len(running) >= DETAIL_CONCURRENCY or not can_submit(len(running)):
                    break
                if identity not in running.values():
                    running[POOL.submit(_read_page, scope, get, identity, pages.get(identity, {}).get('offset', 0),
                                        identity in state['targets'])] = identity
        if not running:
            break
        done, _ = wait(list(running), return_when=FIRST_COMPLETED)
        finished = [(task, running.pop(task)) for task in done]
        # A denial must outrank a deadline (or a throttle) on any other call, even a later one.
        for task, _ in finished:
            error = task.exception()
            if isinstance(error, AuthError) or getattr(error, 'status', 0) in (401, 403):
                denial = denial or error
        if denial is not None:
            continue
        for task, identity in finished:
            # A failed page must not leak its unvalidated entries into a peer's checkpoint.
            page = {k: v.copy() if isinstance(v, (list, dict)) else v
                    for k, v in pages.get(identity, {}).items()}
            operation = f"detail:{identity}:{page.get('offset', 0)}"
            try:
                data = task.result()
                if identity in state['targets'] and isinstance(data.get('worklogs'), list):
                    page.setdefault('receipts', []).extend(
                        scope._sign('my-team-log-id-v1', identity, str(row['id']))
                        for row in data['worklogs'] if isinstance(row, dict) and 'id' in row)
                entries = _consume_page(scope, authors, identity, page, data)
            except (my_team.MyTeamError, my_team.MyTeamRateLimited, MyTeamBudgetExhausted, ValueError, OSError) as exc:
                error = _invalid() if isinstance(exc, (ValueError, OSError)) else exc
                if getattr(error, 'invalid_evidence', False) and page.get('offset', 0):
                    pages[identity] = {'previous': None}
                    checkpoint(state)
                error.operation = operation
                errors.append(error)
                continue
            if entries is None:
                pages[identity] = page
            else:
                state['entries'][identity] = entries
                # A moved log may no longer be eligible on its new ticket. Its identity
                # still contradicts any previous observation of the same ID elsewhere.
                state['logIds'][identity] = list(page['fingerprints'])
                if 'receipts' in page:
                    state['receipts'][identity] = page['receipts']
                pages.pop(identity, None)
                pending.remove(identity)
                state['checked'] += 1
            state.get('retryCounts', {}).pop(operation, None)
            checkpoint(state)
    if denial is not None:
        raise denial
    if errors:
        error = next((e for e in errors if isinstance(e, my_team.MyTeamRateLimited)), errors[0])
        if any(getattr(e, 'invalid_evidence', False) for e in errors):
            error.invalid_evidence = True
        raise error


def _aggregate(state, authors):
    verified, issues, receipts = [], [], []
    members = dict.fromkeys(authors.values(), 0)
    for identity in state['issues']:
        for author, seconds, _ in state['entries'][identity].values():
            members[authors[author]] += seconds
    by_issue = Counter()
    keys, seen, conflicts = set(), {}, set()
    for identity, item in state['issues'].items():
        if item['key'] in keys:
            raise _invalid('worklog_key_changed')
        keys.add(item['key'])
        verified.append({'issueId': identity, 'key': item['key'], 'inSelectedTeam': item['inSelectedTeam']})
        receipts.extend(state['receipts'].get(identity, []))
        totals = Counter()
        for digest in state['logIds'][identity]:
            if digest in seen:
                conflicts.update((identity, seen[digest]))
            seen[digest] = identity
        for author, seconds, receipt in state['entries'][identity].values():
            totals[author] += seconds
            if receipt:
                receipts.append(receipt)
        if totals:
            issue = {k: v for k, v in item.items() if k not in ('updated', 'team')}
            issue['authors'] = [{'accountId': authors[k], 'seconds': v} for k, v in sorted(totals.items())]
            issues.append(issue)
            for key, value in totals.items():
                by_issue[authors[key]] += value
    if conflicts:
        if state.get('rechecked'):
            raise _invalid('worklog_moved')
        state.update(rechecked=True, queue=sorted(conflicts), checked=len(verified) - len(conflicts))
        return None
    total = sum(members.values())
    if any(by_issue[key] != seconds for key, seconds in members.items()):
        raise _invalid('worklog_aggregate_mismatch')
    if total > MAX_SAFE_SECONDS:
        raise _invalid('worklog_overflow')
    return {'issues': issues, 'verifiedIssues': verified, 'memberSeconds': members, 'teamSeconds': total,
            'complete': True, 'reasons': [], 'receiptDigests': receipts,
            'departed': sorted(state.get('departed', []))}


def recheck(state, ids):
    """Late saves invalidate this target's evidence, never unrelated pages."""
    changed = set(map(str, ids))
    state['targets'] = sorted(set(state.get('targets', ())) | changed)
    for identity in changed:
        for field in ('entries', 'pages', 'receipts', 'logIds'):
            state.get(field, {}).pop(identity, None)
    for operation in list(state.get('retryCounts', {})):
        if operation.startswith('detail:') and operation.split(':')[1] in changed:
            state['retryCounts'].pop(operation)
    if state.get('phase') in ('reconcile', 'verify'):
        state['dirty'] = sorted(set(state.get('dirty', ())) | changed)


def _reconcile(scope, fields, state, ids):
    ordered = sorted(set(ids))
    if any(not isinstance(i, str) or not re.fullmatch('[1-9][0-9]*', i) for i in ordered):
        raise _invalid()
    batches = [batch for index in range(0, len(ordered), 50)
               for batch in _search_batches(scope, fields, scope.team_ids, ordered[index:index + 50])]
    state.update(phase='reconcile', reconcile=ordered, batches=batches, membership={}, dirty=[],
                 departed=sorted(set(state.get('departed', [])) - set(ordered)))


def _departed(scope, get, identity):
    # A missing search hit alone cannot distinguish a move from a lagging index.
    fields = ','.join((scope.team_field, scope.sprint_field, 'issuetype'))
    response = get(f'/rest/api/3/issue/{identity}', params={'fields': fields})
    if response.status_code == 404:
        raise _invalid('worklog_departure_unverified')
    data = _body(response)
    values = data.get('fields')
    if data.get('id') != identity or not isinstance(values, dict):
        return False
    team = values.get(scope.team_field)
    team_id = team.get('id') if isinstance(team, dict) else team
    if isinstance(team_id, str) and team_id.strip() and team_id == team_id.strip() and team_id not in scope.team_ids:
        return True
    sprints = values.get(scope.sprint_field)
    if (isinstance(sprints, list)
            and all(isinstance(row, dict) and re.fullmatch('[1-9][0-9]*', str(row.get('id'))) for row in sprints)
            and not any(str(row['id']) == str(scope.sprint_id) for row in sprints)):
        return True
    kind = values.get('issuetype')
    if not isinstance(kind, dict):
        return False
    if kind.get('subtask') is True:
        return True
    if scope.issue_types is None:
        return bool(re.fullmatch('[1-9][0-9]*', str(kind.get('id')))
                    and str(kind['id']) != scope.roles.planning_type_id())
    name = kind.get('name')
    return bool(scope.issue_types and isinstance(name, str) and name.strip() and name not in scope.issue_types)


def _check_omission(scope, fields, state, get, checkpoint):
    identity = state['omissions'][0]
    if not _departed(scope, get, identity):
        # Retry the missing ID only. A second reconciled query may see it again.
        state['batches'] = list(_search_batches(scope, fields, scope.team_ids, [identity]))
        state.pop('omissions')
        checkpoint(state)
        error = _invalid('worklog_departure_unverified')
        error.operation = 'departure:' + identity
        raise error
    state['departed'].append(identity)
    state['omissions'].pop(0)
    state.get('retryCounts', {}).pop('departure:' + identity, None)


def _transition(scope, fields, state):
    phase = state['phase']
    if phase == 'opening' and state.get('narrow'):
        state.update(phase='discovery', issues=state.pop('membership'), membership={},
                     batches=state.pop('discoveryBatches'))
    elif phase == 'opening':
        issues = state.pop('membership')
        state.update(phase='details', issues=issues, queue=sorted(issues, key=int), total=len(issues))
    elif phase == 'discovery':
        # D9: read what the worklog index names, app Log work targets and the previous snapshot's
        # counted tickets; every other listed ticket is verified zero on the index's evidence.
        found, issues = state.pop('membership'), state['issues']
        for identity, item in found.items():
            issues.setdefault(identity, item)
        read = (found.keys() | set(state['targets']) | set(state.get('counted', ()))) & issues.keys()
        zero = issues.keys() - read
        for identity in zero:
            state['entries'][identity] = {}
            state['logIds'][identity] = []
        state.update(phase='details', queue=sorted(read, key=int), total=len(issues), checked=len(zero))
    elif phase == 'details':
        state.update(phase='closing', membership={},
                     batches=list(_search_batches(scope, fields, scope.team_ids)))
    elif phase == 'closing':
        state['closing'] = state.pop('membership')
        ids = set(state['known']) | set(state['targets']) | (state['issues'].keys() - state['closing'].keys())
        _reconcile(scope, fields, state, ids)
    elif phase == 'reconcile':
        if 'omissions' not in state:
            state['omissions'] = sorted(set(state['reconcile']) - state['membership'].keys() - set(state['departed']))
            return
        state.pop('omissions')
        closing = state['closing']
        for identity in state['reconcile']:
            closing.pop(identity, None)
        closing.update(state.pop('membership'))
        if state['dirty']:
            _reconcile(scope, fields, state, state['dirty'])
            return
        state.pop('closing')
        prior = state['issues']
        pending = [i for i, item in closing.items() if i not in state['entries'] or prior.get(i) != item]
        state.update(phase='verify', issues=closing, queue=sorted(pending, key=int),
                     total=len(closing), checked=len(closing) - len(pending))
    elif phase == 'verify':
        state['closing'] = dict(state['issues'])
        _reconcile(scope, fields, state, state['dirty'])
    else:
        raise _invalid()


def advance(scope, authors, search, get, budget, state, checkpoint):
    """Advance one bounded slice. Only return totals after all evidence is settled."""
    fields = ['summary', 'status', 'assignee', 'updated', scope.team_field, scope.sprint_field, 'issuetype']
    ordered = sorted(authors)
    if 'phase' not in state:
        state.setdefault('known', [])
        state.setdefault('targets', [])
        state.update(phase='opening', membership={}, batches=list(_search_batches(scope, fields, scope.team_ids)),
                     entries={}, receipts={}, logIds={}, pages={}, checked=0, total=0)
        if state.get('narrow'):
            state['discoveryBatches'] = list(_search_batches(scope, fields, scope.team_ids, authors=ordered))
    author_keys = {author: scope._sign('worklog-author', author) for author in authors}
    deadline = time.monotonic() + 15

    def can_submit(in_flight):
        # Leave two physical attempts to verify the roster before publishing.
        return (not budget.expired and budget.remaining_seconds() > 1
                and budget.attempts + in_flight < budget.limit - 2 and time.monotonic() < deadline)

    while can_submit(0):
        try:
            if state['phase'] in ('opening', 'discovery', 'closing', 'reconcile') and state['batches']:
                _search_page(scope, fields, search, get, state, checkpoint, ordered)
                state.get('retryCounts', {}).pop(state['phase'], None)
            elif state['phase'] == 'reconcile' and state.get('omissions'):
                _check_omission(scope, fields, state, get, checkpoint)
            elif state['phase'] in ('details', 'verify') and state['queue']:
                _details(scope, author_keys, get, state, checkpoint, can_submit)
                continue
            elif state['phase'] == 'verify' and not state['dirty']:
                result = _aggregate(state, {v: k for k, v in author_keys.items()})
                if result is not None:
                    return result
            else:
                _transition(scope, fields, state)
        except MyTeamBudgetExhausted:
            return None
        except (ValueError, OSError) as exc:
            raise _invalid() from exc
        checkpoint(state)
    return None


def deleted_evidence(scope, get, since, missing, *, state=None, checkpoint=None, budget=None):
    """Match only positively deleted IDs. A missing feed entry proves nothing."""
    if not missing:
        return []
    if state is None:
        state = {}
    key = my_team.digest([since, {i: sorted(ids) for i, ids in missing.items()}])
    if state.get('deletions', {}).get('key') != key:
        state['deletions'] = {'key': key, 'cursor': since, 'matches': []}
    scan = state['deletions']
    expected = set().union(*missing.values())
    path = '/rest/api/3/worklog/deleted'
    while budget is None or (not budget.expired and budget.remaining_seconds() > 1
                             and budget.attempts < budget.limit - 2):
        try:
            response = get(path, params={'since': scan['cursor']})
        except MyTeamBudgetExhausted:
            return None
        if response.status_code == 404:
            return []
        data = _body(response)
        values = data.get('values')
        if not isinstance(values, list) or type(data.get('lastPage')) is not bool:
            raise _invalid('worklog_deletion_unverified')
        found = set(scan['matches'])
        for row in values:
            if (not isinstance(row, dict) or type(row.get('worklogId')) is not int
                    or row['worklogId'] <= 0 or type(row.get('updatedTime')) is not int
                    or row['updatedTime'] < since):
                raise _invalid('worklog_deletion_unverified')
            for identity, digests in missing.items():
                digest = scope._sign('my-team-log-id-v1', identity, str(row['worklogId']))
                if digest in digests:
                    found.add(digest)
        if data['lastPage'] or found == expected:
            return sorted(found)
        # Keep the request on the original authenticated Jira transport. Only the
        # numeric cursor may come from the upstream URL, never its origin.
        url = data.get('nextPage')
        cursor = parse_qs(urlsplit(url).query).get('since', []) if isinstance(url, str) else []
        if (len(cursor) != 1 or not re.fullmatch('[0-9]{1,19}', cursor[0])
                or int(cursor[0]) <= scan['cursor']):
            raise _invalid('worklog_deletion_stalled')
        scan.update(cursor=int(cursor[0]), matches=sorted(found))
        if checkpoint:
            checkpoint(state)
    return None

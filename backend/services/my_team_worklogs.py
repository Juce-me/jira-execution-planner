"""Viewer-scoped, bounded Jira discovery and direct worklog aggregation."""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import threading
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from backend.auth.jira_auth import AuthError
from backend.services import eng_board, my_team, planning_scope
from backend.services.my_team_transport import MyTeamBudgetExhausted, retry_after_seconds
from backend.services.planning_work import quote_jql
from backend.services.workspace_catalog_config import _top_level_parts

POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix='my-team-worklogs')
CACHE = my_team.MyTeamCache(ttl_seconds=60, max_entries=128)
MAX_AUTHORS = 250
MAX_ISSUES = 250
SEARCH_PAGES = 20
DETAIL_PAGES = 40


def invalidate(context, group_id):
    CACHE.bump_generation(my_team.generation_partition(context, group_id))


def fetch_roster(chosen, *, jira_get, viewer_account_id):
    """Do not interpret missing or malformed watcher evidence as an empty list."""
    def checked_get(path, params=None):
        response = jira_get(path, params=params)
        if path.endswith('/watchers') and response.status_code == 200:
            body = response.json()
            rows = body.get('watchers') if isinstance(body, dict) else None
            if (not isinstance(rows, list) or type(body.get('watchCount')) is not int or
                    body['watchCount'] < len(rows) or
                    any(not isinstance(row, dict) or not isinstance(row.get('accountId'), str)
                        or not row['accountId'].strip() for row in rows)):
                raise my_team.MyTeamError('roster_unavailable', 503, 'Roster evidence unavailable.')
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
        return (f'({base}) AND ' if base else '') + compiled['candidate_jql']

    def _sign(self, *values):
        return hmac.new(self.secret, json.dumps(values, separators=(',', ':')).encode(), hashlib.sha256).hexdigest()

    def proof(self, ticket):
        return self._sign('my-team-log-work-v1', self.identity, self.viewer, self.configuration, self.selected,
                          ticket, self.team_field, self.sprint_field, self.sprint_id,
                          self.start.isoformat(), self.end.isoformat(), self.predicate())

    def receipt(self, issue_id, worklog_id, started_date):
        return self._sign('my-team-worklog-receipt-v1', self.identity, self.viewer, str(issue_id), str(worklog_id),
                          started_date)


def queries(scope, authors, teams, fields):
    predicate = scope.predicate(teams)
    start = scope.start.date() - timedelta(days=1)
    end = scope.end.date() + timedelta(days=1)
    match = (f'worklogAuthor in ({",".join(map(quote_jql, authors))}) '
             f'AND worklogDate >= "{start}" AND worklogDate <= "{end}"') if authors else 'timeSpent IS NOT EMPTY'
    jql = f'({predicate}) AND {match}{scope.order}'
    if eng_board.paged_search_bytes(jql, fields) <= eng_board.MAX_ENCODED_REQUEST_BYTES:
        yield jql
    elif len(authors) > 1:
        mid = len(authors) // 2
        yield from queries(scope, authors[:mid], teams, fields)
        yield from queries(scope, authors[mid:], teams, fields)
    elif len(teams) > 1:
        mid = len(teams) // 2
        for batch in (teams[:mid], teams[mid:]):
            yield from queries(scope, authors, batch, fields)
    else:
        yield None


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
    if not isinstance(kind, dict):
        return None, 'type_unverified'
    if scope.issue_types is None:
        if str(kind.get('id') or '') != scope.roles.planning_type_id():
            return None, 'type_unverified'
    elif not kind.get('name') or (scope.issue_types and kind['name'] not in scope.issue_types):
        return None, 'type_unverified'
    return team, None


def _ordered_queries(scope, authors, fields):
    # Read the selected cohort independently of the worklog index. This also
    # verifies zeroes when a later contribution search runs out of budget.
    selected = scope.predicate((scope.selected,)) + scope.order
    others = tuple(team for team in scope.team_ids if team != scope.selected)
    yield selected if eng_board.paged_search_bytes(selected, fields) <= eng_board.MAX_ENCODED_REQUEST_BYTES else None
    if others:
        yield from queries(scope, authors, others, fields)
        # Run the index-cap fallback last so unrelated work cannot crowd out known contributions.
        yield from queries(scope, (), others, fields)


def _discover(scope, authors, jira_search, budget, reasons):
    fields = ['worklog', 'timespent', 'summary', 'status', 'assignee', scope.team_field, scope.sprint_field, 'issuetype']
    collected, pages = set(), 0
    for jql in _ordered_queries(scope, authors, fields):
        if budget.expired or not budget.remaining_seconds():
            reasons.add('deadline')
            return
        token, tokens, seen, batch = None, set(), set(), []
        while True:
            if not jql or eng_board.encoded_search_bytes(jql, fields, token) > eng_board.MAX_ENCODED_REQUEST_BYTES:
                reasons.add('byte_budget')
                break
            if pages >= SEARCH_PAGES:
                reasons.add('search_limit')
                yield batch
                return
            payload = {'jql': jql, 'fields': fields, 'maxResults': eng_board.PAGE_SIZE}
            if token:
                payload['nextPageToken'] = token
            try:
                data = my_team.call_with_deadline(lambda: _body(jira_search(payload)), budget, pool=POOL)
            except (my_team.MyTeamError, OSError, ValueError) as error:
                if not collected or (isinstance(error, my_team.MyTeamError) and error.status != 502):
                    raise
                reasons.add('incomplete_page')
                yield batch
                return
            except MyTeamBudgetExhausted:
                data = my_team.UNFINISHED
            if data is my_team.UNFINISHED:
                reasons.add('deadline')
                yield batch
                return
            pages += 1
            rows = data.get('issues')
            if not isinstance(rows, list) or len(rows) > eng_board.PAGE_SIZE:
                reasons.add('incomplete_page')
                yield batch
                return
            for issue in rows:
                identity = issue.get('id') if isinstance(issue, dict) else None
                if (not isinstance(identity, str) or not re.fullmatch('[0-9]+', identity) or identity in seen or
                        not my_team.ISSUE_KEY_RE.fullmatch(str(issue.get('key') or ''))):
                    reasons.add('incomplete_page')
                    continue
                seen.add(identity)
                team, reason = issue_scope(scope, issue.get('fields'))
                if reason:
                    reasons.add(reason)
                    continue
                if identity in collected:
                    continue
                if len(collected) >= MAX_ISSUES:
                    reasons.add('issue_limit')
                    yield batch
                    return
                collected.add(identity)
                batch.append((issue, team))
            token = data.get('nextPageToken')
            if data.get('isLast') is True and not token:
                break
            if (data.get('isLast') is not False or not rows or not isinstance(token, str)
                    or not token.strip() or token in tokens):
                reasons.add('incomplete_page')
                yield batch
                return
            tokens.add(token)
        # Detail work on this batch runs before the next search starts.
        yield batch


def collect(scope, authors, jira_search, jira_get, budget, receipts, partial):
    reasons = {'roster_partial'} if partial else set()
    pages, lock = 0, threading.Lock()

    def claim_page():
        nonlocal pages
        with lock:
            pages += 1
            return pages <= DETAIL_PAGES

    ordered, results = [], []
    if authors:
        for batch in _discover(scope, authors, jira_search, budget, reasons):
            batch.sort(key=lambda pair: (pair[1] != scope.selected, not pair[0]['fields'].get('timespent')))
            tasks = [lambda i=i: visible_entries(i, scope, authors, jira_get, claim_page) for i, _ in batch]
            ordered.extend(batch)
            results.extend(my_team.run_bounded(tasks, budget, pool=POOL, max_in_flight=2))
    if 'deadline' in reasons and not ordered:
        raise my_team.MyTeamError('deadline', 503, 'Worklog search timed out.')
    issues, pending, verified = [], set(receipts), []
    for (issue, team), result in zip(ordered, results):
        if result is my_team.UNFINISHED:
            reasons.add('deadline')
            # No further I/O after timeout. Keep evidence already in the search response.
            result = visible_entries(issue, scope, authors, jira_get, lambda: False)
        entries, incomplete = result
        reasons.update(incomplete)
        if not incomplete and (team == scope.selected or entries):
            verified.append(issue['key'])
        totals = Counter()
        for key, (author, seconds, started_date) in entries.items():
            totals[author] += seconds
            if pending and author == scope.viewer:
                pending.discard(scope.receipt(issue['id'], key, started_date))
        if totals:
            fields = issue['fields']
            issues.append({'issueId': issue['id'], 'key': issue['key'], 'summary': fields.get('summary') or '',
                           'status': (fields.get('status') or {}).get('name') or '',
                           'inSelectedTeam': team == scope.selected,
                           'assigneeAccountId': (fields.get('assignee') or {}).get('accountId'),
                           'authors': [{'accountId': k, 'seconds': v} for k, v in sorted(totals.items())]})
    if pending:
        reasons.add('roster_changed' if not partial and scope.viewer not in authors else 'worklog_pending')
    result = {'issues': issues, 'complete': not reasons, 'reasons': sorted(reasons)}
    if verified:
        result['verifiedIssueKeys'] = verified
    return result

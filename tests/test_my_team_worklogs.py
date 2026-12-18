"""Worklog admission, viewer isolation, pagination and exact direct-entry evidence."""

import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from dataclasses import replace
from unittest.mock import patch

import jira_server
from backend.routes import my_team_routes as routes
from backend.services import eng_board, my_team, my_team_worklogs as logs
from backend.services.planning_work import MODEL_RND_2027, WorkRequest, WorkRoles
from backend.services.epic_refresh import EpicRefreshLimiter
from backend.services.my_team_transport import MyTeamBudget
from tests.test_my_team_roles import ACTIVE_ROWS, SPRINT, VIEWER, FakeResponse, MyTeamRouteCase, snapshot

START = '2026-10-01T00:00:00Z'
END = '2027-01-01T00:00:00Z'
SCOPE = logs.Scope(logs.instant(START), logs.instant(END), 12, None, ('t-alpha', 't-beta'), 't-alpha',
                   'team', 'sprint', ('Story',), None, 'project = DEMO', '', VIEWER, ('site',), (), b'test')


def entry(key='1', author=VIEWER, started=START, seconds=60):
    return {'id': key, 'started': started, 'timeSpentSeconds': seconds, 'author': {'accountId': author},
            'comment': 'never return', 'updateAuthor': {'accountId': VIEWER}}


def page(rows, offset=0, total=None):
    return {'worklogs': rows, 'total': len(rows) if total is None else total, 'startAt': offset}


def issue(rows, key=1, team='t-alpha'):
    return {'id': str(key), 'key': f'DEMO-{key}', 'fields': {
        'team': {'id': team}, 'sprint': [{'id': 12}], 'issuetype': {'name': 'Story'},
        'summary': 'Demo', 'status': {'name': 'Open'}, 'worklog': page(rows)}}


def collect(search, authors=(VIEWER,), receipts=(), scope=SCOPE):
    def forbidden(*args, **kwargs):
        raise AssertionError('unexpected detail')
    return logs.collect(scope, authors, search, forbidden, MyTeamBudget('worklogs'), receipts, False)


class WorklogDiscoveryTests(unittest.TestCase):
    def test_selected_team_precedes_department_cap_and_keeps_each_author(self):
        calls = []
        owned = issue([entry(seconds=64 * 3600, started='2026-10-01T04:07:00+0200'),
                       entry('2', author='peer', seconds=3 * 3600, started='2026-10-29T10:57:00+0200')])
        def search(payload):
            calls.append(payload['jql'])
            if 't-beta' not in payload['jql']:
                rows = [owned, issue([], 2)]
            else:
                rows = [issue([entry(author='other')], k, 't-beta') for k in (3, 4)]
            return FakeResponse(200, {'issues': rows, 'isLast': True})

        with patch.object(logs, 'MAX_ISSUES', 3):
            result = collect(search, (VIEWER, 'peer'))
        self.assertNotIn('t-beta', calls[0])
        self.assertNotIn('t-alpha', calls[1])
        self.assertEqual(result['reasons'], ['issue_limit'])
        self.assertEqual(result['issues'][0]['key'], 'DEMO-1')
        self.assertEqual({a['accountId']: a['seconds'] for a in result['issues'][0]['authors']},
                         {VIEWER: 230400, 'peer': 10800})
        self.assertEqual(result['verifiedIssueKeys'], ['DEMO-1', 'DEMO-2'])

    def test_group_disjunction_order_and_template(self):
        base, order = logs.base_parts('project=A OR summary ~ "ORDER BY" OrDeR bY updated DESC', '')
        scope = replace(SCOPE, base=base, order=order)
        query = next(logs.queries(scope, ('a"b',), scope.team_ids, ['worklog']))
        self.assertIn('((project=A OR summary ~ "ORDER BY") AND "Team[Team]" in', query)
        self.assertIn('Sprint = 12 AND type = "Story") AND worklogAuthor', query)
        self.assertNotIn('timeSpent IS NOT EMPTY', query)
        planned = list(logs._ordered_queries(scope, (VIEWER,), ['worklog']))
        self.assertIn('worklogAuthor', planned[1])
        self.assertIn('timeSpent IS NOT EMPTY', planned[-1])
        self.assertIn('2026-09-30', query)
        self.assertIn('2027-01-02', query)
        self.assertTrue(query.endswith('OrDeR bY updated DESC'))
        for base, template in [('A ORDER BY updated AND x', ''), ('A', 'x OR {TEAM_IDS}'),
                               ('A OR "Team[Team]" = "x"', '')]:
            with self.assertRaises(ValueError):
                logs.base_parts(base, template)

    def test_offsets_author_same_entry_only_and_immutable_ids(self):
        rows = [entry(), entry('2', started='2026-10-01T01:00:00+0200'),
                entry('3', started='2026-12-31T19:00:00-0500'), entry('4', author='other'),
                entry('5', started='2027-01-01T01:00:00+0200', seconds=900),
                entry('6', started='2026-09-30T23:59:59-0700', seconds=900)]
        data = {'issues': [issue(rows, team='t-beta'), issue(rows, 2, 'foreign')], 'isLast': True}
        result = collect(lambda _: FakeResponse(200, data), receipts=[SCOPE.receipt('1', '1', '2026-10-01')])
        self.assertEqual(result['reasons'], ['team_unverified'])
        self.assertEqual(result['issues'][0]['authors'], [{'accountId': VIEWER, 'seconds': 180}])
        self.assertFalse(result['issues'][0]['inSelectedTeam'])
        self.assertNotIn('comment', str(result))

    def test_receipt_requires_same_started_date_on_readback(self):
        def search(_):
            return FakeResponse(200, {'issues': [issue([entry()])], 'isLast': True})

        receipt = SCOPE.receipt('1', '1', '2026-10-02')
        self.assertEqual(collect(search, receipts=[receipt])['reasons'], ['worklog_pending'])

    def test_truncated_restarts_at_zero_and_rejects_repeats_and_denial(self):
        item = issue([entry()])
        item['fields']['worklog']['total'] = 2
        for second, expected, reasons in [
                (FakeResponse(200, page([entry('2')], 1, 2)), 2, set()),
                (FakeResponse(200, page([entry()], 1, 2)), 1, {'incomplete_page'}),
                (FakeResponse(200, page([entry('2')], 1, 3)), 1, {'incomplete_page'}),
                (FakeResponse(503), 1, {'incomplete_page'}),
                (FakeResponse(403), 0, {'worklog_restricted'})]:
            calls = []

            def get(path, params):
                calls.append(params)
                return second if params['startAt'] else FakeResponse(200, page([entry()], 0, 2))

            found, flags = logs.visible_entries(item, SCOPE, (VIEWER,), get, lambda: True)
            self.assertEqual((len(found), flags), (expected, reasons))
            self.assertEqual([p['startAt'] for p in calls], [0, 1])
            self.assertEqual(calls[0]['startedAfter'], int(SCOPE.start.timestamp() * 1000) - 86400000 - 1)
            self.assertEqual(calls[0]['startedBefore'], int(SCOPE.end.timestamp() * 1000) + 86400000)

    def test_250_embedded_false_positives_need_no_detail_calls(self):
        def search(payload):
            start = int(payload.get('nextPageToken', 1))
            end = min(start + payload['maxResults'], 251)
            rows = [issue([entry(author='other')], k) for k in range(start, end)]
            return FakeResponse(200, {'issues': rows, 'isLast': end == 251,
                                      'nextPageToken': str(end) if end < 251 else None})
        result = collect(search)
        self.assertTrue(result['complete'])
        self.assertEqual(result['issues'], [])
        self.assertEqual(result['reasons'], [])
        self.assertEqual(len(result['verifiedIssueKeys']), 250)

    def test_chunks_fit_continuations_and_deduplicate_across_chunks(self):
        authors = (VIEWER,) + tuple(f'{i:036}' for i in range(249))
        calls = []

        def search(payload):
            calls.append(payload)
            token = payload.get('nextPageToken')
            self.assertLessEqual(eng_board.encoded_search_bytes(payload['jql'], payload['fields'], token), 7000)
            if token:
                return FakeResponse(200, {'issues': [], 'isLast': True})
            return FakeResponse(200, {'issues': [issue([entry()])], 'isLast': False,
                                      'nextPageToken': 'x' * int(len(payload['jql']) * 1.5)})

        result = collect(search, authors)
        self.assertTrue(result['complete'], result)
        self.assertGreater(len(calls), 2)
        self.assertEqual(sum('timeSpent IS NOT EMPTY' in item['jql'] for item in calls
                             if 'nextPageToken' not in item), 1)
        self.assertEqual(len(result['issues']), 1)
        self.assertEqual(result['issues'][0]['authors'][0]['seconds'], 60)
        calls.clear()
        result = collect(search, ('x' * 8000, VIEWER))
        self.assertIn('t-alpha', calls[0]['jql'])
        self.assertTrue(any('worklogAuthor' in call['jql'] for call in calls))
        self.assertEqual(result['verifiedIssueKeys'], ['DEMO-1'])
        self.assertEqual(result['reasons'], ['byte_budget'])

    def test_oversized_continuation_and_rate_limit(self):
        response = FakeResponse(200, {'issues': [issue([])], 'isLast': False, 'nextPageToken': 'x' * 7000})
        self.assertEqual(collect(lambda _: response)['reasons'], ['byte_budget'])
        with self.assertRaises(my_team.MyTeamRateLimited):
            collect(lambda _: FakeResponse(429))


    def test_tracked_time_fallback_finds_an_older_unindexed_entry(self):
        item = issue([entry(author='other')], team='t-beta')
        item['fields']['worklog']['total'] = 1001

        def search(payload):
            query = payload['jql']
            matches = [item] if 'timeSpent IS NOT EMPTY' in query and 't-beta' in query else []
            return FakeResponse(200, {'issues': matches, 'isLast': True})

        def get(path, params):
            self.assertEqual(params['startAt'], 0)
            return FakeResponse(200, page([entry()]))

        result = logs.collect(SCOPE, (VIEWER,), search, get, MyTeamBudget('worklogs'), (), False)
        self.assertTrue(result['complete'])
        self.assertEqual(result['issues'][0]['authors'], [{'accountId': VIEWER, 'seconds': 60}])
        self.assertFalse(result['issues'][0]['inSelectedTeam'])
        self.assertEqual(result['issues'][0]['issueId'], '1')

    def test_selected_details_precede_contribution_timeout(self):
        item = issue([])
        item['fields'].update(worklog=None, timespent=60)
        calls = []

        def search(payload):
            if 't-beta' in payload['jql']:
                calls.append('contribution')
                raise logs.MyTeamBudgetExhausted('deadline')
            return FakeResponse(200, {'issues': [item], 'isLast': True})

        def get(path, params):
            calls.append('selected detail')
            return FakeResponse(200, page([entry()]))

        result = logs.collect(SCOPE, (VIEWER,), search, get, MyTeamBudget('worklogs'), (), False)
        self.assertEqual(calls, ['selected detail', 'contribution'])
        self.assertEqual(result['reasons'], ['deadline'])
        self.assertEqual(result['verifiedIssueKeys'], ['DEMO-1'])
        self.assertEqual(result['issues'][0]['authors'][0]['seconds'], 60)

    def test_later_search_unavailable_keeps_results_but_auth_and_throttle_are_terminal(self):
        def read(status):
            def search(payload):
                if 't-beta' in payload['jql']:
                    return FakeResponse(status)
                return FakeResponse(200, {'issues': [issue([entry()])], 'isLast': True})
            return collect(search)

        result = read(503)
        self.assertEqual(result['reasons'], ['incomplete_page'])
        self.assertEqual(result['verifiedIssueKeys'], ['DEMO-1'])
        self.assertEqual(result['issues'][0]['authors'][0]['seconds'], 60)
        for status, error in [(401, logs.AuthError), (403, my_team.MyTeamError), (429, my_team.MyTeamRateLimited)]:
            with self.assertRaises(error):
                read(status)
        with self.assertRaises(my_team.MyTeamError):
            collect(lambda _: FakeResponse(503))

    def test_first_detail_failure_keeps_embedded_evidence_unless_access_denied(self):
        item = issue([entry(), entry('2', author='other')])
        item['fields']['worklog']['total'] = 3
        for status, expected, reason in [(503, {'1': (VIEWER, 60, '2026-10-01')}, 'incomplete_page'),
                                         (403, {}, 'worklog_restricted'), (404, {}, 'worklog_restricted')]:
            result = logs.visible_entries(item, SCOPE, (VIEWER,), lambda *a, **k: FakeResponse(status), lambda: True)
            self.assertEqual(result, (expected, {reason}))

    def test_stale_index_sprint_and_type_are_dropped_before_detail(self):
        stale = issue([entry()], team='t-beta')
        stale['fields'].update(sprint=[{'id': 11}], worklog=None)
        changed = issue([entry()], key=2)
        changed['fields'].update(issuetype={'name': 'Task'}, worklog=None)
        payload = collect(lambda _: FakeResponse(200, {'issues': [stale, changed], 'isLast': True}))
        self.assertEqual(payload, {'complete': False, 'issues': [], 'reasons': ['sprint_unverified', 'type_unverified']})

    def test_identical_restricted_reads_share_one_generation(self):
        state = {'args': {'refresh': False}, 'key': ('ws', 'user', 'group'), 'partition': ('ws', 'user', 'group'),
                 'generation': 0, 'limiter_scope': 'test'}
        started, release, joined = threading.Event(), threading.Event(), threading.Event()
        cache = my_team.MyTeamCache()
        future = cache.inflight_future

        def observe(*args):
            result = future(*args)
            if not result[1]:
                joined.set()
            return result

        def search(_):
            started.set()
            release.wait(5)
            return FakeResponse(200, {'issues': [], 'isLast': True})

        def read():
            return routes._worklog_results(state, SCOPE, 'CAP-1', (VIEWER,), True, (),
                                           MyTeamBudget('worklogs'), search, self.fail)

        with patch.object(logs, 'CACHE', cache), patch.object(cache, 'inflight_future', observe), \
                patch.object(routes, 'WORKLOG_MISS_LIMITER', EpicRefreshLimiter()), ThreadPoolExecutor(2) as pool:
            owner = pool.submit(read)
            self.assertTrue(started.wait(5))
            follower = pool.submit(read)
            self.assertTrue(joined.wait(5))
            release.set()
            self.assertEqual(owner.result(), follower.result())
            self.assertEqual(owner.result()['reasons'], ['roster_partial'])

    def test_late_tracked_issue_survives_more_tickets_than_detail_budget(self):
        items = [issue([], i) for i in range(1, 50)]
        for i, item in enumerate(items):
            fields = item['fields']
            del fields['worklog']
            fields['timespent'] = None if i < 15 else 144000
        calls = []

        def search(payload):
            self.assertIn('timespent', payload['fields'])
            return FakeResponse(200, {'issues': items, 'isLast': True})

        def get(path, params):
            calls.append(path)
            return FakeResponse(200, page([entry(seconds=144000, started='2026-11-23T12:00:00+0100')]))

        result = logs.collect(SCOPE, (VIEWER,), search, get, MyTeamBudget('worklogs'), (), False)
        self.assertEqual(len(calls), 34)
        self.assertTrue(result['complete'])
        self.assertEqual(len(result['verifiedIssueKeys']), 49)
        late = next(row for row in result['issues'] if row['key'] == 'DEMO-48')
        self.assertEqual(late['authors'], [{'accountId': VIEWER, 'seconds': 144000}])

    def test_detail_and_search_page_limits(self):
        items = [issue([], i) for i in range(1, 45)]
        for item in items:
            del item['fields']['worklog']
        calls = []

        def get(path, params):
            calls.append(path)
            return FakeResponse(200, page([]))

        result = logs.collect(SCOPE, (VIEWER,), lambda _: FakeResponse(200, {'issues': items, 'isLast': True}),
                              get, MyTeamBudget('worklogs'), (), False)
        self.assertEqual(len(calls), 40)
        self.assertEqual(result['reasons'], ['detail_limit'])
        calls.clear()

        def endless(payload):
            calls.append(payload)
            return FakeResponse(200, {'issues': [issue([], len(calls))], 'isLast': False,
                                      'nextPageToken': str(len(calls))})

        self.assertEqual(collect(endless)['reasons'], ['search_limit'])
        self.assertEqual(len(calls), 20)

    def test_same_key_coalesces_and_late_owner_cannot_overwrite_refresh(self):
        state = {'args': {'refresh': False}, 'key': ('ws', 'user', 'group'), 'partition': ('ws', 'user', 'group'),
                 'generation': 0, 'limiter_scope': 'test'}
        started, release, joined = threading.Event(), threading.Event(), threading.Event()
        cache = my_team.MyTeamCache()
        future = cache.inflight_future

        def observe(*args):
            result = future(*args)
            if not result[1]:
                joined.set()
            return result

        def old(_):
            started.set()
            release.wait(5)
            return FakeResponse(200, {'issues': [], 'isLast': True})

        def read(refresh, search):
            return routes._worklog_results(dict(state, args={'refresh': refresh}), SCOPE, 'CAP-1', (VIEWER,),
                                           False, (), MyTeamBudget('worklogs'), search, self.fail)

        with patch.object(logs, 'CACHE', cache), patch.object(cache, 'inflight_future', observe), \
                patch.object(routes, 'WORKLOG_MISS_LIMITER', EpicRefreshLimiter()), ThreadPoolExecutor(2) as pool:
            owner = pool.submit(read, False, old)
            self.assertTrue(started.wait(5))
            follower = pool.submit(read, False, self.fail)
            self.assertTrue(joined.wait(5))
            current = read(True, lambda _: FakeResponse(200, {'issues': [issue([entry()])], 'isLast': True}))
            release.set()
            for future in (owner, follower):
                with self.assertRaisesRegex(my_team.MyTeamError, 'worklog_superseded'):
                    future.result()
            self.assertEqual(read(False, self.fail), current)
            self.assertEqual(len(current['issues']), 1)


class WorklogRouteTests(MyTeamRouteCase):
    def setUp(self):
        super().setUp()
        self.snapshots['board:1'] = snapshot(ACTIVE_ROWS)
        self.patch(jira_server, 'get_team_field_id', lambda: 'team')
        self.patch(jira_server, 'get_sprint_field_id', lambda: 'sprint')
        self.patch(jira_server, 'get_configured_issue_types', lambda: ['Story'])
        self.patch(jira_server, 'JQL_QUERY_TEMPLATE', '')
        for name in ('WORKLOG_LIMITER', 'WORKLOG_MISS_LIMITER'):
            self.patch(routes, name, EpicRefreshLimiter(8, clock=lambda: self.now[0]))
        self.patch(logs, 'CACHE', my_team.MyTeamCache(60, clock=lambda: self.now[0]))
        self.assertEqual(self.teams().status_code, 200)
        self.calls = []

        def search(payload, index):
            if 'worklog' not in payload['fields']:
                return None
            self.calls.append(payload)
            return FakeResponse(200, {'issues': [issue([entry()])], 'isLast': True})
        self.jira.search_hook = search

    def read(self, headers=None, **args):
        return self.client.get('/api/my-team/worklogs', headers=headers, query_string={
            'group': 'g1', 'team': 't-alpha', 'sprint': SPRINT, 'sprintId': '12', **args})

    def test_selectors_and_phase_fail_before_calls(self):
        before = len(self.http_calls())
        for params, status in [({'ticket': 'CAP-2'}, 400), ({'sprintId': 0}, 400), ({'jql': 'x'}, 400),
                               ({'team': ['t-alpha', 't-alpha']}, 400), ({'sprintId': 23}, 409),
                               ({'sprintId': 13, 'sprint': '2027Q1'}, 503),
                               ({'headers': {'X-Worklog-Receipts': 'x'}}, 400)]:
            response = self.read(**params)
            self.assertEqual(response.status_code, status, response.get_json())
        for override in [{'state': 'other'}, {'state': 'closed'}]:
            self.snapshots['board:1'] = snapshot([{**ACTIVE_ROWS[1], 'startDate': START, 'endDate': END, **override}])
            self.assert_error(self.read(), 503, 'worklog_window_unavailable')
        self.assertEqual(len(self.http_calls()), before)

    def test_named_quarter_includes_early_logs_despite_late_sprint_activation(self):
        self.snapshots['board:1'] = snapshot([{**ACTIVE_ROWS[1], 'startDate': '2026-10-22T08:33:00Z',
                                               'endDate': '2027-01-01T23:00:00Z'}])
        rows = [entry('1', started='2026-10-01T03:30:00+0300', seconds=216000),
                entry('2', author='acc-ann', started='2026-11-30T19:00:00+0100', seconds=55800),
                entry('3', started='2027-01-01T01:00:00Z')]
        self.jira.search_hook = lambda payload, _: FakeResponse(200, {'issues': [issue(rows)], 'isLast': True})
        body = self.read().get_json()
        self.assertEqual(body['startDate'], '2026-10-01T00:00:00+00:00')
        self.assertEqual(body['endDate'], '2027-01-01T00:00:00+00:00')
        self.assertEqual({row['accountId']: row['seconds'] for row in body['issues'][0]['authors']},
                         {VIEWER: 216000, 'acc-ann': 55800})

    def test_automatic_candidate_cache_and_pending_receipt(self):
        response = self.read()
        self.assertEqual(response.status_code, 200, response.get_json())
        body = response.get_json()
        self.assertTrue(body['complete'])
        self.assertEqual(body['rosterTicket'], 'CAP-1')
        self.assertEqual(body['eligibleAccountIds'], sorted([VIEWER, 'acc-ann']))
        self.assertEqual(body['viewerAccountId'], VIEWER)
        self.assertEqual(len(body['writeContext']), 64)
        self.assertEqual(self.read().get_json(), body)
        self.assertEqual(len(self.calls), 3)
        self.assertIn('t-alpha', self.calls[0]['jql'])
        self.assertNotIn('t-alpha', self.calls[1]['jql'])
        self.assertNotIn('acc-olga', self.calls[1]['jql'])
        self.now[0] += 61
        self.assertEqual(self.read().get_json(), body)
        self.assertEqual(len(self.calls), 6)
        logs.invalidate(self.context, 'g1')
        my_team.CANDIDATE_CACHE.clear()
        pending = self.read(headers={'X-Worklog-Receipts': 'a' * 64}).get_json()
        self.assertEqual(pending['reasons'], ['worklog_pending'])
        self.assertFalse(logs.CACHE.entries)

    def test_legacy_field_mappings_partition_cache_and_write_proof(self):
        original = self.read().get_json()
        self.patch(jira_server, 'get_sprint_field_id', lambda: 'other_sprint')
        changed = self.read().get_json()
        self.assertNotEqual(changed['writeContext'], original['writeContext'])
        self.assertEqual(changed['reasons'], ['sprint_unverified'])
        self.assertEqual(changed['issues'], [])
        self.assertNotEqual(SCOPE.proof('CAP-1'), replace(SCOPE, team_field='other_team').proof('CAP-1'))

    def test_restricted_cache_invalidation_and_refresh(self):
        self.assertTrue(self.read().get_json()['complete'])
        self.jira.get_hook = lambda path, _: FakeResponse(403) if path.endswith('/watchers') else None
        partial = self.read().get_json()
        self.assertEqual(partial['reasons'], ['roster_partial'])
        self.assertIsNone(partial['writeContext'])
        self.assertEqual(partial['eligibleAccountIds'], [VIEWER])
        self.jira.get_hook = None
        self.assertTrue(self.read().get_json()['complete'])
        self.assertEqual(len(self.calls), 9)
        self.assertTrue(self.read(refresh='true').get_json()['complete'])
        self.assertEqual(self.read(refresh='true').status_code, 429)

    def test_promoted_uses_mapped_team_sprint_and_type_and_rejects_stale_digest(self):
        self.inputs.sources[0].configuration_id = 'delivery'
        self.inputs.sources[0].configuration_revision = 7
        self.assertEqual(self.teams().status_code, 200)
        self.calls.clear()
        config = SimpleNamespace(configuration_id='delivery', revision=7, quarter=SPRINT, digest='digest',
                                 model=MODEL_RND_2027, legacy=None, hierarchy={'planningIssueTypeId': '123'},
                                 fields={'team': {'fieldId': 'customfield_11'}, 'sprint': {'fieldId': 'customfield_12'}},
                                 scope={'projects': [{'key': 'DEMO'}]})
        work = WorkRequest(config, WorkRoles(config), self.snapshots['board:1'].payload[1])
        self.patch(routes.work_request, 'admit', lambda *args, **kwargs: (work, None))
        self.patch(jira_server, 'JQL_QUERY', '')
        selectors = dict(configurationId='delivery', configurationRevision='7', quarter=SPRINT)
        self.assert_error(self.read(**selectors, configurationDigest='old'), 409, 'configuration_scope_changed')
        self.assertFalse(self.calls)
        response = self.read(**selectors, configurationDigest='digest')
        self.assertEqual(response.status_code, 200, response.get_json())
        jql = self.calls[0]['jql']
        for phrase in ('cf[11]', 'cf[12] = 12', 'issuetype = 123'):
            self.assertIn(phrase, jql)

    def test_missing_watchers_cannot_confirm_zero(self):
        self.jira.get_hook = lambda path, _: FakeResponse(200, {}) if path.endswith('/watchers') else None
        self.assert_error(self.read(), 503, 'roster_unavailable')
        self.assertFalse(self.calls)

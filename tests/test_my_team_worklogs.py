"""Worklog admission, viewer isolation, pagination and exact direct-entry evidence."""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import json
import os
import re
import threading
from unittest import mock
from types import SimpleNamespace
import unittest
from dataclasses import replace

import jira_server
from backend.routes import my_team_routes as routes
from backend.services import my_team, my_team_snapshot_reads as reads, my_team_worklogs as logs
from backend.services.planning_work import MODEL_RND_2027, WorkRequest, WorkRoles
from backend.services.epic_refresh import EpicRefreshLimiter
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


class WorklogDiscoveryTests(unittest.TestCase):
    def test_group_disjunction_order_and_template(self):
        base, order = logs.base_parts('project=A OR summary ~ "ORDER BY" OrDeR bY updated DESC', '')
        scope = replace(SCOPE, base=base, order=order)
        query = scope.predicate() + scope.order
        self.assertIn('(project=A OR summary ~ "ORDER BY") AND "Team[Team]" in', query)
        self.assertIn('Sprint = 12 AND type = "Story"', query)
        self.assertNotIn('worklogAuthor', query)
        self.assertTrue(query.endswith('OrDeR bY updated DESC'))
        for base, template in [('A ORDER BY updated AND x', ''), ('A', 'x OR {TEAM_IDS}'),
                               ('A OR "Team[Team]" = "x"', '')]:
            with self.assertRaises(ValueError):
                logs.base_parts(base, template)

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
        self.assertEqual(logs.issue_scope(SCOPE, stale['fields'])[1], 'sprint_unverified')
        self.assertEqual(logs.issue_scope(SCOPE, changed['fields'])[1], 'type_unverified')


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
        self.assertEqual(self.teams().status_code, 200)
        self.calls = []

        self.rows = [entry()]
        self.details = []

        def get(path, params):
            if path.endswith('/worklog'):
                self.details.append(params)
                return FakeResponse(200, page(self.rows))
        self.jira.get_hook = get

        def search(payload, index):
            if 'issuetype' not in payload['fields']:
                return None
            self.calls.append(payload)
            item = issue([])
            if 'customfield_11' in payload['fields']:
                item['fields'].update(customfield_11={'id': 't-alpha'}, customfield_12=[{'id': 12}],
                                      issuetype={'id': '123'})
            return FakeResponse(200, {'issues': [item], 'isLast': True})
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
        self.rows = rows
        body = self.read().get_json()
        self.assertEqual(body['startDate'], '2026-10-01T00:00:00+00:00')
        self.assertEqual(body['endDate'], '2027-01-01T00:00:00+00:00')
        self.assertEqual({row['accountId']: row['seconds'] for row in body['snapshot']['issues'][0]['authors']},
                         {VIEWER: 216000, 'acc-ann': 55800})

    def test_persistent_hit_then_refresh_replaces_deleted_entries(self):
        body = self.read().get_json()
        self.assertEqual(body['scanState'], 'complete', body)
        self.assertEqual(body['rosterTicket'], 'CAP-1')
        self.assertEqual(body['eligibleAccountIds'], sorted([VIEWER, 'acc-ann']))
        self.assertEqual(len(body['writeContext']), 64)
        self.assertEqual(body['snapshot']['memberSeconds'], {VIEWER: 60, 'acc-ann': 0})
        self.assertNotIn('receipt', str(body['snapshot']).lower())
        self.assertNotIn('comment', str(body))
        my_team.CANDIDATE_CACHE.clear()
        self.assertEqual(self.read().get_json()['snapshot'], body['snapshot'])
        self.assertEqual(len(self.details), 1)
        self.rows = []
        fresh = self.read(refresh='true').get_json()
        self.assertEqual(fresh['snapshot']['teamSeconds'], 0)
        self.assertEqual(len(self.details), 2)
        self.assertEqual(self.read(refresh='true').status_code, 429)

    def test_server_timing_reports_numeric_phases_only(self):
        response = self.read()
        self.assertEqual(response.status_code, 200, response.get_json())
        header = response.headers['Server-Timing']
        phases = dict(re.fullmatch(r'(\w+);dur=\d+(?:;desc="\d+")?', part.strip()).group(1, 0)
                      for part in header.split(','))
        self.assertTrue({'admit', 'scope', 'candidate', 'roster', 'claim', 'advance',
                         'total'} <= set(phases), header)
        for secret in (VIEWER, 'acc-ann', 'CAP-1', 't-alpha', SPRINT):
            self.assertNotIn(secret, header)
        error = self.read(sprintId=0)
        self.assertRegex(error.headers['Server-Timing'], r'total;dur=\d+$')

    def test_check_read_serves_the_snapshot_or_idle_and_never_scans(self):
        instant = reads.now()
        self.patch(reads, 'now', lambda: instant)
        cold = self.read(check='1').get_json()
        self.assertEqual(cold, {'version': 2, 'scanState': 'idle'})
        self.assertEqual(len(self.details), 0)
        first = self.read().get_json()
        self.assertEqual(first['scanState'], 'complete')
        served = self.read(check='1').get_json()
        self.assertEqual(served['scanState'], 'complete')
        self.assertEqual(served['snapshot'], first['snapshot'])
        self.assertEqual(served['scanGeneration'], first['scanGeneration'])
        self.assertEqual(served['rosterTicket'], first['rosterTicket'])
        instant += timedelta(minutes=6)
        self.now[0] += 360
        self.assertEqual(self.read(check='1').get_json(), {'version': 2, 'scanState': 'idle'})
        self.assertEqual(len(self.details), 1)
        rescan = self.read().get_json()
        self.assertGreater(rescan['scanGeneration'], first['scanGeneration'])

    def test_check_read_rejects_scan_selectors_and_receipts(self):
        for params in ({'check': '1', 'refresh': 'true'}, {'check': '1', 'refresh': 'true', 'restart': 'true'},
                       {'check': '1', 'continuation': '1.' + 'a' * 64}, {'check': 'true'}, {'check': '0'}):
            self.assertEqual(self.read(**params).status_code, 400, params)
        self.assertEqual(self.read(check='1', headers={'X-Worklog-Receipts': 'a' * 64}).status_code, 400)
        self.assertEqual(len(self.details), 0)

    def test_pending_receipt_bypasses_cache(self):
        self.assertEqual(self.read().status_code, 200)
        self.now[0] += 9
        self.assert_error(self.read(headers={'X-Worklog-Receipts': 'a' * 64}), 503, 'worklog_pending')
        self.assertEqual(len(self.details), 2)

    def test_expiry_never_slides_on_a_hit(self):
        instant = reads.now()
        self.patch(reads, 'now', lambda: instant)
        first = self.read().get_json()
        instant += timedelta(seconds=61)
        aged = self.read().get_json()
        self.assertNotIn('refreshNeeded', aged)
        self.assertEqual(aged['snapshot'], first['snapshot'])
        instant += timedelta(seconds=240)
        self.now[0] += 301
        self.assertGreater(self.read().get_json()['scanGeneration'], first['scanGeneration'])
        self.assertEqual(len(self.details), 2)

    def test_restricted_roster_invalidates_even_a_fresh_snapshot(self):
        self.assertEqual(self.read().status_code, 200)
        get = self.jira.get_hook
        self.jira.get_hook = lambda path, params: FakeResponse(403) if path.endswith('/watchers') else get(path, params)
        self.assert_error(self.read(), 403, 'roster_restricted')
        self.jira.get_hook = get
        self.now[0] += 9
        self.assertEqual(self.read().status_code, 200)
        self.assertEqual(len(self.details), 2)

    def test_continuation_is_scoped_and_replays_idempotently(self):
        advance = logs.advance
        def pause(scope, authors, search, get, budget, state, checkpoint):
            state['checked'] = 1
            checkpoint(state)
        self.patch(logs, 'advance', pause)
        body = self.read().get_json()
        self.assertEqual(body['scanState'], 'running', body)
        self.assertIsNone(body['snapshot'])
        token = body['continuation']
        self.assert_error(self.read(continuation=token, refresh='true'), 400, 'invalid_input')
        self.assert_error(self.read(continuation=token.split('.')[0] + '.' + 'b'*64), 409, 'worklog_superseded')
        self.patch(logs, 'advance', advance)
        done = self.read(continuation=token).get_json()
        self.assertEqual(done['snapshot']['teamSeconds'], 60)
        self.assertEqual(self.read(continuation=token).get_json()['snapshot'], done['snapshot'])
        self.assertEqual(len(self.details), 1)

    def test_transient_roster_failure_preserves_committed_progress(self):
        def pause(scope, authors, search, get, budget, state, checkpoint):
            state['checked'] = state.get('checked', 0) + 1
            checkpoint(state)
        self.patch(logs, 'advance', pause)
        initial = self.read().get_json()
        previous = self.jira.get_hook
        self.jira.get_hook = lambda path, params: FakeResponse(200, {}) if path.endswith('/watchers') else None
        self.assert_error(self.read(continuation=initial['continuation']), 503, 'roster_unavailable')
        self.jira.get_hook = previous
        resumed = self.read(continuation=initial['continuation']).get_json()
        self.assertEqual(resumed['checked'], 2)

    def test_throttled_checkpoints_persist_the_last_state_on_every_exit(self):
        instant = reads.now()
        self.patch(reads, 'now', lambda: instant)
        seen = []

        def advance(scope, authors, search, get, budget, state, checkpoint):
            seen.append(state.get('checked', 0))
            for _ in range(5):
                state['checked'] = state.get('checked', 0) + 1
                checkpoint(state)
            state['checked'] += 100  # mutated after the last checkpoint: never persisted
            if len(seen) == 2:
                error = my_team.MyTeamError('upstream', 502, 'Unavailable')
                error.operation = 'detail:1:0'
                raise error
            return None
        self.patch(logs, 'advance', advance)
        first = self.read()
        self.assertEqual(first.get_json()['scanState'], 'running')
        self.assertNotIn('checkpoint;', first.headers['Server-Timing'])
        failed = self.read(continuation=first.get_json()['continuation'])
        self.assertEqual(failed.get_json()['scanState'], 'waiting')
        self.assertNotIn('checkpoint;', failed.headers['Server-Timing'])
        instant += timedelta(seconds=2)
        self.patch(reads, 'CHECKPOINT_EVERY', 0)
        resumed = self.read(continuation=failed.get_json()['continuation'])
        self.assertIn('checkpoint;dur=', resumed.headers['Server-Timing'])
        self.assertRegex(resumed.headers['Server-Timing'], r'checkpoint;dur=\d+;desc="5"')
        self.assertEqual(seen, [0, 5, 10])

    def test_refresh_restarts_the_scan_with_the_narrowed_read_set(self):
        scans = []

        def advance(scope, authors, search, get, budget, state, checkpoint):
            state['checked'] = state.get('checked', 0) + 1
            scans.append((bool(state.get('narrow')), state['checked']))
            checkpoint(state)
            return None
        self.patch(logs, 'advance', advance)
        for params in ({'restart': 'true'}, {'restart': 'yes', 'refresh': 'true'}, {'exact': 'true', 'refresh': 'true'}):
            self.assertEqual(self.read(**params).status_code, 400, params)
        running = self.read().get_json()
        self.assertEqual(running['scanState'], 'running')
        self.assertEqual(self.read(continuation=running['continuation']).get_json()['scanState'], 'running')
        self.assertEqual(self.read(refresh='true').get_json()['scanState'], 'running')  # a retry resumes
        self.now[0] += 9
        self.assertEqual(self.read(refresh='true', restart='true').get_json()['scanState'], 'running')
        self.assertEqual(scans, [(True, 1), (True, 2), (True, 3), (True, 1)])

    def test_narrowed_scan_always_reads_the_previous_snapshots_counted_tickets(self):
        body = self.read().get_json()
        counted = [item['issueId'] for item in body['snapshot']['issues']]
        self.assertTrue(counted)
        seen = []

        def advance(scope, authors, search, get, budget, state, checkpoint):
            seen.append((state.get('narrow'), state.get('counted')))
            return None
        self.patch(logs, 'advance', advance)
        self.read(refresh='true')
        self.assertEqual(seen, [(True, counted)])

    def test_cleanup_reclaims_expired_leases_only(self):
        from backend.db.engine import session_scope
        now = reads.now()
        with session_scope() as db:
            for name, until in [('expired', now - timedelta(seconds=5)), ('busy', now + timedelta(minutes=5))]:
                db.add(reads.Snapshot(key=name, connection_id=self.context.auth_connection_id, partition='fixture', lease='owner', lease_until=until,
                                      updated_at=now - timedelta(days=2)))
        self.assertEqual(self.read().status_code, 200)
        with session_scope() as db:
            self.assertIsNone(db.get(reads.Snapshot, 'expired'))
            self.assertIsNotNone(db.get(reads.Snapshot, 'busy'))

    def test_stale_worker_cannot_publish_after_invalidation(self):
        def expire(scope, authors, search, get, budget, state, checkpoint):
            reads.invalidate(self.context)
            checkpoint(state)
        self.patch(logs, 'advance', expire)
        self.assert_error(self.read(), 409, 'worklog_superseded')

    def test_retry_backoff_is_bounded_even_as_other_pages_advance(self):
        instant = reads.now()
        self.patch(reads, 'now', lambda: instant)
        def advance(scope, authors, search, get, budget, state, checkpoint):
            state['checked'] = state.get('checked', 0) + 1
            checkpoint(state)
            error = my_team.MyTeamError('upstream', 502, 'Unavailable')
            error.operation = 'detail:1:0'
            raise error
        self.patch(logs, 'advance', advance)
        params = {}
        for delay in (2, 4, 8, 0):
            body = self.read(**params).get_json()
            self.assertEqual(body['retryAfterSeconds'], delay)
            self.assertEqual(body['scanState'], 'waiting' if delay else 'paused')
            self.assertIsNone(body['snapshot'])
            params = {'continuation': body['continuation']}
            instant += timedelta(seconds=delay)

    def test_long_retry_after_is_persisted(self):
        self.jira.get_hook = lambda path, params: FakeResponse(429, {}, {'Retry-After': '120'}) if path.endswith('/worklog') else None
        first = self.read().get_json()
        self.assertEqual(first['scanState'], 'waiting', first)
        self.assertEqual(first['retryAfterSeconds'], 120)
        before = len(self.http_calls())
        blocked = self.read(refresh='true')
        self.assertEqual(blocked.status_code, 429)
        self.assertGreater(blocked.get_json()['retryAfterSeconds'], 110)
        self.assertEqual(len(self.http_calls()), before)

    def test_roster_cooldown_precedes_even_cold_candidate_queries(self):
        self.jira.get_hook = lambda path, params: FakeResponse(429, {}, {'Retry-After': '120'}) if path.endswith('/watchers') else None
        self.assert_error(self.read(), 429, 'jira_rate_limited')
        before = len(self.http_calls())
        my_team.CANDIDATE_CACHE.clear()
        blocked = self.read(refresh='true')
        self.assert_error(blocked, 429, 'jira_rate_limited')
        self.assertGreater(int(blocked.headers['Retry-After']), 110)
        self.assertEqual(len(self.http_calls()), before)

    def test_roster_restoration_cannot_revive_old_scan(self):
        first = self.read().get_json()
        self.jira.tickets[0]['watchers'] = []
        self.now[0] += 9
        self.assertEqual(self.read().get_json()['eligibleAccountIds'], [VIEWER])
        self.jira.tickets[0]['watchers'] = ['acc-ann']
        self.rows = [entry(seconds=120)]
        self.now[0] += 9
        restored = self.read().get_json()
        self.assertEqual(first['snapshot']['teamSeconds'], 60)
        self.assertEqual(restored['snapshot']['teamSeconds'], 120)
        self.assertEqual(len(self.details), 3)

    def test_large_roster_includes_the_last_contributor_without_a_write_proof(self):
        self.jira.tickets[0]['watchers'] = [f'acc-person{i}' for i in range(250)]
        self.rows = [entry(author='acc-person249', seconds=900)]
        result = self.read().get_json()
        self.assertEqual(len(result['eligibleAccountIds']), 251)
        self.assertEqual(len(result['snapshot']['memberSeconds']), 251)
        self.assertEqual(result['snapshot']['memberSeconds']['acc-person249'], 900)
        self.assertEqual(result['snapshot']['teamSeconds'], 900)
        self.assertIsNone(result['writeContext'])

    def test_inconsistent_page_clears_previous_snapshot(self):
        self.assertEqual(self.read().get_json()['snapshot']['teamSeconds'], 60)
        self.jira.get_hook = lambda path, params: FakeResponse(200, page([], total=1)) if path.endswith('/worklog') else None
        result = self.read(refresh='true').get_json()
        self.assertIsNone(result['snapshot'])
        self.assertEqual(result['scanState'], 'waiting')

    def discovery(self):
        return self.client.get('/api/dev/my-team-worklog-discovery', query_string={
            'group': 'g1', 'team': 't-alpha', 'sprint': SPRINT, 'sprintId': '12'})

    def test_discovery_comparison_is_local_diagnostic_only(self):
        before = len(self.http_calls())
        with mock.patch.dict(os.environ, {'ALLOW_DEV_DIAGNOSTIC_ENDPOINTS': ''}):
            self.assertEqual(self.discovery().status_code, 404)
        self.assertEqual(len(self.http_calls()), before)

    def test_discovery_comparison_reports_only_numbers_and_flags(self):
        with mock.patch.dict(os.environ, {'ALLOW_DEV_DIAGNOSTIC_ENDPOINTS': '1'}):
            response = self.discovery()
        body = response.get_json()
        self.assertEqual(response.status_code, 200, body)
        self.assertEqual(set(body), {'author', 'direct', 'members', 'countedIssues', 'countedIssuesOnlyDirect',
                                     'countedIssuesOnlyAuthor', 'sameCountedIssues', 'sameMemberSeconds',
                                     'sameTeamSeconds'})
        self.assertTrue(body['sameMemberSeconds'] and body['sameTeamSeconds'] and body['sameCountedIssues'])
        self.assertEqual(set(body['direct']), {'seconds', 'requests', 'issuesListed', 'issuesRead'})
        self.assertNotIn(VIEWER, json.dumps(body))
        filtered = [call for call in self.calls if 'worklogAuthor' in call['jql']]
        self.assertTrue(filtered)
        self.assertTrue(all('worklogDate >= ' in call['jql'] for call in filtered))
        self.assertTrue(any('worklogAuthor' not in call['jql'] for call in self.calls))

    def test_concurrent_continuation_does_not_dispatch_admission_or_detail_twice(self):
        advance = logs.advance
        def pause(scope, authors, search, get, budget, state, checkpoint):
            checkpoint(state)
        self.patch(logs, 'advance', pause)
        token = self.read().get_json()['continuation']
        self.patch(logs, 'advance', advance)
        entered, release = threading.Event(), threading.Event()
        previous = self.jira.get_hook

        def hold(path, params):
            if path.endswith('/worklog'):
                entered.set()
                if not release.wait(10):
                    raise AssertionError('detail request was never released')
            return previous(path, params)
        self.jira.get_hook = hold
        other = jira_server.app.test_client()
        with other.session_transaction() as cookie:
            cookie['db_oauth_session'] = {'db_browser_session_id': self.context.browser_session_id}
        params = dict(group='g1', team='t-alpha', sprint=SPRINT, sprintId='12', continuation=token)
        with ThreadPoolExecutor(max_workers=1) as pool:
            owner = pool.submit(other.get, '/api/my-team/worklogs', query_string=params)
            try:
                self.assertTrue(entered.wait(5))
                before = len(self.http_calls())
                joining = self.read(continuation=token)
                self.assertEqual(joining.status_code, 200)
                self.assertEqual(joining.get_json(), {'version': 2, 'scanState': 'admitting', 'retryAfterSeconds': 1})
                self.assertEqual(len(self.http_calls()), before)
            finally:
                release.set()
            result = owner.result().get_json()
        self.assertEqual(result['snapshot']['teamSeconds'], 60)
        self.assertEqual(len(self.details), 1)

    def test_legacy_mapping_change_never_reuses_previous_totals(self):
        original = self.read().get_json()
        self.patch(jira_server, 'get_sprint_field_id', lambda: 'other_sprint')
        changed = self.read().get_json()
        self.assertNotEqual(changed['writeContext'], original['writeContext'])
        self.assertIsNone(changed['snapshot'])
        self.assertNotEqual(SCOPE.proof('CAP-1'), replace(SCOPE, sprint_field='other_team').proof('CAP-1'))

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

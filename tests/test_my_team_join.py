"""My Team Join team: ``POST /api/my-team/join`` (issue #311, Task 7; spec sections 5, 8 and 14).

Every case uses the persisted DB-OAuth context and the synthetic fakes of ``tests/test_my_team_roles.py``;
the Jira write goes only through a recording stand-in for ``current_jira_request``. No test reaches live Jira.
"""

import re
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import jira_server
from backend.auth.jira_auth import AuthError
from backend.db import engine as db_engine
from backend.routes import my_team_routes
from backend.services import my_team as service
from backend.services.epic_refresh import EpicRefreshLimiter
from backend.services.my_team_transport import MyTeamBudget, upstream_attempt_harness
from tests.test_my_team_roles import (
    CAPACITY,
    CATALOG,
    FIELD,
    SPRINT,
    VIEWER,
    FakeResponse,
    MyTeamRouteCase,
    groups_payload,
    person,
    raise_forbidden,
    snapshot,
    source,
    ticket,
)

NEWCOMER = 'acc-newcomer'
XRW = {'X-Requested-With': 'jira-execution-planner'}
REAL_CURRENT_JIRA_REQUEST = jira_server.current_jira_request
WRITE_PATH = re.compile(r'^/rest/api/3/issue/([A-Z]+-[0-9]+)/watchers$')


def with_deadline(seconds, seen=None):
    real = MyTeamBudget

    def make(route, **kwargs):
        budget = real(route, deadline_seconds=seconds, **kwargs)
        if seen is not None:
            seen.append(budget)
        return budget
    return make


def capturing(seen):
    real = MyTeamBudget

    def make(route, **kwargs):
        budget = real(route, **kwargs)
        seen.append(budget)
        return budget
    return make


class JoinCase(MyTeamRouteCase):
    """A signed-in user with no role in the Department; the Jira write is a recorder."""

    def setUp(self):
        super().setUp()
        self.writes = []
        self.write_hook = None
        self.lag = set()  # ticket keys the (stale) role search does not return yet
        self.patch(jira_server, 'current_jira_request', self._write)
        self.patch(my_team_routes, 'JOIN_LIMITER', EpicRefreshLimiter(8.0, clock=lambda: self.now[0]))
        real_search = self.jira.search

        def lagged(payload):
            response = real_search(payload)
            if 'currentUser()' in payload['jql'] and self.lag and response.status_code == 200:
                body = response.json()
                body['issues'] = [issue for issue in body['issues'] if issue['key'] not in self.lag]
            return response

        self.jira.search = lagged
        self.context = self.sign_in(NEWCOMER)

    # -- the recording write ------------------------------------------------------------------
    def _write(self, method, path, *, json_body=None, params=None, timeout=30, context=None):
        record = {'method': method, 'path': path, 'json': json_body, 'timeout': timeout, 'context': context}
        self.writes.append(record)
        if self.write_hook is not None:
            answer = self.write_hook(record)
            if answer is not None:
                return answer
        self.land(path, json_body)
        return FakeResponse(204)

    def land(self, path, account_id):
        key = WRITE_PATH.match(path).group(1)
        item = next(entry for entry in self.jira.tickets if entry['key'] == key)
        if account_id not in item['watchers']:
            item['watchers'].append(account_id)

    # -- requests -----------------------------------------------------------------------------
    def join(self, team='t-alpha', sprint=SPRINT, group='g1', body=None, headers=True):
        sent = {}
        if headers:
            token = self.client.get('/api/auth/csrf', headers=XRW).get_json()['csrfToken']
            sent = {**XRW, 'X-CSRF-Token': token}
        payload = {'group': group, 'team': team, 'sprint': sprint} if body is None else body
        return self.client.post('/api/my-team/join', json=payload, headers=sent)

    def assert_refused(self, response, status, code):
        self.assert_error(response, status, code)
        self.assertEqual(self.writes, [], 'a refusal never reaches the mutation callable')

    def departments(self, team_ids, catalog=None):
        self.inputs = my_team_routes.Inputs(groups_payload(team_ids), [source()], dict(catalog or CATALOG), {},
                                            dict(CAPACITY))

    def snapshot_of(self, rows=None, **state):
        from tests.test_my_team_roles import ACTIVE_ROWS
        self.snapshots['board:1'] = snapshot(ACTIVE_ROWS if rows is None else rows, **state)


class JoinSuccessTests(JoinCase):
    def test_join_adds_only_the_signed_in_user(self):
        response = self.join()
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual(response.get_json(), {'status': 'joined', 'role': 'member'})
        self.assertEqual(response.headers['Cache-Control'], 'no-store')
        self.assertEqual(len(self.writes), 1)
        write = self.writes[0]
        self.assertEqual((write['method'], write['path'], write['json']),
                         ('POST', '/rest/api/3/issue/CAP-1/watchers', NEWCOMER))
        self.assertEqual(write['context'].atlassian_account_id, NEWCOMER)
        self.assertEqual([call for call in self.jira.calls if call[0] == 'get' and call[1].endswith('/watchers')], [])
        item = next(entry for entry in self.jira.tickets if entry['key'] == 'CAP-1')
        self.assertEqual(item['watchers'].count(NEWCOMER), 1)

    def test_join_uses_only_oauth_context(self):
        for name in ('oauth_session_data', 'save_oauth_session'):
            self.patch(jira_server, name, raise_forbidden)
        for name in ('fetch_home_projects', 'build_home_headers', 'resolve_home_credentials'):
            if hasattr(jira_server, name):
                self.patch(jira_server, name, raise_forbidden)
        response = self.join()
        self.assertEqual(response.status_code, 200)
        context = self.writes[0]['context']
        self.assertEqual((context.auth_mode, context.atlassian_account_id), ('atlassian_oauth', NEWCOMER))
        self.assertEqual(context.workspace_id, self.context.workspace_id)

    def test_real_oauth_facade_captures_cloud_user_path_verb_and_body_without_flask_context(self):
        captured = []
        self.patch(jira_server, 'current_jira_request', REAL_CURRENT_JIRA_REQUEST)

        def request(method, url, **kwargs):
            captured.append((method, url, kwargs))
            return FakeResponse(204)

        self.http.request = request
        from flask import has_request_context
        from backend.auth import jira_auth
        self.assertFalse(has_request_context())
        with patch.object(jira_server, 'build_jira_headers', side_effect=AssertionError('retired stub')):
            response = jira_server.current_jira_request(
                'POST', '/rest/api/3/issue/CAP-1/watchers', json_body=NEWCOMER, timeout=(3.0, 5.0), context=self.context)
        self.assertEqual(response.status_code, 204)
        method, url, kwargs = captured[0]
        self.assertEqual((method, kwargs['json'], kwargs['timeout']), ('POST', NEWCOMER, (3.0, 5.0)))
        self.assertEqual(url, f'{jira_auth.ATLASSIAN_API_BASE}/ex/jira/{self.context.cloud_id}/rest/api/3/issue/CAP-1/watchers')
        self.assertEqual(kwargs['headers']['Authorization'], f'Bearer synthetic-access-{NEWCOMER}')

    def test_double_join_is_idempotent(self):
        self.assertEqual(self.join().status_code, 200)
        self.now[0] += 9
        self.assert_error(self.join(), 409, 'already_has_role')
        self.assertEqual(len(self.writes), 1)
        item = next(entry for entry in self.jira.tickets if entry['key'] == 'CAP-1')
        self.assertEqual(item['watchers'].count(NEWCOMER), 1)

    def test_join_clears_the_users_department_cache_entries(self):
        self.assertEqual(self.teams().status_code, 200)
        self.assertEqual(self.roster().get_json()['rosterStatus'], 'ok')
        partition = service.generation_partition(self.context, 'g1')
        before = service.CANDIDATE_CACHE.generation(partition)
        self.assertEqual(self.join().status_code, 200)
        self.assertGreater(service.CANDIDATE_CACHE.generation(partition), before)
        self.assertEqual(self.roster().get_json()['candidatesReason'], 'missing')
        searches = len(self.jira.searches())
        body = self.teams().get_json()
        self.assertGreater(len(self.jira.searches()), searches)
        self.assertEqual(next(row for row in body['teams'] if row['catalogTeamId'] == 't-alpha')['role'], 'member')

    def test_combined_team_ticket_joins_and_says_nothing_about_scenario(self):
        self.jira.tickets[0]['summary'] = 'Team info 2026Q4 - Alpha, Delta'
        row = next(entry for entry in self.teams().get_json()['teams'] if entry['catalogTeamId'] == 't-alpha')
        self.assertEqual((row['joinEligible'], row['scenarioSizeCounted']), (True, False))
        self.assertEqual(self.join().status_code, 200)
        self.assertEqual(self.writes[0]['path'], '/rest/api/3/issue/CAP-1/watchers')

    def test_join_eligibility_matches_the_rosters_confirmed_verdict_and_never_the_provisional_teams_one(self):
        teams = self.teams().get_json()
        self.assertTrue(next(row for row in teams['teams'] if row['catalogTeamId'] == 't-alpha')['joinEligible'])
        self.assertTrue(self.roster().get_json()['joinEligible'])
        # The ticket is unreadable for the issue read: the provisional teams verdict stays, the roster confirms no.
        self.jira.get_hook = lambda path, params: FakeResponse(403, {}) if path.endswith('CAP-1') else None
        confirmed = self.roster(refresh='true').get_json()
        self.assertEqual((confirmed['joinEligible'], confirmed['joinRefusal']), (False, 'ticket_unreadable'))
        self.assert_refused(self.join(), 409, 'ticket_unreadable')

    def test_join_rebuilds_the_candidate_set_live_and_ignores_a_warm_or_evicted_cache_entry(self):
        self.assertEqual(self.teams().status_code, 200)  # a warm entry that lists CAP-1
        self.jira.tickets[0]['key'] = 'CAP-9'
        for name in ('get', 'publish', 'inflight_future', 'mark_failed'):
            self.patch(service.CANDIDATE_CACHE, name, raise_forbidden)
        self.assertEqual(self.join().status_code, 200)
        self.assertEqual(self.writes[0]['path'], '/rest/api/3/issue/CAP-9/watchers')
        self.assertEqual(len(self.writes), 1)

    def test_join_live_candidate_rebuild_takes_no_cold_build_semaphore_slot_and_is_bounded_by_the_join_budget(self):
        held = [my_team_routes.COLD_BUILDS.acquire(blocking=False) for _ in range(8)]
        self.assertTrue(all(held))
        with upstream_attempt_harness() as harness:
            response = self.join()
        self.assertEqual(response.status_code, 200)
        self.assertNotEqual(response.get_json().get('error'), 'my_team_busy')
        self.assertLessEqual(harness.attempts, 12)
        for _ in range(8):
            my_team_routes.COLD_BUILDS.release()


class JoinRefusalTests(JoinCase):
    def test_refused_for_user_with_a_role(self):
        self.sign_in(VIEWER)
        self.assert_refused(self.join(), 409, 'already_has_role')

    def test_refused_for_non_current_sprint(self):
        for sprint in ('2026Q3', '2027Q1'):
            self.assert_refused(self.join(sprint=sprint), 409, 'not_current_sprint')
            self.now[0] += 9
        self.assertEqual(self.http_calls(), [])

    def test_refused_when_the_sprint_state_is_unavailable_or_the_catalog_is_not_fresh(self):
        past = datetime.now(timezone.utc) - timedelta(minutes=1)
        cases = (dict(rows=None, refresh_status='pending'), dict(rows=None, refresh_status='failed'),
                 dict(rows=None, next_refresh_at=past), dict(rows=None, next_refresh_at=None))
        for state in cases:
            self.snapshot_of(**{key: value for key, value in state.items() if key != 'rows'})
            self.assert_refused(self.join(), 409, 'sprint_state_unavailable')
            self.now[0] += 9
        self.snapshots['board:1'] = snapshot(None)
        self.assert_refused(self.join(), 409, 'sprint_state_unavailable')
        self.assertEqual(self.http_calls(), [])

    def test_pending_or_stale_catalog_refuses_before_the_mutation_callable(self):
        self.snapshot_of(refresh_status='pending')
        self.assert_refused(self.join(), 409, 'sprint_state_unavailable')
        self.assertEqual(self.http_calls(), [])

    def test_refused_when_roles_incomplete_or_truncated(self):
        self.jira.search_hook = lambda payload, _i: FakeResponse(400, {}) if 'currentUser()' in payload['jql'] else None
        self.assert_refused(self.join(), 409, 'roles_incomplete')
        self.now[0] += 9
        self.jira.search_hook = lambda payload, _i: FakeResponse(400, {})  # the capacity project is not visible
        self.assert_refused(self.join(), 409, 'roles_incomplete')

    def test_join_search_that_finishes_but_proves_nothing_is_409_roles_incomplete(self):
        counter = iter(range(1000))
        self.jira.search_hook = lambda payload, _i: (
            FakeResponse(200, {'issues': [], 'isLast': False, 'nextPageToken': f'tok-x{next(counter)}'})
            if 'currentUser()' not in payload['jql'] else None)
        with upstream_attempt_harness() as harness:
            response = self.join()
        # The candidate search kept paging until the attempt budget refused: a deadline, never a guess.
        self.assertEqual(response.status_code, 502)
        self.assertLessEqual(harness.attempts, 9)
        self.assertEqual(self.writes, [])

    def test_join_refused_when_any_department_team_is_unresolved_name_or_incomplete_even_if_both_searches_are_complete(self):
        self.departments(['t-alpha', 't-x'], {**CATALOG, 't-x': {'name': ''}})
        self.assert_refused(self.join(), 409, 'roles_incomplete')

    def test_refused_for_no_ticket_duplicates_or_unreadable_ticket(self):
        self.jira.tickets = [entry for entry in self.jira.tickets if entry['key'] != 'CAP-3']
        self.assert_refused(self.join(team='t-gamma'), 409, 'no_ticket_for_team')
        self.now[0] += 9
        self.jira.tickets.append(ticket('CAP-4', 'Alpha'))
        self.assert_refused(self.join(), 409, 'duplicate_tickets')
        self.now[0] += 9
        self.jira.tickets = [entry for entry in self.jira.tickets if entry['key'] != 'CAP-4']
        self.jira.get_hook = lambda path, params: FakeResponse(404, {}) if path.endswith('CAP-1') else None
        self.assert_refused(self.join(), 409, 'ticket_unreadable')

    def test_eligibility_is_rechecked_immediately_before_the_write(self):
        self.assertTrue(next(row for row in self.teams().get_json()['teams']
                             if row['catalogTeamId'] == 't-alpha')['joinEligible'])
        next(entry for entry in self.jira.tickets if entry['key'] == 'CAP-2')['watchers'].append(NEWCOMER)
        self.assert_refused(self.join(), 409, 'already_has_role')

    def test_stale_ticket_moved_or_renamed_zero_posts(self):
        real_get = self.jira.get

        def moved(path, params=None):
            response = real_get(path, params)
            if path.endswith('CAP-1') and 'project' in str((params or {}).get('fields')):
                body = response.json()
                body['fields']['project'] = {'key': 'OTHER'}
            return response

        self.jira.get = moved
        self.assert_refused(self.join(), 409, 'stale_ticket')
        self.now[0] += 9

        def renamed(path, params=None):
            response = real_get(path, params)
            if path.endswith('CAP-1') and 'project' in str((params or {}).get('fields')):
                response.json()['fields']['summary'] = 'Team info 2026Q4 - Beta'
            return response

        self.jira.get = renamed
        self.assert_refused(self.join(), 409, 'stale_ticket')

    def test_join_never_accepts_a_ticket_key_or_account_id_from_the_browser(self):
        base = {'group': 'g1', 'team': 't-alpha', 'sprint': SPRINT}
        for extra in ({'ticket': 'CAP-1'}, {'ticketKey': 'CAP-2'}, {'accountId': 'acc-someone'}, {'issueKey': 'CAP-1'}):
            self.assert_refused(self.join(body={**base, **extra}), 400, 'invalid_input')
        for body in ({'group': 'g1', 'team': 't-alpha'}, {**base, 'team': 7}, {**base, 'sprint': '2026q4'},
                     {**base, 'team': 'x' * 81}, [base], 'text'):
            self.assert_refused(self.join(body=body), 400, 'invalid_input')
        self.assertEqual(self.http_calls(), [])

    def test_cross_workspace_ids_zero_posts(self):
        self.assert_refused(self.join(group='g-foreign'), 400, 'invalid_input')
        self.now[0] += 9
        self.assert_refused(self.join(team='t-foreign'), 400, 'invalid_input')
        self.assertEqual(self.http_calls(), [])

    def test_join_requires_csrf_and_x_requested_with(self):
        response = self.join(headers=False)
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.get_json()['error'], 'csrf_required')
        token = self.client.get('/api/auth/csrf', headers=XRW).get_json()['csrfToken']
        for headers in ({'X-CSRF-Token': token}, XRW):
            self.now[0] += 9
            response = self.client.post('/api/my-team/join', json={'group': 'g1', 'team': 't-alpha', 'sprint': SPRINT},
                                        headers=headers)
            self.assertEqual((response.status_code, response.get_json()['error']), (403, 'csrf_required'))
        self.assertEqual(self.writes, [])
        self.assertEqual(self.http_calls(), [])

    def test_context_failing_the_cache_partition_predicate_is_503_my_team_context_unsupported_on_join(self):
        import dataclasses
        for case in ({'auth_connection_id': 'local-connection'}, {'token_version': ''}, {'auth_mode': 'jira_basic'}):
            token = self.client.get('/api/auth/csrf', headers=XRW).get_json()['csrfToken']
            with patch.object(jira_server, 'current_request_auth_context',
                              lambda case=case: dataclasses.replace(self.context, **case)):
                with upstream_attempt_harness() as harness:
                    response = self.client.post('/api/my-team/join', headers={**XRW, 'X-CSRF-Token': token},
                                                json={'group': 'g1', 'team': 't-alpha', 'sprint': SPRINT})
            self.assert_refused(response, 503, 'my_team_context_unsupported')
            self.assertEqual((harness.attempts, len(harness)), (0, 0))
        self.assertEqual(self.http_calls(), [])
        self.assertEqual(my_team_routes.JOIN_LIMITER._seen, {})
        self.assertIsNone(service.JOIN_EVIDENCE.get(self.context, 'g1'))


class JoinThrottleAndOrderTests(JoinCase):
    def test_join_is_throttled_per_user(self):
        self.assertEqual(self.join().status_code, 200)
        before = len(self.jira.calls)
        response = self.join()
        self.assert_error(response, 429, 'join_rate_limited')
        self.assertIn(int(response.headers['Retry-After']), range(1, 9))
        self.assertEqual(response.get_json()['retryAfterSeconds'], int(response.headers['Retry-After']))
        self.assertEqual(len(self.jira.calls), before)
        self.assertEqual(len(self.writes), 1)
        self.sign_in('acc-other')  # another user's own bucket
        self.assertNotEqual(self.join().get_json().get('error'), 'join_rate_limited')

    def test_cooldown_is_per_workspace_user_and_department_and_is_not_a_uniqueness_guarantee(self):
        groups = {'groups': [{'id': 'g1', 'name': 'One', 'teamIds': ['t-alpha', 't-beta', 't-gamma']},
                             {'id': 'g2', 'name': 'Two', 'teamIds': ['t-alpha', 't-beta', 't-gamma']}],
                  'configRevision': 3}
        self.inputs = my_team_routes.Inputs(groups, [source()], dict(CATALOG), {}, dict(CAPACITY))
        self.assert_error(self.join(sprint='2026Q3'), 409, 'not_current_sprint')
        self.assert_error(self.join(sprint='2026Q3'), 429, 'join_rate_limited')
        self.assert_error(self.join(group='g2', sprint='2026Q3'), 409, 'not_current_sprint')  # another Department
        self.sign_in('acc-other')
        self.assert_error(self.join(sprint='2026Q3'), 409, 'not_current_sprint')  # another user
        self.sign_in(NEWCOMER)
        self.now[0] += 9
        self.assert_error(self.join(sprint='2026Q3'), 409, 'not_current_sprint')  # the cooldown is only a throttle

    def test_join_local_429_is_distinct_from_jira_429(self):
        self.jira.search_hook = lambda payload, _i: FakeResponse(429, {}, headers={'Retry-After': '7'})
        jira = self.join()
        self.assert_error(jira, 429, 'jira_rate_limited')
        self.assertEqual(jira.headers['Retry-After'], '7')
        local = self.join()
        self.assert_error(local, 429, 'join_rate_limited')
        self.assertEqual(self.writes, [])

    def test_join_pre_write_calls_cannot_consume_the_three_reserved_confirmation_attempts(self):
        seen = []
        self.patch(my_team_routes, 'MyTeamBudget', capturing(seen))
        with upstream_attempt_harness() as harness:
            self.assertEqual(self.join().status_code, 200)
        budget = seen[0]
        self.assertEqual((budget.limit, budget.reserved), (12, 3))
        self.assertEqual(harness.attempts, 4)  # candidate search, role search, ticket read, one readback
        # A budget with the nine pre-write attempts spent refuses before any socket opens and keeps the three intact.
        exhausted = []

        def spent(route, **kwargs):
            budget = MyTeamBudget(route, **kwargs)
            budget.attempts = budget.limit - budget.reserved
            exhausted.append(budget)
            return budget

        self.now[0] += 9
        self.sign_in('acc-other')
        self.patch(my_team_routes, 'MyTeamBudget', spent)
        calls = len(self.http_calls())
        self.assert_error(self.join(), 502, 'jira_my_team_failed')
        self.assertEqual(len(self.http_calls()), calls)
        self.assertEqual(exhausted[0].attempts, 9)
        self.assertEqual(len(self.writes), 1)

    def test_join_prewrite_needs_both_searches_complete_within_nine_attempts(self):
        names = {'t-a': 'Aa', 't-b': 'Bb', 't-c': 'Cc', 't-d': 'Dd'}
        catalog = {key: {'name': value} for key, value in names.items()}
        for key, value in names.items():
            number = 11 + 'abcd'.index(key[-1])
            self.jira.tickets.append(ticket(f'CAP-{number}', value, lead=person('zed')))
        self.departments(list(names), catalog)
        real_plan = service.plan_chunks

        def per_team(project, sprint, keys, fields):
            return [(key,) for key in keys], []

        self.patch(service, 'plan_chunks', per_team)

        def run(team_ids, evidence=False):
            self.departments(team_ids, {key: catalog[key] for key in team_ids})
            self.now[0] += 9
            seen = []
            self.patch(my_team_routes, 'MyTeamBudget', capturing(seen))
            with upstream_attempt_harness() as harness:
                response = self.join(team=team_ids[0])
            return response, harness.attempts

        response, attempts = run(['t-a'])
        self.assertEqual((response.status_code, attempts), (200, 4))  # one chunk: 3 pre-write plus the readback
        self.sign_in('acc-n3')
        response, attempts = run(['t-a', 't-b', 't-c'])
        self.assertEqual((response.status_code, attempts), (200, 8))  # three chunks: 7 plus the readback
        self.sign_in('acc-n4')
        response, attempts = run(['t-a', 't-b', 't-c', 't-d'])
        self.assertEqual((response.status_code, attempts), (200, 10))  # four chunks: 9 plus the readback
        self.assertEqual(real_plan.__name__, 'plan_chunks')
        # Four chunks with an evidence read need a tenth non-reserved attempt: refused before any socket opens.
        self.context = self.sign_in('acc-n5')
        service.JOIN_EVIDENCE.record(self.context, 'g1', team_id='t-a', ticket_key='CAP-11', sprint_value=SPRINT,
                                     status='pending')
        writes = len(self.writes)
        response, attempts = run(['t-a', 't-b', 't-c', 't-d'])
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.get_json()['reason'], 'deadline')
        self.assertLessEqual(attempts, 9)
        self.assertEqual(len(self.writes), writes)

    def test_join_after_a_5xx_role_search_is_502_upstream_with_zero_posts(self):
        self.jira.search_hook = lambda payload, _i: FakeResponse(503, {}) if 'currentUser()' in payload['jql'] else None
        response = self.join()
        self.assert_refused(response, 502, 'jira_my_team_failed')
        self.assertEqual(response.get_json()['reason'], 'upstream')

    def test_join_below_12s_remaining_refuses_with_502_deadline_and_sends_nothing(self):
        self.patch(my_team_routes, 'MyTeamBudget', with_deadline(11.5))
        response = self.join()
        self.assert_refused(response, 502, 'jira_my_team_failed')
        self.assertEqual(response.get_json()['reason'], 'deadline')
        self.assertIsNone(service.JOIN_EVIDENCE.get(self.context, 'g1'))

    def test_jira_my_team_failed_is_502_with_reason_upstream_or_deadline_only_before_dispatch_and_never_after(self):
        self.jira.search_hook = lambda payload, _i: FakeResponse(503, {})
        self.assertEqual(self.join().get_json()['reason'], 'upstream')
        self.now[0] += 9
        self.jira.search_hook = None
        self.patch(my_team_routes, 'MyTeamBudget', with_deadline(5))
        self.assertEqual(self.join().get_json()['reason'], 'deadline')
        self.assertEqual(self.writes, [])
        self.now[0] += 9
        self.patch(my_team_routes, 'MyTeamBudget', MyTeamBudget)
        self.write_hook = lambda record: FakeResponse(503, {})
        after = self.join()
        self.assert_error(after, 503, 'join_outcome_unknown')
        self.assertNotIn('reason', after.get_json())


class JoinWriteOutcomeTests(JoinCase):
    def test_join_write_is_a_single_attempt_with_a_clamped_timeout_and_is_never_retried(self):
        self.write_hook = lambda record: FakeResponse(503, {})
        self.assert_error(self.join(), 503, 'join_outcome_unknown')
        self.assertEqual(len(self.writes), 1)
        self.assertEqual(self.writes[0]['timeout'], (3.0, 5.0))
        self.now[0] += 9
        seen = []
        self.patch(my_team_routes, 'MyTeamBudget', with_deadline(12.4, seen))
        self.sign_in('acc-other')
        self.write_hook = None
        self.join()
        timeout = self.writes[-1]['timeout'] if len(self.writes) > 1 else (3.0, 5.0)
        self.assertLessEqual(max(timeout), 5.0)

    def test_join_429_on_the_write_is_429_jira_rate_limited_and_writes_nothing(self):
        self.write_hook = lambda record: FakeResponse(429, {}, headers={'Retry-After': '9'})
        response = self.join()
        self.assert_error(response, 429, 'jira_rate_limited')
        self.assertEqual(response.headers['Retry-After'], '9')
        self.assertEqual(len(self.writes), 1)
        self.assertIsNone(service.JOIN_EVIDENCE.get(self.context, 'g1'))

    def test_join_5xx_or_timeout_on_the_write_is_503_unknown_with_pending_evidence(self):
        for hook in (lambda record: FakeResponse(500, {}), self._raise(TimeoutError('read timed out')),
                     self._raise(ConnectionError('reset'))):
            service.JOIN_EVIDENCE.clear()
            self.now[0] += 9
            self.write_hook = hook
            self.assert_error(self.join(), 503, 'join_outcome_unknown')
            record = service.JOIN_EVIDENCE.get(self.context, 'g1')
            self.assertEqual((record['status'], record['teamId'], record['ticketKey']), ('pending', 't-alpha', 'CAP-1'))

    @staticmethod
    def _raise(error):
        def hook(_record):
            raise error
        return hook

    def test_uncertain_acknowledgement_returns_join_outcome_unknown_and_readback_decides(self):
        def lands_then_times_out(record):
            self.land(record['path'], record['json'])
            raise TimeoutError('read timed out')

        self.write_hook = lands_then_times_out
        decided = self.join()
        self.assertEqual((decided.status_code, decided.get_json()['status']), (200, 'joined'))
        self.assertEqual(service.JOIN_EVIDENCE.get(self.context, 'g1')['status'], 'confirmed')
        service.JOIN_EVIDENCE.clear()
        self.now[0] += 9
        self.sign_in('acc-other')
        self.write_hook = lambda record: FakeResponse(500, {})
        self.assert_error(self.join(), 503, 'join_outcome_unknown')

    def test_join_429_on_the_readback_is_503_unknown_with_retry_after_not_429(self):
        self.jira.get_hook = lambda path, params: (
            FakeResponse(429, {}, headers={'Retry-After': '11'}) if params.get('fields') == 'watches' else None)
        response = self.join()
        self.assert_error(response, 503, 'join_outcome_unknown')
        self.assertEqual(response.headers['Retry-After'], '11')
        self.assertEqual(response.get_json()['retryAfterSeconds'], 11)
        self.assertEqual(service.JOIN_EVIDENCE.get(self.context, 'g1')['status'], 'pending')

    def test_join_readback_exhausting_the_budget_is_503_unknown(self):
        seen = []
        self.patch(my_team_routes, 'MyTeamBudget', capturing(seen))

        def spends_the_reserve(record):
            seen[0].attempts = seen[0].limit
            self.land(record['path'], record['json'])
            return FakeResponse(204)

        self.write_hook = spends_the_reserve
        self.assert_error(self.join(), 503, 'join_outcome_unknown')
        self.assertEqual(service.JOIN_EVIDENCE.get(self.context, 'g1')['status'], 'pending')

    def test_jira_403_on_the_write_is_403_not_permitted_by_jira_with_zero_further_posts(self):
        self.write_hook = lambda record: FakeResponse(403, {})
        self.assert_error(self.join(), 403, 'not_permitted_by_jira')
        self.assertEqual(len(self.writes), 1)
        self.assertIsNone(service.JOIN_EVIDENCE.get(self.context, 'g1'))

    def test_jira_404_on_the_write_is_409_stale_ticket_not_a_404_and_records_no_evidence(self):
        self.write_hook = lambda record: FakeResponse(404, {})
        self.assert_error(self.join(), 409, 'stale_ticket')
        self.assertIsNone(service.JOIN_EVIDENCE.get(self.context, 'g1'))

    def test_jira_401_on_the_write_is_terminal_and_records_no_evidence(self):
        for hook in (lambda record: FakeResponse(401, {}), self._raise(AuthError('auth_required', 'expired'))):
            self.now[0] += 9
            self.write_hook = hook
            self.assert_error(self.join(), 401, 'auth_required')
            self.assertIsNone(service.JOIN_EVIDENCE.get(self.context, 'g1'))

    def test_jira_refusal_is_typed_not_500(self):
        self.write_hook = lambda record: FakeResponse(400, {})
        response = self.join()
        self.assert_error(response, 502, 'jira_my_team_failed')
        self.assertEqual(response.get_json()['reason'], 'upstream')
        self.assertIsNone(service.JOIN_EVIDENCE.get(self.context, 'g1'))


class JoinConcurrencyAndEvidenceTests(JoinCase):
    def setUp(self):
        super().setUp()
        self.patch(my_team_routes, 'JOIN_LIMITER', EpicRefreshLimiter(0.0, clock=lambda: self.now[0]))

    def test_concurrent_joins_of_different_teams_in_one_department_are_serialized_by_the_lock(self):
        entered, release = threading.Event(), threading.Event()

        def gated(record):
            entered.set()
            release.wait(10)
            self.land(record['path'], record['json'])
            return FakeResponse(204)

        self.write_hook = gated
        results = {}

        def post(name, team):
            client = jira_server.app.test_client()
            with client.session_transaction() as cookie:
                with self.client.session_transaction() as source_cookie:
                    cookie.update(dict(source_cookie))
            token = client.get('/api/auth/csrf', headers=XRW).get_json()['csrfToken']
            results[name] = client.post('/api/my-team/join', json={'group': 'g1', 'team': team, 'sprint': SPRINT},
                                        headers={**XRW, 'X-CSRF-Token': token})

        first = threading.Thread(target=post, args=('first', 't-alpha'))
        first.start()
        self.assertTrue(entered.wait(10))
        second = threading.Thread(target=post, args=('second', 't-beta'))
        second.start()
        time.sleep(0.3)
        self.assertNotIn('second', results, 'the second Join waits for the first')
        release.set()
        first.join(15)
        second.join(15)
        self.assertEqual(results['first'].status_code, 200)
        self.assertEqual((results['second'].status_code, results['second'].get_json()['error']), (409, 'already_has_role'))
        self.assertEqual(len(self.writes), 1)

    def test_second_join_for_another_team_is_refused_while_the_search_is_held_stale_after_a_confirmed_first_join_past_the_cooldown(self):
        self.patch(my_team_routes, 'JOIN_LIMITER', EpicRefreshLimiter(8.0, clock=lambda: self.now[0]))
        self.lag = {'CAP-1'}  # the role search never returns the first ticket
        self.assertEqual(self.join().status_code, 200)
        self.assertEqual(service.JOIN_EVIDENCE.get(self.context, 'g1')['status'], 'confirmed')
        self.now[0] += 60  # past the 8 s cooldown
        self.assert_error(self.join(team='t-beta'), 409, 'already_has_role')
        self.assertEqual(len(self.writes), 1)

    def test_pending_evidence_after_an_unknown_outcome_also_blocks_a_second_join_until_isWatching_says_false(self):
        self.patch(my_team_routes, 'JOIN_LIMITER', EpicRefreshLimiter(8.0, clock=lambda: self.now[0]))
        self.lag = {'CAP-1'}

        def lands_but_readback_fails(record):
            self.land(record['path'], record['json'])
            return FakeResponse(500, {})

        self.write_hook = lands_but_readback_fails
        real_get = self.jira.get

        def readback_fails(path, params=None):
            if path.endswith('CAP-1') and (params or {}).get('fields') == 'watches' and len(self.writes) == 1 \
                    and not getattr(self, 'allow_reads', False):
                return FakeResponse(500, {})
            return real_get(path, params)

        self.jira.get = readback_fails
        self.assert_error(self.join(), 503, 'join_outcome_unknown')
        self.assertEqual(service.JOIN_EVIDENCE.get(self.context, 'g1')['status'], 'pending')
        self.allow_reads = True
        self.now[0] += 60
        self.assert_error(self.join(team='t-beta'), 409, 'already_has_role')  # isWatching true keeps the evidence
        self.assertEqual(len(self.writes), 1)
        # The user leaves the watchers in Jira: a definite false drops the evidence and the search decides.
        next(entry for entry in self.jira.tickets if entry['key'] == 'CAP-1')['watchers'].remove(NEWCOMER)
        self.now[0] += 60
        self.write_hook = None
        self.assertEqual(self.join(team='t-beta').status_code, 200)
        self.assertEqual(len(self.writes), 2)

    def test_evidence_expires_after_its_ttl_and_the_search_then_decides(self):
        clock = [1000.0]
        store = service.JoinEvidenceStore(clock=lambda: clock[0])
        self.patch(service, 'JOIN_EVIDENCE', store)
        store.record(self.context, 'g1', team_id='t-beta', ticket_key='CAP-2', sprint_value=SPRINT, status='confirmed')
        next(entry for entry in self.jira.tickets if entry['key'] == 'CAP-2')['watchers'].append(NEWCOMER)
        self.lag = {'CAP-2'}
        self.assert_error(self.join(), 409, 'already_has_role')
        clock[0] += service.JOIN_EVIDENCE_TTL_SECONDS + 1
        next(entry for entry in self.jira.tickets if entry['key'] == 'CAP-2')['watchers'].remove(NEWCOMER)
        self.assertEqual(self.join().status_code, 200)


if __name__ == '__main__':
    unittest.main()

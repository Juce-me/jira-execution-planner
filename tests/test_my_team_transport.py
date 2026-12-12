"""My Team transport and attempt budget (issue #311, Task 1; spec section 5).

Raw attempts are counted at the session boundary: the fake session behind the real
``current_jira_get`` records every socket-level call, and the budget's own count must match it.
"""

import ast
import threading
import time
import unittest
from unittest.mock import patch

from flask import has_request_context

import jira_server
from backend.auth import jira_auth
from backend.services import my_team as service
from backend.services import my_team_transport as transport
from backend.services.epic_refresh import epic_refresh_call
from backend.services.my_team_transport import (
    MyTeamBudget,
    MyTeamBudgetExhausted,
    my_team_call,
    retry_after_seconds,
    upstream_attempt_harness,
)
from tests.test_my_team_roles import (
    REPO_ROOT,
    FakeHttpSession,
    FakeJira,
    FakeResponse,
    MyTeamRouteCase,
    make_scope,
    persisted_context,
    standard_tickets,
    ticket,
)

PATH = '/rest/api/3/issue/CAP-1'


class Clock:
    def __init__(self, now=0.0):
        self.now = now

    def __call__(self):
        return self.now


class MyTeamBudgetUnitTests(unittest.TestCase):
    def test_raw_http_attempt_budget_for_teams_roster_and_join(self):
        for route, limit, reserved in (('teams', 60, 1), ('roster', 8, 0), ('join', 12, 3)):
            budget = MyTeamBudget(route, clock=Clock())
            for _ in range(limit - reserved):
                budget.reserve()
            with self.assertRaises(MyTeamBudgetExhausted):
                budget.reserve()
            for _ in range(reserved):
                budget.reserve(use_reserve=True)
            with self.assertRaises(MyTeamBudgetExhausted):
                budget.reserve(use_reserve=True)
            self.assertEqual(budget.attempts, limit)
        join = MyTeamBudget('join', clock=Clock())
        self.assertEqual(transport.clamp_write_timeout(join), (3.0, 5.0))

    def test_timeout_tuple_is_clamped_to_the_remaining_deadline(self):
        clock = Clock()
        budget = MyTeamBudget('roster', clock=clock)
        self.assertEqual(budget.clamp_timeout((5, 30)), (5.0, 20.0))
        clock.now = 17.5
        self.assertEqual(budget.clamp_timeout((5, 30)), (2.5, 2.5))
        self.assertEqual(budget.clamp_timeout(20), (2.5, 2.5))
        self.assertEqual(transport.clamp_write_timeout(budget), (2.5, 2.5))
        clock.now = 25
        with self.assertRaises(MyTeamBudgetExhausted):
            budget.reserve()
        self.assertTrue(budget.expired)

    def test_retry_after_is_read_from_the_header_clamped_and_defaulted(self):
        cases = {'60': 30, '5': 5, '0': 0, '-3': 0, '2.2': 3, None: 8, 'soon': 8, 'nan': 8}
        for raw, expected in cases.items():
            headers = {} if raw is None else {'Retry-After': raw}
            self.assertEqual(retry_after_seconds(FakeResponse(429, {}, headers)), expected, raw)

    def test_request_thread_returns_at_the_deadline_and_a_straggler_makes_no_further_attempt_and_publishes_nothing(self):
        budget = MyTeamBudget('teams', deadline_seconds=0.3)
        release = threading.Event()
        straggler = []

        def slow():
            budget.reserve()
            release.wait(5)
            try:
                budget.reserve()
                straggler.append('second attempt')
            except MyTeamBudgetExhausted:
                straggler.append('refused')
            return 'late result'

        started = time.monotonic()
        results = service.run_bounded([slow, slow, slow, slow], budget)
        self.assertLess(time.monotonic() - started, 2.0)
        self.assertTrue(all(result is service.UNFINISHED for result in results))
        self.assertTrue(budget.expired)
        release.set()
        deadline = time.monotonic() + 5
        while len(straggler) < 3 and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertEqual(straggler, ['refused'] * len(straggler))
        self.assertEqual(budget.attempts, 3)  # the fourth task was never started

    def test_a_refused_reservation_suppresses_only_its_own_breaker_failure(self):
        class Recorder:
            def __init__(self):
                self.failures = 0

            def record_failure(self, _now):
                self.failures += 1
                return {}

        recorder = Recorder()
        sent = []
        budget = MyTeamBudget('roster', base_session=FakeHttpSession(FakeJira([])))
        budget.base_session.get = lambda *args, **kwargs: sent.append(args)
        budget.attempts = budget.limit  # every attempt spent: the next reservation is refused
        with patch.object(transport, 'MY_TEAM_CIRCUIT_BREAKER', recorder):
            refused = transport.my_team_binding(budget)
            other = transport.my_team_binding(budget)  # another call, e.g. on another worker thread
        with self.assertRaises(MyTeamBudgetExhausted):
            refused['session'].get('https://example.test/x')
        self.assertEqual(sent, [])  # refused before anything was sent
        refused['breaker'].record_failure(0.0)
        self.assertEqual(recorder.failures, 0)  # the refused attempt is not a Jira failure
        other['breaker'].record_failure(0.0)
        self.assertEqual(recorder.failures, 1)  # a real failure of another call still records
        refused['breaker'].record_failure(0.0)
        self.assertEqual(recorder.failures, 2)  # the suppression was consumed by its own attempt

    def test_terminal_error_drains_in_flight_calls_for_at_most_the_short_bound(self):
        release = threading.Event()
        self.addCleanup(release.set)

        def slow():
            release.wait(5)

        def limited():
            time.sleep(0.05)
            raise service.MyTeamRateLimited(3)

        budget = MyTeamBudget('teams')
        started = time.monotonic()
        with self.assertRaises(service.MyTeamRateLimited):
            service.run_bounded([slow, limited], budget)
        elapsed = time.monotonic() - started
        self.assertLess(elapsed, service.TERMINAL_DRAIN_SECONDS + 0.5)
        self.assertGreaterEqual(elapsed, service.TERMINAL_DRAIN_SECONDS)
        self.assertTrue(budget.expired)

    def test_epochs_and_generations_are_bounded_and_a_dropped_key_never_lets_stale_work_publish(self):
        cache = service.MyTeamCache(marker_entries=2)
        partition = ('ws', 'user', 'g1')
        stale_epoch = cache.epoch(('k1',))  # an ordinary build started before any bump
        busy_epoch = cache.bump_epoch(('busy',))
        future, owner = cache.inflight_future(('busy',), busy_epoch)
        self.assertTrue(owner)
        for key in (('k1',), ('k2',), ('k3',), ('k4',)):
            cache.bump_epoch(key)
        self.assertLessEqual(len(cache.epochs), 2)
        self.assertEqual(cache.epoch(('busy',)), busy_epoch)  # a key with an in-flight future is kept
        self.assertNotIn(('k1',), cache.epochs)
        self.assertFalse(cache.publish(('k1',), {'payload': 1}, epoch=stale_epoch, partition=partition,
                                       generation=cache.generation(partition)))
        self.assertTrue(cache.publish(('busy',), {'payload': 2}, epoch=busy_epoch, partition=partition,
                                      generation=cache.generation(partition)))
        cache.retire(('busy',), busy_epoch, future)
        stale_generation = cache.generation(partition)
        cache.bump_generation(partition)  # a Join fences the old work
        for other in (('ws', 'u2', 'g1'), ('ws', 'u3', 'g1'), ('ws', 'u4', 'g1')):
            cache.bump_generation(other)
        self.assertLessEqual(len(cache.generations), 2)
        self.assertNotIn(partition, cache.generations)
        self.assertFalse(cache.publish(('k9',), {'payload': 3}, epoch=cache.epoch(('k9',)), partition=partition,
                                       generation=stale_generation))
        self.assertTrue(cache.publish(('k9',), {'payload': 4}, epoch=cache.epoch(('k9',)), partition=partition,
                                      generation=cache.generation(partition)))

    def test_my_team_transport_does_not_bind_or_import_the_diagnostic_transport(self):
        tree = ast.parse((REPO_ROOT / 'backend/services/my_team_transport.py').read_text(encoding='utf8'))
        names = [node.module for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)]
        names += [alias.name for node in ast.walk(tree) if isinstance(node, ast.Import) for alias in node.names]
        self.assertFalse(any('eng_board_measurement_runtime' in name for name in names), names)
        self.assertFalse(any('measurement' in name for name in names), names)


class MyTeamTransportDbTests(unittest.TestCase):
    """The real ``current_jira_get`` path, no Flask request context, a fake raw session."""

    def setUp(self):
        from tests.oauth_test_helpers import set_up_db_oauth
        set_up_db_oauth(self)
        self.jira = FakeJira(standard_tickets())
        self.http = FakeHttpSession(self.jira)
        for name, value in (('HTTP_SESSION', self.http), ('JIRA_RETRY_BASE_DELAY_SECONDS', 0.0),
                            ('JIRA_RETRY_MAX_DELAY_SECONDS', 0.0)):
            patcher = patch.object(jira_server, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        transport.MY_TEAM_CIRCUIT_BREAKER.reset()
        self.addCleanup(transport.MY_TEAM_CIRCUIT_BREAKER.reset)
        self.context = persisted_context('acc-viewer')
        patcher = patch.object(jira_server, 'JIRA_URL', self.context.site_url)
        patcher.start()
        self.addCleanup(patcher.stop)

    def budget(self, route='roster', **kwargs):
        return MyTeamBudget(route, base_session=self.http, **kwargs)

    def get(self, budget, path=PATH, **kwargs):
        return my_team_call(budget, jira_server.current_jira_get, path, context=self.context, **kwargs)

    def http_calls(self):
        return [call for call in self.jira.calls if call[0] == 'http']

    def test_my_team_binding_does_not_retry_a_429_and_the_epic_binding_still_does(self):
        self.jira.get_hook = lambda path, params: FakeResponse(429, {}, {'Retry-After': '4'})
        budget = self.budget()
        response = self.get(budget)
        self.assertEqual(response.status_code, 429)
        self.assertEqual((len(self.http_calls()), budget.attempts), (1, 1))
        self.jira.calls.clear()
        epic = epic_refresh_call(True, jira_server.current_jira_get, PATH, context=self.context)
        self.assertEqual(len(self.http_calls()), 2)  # the Epic binding still retries a 429 once
        self.assertNotEqual(getattr(epic, 'status_code', None), 200)

    def test_every_raw_attempt_is_reserved_including_retries_pages_chunks_and_worker_threads(self):
        answers = iter([FakeResponse(503, {}), None])
        self.jira.get_hook = lambda path, params: next(answers)
        budget = self.budget()
        self.assertEqual(self.get(budget).status_code, 200)
        self.assertEqual((len(self.http_calls()), budget.attempts), (2, 2))
        self.jira.get_hook = None
        self.jira.calls.clear()
        self.jira.page_size = 1
        self.jira.tickets.append(ticket('CAP-4', 'Alpha'))
        teams_budget = self.budget('teams')
        service.build_teams(
            self.context, make_scope(context=self.context),
            jira_search=lambda payload: my_team_call(teams_budget, jira_server.current_jira_search, payload,
                                                     context=self.context),
            verify_watching=lambda key: None, capacity_config=dict(
                project='CAP', fieldId='customfield_90001', requiresResolution=False),
            budget=teams_budget, evidence_store=service.JoinEvidenceStore())
        self.assertGreater(len(self.http_calls()), 2)  # several pages, from pool threads
        self.assertEqual(teams_budget.attempts, len(self.http_calls()))

    def test_exhausted_budget_refuses_before_a_socket_opens(self):
        budget = self.budget()
        budget.attempts = budget.limit
        with self.assertRaises(MyTeamBudgetExhausted):
            self.get(budget)
        self.assertEqual(self.http_calls(), [])
        state, _ = transport.MY_TEAM_CIRCUIT_BREAKER.before_request(time.monotonic())
        self.assertTrue(state)
        self.assertEqual(transport.MY_TEAM_CIRCUIT_BREAKER._failure_count, 0)

    def test_real_oauth_facade_captures_cloud_user_path_and_verb_without_flask_context(self):
        captured = []
        real_get = self.http.get

        def recording_get(url, **kwargs):
            captured.append(('GET', url, kwargs.get('headers') or {}))
            return real_get(url, **kwargs)

        self.http.get = recording_get
        self.assertFalse(has_request_context())
        with patch.object(jira_server, 'build_jira_headers', side_effect=AssertionError('retired stub')):
            response = self.get(self.budget())
        self.assertEqual(response.status_code, 200)
        verb, url, headers = captured[0]
        self.assertEqual(verb, 'GET')
        self.assertEqual(url, f'{jira_auth.ATLASSIAN_API_BASE}/ex/jira/{self.context.cloud_id}{PATH}')
        self.assertEqual(headers['Authorization'], 'Bearer synthetic-access-acc-viewer')

    def expire_token(self):
        from backend.db import engine as db_engine, models
        from datetime import datetime, timedelta, timezone
        with db_engine.session_scope() as db:
            connection = db.get(models.AuthConnection, self.context.auth_connection_id)
            connection.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)

    def test_oauth_refresh_post_is_counted_and_its_timeout_clamped(self):
        self.expire_token()
        clock = Clock(1000.0)
        budget = self.budget(clock=clock)
        clock.now = 1000.0 + 16.0  # four seconds of the deadline remain
        response = self.get(budget)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(self.http.posts), 1)
        _url, timeout = self.http.posts[0]
        self.assertEqual(timeout, (4.0, 4.0))
        self.assertEqual(budget.attempts, 2)  # the refresh POST and the GET

    def test_every_refresh_post_seam_that_posts_is_counted_and_clamped(self):
        # Seam 1: db_oauth_session_data_for_auth_context (reached by current_jira_get).
        self.expire_token()
        budget = self.budget()
        self.get(budget)
        self.assertEqual((len(self.http.posts), budget.attempts), (1, 2))
        # Seam 2: the reload callback goes through the same DB seam with the adapter's post.
        self.expire_token()
        budget = self.budget()
        adapter = transport.CountingSession(budget, self.http)
        callbacks = jira_server.current_oauth_session_callbacks(self.context, http_post=adapter.post)
        callbacks['reload_session']()
        self.assertEqual((len(self.http.posts), budget.attempts), (2, 1))
        # Seam 3: jira_get's refresh_http_post. In DB mode the session payload carries no refresh
        # token, so it never posts; the binding still routes it through the adapter.
        seen = {}

        def capture(*args, **kwargs):
            seen.update(kwargs)
            return FakeResponse(200, {})

        with patch.object(jira_server, 'jira_get', capture):
            self.get(self.budget())
        self.assertEqual(getattr(seen['refresh_http_post'], '__self__', None).__class__, transport.CountingSession)
        budget = self.budget(clock=Clock())
        adapter = transport.CountingSession(budget, self.http)
        refreshed = jira_auth.ensure_oauth_token(
            jira_server.current_auth_config(),
            {'access_token': 'old', 'refresh_token': 'synthetic-refresh', 'expires_at': 0},
            lambda _data: None, http_post=adapter.post)
        self.assertEqual(refreshed['access_token'], 'synthetic-refreshed')
        self.assertEqual((len(self.http.posts), budget.attempts), (3, 1))
        self.assertEqual(self.http.posts[-1][1], (5.0, 20.0))

    def test_diagnostic_transport_bound_still_uses_the_my_team_session_and_counters(self):
        class Untouchable:
            def __getattr__(self, name):
                raise AssertionError(f'diagnostic transport used: {name}')

        from backend.services import eng_board_measurement_runtime as runtime
        with patch.object(runtime, 'current_diagnostic_transport', lambda: Untouchable()):
            budget = self.budget()
            response = self.get(budget)
        self.assertEqual(response.status_code, 200)
        self.assertEqual((budget.attempts, len(self.http_calls())), (1, 1))


class MyTeamAttemptHarnessTests(MyTeamRouteCase):
    def test_upstream_attempt_harness_reports_the_budgets_raw_attempt_count_and_adds_no_header_or_diagnostics_field(self):
        with upstream_attempt_harness() as harness:
            cold = self.teams()
        self.assertEqual(cold.status_code, 200, cold.get_data(as_text=True))
        self.assertEqual(harness.attempts, len(self.http_calls()))
        self.assertGreater(harness.attempts, 0)
        with upstream_attempt_harness() as harness:
            hit = self.teams()
        self.assertEqual((hit.status_code, harness.attempts), (200, 0))
        answers = iter([FakeResponse(503, {}), None, None, None])
        self.jira.get_hook = lambda path, params: next(answers)
        with upstream_attempt_harness() as harness:
            roster = self.roster()
        self.assertEqual(roster.status_code, 200)
        self.assertEqual(harness.attempts, 3)  # issue read retried once, then the watchers read
        for response in (cold, hit, roster):
            self.assertFalse([name for name in response.headers.keys() if 'attempt' in name.lower()])
            body = response.get_json()
            self.assertNotIn('diagnostics', body)
            self.assertNotIn('attempts', body)


if __name__ == '__main__':
    unittest.main()

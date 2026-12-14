"""My Team routes: teams and roster (issue #311, Task 1; spec sections 5, 8, 12 and 14).

Every case uses a real persisted DB-OAuth context (the cache-partition predicate is never
patched to true) and a fake raw HTTP session behind the real Jira dispatchers; all data is
synthetic.
"""

import threading
import time
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

import jira_server
from backend.auth.db_context import invalidate_auth_status_cache
from backend.db import engine as db_engine, models
from backend.routes import my_team_routes
from backend.services import my_team as service
from backend.services.my_team_transport import MyTeamBudget, upstream_attempt_harness
from backend.services.work_structure import WorkConfigError
from tests.test_my_team_roles import (
    ACTIVE_ROWS,
    CAPACITY,
    CATALOG,
    SPRINT,
    VIEWER,
    FakeResponse,
    MyTeamRouteCase,
    db_context,
    groups_payload,
    person,
    raise_forbidden,
    snapshot,
    source,
    standard_tickets,
    ticket,
)


def short_deadline(seconds):
    real = MyTeamBudget

    def make(route, **kwargs):
        return real(route, deadline_seconds=seconds, **kwargs)
    return make


def spent_budget():
    real = MyTeamBudget

    def make(route, **kwargs):
        budget = real(route, **kwargs)
        budget.attempts = budget.limit - budget.reserved
        return budget
    return make


def unresolved_inputs():
    """The Department with one Team whose name normalizes to an empty key (``unresolved_name``)."""
    return my_team_routes.Inputs(groups_payload(['t-alpha', 't-x']), [source()],
                                 {**CATALOG, 't-x': {'name': ''}}, {}, dict(CAPACITY))


class Gate:
    """Block the first matching Jira call until released."""

    def __init__(self, predicate):
        self.predicate = predicate
        self.entered = threading.Event()
        self.release = threading.Event()
        self.used = False
        self.lock = threading.Lock()

    def __call__(self, *args):
        with self.lock:
            if self.used or not self.predicate(*args):
                return None
            self.used = True
        self.entered.set()
        self.release.wait(10)
        return None


class MyTeamTeamsRouteTests(MyTeamRouteCase):
    def test_teams_and_roster_success_shapes(self):
        response = self.teams()
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        body = response.get_json()
        self.assertEqual(set(body), {
            'status', 'enabled', 'capacityProjectVisible', 'capacityMutationEnabled', 'sprintState', 'sprintStateReason', 'capacityState',
            'capacityConfigReason', 'activeSprint', 'rolesComplete', 'rolesReason', 'ticketsComplete', 'truncated',
            'teams'})
        self.assertEqual((body['status'], body['sprintState'], body['sprintStateReason'], body['activeSprint']),
                         ('ok', 'current', None, SPRINT))
        self.assertEqual((body['capacityState'], body['capacityConfigReason'], body['rolesReason']), ('ok', None, None))
        for row in body['teams']:
            self.assertEqual(set(row), {'catalogTeamId', 'teamName', 'nameResolved', 'role', 'state', 'joinEligible',
                                        'joinRefusal', 'scenarioSizeCounted', 'candidates'})
        alpha = next(row for row in body['teams'] if row['catalogTeamId'] == 't-alpha')
        self.assertEqual(alpha['candidates'], [{'ticketKey': 'CAP-1', 'capacity': 21.0}])
        roster = self.roster().get_json()
        self.assertEqual(set(roster), {
            'status', 'rosterStatus', 'candidatesReason', 'joinEligible', 'joinRefusal', 'ticketKey', 'candidates',
            'sprint', 'capacity', 'capacityReadable', 'lead', 'deliveryOwner', 'people', 'watcherCount', 'viewerAccountId'})
        self.assertEqual((roster['status'], roster['rosterStatus'], roster['candidatesReason']), ('ok', 'ok', None))
        self.assertEqual((roster['ticketKey'], roster['sprint'], roster['capacity'], roster['watcherCount']),
                         ('CAP-1', SPRINT, 21.0, 1))
        self.assertEqual(set(roster['lead']), {'accountId', 'displayName', 'avatarUrl'})
        self.assertEqual(roster['viewerAccountId'], VIEWER)
        self.assertEqual(roster['candidates'], [{'ticketKey': 'CAP-1', 'capacity': 21.0, 'wholeMatchKey': 'alpha',
                                                 'sprintToken': SPRINT, 'capacityReadable': True}])
        self.assertIs(roster['capacityReadable'], True)
        self.assertEqual({person['accountId']: person['roles'] for person in roster['people']},
                         {'acc-viewer': ['team_lead'], 'acc-olga': ['delivery_owner'], 'acc-ann': ['member']})

    def test_no_get_unsafe_headers_required(self):
        response = self.client.get('/api/my-team/teams?group=g1&sprint=' + SPRINT)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.client.get('/api/my-team/roster?group=g1&sprint=2026Q4&team=t-alpha').status_code, 200)

    def test_responses_are_no_store(self):
        for response in (self.teams(), self.teams(), self.roster(), self.teams(group=''), self.roster(team='t-x'),
                         self.client.post('/api/my-team/teams')):
            self.assertEqual(response.headers['Cache-Control'], 'no-store', response.status_code)

    def test_foreign_team_foreign_group_and_malformed_sprint_value_are_rejected(self):
        cases = [self.teams(group='g-foreign'), self.roster(team='t-foreign'), self.roster(team='x' * 81),
                 self.teams(sprint='12345'), self.teams(sprint='2026q4'), self.roster(sprint='2026Q9'),
                 self.teams(refresh='yes'), self.teams(extra='1'),
                 self.client.get('/api/my-team/teams?group=g1&sprint=2026Q4&sprint=2026Q3'),
                 self.client.get('/api/my-team/teams?group=g1')]
        for response in cases:
            self.assert_error(response, 400, 'invalid_input')
        self.assertEqual(self.http_calls(), [])

    def test_well_formed_sprint_value_absent_from_the_catalog_is_accepted(self):
        self.jira.tickets.append(ticket('CAP-30', 'Alpha', sprint='2031Q2'))
        response = self.teams(sprint='2031Q2')
        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertEqual((body['sprintState'], body['activeSprint']), ('future', SPRINT))
        alpha = next(row for row in body['teams'] if row['catalogTeamId'] == 't-alpha')
        self.assertEqual(alpha['candidates'][0]['ticketKey'], 'CAP-30')
        self.assertEqual(self.teams().get_json()['sprintState'], 'current')  # its own cache key

    def test_catalog_pending_route_is_a_200(self):
        self.snapshots['board:1'] = snapshot(None)
        body = self.teams().get_json()
        self.assertEqual((body['sprintState'], body['sprintStateReason']), ('unavailable', 'catalog_pending'))

    def test_requires_resolution_is_a_200_not_configured(self):
        self.inputs = self.inputs.__class__(self.inputs.groups, self.inputs.sources, self.inputs.catalog, {},
                                            {**CAPACITY, 'requiresResolution': True})
        response = self.teams()
        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertEqual((body['status'], body['capacityState'], body['capacityConfigReason'], body['enabled']),
                         ('unavailable', 'not_configured', 'requires_resolution', False))
        self.assertEqual(self.http_calls(), [])

    def test_capacity_project_not_configured_and_invisible_keep_every_team_selectable(self):
        self.inputs = self.inputs.__class__(self.inputs.groups, self.inputs.sources, self.inputs.catalog, {},
                                            {**CAPACITY, 'project': ''})
        body = self.teams().get_json()
        self.assertEqual(len(body['teams']), 3)
        self.assertTrue(all(row['role'] is None for row in body['teams']))
        self.inputs = self.inputs.__class__(self.inputs.groups, self.inputs.sources, self.inputs.catalog, {},
                                            dict(CAPACITY))
        self.jira.search_hook = lambda payload, _i: FakeResponse(400, {})
        body = self.teams(refresh='true').get_json()
        self.assertEqual((body['status'], body['capacityState'], body['capacityProjectVisible']),
                         ('unavailable', 'capacity_unavailable', False))
        self.assertEqual(len(body['teams']), 3)
        self.assertNotIn('missing_ticket', {row['state'] for row in body['teams']})

    def test_missing_ticket_is_200_typed_state(self):
        self.jira.tickets = [item for item in self.jira.tickets if item['key'] != 'CAP-3']
        body = self.teams().get_json()
        gamma = next(row for row in body['teams'] if row['catalogTeamId'] == 't-gamma')
        self.assertEqual((gamma['state'], gamma['candidates']), ('missing_ticket', []))
        before = len(self.http_calls())
        roster = self.roster(team='t-gamma')
        self.assertEqual(roster.status_code, 200)
        self.assertEqual((roster.get_json()['rosterStatus'], roster.get_json()['ticketKey']), ('missing_ticket', None))
        self.assertEqual(len(self.http_calls()), before)

    def test_second_ordinary_teams_with_an_unresolved_name_team_makes_zero_jira_calls(self):
        self.inputs = unresolved_inputs()
        first = self.teams().get_json()
        self.assertEqual((first['status'], first['rolesComplete'], first['ticketsComplete']), ('partial', False, True))
        self.assertEqual(next(row for row in first['teams'] if row['catalogTeamId'] == 't-x')['state'],
                         'unresolved_name')
        before = len(self.http_calls())
        self.assertEqual(self.teams().get_json(), first)
        self.assertEqual(len(self.http_calls()), before)

    def test_second_ordinary_teams_with_sprint_state_unavailable_makes_zero_jira_calls(self):
        self.snapshots['board:1'] = snapshot(None)
        first = self.teams().get_json()
        self.assertEqual((first['sprintState'], first['status']), ('unavailable', 'partial'))
        before = len(self.http_calls())
        self.assertEqual(self.teams().get_json(), first)
        self.assertEqual(len(self.http_calls()), before)

    def test_rejected_role_search_is_cached_and_a_transient_role_failure_is_not(self):
        self.jira.search_hook = lambda payload, _i: FakeResponse(400, {}) if 'currentUser()' in payload['jql'] else None
        first = self.teams().get_json()
        self.assertEqual((first['status'], first['rolesReason']), ('partial', 'rejected'))
        before = len(self.http_calls())
        self.assertEqual(self.teams().get_json(), first)
        self.assertEqual(len(self.http_calls()), before)
        self.jira.search_hook = lambda payload, _i: FakeResponse(503, {}) if 'currentUser()' in payload['jql'] else None
        transient = self.teams(sprint='2026Q3')  # a 503 role search for another scope: not cached
        self.assertEqual(transient.status_code, 200)
        self.jira.search_hook = None
        before = len(self.http_calls())
        self.teams(sprint='2026Q3')
        self.assertGreater(len(self.http_calls()), before)

    def test_teams_response_carries_join_eligible_and_refusal_per_team(self):
        self.sign_in('acc-newcomer')
        body = self.teams().get_json()
        self.assertEqual({row['catalogTeamId']: (row['joinEligible'], row['joinRefusal']) for row in body['teams']},
                         {'t-alpha': (True, None), 't-beta': (True, None), 't-gamma': (True, None)})
        self.sign_in(VIEWER)
        body = self.teams().get_json()
        self.assertTrue(all(row['joinRefusal'] == 'already_has_role' for row in body['teams']))
        previous = self.teams(sprint='2026Q3').get_json()
        self.assertTrue(all(row['joinRefusal'] == 'not_current_sprint' for row in previous['teams']))

    def test_teams_join_verdict_is_provisional_and_never_issues_a_per_team_issue_read(self):
        self.sign_in('acc-newcomer')
        self.teams()
        self.assertEqual(self.jira.gets(), [])  # no evidence: no issue read at all

    def test_teams_unfinished_chunks_are_state_incomplete_with_join_ineligible_never_missing_ticket(self):
        self.sign_in('acc-newcomer')
        self.patch(my_team_routes, 'MyTeamBudget', spent_budget())
        body = self.teams().get_json()
        self.assertEqual({row['state'] for row in body['teams']}, {'incomplete'})
        self.assertTrue(all(not row['joinEligible'] for row in body['teams']))

    def test_teams_deadline_and_attempt_budget_are_a_200_partial_envelope_not_a_502(self):
        self.patch(my_team_routes, 'MyTeamBudget', spent_budget())
        response = self.teams()
        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertEqual((body['status'], body['truncated'], body['ticketsComplete'], body['rolesComplete'],
                          body['capacityState']), ('partial', True, False, False, 'failed'))
        self.patch(my_team_routes, 'MyTeamBudget', short_deadline(0.3))
        gate = Gate(lambda payload, index: True)
        self.jira.search_hook = gate
        started = time.monotonic()
        response = self.teams(sprint='2026Q3')
        gate.release.set()
        self.assertLess(time.monotonic() - started, 3)
        body = response.get_json()
        self.assertEqual((response.status_code, body['status'], body['truncated'], body['rolesComplete']),
                         (200, 'partial', True, False))
        self.jira.search_hook = None
        self.patch(my_team_routes, 'MyTeamBudget', MyTeamBudget)
        self.assertEqual(self.teams(refresh='true').status_code, 200)
        self.patch(my_team_routes, 'MyTeamBudget', spent_budget())
        roster = self.roster()
        self.assertEqual(roster.status_code, 200)
        self.assertEqual((roster.get_json()['status'], roster.get_json()['rosterStatus']),
                         ('unavailable', 'unavailable'))

    def test_timed_out_worker_result_is_discarded_not_published(self):
        self.patch(my_team_routes, 'MyTeamBudget', short_deadline(0.3))
        gate = Gate(lambda payload, index: 'currentUser()' not in payload['jql'])
        self.jira.search_hook = gate
        response = self.teams()
        self.assertEqual(response.get_json()['status'], 'partial')
        gate.release.set()
        time.sleep(0.2)
        self.assertEqual(self.roster().get_json()['candidatesReason'], 'failed')

    def test_429_is_terminal_and_never_retried_in_request(self):
        self.jira.search_hook = lambda payload, _i: FakeResponse(429, {}, {'Retry-After': '3'})
        response = self.teams()
        self.assert_error(response, 429, 'jira_rate_limited')
        jqls = [call['jql'] for call in self.jira.searches()]
        self.assertEqual(len(jqls), len(set(jqls)))  # no JQL sent twice

    def test_retry_after_longer_than_budget_waits_for_nothing(self):
        self.jira.search_hook = lambda payload, _i: FakeResponse(429, {}, {'Retry-After': '60'})
        started = time.monotonic()
        response = self.teams()
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual((response.get_json()['retryAfterSeconds'], response.headers['Retry-After']), (30, '30'))

    def test_teams_upstream_429_is_429_and_caches_nothing(self):
        self.jira.search_hook = lambda payload, _i: FakeResponse(429, {})
        self.assert_error(self.teams(), 429, 'jira_rate_limited')
        self.jira.search_hook = None
        roster = self.roster().get_json()
        self.assertEqual((roster['rosterStatus'], roster['candidatesReason']), ('candidates_unavailable', 'failed'))
        before = len(self.http_calls())
        self.assertEqual(self.teams().status_code, 200)
        self.assertGreater(len(self.http_calls()), before)

    def test_ninth_cold_build_is_my_team_busy_with_zero_reads(self):
        slots = my_team_routes.COLD_BUILDS
        for _ in range(8):
            self.assertTrue(slots.acquire(blocking=False))
        self.addCleanup(lambda: [slots.release() for _ in range(8)])
        response = self.teams()
        self.assert_error(response, 429, 'my_team_busy')
        self.assertEqual((response.get_json()['retryAfterSeconds'], response.headers['Retry-After']), (2, '2'))
        self.assertEqual(self.http_calls(), [])

    def test_roster_never_returns_my_team_busy_with_eight_cold_builds_in_flight(self):
        self.assertEqual(self.teams().status_code, 200)
        slots = my_team_routes.COLD_BUILDS
        for _ in range(8):
            self.assertTrue(slots.acquire(blocking=False))
        self.addCleanup(lambda: [slots.release() for _ in range(8)])
        cached = self.roster()
        self.assertEqual((cached.status_code, cached.get_json()['rosterStatus']), (200, 'ok'))
        cold = self.roster(sprint='2026Q3')
        self.assertEqual((cold.status_code, cold.get_json()['rosterStatus']), (200, 'candidates_unavailable'))
        self.assertEqual(self.teams().status_code, 200)  # a cache hit takes no slot
        self.assert_error(self.teams(sprint='2027Q1'), 429, 'my_team_busy')

    def test_429_bodies_and_headers_are_three_distinct_shapes(self):
        self.assertEqual(self.teams(refresh='true').status_code, 200)
        self.now[0] += 3
        limited = self.teams(refresh='true')
        self.assert_error(limited, 429, 'my_team_refresh_rate_limited')
        self.assertEqual((limited.get_json()['retryAfterSeconds'], limited.headers['Retry-After']), (5, '5'))
        slots = my_team_routes.COLD_BUILDS
        for _ in range(8):
            slots.acquire(blocking=False)
        busy = self.teams(sprint='2027Q1')
        for _ in range(8):
            slots.release()
        self.assert_error(busy, 429, 'my_team_busy')
        self.jira.search_hook = lambda payload, _i: FakeResponse(429, {})
        jira_limited = self.teams(sprint='2026Q3')
        self.assert_error(jira_limited, 429, 'jira_rate_limited')
        self.assertEqual((jira_limited.get_json()['retryAfterSeconds'], jira_limited.headers['Retry-After']), (8, '8'))
        for response in (limited, busy, jira_limited):
            self.assertEqual(set(response.get_json()), {'error', 'status', 'message', 'retryAfterSeconds'})

    def test_refresh_true_is_throttled_with_429_retry_after(self):
        self.assertEqual(self.teams(refresh='true').status_code, 200)
        before = len(self.http_calls())
        self.assert_error(self.teams(refresh='true'), 429, 'my_team_refresh_rate_limited')
        self.assertEqual(len(self.http_calls()), before)
        self.now[0] += 8
        self.assertEqual(self.teams(refresh='true').status_code, 200)

    def test_teams_and_roster_refresh_use_separate_limiters_in_one_click(self):
        self.teams()
        self.assertEqual(self.teams(refresh='true').status_code, 200)
        roster = self.roster(refresh='true')
        self.assertEqual(roster.status_code, 200, roster.get_data(as_text=True))
        self.assertEqual(roster.get_json()['rosterStatus'], 'ok')

    def test_second_click_inside_8s_is_429_with_retry_after(self):
        self.teams(refresh='true')
        self.roster(refresh='true')
        self.now[0] += 1
        teams = self.teams(refresh='true')
        self.assert_error(teams, 429, 'my_team_refresh_rate_limited')
        self.assertEqual(teams.headers['Retry-After'], '7')
        self.assert_error(self.roster(refresh='true'), 429, 'my_team_refresh_rate_limited')
        self.assertEqual(self.roster(team='t-beta', refresh='true').status_code, 200)  # another Team's bucket

    def test_refresh_true_bypasses_cache_for_that_scope_only(self):
        self.teams()
        self.teams(sprint='2026Q3')
        before = len(self.jira.searches())
        self.teams(refresh='true')
        forced = self.jira.searches()[before:]
        self.assertTrue(forced)
        self.assertFalse(any('2026Q3' in call['jql'] for call in forced))
        count = len(self.jira.searches())
        self.teams(sprint='2026Q3')
        self.assertEqual(len(self.jira.searches()), count)

    def test_candidate_entry_is_shared_across_team_switch_and_roster_entry_is_keyed_by_ticket(self):
        self.jira.tickets.append(ticket('CAP-4', 'Alpha'))
        self.teams()
        searches = len(self.jira.searches())
        self.roster(team='t-beta')
        self.roster(team='t-gamma')
        self.assertEqual(self.roster(team='t-alpha').get_json()['rosterStatus'], 'duplicate')
        first = self.roster(ticket='CAP-1').get_json()
        second = self.roster(ticket='CAP-4').get_json()
        self.assertEqual((first['ticketKey'], second['ticketKey']), ('CAP-1', 'CAP-4'))
        self.assertEqual(len(self.jira.searches()), searches)
        gets = len(self.jira.gets())
        self.roster(ticket='CAP-1')
        self.assertEqual(len(self.jira.gets()), gets)  # the roster entry for that ticket is cached

    def test_cache_is_bounded_lru_and_keyed_by_scope_and_revisions(self):
        clock = [0.0]
        cache = service.MyTeamCache(ttl_seconds=300, max_entries=2, clock=lambda: clock[0])
        for name in ('a', 'b', 'c'):
            self.assertTrue(cache.publish((name,), {'v': name}, epoch=0, partition=('p',), generation=0))
        self.assertEqual(cache.get(('a',)), (None, 'evicted'))
        clock[0] = 301
        self.assertEqual(cache.get(('b',)), (None, 'evicted'))
        self.assertEqual(service.CANDIDATE_CACHE.max_entries, 128)
        self.assertEqual(service.CANDIDATE_CACHE.ttl, 300)
        self.teams()
        for change in ({'groups': {**self.inputs.groups, 'configRevision': 4}},
                       {'capacity_config': {**CAPACITY, 'configRevision': 2}},
                       {'catalog_meta': {'updatedAt': 'later'}}):
            self.inputs = self.inputs.__class__(**{**self.inputs.__dict__, **change})
            before = len(self.jira.searches())
            self.teams()
            self.assertGreater(len(self.jira.searches()), before, change)
        self.snapshots['board:1'] = snapshot(ACTIVE_ROWS, version='v2')
        before = len(self.jira.searches())
        self.teams()
        self.assertGreater(len(self.jira.searches()), before)

    def test_two_users_never_share_cached_roles(self):
        self.assertEqual(next(row for row in self.teams().get_json()['teams']
                              if row['catalogTeamId'] == 't-alpha')['role'], 'team_lead')
        self.sign_in('acc-olga')
        before = len(self.jira.searches())
        body = self.teams().get_json()
        self.assertGreater(len(self.jira.searches()), before)
        roles = {row['catalogTeamId']: row['role'] for row in body['teams']}
        self.assertEqual(roles, {'t-alpha': 'delivery_owner', 't-beta': None, 't-gamma': None})
        self.assertEqual(self.roster().get_json()['viewerAccountId'], 'acc-olga')

    def test_two_workspaces_with_identical_team_and_sprint_ids_are_isolated(self):
        self.teams()
        self.sign_in(VIEWER, cloud_id='cloud-2')
        self.assertEqual(self.roster().get_json()['rosterStatus'], 'candidates_unavailable')
        self.jira.tickets = [ticket('CAP-1', 'Alpha', lead=person('zed'))]
        before = len(self.jira.searches())
        body = self.teams().get_json()
        self.assertGreater(len(self.jira.searches()), before)
        self.assertTrue(all(row['role'] is None for row in body['teams']))

    def test_workspace_isolation(self):
        self.teams()
        self.roster()
        other = self.sign_in('acc-other', cloud_id='cloud-3')
        self.assertNotEqual(other.workspace_id, self.context.workspace_id)
        self.assertEqual(self.roster().get_json()['candidatesReason'], 'missing')

    def test_reconnected_session_misses_cache(self):
        self.teams()
        with db_engine.session_scope() as db:
            connection = db.get(models.AuthConnection, self.context.auth_connection_id)
            connection.token_version = int(connection.token_version) + 1
        invalidate_auth_status_cache()
        before = len(self.jira.searches())
        self.assertEqual(self.teams().status_code, 200)
        self.assertGreater(len(self.jira.searches()), before)

    def test_context_failing_the_cache_partition_predicate_is_503_my_team_context_unsupported_on_teams_and_roster(self):
        import dataclasses
        for case in ({'auth_connection_id': 'local-connection'}, {'token_version': ''},
                     {'auth_mode': 'jira_basic'}):
            with patch.object(jira_server, 'current_request_auth_context',
                              lambda case=case: dataclasses.replace(self.context, **case)):
                with upstream_attempt_harness() as harness:
                    responses = (self.teams(), self.roster(), self.teams(refresh='true'))
            for response in responses:
                self.assert_error(response, 503, 'my_team_context_unsupported')
            self.assertEqual((harness.attempts, len(harness)), (0, 0))
            self.assertEqual(self.http_calls(), [])
            self.assertEqual(my_team_routes.TEAMS_LIMITER._seen, {})
            self.assertTrue(my_team_routes.COLD_BUILDS.acquire(blocking=False))
            my_team_routes.COLD_BUILDS.release()

    def test_guard_and_handler_error_bodies(self):
        anonymous = jira_server.app.test_client()
        for response in (anonymous.get('/api/my-team/teams?group=g1&sprint=2026Q4'),
                         anonymous.get('/api/my-team/roster?group=g1&sprint=2026Q4&team=t-alpha')):
            self.assertEqual(response.status_code, 401)
            self.assertEqual(response.get_json()['error'], 'auth_required')
            self.assertEqual(response.headers['Cache-Control'], 'no-store')
        posted = self.client.post('/api/my-team/teams')
        self.assertIn(posted.status_code, (403, 405, 501))
        self.assertEqual(posted.headers['Cache-Control'], 'no-store')

    def test_handler_401_is_terminal(self):
        from backend.auth.jira_auth import AuthError

        def expired(*_a, **_k):
            raise AuthError('auth_required', 'Atlassian authentication is required.')

        self.patch(jira_server, 'current_jira_search', expired)
        response = self.teams()
        self.assert_error(response, 401, 'auth_required')
        self.assertIn('loginUrl', response.get_json())

    def test_409_configuration_and_502_upstream_rows(self):
        def conflicted(_context):
            raise WorkConfigError('configuration_required')

        self.patch(my_team_routes, 'load_inputs', conflicted)
        response = self.teams()
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.get_json()['error'], 'configuration_required')
        self.assertEqual(response.headers['Cache-Control'], 'no-store')
        self.patch(my_team_routes, 'load_inputs', lambda _context: self.inputs)
        self.patch(service, 'build_teams', lambda *a, **k: (_ for _ in ()).throw(ValueError('boom')))
        failed = self.teams()
        self.assert_error(failed, 502, 'jira_my_team_failed')
        self.assertEqual(failed.get_json()['reason'], 'upstream')

    def test_scope_too_large_is_422_with_zero_reads(self):
        ids = [f't-{index}' for index in range(13)]
        self.inputs = self.inputs.__class__({'groups': [{'id': 'g1', 'teamIds': ids}], 'configRevision': 1},
                                            self.inputs.sources, {team_id: {'name': team_id} for team_id in ids},
                                            {}, dict(CAPACITY))
        self.assert_error(self.teams(), 422, 'scope_too_large')
        with patch.object(jira_server, 'GROUPS_MAX_TEAMS', 2):
            self.inputs = self.inputs.__class__(
                {'groups': [{'id': 'g1', 'teamIds': ['t-alpha', 't-beta', 't-gamma']}], 'configRevision': 1},
                self.inputs.sources, dict(self.inputs.catalog), {}, dict(CAPACITY))
            self.assert_error(self.teams(), 422, 'scope_too_large')
        self.assertEqual(self.http_calls(), [])


class MyTeamRosterRouteTests(MyTeamRouteCase):
    def setUp(self):
        super().setUp()
        self.assertEqual(self.teams().status_code, 200)

    def test_roster_for_an_unresolved_name_team_is_missing_ticket_with_zero_reads(self):
        self.inputs = unresolved_inputs()
        self.assertEqual(self.teams().status_code, 200)
        before = len(self.http_calls())
        response = self.roster(team='t-x')
        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertEqual((body['status'], body['rosterStatus'], body['ticketKey'], body['candidates'],
                          body['joinEligible'], body['joinRefusal'], body['people']),
                         ('ok', 'missing_ticket', None, [], False, 'roles_incomplete', []))
        self.assertEqual(len(self.http_calls()), before)

    def test_roster_never_issues_a_search(self):
        searches = len(self.jira.searches())
        for params in ({}, {'refresh': 'true'}, {'team': 't-beta'}):
            self.roster(**params)
        self.assertEqual(len(self.jira.searches()), searches)
        for call in self.jira.gets():
            self.assertRegex(call[1], r'^/rest/api/3/issue/CAP-[0-9]+(/watchers)?$')

    def test_roster_restricted_when_watchcount_positive_and_list_empty(self):
        self.jira.tickets[0]['watchers'] = []
        self.jira.tickets[0]['watchCount'] = 3
        body = self.roster().get_json()
        self.assertEqual((body['rosterStatus'], body['watcherCount']), ('restricted', 3))

    def test_roster_403_is_restricted(self):
        self.jira.get_hook = lambda path, params: FakeResponse(403, {}) if path.endswith('/watchers') else None
        body = self.roster().get_json()
        self.assertEqual(body['rosterStatus'], 'restricted')
        self.assertEqual(body['lead']['accountId'], VIEWER)

    def test_readable_empty_roster_keeps_lead_and_delivery_owner(self):
        self.jira.tickets[0]['watchers'] = []
        body = self.roster().get_json()
        self.assertEqual(body['rosterStatus'], 'empty')
        self.assertEqual({person['accountId'] for person in body['people']}, {'acc-viewer', 'acc-olga'})

    def test_roster_partial_when_named_watchers_fewer_than_watchcount(self):
        self.jira.tickets[0]['watchers'] = [f'acc-w{index}' for index in range(40)]
        self.jira.tickets[0]['watchCount'] = 41
        body = self.roster().get_json()
        self.assertEqual((body['rosterStatus'], body['watcherCount']), ('partial', 41))
        self.assertEqual(len([person for person in body['people'] if 'member' in person['roles']]), 40)

    def test_ticket_unreadable_is_a_403_or_404_on_the_per_ticket_read_not_missing(self):
        for status in (403, 404):
            self.jira.get_hook = lambda path, params, status=status: FakeResponse(status, {})
            body = self.roster(refresh='true').get_json()
            self.now[0] += 9
            self.assertEqual((body['rosterStatus'], body['ticketKey'], body['joinRefusal']),
                             ('ticket_unreadable', 'CAP-1', 'ticket_unreadable'))

    def test_roster_carries_the_confirmed_join_verdict_and_a_403_or_404_issue_read_is_ticket_unreadable(self):
        self.sign_in('acc-newcomer')
        self.teams()
        body = self.roster().get_json()
        self.assertEqual((body['joinEligible'], body['joinRefusal']), (True, None))
        self.jira.get_hook = lambda path, params: FakeResponse(404, {}) if not path.endswith('/watchers') else None
        body = self.roster(team='t-beta').get_json()
        self.assertEqual((body['rosterStatus'], body['joinEligible'], body['joinRefusal']),
                         ('ticket_unreadable', False, 'ticket_unreadable'))

    def test_roster_duplicate_without_pick_is_a_typed_200(self):
        self.jira.tickets.append(ticket('CAP-4', 'Alpha'))
        self.teams(refresh='true')
        gets = len(self.jira.gets())
        response = self.roster()
        body = response.get_json()
        self.assertEqual(response.status_code, 200)
        self.assertEqual((body['rosterStatus'], body['ticketKey'], body['people']), ('duplicate', None, []))
        self.assertEqual([item['ticketKey'] for item in body['candidates']], ['CAP-1', 'CAP-4'])
        self.assertEqual(len(self.jira.gets()), gets)

    def test_stale_candidate_pick_is_400(self):
        self.jira.tickets.append(ticket('CAP-4', 'Alpha'))
        self.now[0] += 9
        self.teams(refresh='true')
        self.assertEqual(self.roster(ticket='CAP-4').status_code, 200)
        self.jira.tickets = [item for item in self.jira.tickets if item['key'] != 'CAP-4']
        self.now[0] += 9
        self.teams(refresh='true')
        self.assert_error(self.roster(ticket='CAP-4'), 400, 'invalid_input')

    def test_roster_without_a_candidate_entry_is_candidates_unavailable_for_missing_evicted_failed_and_superseded(self):
        reads = len(self.jira.calls)
        missing = self.roster(sprint='2027Q1').get_json()
        self.assertEqual((missing['status'], missing['rosterStatus'], missing['candidatesReason']),
                         ('unavailable', 'candidates_unavailable', 'missing'))
        clock = [0.0]
        self.patch(service.CANDIDATE_CACHE, '_clock', lambda: clock[0] + 10 ** 6)
        self.assertEqual(self.roster().get_json()['candidatesReason'], 'evicted')
        self.patch(service.CANDIDATE_CACHE, '_clock', time.monotonic)
        self.assertEqual(len(self.jira.calls), reads)
        self.jira.search_hook = lambda payload, _i: FakeResponse(503, {})
        self.teams(sprint='2026Q3')
        self.jira.search_hook = None
        self.assertEqual(self.roster(sprint='2026Q3').get_json()['candidatesReason'], 'failed')
        self.teams()
        gate = Gate(lambda path, params: not path.endswith('/watchers'))
        self.jira.get_hook = gate
        result = {}
        worker = threading.Thread(target=lambda: result.update(response=self.client_roster()))
        worker.start()
        self.assertTrue(gate.entered.wait(5))
        self.jira.get_hook = None
        self.now[0] += 9
        self.assertEqual(self.teams(refresh='true').status_code, 200)
        gate.release.set()
        worker.join(10)
        body = result['response'].get_json()
        self.assertEqual((body['rosterStatus'], body['candidatesReason']), ('candidates_unavailable', 'superseded'))

    def client_roster(self, **params):
        client = jira_server.app.test_client()
        with client.session_transaction() as cookie:
            cookie['db_oauth_session'] = {'db_browser_session_id': self.context.browser_session_id}
        return client.get('/api/my-team/roster', query_string={'group': 'g1', 'sprint': SPRINT, 'team': 't-alpha',
                                                               **params})

    def client_teams(self, **params):
        client = jira_server.app.test_client()
        with client.session_transaction() as cookie:
            cookie['db_oauth_session'] = {'db_browser_session_id': self.context.browser_session_id}
        return client.get('/api/my-team/teams', query_string={'group': 'g1', 'sprint': SPRINT, **params})

    def test_roster_stays_within_8_attempts_with_one_retry_per_read(self):
        self.jira.get_hook = lambda path, params: FakeResponse(503, {})
        with upstream_attempt_harness() as harness:
            body = self.roster().get_json()
        self.assertEqual((body['rosterStatus'], harness.attempts), ('unavailable', 2))
        answers = {'issue': [FakeResponse(503, {})], 'watchers': [FakeResponse(502, {})]}

        def hook(path, params):
            queue = answers['watchers' if path.endswith('/watchers') else 'issue']
            return queue.pop(0) if queue else None

        self.jira.get_hook = hook
        with upstream_attempt_harness() as harness:
            body = self.roster(team='t-beta').get_json()
        self.assertEqual(body['rosterStatus'], 'ok')
        self.assertEqual(harness.attempts, 4)
        self.assertLessEqual(harness.attempts, 8)

    def test_forced_roster_rereads_only_the_ticket_and_watchers_from_the_cached_set(self):
        self.roster()
        searches, gets = len(self.jira.searches()), len(self.jira.gets())
        self.jira.tickets[0]['watchers'].append('acc-new')
        body = self.roster(refresh='true').get_json()
        self.assertEqual(len(self.jira.searches()), searches)
        self.assertEqual([call[1] for call in self.jira.gets()[gets:]],
                         ['/rest/api/3/issue/CAP-1', '/rest/api/3/issue/CAP-1/watchers'])
        self.assertIn('acc-new', {person['accountId'] for person in body['people']})

    def test_ordinary_inflight_teams_and_roster_cannot_overwrite_a_newer_forced_result(self):
        service.CANDIDATE_CACHE.clear()
        gate = Gate(lambda payload, index: 'currentUser()' not in payload['jql'])
        self.jira.search_hook = gate
        result = {}
        worker = threading.Thread(target=lambda: result.update(response=self.client_teams()))
        worker.start()
        self.assertTrue(gate.entered.wait(5))
        self.now[0] += 9
        forced = self.teams(refresh='true').get_json()
        self.assertEqual({row['state'] for row in forced['teams']}, {'ok'})
        self.jira.tickets = []  # what the older, slower build now reads
        gate.release.set()
        worker.join(10)
        self.assertEqual(result['response'].get_json(), forced)  # it lost and adopted the newer entry
        self.assertEqual({row['state'] for row in self.teams().get_json()['teams']}, {'ok'})

    def test_forced_request_does_not_join_a_preinvalidation_future(self):
        service.CANDIDATE_CACHE.clear()
        gate = Gate(lambda payload, index: True)
        self.jira.search_hook = gate
        result = {}
        worker = threading.Thread(target=lambda: result.update(response=self.client_teams()))
        worker.start()
        self.assertTrue(gate.entered.wait(5))
        self.now[0] += 9
        started = time.monotonic()
        forced = self.teams(refresh='true')
        self.assertLess(time.monotonic() - started, 5)  # it did not wait on the blocked older build
        self.assertEqual(forced.status_code, 200)
        gate.release.set()
        worker.join(10)
        self.assertEqual(result['response'].status_code, 200)

    def test_preinvalidation_future_cannot_publish_after_the_generation_bump(self):
        service.CANDIDATE_CACHE.clear()
        gate = Gate(lambda payload, index: True)
        self.jira.search_hook = gate
        result = {}
        worker = threading.Thread(target=lambda: result.update(response=self.client_teams()))
        worker.start()
        self.assertTrue(gate.entered.wait(5))
        service.invalidate_my_team(self.context, 'g1')
        gate.release.set()
        worker.join(10)
        self.assertEqual(result['response'].status_code, 200)
        self.assertEqual(self.roster().get_json()['candidatesReason'], 'missing')
        with service.CANDIDATE_CACHE.lock:
            self.assertEqual(service.CANDIDATE_CACHE.entries, {})

    def test_no_request_context_with_captured_db_context(self):
        seen = []
        real = jira_server.current_jira_search

        def recording(payload, *, context=None, **kwargs):
            from flask import has_request_context
            seen.append((has_request_context(), context.auth_connection_id if context else None))
            return real(payload, context=context, **kwargs)

        self.patch(jira_server, 'current_jira_search', recording)
        self.now[0] += 9
        self.assertEqual(self.teams(refresh='true').status_code, 200)
        self.assertTrue(seen)
        self.assertEqual({item for item in seen}, {(False, self.context.auth_connection_id)})

    def test_no_request_context_missing_context_fails_closed_before_ambient_readers(self):
        from backend.auth.jira_auth import AuthError
        from backend.services.my_team_transport import my_team_call
        budget = MyTeamBudget('roster', base_session=self.http)
        errors = []

        def worker():
            try:
                my_team_call(budget, jira_server.current_jira_get, '/rest/api/3/issue/CAP-1')
            except AuthError as error:
                errors.append(error.code)

        with patch.object(jira_server, 'current_jira_session_data', raise_forbidden), \
                patch.object(jira_server, 'load_dashboard_config', raise_forbidden):
            thread = threading.Thread(target=worker)
            thread.start()
            thread.join(5)
        self.assertEqual(errors, ['auth_required'])
        self.assertEqual(budget.attempts, 0)

    def test_no_write_methods_or_forbidden_helpers_called(self):
        allowed = []

        def recorder_get(path, *, params=None, context=None, **_kwargs):
            self.assertRegex(path, r'^/rest/api/3/issue/[A-Z]+-[0-9]+(/watchers)?$')
            allowed.append(('GET', path))
            return self.jira.get(path, params)

        def recorder_search(payload, *, context=None, **_kwargs):
            allowed.append(('GET', '/rest/api/3/search/jql'))
            return self.jira.search(payload)

        class Exploding:
            def __getattr__(self, name):
                raise AssertionError(f'HTTP_SESSION.{name} reached')

        for name, value in (('current_jira_get', recorder_get), ('current_jira_search', recorder_search),
                            ('HTTP_SESSION', Exploding()), ('oauth_session_data', raise_forbidden),
                            ('save_oauth_session', raise_forbidden)):
            self.patch(jira_server, name, value)
        self.now[0] += 9
        self.assertEqual(self.teams(refresh='true').status_code, 200)
        self.assertEqual(self.roster(refresh='true').status_code, 200)
        self.assertTrue(allowed)
        self.assertEqual({verb for verb, _path in allowed}, {'GET'})
        from backend.services import my_team_join
        source_text = (service.__file__ and open(service.__file__, encoding='utf8').read())
        join_text = open(my_team_join.__file__, encoding='utf8').read()
        routes_text = open(my_team_routes.__file__, encoding='utf8').read()
        for text in (source_text, join_text, routes_text):
            self.assertNotIn('capacity_routes', text)
            self.assertNotIn('/api/capacity', text)
            self.assertNotIn('ensure_workspace_group_config', text)
        # The generic write dispatcher is named once, by the Join route (Task 7); no read module or service names it.
        for text in (source_text, join_text):
            self.assertNotIn('current_jira_request', text)
        self.assertEqual(routes_text.count('current_jira_request'), 1)

    def test_inherited_cohort_and_readiness_reads_with_a_missing_group_row_bootstrap_one_empty_row_then_404(self):
        from backend.routes import bind_server_globals, eng_routes
        bind_server_globals(vars(eng_routes))

        def rows():
            with db_engine.session_scope() as db:
                return db.query(models.WorkspaceGroupConfig).filter_by(workspace_id=self.context.workspace_id).count()

        self.assertEqual(rows(), 0)
        with jira_server.app.app_context():
            _group, failure = jira_server.classified_department(self.context, 'g1')
            body, status = failure
            self.assertEqual((status, body.get_json()['error']), (404, 'department_not_found'))
        self.assertEqual(rows(), 1)
        groups = eng_routes._story_readiness_effective_groups(self.context)
        self.assertIsNone(eng_routes._story_readiness_group_snapshot(groups, 'g1', {}))  # scope_not_found
        with jira_server.app.app_context():
            jira_server.classified_department(self.context, 'g1')
        self.assertEqual(rows(), 1)


if __name__ == '__main__':
    unittest.main()

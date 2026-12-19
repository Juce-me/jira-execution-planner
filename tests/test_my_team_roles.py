"""My Team candidate set, roles and scope (issue #311, Task 1).

Also holds the shared synthetic fixtures (fake Jira, contexts, route base) that
``tests/test_my_team_routes.py`` and ``tests/test_my_team_transport.py`` import. All data is
synthetic; no test reaches live Jira.
"""

import ast
import re
import threading
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import urlsplit

from backend.auth.context import RequestAuthContext
from backend.auth.db_context import invalidate_auth_status_cache, resolve_db_request_auth_context
from backend.auth.jira_auth import AuthError
from backend.db import engine as db_engine, models
from backend.routes import my_team_routes
from backend.services.epic_refresh import EpicRefreshLimiter
from backend.services import my_team as service
from backend.services.eng_board import MAX_ENCODED_REQUEST_BYTES, paged_search_bytes
from backend.services.my_team_transport import MyTeamBudget, MyTeamBudgetExhausted

import jira_server
from tests.db_oauth_test_helpers import seed_db_actor
from tests.oauth_test_helpers import set_up_db_oauth

REPO_ROOT = Path(__file__).resolve().parents[1]
VIEWER = 'acc-viewer'
SPRINT = '2026Q4'
FIELD = 'customfield_90001'
AVATAR_HOST = 'https://avatar-management--avatars.us-west-2.prod.public.atl-paas.net'


class FakeResponse:
    def __init__(self, status_code=200, payload=None, headers=None):
        self.status_code = status_code
        self._payload = payload if payload is not None else {}
        self.headers = headers or {}
        self.text = ''

    def json(self):
        return self._payload

    def close(self):
        return None


def person(name):
    return {'accountId': f'acc-{name}', 'displayName': name.title(),
            'avatarUrls': {'48x48': f'{AVATAR_HOST}/{name}.png'}}


def ticket(key, team, *, sprint=SPRINT, lead=None, owner=None, watchers=(), capacity=None, watch_count=None,
           summary=None):
    return {'key': key, 'summary': summary or f'Team info {sprint} - {team}', 'reporter': lead, 'assignee': owner,
            'watchers': list(watchers), 'capacity': capacity, 'watchCount': watch_count}


class FakeJira:
    """Emulates the enhanced search (fuzzy, paged), the issue read and the watchers list."""

    def __init__(self, tickets=(), viewer=VIEWER, page_size=200):
        self.tickets = list(tickets)
        self.viewer = viewer
        self.page_size = page_size
        self.calls = []
        self.search_hook = None  # (payload, index) -> FakeResponse | None
        self.get_hook = None  # (path, params) -> FakeResponse | None
        self.lock = threading.Lock()

    # -- search ------------------------------------------------------------------------------
    def _matches(self, item, jql):
        sprint = re.search(r'Team info ([^\\"]+)', jql).group(1).strip()
        names = [name for name in re.findall(r'summary ~ "\\"([^\\"]*)\\""', jql) if not name.startswith('Team info')]
        summary = item['summary'].casefold()
        if 'team info' not in summary or sprint.casefold() not in summary:
            return False
        if not any(name.casefold() in summary for name in names):
            return False
        if 'currentUser()' in jql:
            viewer = self.viewer
            return (viewer in item['watchers'] or (item['reporter'] or {}).get('accountId') == viewer
                    or (item['assignee'] or {}).get('accountId') == viewer)
        return True

    def _issue(self, item, fields):
        data = {'summary': item['summary']}
        if 'reporter' in fields:
            data['reporter'] = item['reporter']
        if 'assignee' in fields:
            data['assignee'] = item['assignee']
        if FIELD in fields:
            data[FIELD] = item['capacity']
        return {'key': item['key'], 'fields': data}

    def search(self, payload):
        with self.lock:
            index = len([call for call in self.calls if call[0] == 'search'])
            self.calls.append(('search', dict(payload)))
        if self.search_hook is not None:
            hooked = self.search_hook(payload, index)
            if hooked is not None:
                return hooked
        fields = payload['fields'] if isinstance(payload['fields'], list) else payload['fields'].split(',')
        found = [item for item in self.tickets if self._matches(item, payload['jql'])]
        start = int(str(payload.get('nextPageToken') or 'tok-0').split('-')[1])
        page = found[start:start + self.page_size]
        body = {'issues': [self._issue(item, fields) for item in page]}
        if start + self.page_size < len(found):
            body.update(isLast=False, nextPageToken=f'tok-{start + self.page_size}')
        else:
            body['isLast'] = True
        return FakeResponse(200, body)

    # -- issue and watchers -----------------------------------------------------------------
    def get(self, path, params=None):
        with self.lock:
            self.calls.append(('get', path, dict(params or {})))
        if self.get_hook is not None:
            hooked = self.get_hook(path, params or {})
            if hooked is not None:
                return hooked
        match = re.fullmatch(r'/rest/api/3/issue/([A-Z0-9_]+-[0-9]+)(/watchers)?', path)
        item = next((entry for entry in self.tickets if match and entry['key'] == match.group(1)), None)
        if item is None:
            return FakeResponse(404, {})
        count = item['watchCount'] if item['watchCount'] is not None else len(item['watchers'])
        if match.group(2):
            return FakeResponse(200, {'watchCount': count, 'isWatching': self.viewer in item['watchers'],
                                      'watchers': [person(acc.replace('acc-', '')) for acc in item['watchers']]})
        return FakeResponse(200, {'id': '100' + item['key'].split('-')[-1], 'key': item['key'], 'fields': {
            'project': {'key': item['key'].split('-')[0]}, 'summary': item['summary'],
            'reporter': item['reporter'], 'assignee': item['assignee'], FIELD: item['capacity'],
            'watches': {'watchCount': count, 'isWatching': self.viewer in item['watchers']}}})

    # -- raw HTTP session (route and transport tests) ---------------------------------------
    def http_get(self, url, params=None, headers=None, timeout=None, **_kwargs):
        with self.lock:
            self.calls.append(('http', url, timeout))
        path = urlsplit(url).path
        path = path[path.index('/rest/'):]
        if path.endswith('/search/jql'):
            payload = dict(params or {})
            payload['fields'] = str(payload.get('fields') or '').split(',')
            return self.search(payload)
        return self.get(path, params)

    def searches(self):
        return [call[1] for call in self.calls if call[0] == 'search']

    def gets(self):
        return [call for call in self.calls if call[0] == 'get']


class FakeHttpSession:
    def __init__(self, jira):
        self.jira = jira
        self.posts = []

    def get(self, url, **kwargs):
        return self.jira.http_get(url, **kwargs)

    def post(self, url, **kwargs):
        self.posts.append((url, kwargs.get('timeout')))
        return FakeResponse(200, {'access_token': 'synthetic-refreshed', 'refresh_token': 'synthetic-refresh-2',
                                  'expires_in': 3600})

    def request(self, *_args, **_kwargs):
        raise AssertionError('My Team read made a generic Jira request')


def db_context(account_id=VIEWER, workspace_id='ws-1', connection_id=None, token_version='1', auth_mode='atlassian_oauth'):
    return RequestAuthContext(
        auth_mode=auth_mode, user_id=f'user-{account_id}-{workspace_id}', stable_subject=account_id,
        atlassian_account_id=account_id, workspace_id=workspace_id,
        auth_connection_id=connection_id or str(uuid.uuid5(uuid.NAMESPACE_URL, f'{workspace_id}/{account_id}')),
        cloud_id='cloud-1', site_url='https://synthetic.example.test', token_version=token_version,
        account_status='active', is_admin=False,
    )


def source(identity='board:1', **overrides):
    return SimpleNamespace(sprint_identity=identity, source_mode=None, configuration_id=None,
                           configuration_revision=None, config_digest='d', source_digest=None,
                           from_quarter=None, through_quarter=None, **overrides)


def snapshot(rows, version='v1', **state):
    # A completed, fresh catalog by default (the Join write needs one; the reads ignore the extra fields).
    fresh = {'refresh_status': 'completed', 'next_refresh_at': datetime.now(timezone.utc) + timedelta(hours=12)}
    return SimpleNamespace(payload=rows, catalog_version=version, **{**fresh, **state})


ACTIVE_ROWS = [{'id': 11, 'name': '2026Q3', 'state': 'closed'}, {'id': 12, 'name': SPRINT, 'state': 'active'},
               {'id': 13, 'name': '2027Q1', 'state': 'future'}]


def groups_payload(team_ids, group_id='g1', revision=3):
    return {'groups': [{'id': group_id, 'name': 'Synthetic', 'teamIds': list(team_ids)}],
            'configRevision': revision}


CATALOG = {'t-alpha': {'name': 'Alpha'}, 't-beta': {'name': 'Beta'}, 't-gamma': {'name': 'Gamma'}}
CAPACITY = {'project': 'CAP', 'fieldId': FIELD, 'requiresResolution': False, 'configRevision': 1}


def make_scope(team_ids=('t-alpha', 't-beta', 't-gamma'), *, catalog=None, sprint_value=SPRINT, rows=None,
               sources=None, max_teams=12, context=None):
    snapshots = {'board:1': snapshot(ACTIVE_ROWS if rows is None else rows)}
    return service.resolve_scope(
        context or db_context(), 'g1', sprint_value, sources=[source()] if sources is None else sources,
        load_snapshot=lambda _ctx, config: snapshots[config.sprint_identity], max_teams=max_teams,
        groups=groups_payload(team_ids), team_catalog=CATALOG if catalog is None else catalog)


def budgeted(budget, fn):
    """Reserve one attempt per call, as the transport's session adapter does."""
    def call(*args, **kwargs):
        budget.reserve()
        return fn(*args, **kwargs)
    return call


def run_teams(jira, scope=None, *, capacity=None, budget=None, evidence=None, context=None, verify=None, pool=None):
    context = context or db_context()
    budget = budget or MyTeamBudget('teams')
    store = evidence or service.JoinEvidenceStore()
    return service.build_teams(
        context, scope or make_scope(context=context), jira_search=budgeted(budget, jira.search),
        verify_watching=verify or (lambda key: service.is_watching(jira.get(f'/rest/api/3/issue/{key}', {'fields': 'watches'}))),
        capacity_config=CAPACITY if capacity is None else capacity, budget=budget, evidence_store=store, pool=pool)


def row_for(payload, team_id):
    return next(row for row in payload['teams'] if row['catalogTeamId'] == team_id)


def standard_tickets():
    return [
        ticket('CAP-1', 'Alpha', lead=person('viewer'), owner=person('olga'), watchers=['acc-ann'], capacity=21),
        ticket('CAP-2', 'Beta', lead=person('bob'), owner=person('viewer'), watchers=['acc-ann'], capacity=13),
        ticket('CAP-3', 'Gamma', lead=person('gil'), owner=person('gus'), watchers=['acc-viewer'], capacity=8),
    ]


class MyTeamScopeTests(unittest.TestCase):
    def test_empty_team_list_fails_closed_never_sprint_wide(self):
        with self.assertRaises(service.MyTeamError) as caught:
            make_scope(())
        self.assertEqual((caught.exception.code, caught.exception.status), ('invalid_input', 400))
        jira = FakeJira()
        scope = make_scope(('t-x',), catalog={})  # no resolvable name: nothing is searched
        result = run_teams(jira, scope)
        self.assertEqual(jira.searches(), [])
        self.assertEqual(row_for(result.payload, 't-x')['state'], 'unresolved_name')

    def test_more_than_12_teams_is_scope_too_large_with_zero_reads(self):
        ids = [f't-{index}' for index in range(13)]
        with self.assertRaises(service.MyTeamError) as caught:
            make_scope(ids, catalog={team_id: {'name': team_id} for team_id in ids})
        self.assertEqual((caught.exception.code, caught.exception.status), ('scope_too_large', 422))

    def test_my_team_max_teams_is_the_injected_jira_server_constant(self):
        source_text = (REPO_ROOT / 'backend/services/my_team.py').read_text(encoding='utf8')
        self.assertNotIn('GROUPS_MAX_TEAMS', source_text)
        self.assertNotRegex(source_text, r'max_teams\s*=\s*\d')
        with self.assertRaises(service.MyTeamError) as caught:
            make_scope(max_teams=2)
        self.assertEqual(caught.exception.code, 'scope_too_large')
        routes_text = (REPO_ROOT / 'backend/routes/my_team_routes.py').read_text(encoding='utf8')
        self.assertIn("max_teams=bound['GROUPS_MAX_TEAMS']", routes_text)
        self.assertIn('bind_server_globals(bound)', routes_text)

    def test_service_imports_no_routes_module(self):
        for name in ('my_team.py', 'my_team_transport.py'):
            tree = ast.parse((REPO_ROOT / 'backend/services' / name).read_text(encoding='utf8'))
            modules = []
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    modules.extend(alias.name for alias in node.names)
                elif isinstance(node, ast.ImportFrom) and node.module:
                    modules.append(node.module)
            for module in modules:
                self.assertFalse(module.startswith('backend.routes'), (name, module))
                self.assertNotIn(module, ('jira_server', 'requests'), name)
                self.assertNotIn('work_structure_routes', module)
                self.assertNotIn('eng_board_measurement_runtime', module)
            self.assertIn('backend.services.capacity', modules) if name == 'my_team.py' else None

    def test_unknown_group_and_foreign_team_rejected(self):
        with self.assertRaises(service.MyTeamError) as caught:
            service.resolve_scope(db_context(), 'g-foreign', SPRINT, sources=[], load_snapshot=None, max_teams=12,
                                  groups=groups_payload(['t-alpha']), team_catalog=CATALOG)
        self.assertEqual(caught.exception.code, 'invalid_input')
        scope = make_scope()
        self.assertIsNone(scope.team('t-foreign'))
        for bad in ('12', '2026Q5', '2026q4', ''):
            with self.assertRaises(service.MyTeamError):
                service.resolve_scope(db_context(), 'g1', bad, sources=[], load_snapshot=None, max_teams=12,
                                      groups=groups_payload(['t-alpha']), team_catalog=CATALOG)


class MyTeamActiveSprintTests(unittest.TestCase):
    def test_roles_from_active_sprint_only_and_server_resolved(self):
        jira = FakeJira(standard_tickets() + [ticket('CAP-9', 'Alpha', sprint='2027Q1', lead=person('viewer'))])
        scope = make_scope(sprint_value='2027Q1')
        self.assertEqual((scope.active_sprint, scope.sprint_state), (SPRINT, 'future'))
        result = run_teams(jira, scope)
        searches = jira.searches()
        self.assertEqual(len(searches), 3)  # rendered, active and the role search
        role_jqls = [item['jql'] for item in searches if 'currentUser()' in item['jql']]
        self.assertEqual(len(role_jqls), 1)
        self.assertIn(f'Team info {SPRINT}', role_jqls[0])
        self.assertEqual(row_for(result.payload, 't-alpha')['role'], 'team_lead')  # from the active ticket CAP-1
        self.assertEqual(row_for(result.payload, 't-alpha')['candidates'], [{'ticketKey': 'CAP-9', 'capacity': None}])
        same = FakeJira(standard_tickets())
        run_teams(same)
        self.assertEqual(len(same.searches()), 2)

    def test_active_sprint_reduction_dedupes_across_sources(self):
        snapshots = {'a': snapshot(ACTIVE_ROWS), 'b': snapshot([{'id': 99, 'name': SPRINT, 'state': 'active'}])}
        name, reason, _digest = service.resolve_active_sprint(
            db_context(), [source('a'), source('b')], lambda _ctx, config: snapshots[config.sprint_identity])
        self.assertEqual((name, reason), (SPRINT, None))

    def test_ambiguous_active_sprint_is_typed_not_guessed(self):
        snapshots = {'a': snapshot(ACTIVE_ROWS), 'b': snapshot([{'id': 99, 'name': '2027Q1', 'state': 'active'}])}
        name, reason, _digest = service.resolve_active_sprint(
            db_context(), [source('a'), source('b')], lambda _ctx, config: snapshots[config.sprint_identity])
        self.assertEqual((name, reason), (None, 'ambiguous_active_sprint'))

    def test_catalog_pending_is_a_200_with_reason_not_503(self):
        scope = service.resolve_scope(
            db_context(), 'g1', SPRINT, sources=[source()], load_snapshot=lambda *_: snapshot(None), max_teams=12,
            groups=groups_payload(['t-alpha']), team_catalog=CATALOG)
        self.assertEqual((scope.sprint_state, scope.sprint_state_reason), ('unavailable', 'catalog_pending'))
        result = run_teams(FakeJira(standard_tickets()), scope)
        self.assertEqual(result.payload['sprintState'], 'unavailable')
        self.assertEqual(result.payload['sprintStateReason'], 'catalog_pending')
        self.assertFalse(result.payload['rolesComplete'])
        self.assertEqual(row_for(result.payload, 't-alpha')['joinRefusal'], 'sprint_state_unavailable')

    def test_board_not_configured_is_sprint_unavailable(self):
        for sources in ([], [source(None)]):
            name, reason, _digest = service.resolve_active_sprint(db_context(), sources, lambda *_: None)
            self.assertEqual((name, reason), (None, 'board_not_configured'))
        name, reason, _ = service.resolve_active_sprint(
            db_context(), [source()], lambda *_: snapshot([{'id': 1, 'name': '2026Q1', 'state': 'closed'}]))
        self.assertEqual(reason, 'no_active_sprint')


class MyTeamCandidateTests(unittest.TestCase):
    def test_role_jql_has_reporter_assignee_watcher_clause(self):
        jql = service.candidate_jql('CAP', SPRINT, ['Alpha'], role=True)
        self.assertIn('(reporter = currentUser() OR assignee = currentUser() OR watcher = currentUser())', jql)
        self.assertNotIn('currentUser()', service.candidate_jql('CAP', SPRINT, ['Alpha']))

    def test_only_department_teams_are_searched(self):
        jira = FakeJira(standard_tickets() + [ticket('CAP-7', 'Delta')])
        run_teams(jira, make_scope(('t-alpha', 't-beta')))
        for payload in jira.searches():
            self.assertIn('Alpha', payload['jql'])
            self.assertNotIn('Gamma', payload['jql'])
            self.assertNotIn('Delta', payload['jql'])
            self.assertIn('project = "CAP"', payload['jql'])

    def test_every_department_team_is_returned_with_null_role(self):
        jira = FakeJira([ticket('CAP-1', 'Alpha', lead=person('ann'))], viewer='acc-nobody')
        result = run_teams(jira, context=db_context('acc-nobody'))
        self.assertEqual(sorted(row['catalogTeamId'] for row in result.payload['teams']), ['t-alpha', 't-beta', 't-gamma'])
        self.assertTrue(all(row['role'] is None for row in result.payload['teams']))
        self.assertTrue(result.payload['rolesComplete'])
        self.assertEqual(row_for(result.payload, 't-beta')['state'], 'missing_ticket')

    def test_team_lead_delivery_owner_member_and_precedence(self):
        tickets = standard_tickets()
        tickets[0]['owner'] = person('viewer')  # lead and owner on Alpha: lead wins
        tickets[0]['watchers'].append(VIEWER)
        result = run_teams(FakeJira(tickets))
        self.assertEqual(row_for(result.payload, 't-alpha')['role'], 'team_lead')
        self.assertEqual(row_for(result.payload, 't-beta')['role'], 'delivery_owner')
        self.assertEqual(row_for(result.payload, 't-gamma')['role'], 'member')

    def test_duplicate_lists_all_candidates_and_uses_none(self):
        tickets = standard_tickets() + [ticket('CAP-4', 'Alpha', capacity=5)]
        result = run_teams(FakeJira(tickets))
        row = row_for(result.payload, 't-alpha')
        self.assertEqual(row['state'], 'duplicate')
        self.assertEqual([item['ticketKey'] for item in row['candidates']], ['CAP-1', 'CAP-4'])
        self.assertEqual((row['joinEligible'], row['joinRefusal']), (False, 'already_has_role'))

    def test_combined_team_ticket_matches_each_comma_part(self):
        tickets = [ticket('CAP-5', 'Alpha, Beta', lead=person('ann'))]
        result = run_teams(FakeJira(tickets, viewer='acc-z'), context=db_context('acc-z'))
        for team_id in ('t-alpha', 't-beta'):
            row = row_for(result.payload, team_id)
            self.assertEqual((row['state'], row['candidates'][0]['ticketKey']), ('ok', 'CAP-5'))
            self.assertFalse(row['scenarioSizeCounted'])

    def test_unmatched_suffix_is_never_guessed(self):
        tickets = [ticket('CAP-6', 'Alphabet Soup'), ticket('CAP-7', 'Alpha team')]
        result = run_teams(FakeJira(tickets))
        self.assertEqual(row_for(result.payload, 't-alpha')['state'], 'missing_ticket')

    def test_fuzzy_summary_hits_discarded_by_regex(self):
        tickets = [ticket('CAP-8', 'Alpha', summary=f'Notes about Team info {SPRINT} - Alpha'),
                   ticket('CAP-9', 'Alpha', summary=f'Team info 2026Q44 - Alpha')]
        result = run_teams(FakeJira(tickets))
        self.assertEqual(row_for(result.payload, 't-alpha')['candidates'], [])

    def test_name_collision_and_comma_team_are_unresolved_name(self):
        catalog = {'t-a': {'name': 'Product - Alpha'}, 't-b': {'name': 'Tech - Alpha'}, 't-c': {'name': 'One, Two'},
                   't-d': {'name': 'Delta'}}
        scope = make_scope(('t-a', 't-b', 't-c', 't-d'), catalog=catalog)
        jira = FakeJira([ticket('CAP-1', 'Alpha'), ticket('CAP-2', 'Delta')])
        result = run_teams(jira, scope)
        for team_id in ('t-a', 't-b', 't-c'):
            row = row_for(result.payload, team_id)
            self.assertEqual((row['state'], row['candidates'], row['role'], row['joinEligible']),
                             ('unresolved_name', [], None, False))
        self.assertEqual(row_for(result.payload, 't-d')['state'], 'ok')
        self.assertFalse(result.payload['rolesComplete'])  # the uncovered Teams prove no negative
        for payload in jira.searches():
            self.assertNotIn('One', payload['jql'])

    def test_normalization_collision_two_teams_one_key(self):
        scope = make_scope(('t-a', 't-b'), catalog={'t-a': {'name': 'R&D Alpha'}, 't-b': {'name': 'alpha'}})
        self.assertTrue(all(team.unresolved for team in scope.teams))

    def test_teams_sort_by_casefold_name_then_id(self):
        catalog = {'t-2': {'name': 'beta'}, 't-1': {'name': 'Beta 2'}, 't-3': {'name': 'alpha'}, 't-0': {'name': 'Gamma'}}
        result = run_teams(FakeJira([]), make_scope(('t-2', 't-1', 't-3', 't-0'), catalog=catalog))
        self.assertEqual([row['catalogTeamId'] for row in result.payload['teams']], ['t-3', 't-2', 't-1', 't-0'])

    def test_adaptive_chunking_long_and_non_ascii_names_stay_under_budget(self):
        names = [f'{"Ж" * 90} {index}' for index in range(12)]
        fields = service.candidate_fields(FIELD)
        chunks, over = service.plan_chunks('CAP', SPRINT, names, fields)
        self.assertEqual(over, [])
        self.assertGreater(len(chunks), 1)
        self.assertEqual([name for chunk in chunks for name in chunk], names)
        for chunk in chunks:
            self.assertLessEqual(len(chunk), 20)
            self.assertLessEqual(paged_search_bytes(service.candidate_jql('CAP', SPRINT, chunk, role=True), fields),
                                 MAX_ENCODED_REQUEST_BYTES)

    def test_single_name_over_budget_is_unresolved_name(self):
        catalog = {'t-long': {'name': 'Ж' * 900}, 't-alpha': {'name': 'Alpha'}}
        jira = FakeJira([ticket('CAP-1', 'Alpha')])
        result = run_teams(jira, make_scope(('t-long', 't-alpha'), catalog=catalog))
        self.assertEqual(row_for(result.payload, 't-long')['state'], 'unresolved_name')
        self.assertEqual(row_for(result.payload, 't-alpha')['state'], 'ok')
        self.assertFalse(result.payload['rolesComplete'])

    def test_capacity_first_page_400_is_capacity_unavailable_not_missing(self):
        jira = FakeJira(standard_tickets())
        jira.search_hook = lambda payload, _i: FakeResponse(400, {}) if 'currentUser()' not in payload['jql'] else None
        result = run_teams(jira)
        self.assertEqual(result.payload['capacityState'], 'capacity_unavailable')
        self.assertEqual(result.payload['status'], 'unavailable')
        self.assertFalse(result.payload['capacityProjectVisible'])
        self.assertNotIn('missing_ticket', [row['state'] for row in result.payload['teams']])

    def test_capacity_5xx_is_failed_not_missing(self):
        jira = FakeJira(standard_tickets())
        jira.search_hook = lambda payload, _i: FakeResponse(503, {}) if 'currentUser()' not in payload['jql'] else None
        result = run_teams(jira)
        self.assertEqual(result.payload['capacityState'], 'failed')
        self.assertEqual(result.payload['status'], 'partial')
        self.assertEqual({row['state'] for row in result.payload['teams']}, {'incomplete'})
        self.assertTrue(all(not row['joinEligible'] for row in result.payload['teams']))

    def test_capacity_write_flag_follows_the_verified_config_only(self):
        for config, expected in ((CAPACITY, False), ({**CAPACITY, 'mutationEnabled': True}, True),
                                 ({**CAPACITY, 'mutationEnabled': 'yes'}, False),
                                 ({**CAPACITY, 'mutationEnabled': True, 'requiresResolution': True}, False)):
            result = run_teams(FakeJira(standard_tickets()), capacity=config)
            self.assertIs(result.payload['capacityMutationEnabled'], expected, config)

    def test_field_missing_still_returns_tickets_and_roster(self):
        capacity = {**CAPACITY, 'fieldId': ''}
        jira = FakeJira(standard_tickets())
        result = run_teams(jira, capacity=capacity)
        self.assertEqual(result.payload['capacityState'], 'field_missing')
        self.assertEqual(row_for(result.payload, 't-alpha')['candidates'], [{'ticketKey': 'CAP-1', 'capacity': None}])
        roster = service.fetch_roster(result.candidate_set.candidates['t-alpha'][0], jira_get=jira.get,
                                      viewer_account_id=VIEWER, capacity_field_id=None)
        self.assertEqual(roster.roster_status, 'ok')
        for payload in jira.searches():
            self.assertNotIn(FIELD, payload['fields'])

    def test_not_configured_and_requires_resolution_states(self):
        for capacity, reason in (({**CAPACITY, 'requiresResolution': True}, 'requires_resolution'),
                                 ({**CAPACITY, 'project': ''}, 'empty_project')):
            jira = FakeJira(standard_tickets())
            result = run_teams(jira, capacity=capacity)
            self.assertEqual((result.payload['capacityState'], result.payload['capacityConfigReason']),
                             ('not_configured', reason))
            self.assertEqual((result.payload['status'], result.payload['enabled']), ('unavailable', False))
            self.assertEqual(jira.searches(), [])

    def test_page_limit_returns_truncated_not_error(self):
        tickets = [ticket(f'CAP-{index}', 'Alpha') for index in range(1, 30)]
        jira = FakeJira(tickets, page_size=2)
        result = run_teams(jira)
        self.assertTrue(result.payload['truncated'])
        self.assertFalse(result.payload['ticketsComplete'])
        self.assertEqual(row_for(result.payload, 't-alpha')['state'], 'incomplete')
        self.assertEqual(result.payload['status'], 'partial')

    def test_repeated_page_token_and_byte_budget_mark_incomplete(self):
        repeated = service.search_chunk(lambda _p: FakeResponse(200, {'issues': [], 'isLast': False,
                                                                       'nextPageToken': 'same'}), 'jql', ['summary'])
        self.assertEqual((repeated.complete, repeated.reason), (False, 'token'))
        huge = service.search_chunk(lambda _p: FakeResponse(200, {'issues': [], 'isLast': False,
                                                                   'nextPageToken': 'x' * 8000}), 'jql', ['summary'])
        self.assertEqual((huge.complete, huge.reason, huge.truncated), (False, 'byte_budget', True))

    def test_continuation_token_size_checked_on_the_real_second_page(self):
        sent = []

        def search(payload):
            sent.append(payload)
            return FakeResponse(200, {'issues': [], 'isLast': False, 'nextPageToken': 't' * 6990})

        result = service.search_chunk(search, 'project = "CAP"', ['summary'])
        self.assertEqual(len(sent), 1)  # the second page would exceed the budget with the real token
        self.assertEqual(result.reason, 'byte_budget')

    def test_scenario_size_counted_only_for_a_single_team_ticket(self):
        tickets = [ticket('CAP-1', 'Alpha'), ticket('CAP-2', 'Beta, Gamma')]
        result = run_teams(FakeJira(tickets, viewer='acc-z'), context=db_context('acc-z'))
        self.assertTrue(row_for(result.payload, 't-alpha')['scenarioSizeCounted'])
        self.assertFalse(row_for(result.payload, 't-beta')['scenarioSizeCounted'])
        self.assertFalse(row_for(result.payload, 't-gamma')['scenarioSizeCounted'])


class MyTeamRoleCompletenessTests(unittest.TestCase):
    def test_negative_role_requires_both_searches_complete(self):
        jira = FakeJira(standard_tickets(), viewer='acc-nobody')
        jira.search_hook = lambda payload, _i: FakeResponse(503, {}) if 'currentUser()' in payload['jql'] else None
        result = run_teams(jira, context=db_context('acc-nobody'))
        self.assertTrue(result.payload['ticketsComplete'])
        self.assertFalse(result.payload['rolesComplete'])
        self.assertEqual(result.payload['rolesReason'], 'incomplete')
        self.assertEqual(row_for(result.payload, 't-alpha')['joinRefusal'], 'roles_incomplete')

    def test_unresolved_or_incomplete_team_makes_roles_complete_false_while_a_positive_role_stays_visible(self):
        catalog = {**CATALOG, 't-x': {'name': ''}}
        result = run_teams(FakeJira(standard_tickets()), make_scope(('t-alpha', 't-x'), catalog=catalog))
        self.assertEqual(row_for(result.payload, 't-alpha')['role'], 'team_lead')
        self.assertFalse(result.payload['rolesComplete'])
        self.assertEqual(result.payload['rolesReason'], 'incomplete')

    def test_one_failed_chunk_marks_only_its_own_teams_incomplete(self):
        names = [f'Team {"Ж" * 90} {index}' for index in range(12)]
        catalog = {f't-{index}': {'name': name} for index, name in enumerate(names)}
        scope = make_scope(tuple(catalog), catalog=catalog)
        chunks, _over = service.plan_chunks('CAP', SPRINT, [team.key for team in scope.teams],
                                            service.candidate_fields(FIELD))
        self.assertEqual(len(chunks), 2)
        failing = set(chunks[1])
        jira = FakeJira([ticket(f'CAP-{index + 1}', name) for index, name in enumerate(names)])
        jira.search_hook = (lambda payload, _i: FakeResponse(503, {})
                            if 'currentUser()' not in payload['jql'] and chunks[1][0] in payload['jql'] else None)
        result = run_teams(jira, scope)
        self.assertEqual((result.payload['capacityState'], result.payload['status'], result.payload['ticketsComplete']),
                         ('failed', 'partial', False))
        states = {team.key: row_for(result.payload, team.team_id)['state'] for team in scope.teams}
        self.assertEqual({key for key, state in states.items() if state == 'incomplete'}, failing)
        self.assertEqual({state for key, state in states.items() if key not in failing}, {'ok'})

    def test_role_search_non_429_4xx_is_a_200_roles_incomplete_rejected_never_a_502(self):
        names = [f'Team {"Ж" * 90} {index}' for index in range(12)]
        catalog = {f't-{index}': {'name': name} for index, name in enumerate(names)}
        for status in (400, 403, 404):
            jira = FakeJira([ticket('CAP-1', names[0], lead=person('viewer'))])
            jira.search_hook = (lambda payload, _i, status=status:
                                FakeResponse(status, {}) if 'currentUser()' in payload['jql'] else None)
            scope = make_scope(tuple(catalog), catalog=catalog)
            serial = ThreadPoolExecutor(max_workers=1)  # serialized: the first rejection stops the rest
            self.addCleanup(serial.shutdown)
            result = run_teams(jira, scope, budget=MyTeamBudget('teams'), pool=serial)
            role_calls = [item for item in jira.searches() if 'currentUser()' in item['jql']]
            chunks, _over = service.plan_chunks('CAP', SPRINT, names, service.candidate_fields(FIELD))
            self.assertGreater(len(chunks), 1)
            self.assertEqual(len(role_calls), 1)  # one rejected chunk, not retried; no other role chunk sent
            self.assertEqual((result.payload['status'], result.payload['rolesComplete'], result.payload['rolesReason']),
                             ('partial', False, 'rejected'))
            self.assertFalse(result.payload['truncated'])
            self.assertTrue(all(row['role'] is None for row in result.payload['teams']))
            self.assertTrue(result.payload['ticketsComplete'])

    def test_roles_reason_is_null_exactly_when_roles_complete_and_incomplete_for_5xx_budget_and_uncovered_team(self):
        ok = run_teams(FakeJira(standard_tickets()))
        self.assertEqual((ok.payload['rolesComplete'], ok.payload['rolesReason']), (True, None))
        jira = FakeJira(standard_tickets())
        jira.search_hook = lambda payload, _i: FakeResponse(502, {}) if 'currentUser()' in payload['jql'] else None
        self.assertEqual(run_teams(jira).payload['rolesReason'], 'incomplete')
        clock = [0.0]
        budget = MyTeamBudget('teams', clock=lambda: clock[0])
        budget.attempts = budget.limit - budget.reserved - 1  # one attempt left: the role search cannot run
        result = run_teams(FakeJira(standard_tickets()), budget=budget)
        self.assertEqual((result.payload['rolesComplete'], result.payload['rolesReason']), (False, 'incomplete'))
        uncovered = run_teams(FakeJira(standard_tickets()),
                              make_scope(('t-alpha', 't-x'), catalog={**CATALOG, 't-x': {'name': ''}}))
        self.assertEqual(uncovered.payload['rolesReason'], 'incomplete')


class MyTeamJoinEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.clock = [0.0]
        self.store = service.JoinEvidenceStore(clock=lambda: self.clock[0])
        self.context = db_context('acc-joiner')
        self.tickets = standard_tickets()  # the joiner holds no role in the search yet

    def record(self, context=None, group='g1'):
        self.store.record(context or self.context, group, team_id='t-beta', ticket_key='CAP-2',
                          sprint_value=SPRINT, status='confirmed')

    def teams(self, jira, verify=None, context=None):
        context = context or self.context
        return run_teams(jira, make_scope(context=context), evidence=self.store, context=context, verify=verify)

    def test_join_evidence_overlays_a_member_role_when_the_search_is_stale(self):
        self.record()
        jira = FakeJira(self.tickets, viewer='acc-joiner')
        result = self.teams(jira, verify=lambda _key: True)
        self.assertEqual(row_for(result.payload, 't-beta')['role'], 'member')
        self.assertEqual(row_for(result.payload, 't-alpha')['joinRefusal'], 'already_has_role')

    def test_evidence_is_dropped_when_the_search_returns_the_ticket_or_isWatching_is_false_or_the_ttl_passes(self):
        self.record()
        caught_up = [dict(item) for item in self.tickets]
        caught_up[1]['watchers'] = ['acc-joiner']
        result = self.teams(FakeJira(caught_up, viewer='acc-joiner'), verify=lambda _key: self.fail('read spent'))
        self.assertEqual(row_for(result.payload, 't-beta')['role'], 'member')
        self.assertIsNone(self.store.get(self.context, 'g1'))
        self.record()
        result = self.teams(FakeJira(self.tickets, viewer='acc-joiner'), verify=lambda _key: False)
        self.assertIsNone(row_for(result.payload, 't-beta')['role'])
        self.assertIsNone(self.store.get(self.context, 'g1'))
        self.record()
        self.clock[0] = service.JOIN_EVIDENCE_TTL_SECONDS + 1
        self.assertIsNone(self.store.get(self.context, 'g1'))

    def test_evidence_is_isolated_per_user_group_and_workspace(self):
        self.record()
        self.assertIsNone(self.store.get(db_context('acc-other'), 'g1'))
        self.assertIsNone(self.store.get(self.context, 'g2'))
        self.assertIsNone(self.store.get(db_context('acc-joiner', workspace_id='ws-2'), 'g1'))
        other = db_context('acc-other')
        result = self.teams(FakeJira(self.tickets, viewer='acc-other'), verify=lambda _key: True, context=other)
        self.assertIsNone(row_for(result.payload, 't-beta')['role'])

    def test_a_failed_isWatching_read_in_teams_keeps_the_evidence_and_only_a_definite_false_drops_it(self):
        def raise_exhausted(_key):
            raise MyTeamBudgetExhausted('attempts')

        def raise_error(_key):
            raise TimeoutError('slow')

        for verify in (lambda _key: None, raise_exhausted, raise_error):
            self.record()
            result = self.teams(FakeJira(self.tickets, viewer='acc-joiner'), verify=verify)
            self.assertEqual(row_for(result.payload, 't-beta')['role'], 'member')
            self.assertIsNotNone(self.store.get(self.context, 'g1'))
        jira = FakeJira(self.tickets, viewer='acc-joiner')
        jira.get_hook = lambda path, params: FakeResponse(503, {})
        result = self.teams(jira, verify=lambda key: service.is_watching(jira.get(f'/rest/api/3/issue/{key}', {})))
        self.assertEqual(row_for(result.payload, 't-beta')['role'], 'member')
        # A failed read changes nothing in the envelope: the evidence still counts as a role.
        self.assertEqual((result.payload['status'], result.payload['rolesComplete'], result.payload['rolesReason'],
                          result.payload['ticketsComplete'], result.payload['truncated']),
                         ('ok', True, None, True, False))
        self.assertEqual({row['joinRefusal'] for row in result.payload['teams']}, {'already_has_role'})
        self.assertIsNotNone(self.store.get(self.context, 'g1'))
        result = self.teams(FakeJira(self.tickets, viewer='acc-joiner'), verify=lambda _key: False)
        self.assertIsNone(self.store.get(self.context, 'g1'))

    def test_teams_spends_exactly_the_reserved_attempt_on_the_evidence_read(self):
        self.record()
        budget = MyTeamBudget('teams')
        budget.attempts = budget.limit - budget.reserved  # every ordinary attempt is spent
        reserved = []

        def verify(key):
            reserved.append(budget.reserve(use_reserve=True))
            return True

        result = run_teams(FakeJira(self.tickets, viewer='acc-joiner'), make_scope(context=self.context),
                           budget=budget, evidence=self.store, context=self.context, verify=verify)
        self.assertEqual(reserved, [budget.limit])
        self.assertEqual(result.payload['status'], 'partial')


class MyTeamRosterServiceTests(unittest.TestCase):
    def roster(self, item, **jira_kwargs):
        jira = FakeJira([item], **jira_kwargs)
        candidate = {'ticketKey': item['key'], 'capacity': item['capacity']}
        return jira, service.fetch_roster(candidate, jira_get=jira.get, viewer_account_id=VIEWER,
                                          capacity_field_id=FIELD)

    def test_missing_lead_and_delivery_owner_states(self):
        _jira, result = self.roster(ticket('CAP-1', 'Alpha', watchers=['acc-ann']))
        self.assertIsNone(result.lead)
        self.assertIsNone(result.delivery_owner)
        self.assertEqual(result.roster_status, 'ok')
        self.assertEqual([item['accountId'] for item in result.people], ['acc-ann'])

    def test_avatar_url_allowlist_drops_foreign_hosts(self):
        lead = {'accountId': 'acc-x', 'displayName': 'X', 'avatarUrls': {'48x48': 'https://evil.example/x.png'}}
        _jira, result = self.roster(ticket('CAP-1', 'Alpha', lead=lead, owner=person('olga')))
        self.assertIsNone(result.lead['avatarUrl'])
        self.assertTrue(result.delivery_owner['avatarUrl'].startswith(AVATAR_HOST))

    def test_viewer_account_id_only_own(self):
        _jira, result = self.roster(ticket('CAP-1', 'Alpha', lead=person('ann'), watchers=['acc-bob']))
        roles = {item['accountId']: item['roles'] for item in result.people}
        self.assertEqual(roles, {'acc-ann': ['team_lead'], 'acc-bob': ['member']})



# ---------------------------------------------------------------------------------------------
# Route base shared by the route and transport suites: a real persisted DB-OAuth context (the
# cache-partition predicate is never patched), a fake raw HTTP session behind the real Jira
# dispatchers, and synthetic route inputs.


def persisted_context(account_id=VIEWER, cloud_id='cloud-1', token_data=None):
    with db_engine.session_scope() as db:
        actor = seed_db_actor(db, workspace={'cloud_id': cloud_id, 'site_url': f'https://{cloud_id}.example.test'},
                              account_identity={'account_id': account_id, 'display_name': 'Synthetic'},
                              token_data=token_data)
        db.get(models.AuthConnection, actor.connection_id).scope_provenance = 'provider'
    invalidate_auth_status_cache()
    return resolve_db_request_auth_context(actor.session_payload)


def raise_forbidden(*_args, **_kwargs):
    raise AssertionError('forbidden Jira path reached')


class MyTeamRouteCase(unittest.TestCase):
    def patch(self, target, name, value):
        patcher = patch.object(target, name, value)
        patcher.start()
        self.addCleanup(patcher.stop)

    def setUp(self):
        jira_server.app.config['TESTING'] = True
        jira_server.app.secret_key = 'test-secret'
        set_up_db_oauth(self)
        self.patch(jira_server, 'JIRA_URL', jira_server.JIRA_URL)
        self.client = jira_server.app.test_client()
        self.now = [1000.0]
        service.CANDIDATE_CACHE.clear()
        service.JOIN_EVIDENCE.clear()
        self.addCleanup(service.CANDIDATE_CACHE.clear)
        self.addCleanup(service.JOIN_EVIDENCE.clear)
        self.patch(my_team_routes, 'TEAMS_LIMITER', EpicRefreshLimiter(8.0, clock=lambda: self.now[0]))
        self.patch(my_team_routes, 'ROSTER_LIMITER', EpicRefreshLimiter(8.0, clock=lambda: self.now[0]))
        self.patch(my_team_routes, 'COLD_BUILDS', threading.BoundedSemaphore(8))
        self.jira = FakeJira(standard_tickets())
        self.http = FakeHttpSession(self.jira)
        self.patch(jira_server, 'HTTP_SESSION', self.http)
        self.patch(jira_server, 'current_jira_request', raise_forbidden)
        self.patch(jira_server, 'build_jira_headers', raise_forbidden)
        self.inputs = my_team_routes.Inputs(groups_payload(['t-alpha', 't-beta', 't-gamma']), [source()],
                                            dict(CATALOG), {}, dict(CAPACITY))
        self.patch(my_team_routes, 'load_inputs', lambda _context: self.inputs)
        self.snapshots = {'board:1': snapshot(ACTIVE_ROWS)}
        self.patch(my_team_routes, 'snapshot_loader', lambda _context, config: self.snapshots[config.sprint_identity])
        self.context = self.sign_in(VIEWER)
        # Registered last, so it runs first: a terminal 429 or a deadline answers after a bounded drain while workers already on
        # the wire finish later, and under load they still hold a database connection when the fixture's drain begins.
        self.addCleanup(self.wait_for_my_team_workers)

    def wait_for_my_team_workers(self, seconds=30):
        """Block until every worker of the shared My Team pool is idle (a barrier only all four idle workers can pass)."""
        size = service.MY_TEAM_EXECUTOR._max_workers
        barrier = threading.Barrier(size + 1)
        for _ in range(size):
            service.MY_TEAM_EXECUTOR.submit(barrier.wait, seconds)
        try:
            barrier.wait(seconds)
        except threading.BrokenBarrierError:
            self.fail('My Team workers did not finish before fixture cleanup.')

    def sign_in(self, account_id, cloud_id='cloud-1'):
        context = persisted_context(account_id, cloud_id)
        jira_server.JIRA_URL = context.site_url
        with self.client.session_transaction() as cookie:
            cookie['db_oauth_session'] = {'db_browser_session_id': context.browser_session_id}
        self.jira.viewer = account_id
        return context

    def teams(self, **params):
        return self.client.get('/api/my-team/teams', query_string={'group': 'g1', 'sprint': SPRINT, **params})

    def roster(self, team='t-alpha', **params):
        return self.client.get('/api/my-team/roster',
                               query_string={'group': 'g1', 'sprint': SPRINT, 'team': team, **params})

    def assert_error(self, response, status, code):
        self.assertEqual(response.status_code, status, response.get_data(as_text=True))
        self.assertEqual(response.get_json()['error'], code)
        self.assertEqual(response.headers['Cache-Control'], 'no-store')

    def http_calls(self):
        return [call for call in self.jira.calls if call[0] == 'http']


class MyTeamScopeRouteTests(MyTeamRouteCase):
    def test_candidate_pick_accepts_listed_key_rejects_foreign_key(self):
        self.jira.tickets.append(ticket('CAP-4', 'Alpha'))
        self.assertEqual(self.teams().status_code, 200)
        picked = self.roster(ticket='CAP-4')
        self.assertEqual(picked.status_code, 200, picked.get_data(as_text=True))
        self.assertEqual(picked.get_json()['ticketKey'], 'CAP-4')
        before = len(self.http_calls())
        for foreign in ('CAP-2', 'OTHER-1', 'cap-4', 'CAP-4 OR 1'):
            self.assert_error(self.roster(ticket=foreign), 400, 'invalid_input')
        self.assertEqual(len(self.http_calls()), before)

    def test_config_storage_error_is_503_not_default(self):
        from backend.config.repository import ConfigStorageError

        def broken(_context):
            raise ConfigStorageError('storage down')

        self.patch(my_team_routes, 'load_inputs', broken)
        for response in (self.teams(), self.roster()):
            self.assert_error(response, 503, 'config_storage_unavailable')
        self.assertEqual(self.http_calls(), [])

    def test_group_read_never_creates_a_row(self):
        self.patch(my_team_routes, 'load_inputs', REAL_LOAD_INPUTS)
        from backend.services import shared_group_config
        with patch.object(shared_group_config, 'ensure_workspace_group_config', raise_forbidden):
            first = self.teams()
            second = self.roster()
        for response in (first, second):
            self.assert_error(response, 400, 'invalid_input')
        with db_engine.session_scope() as db:
            self.assertEqual(db.query(models.WorkspaceGroupConfig).count(), 0)
        self.assertEqual(self.http_calls(), [])

    def test_unpromoted_workspace_uses_effective_catalog_fallback(self):
        effective = source('board:fallback')
        calls = []

        class Session:
            def __enter__(self):
                return 'session'

            def __exit__(self, *_exc):
                return False

        from backend.services import shared_group_config
        with patch.object(my_team_routes.db_engine, 'session_scope', lambda *a, **k: Session()), \
                patch.object(shared_group_config, 'current_shared_groups_config',
                             lambda session, context: groups_payload(['t-alpha'])), \
                patch.object(jira_server, 'resolve_request_catalog_sources', lambda session, context: None), \
                patch.object(jira_server, 'resolve_request_effective_catalog_config',
                             lambda session, context: calls.append(session) or effective), \
                patch.object(my_team_routes, 'load_workspace_team_catalog',
                             lambda context: {'catalog': {'t-alpha': {'name': 'Alpha'}}, 'meta': {}}), \
                patch.object(jira_server, 'load_request_capacity_config', lambda context: dict(CAPACITY)):
            loaded = REAL_LOAD_INPUTS(self.context)
        self.assertEqual(calls, ['session'])
        self.assertEqual(loaded.sources, [effective])
        self.assertEqual(loaded.catalog, {'t-alpha': {'id': 't-alpha', 'name': 'Alpha'}})


REAL_LOAD_INPUTS = my_team_routes.load_inputs


if __name__ == '__main__':
    unittest.main()


class CapacityReadableTests(unittest.TestCase):
    def test_blank_is_readable_a_malformed_value_is_not(self):
        from backend.services import my_team
        self.assertTrue(my_team._capacity_readable(None))
        self.assertTrue(my_team._capacity_readable(8))
        self.assertFalse(my_team._capacity_readable('not a number'))
        self.assertFalse(my_team._capacity_readable(-1))

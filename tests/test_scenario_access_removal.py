"""Scenario Planner has no access switch (D6): every signed-in workspace member reaches it.

Replaces the retired admin-lock tests. Authentication and CSRF stay; ``scenario_locked`` and the
``/api/scenario-access/config`` routes are gone, and a legacy stored ``scenarioPlanner`` key is
tolerated on read and dropped by the next section write.
"""
import unittest
from copy import deepcopy
from unittest.mock import Mock, patch

import jira_server
from backend.config.shared_config import (
    ADMIN_CONFIG_SECTIONS,
    LEGACY_EXCLUDED_TOP_LEVEL_SECTIONS,
    PRIVATE_FORBIDDEN_TOP_LEVEL_SECTIONS,
    normalize_workspace_admin_payload,
    sanitize_private_view_payload,
    validate_private_view_ownership,
)
from backend.config.view_validation import ViewPayloadValidationError
from backend.db import models
from backend.routes import dev_routes
from backend.routes import work_structure_routes as work_routes
from backend.services import workspace_dashboard_config as workspace_config
from tests.test_work_structure_routes import XRW, WorkStructureRouteBase

LEGACY_SWITCH = {'enabledForEveryone': True}


def error_of(response):
    body = response.get_json() or {}
    return response.status_code, body.get('error')


class ScenarioWithoutSwitchBase(WorkStructureRouteBase):
    def setUp(self):
        super().setUp()
        self.promoted_seed()
        self.stack.enter_context(patch.object(jira_server, 'resolve_request_catalog_sources', return_value=[Mock()]))
        self.stack.enter_context(patch.object(
            work_routes, 'admit_sprint_source',
            return_value=(Mock(configuration_id='legacy'), {'id': 11, 'name': '2026Q4'})))
        self.queries = []
        self.stack.enter_context(patch.object(
            jira_server, 'fetch_issues_by_jql', side_effect=lambda jql, *a, **k: self.queries.append(jql) or []))
        self.stack.enter_context(patch.object(jira_server, 'collect_dependencies', return_value={}))

    def run_scenario(self, client, headers=None):
        return client.post('/api/scenario', json={'filters': {'sprint': '11'}},
                           headers=self.headers(client) if headers is None else headers)

    def save_draft(self, client):
        return client.post('/api/scenario/drafts', json={
            'scope_key': 'k1', 'name': 'Draft', 'overrides': {}, 'baseDraftRevision': None,
            'scope': {'groupId': 'g1', 'groupName': 'Group', 'sprintId': '11', 'sprintName': '2026Q4'}},
            headers=self.headers(client))


class MemberAccessTests(ScenarioWithoutSwitchBase):
    def test_non_admin_member_reaches_every_scenario_route(self):
        member = self.member
        self.assertIs(member.get('/api/config').get_json()['userCanEditSettings'], False)
        self.assertEqual(self.run_scenario(member).status_code, 200)
        self.assertEqual(member.get('/api/scenario/overrides?scope_key=k1').status_code, 200)
        self.assertEqual(member.get('/api/scenario/drafts?scope_key=k1').status_code, 200)
        saved = self.save_draft(member)
        self.assertEqual(saved.status_code, 200, saved.get_data(as_text=True))
        draft_id = saved.get_json()['activeDraft']['draftId']
        self.assertEqual(member.get(f'/api/scenario/drafts/{draft_id}/versions/1').status_code, 200)
        self.assertEqual(self.queries and len(self.queries) >= 1, True)

    def test_member_writeback_stays_blocked(self):
        draft_id = self.save_draft(self.member).get_json()['activeDraft']['draftId']
        response = self.member.post(f'/api/scenario/drafts/{draft_id}/writeback', json={},
                                    headers=self.headers(self.member))
        self.assertEqual(error_of(response), (403, 'jira_writeback_gate_blocked'))

    def test_config_payload_has_no_access_flag(self):
        for client in (self.client, self.member):
            self.assertNotIn('scenarioPlannerForEveryone', client.get('/api/config').get_json())

    def test_open_settings_workspace_changes_nothing_for_scenario(self):
        with patch.object(jira_server, 'SETTINGS_ADMIN_ONLY', False):
            self.assertEqual(self.run_scenario(self.member).status_code, 200)


class ContractTests(ScenarioWithoutSwitchBase):
    def test_scenario_post_requires_requested_with_but_no_token(self):
        member = self.member
        self.headers(member)  # a CSRF token exists, the header is what the route requires
        refused = member.post('/api/scenario', json={'filters': {'sprint': '11'}})
        self.assertEqual(error_of(refused), (403, 'csrf_required'))
        self.assertEqual(self.queries, [])
        header_only = self.run_scenario(member, headers={'X-Requested-With': XRW})
        self.assertEqual(header_only.status_code, 200, header_only.get_data(as_text=True))

    def test_draft_post_keeps_its_token_bound_refusals(self):
        member = self.member
        body = {'scope_key': 'k1', 'name': 'Draft', 'overrides': {}}
        token = self.headers(member)['X-CSRF-Token']
        self.assertEqual(error_of(member.post('/api/scenario/drafts', json=body)), (403, 'csrf_required'))
        self.assertEqual(error_of(member.post('/api/scenario/drafts', json=body, headers={'X-Requested-With': XRW})),
                         (403, 'csrf_required'))
        self.assertEqual(error_of(member.post('/api/scenario/drafts', json=body, headers={'X-CSRF-Token': token})),
                         (403, 'csrf_required'))

    def test_signed_out_requests_answer_401_on_every_protected_route_and_method(self):
        anonymous = jira_server.app.test_client()
        calls = (
            ('get', '/api/scenario'), ('post', '/api/scenario'),
            ('get', '/api/scenario/overrides?scope_key=k1'),
            ('get', '/api/scenario/drafts?scope_key=k1'), ('post', '/api/scenario/drafts'),
            ('get', '/api/scenario/drafts/any/versions/1'), ('get', '/api/scenario/drafts/any/events'),
            ('get', '/api/scenario/drafts/any/presence'), ('post', '/api/scenario/drafts/any/presence'),
            ('post', '/api/scenario/drafts/any/locks'), ('post', '/api/scenario/drafts/any/reload-from-jira'),
            ('post', '/api/scenario/drafts/any/rollback'), ('post', '/api/scenario/drafts/any/writeback/preview'),
            ('post', '/api/scenario/drafts/any/writeback'),
        )
        for method, path in calls:
            with self.subTest(method=method, path=path):
                self.assertEqual(getattr(anonymous, method)(path).status_code, 401)
        self.assertEqual(self.queries, [])

    def test_legacy_overrides_write_is_not_oauth_ready(self):
        # `legacy_basic_local`: refused with 501 before authentication or any handler runs.
        for client in (jira_server.app.test_client(), self.member):
            with self.subTest(client=client):
                response = client.post('/api/scenario/overrides', json={})
                self.assertEqual(error_of(response), (501, 'route_not_oauth_ready'))

    def test_removed_access_route_answers_501_for_both_methods(self):
        for client in (self.client, self.member):
            headers = self.headers(client)
            get = client.get('/api/scenario-access/config')
            post = client.post('/api/scenario-access/config', json={'enabledForEveryone': True, 'baseRevision': 1},
                               headers=headers)
            self.assertEqual(error_of(get), (501, 'route_not_oauth_ready'))
            self.assertEqual(error_of(post), (501, 'route_not_oauth_ready'))
        self.assertNotIn('scenarioPlanner', self.row()[0])


class LegacyKeyTests(WorkStructureRouteBase):
    """An old stored ``scenarioPlanner`` payload key is inert: tolerated, never exposed, dropped on write."""

    def setUp(self):
        super().setUp()
        self.promoted_seed()
        with self.factory() as session:
            row = session.query(models.WorkspaceDashboardConfig).one()
            payload = deepcopy(row.payload)
            payload['scenarioPlanner'] = dict(LEGACY_SWITCH)
            row.payload = payload
            session.commit()
        self.assertIn('scenarioPlanner', self.row()[0])
        self.context = Mock(workspace_id=self.workspace_id)

    def test_reads_tolerate_and_hide_the_key(self):
        snapshot = workspace_config.load_workspace_config(self.context, database_url=self.database_url)
        self.assertNotIn('scenarioPlanner', snapshot.payload)
        config = self.member.get('/api/config')
        self.assertEqual(config.status_code, 200, config.get_data(as_text=True))
        self.assertNotIn('scenarioPlanner', config.get_data(as_text=True))
        self.assertNotIn('scenarioPlannerForEveryone', config.get_json())

    def test_measurement_decoder_tolerates_the_key(self):
        stored = {'version': 1, 'board': {'boardId': '7'}, 'scenarioPlanner': dict(LEGACY_SWITCH)}
        self.assertEqual(dev_routes._decode_payload(stored), {'version': 1, 'board': {'boardId': '7', 'boardName': ''}})

    def test_a_section_save_drops_the_key_and_bumps_the_revision_once(self):
        before, revision = self.row()
        response = self.client.post(
            '/api/stats/priority-weights-config',
            json={'weights': [{'priority': 'High', 'weight': 3}], 'baseRevision': revision},
            headers=self.headers())
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        after, next_revision = self.row()
        self.assertEqual(next_revision, revision + 1)
        self.assertNotIn('scenarioPlanner', after)
        expected = {key: value for key, value in before.items() if key != 'scenarioPlanner'}
        self.assertEqual({k: v for k, v in after.items() if k != 'statsPriorityWeights'}, expected)

    def test_strict_validation_still_refuses_the_removed_section(self):
        with self.assertRaises(ValueError):
            normalize_workspace_admin_payload({'scenarioPlanner': dict(LEGACY_SWITCH)})
        normalized = normalize_workspace_admin_payload(
            {'version': 1, 'scenarioPlanner': dict(LEGACY_SWITCH)}, allow_legacy_excluded_fields=True)
        self.assertEqual(normalized, {'version': 1})

    def test_the_section_boundary_no_longer_lists_it(self):
        self.assertNotIn('scenarioPlanner', ADMIN_CONFIG_SECTIONS)
        self.assertNotIn('scenarioPlanner', PRIVATE_FORBIDDEN_TOP_LEVEL_SECTIONS)
        self.assertIn('scenarioPlanner', LEGACY_EXCLUDED_TOP_LEVEL_SECTIONS)

    def test_private_views_cannot_carry_the_key(self):
        self.assertNotIn('scenarioPlanner', sanitize_private_view_payload({'scenarioPlanner': dict(LEGACY_SWITCH)}))
        with self.assertRaises(ViewPayloadValidationError):
            validate_private_view_ownership({'scenarioPlanner': dict(LEGACY_SWITCH)})


if __name__ == '__main__':
    unittest.main()

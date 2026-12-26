"""Responses carry deliberate text only; unexpected exception text stays in the server log."""

import pickle
import queue
import unittest
from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import patch

import jira_server
from backend import scenario_drafts
from backend.auth.jira_auth import AuthError
from backend.config.shared_config import normalize_shared_admin_section
from backend.config.view_validation import ViewPayloadValidationError
from backend.epm import home as epm_home
from backend.public_errors import PublicValueError
from backend.routes import eng_routes, settings_routes, views_routes, work_request
from backend.scenario_drafts import ScenarioDraftReloadUnavailable
from backend.services import shared_group_config, workspace_dashboard_config


LEAK = 'internal-host.example.test:5432 private detail'
# Mirrors isBackendConnectionFailure in frontend/src/dashboardRuntime.js: such text reads as a dead server.
DEAD_SERVER_TEXT = ('failed to fetch', 'load failed', 'networkerror', 'network error', 'connection refused')


def boom(*_args, **_kwargs):
    raise RuntimeError(LEAK)


class UnexpectedErrorTextTests(unittest.TestCase):
    def call(self, view, target, *, status, body=None, **patches):
        """Fail ``target`` inside ``view``; return the JSON body after checking the log and the text."""
        with jira_server.app.test_request_context('/', method='POST', json=body or {}):
            with patch.multiple(jira_server, **{target: boom}, **patches), \
                 self.assertLogs(jira_server.logger, 'ERROR') as logs:
                response = jira_server.app.make_response(view())
        self.assertEqual(response.status_code, status)
        self.assertNotIn(LEAK, response.get_data(as_text=True))
        self.assertIn(LEAK, '\n'.join(logs.output), 'the cause must stay diagnosable in the log')
        return response.get_json()

    def test_tasks(self):
        body = self.call(jira_server.fetch_tasks, 'current_request_auth_context', status=500)
        self.assertEqual(body['error'], 'Failed to fetch tasks from Jira')
        self.assertTrue(body['message'])

    def test_scenario(self):
        body = self.call(jira_server.scenario_planner, 'scenario_work_gate', status=500,
                         current_request_auth_context=lambda: None,
                         jira_home_process_cache_enabled=lambda _context: False)
        self.assertEqual(body['error'], 'Failed to compute scenario')
        self.assertTrue(body['message'])

    def test_excluded_capacity_stats_source(self):
        body = self.call(jira_server.get_excluded_capacity_stats_source, 'current_request_auth_context',
                         status=500, body={'sprintIds': ['1']})
        self.assertEqual(body['error'], 'Failed to fetch excluded-capacity stats source')
        self.assertTrue(body['message'])

    def test_field_config_save(self):
        body = self.call(lambda: jira_server._save_field_config('teamField'), 'load_dashboard_config',
                         status=500, body={'fieldId': 'customfield_1', 'fieldName': 'Team'},
                         config_storage_db_enabled=lambda: False)
        self.assertEqual(body['error'], 'Failed to save teamField config')
        self.assertTrue(body['message'])

    def test_connection_test(self):
        body = self.call(jira_server.test_connection, 'current_request_auth_context', status=500)
        self.assertEqual(body, {'status': 'error', 'message': 'The connection test failed.'})

    def test_debug_fields(self):
        body = self.call(jira_server.debug_fields, 'build_base_jql', status=500,
                         dev_diagnostics_allowed=lambda: True)
        self.assertEqual(body, {'error': 'Failed to fetch debug fields'})

    def test_tasks_fields(self):
        body = self.call(jira_server.get_tasks_fields, 'build_base_jql', status=500,
                         dev_diagnostics_allowed=lambda: True)
        self.assertEqual(body, {'error': 'Failed to fetch task fields'})

    def test_excel_export(self):
        body = self.call(jira_server.export_excel, 'Workbook', status=500, body={'tasks': [{'key': 'A-1'}]})
        self.assertEqual(body['error'], 'Failed to export to Excel')
        self.assertTrue(body['message'])

    def test_home_probe_transport_failure(self):
        with patch.object(epm_home, 'urlopen', side_effect=OSError(LEAK)), \
             self.assertLogs(epm_home.logger, 'ERROR') as logs:
            result, payload = epm_home._execute_home_oauth_probe_operation(
                'goals_search', 'https://example.test/graphql', 'token-value', 'query', {}, 'home')
        self.assertEqual(result['errors'], ['Home GraphQL request failed.'])
        self.assertEqual((result['ok'], result['status'], payload), (False, 0, {}))
        self.assertIn(LEAK, '\n'.join(logs.output))
        self.assertNotIn('token-value', '\n'.join(logs.output))

    def test_view_validation_hides_an_incidental_value_error(self):
        with jira_server.app.test_request_context('/'), \
             patch.object(views_routes, 'logger', jira_server.logger, create=True), \
             self.assertLogs(jira_server.logger, 'ERROR') as logs:
            try:
                raise ValueError(LEAK)
            except ValueError as error:
                response, status = views_routes._validation_error_response(error)
        self.assertEqual(status, 400)
        self.assertEqual(response.get_json(), {
            'error': 'invalid_view_payload', 'message': 'Saved view payload is invalid.'})
        self.assertIn(LEAK, '\n'.join(logs.output))


class ServerJiraBodyTests(unittest.TestCase):
    """Handlers in jira_server.py answer a failed Jira read with its status, never its body."""

    def test_jira_error_bodies_are_not_forwarded(self):
        failed = SimpleNamespace(status_code=503, text=LEAK, json=lambda: {'errorMessages': [LEAK]})
        admitted = lambda *_a, **_k: (None, None)
        common = {'current_request_auth_context': lambda: None, 'dev_diagnostics_allowed': lambda: True,
                  'jira_home_process_cache_enabled': lambda _context: False, 'build_base_jql': lambda: 'q',
                  'resolve_team_field_id': lambda *_a, **_k: None, 'get_stats_team_ids': lambda _roles: [],
                  'admit_sprint_id_groups': admitted, 'admit_quarter_work_request': admitted,
                  '_cohort_project_scope': lambda _roles: [], '_work_test_connection_response': lambda _context: None,
                  'jira_search_request': lambda _payload: failed, 'current_jira_get': lambda *_a, **_k: failed}
        detail = 'Jira returned status 503'
        cases = (
            ('get_excluded_capacity_stats_source', {'json': {'sprintIds': ['1']}},
             {'fetch_excluded_capacity_stats_source': lambda *_a, **_k: (None, failed)},
             {'error': 'Failed to fetch excluded-capacity stats source', 'details': detail}),
            ('get_completed_sprint_stats', {'path': '/?sprint=2026Q4'},
             {'fetch_stats_for_sprint': lambda *_a, **_k: (None, failed)},
             {'error': 'Failed to fetch stats', 'details': detail}),
            ('get_burnout_stats', {'json': {'sprint': '2026Q4'}},
             {'fetch_burnout_events_for_sprint': lambda *_a, **_k: (None, failed, {'jql': 'q'})},
             {'error': 'Failed to fetch burnout stats', 'details': detail, 'query': {'jql': 'q'}}),
            ('get_epic_cohort_stats', {'json': {'startQuarter': '2026Q3', 'endQuarter': '2026Q4'}},
             {'fetch_epic_cohort_data': lambda *_a, **_k: (None, failed)},
             {'error': 'Failed to fetch epic cohort stats', 'details': detail}),
            ('test_connection', {}, {}, {'status': 'error', 'code': 503, 'message': detail}),
            ('debug_fields', {}, {}, {'error': 'Jira API error: 503', 'details': detail}),
            ('get_tasks_fields', {}, {}, {'error': 'Jira API error: 503', 'details': detail}),
        )
        for view, request, patches, expected in cases:
            method = 'POST' if 'json' in request else 'GET'
            with self.subTest(view=view), \
                 jira_server.app.test_request_context(**{'path': '/', 'method': method, **request}), \
                 patch.object(work_request, 'admit_quarter_range', admitted), \
                 patch.multiple(jira_server, **{**common, **patches}), \
                 self.assertLogs(jira_server.logger, 'ERROR') as logs:
                response = jira_server.app.make_response(getattr(jira_server, view)())
                self.assertEqual((response.status_code, response.get_json()), (503, expected))
                self.assertIn('status=503', '\n'.join(logs.output))
                self.assertNotIn(LEAK, '\n'.join(logs.output))


class DeliberateErrorTextTests(unittest.TestCase):
    def test_auth_error_text_is_preserved(self):
        with jira_server.app.test_request_context('/'):
            response, status = jira_server.auth_error_response(
                AuthError('account_disabled', 'Your account is disabled.'), 401)
        self.assertEqual(status, 401)
        self.assertEqual(response.get_json(), {
            'error': 'account_disabled', 'message': 'Your account is disabled.',
            'recoveryUrl': '/auth/account-disabled'})

    def test_connection_test_keeps_the_auth_error_text(self):
        error = AuthError('auth_connection_stale', 'Your Jira connection changed. Reconnect to continue.')
        with jira_server.app.test_request_context('/'), \
             patch.object(jira_server, 'current_request_auth_context', side_effect=error):
            response, status = jira_server.test_connection()
        self.assertEqual(status, 500)
        self.assertEqual(response.get_json(), {'status': 'error', 'message': error.message})

    def test_connection_test_keeps_the_unavailable_text(self):
        message = 'Jira is temporarily unavailable. Please retry shortly.'
        unavailable = jira_server._build_jira_unavailable_response(message)
        with jira_server.app.test_request_context('/'), \
             patch.multiple(jira_server, current_request_auth_context=lambda: None,
                            _work_test_connection_response=lambda _context: None,
                            current_jira_get=lambda *_a, **_k: unavailable):
            response, status = jira_server.test_connection()
        self.assertEqual(status, 503)
        self.assertEqual(response.get_json(), {'status': 'error', 'code': 503, 'message': message})

    def test_view_validation_keeps_field_level_text(self):
        cases = (
            (PublicValueError('viewType must be eng, epm, or mixed'), None),
            (ViewPayloadValidationError(['epm.scope']), ['epm.scope']),
        )
        for error, paths in cases:
            with self.subTest(error=error), jira_server.app.test_request_context('/'):
                response, status = views_routes._validation_error_response(error)
                self.assertEqual(status, 400)
                self.assertEqual(response.get_json()['message'], str(error))
                self.assertEqual(response.get_json().get('forbiddenPaths'), paths)

    def test_field_config_validation_text_is_preserved(self):
        with self.assertRaises(PublicValueError) as raised:
            normalize_shared_admin_section('teamField', {'fieldId': 7, 'fieldName': ''})
        with jira_server.app.test_request_context('/', method='POST', json={'fieldId': 7}), \
             patch.object(jira_server, 'config_storage_db_enabled', return_value=False):
            response, status = jira_server._save_field_config('teamField')
        self.assertEqual(status, 400)
        self.assertEqual(response.get_json(), {'error': raised.exception.public_message})
        self.assertIn('teamField.fieldId', raised.exception.public_message)


class RouteModuleErrorTextTests(unittest.TestCase):
    """Every catch-all handler of the ENG and Settings blueprints."""

    def call(self, module, view, *, path='/', body=None, **patches):
        method = 'GET' if body is None else 'POST'
        patches = {'config_storage_db_enabled': lambda: False, **patches}
        self.addCleanup(module._sync_server_globals)  # the sync below copies the patched values into the module
        with jira_server.app.test_request_context(path, method=method, json=body), \
             patch.multiple(jira_server, **patches):
            module._sync_server_globals()
            return jira_server.app.make_response(getattr(module, view)())

    def assert_hidden(self, module, view, *, error, text_key='details', status=500, **request):
        with self.subTest(view=view), self.assertLogs(jira_server.logger, 'ERROR') as logs:
            response = self.call(module, view, **request)
            self.assertEqual(response.status_code, status)
            payload = response.get_json()
            self.assertEqual(set(payload), {'error', text_key})
            self.assertEqual(payload['error'], error)
            self.assertTrue(payload[text_key])
            self.assertNotIn(LEAK, response.get_data(as_text=True))
            for marker in DEAD_SERVER_TEXT:
                self.assertNotIn(marker, payload[text_key].lower())
            self.assertIn(LEAK, '\n'.join(logs.output), 'the cause must stay diagnosable in the log')

    def test_eng_reads(self):
        cases = (
            ('get_dependencies', 'Failed to fetch dependencies', {'text_key': 'message', 'body': {'keys': ['PROJ-1']}}),
            ('lookup_issues', 'Failed to lookup issues', {'text_key': 'message', 'path': '/?keys=PROJ-1'}),
            ('get_issue_description', 'issue_description_fetch_failed',
             {'text_key': 'message', 'path': '/?key=PROJ-1', 'status': 502}),
            ('get_missing_info', 'Failed to compute missing-info', {'text_key': 'message', 'path': '/?sprint=1'}),
            ('get_teams', 'Failed to fetch teams', {}),
            ('resolve_team_names', 'Failed to resolve teams', {'path': '/?teamIds=team-1'}),
            ('get_all_teams_list', 'Failed to fetch all teams', {}),
            ('get_backlog_epics', 'Failed to fetch backlog epics', {}),
        )
        for view, error, request in cases:
            self.assert_hidden(eng_routes, view, error=error, current_request_auth_context=boom, **request)

    def test_settings_reads(self):
        cases = (
            ('get_boards', 'Failed to fetch boards from Jira', {'text_key': 'message', 'current_jira_get': boom}),
            ('get_board_config_statuses', 'board_statuses_fetch_failed', {'text_key': 'message', 'status': 502}),
            ('get_jira_projects', 'Failed to fetch projects', {}),
            ('get_jira_components', 'Failed to fetch components', {}),
            ('search_epics', 'Failed to search epics', {'path': '/?query=one'}),
            ('get_jira_labels', 'Failed to fetch labels', {}),
            ('get_jira_issue_types', 'Failed to fetch issue types', {}),
            ('get_jira_fields', 'Failed to fetch fields', {'current_jira_get': boom}),
        )
        for view, error, request in cases:
            if 'current_jira_get' not in request:
                request = {**request, 'current_request_auth_context': boom}
            self.assert_hidden(settings_routes, view, error=error, **request)

    def test_settings_saves(self):
        cases = (
            ('save_groups_config', 'Failed to save Departments config',
             {'version': 1, 'groups': []}, {'_shared_group_db_auth_context': lambda: None}),
            ('save_selected_projects', 'Failed to save project selection', {'selected': ['PROJ']}, {}),
            ('save_board_config_endpoint', 'Failed to save board config', {'boardId': '7'}, {}),
            ('save_stats_priority_weights_config_endpoint', 'Failed to save stats priority weights',
             {'weights': [{'priority': 'High', 'weight': 1}]}, {}),
            ('save_issue_types_config_endpoint', 'Failed to save issue types config', {'issueTypes': ['Story']}, {}),
        )
        for view, error, body, local in cases:
            with patch.multiple(settings_routes, **local) if local else nullcontext():
                self.assert_hidden(settings_routes, view, error=error, text_key='message', body=body,
                                   load_dashboard_config=lambda *_a, **_k: {}, save_dashboard_config=boom)

    def test_settings_validation_text_is_preserved(self):
        weights = 'save_stats_priority_weights_config_endpoint'
        cases = (
            ('save_selected_projects', {'other': 1}, 'unsupported configuration field: other'),
            ('save_selected_projects', [], 'request body must be a JSON object'),
            ('save_selected_projects', {'selected': 'PROJ'}, 'configuration field must be an array: projects.selected'),
            ('save_board_config_endpoint', {'boardId': 'abc'}, 'boardId must be numeric: board.boardId'),
            ('save_issue_types_config_endpoint', {'issueTypes': [1]},
             'configuration field must be a string array: issueTypes'),
            (weights, {'weights': [{'priority': ''}]}, 'priority is required'),
            (weights, {'weights': [{'priority': 'High', 'weight': 'x'}]}, 'invalid weight for High'),
            (weights, {'weights': [{'priority': 'High', 'weight': -1}]}, 'weight must be non-negative for High'),
            (weights, {'weights': [{'priority': 'High', 'weight': 1}, {'priority': 'high', 'weight': 1}]},
             'duplicate priority: high'),
        )
        for view, body, message in cases:
            with self.subTest(view=view, message=message):
                response = self.call(settings_routes, view, body=body)
                self.assertEqual((response.status_code, response.get_json()), (400, {'error': message}))

    def test_missing_base_revision_stays_a_400(self):
        for view in ('save_selected_projects', 'save_board_config_endpoint',
                     'save_stats_priority_weights_config_endpoint', 'save_issue_types_config_endpoint'):
            with self.subTest(view=view):
                response = self.call(settings_routes, view, body={}, config_storage_db_enabled=lambda: True)
                self.assertEqual((response.status_code, response.get_json()),
                                 (400, {'error': 'baseRevision is required'}))

    def test_invalid_base_revision_text_is_preserved(self):
        with self.assertRaises(PublicValueError) as raised:
            workspace_dashboard_config.update_workspace_config_section(None, 'board', {}, 'x')
        with patch.object(settings_routes, '_persist_shared_section', side_effect=raised.exception):
            response = self.call(settings_routes, 'save_board_config_endpoint', body={'boardId': '7'})
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.get_json(), {
            'error': 'Failed to save board config', 'message': 'baseRevision must be a non-negative integer'})

    def test_group_preference_text_is_preserved(self):
        message = 'visibleGroupIds must be an array of group ids'
        error = shared_group_config.InvalidGroupPreferences(message)
        with patch.object(settings_routes, '_shared_group_db_auth_context', return_value=object()), \
             patch.object(shared_group_config, 'load_shared_groups', return_value={}), \
             patch.object(shared_group_config, 'save_group_preferences', side_effect=error):
            response = self.call(settings_routes, 'save_groups_preferences', body={'visibleGroupIds': 1})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json(), {'error': 'invalid_group_preferences', 'message': message})

    def test_jira_status_text_is_preserved(self):
        jira = {'current_request_auth_context': lambda: None,
                'current_jira_get': lambda *_a, **_k: SimpleNamespace(status_code=503)}
        cases = (
            (eng_routes, 'get_issue_description', [], 'issue_description_fetch_failed', 'Jira returned status 503'),
            (settings_routes, 'get_board_config_statuses', [], 'board_statuses_fetch_failed',
             'Jira returned status 503 for the saved board read'),
            (settings_routes, 'get_board_config_statuses', ['PROJ'], 'board_statuses_fetch_failed',
             'Jira returned status 503 for the project statuses read'),
        )
        for module, view, projects, error, message in cases:
            with self.subTest(message=message), \
                 patch.object(settings_routes, '_metadata_selection', return_value=(None, None)), \
                 self.assertLogs(jira_server.logger, 'ERROR'):
                response = self.call(module, view, path='/?key=PROJ-1', get_board_config=lambda: {'boardId': '7'},
                                     get_selected_projects=lambda: projects, **jira)
                self.assertEqual((response.status_code, response.get_json()),
                                 (502, {'error': error, 'message': message}))

    def test_jira_error_bodies_are_not_forwarded(self):
        def failed(*_args, **_kwargs):
            return SimpleNamespace(status_code=503, text=LEAK, json=lambda: {})

        eng = {name: (lambda *_a, **_k: None) for name in (
            'current_request_auth_context', 'admit_work_request', 'resolve_team_field_id', 'resolve_epic_link_field_id')}
        eng.update(admit_work_request=lambda *_a, **_k: (None, None), jira_search_request=failed,
                   build_base_jql=lambda *_a, **_k: 'project = "PROJ"')
        no_selection = {'_metadata_selection': lambda **_k: (None, None), '_settings_process_cache_enabled': lambda: False}
        settings = {'current_jira_get': failed, 'jira_search_request': failed, 'get_selected_projects': lambda: ['PROJ'],
                    'current_request_auth_context': lambda: None}
        cases = (
            (eng_routes, 'get_missing_info', '/?sprint=1&teamIds=team-1&components=API', 502,
             'Failed to fetch epics for missing-info scan'),
            (eng_routes, 'get_teams', '/', 503, 'Failed to fetch teams'),
            (eng_routes, 'resolve_team_names', '/?teamIds=team-1', 503, 'Failed to resolve teams'),
            (eng_routes, 'get_all_teams_list', '/', 503, 'Failed to fetch teams'),
            (settings_routes, 'get_boards', '/?query=7', 503, 'Jira API error: 503'),
            (settings_routes, 'get_boards', '/', 503, 'Jira API error: 503'),
            (settings_routes, 'get_jira_projects', '/', 503, 'Failed to fetch projects'),
            (settings_routes, 'search_epics', '/?query=one', 503, 'Jira API error: 503'),
            (settings_routes, 'get_jira_issue_types', '/', 503, 'Failed to fetch issue types'),
            (settings_routes, 'get_jira_fields', '/', 503, 'Failed to fetch fields'),
        )
        for module, view, path, status, error in cases:
            with self.subTest(view=view, path=path), patch.multiple(settings_routes, **no_selection), \
                 patch.object(settings_routes.work_routes, 'work_feature_active', return_value=False), \
                 self.assertLogs(jira_server.logger, 'ERROR') as logs:
                response = self.call(module, view, path=path, **(eng if module is eng_routes else settings))
                self.assertEqual((response.status_code, response.get_json()),
                                 (status, {'error': error, 'details': 'Jira returned status 503'}))
                self.assertIn('status=503', '\n'.join(logs.output))

    def test_scoped_settings_reads_log_the_cause(self):
        selection = {'id': 'config-1', 'revision': 1, 'projects': ['PROJ'], 'entry': {}}
        cases = (
            ('get_jira_components', '/', 'current_jira_get', 'jira_unavailable'),
            ('search_epics', '/?query=one', 'jira_search_request', 'jira_unavailable'),
            ('get_board_config_statuses', '/', 'current_jira_get', 'board_statuses_fetch_failed'),
            ('get_jira_issue_types', '/', 'current_jira_get', 'jira_unavailable'),
            ('get_capacity_issues', '/?keys=PROJ-1', 'fetch_issues_by_keys', 'jira_unavailable'),
        )
        for view, path, target, error in cases:
            with self.subTest(view=view), \
                 patch.object(settings_routes, '_metadata_selection', return_value=(selection, None)), \
                 patch.object(settings_routes, '_selection_incomplete', return_value=None), \
                 patch.object(settings_routes.work_routes, 'work_feature_active', return_value=True), \
                 patch.object(settings_routes.work_routes, 'parent_type_authority', return_value=('name', 'Epic')), \
                 self.assertLogs(jira_server.logger, 'ERROR') as logs:
                response = self.call(settings_routes, view, path=path, current_request_auth_context=lambda: None,
                                     **{target: boom})
                self.assertEqual((response.status_code, response.get_json()), (502, {
                    'error': error, 'status': 'error', 'message': 'Jira could not complete the request.'}))
                self.assertIn(LEAK, '\n'.join(logs.output), 'the cause must stay diagnosable in the log')

    def test_story_readiness_logs_the_cause(self):
        local = {'_story_readiness_dashboard_snapshot': lambda *_a, **_k: None,
                 '_story_readiness_config': lambda *_a: {}, '_story_readiness_projects': lambda *_a, **_k: [{'type': 'product'}],
                 '_story_readiness_access_denied': lambda *_a: None, '_story_readiness_effective_groups': lambda *_a: {},
                 '_story_readiness_team_catalog': lambda *_a: {},
                 '_story_readiness_group_snapshot': lambda *_a: {'teams': [{'id': 'team-1', 'labels': ['one']}]},
                 '_story_readiness_cache_key': lambda *_a: 'public-error-text', '_story_readiness_compute': boom}
        with patch.multiple(eng_routes, **local), self.assertLogs(jira_server.logger, 'ERROR') as logs:
            response = self.call(
                eng_routes, 'get_story_readiness', path='/?sprint=1&sprintName=One&sprintState=active&groupId=dept',
                current_request_auth_context=lambda: None, admit_work_request=lambda *_a, **_k: (None, None))
        self.assertEqual((response.status_code, response.get_json()['error']), (502, 'story_readiness_unavailable'))
        self.assertNotIn(LEAK, response.get_data(as_text=True))
        self.assertIn(LEAK, '\n'.join(logs.output), 'the cause must stay diagnosable in the log')

    def test_story_readiness_failure_names_the_jira_status(self):
        with self.assertRaisesRegex(RuntimeError, '^jira_unavailable: status=403$'):
            eng_routes._story_readiness_response_json(SimpleNamespace(status_code=403, text=LEAK))

    def test_task_routes_hide_the_jira_error_body(self):
        failed = {'failed_response': SimpleNamespace(status_code=400, text=LEAK, json=lambda: {}), 'failed_jql': 'q'}
        for view in ('get_tasks', 'get_tasks_with_team_name'):
            with self.subTest(view=view), self.assertLogs(jira_server.logger, 'ERROR'):
                response = self.call(
                    eng_routes, view, path='/?refresh=true', current_request_auth_context=lambda: None,
                    jira_home_partitioned_process_cache_enabled=lambda _context: False,
                    admit_work_request=lambda *_a, **_k: (None, None), build_base_jql=lambda *_a, **_k: 'q',
                    resolve_team_field_id=lambda *_a, **_k: None, resolve_epic_link_field_id=lambda *_a, **_k: None,
                    start_lane_helper=lambda *_a, **_k: None, collect_task_search_pages=lambda *_a, **_k: failed)
                self.assertEqual((response.status_code, response.get_json()), (400, {
                    'error': 'Jira API error: 400', 'details': 'Jira returned status 400', 'jql_used': 'q'}))

    def test_all_teams_fallback_hides_the_jira_error_body(self):
        searches = [SimpleNamespace(status_code=200, json=lambda: {'issues': []}),
                    SimpleNamespace(status_code=503, text=LEAK)]
        with self.assertLogs(jira_server.logger, 'ERROR'):
            response = self.call(
                eng_routes, 'get_teams', path='/?all=true&sprint=1', current_request_auth_context=lambda: None,
                resolve_team_field_id=lambda *_a, **_k: None, build_base_jql=lambda *_a, **_k: 'project = "PROJ"',
                fetch_teams_from_jira_api=lambda: {}, jira_search_request=lambda _payload: searches.pop(0))
        self.assertEqual(searches, [])
        self.assertEqual((response.status_code, response.get_json()),
                         (503, {'error': 'Failed to fetch teams', 'details': 'Jira returned status 503'}))


class ScenarioReloadErrorTextTests(unittest.TestCase):
    def child_result(self, error):
        def loader(*_args):
            raise error
        results = queue.Queue()
        scenario_drafts._reload_source_loader_process_target(results, loader, None, {}, 1)
        return results.get_nowait()

    def test_child_forwards_only_deliberate_reasons(self):
        self.assertEqual(self.child_result(ScenarioDraftReloadUnavailable('scenario_not_supported')),
                         ('error', 'scenario_not_supported'))
        self.assertEqual(self.child_result(AuthError('auth_required', 'Atlassian authentication is required.')),
                         ('error', 'Atlassian authentication is required.'))
        with self.assertLogs(scenario_drafts.logger, 'ERROR') as logs:
            self.assertEqual(self.child_result(RuntimeError(LEAK)), ('error', None))
        self.assertIn(LEAK, '\n'.join(logs.output))

    def test_reason_crosses_the_worker_process(self):
        cases = (
            (ScenarioDraftReloadUnavailable('scenario_not_supported'), 'scenario_not_supported'),
            (AuthError('auth_required', 'Atlassian authentication is required.'), 'Atlassian authentication is required.'),
        )
        for error, reason in cases:
            def loader(*_args, error=error):
                raise error
            with self.subTest(error=error), self.assertRaises(ScenarioDraftReloadUnavailable) as raised:
                scenario_drafts._run_reload_source_loader_in_process(loader, None, {}, timeout_seconds=10)
            self.assertEqual((raised.exception.reason, str(raised.exception)), (reason, reason))

    def test_unavailable_error_survives_pickling(self):
        copy = pickle.loads(pickle.dumps(ScenarioDraftReloadUnavailable('scenario_not_supported')))
        self.assertIs(type(copy), ScenarioDraftReloadUnavailable)
        self.assertEqual((copy.reason, str(copy)), ('scenario_not_supported', 'scenario_not_supported'))

    def test_parent_falls_back_to_fixed_text(self):
        with patch.object(scenario_drafts.logger, 'exception'), \
             self.assertRaises(ScenarioDraftReloadUnavailable) as raised:
            scenario_drafts._run_reload_source_loader_in_process(boom, None, {}, timeout_seconds=10)
        self.assertEqual(raised.exception.reason, 'scenario reload source loader failed')


if __name__ == '__main__':
    unittest.main()

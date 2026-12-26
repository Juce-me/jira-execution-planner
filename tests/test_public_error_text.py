"""Responses carry deliberate text only; unexpected exception text stays in the server log."""

import pickle
import queue
import unittest
from unittest.mock import patch

import jira_server
from backend import scenario_drafts
from backend.auth.jira_auth import AuthError
from backend.config.shared_config import normalize_shared_admin_section
from backend.config.view_validation import ViewPayloadValidationError
from backend.epm import home as epm_home
from backend.public_errors import PublicValueError
from backend.routes import views_routes
from backend.scenario_drafts import ScenarioDraftReloadUnavailable


LEAK = 'internal-host.example.test:5432 private detail'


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

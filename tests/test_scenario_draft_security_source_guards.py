import ast
from pathlib import Path
import unittest


REPO_ROOT = Path(__file__).resolve().parents[1]


class ScenarioDraftSecuritySourceGuardTests(unittest.TestCase):
    def test_draft_service_and_routes_do_not_reference_credential_sources(self):
        forbidden = (
            'OAUTH_TOKEN_STORE',
            'oauth_session_data',
            'save_oauth_session',
            'resolve_home_credential',
            'home_townsquare_basic',
            'jira_basic',
            'atlassian_user_api_token',
            'jira_get',
            'jira_post',
            'jira_request',
            'current_jira_request',
            'current_jira_get',
            'current_jira_search',
            'jira_search_request',
        )
        paths = [
            REPO_ROOT / 'backend' / 'scenario_drafts.py',
            REPO_ROOT / 'backend' / 'routes' / 'scenario_draft_routes.py',
            REPO_ROOT / 'backend' / 'routes' / 'scenario_routes.py',
        ]

        for path in paths:
            source = path.read_text(encoding='utf-8')
            for token in forbidden:
                with self.subTest(path=str(path), token=token):
                    self.assertNotIn(token, source)

    def test_scenario_planner_handler_uses_only_the_request_oauth_context(self):
        forbidden = (
            'OAUTH_TOKEN_STORE', 'oauth_session_data', 'save_oauth_session', 'resolve_home_credential',
            'home_townsquare_basic', 'jira_basic', 'atlassian_user_api_token', 'jira_get', 'jira_post',
            'jira_request', 'current_jira_request', 'current_jira_get', 'current_jira_search',
            'jira_search_request',
        )
        source = (REPO_ROOT / 'jira_server.py').read_text(encoding='utf-8')
        handler = next(node for node in ast.parse(source).body
                       if isinstance(node, ast.FunctionDef) and node.name == 'scenario_planner')
        handler_source = ast.get_source_segment(source, handler)
        self.assertIn('current_request_auth_context()', handler_source)
        for token in forbidden:
            with self.subTest(token=token):
                self.assertNotIn(token, handler_source)

    def test_scenario_backend_has_no_access_switch_outside_marked_legacy_key_sites(self):
        marker = 'scenarioPlanner-legacy-key-allowed'
        sources = [REPO_ROOT / 'jira_server.py', *sorted((REPO_ROOT / 'backend').rglob('*.py'))]
        for path in sources:
            for number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
                if 'scenarioPlanner' in line and marker not in line:
                    self.fail(f'{path.relative_to(REPO_ROOT)}:{number} names scenarioPlanner without the marker')
                with self.subTest(path=str(path), line=number):
                    self.assertNotIn('scenario_locked', line)
                    self.assertNotIn('scenario_access', line)
                    self.assertNotIn('scenario_planner_for_everyone', line)


if __name__ == '__main__':
    unittest.main()

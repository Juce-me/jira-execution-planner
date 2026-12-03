import base64
import unittest

from backend.auth.key_provider import key_provider_from_env
from backend.auth.service_integrations import seed_service_integration
from backend.db import engine as db_engine
from backend.db import models
import jira_server
from tests.postgres_test_db import fresh_database_url


class TestCachePartitioning(unittest.TestCase):
    def setUp(self):
        self.database_url = fresh_database_url(self.addCleanup)
        self.engine = db_engine.get_engine(self.database_url)
        models.Base.metadata.create_all(self.engine)
        self.factory = db_engine.session_factory(self.database_url)
        with self.factory() as session:
            workspace = models.Workspace(
                environment_key='local',
                name='Example',
                jira_site_url='https://example.atlassian.net',
                jira_cloud_id='cloud-123',
                created_by='test',
            )
            admin = models.User(
                external_provider='atlassian',
                external_subject='admin-account',
                email='admin@example.com',
                display_name='Admin',
                account_type='admin',
                status='active',
                created_by='test',
            )
            session.add_all([workspace, admin])
            session.flush()
            self.workspace_id = workspace.id
            self.admin_id = admin.id
            session.commit()
        self.key_provider = key_provider_from_env({
            'APP_ENVIRONMENT_KEY': 'local',
            'TOKEN_ENCRYPTION_MASTER_KEY_B64': base64.b64encode(bytes([16]) * 32).decode('ascii'),
            'TOKEN_ENCRYPTION_KEY_ID': 'local-key',
        })

    def tearDown(self):
        db_engine.dispose_engines()
        jira_server.clear_auth_sensitive_caches('test-teardown')

    def _warm_caches(self):
        jira_server.TASKS_CACHE['tasks'] = {'data': {}}
        jira_server.EPIC_COHORT_CACHE['cohort'] = {'data': {}}
        jira_server.SPRINTS_PROCESS_CACHE['sprints'] = {'data': []}
        jira_server.EPM_PROJECTS_CACHE['projects'] = {'data': {}}
        jira_server.EPM_ISSUES_CACHE['issues'] = {'data': {}}
        jira_server.EPM_ROLLUP_CACHE['rollup'] = {'data': {}}
        jira_server.SCENARIO_CACHE['data'] = {'ok': True}
        jira_server.PROJECTS_CACHE['data'] = [{'key': 'ABC'}]
        jira_server.PROJECTS_CACHE['timestamp'] = 123
        jira_server.COMPONENTS_CACHE['data'] = [{'name': 'Component'}]
        jira_server.COMPONENTS_CACHE['timestamp'] = 123
        jira_server.EPICS_SEARCH_CACHE['epics'] = {'data': []}
        jira_server.LABELS_CACHE['data'] = ['label']
        jira_server.LABELS_CACHE['timestamp'] = 123
        jira_server.ISSUE_TYPES_CACHE['data'] = ['Story']
        jira_server.ISSUE_TYPES_CACHE['timestamp'] = 123
        jira_server.TEAM_FIELD_CACHE = 'customfield_1'
        jira_server.PARENT_NAME_FIELD_CACHE = 'customfield_2'
        jira_server.EPIC_LINK_FIELD_CACHE = 'customfield_3'
        jira_server.CAPACITY_FIELD_CACHE = 'customfield_4'

    def _assert_caches_cleared(self):
        self.assertEqual(jira_server.TASKS_CACHE, {})
        self.assertEqual(jira_server.EPIC_COHORT_CACHE, {})
        self.assertEqual(jira_server.SPRINTS_PROCESS_CACHE, {})
        self.assertEqual(jira_server.EPM_PROJECTS_CACHE, {})
        self.assertEqual(jira_server.EPM_ISSUES_CACHE, {})
        self.assertEqual(jira_server.EPM_ROLLUP_CACHE, {})
        self.assertIsNone(jira_server.SCENARIO_CACHE['data'])
        self.assertIsNone(jira_server.PROJECTS_CACHE['data'])
        self.assertIsNone(jira_server.COMPONENTS_CACHE['data'])
        self.assertEqual(jira_server.EPICS_SEARCH_CACHE, {})
        self.assertIsNone(jira_server.LABELS_CACHE['data'])
        self.assertIsNone(jira_server.ISSUE_TYPES_CACHE['data'])
        self.assertIsNone(jira_server.TEAM_FIELD_CACHE)
        self.assertIsNone(jira_server.PARENT_NAME_FIELD_CACHE)
        self.assertIsNone(jira_server.EPIC_LINK_FIELD_CACHE)
        self.assertIsNone(jira_server.CAPACITY_FIELD_CACHE)

    def test_cache_invalidated_on_connection_revoke(self):
        self._warm_caches()
        jira_server.clear_auth_sensitive_caches('connection_revoke')
        self._assert_caches_cleared()

    def test_cache_invalidated_on_user_disable(self):
        self._warm_caches()
        jira_server.clear_auth_sensitive_caches('user_disable')
        self._assert_caches_cleared()

    def test_cache_invalidated_on_service_credential_rotation(self):
        self._warm_caches()
        with self.factory() as session:
            seed_service_integration(
                session,
                workspace_id=self.workspace_id,
                provider='home_townsquare_basic',
                credential_subject='svc-home@example.com',
                api_token='service-token-123',
                actor_user_id=self.admin_id,
                key_provider=self.key_provider,
            )
            session.commit()
        self._assert_caches_cleared()

    def test_cache_invalidated_on_admin_scope_project_change(self):
        self._warm_caches()
        jira_server.clear_auth_sensitive_caches('admin_scope_project_change')
        self._assert_caches_cleared()

    def test_cache_invalidated_on_token_version_bump(self):
        self._warm_caches()
        jira_server.clear_auth_sensitive_caches('token_version_bump')
        self._assert_caches_cleared()


def _oauth_context(workspace_id='workspace-1', connection_id='connection-1'):
    from types import SimpleNamespace
    from backend.auth.runtime_profile import AUTH_MODE_ATLASSIAN_OAUTH
    return SimpleNamespace(
        auth_mode=AUTH_MODE_ATLASSIAN_OAUTH, auth_connection_id=connection_id, workspace_id=workspace_id,
        user_id='user-1', token_version='1', cloud_id='cloud-1', project_access=(),
    )


class EpicLinkFieldPartitionCacheTests(unittest.TestCase):
    """The lane resolves Epic Link from `/rest/api/3/field` (about 0.23 s); a signed-in user reads it once."""

    def setUp(self):
        jira_server.clear_auth_sensitive_caches('test')
        self.addCleanup(jira_server.clear_auth_sensitive_caches, 'test')
        self.calls = []

    def _get(self, *responses):
        from unittest.mock import Mock, patch
        answers = list(responses)

        def fake_get(path, **kwargs):
            self.calls.append((path, kwargs.get('context')))
            status, body = answers.pop(0) if len(answers) > 1 else answers[0]
            response = Mock(status_code=status)
            response.json.return_value = body
            return response
        return patch.object(jira_server, 'current_jira_get', side_effect=fake_get)

    def test_repeat_resolution_in_one_partition_reads_jira_once(self):
        context = _oauth_context()
        with self._get((200, [{'id': 'customfield_14500', 'name': 'Epic Link'}])):
            first = jira_server.resolve_epic_link_field_id(None, context=context)
            second = jira_server.resolve_epic_link_field_id(None, context=context)
        self.assertEqual(('customfield_14500', 'customfield_14500'), (first, second))
        self.assertEqual(1, len(self.calls))

    def test_partitions_do_not_share_the_field_id(self):
        with self._get((200, [{'id': 'customfield_14500', 'name': 'Epic Link'}])):
            jira_server.resolve_epic_link_field_id(None, context=_oauth_context())
            jira_server.resolve_epic_link_field_id(None, context=_oauth_context(workspace_id='workspace-2'))
            jira_server.resolve_epic_link_field_id(None, context=_oauth_context(connection_id='connection-2'))
        self.assertEqual(3, len(self.calls))

    def test_a_site_without_epic_link_is_remembered_but_a_failure_is_not(self):
        context = _oauth_context()
        with self._get((503, None), (200, [{'id': 'customfield_1', 'name': 'Team'}])):
            self.assertIsNone(jira_server.resolve_epic_link_field_id(None, context=context))
            self.assertIsNone(jira_server.resolve_epic_link_field_id(None, context=context))
            self.assertIsNone(jira_server.resolve_epic_link_field_id(None, context=context))
        self.assertEqual(2, len(self.calls))

    def test_strict_failure_raises_and_is_not_cached(self):
        context = _oauth_context()
        with self._get((503, None), (200, [{'id': 'customfield_14500', 'name': 'Epic Link'}])):
            with self.assertRaises(jira_server.epm_jira_strict.JiraReadError):
                jira_server.resolve_epic_link_field_id(None, context=context, strict=True)
            self.assertEqual('customfield_14500',
                             jira_server.resolve_epic_link_field_id(None, context=context, strict=True))
        self.assertEqual(2, len(self.calls))

    def test_auth_and_configuration_retirement_drop_the_cached_field_id(self):
        context = _oauth_context()
        with self._get((200, [{'id': 'customfield_14500', 'name': 'Epic Link'}])):
            jira_server.resolve_epic_link_field_id(None, context=context)
            jira_server.clear_auth_sensitive_caches('test')
            jira_server.resolve_epic_link_field_id(None, context=context)
            jira_server.retire_work_configuration_caches('test')
            jira_server.resolve_epic_link_field_id(None, context=context)
        self.assertEqual(3, len(self.calls))

    def _held_get(self, *statuses):
        """`current_jira_get` that holds each read until `release` is set; answers in `statuses` order."""
        import threading
        from unittest.mock import Mock, patch
        started, release, answers = threading.Event(), threading.Event(), list(statuses)

        def fake_get(path, **kwargs):
            self.calls.append((path, kwargs.get('context')))
            started.set()
            release.wait(5)
            response = Mock(status_code=answers.pop(0) if len(answers) > 1 else answers[0])
            response.json.return_value = [{'id': 'customfield_14500', 'name': 'Epic Link'}]
            return response
        return patch.object(jira_server, 'current_jira_get', side_effect=fake_get), started, release

    def test_a_resolution_during_an_in_flight_read_joins_it(self):
        import threading
        context, results = _oauth_context(), []
        patcher, started, release = self._held_get(200)
        with patcher:
            first = threading.Thread(target=lambda: results.append(
                jira_server.resolve_epic_link_field_id(None, context=context)))
            first.start()
            self.assertTrue(started.wait(2))
            second = threading.Thread(target=lambda: results.append(
                jira_server.resolve_epic_link_field_id(None, context=context)))
            second.start()
            threading.Event().wait(0.1)
            release.set()
            first.join(2)
            second.join(2)
        self.assertEqual(['customfield_14500', 'customfield_14500'], results)
        self.assertEqual(1, len(self.calls))

    def test_a_joined_read_that_fails_is_retried_by_the_waiter(self):
        import threading
        context, results = _oauth_context(), []
        patcher, started, release = self._held_get(503, 200)
        with patcher:
            first = threading.Thread(target=lambda: results.append(
                ('first', jira_server.resolve_epic_link_field_id(None, context=context))))
            first.start()
            self.assertTrue(started.wait(2))
            second = threading.Thread(target=lambda: results.append(
                ('second', jira_server.resolve_epic_link_field_id(None, context=context))))
            second.start()
            threading.Event().wait(0.1)
            release.set()
            first.join(2)
            second.join(2)
        self.assertEqual({('first', None), ('second', 'customfield_14500')}, set(results))
        self.assertEqual(2, len(self.calls))

    def test_a_read_that_finishes_before_a_late_caller_registers_is_reused(self):
        import threading
        context = _oauth_context()
        in_gap, resume = threading.Event(), threading.Event()

        class PausingNames(dict):
            """Holds a caller between its first cache miss and registering its own read."""
            def items(self):
                in_gap.set()
                resume.wait(5)
                return super().items()

        with self._get((200, [{'id': 'customfield_14500', 'name': 'Epic Link'}])):
            results = []
            late = threading.Thread(target=lambda: results.append(jira_server.resolve_epic_link_field_id(
                None, names_map=PausingNames({'customfield_1': 'Team'}), context=context)))
            late.start()
            self.assertTrue(in_gap.wait(2))
            self.assertEqual('customfield_14500', jira_server.resolve_epic_link_field_id(None, context=context))
            resume.set()
            late.join(5)
        self.assertEqual(['customfield_14500'], results)
        self.assertEqual(1, len(self.calls))

    def test_after_a_failed_joined_read_only_one_waiter_retries(self):
        import threading
        from unittest.mock import Mock, patch
        context, results = _oauth_context(), []
        started, release = threading.Event(), threading.Event()

        def fake_get(path, **kwargs):
            self.calls.append((path, kwargs.get('context')))
            if len(self.calls) == 1:
                started.set()
                release.wait(5)
                return Mock(status_code=503)
            threading.Event().wait(0.2)  # a slow retry: waiters that retry on their own overlap here
            response = Mock(status_code=200)
            response.json.return_value = [{'id': 'customfield_14500', 'name': 'Epic Link'}]
            return response

        with patch.object(jira_server, 'current_jira_get', side_effect=fake_get):
            first = threading.Thread(target=lambda: results.append(
                jira_server.resolve_epic_link_field_id(None, context=context)))
            first.start()
            self.assertTrue(started.wait(2))
            waiters = [threading.Thread(target=lambda: results.append(
                jira_server.resolve_epic_link_field_id(None, context=context))) for _ in range(3)]
            for waiter in waiters:
                waiter.start()
            threading.Event().wait(0.1)
            release.set()
            for thread in (first, *waiters):
                thread.join(5)
        self.assertEqual([None, 'customfield_14500', 'customfield_14500', 'customfield_14500'], sorted(
            results, key=lambda value: value or ''))
        self.assertEqual(2, len(self.calls))

    def test_the_jira_read_does_not_hold_the_process_cache_lock(self):
        import threading
        lock_free = []

        def probe():
            acquired = jira_server._cache_lock.acquire(timeout=1)
            lock_free.append(acquired)
            if acquired:
                jira_server._cache_lock.release()

        from unittest.mock import Mock, patch

        def fake_get(path, **kwargs):
            other = threading.Thread(target=probe)
            other.start()
            other.join(2)
            response = Mock(status_code=200)
            response.json.return_value = [{'id': 'customfield_14500', 'name': 'Epic Link'}]
            return response

        with patch.object(jira_server, 'current_jira_get', side_effect=fake_get):
            jira_server.resolve_epic_link_field_id(None, context=_oauth_context())
        self.assertEqual([True], lock_free)


if __name__ == '__main__':
    unittest.main()

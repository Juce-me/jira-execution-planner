import os
import time
import unittest
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from unittest.mock import patch
from types import SimpleNamespace

from backend.services.shared_group_config import ensure_workspace_group_config

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from backend.config.repository import ConfigStorageError
from backend.db import engine as db_engine
from backend.db import models
import jira_server
from tests.oauth_test_helpers import FULL_OAUTH_SCOPE, install_oauth_session
from tests.db_oauth_test_helpers import seed_db_actor
from tests.postgres_test_db import fresh_model_schema_url


class SharedGroupConfigRouteTests(unittest.TestCase):
    def setUp(self):
        jira_server.app.config['TESTING'] = True
        jira_server.app.secret_key = 'test-secret'
        self.client = jira_server.app.test_client()
        self.database_url = fresh_model_schema_url(self.addCleanup)
        self.factory = db_engine.session_factory(self.database_url)
        env_patcher = self._env_patch()
        env_patcher.start()
        self.addCleanup(env_patcher.stop)
        site_patcher = patch.object(jira_server, 'JIRA_URL', jira_server.JIRA_URL)
        site_patcher.start()
        self.addCleanup(site_patcher.stop)
        self.workspace_id, self.user_id, self.connection_id = self._seed_user('account-1')
        _, self.other_user_id, self.other_connection_id = self._seed_user('account-2')
        self._install_session('session-1', 'account-1', self.connection_id)

    def tearDown(self):
        db_engine.dispose_engines()

    def _seed_user(self, account_id, *, site_url='https://example.atlassian.net', cloud_id='cloud-1'):
        with self.factory() as session:
            actor = seed_db_actor(session, workspace={'cloud_id': cloud_id, 'site_url': site_url},
                                  account_identity=account_id)
            session.commit()
            return actor.workspace_id, actor.user_id, actor.connection_id

    def _install_session(self, session_id, account_id, connection_id, *, site_url='https://example.atlassian.net', cloud_id='cloud-1'):
        self.active_connection_id = connection_id
        # The configured Jira site follows the signed-in connection's site.
        jira_server.JIRA_URL = site_url
        install_oauth_session(
            self.client,
            session_id=session_id,
            account_id=account_id,
            site_url=site_url,
            cloudid=cloud_id,
            db_auth_connection_id=connection_id,
            db_token_version='1',
            expires_at=time.time() + 3600,
        )

    def _env_patch(self):
        return patch.dict(os.environ, {
            'CONFIG_STORAGE_BACKEND': 'db',
            'DATABASE_URL': self.database_url,
        }, clear=False)

    def _csrf_headers(self):
        response = self.client.get('/api/auth/csrf', headers={'X-Requested-With': 'jira-execution-planner'})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return {
            'X-Requested-With': 'jira-execution-planner',
            'X-CSRF-Token': response.get_json()['csrfToken'],
        }

    def _legacy_config(self):
        return {
            'version': 1,
            'teamGroups': {
                'version': 1,
                'groups': [{'id': 'platform', 'name': 'Platform', 'teamIds': ['team-a']}],
                'defaultGroupId': 'platform',
            },
        }

    def _favorite_config(self):
        return {
            'version': 1,
            'teamGroups': {
                'version': 1,
                'groups': [
                    {'id': 'default', 'name': 'Default', 'teamIds': ['team-default']},
                    {'id': 'platform', 'name': 'Platform', 'teamIds': ['team-platform']},
                    {'id': 'mobile', 'name': 'Mobile', 'teamIds': ['team-mobile']},
                    {'id': 'empty', 'name': 'Empty', 'teamIds': []},
                ],
                'defaultGroupId': 'default',
            },
        }

    def _seed_shared_groups(self, payload):
        # Explicit fixture import; runtime requests must never discover JSON.
        with self.factory() as session:
            connection = session.get(models.AuthConnection, self.active_connection_id)
            context = SimpleNamespace(workspace_id=connection.workspace_id, user_id=connection.user_id)
            ensure_workspace_group_config(session, context, payload.get('teamGroups'),
                                          jira_server.validate_groups_config)
            session.commit()

    def _get_groups_config(self, *, fallback=None):
        payload = self._legacy_config() if fallback is None else fallback
        if 'teamGroups' in payload:
            self._seed_shared_groups(payload)
        with self._env_patch(), \
             patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'), \
             patch.object(jira_server, '_load_dashboard_config_json', side_effect=AssertionError('runtime JSON read')):
            return self.client.get('/api/groups-config')

    def _save_personal_favorite(self, favorite_group_id='platform'):
        self._get_groups_config(fallback=self._favorite_config())
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            return self.client.post(
                '/api/groups-preferences',
                json={
                    'visibleGroupIds': [favorite_group_id],
                    'activeGroupId': favorite_group_id,
                },
                headers=self._csrf_headers(),
            )

    def _post_onboarding(self, payload, headers=None, **kwargs):
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            return self.client.post(
                '/api/me/onboarding',
                json=payload,
                headers=headers or self._csrf_headers(),
                **kwargs,
            )

    def _failing_onboarding_session_scope(self, method_name, detail):
        original_session_scope = db_engine.session_scope

        @contextmanager
        def failing_session_scope(database_url=None):
            if method_name == 'commit':
                with patch.object(Session, 'commit', side_effect=SQLAlchemyError(detail)):
                    with original_session_scope(database_url) as session:
                        yield session
                return
            with original_session_scope(database_url) as session:
                with patch.object(
                    session,
                    method_name,
                    side_effect=SQLAlchemyError(detail),
                ):
                    yield session

        return failing_session_scope

    def test_empty_workspace_request_does_not_import_local_json(self):
        with patch.object(jira_server, '_load_dashboard_config_json',
                          side_effect=AssertionError('runtime JSON read')) as loader:
            response = self.client.get('/api/groups-config')
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual(response.get_json()['groups'], [])
        loader.assert_not_called()
        with self.factory() as session:
            row = session.query(models.WorkspaceGroupConfig).one()
            self.assertEqual(row.payload['groups'], [])

    def test_get_groups_config_reads_explicitly_imported_shared_catalog_and_requires_first_run(self):
        first = self._get_groups_config()
        self._install_session('session-2', 'account-2', self.other_connection_id)
        second = self._get_groups_config(fallback={'version': 1})

        self.assertEqual(first.status_code, 200, first.get_data(as_text=True))
        self.assertEqual(second.status_code, 200, second.get_data(as_text=True))
        first_json = first.get_json()
        second_json = second.get_json()
        self.assertEqual(first_json['source'], 'workspace_db')
        self.assertEqual(second_json['groups'], first_json['groups'])
        self.assertEqual(first_json['groups'][0]['adHocCapacityEpics'], [])
        self.assertTrue(first_json['preferences']['onboardingRequired'])
        self.assertEqual(first_json['preferences']['effectiveVisibleGroupIds'], [])

    def test_post_groups_config_allows_user_write_and_rejects_stale_revision(self):
        loaded = self._get_groups_config().get_json()
        board = {
            'columns': [{
                'id': 'col-00000001',
                'name': 'To do',
                'statuses': ['To Do'],
                'colour': '#8c8c8c',
                'star': False,
                'min': None,
                'max': None,
            }],
            'doneEpicRetentionDays': 28,
            'inheritColumnColours': True,
        }
        payload = {
            'version': 1,
            'baseRevision': loaded['configRevision'],
            'groups': [{'id': 'platform', 'name': 'Platform', 'teamIds': ['team-a', 'team-b'], 'board': board}],
            'defaultGroupId': 'platform',
        }
        with self._env_patch(), \
             patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'), \
             patch.object(jira_server, 'SETTINGS_ADMIN_ONLY', True):
            with self.factory() as session:
                self.assertEqual('user', session.get(models.User, self.user_id).account_type)
            missing_requested_with = self.client.post(
                '/api/groups-config',
                json=payload,
                headers={'X-CSRF-Token': self._csrf_headers()['X-CSRF-Token']},
            )
            saved = self.client.post('/api/groups-config', json=payload, headers=self._csrf_headers())
            stale = self.client.post('/api/groups-config', json=payload, headers=self._csrf_headers())

        self.assertEqual(missing_requested_with.status_code, 403, missing_requested_with.get_data(as_text=True))
        self.assertEqual(saved.status_code, 200, saved.get_data(as_text=True))
        self.assertEqual(saved.get_json()['configRevision'], loaded['configRevision'] + 1)
        self.assertIs(True, saved.get_json()['groups'][0]['board']['inheritColumnColours'])
        self.assertEqual(stale.status_code, 409, stale.get_data(as_text=True))
        self.assertEqual(stale.get_json()['error'], 'group_config_conflict')
        self.assertEqual(
            stale.get_json()['message'],
            'Departments were changed by another user. Reload the latest Departments before saving.',
        )
        self.assertIn('current', stale.get_json())
        self.assertEqual(stale.get_json()['current']['groups'][0]['adHocCapacityEpics'], [])
        self.assertIs(True, stale.get_json()['current']['groups'][0]['board']['inheritColumnColours'])

        read_back = self._get_groups_config(fallback={'version': 1}).get_json()
        self.assertIs(True, read_back['groups'][0]['board']['inheritColumnColours'])

        _, _, other_workspace_connection_id = self._seed_user(
            'account-3',
            site_url='https://other.example.atlassian.net',
            cloud_id='cloud-2',
        )
        self._install_session(
            'session-3',
            'account-3',
            other_workspace_connection_id,
            site_url='https://other.example.atlassian.net',
            cloud_id='cloud-2',
        )
        other_workspace = self._get_groups_config(fallback=self._legacy_config()).get_json()
        self.assertNotIn('inheritColumnColours', other_workspace['groups'][0].get('board') or {})

        self._install_session('session-1', 'account-1', self.connection_id)
        bad_payload = {
            **payload,
            'baseRevision': loaded['configRevision'] + 1,
            'groups': [{**payload['groups'][0], 'board': {**board, 'inheritColumnColours': 'yes'}}],
        }
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            warned = self.client.post('/api/groups-config', json=bad_payload, headers=self._csrf_headers())
        self.assertEqual(warned.status_code, 200, warned.get_data(as_text=True))
        self.assertNotIn('inheritColumnColours', warned.get_json()['groups'][0]['board'])
        self.assertEqual(
            ['Department "Platform" board.inheritColumnColours must be true or false; treating it as off.'],
            warned.get_json()['warnings'],
        )

    def test_post_groups_config_persists_excluded_capacity_epics_as_shared_catalog(self):
        loaded = self._get_groups_config().get_json()
        payload = {
            'version': 1,
            'baseRevision': loaded['configRevision'],
            'groups': [{
                'id': 'platform',
                'name': 'Platform',
                'teamIds': ['team-a'],
                'excludedCapacityEpics': ['PLAN-EPIC'],
                'adHocCapacityEpics': [' product-adhoc ', 'PRODUCT-ADHOC'],
            }],
            'defaultGroupId': 'platform',
        }
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            saved = self.client.post('/api/groups-config', json=payload, headers=self._csrf_headers())

        self._install_session('session-2', 'account-2', self.other_connection_id)
        loaded_for_other_user = self._get_groups_config(fallback={'version': 1}).get_json()
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            preferences = self.client.post(
                '/api/groups-preferences',
                json={'visibleGroupIds': ['platform'], 'activeGroupId': 'platform'},
                headers=self._csrf_headers(),
            )
        after_preferences = self._get_groups_config(fallback={'version': 1}).get_json()

        self.assertEqual(saved.status_code, 200, saved.get_data(as_text=True))
        self.assertEqual(saved.get_json()['groups'][0]['excludedCapacityEpics'], ['PLAN-EPIC'])
        self.assertEqual(saved.get_json()['groups'][0]['adHocCapacityEpics'], ['PRODUCT-ADHOC'])
        self.assertEqual(loaded_for_other_user['groups'][0]['excludedCapacityEpics'], ['PLAN-EPIC'])
        self.assertEqual(loaded_for_other_user['groups'][0]['adHocCapacityEpics'], ['PRODUCT-ADHOC'])
        self.assertEqual(preferences.status_code, 200, preferences.get_data(as_text=True))
        self.assertEqual(after_preferences['groups'][0]['excludedCapacityEpics'], ['PLAN-EPIC'])
        self.assertEqual(after_preferences['groups'][0]['adHocCapacityEpics'], ['PRODUCT-ADHOC'])

    def test_post_groups_config_rejects_excluded_and_ad_hoc_overlap_without_persisting(self):
        loaded = self._get_groups_config().get_json()
        payload = {
            'version': 1,
            'baseRevision': loaded['configRevision'],
            'groups': [{
                'id': 'platform',
                'name': 'Platform',
                'teamIds': ['team-a'],
                'excludedCapacityEpics': ['PLAN-EPIC'],
                'adHocCapacityEpics': [' plan-epic '],
            }],
            'defaultGroupId': 'platform',
        }
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            response = self.client.post('/api/groups-config', json=payload, headers=self._csrf_headers())
        after = self._get_groups_config(fallback={'version': 1}).get_json()

        self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
        self.assertEqual(response.get_json()['error'], 'invalid_groups_config')
        self.assertTrue(any('both excludedCapacityEpics and adHocCapacityEpics' in error for error in response.get_json().get('errors', [])))
        self.assertEqual(after['groups'][0]['excludedCapacityEpics'], [])
        self.assertEqual(after['groups'][0]['adHocCapacityEpics'], [])

    def test_get_groups_config_reads_version_1_row_as_version_2_with_label_arrays(self):
        with self._env_patch():
            with db_engine.session_scope(self.database_url) as session:
                session.add(models.WorkspaceGroupConfig(
                    workspace_id=self.workspace_id,
                    payload_version=1,
                    payload={
                        'version': 1,
                        'groups': [{
                            'id': 'platform',
                            'name': 'Platform',
                            'teamIds': ['team-a'],
                            'teamLabels': {'team-a': 'label_team_a'},
                        }],
                        'defaultGroupId': 'platform',
                        'configRevision': 1,
                    },
                    config_revision=1,
                    created_by=self.user_id,
                    updated_by=self.user_id,
                ))

        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            response = self.client.get('/api/groups-config')

        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        body = response.get_json()
        self.assertEqual(body['version'], 2)
        self.assertEqual(body['groups'][0]['teamLabels'], {'team-a': ['label_team_a']})

        with db_engine.session_scope(self.database_url) as session:
            row = session.query(models.WorkspaceGroupConfig).one()
            self.assertEqual(row.payload_version, 1)
            self.assertEqual(row.config_revision, 1)

    def test_post_groups_config_rejects_too_many_team_labels_without_persisting(self):
        loaded = self._get_groups_config().get_json()
        payload = {
            'version': 1,
            'baseRevision': loaded['configRevision'],
            'groups': [{
                'id': 'platform',
                'name': 'Platform',
                'teamIds': ['team-a'],
                'teamLabels': {'team-a': ['label-a', 'label-b', 'label-c', 'label-d']},
            }],
            'defaultGroupId': 'platform',
        }
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            response = self.client.post('/api/groups-config', json=payload, headers=self._csrf_headers())
        after = self._get_groups_config(fallback={'version': 1}).get_json()

        self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
        self.assertEqual(response.get_json()['error'], 'invalid_groups_config')
        self.assertTrue(any(
            'has more than 3 Jira labels' in error for error in response.get_json().get('errors', [])
        ))
        for error in response.get_json().get('errors', []):
            self.assertNotIn('label-a', error)
        self.assertEqual(after['groups'][0].get('teamLabels', {}), {})

    def test_post_groups_config_rejects_duplicate_team_labels_without_persisting(self):
        loaded = self._get_groups_config().get_json()
        payload = {
            'version': 1,
            'baseRevision': loaded['configRevision'],
            'groups': [{
                'id': 'platform',
                'name': 'Platform',
                'teamIds': ['team-a'],
                'teamLabels': {'team-a': ['label-a', ' LABEL-A ']},
            }],
            'defaultGroupId': 'platform',
        }
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            response = self.client.post('/api/groups-config', json=payload, headers=self._csrf_headers())

        self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
        self.assertEqual(response.get_json()['error'], 'invalid_groups_config')
        self.assertTrue(any(
            'has duplicate Jira labels' in error for error in response.get_json().get('errors', [])
        ))

    def test_post_groups_config_rejects_comma_scalar_team_label_without_persisting(self):
        loaded = self._get_groups_config().get_json()
        payload = {
            'version': 2,
            'baseRevision': loaded['configRevision'],
            'groups': [{
                'id': 'platform',
                'name': 'Platform',
                'teamIds': ['team-a'],
                'teamLabels': {'team-a': 'label_team_a,label_team_a_old'},
            }],
            'defaultGroupId': 'platform',
        }
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            response = self.client.post('/api/groups-config', json=payload, headers=self._csrf_headers())
        after = self._get_groups_config(fallback={'version': 1}).get_json()

        self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
        self.assertEqual(response.get_json()['error'], 'invalid_groups_config')
        errors = response.get_json().get('errors', [])
        self.assertTrue(any('has a Jira label containing a comma' in error for error in errors))
        for error in errors:
            self.assertNotIn('label_team_a', error)
        self.assertEqual(after['configRevision'], loaded['configRevision'])
        self.assertEqual(after['groups'], loaded['groups'])

        valid_payload = {
            'version': 2,
            'baseRevision': loaded['configRevision'],
            'groups': [{
                'id': 'platform',
                'name': 'Platform',
                'teamIds': ['team-a'],
                'teamLabels': {'team-a': ['label_team_a', 'label_team_a_old']},
            }],
            'defaultGroupId': 'platform',
        }
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            saved = self.client.post('/api/groups-config', json=valid_payload, headers=self._csrf_headers())
        self.assertEqual(saved.status_code, 200, saved.get_data(as_text=True))
        self.assertEqual(saved.get_json()['groups'][0]['teamLabels'], {'team-a': ['label_team_a', 'label_team_a_old']})

    def test_get_groups_config_still_loads_a_stored_comma_scalar_team_label(self):
        with self._env_patch():
            with db_engine.session_scope(self.database_url) as session:
                session.add(models.WorkspaceGroupConfig(
                    workspace_id=self.workspace_id,
                    payload_version=1,
                    payload={
                        'version': 1,
                        'groups': [{
                            'id': 'platform',
                            'name': 'Platform',
                            'teamIds': ['team-a'],
                            'teamLabels': {'team-a': 'label_team_a,label_team_a_old'},
                        }],
                        'defaultGroupId': 'platform',
                        'configRevision': 1,
                    },
                    config_revision=1,
                    created_by=self.user_id,
                    updated_by=self.user_id,
                ))

        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            response = self.client.get('/api/groups-config')

        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        body = response.get_json()
        self.assertEqual(body['version'], 2)
        self.assertEqual(body['groups'][0]['teamLabels'], {'team-a': ['label_team_a,label_team_a_old']})
        self.assertNotIn('errors', body)

    def test_post_groups_config_accepts_scalar_and_array_team_labels_still_requires_csrf(self):
        loaded = self._get_groups_config().get_json()
        payload = {
            'version': 1,
            'baseRevision': loaded['configRevision'],
            'groups': [{
                'id': 'platform',
                'name': 'Platform',
                'teamIds': ['team-a'],
                'teamLabels': {'team-a': ['label-a', 'label-b']},
            }],
            'defaultGroupId': 'platform',
        }
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            missing_csrf = self.client.post(
                '/api/groups-config',
                json=payload,
                headers={'X-Requested-With': 'jira-execution-planner'},
            )
            saved = self.client.post('/api/groups-config', json=payload, headers=self._csrf_headers())

        self.assertEqual(missing_csrf.status_code, 403, missing_csrf.get_data(as_text=True))
        self.assertEqual(saved.status_code, 200, saved.get_data(as_text=True))
        self.assertEqual(saved.get_json()['version'], 2)
        self.assertEqual(saved.get_json()['groups'][0]['teamLabels'], {'team-a': ['label-a', 'label-b']})

    def test_shared_ad_hoc_epics_are_workspace_scoped(self):
        loaded = self._get_groups_config().get_json()
        payload = {
            'version': 1,
            'baseRevision': loaded['configRevision'],
            'groups': [{
                'id': 'platform',
                'name': 'Platform',
                'teamIds': ['team-a'],
                'adHocCapacityEpics': ['PRODUCT-ADHOC'],
            }],
            'defaultGroupId': 'platform',
        }
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            response = self.client.post('/api/groups-config', json=payload, headers=self._csrf_headers())
        _, other_workspace_user_id, other_workspace_connection_id = self._seed_user(
            'account-3',
            site_url='https://other.example.atlassian.net',
            cloud_id='cloud-2',
        )
        del other_workspace_user_id
        self._install_session(
            'session-3',
            'account-3',
            other_workspace_connection_id,
            site_url='https://other.example.atlassian.net',
            cloud_id='cloud-2',
        )
        other_workspace = self._get_groups_config(fallback=self._legacy_config()).get_json()

        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual(response.get_json()['groups'][0]['adHocCapacityEpics'], ['PRODUCT-ADHOC'])
        self.assertEqual(other_workspace['groups'][0]['adHocCapacityEpics'], [])

    def test_post_groups_config_rejects_identity_spoofing_fields(self):
        loaded = self._get_groups_config().get_json()
        payload = {
            'version': 1,
            'baseRevision': loaded['configRevision'],
            'groups': [{'id': 'platform', 'name': 'Platform', 'teamIds': ['team-a']}],
            'defaultGroupId': 'platform',
            'workspaceId': 'other-workspace',
        }
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            response = self.client.post('/api/groups-config', json=payload, headers=self._csrf_headers())

        self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
        self.assertEqual(response.get_json()['error'], 'unsupported_group_config_field')

    def test_post_groups_config_requires_explicit_clear_groups_for_final_delete(self):
        loaded = self._get_groups_config().get_json()
        payload = {'version': 1, 'baseRevision': loaded['configRevision'], 'groups': [], 'defaultGroupId': ''}
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            implicit = self.client.post('/api/groups-config', json=payload, headers=self._csrf_headers())
            explicit = self.client.post(
                '/api/groups-config',
                json={**payload, 'clearGroups': True},
                headers=self._csrf_headers(),
            )

        self.assertEqual(implicit.status_code, 400, implicit.get_data(as_text=True))
        self.assertEqual(implicit.get_json()['error'], 'team_groups_cannot_be_cleared_implicitly')
        self.assertEqual(explicit.status_code, 200, explicit.get_data(as_text=True))

    def _post_groups(self, payload):
        with self._env_patch(), \
             patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'), \
             patch.object(jira_server, 'SETTINGS_ADMIN_ONLY', False):
            return self.client.post('/api/groups-config', json=payload, headers=self._csrf_headers())

    def test_post_groups_config_refuses_added_department_without_teams(self):
        loaded = self._get_groups_config(fallback=self._favorite_config()).get_json()
        groups = [group for group in loaded['groups']]
        groups.append({'id': 'new', 'name': 'New', 'teamIds': [], 'missingInfoComponents': ['Backend']})
        response = self._post_groups({
            'version': 1, 'baseRevision': loaded['configRevision'],
            'groups': groups, 'defaultGroupId': 'default',
        })
        self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
        body = response.get_json()
        self.assertEqual(body['error'], 'invalid_groups_config')
        self.assertEqual(body['errors'], ['Department "New" must include at least one Team.'])

    def test_post_groups_config_saves_beside_untouched_legacy_empty_department(self):
        loaded = self._get_groups_config(fallback=self._favorite_config()).get_json()
        self.assertIn('empty', [group['id'] for group in loaded['groups']])
        groups = [dict(group) for group in loaded['groups']]
        groups[1]['teamIds'] = ['team-platform', 'team-extra']
        response = self._post_groups({
            'version': 1, 'baseRevision': loaded['configRevision'],
            'groups': groups, 'defaultGroupId': 'default',
        })
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual(response.get_json()['groups'][3]['teamIds'], [])

    def test_post_group_preferences_saves_user_visibility_without_catalog_change(self):
        before = self._get_groups_config().get_json()
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            response = self.client.post(
                '/api/groups-preferences',
                json={'visibleGroupIds': ['platform'], 'activeGroupId': 'platform'},
                headers=self._csrf_headers(),
            )
        after = self._get_groups_config(fallback={'version': 1}).get_json()

        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual(response.get_json()['preferences']['visibleGroupIds'], ['platform'])
        self.assertEqual(after['groups'], before['groups'])
        self.assertFalse(after['preferences']['onboardingRequired'])

    def test_post_group_preferences_rejects_json_mode_and_identity_spoofing_fields(self):
        headers = self._csrf_headers()
        with patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'), \
             patch.dict(os.environ, {'CONFIG_STORAGE_BACKEND': 'jsonfile'}, clear=False):
            json_mode = self.client.post(
                '/api/groups-preferences',
                json={'visibleGroupIds': ['platform'], 'activeGroupId': 'platform'},
                headers=headers,
            )
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            spoofed = self.client.post(
                '/api/groups-preferences',
                json={'visibleGroupIds': ['platform'], 'workspaceId': 'other-workspace'},
                headers=self._csrf_headers(),
            )

        self.assertEqual(json_mode.status_code, 503, json_mode.get_data(as_text=True))
        self.assertEqual(json_mode.get_json()['error'], 'runtime_storage_unsupported')
        self.assertEqual(spoofed.status_code, 400, spoofed.get_data(as_text=True))
        self.assertEqual(spoofed.get_json()['error'], 'unsupported_group_preference_field')

    def test_post_group_preferences_rejects_invalid_json_and_non_object_payloads(self):
        self._get_groups_config(fallback=self._favorite_config())
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            malformed = self.client.post(
                '/api/groups-preferences',
                data='{',
                content_type='application/json',
                headers=self._csrf_headers(),
            )
            non_object = self.client.post(
                '/api/groups-preferences',
                json=['platform'],
                headers=self._csrf_headers(),
            )
            wrong_content_type = self.client.post(
                '/api/groups-preferences',
                data='visibleGroupIds=platform',
                content_type='application/x-www-form-urlencoded',
                headers=self._csrf_headers(),
            )

        self.assertEqual(malformed.status_code, 400, malformed.get_data(as_text=True))
        self.assertEqual(malformed.get_json()['error'], 'invalid_json')
        self.assertEqual(non_object.status_code, 400, non_object.get_data(as_text=True))
        self.assertEqual(non_object.get_json()['error'], 'invalid_group_preferences')
        self.assertEqual(wrong_content_type.status_code, 400, wrong_content_type.get_data(as_text=True))
        self.assertEqual(wrong_content_type.get_json()['error'], 'invalid_json')

    def test_post_group_preferences_rejects_missing_extra_and_invalid_first_run_fields(self):
        self._get_groups_config(fallback=self._favorite_config())
        invalid_payloads = (
            {},
            {'visibleGroupIds': ['platform']},
            {'activeGroupId': 'platform'},
            {'visibleGroupIds': [], 'activeGroupId': None},
            {'visibleGroupIds': ['platform', 'mobile'], 'activeGroupId': 'platform'},
            {'visibleGroupIds': ['platform'], 'activeGroupId': None},
            {'visibleGroupIds': ['platform'], 'activeGroupId': 'mobile'},
            {'visibleGroupIds': ['platform', 'platform'], 'activeGroupId': 'platform'},
            {'visibleGroupIds': ['unknown'], 'activeGroupId': 'unknown'},
            {'visibleGroupIds': ['empty'], 'activeGroupId': 'empty'},
            {'visibleGroupIds': 'platform', 'activeGroupId': 'platform'},
            {'visibleGroupIds': ['platform'], 'activeGroupId': 7},
        )
        unsupported_fields = (
            'defaultGroupId',
            'workspaceId',
            'workspace_id',
            'userId',
            'user_id',
            'cloudId',
            'cloud_id',
            'siteUrl',
            'site_url',
            'accountId',
            'account_id',
            'futureField',
        )
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            invalid_responses = [
                self.client.post('/api/groups-preferences', json=payload, headers=self._csrf_headers())
                for payload in invalid_payloads
            ]
            unsupported_responses = [
                self.client.post(
                    '/api/groups-preferences',
                    json={
                        'visibleGroupIds': ['platform'],
                        'activeGroupId': 'platform',
                        field: 'forbidden',
                    },
                    headers=self._csrf_headers(),
                )
                for field in unsupported_fields
            ]

        for response in invalid_responses:
            self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
            self.assertEqual(response.get_json()['error'], 'invalid_group_preferences')
        for response in unsupported_responses:
            self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
            self.assertEqual(response.get_json()['error'], 'unsupported_group_preference_field')

    def test_post_group_preferences_returns_canonical_snapshot_and_last_write_wins(self):
        before = self._get_groups_config(fallback=self._favorite_config()).get_json()
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            first = self.client.post(
                '/api/groups-preferences',
                json={'visibleGroupIds': ['default'], 'activeGroupId': 'default'},
                headers=self._csrf_headers(),
            )
            second = self.client.post(
                '/api/groups-preferences',
                json={'visibleGroupIds': ['mobile'], 'activeGroupId': 'mobile'},
                headers=self._csrf_headers(),
            )
        after = self._get_groups_config(fallback={'version': 1}).get_json()

        self.assertEqual(first.status_code, 200, first.get_data(as_text=True))
        first_body = first.get_json()
        self.assertEqual(set(first_body), {'preferences', 'groupsConfigSnapshot'})
        self.assertEqual(first_body['groupsConfigSnapshot']['preferences'], first_body['preferences'])
        self.assertEqual(first_body['groupsConfigSnapshot']['source'], 'workspace_db')
        self.assertEqual(first_body['groupsConfigSnapshot']['configRevision'], before['configRevision'])
        selected_group = next(
            group for group in first_body['groupsConfigSnapshot']['groups']
            if group['id'] == 'default'
        )
        self.assertEqual(selected_group['teamIds'], ['team-default'])
        self.assertEqual(second.status_code, 200, second.get_data(as_text=True))
        self.assertEqual(after['preferences']['visibleGroupIds'], ['mobile'])
        self.assertEqual(after['preferences']['activeGroupId'], 'mobile')

    def test_group_preference_responses_preserve_onboarding_done_without_changing_groups_or_favorite(self):
        before = self._get_groups_config(fallback=self._favorite_config()).get_json()
        self.assertFalse(before['preferences']['onboardingDone'])
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            saved = self.client.post(
                '/api/groups-preferences',
                json={'visibleGroupIds': ['platform'], 'activeGroupId': 'platform'},
                headers=self._csrf_headers(),
            )
        after = self._get_groups_config(fallback={'version': 1}).get_json()

        self.assertEqual(saved.status_code, 200, saved.get_data(as_text=True))
        saved_body = saved.get_json()
        self.assertFalse(saved_body['preferences']['onboardingDone'])
        self.assertFalse(saved_body['groupsConfigSnapshot']['preferences']['onboardingDone'])
        self.assertEqual(saved_body['preferences']['activeGroupId'], 'platform')
        self.assertEqual(after['groups'], before['groups'])
        self.assertEqual(after['preferences']['activeGroupId'], 'platform')
        self.assertFalse(after['preferences']['onboardingDone'])

        with patch.object(jira_server, 'JIRA_AUTH_MODE', 'basic'), \
             patch.dict(os.environ, {'CONFIG_STORAGE_BACKEND': 'jsonfile'}, clear=False), \
             patch.object(jira_server, 'load_dashboard_config', return_value=self._favorite_config()):
            json_mode = self.client.get('/api/groups-config')

        self.assertEqual(json_mode.status_code, 503, json_mode.get_data(as_text=True))
        self.assertEqual(json_mode.get_json()['error'], 'runtime_auth_unsupported')

    def test_post_group_preferences_requires_requested_with_and_token_bound_csrf(self):
        self._get_groups_config(fallback=self._favorite_config())
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            csrf_headers = self._csrf_headers()
            missing_requested_with = self.client.post(
                '/api/groups-preferences',
                json={'visibleGroupIds': ['platform'], 'activeGroupId': 'platform'},
                headers={'X-CSRF-Token': csrf_headers['X-CSRF-Token']},
            )
            missing_csrf = self.client.post(
                '/api/groups-preferences',
                json={'visibleGroupIds': ['platform'], 'activeGroupId': 'platform'},
                headers={'X-Requested-With': 'jira-execution-planner'},
            )

        self.assertEqual(missing_requested_with.status_code, 403, missing_requested_with.get_data(as_text=True))
        self.assertEqual(missing_csrf.status_code, 403, missing_csrf.get_data(as_text=True))

    def test_post_onboarding_returns_canonical_legacy_true_and_false_payloads(self):
        self.assertEqual(self._save_personal_favorite().status_code, 200)
        before = self._get_groups_config(fallback={'version': 1}).get_json()

        first = self._post_onboarding({'onboardingDone': True})
        repeated = self._post_onboarding({'onboardingDone': True})
        replay = self._post_onboarding({'onboardingDone': False})
        after = self._get_groups_config(fallback={'version': 1}).get_json()

        self.assertEqual(first.status_code, 200, first.get_data(as_text=True))
        self.assertEqual(first.get_json(), {
            'completedOnboardingModules': [
                'catch-up',
                'configuration',
                'planning',
                'board',
                'statistics',
            ],
            'onboardingDone': True,
        })
        self.assertEqual(repeated.status_code, 200, repeated.get_data(as_text=True))
        self.assertEqual(repeated.get_json(), {
            'completedOnboardingModules': [
                'catch-up',
                'configuration',
                'planning',
                'board',
                'statistics',
            ],
            'onboardingDone': True,
        })
        self.assertEqual(replay.status_code, 200, replay.get_data(as_text=True))
        self.assertEqual(replay.get_json(), {
            'completedOnboardingModules': [],
            'onboardingDone': False,
        })
        self.assertEqual(after['groups'], before['groups'])
        self.assertEqual(after['preferences']['visibleGroupIds'], ['platform'])
        self.assertEqual(after['preferences']['activeGroupId'], 'platform')
        self.assertFalse(after['preferences']['onboardingDone'])
        with self.factory() as session:
            rows = session.query(models.UserGroupPreference).all()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0].visible_group_ids, ['platform'])
        self.assertEqual(rows[0].active_group_id, 'platform')
        self.assertTrue(rows[0].customized)
        self.assertFalse(rows[0].onboarding_done)

    def test_post_onboarding_completes_one_canonical_module_idempotently(self):
        self.assertEqual(self._save_personal_favorite().status_code, 200)

        first = self._post_onboarding({'completedModule': 'catch-up'})
        repeated = self._post_onboarding({'completedModule': 'catch-up'})
        remaining = [
            self._post_onboarding({'completedModule': module_id})
            for module_id in ('configuration', 'planning', 'board', 'statistics')
        ]

        self.assertEqual(first.status_code, 200, first.get_data(as_text=True))
        self.assertEqual(first.get_json(), {
            'completedOnboardingModules': ['catch-up'],
            'onboardingDone': False,
        })
        self.assertEqual(repeated.status_code, 200, repeated.get_data(as_text=True))
        self.assertEqual(repeated.get_json(), {
            'completedOnboardingModules': ['catch-up'],
            'onboardingDone': False,
        })
        expected_modules = ['catch-up']
        for response, module_id in zip(remaining, ('configuration', 'planning', 'board', 'statistics')):
            expected_modules.append(module_id)
            with self.subTest(module_id=module_id):
                self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
                self.assertEqual(response.get_json(), {
                    'completedOnboardingModules': expected_modules,
                    'onboardingDone': module_id == 'statistics',
                })

    def test_post_onboarding_rejects_invalid_json_and_non_object_payloads(self):
        self._get_groups_config(fallback=self._favorite_config())
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            malformed = self.client.post(
                '/api/me/onboarding',
                data='{',
                content_type='application/json',
                headers=self._csrf_headers(),
            )
            non_object = self.client.post(
                '/api/me/onboarding',
                json=['onboardingDone'],
                headers=self._csrf_headers(),
            )
            wrong_content_type = self.client.post(
                '/api/me/onboarding',
                data='onboardingDone=true',
                content_type='application/x-www-form-urlencoded',
                headers=self._csrf_headers(),
            )

        for response in (malformed, non_object, wrong_content_type):
            self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
            self.assertEqual(response.get_json(), {'error': 'invalid_json'})

    def test_post_onboarding_rejects_extra_spoofed_and_mixed_fields_before_service(self):
        self._get_groups_config(fallback=self._favorite_config())
        unsupported_fields = (
            'workspaceId',
            'workspace_id',
            'userId',
            'user_id',
            'cloudId',
            'cloud_id',
            'siteUrl',
            'site_url',
            'accountId',
            'account_id',
            'futureField',
        )
        invalid_payloads = tuple(
            {'onboardingDone': True, field: 'forbidden'}
            for field in unsupported_fields
        ) + (
            {'completedModule': 'catch-up', 'onboardingDone': True},
        )

        for payload in invalid_payloads:
            with self.subTest(payload=payload):
                response = self._post_onboarding(payload)
                self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
                self.assertEqual(response.get_json(), {'error': 'unsupported_onboarding_field'})

    def test_post_onboarding_rejects_invalid_module_without_echoing_input(self):
        self._get_groups_config(fallback=self._favorite_config())
        invalid_payloads = (
            {'completedModule': 'scenario'},
            {'completedModule': ['catch-up']},
        )

        for payload in invalid_payloads:
            with self.subTest(payload=payload):
                response = self._post_onboarding(payload)
                self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
                self.assertEqual(response.get_json(), {'error': 'invalid_onboarding_module'})
                self.assertNotIn(str(payload['completedModule']), response.get_data(as_text=True))

    def test_post_onboarding_requires_exactly_one_valid_legacy_done_field(self):
        self._get_groups_config(fallback=self._favorite_config())
        invalid_payloads = (
            {},
            {'onboardingDone': None},
            {'onboardingDone': 1},
            {'onboardingDone': 'true'},
            {'onboardingDone': []},
        )

        for payload in invalid_payloads:
            with self.subTest(payload=payload):
                response = self._post_onboarding(payload)
                self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
                self.assertEqual(response.get_json(), {'error': 'onboarding_done_required'})

    def test_post_onboarding_requires_current_personal_group_selection_without_creating_rows(self):
        missing = self._post_onboarding({'onboardingDone': True})

        self.assertEqual(missing.status_code, 409, missing.get_data(as_text=True))
        self.assertEqual(missing.get_json(), {'error': 'group_selection_required'})
        with self.factory() as session:
            self.assertEqual(session.query(models.UserGroupPreference).count(), 0)
            self.assertEqual(session.query(models.WorkspaceGroupConfig).count(), 0)

    def test_post_onboarding_rejects_json_mode(self):
        headers = self._csrf_headers()
        with patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'), \
             patch.dict(os.environ, {'CONFIG_STORAGE_BACKEND': 'jsonfile'}, clear=False):
            response = self.client.post(
                '/api/me/onboarding',
                json={'onboardingDone': True},
                headers=headers,
            )

        self.assertEqual(response.status_code, 503, response.get_data(as_text=True))
        self.assertEqual(response.get_json()['error'], 'runtime_storage_unsupported')

    def test_post_onboarding_maps_config_selection_failure_to_safe_storage_error(self):
        from backend.routes import settings_routes

        with self._env_patch(), \
             patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            headers = self._csrf_headers()
        with self._env_patch(), \
             patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'), \
             patch.object(
                 settings_routes,
                 '_shared_group_db_auth_context',
                 side_effect=ConfigStorageError('sensitive config selection detail'),
             ):
            response = self.client.post(
                '/api/me/onboarding',
                json={'onboardingDone': True},
                headers=headers,
            )

        self.assertEqual(response.status_code, 503, response.get_data(as_text=True))
        self.assertEqual(response.get_json(), {
            'error': 'config_storage_unavailable',
            'message': 'Onboarding preferences require database-backed configuration storage.',
        })
        self.assertNotIn('sensitive config selection detail', response.get_data(as_text=True))

    def test_post_onboarding_maps_database_configuration_failure_to_safe_storage_error(self):
        self.assertEqual(self._save_personal_favorite().status_code, 200)
        from backend.routes import settings_routes

        with patch.object(
            settings_routes.shared_group_config,
            'set_onboarding_done',
            side_effect=db_engine.DatabaseConfigurationError('sensitive database detail'),
        ):
            response = self._post_onboarding({'onboardingDone': True})

        self.assertEqual(response.status_code, 503, response.get_data(as_text=True))
        self.assertEqual(response.get_json(), {
            'error': 'config_storage_unavailable',
            'message': 'Onboarding preferences require database-backed configuration storage.',
        })
        self.assertNotIn('sensitive database detail', response.get_data(as_text=True))

    def test_post_onboarding_maps_sqlalchemy_failures_to_safe_storage_error(self):
        self.assertEqual(self._save_personal_favorite().status_code, 200)

        for method_name in ('execute', 'flush', 'commit'):
            sensitive_detail = f'sensitive {method_name} detail'
            with self.subTest(method_name=method_name):
                with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
                    headers = self._csrf_headers()
                with self._env_patch(), \
                     patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'), \
                     patch.object(
                         db_engine,
                         'session_scope',
                         self._failing_onboarding_session_scope(method_name, sensitive_detail),
                     ):
                    response = self.client.post(
                        '/api/me/onboarding',
                        json={'onboardingDone': True},
                        headers=headers,
                    )

                self.assertEqual(response.status_code, 503, response.get_data(as_text=True))
                self.assertEqual(response.get_json(), {
                    'error': 'config_storage_unavailable',
                    'message': 'Onboarding preferences require database-backed configuration storage.',
                })
                self.assertNotIn(sensitive_detail, response.get_data(as_text=True))

    def test_post_onboarding_requires_requested_with_and_token_bound_csrf(self):
        self.assertEqual(self._save_personal_favorite().status_code, 200)
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            csrf_headers = self._csrf_headers()
            missing_requested_with = self.client.post(
                '/api/me/onboarding',
                json={'onboardingDone': True},
                headers={'X-CSRF-Token': csrf_headers['X-CSRF-Token']},
            )
            missing_csrf = self.client.post(
                '/api/me/onboarding',
                json={'onboardingDone': True},
                headers={'X-Requested-With': 'jira-execution-planner'},
            )

        self.assertEqual(missing_requested_with.status_code, 403, missing_requested_with.get_data(as_text=True))
        self.assertEqual(missing_csrf.status_code, 403, missing_csrf.get_data(as_text=True))

    def test_post_onboarding_requires_authentication_with_safe_login_url(self):
        unauthenticated_client = jira_server.app.test_client()
        with self._env_patch(), patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'):
            response = unauthenticated_client.post(
                '/api/me/onboarding',
                json={'onboardingDone': True},
                headers={'X-Requested-With': 'jira-execution-planner'},
            )

        self.assertEqual(response.status_code, 401, response.get_data(as_text=True))
        self.assertEqual(response.get_json()['error'], 'auth_required')
        self.assertEqual(response.get_json()['loginUrl'], '/login?reason=session_expired')
        self.assertNotIn('code=', response.get_json()['loginUrl'])
        self.assertNotIn('state=', response.get_json()['loginUrl'])

    def test_post_onboarding_is_isolated_per_authenticated_user(self):
        self.assertEqual(self._save_personal_favorite().status_code, 200)
        self._install_session('session-2', 'account-2', self.other_connection_id)
        self.assertEqual(self._save_personal_favorite().status_code, 200)
        self._install_session('session-1', 'account-1', self.connection_id)

        saved = self._post_onboarding({'onboardingDone': True})
        self._install_session('session-2', 'account-2', self.other_connection_id)
        other_preferences = self._get_groups_config(fallback={'version': 1}).get_json()['preferences']

        self.assertEqual(saved.status_code, 200, saved.get_data(as_text=True))
        self.assertEqual(saved.get_json(), {
            'completedOnboardingModules': [
                'catch-up',
                'configuration',
                'planning',
                'board',
                'statistics',
            ],
            'onboardingDone': True,
        })
        self.assertFalse(other_preferences['onboardingDone'])

    def test_post_onboarding_is_isolated_per_authenticated_workspace(self):
        self.assertEqual(self._save_personal_favorite().status_code, 200)
        with self.factory() as session:
            other_workspace = models.Workspace(
                environment_key='other-workspace',
                name='Other Workspace',
                jira_site_url='https://other.example.atlassian.net',
                jira_cloud_id='cloud-2',
                created_by='test',
            )
            session.add(other_workspace)
            session.flush()
            other_connection = models.AuthConnection(
                user_id=self.user_id,
                workspace_id=other_workspace.id,
                provider='atlassian_oauth',
                site_url=other_workspace.jira_site_url,
                cloud_id=other_workspace.jira_cloud_id,
                scopes=FULL_OAUTH_SCOPE.split(),
                scope_provenance='provider',
                status='active',
                token_version=1,
                expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
            )
            session.add(other_connection)
            session.commit()
            other_workspace_id = other_workspace.id
            other_connection_id = other_connection.id

        self._install_session(
            'session-other-workspace',
            'account-1',
            other_connection_id,
            site_url='https://other.example.atlassian.net',
            cloud_id='cloud-2',
        )
        self.assertEqual(self._save_personal_favorite().status_code, 200)
        self._install_session('session-1', 'account-1', self.connection_id)

        saved = self._post_onboarding({'onboardingDone': True})

        self.assertEqual(saved.status_code, 200, saved.get_data(as_text=True))
        with self.factory() as session:
            rows = {
                row.workspace_id: row
                for row in session.query(models.UserGroupPreference).filter_by(user_id=self.user_id)
            }
        self.assertTrue(rows[self.workspace_id].onboarding_done)
        self.assertFalse(rows[other_workspace_id].onboarding_done)


if __name__ == '__main__':
    unittest.main()

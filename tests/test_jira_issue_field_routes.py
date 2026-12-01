import unittest
from unittest.mock import patch

from backend.auth.context import RequestAuthContext
from backend.auth.jira_auth import AuthError
from backend.routes import eng_routes
from backend.services.jira_issue_field_edits import (
    FieldEditInputError,
    FieldEditServiceError,
    load_editable_field,
)
import jira_server
from tests.oauth_test_helpers import FULL_OAUTH_SCOPE, install_oauth_session, set_up_db_oauth
from tests.db_oauth_test_helpers import seed_db_actor
from backend.auth.db_context import resolve_db_request_auth_context, invalidate_auth_status_cache
from backend.db import engine as db_engine, models


class FakeResponse:
    def __init__(self, status_code=200, payload=None):
        self.status_code = status_code
        self._payload = payload if payload is not None else {}

    def json(self):
        return self._payload


def verified_context(*, account_id="account-1", workspace_id="workspace-1",
                     cloud_id="cloud-1", scopes=FULL_OAUTH_SCOPE,
                     verified=True, connection_id=None, display_name=""):
    return RequestAuthContext(
        auth_mode="atlassian_oauth",
        user_id=f"user:{account_id}",
        stable_subject=account_id,
        atlassian_account_id=account_id,
        workspace_id=workspace_id,
        auth_connection_id=connection_id or f"local-oauth-connection:{account_id}",
        cloud_id=cloud_id,
        site_url=f"https://{cloud_id}.example.test",
        token_version="1",
        account_status="active",
        is_admin=False,
        display_name=display_name,
        granted_scopes=tuple(scopes.split()),
        granted_scopes_verified=verified,
    )


def persisted_verified_context(**kwargs):
    """Translate test descriptors into persisted identity; supplied DB ids are never authority."""
    descriptor = verified_context(**kwargs)
    with db_engine.session_scope() as db:
        actor = seed_db_actor(db,
            workspace={'cloud_id': descriptor.cloud_id, 'site_url': descriptor.site_url},
            account_identity={'account_id': descriptor.atlassian_account_id,
                              'display_name': descriptor.display_name},
            token_data={'scope': ' '.join(descriptor.granted_scopes)})
        connection = db.get(models.AuthConnection, actor.connection_id)
        connection.scope_provenance = 'provider' if descriptor.granted_scopes_verified else 'unknown'
    invalidate_auth_status_cache()
    return resolve_db_request_auth_context(actor.session_payload)


class JiraIssueFieldRouteTests(unittest.TestCase):
    def setUp(self):
        jira_server.app.config["TESTING"] = True
        jira_server.app.secret_key = "test-secret"
        set_up_db_oauth(self)
        site_patch = patch.object(jira_server, 'JIRA_URL', jira_server.JIRA_URL)
        site_patch.start()
        self.addCleanup(site_patch.stop)
        self.client = jira_server.app.test_client()
        self.context = self._context()

    def _install_context(self, context):
        # The configured Jira site follows the signed-in connection's site.
        jira_server.JIRA_URL = context.site_url
        with self.client.session_transaction() as cookie:
            cookie['db_oauth_session'] = {'db_browser_session_id': context.browser_session_id}

    def _context(self, **kwargs):
        context = persisted_verified_context(**kwargs)
        self._install_context(context)
        return context

    def oauth_mode(self):
        return patch.object(jira_server, "JIRA_AUTH_MODE", "atlassian_oauth")

    def csrf_token(self):
        with self.oauth_mode():
            response = self.client.get("/api/auth/csrf", headers={"X-Requested-With": "jira-execution-planner"})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return response.get_json()["csrfToken"]

    def write_headers(self):
        return {
            "X-Requested-With": "jira-execution-planner",
            "X-CSRF-Token": self.csrf_token(),
        }

    def mutation_payload(self):
        return {
            "field": "storyPoints", "value": 1.5, "baseValue": 1,
            "baseUpdated": "2026-09-08T10:00:00.000+0000",
            "mappingRevision": "revision-1",
        }

    def test_metadata_requires_requested_with_before_service(self):
        with self.oauth_mode(), patch.object(
            eng_routes, "load_editable_field", side_effect=AssertionError("service reached"),
        ):
            response = self.client.get("/api/issues/DEMO-1/editable-fields?field=assignee")
        self.assertEqual(response.status_code, 403, response.get_data(as_text=True))
        self.assertEqual(response.get_json()["error"], "csrf_required")
        self.assertEqual(response.headers["Cache-Control"], "no-store")

    def test_sprint_read_and_write_share_the_server_board_and_custom_field(self):
        headers = self.write_headers()
        field_id = "customfield_19001"
        future = {"id": 2, "name": "Synthetic Sprint", "state": "future"}
        issue_fields = {"issuetype": {"name": "Story", "subtask": False}, "updated": "before", field_id: []}
        read_responses = [
            FakeResponse(payload={"fields": issue_fields}),
            FakeResponse(payload={"fields": {field_id: {
                "operations": ["set"],
                "schema": {"type": "array", "custom": "com.pyxis.greenhopper.jira:gh-sprint"},
            }}}),
            FakeResponse(payload={"issues": [{"key": "DEMO-1"}], "isLast": True}),
            FakeResponse(payload={"startAt": 0, "isLast": True, "values": [future]}),
        ]
        with self.oauth_mode(), \
             patch.object(jira_server, "get_sprint_field_id", return_value=field_id), \
             patch.object(jira_server, "get_effective_board_id", return_value="31"), \
             patch.object(eng_routes, "clear_jira_issue_status_caches"), \
             patch.object(jira_server, "current_jira_request", side_effect=[
                 *read_responses, *read_responses, FakeResponse(204),
                 FakeResponse(payload={"fields": {**issue_fields, "updated": "after", field_id: [future]}}),
             ]) as jira:
            metadata = self.client.get("/api/issues/DEMO-1/editable-fields?field=sprint", headers=headers)
            self.assertEqual(metadata.status_code, 200, metadata.get_json())
            base = metadata.get_json()
            self.assertEqual(base["options"], [future])
            saved = self.client.post("/api/issues/DEMO-1/field", headers=headers, json={
                "field": "sprint", "value": future["id"], "baseValue": base["currentValue"],
                "baseUpdated": base["baseUpdated"], "mappingRevision": base["mappingRevision"],
            })
        self.assertEqual(saved.status_code, 200, saved.get_json())
        self.assertEqual(saved.get_json()["value"], [future])
        self.assertEqual([call.args[1] for call in jira.call_args_list if "/board/" in call.args[1]], [
            "/rest/software/1.0/board/31/issue", "/rest/agile/1.0/board/31/sprint",
        ] * 2)
        writes = [call for call in jira.call_args_list if call.args[0] == "PUT"]
        self.assertEqual([call.args[1] for call in writes], ["/rest/api/3/issue/DEMO-1"])
        self.assertEqual(writes[0].kwargs["json_body"], {"fields": {field_id: future["id"]}})

    def test_metadata_regular_non_admin_uses_context_and_server_field_ids(self):
        context = self._context()
        captured = {}

        def fake_load(issue_key, field, *, jira_request, context, field_ids):
            captured.update(issue_key=issue_key, field=field, jira_request=jira_request,
                            context=context, field_ids=field_ids)
            return {
                "issueKey": issue_key, "field": field, "editable": True, "reason": None,
                "currentValue": 3, "baseUpdated": "updated", "mappingRevision": "revision",
                "me": None,
            }

        with self.oauth_mode(), \
             patch.object(jira_server, "get_story_points_field_id", return_value="customfield_98765"), \
             patch.object(jira_server, "get_delivery_owner_field_id", return_value="customfield_24680"), \
             patch.object(jira_server, "get_team_field_id", return_value="customfield_13579"), \
             patch.object(eng_routes, "load_editable_field", side_effect=fake_load):
            response = self.client.get(
                "/api/issues/DEMO-1/editable-fields?field=storyPoints",
                headers={"X-Requested-With": "jira-execution-planner"},
            )
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual(captured["context"], context)
        self.assertIs(captured["jira_request"], jira_server.current_jira_request)
        self.assertEqual(captured["field_ids"], {
            "assignee": "assignee", "deliveryOwner": "customfield_24680",
            "storyPoints": "customfield_98765",
            "summary": "summary", "team": "customfield_13579",
        })
        self.assertEqual(response.headers["Cache-Control"], "no-store")

    def test_search_and_update_require_csrf_and_requested_with(self):
        calls = [
            ("/api/issues/DEMO-1/user-options", {"field": "assignee", "query": "alpha"}),
            ("/api/issues/DEMO-1/field", self.mutation_payload()),
        ]
        for path, payload in calls:
            with self.subTest(path=path, case="missing_requested_with"), self.oauth_mode():
                response = self.client.post(path, json=payload)
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.get_json()["error"], "csrf_required")
            with self.subTest(path=path, case="missing_csrf"), self.oauth_mode():
                response = self.client.post(
                    path, json=payload,
                    headers={"X-Requested-With": "jira-execution-planner"},
                )
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.get_json()["error"], "csrf_required")
            with self.subTest(path=path, case="invalid_csrf"), self.oauth_mode():
                response = self.client.post(path, json=payload, headers={
                    "X-Requested-With": "jira-execution-planner", "X-CSRF-Token": "bad",
                })
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.get_json()["error"], "csrf_required")

    def test_all_routes_reject_basic_before_service_or_body_parsing(self):
        with patch.object(jira_server, "JIRA_AUTH_MODE", "basic"), \
             patch.object(eng_routes, "load_editable_field", side_effect=AssertionError("service reached")), \
             patch.object(eng_routes, "search_field_users", side_effect=AssertionError("service reached")), \
             patch.object(eng_routes, "update_issue_field", side_effect=AssertionError("service reached")):
            responses = [
                self.client.get("/api/issues/DEMO-1/editable-fields?field=assignee"),
                self.client.post("/api/issues/DEMO-1/user-options", data="{", content_type="application/json"),
                self.client.post("/api/issues/DEMO-1/field", data="{", content_type="application/json"),
            ]
        for response in responses:
            self.assertEqual(response.status_code, 503, response.get_data(as_text=True))
            self.assertEqual(response.get_json()["error"], "runtime_auth_unsupported")
            self.assertEqual(response.headers["Cache-Control"], "no-store")

    def test_search_regular_user_passes_exact_context_and_field_ids(self):
        context = self._context(account_id="user-a", workspace_id="workspace-a", cloud_id="cloud-a")
        captured = {}

        def fake_search(issue_key, payload, *, jira_request, context, field_ids):
            captured.update(issue_key=issue_key, payload=payload, context=context, field_ids=field_ids)
            return {"issueKey": issue_key, "field": payload["field"], "options": [], "limited": True}

        with self.oauth_mode(), \
             patch.object(jira_server, "get_story_points_field_id", return_value="customfield_sp"), \
             patch.object(jira_server, "get_delivery_owner_field_id", return_value="customfield_owner"), \
             patch.object(eng_routes, "search_field_users", side_effect=fake_search):
            response = self.client.post(
                "/api/issues/DEMO-1/user-options",
                json={"field": "assignee", "query": "alpha"},
                headers=self.write_headers(),
            )
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual(captured["context"], context)
        self.assertEqual(captured["field_ids"]["deliveryOwner"], "customfield_owner")

    def test_update_reloads_field_ids_at_request_entry_and_injects_invalidation(self):
        context = self._context()
        captured = {}

        def fake_update(issue_key, payload, *, jira_request, context, field_ids, invalidate):
            captured.update(issue_key=issue_key, payload=payload, context=context,
                            field_ids=field_ids, invalidate=invalidate)
            return {
                "issueKey": issue_key, "field": payload["field"], "result": "success",
                "value": payload["value"], "updated": "new-updated",
            }

        with self.oauth_mode(), \
             patch.object(jira_server, "get_story_points_field_id", return_value="customfield_changed"), \
             patch.object(jira_server, "get_delivery_owner_field_id", return_value="customfield_owner"), \
             patch.object(eng_routes, "update_issue_field", side_effect=fake_update):
            response = self.client.post(
                "/api/issues/DEMO-1/field", json=self.mutation_payload(),
                headers=self.write_headers(),
            )
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual(captured["field_ids"]["storyPoints"], "customfield_changed")
        self.assertEqual(captured["context"], context)
        self.assertIs(captured["invalidate"], eng_routes.clear_jira_issue_status_caches)

    def test_update_rejects_three_decimal_story_points_before_jira(self):
        # The real service runs; the stale mapping revision stops a valid value before any Jira call.
        context = self._context()
        for value, status, error in ((0.755, 400, "invalid_value"), (0.75, 409, "field_mapping_changed")):
            payload = {**self.mutation_payload(), "value": value}
            with self.subTest(value=value), self.oauth_mode(), \
                 patch.object(jira_server, "get_story_points_field_id", return_value="customfield_sp"), \
                 patch.object(jira_server, "get_delivery_owner_field_id", return_value="customfield_owner"), \
                 patch.object(jira_server, "current_jira_request", side_effect=AssertionError("Jira reached")):
                response = self.client.post(
                    "/api/issues/DEMO-1/field", json=payload, headers=self.write_headers(),
                )
            self.assertEqual(response.status_code, status, response.get_data(as_text=True))
            self.assertEqual(response.get_json()["error"], error)

    def test_people_and_story_point_routes_enforce_context_scope_provenance(self):
        read_only = "read:jira-work"
        cases = [
            ("GET", "/api/issues/DEMO-1/editable-fields?field=assignee", None,
             self._context(account_id='synthetic-scope-one', scopes=read_only), "read:jira-user", "missing_oauth_scope"),
            ("GET", "/api/issues/DEMO-1/editable-fields?field=storyPoints", None,
             self._context(account_id='synthetic-scope-two', scopes=read_only, verified=False), "provenance", "auth_required"),
            ("POST", "/api/issues/DEMO-1/field", self.mutation_payload(),
             self._context(account_id="synthetic-scope-three", scopes="read:jira-work"), "write:jira-work", "missing_oauth_scope"),
        ]
        for method, path, payload, context, label, expected_error in cases:
            self._install_context(context)
            with self.subTest(label=label), self.oauth_mode(), \
                 patch.object(jira_server, "ATLASSIAN_SCOPES", read_only), \
                 patch.object(eng_routes, "load_editable_field", side_effect=AssertionError("service reached")), \
                 patch.object(eng_routes, "update_issue_field", side_effect=AssertionError("service reached")):
                headers = {"X-Requested-With": "jira-execution-planner"}
                if method == "POST":
                    headers["X-CSRF-Token"] = self.csrf_token()
                response = self.client.open(path, method=method, json=payload, headers=headers)
            self.assertEqual(response.status_code, 401, response.get_data(as_text=True))
            self.assertEqual(response.get_json()["error"], expected_error)

    def test_revoked_auth_remains_terminal_401(self):
        with db_engine.session_scope() as db:
            db.get(models.AuthConnection, self.context.auth_connection_id).status = 'revoked'
        invalidate_auth_status_cache()
        response = self.client.get('/api/issues/DEMO-1/editable-fields?field=assignee',
            headers={'X-Requested-With': 'jira-execution-planner'})
        self.assertEqual(response.status_code, 401, response.get_data(as_text=True))
        self.assertEqual(response.get_json()["error"], "auth_connection_revoked")
        self.assertEqual(response.get_json()["recoveryUrl"], "/auth/reconnect")

    def test_service_auth_failure_uses_global_recovery_contract(self):
        with self.oauth_mode(), patch.object(
            eng_routes,
            "update_issue_field",
            side_effect=AuthError("auth_required", "raw upstream response"),
        ):
            response = self.client.post(
                "/api/issues/DEMO-1/field", json=self.mutation_payload(),
                headers=self.write_headers(),
            )
        self.assertEqual(response.status_code, 401, response.get_data(as_text=True))
        self.assertEqual(response.get_json(), {
            "error": "auth_required",
            "message": "Your Jira sign-in expired. Sign in again to continue.",
            "loginUrl": "/login?reason=session_expired",
        })

    def test_invalid_json_and_service_errors_are_sanitized(self):
        with self.oauth_mode():
            invalid = self.client.post(
                "/api/issues/DEMO-1/user-options", data="[1]", content_type="application/json",
                headers=self.write_headers(),
            )
        self.assertEqual(invalid.status_code, 400)
        self.assertEqual(invalid.get_json(), {"error": "invalid_json"})

        error = FieldEditServiceError(
            "stale_issue", 409,
            details={
                "issueKey": "DEMO-1", "field": "storyPoints", "currentValue": 3,
                "baseUpdated": "updated", "mappingRevision": "revision",
                "raw": "must not leak",
            },
        )
        with self.oauth_mode(), patch.object(eng_routes, "update_issue_field", side_effect=error):
            response = self.client.post(
                "/api/issues/DEMO-1/field", json=self.mutation_payload(),
                headers=self.write_headers(),
            )
        self.assertEqual(response.status_code, 409, response.get_data(as_text=True))
        self.assertEqual(response.get_json(), {
            "error": "stale_issue", "issueKey": "DEMO-1", "field": "storyPoints",
            "currentValue": 3, "baseUpdated": "updated", "mappingRevision": "revision",
        })

    def test_input_errors_map_to_400_and_all_responses_are_no_store(self):
        with self.oauth_mode(), patch.object(
            eng_routes, "search_field_users", side_effect=FieldEditInputError("invalid_query"),
        ):
            response = self.client.post(
                "/api/issues/DEMO-1/user-options",
                json={"field": "assignee", "query": "bad"},
                headers=self.write_headers(),
            )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json(), {"error": "invalid_query"})
        self.assertEqual(response.headers["Cache-Control"], "no-store")

    def test_two_users_and_sites_are_not_replaced_by_payload_identity(self):
        observed = []

        def fake_load(issue_key, field, *, jira_request, context, field_ids):
            observed.append((context.user_id, context.workspace_id, context.cloud_id))
            return {
                "issueKey": issue_key, "field": field, "editable": True, "reason": None,
                "currentValue": None, "baseUpdated": "updated", "mappingRevision": "revision",
                "me": None,
            }

        contexts = [
            self._context(account_id="a", workspace_id="workspace-a", cloud_id="cloud-a"),
            self._context(account_id="b", workspace_id="workspace-b", cloud_id="cloud-b"),
        ]
        for context in contexts:
            self._install_context(context)
            with self.oauth_mode(), \
                 patch.object(eng_routes, "load_editable_field", side_effect=fake_load):
                response = self.client.get(
                    "/api/issues/DEMO-1/editable-fields?field=storyPoints",
                    headers={"X-Requested-With": "jira-execution-planner"},
                )
            self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual(observed, [(context.user_id, context.workspace_id, context.cloud_id) for context in contexts])
        self.assertNotEqual(contexts[0].user_id, contexts[1].user_id)
        self.assertNotEqual(contexts[0].workspace_id, contexts[1].workspace_id)


class CurrentJiraRequestCapturedContextTests(unittest.TestCase):
    def test_db_oauth_context_works_without_flask_request_or_forbidden_fallbacks(self):
        context = verified_context(
            account_id="db-user", workspace_id="workspace-db", cloud_id="cloud-db",
            connection_id="db-connection-1",
        )
        outbound = []

        def fake_request(method, url, **kwargs):
            outbound.append((method, url, kwargs))
            return FakeResponse(200, {"fields": {}})

        with patch.object(jira_server, "JIRA_AUTH_MODE", "atlassian_oauth"), \
             patch.object(jira_server, "db_oauth_session_data_for_auth_context", return_value={
                 "access_token": "synthetic-db-bearer", "refresh_token": "synthetic-refresh",
                 "expires_at": 9999999999,
             }), \
             patch.object(jira_server.HTTP_SESSION, "request", side_effect=fake_request), \
             patch.object(jira_server, "oauth_session_data", side_effect=AssertionError("local OAuth fallback reached")), \
             patch("builtins.open", side_effect=AssertionError("legacy file fallback reached")):
            response = jira_server.current_jira_request(
                "GET", "/rest/api/3/issue/DEMO-1", context=context, timeout=10,
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(outbound), 1)
        method, url, kwargs = outbound[0]
        self.assertEqual(method, "GET")
        self.assertEqual(url, "https://api.atlassian.com/ex/jira/cloud-db/rest/api/3/issue/DEMO-1")
        self.assertEqual(kwargs["headers"]["Authorization"], "Bearer synthetic-db-bearer")
        self.assertNotIn("Basic", kwargs["headers"]["Authorization"])

    def test_parallel_metadata_reads_reach_real_db_oauth_wrapper_without_request_context(self):
        context = verified_context(
            account_id="db-user", workspace_id="workspace-db", cloud_id="cloud-db",
            connection_id="db-connection-1", display_name="DB User",
        )
        outbound = []

        def fake_request(method, url, **kwargs):
            outbound.append((method, url, kwargs))
            if url.endswith("/editmeta"):
                return FakeResponse(200, {"fields": {"assignee": {
                    "operations": ["set"],
                    "schema": {"type": "user", "system": "assignee"},
                }}})
            if url.endswith("/user/assignable/search"):
                return FakeResponse(200, [{
                    "accountId": "db-user", "displayName": "DB User", "active": True,
                }])
            return FakeResponse(200, {"fields": {
                "issuetype": {"name": "Story", "subtask": False},
                "updated": "2026-09-08T10:00:00.000+0000",
                "assignee": None,
            }})

        with patch.object(jira_server, "JIRA_AUTH_MODE", "atlassian_oauth"), \
             patch.object(jira_server, "db_oauth_session_data_for_auth_context", return_value={
                 "access_token": "synthetic-db-bearer", "refresh_token": "synthetic-refresh",
                 "expires_at": 9999999999,
             }), \
             patch.object(jira_server.HTTP_SESSION, "request", side_effect=fake_request), \
             patch.object(jira_server, "oauth_session_data", side_effect=AssertionError("local OAuth fallback reached")):
            result = load_editable_field(
                "DEMO-1", "assignee", jira_request=jira_server.current_jira_request,
                context=context, field_ids={"assignee": "assignee"},
            )

        self.assertTrue(result["editable"])
        self.assertEqual(result["me"], {
            "accountId": "db-user", "displayName": "DB User", "eligibility": "eligible",
        })
        self.assertEqual(len(outbound), 3)
        self.assertTrue(all(
            call[2]["headers"]["Authorization"] == "Bearer synthetic-db-bearer"
            for call in outbound
        ))

    def test_local_context_rejects_without_file_or_transport_io(self):
        context = verified_context(account_id='local-user', cloud_id='cloud-local',
                                   connection_id='local-oauth-connection:session-local')
        with patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'), \
             patch('builtins.open', side_effect=AssertionError('No legacy file I/O')), \
             patch.object(jira_server.HTTP_SESSION, 'request', side_effect=AssertionError('No provider I/O')):
            with self.assertRaises(AuthError) as raised:
                jira_server.current_jira_request('GET', '/rest/api/3/issue/DEMO-1', context=context, timeout=10)
        self.assertEqual(raised.exception.code, 'auth_required')

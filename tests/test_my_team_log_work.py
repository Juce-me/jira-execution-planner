"""One-issue append with a real DB OAuth identity and synthetic Jira HTTP."""

import json
from datetime import datetime, timedelta, timezone

from sqlalchemy import event

import jira_server
from backend.routes import my_team_routes, my_team_log_work
from backend.services.epic_refresh import EpicRefreshLimiter
from backend.auth.jira_auth import ATLASSIAN_API_BASE
from backend.db import engine as db_engine, models
from backend.services import my_team, my_team_log_work as log, my_team_snapshot_store as store
from backend.services.my_team_transport import MyTeamBudget, MyTeamBudgetExhausted
from tests.test_my_team_roles import FakeResponse, MyTeamRouteCase, SPRINT, VIEWER, raise_forbidden, snapshot

WRITE = jira_server.current_jira_request
XRW = {'X-Requested-With': 'jira-execution-planner'}
PATH = '/api/my-team/worklogs/DEMO-107'
START = '2026-10-12T12:00:00.000+0300'


class LogWorkTests(MyTeamRouteCase):
    def setUp(self):
        super().setUp()
        self.patch(my_team_routes, 'WORKLOG_MISS_LIMITER', EpicRefreshLimiter(8, clock=lambda: self.now[0]))
        self.sent = []
        self.patch(jira_server, 'current_jira_request', WRITE)
        self.patch(jira_server, 'oauth_session_data', raise_forbidden)
        self.patch(jira_server, 'save_oauth_session', raise_forbidden)
        self.patch(jira_server, 'get_configured_issue_types', lambda: ['Story'])
        self.patch(jira_server, 'get_team_field_id', lambda: 'customfield_10001')
        self.patch(jira_server, 'get_sprint_field_id', lambda: 'customfield_10002')
        self.patch(jira_server, 'build_base_jql', lambda: 'project = DEMO')
        self.patch(jira_server, 'JQL_QUERY_TEMPLATE', '')
        self.patch(self.http, 'request', self.dispatch)
        engine = db_engine.get_engine()

        def forbid_service_token(_conn, _cursor, statement, *_args):
            self.assertNotIn('service_integration_tokens', statement.lower())

        event.listen(engine, 'before_cursor_execute', forbid_service_token)
        self.addCleanup(event.remove, engine, 'before_cursor_execute', forbid_service_token)
        self.rows = [{'id': 12, 'name': SPRINT, 'state': 'closed', 'startDate': '2026-10-22T08:33:00Z',
                      'endDate': '2027-01-01T23:00:00Z'},
                     {'id': 13, 'name': '2027Q1', 'state': 'active'}]
        self.snapshots['board:1'] = snapshot(self.rows)
        self.args = dict(group='g1', team='t-alpha', sprint=SPRINT, sprintId='12', ticket='CAP-1')
        self.issue = {'key': 'DEMO-107', 'id': '123', 'fields': {
            'customfield_10001': {'id': 't-alpha'}, 'customfield_10002': [{'id': 12}],
            'issuetype': {'name': 'Story'}, 'worklog': {'startAt': 0, 'total': 0, 'worklogs': []}}}
        self.current = dict(self.issue)
        self.jira.get_hook = self.current_issue
        self.jira.search_hook = self.search
        self.reply = FakeResponse(201, {'id': '456', 'author': {'accountId': VIEWER},
                                        'timeSpentSeconds': 1800, 'started': START})

    def current_issue(self, path, params):
        if path == '/rest/api/3/issue/123/worklog' and 'worklog' in self.issue['fields']:
            return FakeResponse(200, self.issue['fields']['worklog'])
        if path == '/rest/api/3/serverInfo':
            return FakeResponse(200, {'serverTimeZone': 'Europe/Helsinki'})
        if path == '/rest/api/3/issue/DEMO-107':
            return FakeResponse(200, self.current)

    def search(self, payload, _index):
        if 'issuetype' in payload['fields']:
            return FakeResponse(200, {'issues': [self.issue], 'isLast': True})

    def dispatch(self, method, url, **kwargs):
        self.sent.append((method, url, kwargs))
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply

    def draft(self):
        self.assertEqual(self.teams().status_code, 200)
        result = self.client.get('/api/my-team/worklogs', query_string=self.args)
        self.assertEqual(result.status_code, 200, result.get_json())
        my_team.CANDIDATE_CACHE.clear()
        self.jira.calls.clear()
        return dict(issueId='123', writeContext=result.get_json()['writeContext'], started=START, timeSpentSeconds=1800)

    def headers(self):
        token = self.client.get('/api/auth/csrf', headers=XRW).get_json()['csrfToken']
        return {**XRW, 'X-CSRF-Token': token}

    def post(self, body, headers=None, args=None):
        return self.client.post(PATH, query_string=self.args if args is None else args,
                                headers=self.headers() if headers is None else headers,
                                data=json.dumps(body) if isinstance(body, dict) else body, content_type='application/json')

    def test_overlapping_append_is_refused_before_jira_and_releases_after_completion(self):
        body = self.draft()
        with my_team_log_work._reserve_append(self.context, self.issue['key']):
            result = self.post(body)
            self.assertEqual(result.status_code, 409)
            self.assertEqual(result.get_json()['error'], 'worklog_pending')
            self.assertFalse(self.jira.calls)
            self.assertFalse(self.sent)
        self.assertEqual(self.post(body).status_code, 201)

    def test_past_sprint_cold_append_and_csrf_replay(self):
        body, headers = self.draft(), self.headers()
        result = self.post(body, headers)
        self.assertEqual(result.status_code, 201, result.get_json())
        self.assertEqual(result.headers['Cache-Control'], 'no-store')
        self.assertRegex(result.get_json()['receipt'], '^[0-9a-f]{64}$')
        self.assertTrue(result.get_json()['inRoster'])
        self.assertEqual(self.post(body, headers).status_code, 403)
        self.assertEqual(len(self.sent), 1)
        self.assertIn('key = "DEMO-107"', self.jira.searches()[-1]['jql'])

    def test_input_scope_and_session_drift_never_reach_jira(self):
        body = self.draft()
        self.assertEqual(self.post(body, XRW).status_code, 403)
        self.assertEqual(self.post(body, {'X-CSRF-Token': self.headers()['X-CSRF-Token']}).status_code, 403)
        for args in ({k: v for k, v in self.args.items() if k != 'ticket'}, dict(self.args, refresh='true'),
                     dict(self.args, team=['t-alpha', 't-beta'])):
            self.assertEqual(self.post(body, args=args).status_code, 400)
        self.assertEqual(self.post({k: v for k, v in body.items() if k != 'issueId'}).status_code, 400)
        for change in ({'issueId': 123}, {'issueId': '0'}, {'issueId': '123/other'}, {'author': VIEWER}, {'configuration': {}}, {'started': '2026-10-01T00:00:00'},
                       {'started': '2027-01-01T00:00:00Z'}, {'started': '2026-09-30T23:30:00-0500'},
                       {'started': '2027-01-01T01:00:00+0300'}, {'timeSpentSeconds': True}, {'timeSpentSeconds': 61},
                       {'timeSpentSeconds': 60 * 2**53}, {'timeSpentSeconds': 0}):
            self.assertIn(self.post(dict(body, **change)).status_code, (400, 422))
        self.assertEqual(self.post('{"started":"x",' + json.dumps(body)[1:]).status_code, 400)
        self.assertEqual(self.post(body, args=dict(self.args, ticket='CAP-9')).status_code, 409)
        self.assertEqual(self.post(dict(body, writeContext='0'*64)).status_code, 409)
        self.snapshots['board:1'] = snapshot(self.rows, refresh_status='pending')
        self.assertEqual(self.post(body).status_code, 503)
        self.snapshots['board:1'] = snapshot(self.rows)
        self.sign_in('acc-other')
        self.assertEqual(self.post(body).status_code, 409)
        self.assertFalse(self.http_calls() or self.sent)

    def test_site_change_invalidates_proof_even_with_new_csrf(self):
        body = self.draft()
        self.sign_in(VIEWER, cloud_id='cloud-2')
        self.assertEqual(self.post(body).status_code, 409)
        self.assertFalse(self.http_calls() or self.sent)

    def test_generation_changes_after_proof_before_append(self):
        body = self.draft()

        def invalidate(payload, index):
            if 'worklog' in payload['fields']:
                my_team.invalidate_my_team(self.context, 'g1')
            return self.search(payload, index)

        self.jira.search_hook = invalidate
        self.assertEqual(self.post(body).status_code, 409)
        self.assertFalse(self.sent)

    def test_foreign_issue_detail_stops_at_two_pages(self):
        body = self.draft()
        del self.issue['fields']['worklog']
        self.issue['fields']['customfield_10001'] = 't-beta'
        offsets = []

        def page(path, params):
            if path.endswith('/worklog'):
                offset = params['startAt']
                offsets.append(offset)
                row = dict(self.reply.json(), id=str(offset + 1), author={'accountId': 'other'})
                return FakeResponse(200, {'startAt': offset, 'total': 3, 'worklogs': [row]})

        self.jira.get_hook = lambda path, params: self.current_issue(path, params) or page(path, params)
        self.assertEqual(self.post(body).status_code, 409)
        self.assertEqual(offsets, [0, 1])
        self.assertFalse(self.sent)

    def test_reconciled_search_refuses_stale_configured_label_membership(self):
        self.patch(jira_server, 'build_base_jql', lambda: 'project = DEMO AND labels = planned')
        body = self.draft()

        def lagged(payload, index):
            if payload.get('reconcileIssues') == '123' and 'labels = planned' in payload['jql']:
                return FakeResponse(200, {'issues': [], 'isLast': True})
            return self.search(payload, index)

        self.jira.search_hook = lagged
        self.assertEqual(self.post(body).status_code, 404)
        self.assertEqual(self.jira.searches()[-1]['reconcileIssues'], '123')
        self.assertFalse(self.sent)

    def test_current_key_alias_and_reused_key_fail_closed(self):
        body = self.draft()
        self.current['key'] = 'DEMO-108'
        self.assertEqual(self.post(body).status_code, 409)
        self.assertFalse(any('worklog' in query['fields'] for query in self.jira.searches()))
        self.current.update(key='DEMO-107', fields=dict(self.issue['fields'], customfield_10001='outside'))
        self.assertEqual(self.post(body).status_code, 409)
        self.current.update(id='456', fields=self.issue['fields'])
        self.assertEqual(self.post(body).status_code, 409)
        self.assertFalse(self.sent)

    def test_reused_key_with_agreeing_live_reads_cannot_replace_the_draft_target(self):
        body = self.draft()
        self.current['id'] = self.issue['id'] = '999'
        self.assert_error(self.post(body), 409, 'worklog_context_changed')
        self.assertFalse(self.sent)

    def test_legacy_sprint_mapping_drift_refuses_draft_before_jira(self):
        body = self.draft()
        self.patch(jira_server, 'get_sprint_field_id', lambda: 'customfield_10003')
        self.assert_error(self.post(body), 409, 'worklog_context_changed')
        self.assertFalse(self.jira.calls or self.sent)

    def test_stale_capacity_search_cannot_grant_roster_access_or_write(self):
        body = self.draft()
        valid = self.jira.get('/rest/api/3/issue/CAP-1').json()
        for key, project, summary in (
                ('CAP-2', 'CAP', f'Team info {SPRINT} - Alpha'),
                ('CAP-1', 'ELSE', f'Team info {SPRINT} - Alpha'),
                ('CAP-1', 'CAP', f'Team info {SPRINT} - Beta'),
                ('CAP-1', 'CAP', 'Team info 2026Q3 - Alpha')):
            def stale(path, params):
                if path == '/rest/api/3/issue/CAP-1':
                    self.assertIn('summary', params['fields'])
                    self.assertIn('project', params['fields'])
                    fields = dict(valid['fields'], project={'key': project}, summary=summary)
                    return FakeResponse(200, dict(valid, key=key, fields=fields))
                return self.current_issue(path, params)
            self.jira.get_hook = stale
            self.assert_error(self.post(body), 409, 'worklog_context_changed')
            self.assert_error(self.client.get('/api/my-team/worklogs', query_string=self.args),
                              409, 'worklog_context_changed')
        self.assertFalse(self.sent)

    def test_saved_ticket_leaving_physical_sprint_settles_receipt_only_after_direct_confirmation(self):
        reply = self.post(self.draft()).get_json()

        def moved(path, params):
            if path == '/rest/api/3/issue/123':
                return FakeResponse(200, dict(self.issue, fields=dict(self.issue['fields'], customfield_10002=[{'id': 13}])))
            return self.current_issue(path, params)

        self.jira.get_hook = moved
        self.jira.search_hook = lambda payload, _: (
            FakeResponse(200, {'issues': [], 'isLast': True}) if 'issuetype' in payload['fields'] else None)
        self.now[0] += 61
        read = self.client.get('/api/my-team/worklogs', query_string=self.args,
                               headers={'X-Worklog-Receipts': reply['receipt']})
        self.assertEqual(read.status_code, 200, read.get_json())
        self.assertEqual(read.get_json()['snapshot']['memberSeconds'][VIEWER], 0)
        self.assertTrue(any(call[1] == '/rest/api/3/issue/123' for call in self.jira.gets()))
        with db_engine.session_scope() as db:
            self.assertEqual(db.get(store.Target, (store.partition(self.context), '123')).pending, [])
        self.assertEqual(len(self.sent), 1)

    def test_deleted_log_requires_its_own_deletion_evidence(self):
        reply = self.post(self.draft()).get_json()
        deleted = '999'

        def feed(path, params):
            if path == '/rest/api/3/worklog/deleted':
                now = int(datetime.now(timezone.utc).timestamp() * 1000)
                return FakeResponse(200, {'since': params['since'], 'until': now, 'lastPage': True,
                                          'values': [{'worklogId': int(deleted), 'updatedTime': now}]})
            return self.current_issue(path, params)

        self.jira.get_hook = feed
        self.now[0] += 61
        read = self.client.get('/api/my-team/worklogs', query_string=self.args)
        self.assert_error(read, 503, 'worklog_pending')
        deleted = self.reply.json()['id']
        self.now[0] += 61
        read = self.client.get('/api/my-team/worklogs', query_string=self.args,
                               headers={'X-Worklog-Receipts': reply['receipt']})
        self.assertEqual(read.status_code, 200, read.get_json())
        self.assertEqual(read.get_json()['snapshot']['memberSeconds'][VIEWER], 0)
        with db_engine.session_scope() as db:
            self.assertEqual(db.get(store.Target, (store.partition(self.context), '123')).pending, [])
        self.assertEqual(len(self.sent), 1)

    def test_second_tab_cannot_publish_zero_before_receipt_is_observed(self):
        body = self.draft()
        self.assertEqual(self.post(body).status_code, 201)
        self.now[0] += 61
        read = self.client.get('/api/my-team/worklogs', query_string=self.args)
        self.assert_error(read, 503, 'worklog_pending')
        self.issue['fields']['worklog'].update(total=1, worklogs=[self.reply.json()])
        self.now[0] += 61
        read = self.client.get('/api/my-team/worklogs', query_string=self.args)
        self.assertEqual(read.status_code, 200, read.get_json())
        self.assertEqual(read.get_json()['snapshot']['memberSeconds'][VIEWER], 1800)
        with db_engine.session_scope() as db:
            target = db.get(store.Target, (store.partition(self.context), '123'))
            self.assertEqual(target.pending, [])
            self.assertIsNone(target.reserved_at)

    def test_edited_log_after_append_reconciles_by_immutable_id_on_unfiltered_read(self):
        body = self.draft()
        reply = self.post(body).get_json()
        self.issue['fields']['worklog'].update(total=1, worklogs=[
            dict(self.reply.json(), started='2027-01-03T12:00:00.000+0200')])
        self.now[0] += 61
        read = self.client.get('/api/my-team/worklogs', query_string=self.args,
                               headers={'X-Worklog-Receipts': reply['receipt']})
        self.assertEqual(read.status_code, 200, read.get_json())
        self.assertEqual(read.get_json()['snapshot']['memberSeconds'][VIEWER], 0)
        self.assertEqual([call[2] for call in self.jira.gets() if call[1].endswith('/worklog')],
                         [{'startAt': 0, 'maxResults': 5000}])
        # A lost confirmation response or a different tab leaves the dated
        # receipt outstanding in the first tab after publication.
        self.now[0] += 61
        replay = self.client.get('/api/my-team/worklogs', query_string=self.args,
                                 headers={'X-Worklog-Receipts': reply['receipt']})
        self.assertEqual(replay.status_code, 200, replay.get_json())
        self.assertEqual(replay.get_json()['snapshot']['memberSeconds'][VIEWER], 0)
        self.assertEqual(len(self.sent), 1)

    def test_quarter_edges_keep_selected_date_in_jira_timezone_and_confirm_receipt(self):
        body = self.draft()
        for date, browser, jira in [('2026-10-01', '+1400', '+0300'), ('2026-12-31', '-1200', '+0200')]:
            expected = date + 'T12:00:00.000' + jira
            row = dict(self.reply.json(), started=expected)
            self.reply = FakeResponse(201, row)
            result = self.post(dict(body, started=date + 'T12:00:00.000' + browser))
            self.assertEqual(result.status_code, 201, result.get_json())
            self.assertEqual(self.sent[-1][2]['json']['started'], expected)
            self.issue['fields']['worklog'].update(total=1, worklogs=[row])
            self.now[0] += 61
            read = self.client.get('/api/my-team/worklogs', query_string=self.args,
                                   headers={'X-Worklog-Receipts': result.get_json()['receipt']})
            self.assertEqual(read.status_code, 200, read.get_json())
            self.assertTrue(read.get_json()['snapshot']['complete'], read.get_json())
            self.assertEqual(read.get_json()['snapshot']['memberSeconds'][VIEWER], 1800)

    def test_changed_jira_date_at_same_instant_does_not_confirm_or_repeat(self):
        body = self.draft()
        self.reply = FakeResponse(201, dict(self.reply.json(), started='2026-10-11T21:00:00.000-1200'))
        self.assert_error(self.post(body), 502, 'worklog_date_changed')
        self.assertEqual(len(self.sent), 1)

    def test_exact_issue_membership_and_other_team_evidence(self):
        body = self.draft()
        self.issue['key'] = 'DEMO-108'
        self.assertEqual(self.post(body).status_code, 409)
        self.issue['key'] = 'DEMO-107'
        fields = self.issue['fields']
        for field, value in (('customfield_10001', 'outside'), ('customfield_10002', [{'id': 14}]),
                             ('issuetype', {'name': 'Epic'})):
            original, fields[field] = fields[field], value
            self.assertEqual(self.post(body).status_code, 409)
            fields[field] = original
        fields['customfield_10001'] = 't-beta'
        self.assertEqual(self.post(body).status_code, 409)
        self.assertFalse(self.sent)
        fields['worklog'].update(total=1, worklogs=[self.reply.json()])
        self.assertEqual(self.post(body).status_code, 201)

    def test_rejections_and_ambiguous_dispatch_never_retry(self):
        body = self.draft()
        for value in (307, 308, 500, 503, TimeoutError(), 201, 400, 403, 404, 429):
            self.sent.clear()
            self.reply = value if isinstance(value, Exception) else FakeResponse(value, {}, {'Retry-After': '4'})
            result = self.post(body)
            if value in (400, 403, 404, 429):
                self.assertEqual(result.status_code, value)
                if value == 429:
                    self.assertEqual(result.headers['Retry-After'], '4')
            else:
                self.assert_error(result, 502, 'worklog_outcome_unknown')
            self.assertEqual(len(self.sent), 1)
            self.assertFalse(self.sent[0][2]['allow_redirects'])

    def test_real_facade_outside_flask_refresh_exhaustion_and_exclusion(self):
        from types import SimpleNamespace
        scope = SimpleNamespace(viewer=VIEWER)
        body = log.parse_body(json.dumps(dict(issueId='123', writeContext='0'*64, started=START, timeSpentSeconds=1800)))
        budget = MyTeamBudget('log_work', base_session=self.http)
        for _ in range(18):
            budget.reserve()
        with db_engine.session_scope() as db:
            connection = db.get(models.AuthConnection, self.context.auth_connection_id)
            connection.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
        args = ('DEMO-107', '123', scope, (), body, budget, self.context, WRITE, 'g1')
        self.assertEqual(log.append(*args), dict(key='DEMO-107', worklogId='456', receipt=None, inRoster=False))
        self.assertEqual((len(self.http.posts), budget.attempts), (1, 20))
        method, url, kwargs = self.sent[0]
        self.assertEqual(method, 'POST')
        self.assertEqual(url, f'{ATLASSIAN_API_BASE}/ex/jira/{self.context.cloud_id}/rest/api/3/issue/123/worklog')
        self.assertEqual(kwargs['params'], {'adjustEstimate': 'leave'})
        self.assertEqual(kwargs['headers']['Authorization'], 'Bearer synthetic-refreshed')
        self.assertEqual(kwargs['json'], {'started': START, 'timeSpentSeconds': 1800})
        with self.assertRaises(MyTeamBudgetExhausted):
            log.append(*args)
        self.assertEqual(len(self.sent), 1)

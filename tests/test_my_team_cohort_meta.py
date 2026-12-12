"""#311 Task 4: the additive cohort `meta {capped, complete, epicsInScopeComplete}` on `GET /api/tasks-with-team-name`.

`meta` carries terminal-page evidence (spec section 7): a page is terminal only when it is a valid page with `isLast === true` and no
continuation token; a nonfinal page needs a nonempty unseen string token; anything else stops the search incomplete. A row count
proves nothing (an exactly-250 terminal result is complete and uncapped). The Initiative pager gains an additive sibling that applies
the same rule, always requests and serializes `components`, and requests and serializes `allocation` only when that field is mapped.
Synthetic data only; Jira is never called (the search seam is a recorder).
"""
import time
import unittest
from contextlib import ExitStack
from unittest.mock import Mock, patch

from tests.auth_mode_test_utils import force_db_oauth_mode

try:
    import jira_server
    from backend.services import alert_epics
    _IMPORT_ERROR = None
except ModuleNotFoundError as exc:  # pragma: no cover
    jira_server = None
    _IMPORT_ERROR = exc

TASK_QUERY = 'project=product&sprint=123&teamIds=team-1'
LEGACY_KEYS = {'issues', 'names', 'total', 'startAt', 'maxResults', 'epics', 'epicsInScope', 'teamFieldId'}


def _response(status, body):
    response = Mock()
    response.status_code = status
    response.json.return_value = body
    response.text = 'synthetic'
    return response


def _issue(index):
    return {'id': str(index), 'key': f'S-{index}', 'fields': {
        'summary': f'Story {index}', 'status': {'name': 'To Do'}, 'issuetype': {'name': 'Story'},
        'customfield_10004': 1, 'customfield_epic_link': None,
    }}


def _rows(start, count):
    return [_issue(index) for index in range(start, start + count)]


def _page(issues, *, is_last=True, token=None, omit_last=False, extra=None):
    body = {'issues': issues}
    if not omit_last:
        body['isLast'] = is_last
    if token is not None:
        body['nextPageToken'] = token
    body.update(extra or {})
    return _response(200, body)


def _epic_page(keys, *, is_last=True, token=None):
    body = {'issues': [{'key': key, 'fields': {'summary': key, 'status': {'name': 'To Do'}, 'labels': [],
                                                'components': [{'name': 'Payments'}], 'customfield_alloc': {'value': 'Run'}}}
                       for key in keys], 'isLast': is_last}
    if token is not None:
        body['nextPageToken'] = token
    return _response(200, body)


def _is_task_search(payload):
    return 'subtasks' in (payload.get('fields') or [])


@unittest.skipIf(jira_server is None, f'jira_server import unavailable: {_IMPORT_ERROR}')
class CohortMetaRouteTests(unittest.TestCase):
    def setUp(self):
        force_db_oauth_mode(self, jira_server)
        jira_server.app.testing = True
        self.client = jira_server.app.test_client()
        jira_server.TASKS_CACHE.clear()
        self.addCleanup(jira_server.TASKS_CACHE.clear)

    def get(self, task_pages, epic_pages=None, query=TASK_QUERY, path='/api/tasks-with-team-name'):
        task_pages = list(task_pages)
        epic_pages = list(epic_pages if epic_pages is not None else [_epic_page([])])
        task_payloads = []
        epic_payloads = []

        def search(payload, **_kwargs):
            if _is_task_search(payload):
                task_payloads.append(dict(payload))
                return task_pages.pop(0)
            epic_payloads.append(dict(payload))
            return epic_pages.pop(0)

        with ExitStack() as stack:
            for target, value in (
                ('build_base_jql', 'project = TEST'), ('get_selected_projects_typed', []),
                ('get_configured_issue_types', ['Story']), ('resolve_team_field_id', 'customfield_team'),
                ('resolve_epic_link_field_id', 'customfield_epic_link'), ('get_sprint_field_id', 'customfield_sprint'),
                ('get_project_track_field_id', 'customfield_track'), ('get_delivery_owner_field_id', ''),
                ('get_story_points_field_id', 'customfield_10004'),
            ):
                stack.enter_context(patch.object(jira_server, target, return_value=value))
            stack.enter_context(patch.object(jira_server, 'jira_search_request', Mock(side_effect=search)))
            stack.enter_context(patch.object(jira_server, 'fetch_epic_details_bulk', Mock(return_value={})))
            # Mutation dispatch must never run from a cohort read.
            stack.enter_context(patch.object(jira_server, 'current_jira_request', side_effect=AssertionError('no Jira mutation')))
            response = self.client.get(f'{path}?{query}')
        self.task_payloads = task_payloads
        self.epic_payloads = epic_payloads
        return response

    def meta(self, *args, **kwargs):
        response = self.get(*args, **kwargs)
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return response.get_json()['meta'], response.get_json()

    # --- shape -------------------------------------------------------------------------------------------------------------

    def test_meta_shape_is_additive_and_wire_total_stays_null(self):
        meta, body = self.meta([_page(_rows(0, 3))])
        self.assertEqual(set(meta), {'capped', 'complete', 'epicsInScopeComplete'})
        self.assertEqual(meta, {'capped': False, 'complete': True, 'epicsInScopeComplete': True})
        self.assertEqual(set(body), LEGACY_KEYS | {'meta'}, 'existing keys untouched, only `meta` added')
        self.assertIsNone(body['total'], 'the enhanced search sends no total and the wire keeps null')
        self.assertEqual(len(body['issues']), 3)

    # --- terminal-page rule (task collector) ---------------------------------------------------------------------------------

    def test_short_nonfinal_page_followed_by_terminal_page_is_complete(self):
        meta, body = self.meta([_page(_rows(0, 7), is_last=False, token='t1'), _page(_rows(7, 2))])
        self.assertEqual((meta['complete'], meta['capped']), (True, False))
        self.assertEqual(len(body['issues']), 9)
        self.assertEqual(self.task_payloads[1]['nextPageToken'], 't1')

    def test_empty_nonfinal_page_is_incomplete(self):
        meta, _ = self.meta([_page(_rows(0, 5), is_last=False, token='t1'), _page([], is_last=False, token='t2')])
        self.assertEqual((meta['complete'], meta['capped']), (False, False))
        self.assertEqual(len(self.task_payloads), 2, 'the search stops at the malformed page')

    def test_nonfinal_page_with_missing_token_is_incomplete(self):
        meta, body = self.meta([_page(_rows(0, 5), is_last=False)])
        self.assertEqual((meta['complete'], meta['capped']), (False, False))
        self.assertEqual(len(body['issues']), 5, 'rows already read stay in the response')

    def test_nonfinal_page_with_empty_token_is_incomplete(self):
        meta, _ = self.meta([_page(_rows(0, 5), is_last=False, token='')])
        self.assertEqual((meta['complete'], meta['capped']), (False, False))

    def test_last_page_with_a_token_is_contradictory_and_incomplete(self):
        meta, _ = self.meta([_page(_rows(0, 5), is_last=True, token='t1')])
        self.assertEqual((meta['complete'], meta['capped']), (False, False))
        self.assertEqual(len(self.task_payloads), 1)

    def test_non_boolean_or_absent_is_last_is_incomplete(self):
        for page in (_page(_rows(0, 2), omit_last=True, token='t1'), _page(_rows(0, 2), extra={'isLast': 'true'}),
                     _page(_rows(0, 2), omit_last=True)):
            with self.subTest(body=page.json.return_value):
                jira_server.TASKS_CACHE.clear()
                meta, _ = self.meta([page])
                self.assertEqual((meta['complete'], meta['capped']), (False, False))
                self.assertEqual(len(self.task_payloads), 1)

    def test_malformed_token_is_incomplete(self):
        meta, _ = self.meta([_page(_rows(0, 5), is_last=False, token=42)])
        self.assertEqual((meta['complete'], meta['capped']), (False, False))
        self.assertEqual(len(self.task_payloads), 1)

    def test_repeated_token_is_incomplete(self):
        meta, _ = self.meta([_page(_rows(0, 5), is_last=False, token='t1'), _page(_rows(5, 5), is_last=False, token='t1')])
        self.assertEqual((meta['complete'], meta['capped']), (False, False))
        self.assertEqual(len(self.task_payloads), 2, 'a repeated token is never requested again')

    def test_exactly_250_rows_ending_on_a_terminal_page_is_complete_and_uncapped(self):
        meta, body = self.meta([_page(_rows(0, 100), is_last=False, token='t1'), _page(_rows(100, 100), is_last=False, token='t2'),
                                _page(_rows(200, 50))])
        self.assertEqual(len(body['issues']), 250)
        self.assertEqual(meta, {'capped': False, 'complete': True, 'epicsInScopeComplete': True})

    def test_250_rows_with_a_nonfinal_last_page_is_capped(self):
        meta, body = self.meta([_page(_rows(0, 100), is_last=False, token='t1'), _page(_rows(100, 100), is_last=False, token='t2'),
                                _page(_rows(200, 50), is_last=False, token='t3')])
        self.assertEqual(len(body['issues']), 250)
        self.assertEqual((meta['capped'], meta['complete']), (True, False))
        self.assertEqual(len(self.task_payloads), 3, 'nothing is read past the cap')

    def test_failed_second_query_is_incomplete_and_not_capped(self):
        # The route runs several queries only for batched epicKeys; the collector is exercised directly with two queries,
        # the second answering 200 with a body that is not a valid page.
        pages = [_page(_rows(0, 3)), _response(200, {'issues': 'not-a-list', 'isLast': True})]
        result = jira_server.collect_task_search_pages(['q1', 'q2'], lambda payload: pages.pop(0), fields_list=['summary'],
                                                       max_results=250, page_size=100)
        self.assertEqual((result['complete'], result['capped']), (False, False))
        self.assertEqual(len(result['issues']), 3)

    def test_a_query_left_unread_after_the_cap_is_capped(self):
        pages = [_page(_rows(0, 100), is_last=False, token='t1'), _page(_rows(100, 100), is_last=False, token='t2'), _page(_rows(200, 50))]
        result = jira_server.collect_task_search_pages(['q1', 'q2'], lambda payload: pages.pop(0), fields_list=['summary'],
                                                       max_results=250, page_size=100)
        self.assertEqual(len(result['issues']), 250)
        self.assertEqual((result['complete'], result['capped']), (False, True), 'q2 was never read')

    # --- the Initiative scope ------------------------------------------------------------------------------------------------

    def test_a_failed_initiative_scope_read_marks_epics_in_scope_incomplete(self):
        meta, body = self.meta([_page(_rows(0, 2))], [_response(502, {})])
        self.assertEqual(meta, {'capped': False, 'complete': True, 'epicsInScopeComplete': False})
        self.assertEqual(body['epicsInScope'], [])

    def test_a_nonfinal_initiative_page_is_incomplete_and_the_route_still_reads_one_page(self):
        # The default-purpose route keeps its one Initiative search (pinned by test_create_stories_alert): a nonfinal first
        # page is reported incomplete rather than followed, so Catch Up's request and output stay unchanged.
        meta, body = self.meta([_page(_rows(0, 2))], [_epic_page(['I-1'], is_last=False, token='e1'), _epic_page(['I-2'])])
        self.assertFalse(meta['epicsInScopeComplete'])
        self.assertEqual([epic['key'] for epic in body['epicsInScope']], ['I-1'])

    def test_a_terminal_initiative_page_is_complete(self):
        meta, body = self.meta([_page(_rows(0, 2))], [_epic_page(['I-1', 'I-2'])])
        self.assertTrue(meta['epicsInScopeComplete'])
        self.assertEqual([epic['key'] for epic in body['epicsInScope']], ['I-1', 'I-2'])

    def test_a_contradictory_initiative_page_is_incomplete(self):
        meta, _ = self.meta([_page(_rows(0, 2))], [_epic_page(['I-1'], is_last=True, token='e1')])
        self.assertFalse(meta['epicsInScopeComplete'])

    # --- cache --------------------------------------------------------------------------------------------------------------

    def test_an_incomplete_result_is_never_cached_as_complete_and_a_hit_keeps_its_meta(self):
        meta, _ = self.meta([_page(_rows(0, 5), is_last=False)])
        self.assertFalse(meta['complete'])
        entries = list(jira_server.TASKS_CACHE.values())
        self.assertEqual(len(entries), 1)
        self.assertNotEqual(entries[0]['completeness'], 'complete')
        self.assertFalse(entries[0]['data']['meta']['complete'])
        hit = self.get([], [])
        self.assertEqual(hit.get_json()['meta'], meta, 'a cache hit returns the stored evidence, never upgraded')

    def test_a_complete_result_is_cached_as_complete_and_a_hit_is_otherwise_unchanged(self):
        first = self.get([_page(_rows(0, 3))])
        self.assertEqual(list(jira_server.TASKS_CACHE.values())[0]['completeness'], 'complete')
        hit = self.get([], [])
        self.assertEqual(hit.get_json(), first.get_json())

    def test_capped_result_is_cached_as_capped(self):
        self.meta([_page(_rows(0, 100), is_last=False, token='t1'), _page(_rows(100, 100), is_last=False, token='t2'),
                   _page(_rows(200, 50), is_last=False, token='t3')])
        self.assertEqual(list(jira_server.TASKS_CACHE.values())[0]['completeness'], 'capped')

    # --- malformed 200 (fix round 1): the previous uncached error, for every caller -------------------------------------------

    def _non_json(self):
        response = _response(200, None)
        response.json.side_effect = ValueError('not JSON')
        return response

    def test_a_non_json_200_page_answers_the_previous_error_and_is_never_cached(self):
        for path, query in (('/api/tasks-with-team-name', 'project=product&sprint=123'), ('/api/tasks-with-team-name', TASK_QUERY)):
            for pages in ([self._non_json()], [_page(_rows(0, 5), is_last=False, token='t1'), self._non_json()]):
                with self.subTest(query=query, pages=len(pages)):
                    jira_server.TASKS_CACHE.clear()
                    with patch.object(jira_server.logger, 'exception'):
                        response = self.get(pages, path=path, query=query)
                    self.assertEqual(response.status_code, 500, response.get_data(as_text=True))
                    self.assertEqual(response.get_json()['error'], 'Failed to fetch tasks from Jira')
                    self.assertEqual(dict(jira_server.TASKS_CACHE), {}, 'an error answer is never cached')

    def test_a_non_object_json_200_page_answers_the_previous_error(self):
        jira_server.TASKS_CACHE.clear()
        with patch.object(jira_server.logger, 'exception'):
            response = self.get([_response(200, ['not', 'an', 'object'])], query='project=product&sprint=123')
        self.assertEqual(response.status_code, 500)
        self.assertEqual(dict(jira_server.TASKS_CACHE), {})

    # --- existing callers ---------------------------------------------------------------------------------------------------

    def test_catch_up_and_scenario_reads_gain_only_the_meta_key(self):
        for path, query in (('/api/tasks-with-team-name', 'project=product&sprint=123'),
                            ('/api/tasks', 'project=tech&sprint=123')):
            with self.subTest(path=path):
                jira_server.TASKS_CACHE.clear()
                response = self.get([_page(_rows(0, 2))], path=path, query=query)
                self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
                body = response.get_json()
                self.assertEqual(set(body), LEGACY_KEYS | {'meta'})
                self.assertEqual([issue['key'] for issue in body['issues']], ['S-0', 'S-1'])

    def test_fetch_epics_for_empty_alert_keeps_its_list_signature(self):
        with patch.object(jira_server, 'jira_search_request', Mock(return_value=_epic_page(['I-1']))):
            result = jira_server.fetch_epics_for_empty_alert('project = TEST', {}, 'customfield_team', 'name', 'customfield_sprint')
        self.assertIsInstance(result, list)
        self.assertEqual([epic['key'] for epic in result], ['I-1'])


@unittest.skipIf(jira_server is None, f'jira_server import unavailable: {_IMPORT_ERROR}')
class InitiativeSiblingPagerTests(unittest.TestCase):
    def run_pager(self, pages, allocation_field_id=None):
        pages = list(pages)
        payloads = []

        def search(payload):
            payloads.append(dict(payload))
            return pages.pop(0)

        result = alert_epics.fetch_epics_for_alert_scope_paged(
            'issuetype = Initiative', 'customfield_team', 'customfield_name', 'customfield_sprint',
            search_request=search, parent_name_field_default='customfield_parent_name',
            build_team_value=lambda raw: {'id': str(raw)}, extract_team_name=lambda raw: str(raw),
            allocation_field_id=allocation_field_id, allocation_value=lambda raw: (raw or {}).get('value'))
        return result, payloads

    def test_component_only_department_requests_and_serializes_components_without_allocation(self):
        result, payloads = self.run_pager([_epic_page(['I-1'])])
        self.assertEqual(payloads[0]['fields'], ['summary', 'status', 'assignee', 'labels', 'customfield_name', 'components',
                                                 'customfield_team', 'customfield_sprint'])
        self.assertNotIn('customfield_alloc', payloads[0]['fields'])
        self.assertEqual(result['complete'], True)
        entry = result['epics'][0]
        self.assertEqual(entry['components'], ['Payments'])
        self.assertNotIn('allocation', entry, 'an unmapped Allocation field leaves the key absent')

    def test_a_mapped_allocation_field_adds_the_field_and_the_key(self):
        result, payloads = self.run_pager([_epic_page(['I-1'])], allocation_field_id='customfield_alloc')
        self.assertIn('components', payloads[0]['fields'])
        self.assertIn('customfield_alloc', payloads[0]['fields'])
        self.assertEqual(result['epics'][0]['allocation'], 'Run')
        self.assertEqual(result['epics'][0]['components'], ['Payments'])

    def test_components_default_to_an_empty_list(self):
        page = _response(200, {'issues': [{'key': 'I-1', 'fields': {'summary': 'x'}}], 'isLast': True})
        result, _ = self.run_pager([page])
        self.assertEqual(result['epics'][0]['components'], [])

    def test_the_sibling_applies_the_terminal_page_rule(self):
        cases = {
            'terminal after nonfinal': ([_epic_page(['I-1'], is_last=False, token='a'), _epic_page(['I-2'])], True),
            'empty nonfinal': ([_epic_page([], is_last=False, token='a')], False),
            'missing token': ([_epic_page(['I-1'], is_last=False)], False),
            'contradictory': ([_epic_page(['I-1'], is_last=True, token='a')], False),
            'repeated token': ([_epic_page(['I-1'], is_last=False, token='a'), _epic_page(['I-2'], is_last=False, token='a')], False),
            'non-200': ([_response(503, {})], False),
            'non-object body': ([_response(200, ['x'])], False),
        }
        for name, (pages, complete) in cases.items():
            with self.subTest(case=name):
                result, _ = self.run_pager(pages)
                self.assertIs(result['complete'], complete)

    def test_classify_search_page(self):
        classify = alert_epics.classify_search_page
        self.assertEqual(classify({'issues': [], 'isLast': True}, set()), ('terminal', None))
        self.assertEqual(classify({'issues': [1], 'isLast': False, 'nextPageToken': 'a'}, set()), ('nonfinal', 'a'))
        self.assertEqual(classify({'issues': [1], 'isLast': False, 'nextPageToken': 'a'}, {'a'})[0], 'malformed')
        self.assertEqual(classify({'issues': [], 'isLast': False, 'nextPageToken': 'a'}, set())[0], 'malformed')
        self.assertEqual(classify({'issues': [1], 'isLast': True, 'nextPageToken': 'a'}, set())[0], 'malformed')
        self.assertEqual(classify({'issues': [1]}, set())[0], 'malformed')
        self.assertEqual(classify(None, set())[0], 'malformed')


if __name__ == '__main__':
    unittest.main()

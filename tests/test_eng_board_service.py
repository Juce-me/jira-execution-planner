import ast
import pathlib
import re
import unittest
from unittest.mock import patch

from backend.services import eng_board
from backend.services.eng_board_stream import EngBoardStreamWriter


ROOT = pathlib.Path(__file__).resolve().parents[1]


def issue(key, *, status='To Do', project_key='PROD', project_name='Product', parent=None,
          epic_link=None, issue_type='Story'):
    fields = {
        'summary': key,
        'status': {'id': '1', 'name': status},
        'priority': {'id': '2', 'name': 'Medium'},
        'assignee': None,
        'updated': '2026-09-08T00:00:00.000+0000',
        'project': {'id': '3', 'key': project_key, 'name': project_name},
        'parent': ({'key': parent, 'fields': {
            'summary': parent, 'issuetype': {'id': '4', 'name': 'Epic'},
        }} if parent else None),
        'issuetype': {'id': '5', 'name': issue_type},
    }
    if epic_link is not None:
        fields['customfield_10014'] = epic_link
    return {'key': key, 'fields': fields}


class EngBoardScopeTests(unittest.TestCase):
    def test_allocation_scope_batches_raw_values_with_realistic_continuation_tokens(self):
        import math
        values = tuple(f'Allocation {i:03d} ' + 'x' * 48 for i in range(150))
        calls = []
        counters = eng_board.PagerCounters()
        def search(payload):
            calls.append(payload)
            return {'issues': [], 'isLast': True} if payload.get('nextPageToken') else {
                'issues': [], 'isLast': False,
                'nextPageToken': 'x' * math.ceil(len(payload['jql']) * 1.5)}
        batches = list(eng_board.iter_allocation_cohort_batches(
            search, projects=(('PLAN', 'other'),), planning_type_ids=('10002',), components=values,
            allocation_field_id='customfield_40001', parent_clause='issuetype = 10001',
            parent_fields=eng_board.EPIC_FIELDS + ('customfield_40001',), terminal_statuses=('Done',),
            cohort=eng_board.LeafCohort(), counters=counters))
        self.assertEqual(([], True), batches[-1])
        self.assertGreater(len(calls), 2)
        first_pages = [p for p in calls if 'nextPageToken' not in p]
        combined = ' '.join(p['jql'] for p in first_pages)
        for value in values:
            self.assertEqual(1, combined.count('"' + value + '"'))
        for payload in calls:
            self.assertIn('issuetype = 10001', payload['jql'])
            self.assertIn('cf[40001] in', payload['jql'])
            self.assertIn('AFTER -28d', payload['jql'])
            self.assertNotIn('component in', payload['jql'])
            self.assertLessEqual(eng_board.encoded_search_bytes(payload['jql'], payload['fields'], payload.get('nextPageToken')),
                                 eng_board.MAX_ENCODED_REQUEST_BYTES)
        self.assertEqual(len(calls), counters.pages)

    def test_allocation_scope_checks_exact_raw_value_after_jira_matching(self):
        parent = issue('PLAN-I1', project_key='PLAN', issue_type='Initiative')
        parent['fields']['customfield_40001'] = {'value': 'platform'}
        calls = []
        def search(payload):
            calls.append(payload)
            return {'issues': [parent], 'isLast': True}
        batches = list(eng_board.iter_allocation_cohort_batches(
            search, projects=(('PLAN', 'other'),), planning_type_ids=('10002',), components=('Platform',),
            allocation_field_id='customfield_40001', parent_clause='issuetype = 10001',
            parent_fields=eng_board.EPIC_FIELDS + ('customfield_40001',), terminal_statuses=(),
            cohort=eng_board.LeafCohort()))
        self.assertEqual(([], True), batches[-1])
        self.assertEqual(1, len(calls))

    def test_all_work_accepts_team_scope_without_components(self):
        board = {'columns': [{'id': 'col-00000001', 'name': 'To do', 'statuses': ['To Do']}],
                 'doneEpicRetentionDays': 28}
        result = eng_board.validate_scope_configuration('all_work', board, (), team_ids=('team-a',))
        self.assertEqual((), result['components'])

    def test_component_epic_discovery_batches_url_budget_and_deduplicates_union(self):
        components = tuple(f'Exact Component {index:03d} ' + ('x' * 48) for index in range(150))
        calls = []
        self.assertGreater(
            eng_board.encoded_search_bytes(
                eng_board.build_epic_index_jql(
                    (('PROD', 'product'),), components, ('Done',),
                ),
                eng_board.EPIC_FIELDS,
            ),
            eng_board.MAX_ENCODED_REQUEST_BYTES,
        )

        def search(params):
            calls.append(params)
            return {'isLast': True, 'issues': [issue('PROD-1', issue_type='Epic')]}

        rows = eng_board.discover_component_epics(
            search, projects=(('PROD', 'product'),), components=components,
            epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=('Done',),
        )

        self.assertEqual(['PROD-1'], [row['key'] for row in rows])
        self.assertGreater(len(calls), 1)
        for call in calls:
            self.assertLessEqual(
                eng_board.encoded_search_bytes(call['jql'], call['fields']),
                eng_board.MAX_ENCODED_REQUEST_BYTES,
            )
        combined_jql = '\n'.join(call['jql'] for call in calls)
        for component in components:
            self.assertEqual(1, combined_jql.count(f'"{component}"'))

    def test_component_epic_discovery_enforces_unique_cap_across_batches(self):
        calls = []

        def search(params):
            calls.append(params)
            return {'isLast': True, 'issues': [
                issue(f'PROD-{len(calls)}', issue_type='Epic'),
            ]}

        with patch.object(eng_board, 'MAX_BATCH_SIZE', 1), patch.object(eng_board, 'MAX_EPICS', 1):
            with self.assertRaisesRegex(eng_board.EngBoardError, 'board_scope_too_large') as raised:
                eng_board.discover_component_epics(
                    search, projects=(('PROD', 'product'),), components=('First', 'Second'),
                    epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=(),
                )
        self.assertEqual('unique_keys', raised.exception.limit)
        self.assertEqual(2, raised.exception.observed)

    def test_component_epic_batches_reserve_continuation_token_headroom(self):
        components = tuple(f'Component {index:03d} ' + ('x' * 48) for index in range(150))
        counters = eng_board.PagerCounters()
        search_number = 0

        def search(params):
            nonlocal search_number
            request_bytes = eng_board.encoded_search_bytes(
                params['jql'], params['fields'], params.get('nextPageToken'),
            )
            self.assertLessEqual(request_bytes, eng_board.MAX_ENCODED_REQUEST_BYTES)
            if params.get('nextPageToken'):
                return {'isLast': True, 'issues': [
                    issue(f'PROD-{search_number * 2}', issue_type='Epic'),
                ]}
            search_number += 1
            return {
                'isLast': False, 'nextPageToken': 't' * 900,
                'issues': [issue(f'PROD-{search_number * 2 - 1}', issue_type='Epic')],
            }

        rows = eng_board.discover_component_epics(
            search, projects=(('PROD', 'product'),), components=components,
            epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=('Done',), counters=counters,
        )

        self.assertEqual(search_number * 2, len(rows))
        self.assertEqual(search_number * 2, counters.pages)
        self.assertGreater(search_number, 1)

        with self.assertRaisesRegex(eng_board.EngBoardError, 'board_scope_too_large'):
            eng_board.discover_component_epics(
                lambda _params: self.fail('Oversized singleton must fail before Jira search'),
                projects=(('PROD', 'product'),), components=('small', 'x' * 5700),
                epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=('Done',),
            )

    def test_team_discovery_merges_cross_team_parents_and_keeps_parent_status(self):
        calls = []
        direct = issue('PROD-1', issue_type='Epic')
        external = issue('PROD-2', issue_type='Epic', status='In Progress')
        def search(params):
            calls.append(params)
            if 'issuetype in' in params['jql']:
                return {'isLast': True, 'issues': [
                    issue('PROD-10', parent='PROD-1'),
                    issue('PROD-11', parent='PROD-2'),
                    issue('PROD-12', parent='PROD-2'),
                    issue('PROD-13'),
                ]}
            return {'isLast': True, 'issues': [external]}
        rows = eng_board.discover_team_epics(
            search, projects=(('PROD', 'product'),), issue_type_ids=('10001',),
            team_ids=('team-a',), existing_epics=[direct], epic_fields=eng_board.EPIC_FIELDS,
            terminal_statuses=('Done',), retention_days=28,
        )
        self.assertEqual(['PROD-1', 'PROD-2'], [row['key'] for row in rows])
        self.assertEqual('In Progress', rows[1]['fields']['status']['name'])
        self.assertEqual(2, len(calls))
        self.assertIn('cf[30101] in ("team-a")', calls[0]['jql'])
        self.assertNotIn('component', calls[0]['jql'])
        self.assertNotIn('sprint', calls[0]['jql'].lower())
        self.assertIn('key in ("PROD-2")', calls[1]['jql'])
        self.assertIn('status CHANGED TO "Done" AFTER -28d', calls[1]['jql'])
        self.assertNotIn('component', calls[1]['jql'])

    def test_team_discovery_is_batched_and_uses_epic_link_before_parent(self):
        calls = []
        def search(params):
            calls.append(params)
            if 'issuetype in' in params['jql']:
                return {'isLast': True, 'issues': [
                    issue(f'PROD-{100 + index}', parent='PROD-999', epic_link=f'PROD-{index}')
                    for index in range(1, 42)
                ]}
            return {'isLast': True, 'issues': []}
        eng_board.discover_team_epics(
            search, projects=(('PROD', 'product'),), issue_type_ids=('10001',),
            team_ids=('team-a',), existing_epics=[], epic_fields=eng_board.EPIC_FIELDS,
            terminal_statuses=(), epic_link_field_id='customfield_10014',
        )
        self.assertEqual(3, len(calls))
        self.assertIn('customfield_10014', calls[0]['fields'])
        self.assertNotIn('PROD-999', calls[1]['jql'] + calls[2]['jql'])

    def test_team_discovery_without_teams_does_not_fetch(self):
        rows = [issue('PROD-1', issue_type='Epic')]
        self.assertEqual(rows, eng_board.discover_team_epics(
            lambda _: self.fail('Unexpected Jira request'), projects=(('PROD', 'product'),),
            issue_type_ids=('10001',), team_ids=(), existing_epics=rows,
            epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=(),
        ))

    def test_team_discovery_rejects_truncated_work_scan(self):
        kwargs = dict(projects=(('PROD', 'product'),), issue_type_ids=('10001',),
                      team_ids=('team-a',), existing_epics=[], epic_fields=eng_board.EPIC_FIELDS,
                      terminal_statuses=())
        with patch.object(eng_board, 'MAX_CHILDREN', 1):
            with self.assertRaisesRegex(eng_board.EngBoardError, 'board_scope_too_large'):
                eng_board.discover_team_epics(
                    lambda _: {'isLast': False, 'nextPageToken': 'next',
                               'issues': [issue('PROD-10', parent='PROD-1')]}, **kwargs)

    def test_team_discovery_filters_raw_parents_before_epic_limit(self):
        responses = iter((
            {'isLast': True, 'issues': [
                issue('PROD-10', parent='PROD-1'),
                issue('PROD-11', parent='PROD-2'),
            ]},
            {'isLast': True, 'issues': [issue('PROD-1', issue_type='Epic')]},
        ))
        with patch.object(eng_board, 'MAX_EPICS', 1):
            rows = eng_board.discover_team_epics(
                lambda _: next(responses), projects=(('PROD', 'product'),),
                issue_type_ids=('10001',), team_ids=('team-a',), existing_epics=[],
                epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=(),
            )
        self.assertEqual(['PROD-1'], [row['key'] for row in rows])

    def test_team_discovery_yields_admitted_prefix_before_exact_overflow(self):
        responses = iter((
            {'isLast': True, 'issues': [
                issue('PROD-10', parent='PROD-1'),
                issue('PROD-11', parent='PROD-2'),
            ]},
            {'isLast': True, 'issues': [issue('PROD-1', issue_type='Epic')]},
            {'isLast': True, 'issues': [issue('PROD-2', issue_type='Epic')]},
        ))
        with patch.object(eng_board, 'MAX_EPICS', 1), patch.object(eng_board, 'MAX_BATCH_SIZE', 1):
            batches = eng_board.iter_team_epic_batches(
                lambda _: next(responses), projects=(('PROD', 'product'),),
                issue_type_ids=('10001',), team_ids=('team-a',), existing_epics=[],
                epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=(),
            )
            rows, complete = next(batches)
            self.assertEqual((['PROD-1'], False), ([row['key'] for row in rows], complete))
            with self.assertRaisesRegex(eng_board.EngBoardError, 'board_scope_too_large') as raised:
                next(batches)
        self.assertEqual(('index', 'unique_keys', 2), (
            raised.exception.phase, raised.exception.limit, raised.exception.observed,
        ))

    def test_team_discovery_yields_prefix_before_same_batch_overflow(self):
        responses = iter((
            {'isLast': True, 'issues': [
                issue('WORK-1', parent='PROD-2'), issue('WORK-2', parent='PROD-3'),
            ]},
            {'isLast': True, 'issues': [
                issue('PROD-2', issue_type='Epic'), issue('PROD-3', issue_type='Epic'),
            ]},
        ))
        with patch.object(eng_board, 'MAX_EPICS', 2):
            batches = eng_board.iter_team_epic_batches(
                lambda _: next(responses), projects=(('PROD', 'product'),),
                issue_type_ids=('10001',), team_ids=('team-a',),
                existing_epics=[issue('PROD-1', issue_type='Epic')],
                epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=(),
            )
            rows, complete = next(batches)
            self.assertEqual((['PROD-1', 'PROD-2'], False), (
                [row['key'] for row in rows], complete,
            ))
            with self.assertRaisesRegex(eng_board.EngBoardError, 'board_scope_too_large') as raised:
                next(batches)
        self.assertEqual(('index', 'unique_keys', 3), (
            raised.exception.phase, raised.exception.limit, raised.exception.observed,
        ))

    def test_team_discovery_rejects_malformed_overflow_suffix_before_prefix_yield(self):
        malformed = issue('PROD-3', issue_type='Epic')
        malformed['fields']['summary'] = None
        responses = iter((
            {'isLast': True, 'issues': [
                issue('WORK-1', parent='PROD-2'), issue('WORK-2', parent='PROD-3'),
            ]},
            {'isLast': True, 'issues': [issue('PROD-2', issue_type='Epic'), malformed]},
        ))
        with patch.object(eng_board, 'MAX_EPICS', 2):
            batches = eng_board.iter_team_epic_batches(
                lambda _: next(responses), projects=(('PROD', 'product'),),
                issue_type_ids=('10001',), team_ids=('team-a',),
                existing_epics=[issue('PROD-1', issue_type='Epic')],
                epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=(),
            )
            with self.assertRaisesRegex(eng_board.EngBoardError, 'board_projection_invalid'):
                next(batches)

    def test_team_discovery_rejects_unencodable_overflow_suffix_before_prefix_yield(self):
        malformed = issue('PROD-3', issue_type='Epic')
        malformed['fields']['summary'] = '\ud800'
        responses = iter((
            {'isLast': True, 'issues': [
                issue('WORK-1', parent='PROD-2'), issue('WORK-2', parent='PROD-3'),
            ]},
            {'isLast': True, 'issues': [issue('PROD-2', issue_type='Epic'), malformed]},
        ))
        with patch.object(eng_board, 'MAX_EPICS', 2):
            batches = eng_board.iter_team_epic_batches(
                lambda _: next(responses), projects=(('PROD', 'product'),),
                issue_type_ids=('10001',), team_ids=('team-a',),
                existing_epics=[issue('PROD-1', issue_type='Epic')],
                epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=(),
            )
            with self.assertRaisesRegex(eng_board.EngBoardError, 'board_projection_invalid'):
                next(batches)

    def test_team_discovery_exact_epic_limit_completes_with_sorted_final_union(self):
        parent_keys = [f'PROD-{index + 1:04d}' for index in range(eng_board.MAX_EPICS)]
        parent_calls = []

        def search(params):
            jql = params['jql']
            if 'issuetype in' in jql:
                offset = int(params.get('nextPageToken', '0'))
                keys = parent_keys[offset:offset + eng_board.PAGE_SIZE]
                last = offset + eng_board.PAGE_SIZE >= len(parent_keys)
                return {
                    'isLast': last,
                    'issues': [issue(f'WORK-{offset + index + 1:04d}', parent=key)
                               for index, key in enumerate(keys)],
                    **({} if last else {'nextPageToken': str(offset + eng_board.PAGE_SIZE)}),
                }
            keys = re.findall(r'"(PROD-\d+)"', jql)
            parent_calls.append(tuple(keys))
            return {'isLast': True, 'issues': [issue(key, issue_type='Epic') for key in keys]}

        updates = list(eng_board.iter_team_epic_batches(
            search, projects=(('PROD', 'product'),), issue_type_ids=('10001',),
            team_ids=('team-a',), existing_epics=[], epic_fields=eng_board.EPIC_FIELDS,
            terminal_statuses=('Done',),
        ))
        self.assertEqual(eng_board.MAX_EPICS, len(updates[-1][0]))
        self.assertTrue(updates[-1][1])
        self.assertEqual(parent_keys, [row['key'] for row in updates[-1][0]])
        self.assertEqual(25, len(parent_calls))
        self.assertTrue(all(len(batch) <= eng_board.MAX_BATCH_SIZE for batch in parent_calls))

    def test_team_discovery_final_marker_and_wrapper_are_sorted(self):
        existing = [issue('PROD-2', issue_type='Epic'), issue('PROD-1', issue_type='Epic')]
        updates = list(eng_board.iter_team_epic_batches(
            lambda _: self.fail('Unexpected Jira request'), projects=(('PROD', 'product'),),
            issue_type_ids=('10001',), team_ids=(), existing_epics=existing,
            epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=(),
        ))
        self.assertEqual(1, len(updates))
        self.assertTrue(updates[0][1])
        self.assertEqual(['PROD-1', 'PROD-2'], [row['key'] for row in updates[0][0]])
        self.assertEqual(['PROD-1', 'PROD-2'], [row['key'] for row in eng_board.discover_team_epics(
            lambda _: self.fail('Unexpected Jira request'), projects=(('PROD', 'product'),),
            issue_type_ids=('10001',), team_ids=(), existing_epics=existing,
            epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=(),
        )])

    def test_team_discovery_rejects_non_string_existing_epic_key(self):
        row = issue('PROD-1', issue_type='Epic')
        row['key'] = True
        batches = eng_board.iter_team_epic_batches(
            lambda _: self.fail('Unexpected Jira request'), projects=(('PROD', 'product'),),
            issue_type_ids=('10001',), team_ids=(), existing_epics=[row],
            epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=(),
        )
        with self.assertRaisesRegex(eng_board.EngBoardError, 'board_projection_invalid'):
            next(batches)

    def test_team_discovery_epic_link_empty_dict_key_falls_back_to_parent(self):
        for link_key in (None, ''):
            with self.subTest(link_key=link_key):
                story = issue('WORK-1', parent='PROD-2')
                story['fields']['customfield_10014'] = {'key': link_key}
                responses = iter((
                    {'isLast': True, 'issues': [story]},
                    {'isLast': True, 'issues': [issue('PROD-2', issue_type='Epic')]},
                ))
                rows = eng_board.discover_team_epics(
                    lambda _: next(responses), projects=(('PROD', 'product'),),
                    issue_type_ids=('10001',), team_ids=('team-a',), existing_epics=[],
                    epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=(),
                    epic_link_field_id='customfield_10014',
                )
                self.assertEqual(['PROD-2'], [row['key'] for row in rows])

    def test_team_discovery_rejects_unrequested_parent_response(self):
        responses = iter((
            {'isLast': True, 'issues': [issue('PROD-10', parent='PROD-1')]},
            {'isLast': True, 'issues': [issue('PROD-2', issue_type='Epic')]},
        ))
        with self.assertRaisesRegex(eng_board.EngBoardError, 'board_projection_invalid'):
            eng_board.discover_team_epics(
                lambda _: next(responses), projects=(('PROD', 'product'),), issue_type_ids=('10001',),
                team_ids=('team-a',), existing_epics=[], epic_fields=eng_board.EPIC_FIELDS,
                terminal_statuses=(),
            )

    def test_project_profiles_include_other_and_saved_board_fallback(self):
        cases = (
            ([{'key': 'prod', 'type': 'product'}, {'key': 'ops', 'type': 'other'}], None,
             (('PROD', 'product'), ('OPS', 'other'))),
            ([], ' legacy ', (('LEGACY', 'fallback'),)),
        )
        for selected, fallback, expected in cases:
            with self.subTest(selected=selected, fallback=fallback):
                self.assertEqual(expected, eng_board.normalize_projects(selected, saved_board_project_key=fallback))

    def test_project_profiles_require_selected_or_saved_board_project(self):
        with self.assertRaisesRegex(eng_board.EngBoardError, 'board_project_scope_required'):
            eng_board.normalize_projects([], saved_board_project_key=None)

    def test_epic_link_resolution_requires_the_schema_identity_not_a_display_name(self):
        catalog = [
            {'id': 'customfield_99999', 'name': 'Epic Link', 'schema': {'custom': 'vendor:unrelated'}},
            {'id': 'customfield_10014', 'name': 'Relationship',
             'schema': {'custom': 'com.pyxis.greenhopper.jira:gh-epic-link'}},
        ]
        self.assertEqual('customfield_10014', eng_board.resolve_epic_link_field(catalog))
        self.assertIsNone(eng_board.resolve_epic_link_field(catalog[:1]))

    def test_conflicting_project_types_are_rejected(self):
        with self.assertRaisesRegex(eng_board.EngBoardError, 'board_project_scope_required'):
            eng_board.normalize_projects([{'key': 'A', 'type': 'product'}, {'key': 'a', 'type': 'tech'}])

    def test_project_classification_is_typed_or_product_first_fallback(self):
        other = issue('OPS-1', project_key='OPS', project_name='Operations')['fields']
        self.assertEqual('other', eng_board.classify_project(other, (('OPS', 'other'),)))
        fallback = (('OPS', 'fallback'),)
        self.assertEqual('product', eng_board.classify_project(
            other, fallback, fallback_product_projects=('Operations',), fallback_tech_projects=('Operations',),
        ))
        self.assertEqual('other', eng_board.classify_project(other, fallback))

    def test_component_and_team_profiles_build_only_their_settled_predicates(self):
        projects = (('PROD', 'product'), ('TECH', 'tech'))
        index = eng_board.build_epic_index_jql(projects, ('Shared',), (), 28)
        self.assertIn('project in ("PROD","TECH")', index)
        self.assertEqual(1, index.count('"Shared"'))
        self.assertIn('component in ("Shared")', index)
        child = eng_board.build_child_jql(
            projects, ('10001', '10002'), ('PROD-1',), sprint_id=91, team_ids=('team-a', 'team-b'),
        )
        self.assertIn('issuetype in ("10001","10002")', child)
        self.assertIn('cf[10101] = 91', child)
        self.assertIn('cf[30101] in ("team-a","team-b")', child)
        self.assertNotIn('component', child.lower())

    def test_query_values_are_escaped_and_retention_uses_history_and_created_not_updated(self):
        jql = eng_board.build_epic_index_jql(
            (('PR"OD', 'product'),), ('Shared "name"',), ('Done "again"',), 1,
        )
        self.assertIn('"PR\\"OD"', jql)
        self.assertIn('"Shared \\"name\\""', jql)
        self.assertIn('status CHANGED TO "Done \\"again\\"" AFTER -1d', jql)
        self.assertIn('created >= -1d', jql)
        self.assertNotIn('updated', jql)

    def test_retention_1_28_90_and_empty_terminal_status(self):
        for days in (1, 28, 90):
            with self.subTest(days=days):
                jql = eng_board.build_epic_index_jql((('P', 'product'),), (), ('Done',), days)
                self.assertIn(f'AFTER -{days}d', jql)
                self.assertIn(f'created >= -{days}d', jql)
        no_terminal = eng_board.build_epic_index_jql((('P', 'product'),), (), (), 28)
        self.assertNotIn('status ', no_terminal)
        with self.assertRaisesRegex(eng_board.EngBoardError, 'board_config_invalid'):
            eng_board.build_epic_index_jql((('P', 'product'),), (), ('Done',), 91)

    def test_normalize_board_is_invariant_to_the_inherit_column_colours_flag(self):
        columns = [
            {'id': 'col-11111111', 'name': 'To do', 'statuses': ['To Do'], 'colour': '#597ef7'},
            {'id': 'col-22222222', 'name': 'Done', 'statuses': ['Done'], 'colour': '#52c41a'},
        ]
        base = {'columns': columns, 'doneEpicRetentionDays': 28}
        expected = eng_board.normalize_board(base)
        for flag in (True, False, 'yes', 1, None):
            with self.subTest(flag=flag):
                self.assertEqual(
                    expected,
                    eng_board.normalize_board({**base, 'inheritColumnColours': flag}),
                )
        self.assertNotIn('inheritColumnColours', expected)

    def test_absent_board_is_selected_sprint_synthetic_shape(self):
        normalized = eng_board.normalize_board(None)
        self.assertFalse(normalized['configured'])
        self.assertIsNone(normalized['doneEpicRetentionDays'])
        self.assertEqual('board-unconfigured', normalized['columns'][0]['id'])

    def test_scope_configuration_requires_saved_board_for_cross_sprint_scopes(self):
        board = {
            'columns': [{'id': 'col-00000001', 'name': 'To do', 'statuses': ['To Do']}],
            'doneEpicRetentionDays': 28,
        }
        cases = (
            ('all_work', None, ('Shared',), 'board_config_invalid'),
            ('all_work', board, (), 'board_components_required'),
            ('all_work', board, (' Shared ', 'Shared'), None),
            ('component', None, ('Shared',), 'board_config_invalid'),
            ('component', board, (), 'board_components_required'),
            ('component', board, (' Shared ', 'Shared'), None),
            ('sprint', None, (), None),
        )
        for scope, raw_board, components, error_code in cases:
            with self.subTest(scope=scope, board=raw_board is not None, components=components):
                if error_code:
                    with self.assertRaisesRegex(eng_board.EngBoardError, error_code):
                        eng_board.validate_scope_configuration(scope, raw_board, components)
                    continue
                result = eng_board.validate_scope_configuration(scope, raw_board, components)
                self.assertEqual(scope, result['scope'])
                self.assertEqual(tuple(dict.fromkeys(value.strip() for value in components)), result['components'])
                self.assertEqual(raw_board is not None, result['board']['configured'])

    def test_scope_cohort_digest_tracks_config_but_excludes_token_rotation(self):
        captured = {
            'workspace_id': 'workspace-a',
            'site_id': 'cloud-a',
            'user_id': 'user-a',
            'department_id': 'department-a',
            'shared_config_revisions': {'groups': 7, 'dashboard': 11},
            'shared_config_content': {'groupName': 'Platform'},
            'effective_projects': (('PROD', 'product'),),
            'project_access': ({'projectKey': 'PROD', 'status': 'allowed'},),
            'fields': {'sprint': 'customfield_10101', 'team': 'customfield_30101'},
            'eligible_issue_types': ('10001',),
            'components': ('Shared',),
            'teams': ('team-a',),
            'board': {'columns': ({'id': 'col-00000001', 'statuses': ('To Do',)},),
                      'doneEpicRetentionDays': 28},
            'scope': 'all_work',
            'sprint_id': None,
        }
        first = eng_board.build_scope_cohort_digest(b'server-secret', **captured)
        rotated_token_version = eng_board.build_scope_cohort_digest(b'server-secret', **captured)
        self.assertRegex(first, r'^[0-9a-f]{64}$')
        self.assertEqual(first, rotated_token_version)

        changed_components = {**captured, 'components': ('Shared', 'Backend')}
        changed_board = {**captured, 'board': {
            **captured['board'], 'doneEpicRetentionDays': 90,
        }}
        self.assertNotEqual(first, eng_board.build_scope_cohort_digest(b'server-secret', **changed_components))
        self.assertNotEqual(first, eng_board.build_scope_cohort_digest(b'server-secret', **changed_board))

    def test_configured_non_story_types_resolve_by_catalog(self):
        catalog = [
            {'id': '10', 'name': 'Story', 'hierarchyLevel': 0, 'subtask': False},
            {'id': '11', 'name': 'Task', 'hierarchyLevel': 0, 'subtask': False},
            {'id': '12', 'name': 'Subtask', 'hierarchyLevel': -1, 'subtask': True},
        ]
        self.assertEqual(('11',), eng_board.resolve_issue_type_ids(catalog, ['Task'], key_present=True))
        self.assertEqual(('10', '11'), eng_board.resolve_issue_type_ids(catalog, [], key_present=True))

    def test_issue_type_catalog_rejects_non_object_rows_before_selection(self):
        catalog = [
            {'id': '10', 'name': 'Story', 'hierarchyLevel': 0, 'subtask': False},
            None,
        ]
        with self.assertRaisesRegex(eng_board.EngBoardError, 'board_field_config_invalid') as raised:
            eng_board.resolve_issue_type_ids(catalog, [], key_present=True)
        self.assertEqual('catalog', raised.exception.phase)

    def test_issue_type_catalog_requires_nonblank_identity_and_name(self):
        valid_story = {'id': '10', 'name': 'Story', 'hierarchyLevel': 0, 'subtask': False}
        for malformed in (
                {'id': ' ', 'name': 'Bug', 'hierarchyLevel': 0, 'subtask': False},
                {'id': '11', 'name': ' ', 'hierarchyLevel': 0, 'subtask': False}):
            with self.subTest(malformed=malformed):
                with self.assertRaisesRegex(eng_board.EngBoardError, 'board_field_config_invalid') as raised:
                    eng_board.resolve_issue_type_ids([valid_story, malformed], [], key_present=True)
                self.assertEqual('catalog', raised.exception.phase)

    def test_issue_type_catalog_requires_string_identity_and_name(self):
        valid_story = {'id': '10', 'name': 'Story', 'hierarchyLevel': 0, 'subtask': False}
        for malformed in (
                {'id': 11, 'name': 'Bug', 'hierarchyLevel': 0, 'subtask': False},
                {'id': '11', 'name': {'value': 'Bug'}, 'hierarchyLevel': 0, 'subtask': False}):
            with self.subTest(malformed=malformed):
                with self.assertRaisesRegex(eng_board.EngBoardError, 'board_field_config_invalid') as raised:
                    eng_board.resolve_issue_type_ids([valid_story, malformed], [], key_present=True)
                self.assertEqual('catalog', raised.exception.phase)

    def test_issue_type_catalog_requires_integer_non_boolean_hierarchy(self):
        valid_story = {'id': '10', 'name': 'Story', 'hierarchyLevel': 0, 'subtask': False}
        for hierarchy in (None, False, '0'):
            malformed = {'id': '11', 'name': 'Bug', 'subtask': False}
            if hierarchy is not None:
                malformed['hierarchyLevel'] = hierarchy
            with self.subTest(hierarchy=hierarchy):
                with self.assertRaisesRegex(eng_board.EngBoardError, 'board_field_config_invalid') as raised:
                    eng_board.resolve_issue_type_ids([valid_story, malformed], [], key_present=True)
                self.assertEqual('catalog', raised.exception.phase)

    def test_issue_type_catalog_requires_boolean_subtask_metadata(self):
        valid_story = {'id': '10', 'name': 'Story', 'hierarchyLevel': 0, 'subtask': False}
        for subtask in (None, 'false', 0):
            malformed = {'id': '11', 'name': 'Task', 'hierarchyLevel': 0}
            if subtask is not None:
                malformed['subtask'] = subtask
            with self.subTest(subtask=subtask):
                with self.assertRaisesRegex(eng_board.EngBoardError, 'board_field_config_invalid') as raised:
                    eng_board.resolve_issue_type_ids([valid_story, malformed], [], key_present=True)
                self.assertEqual('catalog', raised.exception.phase)

    def test_issue_type_selection_retains_defaults_explicit_empty_duplicates_and_exclusions(self):
        catalog = [
            {'id': '9', 'name': 'Epic', 'hierarchyLevel': 1, 'subtask': False},
            {'id': '10', 'name': 'Story', 'hierarchyLevel': 0, 'subtask': False},
            {'id': '11', 'name': 'Story', 'hierarchyLevel': 0, 'subtask': False},
            {'id': '12', 'name': 'Task', 'hierarchyLevel': 0, 'subtask': False},
            {'id': '13', 'name': 'Subtask', 'hierarchyLevel': -1, 'subtask': True},
        ]
        self.assertEqual(('10', '11'), eng_board.resolve_issue_type_ids(catalog))
        self.assertEqual(('10', '11', '12'), eng_board.resolve_issue_type_ids(
            catalog, [], key_present=True,
        ))
        self.assertEqual(('12',), eng_board.resolve_issue_type_ids(
            catalog, ['Task'], key_present=True,
        ))
        with self.assertRaisesRegex(eng_board.EngBoardError, 'board_field_config_invalid'):
            eng_board.resolve_issue_type_ids(catalog, ['Bug'], key_present=True)


class EngBoardPagingTests(unittest.TestCase):
    def test_strict_page_iterator_delivers_validated_page_before_next_request(self):
        calls = []

        def search(payload):
            calls.append(payload.get('nextPageToken'))
            if payload.get('nextPageToken'):
                return {'issues': [issue('P-2')], 'isLast': True}
            return {
                'issues': [issue('P-1')], 'isLast': False,
                'nextPageToken': 'next',
            }

        pages = eng_board.iter_strict_search_pages(
            search, 'project = "P"', ('summary',),
        )
        rows, is_last = next(pages)
        self.assertEqual((['P-1'], False), ([row['key'] for row in rows], is_last))
        self.assertEqual([None], calls)
        rows, is_last = next(pages)
        self.assertEqual((['P-2'], True), ([row['key'] for row in rows], is_last))
        self.assertEqual([None, 'next'], calls)
        with self.assertRaises(StopIteration):
            next(pages)

    def test_strict_page_iterator_never_yields_a_malformed_page(self):
        published = []
        pages = eng_board.iter_strict_search_pages(
            lambda _payload: {
                'issues': [issue('P-1'), issue(' p-1 ')], 'isLast': True,
            },
            'project = "P"', ('summary',),
        )
        with self.assertRaisesRegex(eng_board.EngBoardError, 'board_projection_invalid'):
            published.append(next(pages))
        self.assertEqual([], published)

    def test_strict_page_iterator_cancels_after_response_before_yield(self):
        response_returned = False
        checks = 0

        def search(_payload):
            nonlocal response_returned
            response_returned = True
            return {'issues': [issue('P-1')], 'isLast': True}

        def cancel_check():
            nonlocal checks
            checks += 1
            if response_returned:
                raise RuntimeError('stale generation detail')

        pages = eng_board.iter_strict_search_pages(
            search, 'project = "P"', ('summary',), cancel_check=cancel_check,
        )
        with self.assertRaisesRegex(RuntimeError, 'stale generation detail'):
            next(pages)
        self.assertEqual(2, checks)

    def test_strict_page_iterator_yields_empty_final_marker(self):
        counters = eng_board.PagerCounters()
        self.assertEqual(
            [((), True)],
            list(eng_board.iter_strict_search_pages(
                lambda _payload: {'issues': [], 'isLast': True},
                'project = "P"', ('summary',), counters=counters,
            )),
        )
        self.assertEqual(1, counters.pages)

    def test_empty_nonfinal_page_continues_and_callback_sees_only_validated_pages(self):
        bodies = iter((
            {'issues': [], 'isLast': False, 'nextPageToken': 'next'},
            {'issues': [issue('P-1')], 'isLast': True},
        ))
        pages = []
        result = eng_board.strict_search(lambda _payload: next(bodies), 'project = "P"', ('summary',), on_page=pages.append)
        self.assertEqual(['P-1'], [row['key'] for row in result])
        self.assertEqual([(), ('P-1',)], pages)

    def test_page_callback_never_receives_arbitrary_jira_fields(self):
        pages = []
        eng_board.strict_search(
            lambda _payload: {'issues': [{'key': 'P-1', 'fields': {'secret': 'not-projected'}}], 'isLast': True},
            'project = "P"', ('summary',), on_page=pages.append,
        )
        self.assertEqual([('P-1',)], pages)

    def test_malformed_paging_duplicate_keys_and_repeated_tokens_raise(self):
        cases = (
            [{'issues': [], 'isLast': 'yes'}],
            [{'issues': [issue('p-1'), issue(' P-1 ')], 'isLast': True}],
            [
                {'issues': [], 'isLast': False, 'nextPageToken': 'same'},
                {'issues': [], 'isLast': False, 'nextPageToken': 'same'},
            ],
        )
        for bodies in cases:
            with self.subTest(bodies=bodies):
                iterator = iter(bodies)
                with self.assertRaisesRegex(eng_board.EngBoardError, 'board_projection_invalid'):
                    eng_board.strict_search(lambda _payload: next(iterator), 'project = "P"', ('summary',))

    def test_unique_key_limit_is_incremental_and_exact_limit_requires_completion(self):
        published = []
        with self.assertRaisesRegex(eng_board.EngBoardError, 'board_scope_too_large'):
            eng_board.strict_search(
                lambda _payload: {'issues': [issue('P-1'), issue('P-2')], 'isLast': False, 'nextPageToken': 'more'},
                'project = "P"', ('summary',), max_unique_keys=2, on_page=published.append,
            )
        self.assertEqual([], published)
        result = eng_board.strict_search(
            lambda _payload: {'issues': [issue('P-1'), issue('P-2')], 'isLast': True},
            'project = "P"', ('summary',), max_unique_keys=2,
        )
        self.assertEqual(2, len(result))

    def test_shared_budget_rejects_cross_search_duplicate_and_global_overflow_before_publish(self):
        budget = eng_board.UniqueKeyBudget(2)
        eng_board.strict_search(
            lambda _payload: {'issues': [issue('P-1')], 'isLast': True},
            'project = "P"', ('summary',), key_budget=budget,
        )
        published = []
        with self.assertRaisesRegex(eng_board.EngBoardError, 'board_projection_invalid'):
            eng_board.strict_search(
                lambda _payload: {'issues': [issue('p-1')], 'isLast': True},
                'project = "P"', ('summary',), key_budget=budget, on_page=published.append,
            )
        self.assertEqual([], published)

    def test_partial_result_helpers_are_not_imported(self):
        source = (ROOT / 'backend/services/eng_board.py').read_text(encoding='utf-8')
        tree = ast.parse(source)
        names = {node.id for node in ast.walk(tree) if isinstance(node, ast.Name)}
        self.assertNotIn('fetch_issues_by_jql', names)
        self.assertNotIn('fetch_issues_by_keys', names)
        self.assertNotIn('fetch_epic_details_bulk', names)


class EngBoardProjectionTests(unittest.TestCase):
    def setUp(self):
        self.columns = (
            {'id': 'col-open', 'statuses': ('To Do',)},
            {'id': 'col-done', 'statuses': ('Done',)},
        )
        self.epics = [issue('P-1'), issue('P-2', status='Unexpected')]

    def test_all_work_keeps_zero_child_epic_but_sprint_qualification_drops_it(self):
        children = [issue('P-10', parent='P-1', issue_type='Task')]
        all_work = eng_board.project_board(self.epics, children, project_map=(('PROD', 'product'),), columns=self.columns)
        sprint = eng_board.project_board(
            self.epics, children, project_map=(('PROD', 'product'),), columns=self.columns, require_children=True,
        )
        self.assertEqual(['P-1', 'P-2'], [row['key'] for row in all_work['epics']])
        self.assertEqual(['P-1'], [row['key'] for row in sprint['epics']])
        self.assertEqual('Task', sprint['epics'][0]['children'][0]['issueType']['name'])

    def test_absent_board_sprint_projection_uses_its_declared_stream_column(self):
        board = eng_board.normalize_board(None)
        projection = eng_board.project_board(
            [issue('P-1'), issue('P-2')], [issue('P-10', parent='P-1')],
            project_map=(('PROD', 'product'),), columns=board['columns'], require_children=True,
        )
        epics = projection['epics']
        declared_column_ids = {column['id'] for column in board['columns']}
        self.assertEqual(['P-1'], [epic['key'] for epic in epics])
        self.assertEqual({'board-unconfigured'}, {epic['columnId'] for epic in epics})
        self.assertTrue({epic['columnId'] for epic in epics} <= declared_column_ids)

        writer = EngBoardStreamWriter()
        writer.write({
            'protocolVersion': 1, 'generationId': 'synthetic-sprint', 'sequence': 0,
            'type': 'start', 'scope': 'sprint', 'scopeVersion': 'scope-v1',
            'scopeCohortDigest': 'a' * 64,
            'columns': [{
                'id': column['id'], 'name': column['name'], 'color': '#6b7280',
                'statusNames': list(column['statuses']), 'terminal': False,
            } for column in board['columns']],
        })
        writer.write({
            'protocolVersion': 1, 'generationId': 'synthetic-sprint', 'sequence': 1,
            'type': 'index',
            'epics': [{key: value for key, value in epic.items() if key != 'children'} for epic in epics],
            'membership': 'authoritative',
        })
        writer.write({
            'protocolVersion': 1, 'generationId': 'synthetic-sprint', 'sequence': 2,
            'type': 'column', 'columnId': 'board-unconfigured',
            'epics': [{key: value for key, value in epic.items() if key != 'children'} for epic in epics],
            'children': [child for epic in epics for child in epic['children']],
            'authoritative': True,
        })

    DELIVERY_FIELD = 'customfield_40001'
    DELIVERY_TYPES = [{'value': 'Platform', 'type': 'tech'}, {'value': 'Growth', 'type': 'product'}]

    def delivery_board(self, initiatives, children, **kwargs):
        return eng_board.project_board(
            initiatives, children, project_map=(('PLAN', 'other'),), columns=self.columns,
            allocation_field_id=self.DELIVERY_FIELD, allocation_types=self.DELIVERY_TYPES, **kwargs,
        )

    def test_delivery_epic_frame_carries_its_own_class_without_children(self):
        initiatives = [issue('P-1', project_key='PLAN'), issue('P-2', project_key='PLAN'),
                       issue('P-3', project_key='PLAN')]
        initiatives[0]['fields'][self.DELIVERY_FIELD] = {'value': 'Platform'}
        initiatives[1]['fields'][self.DELIVERY_FIELD] = [{'value': 'Growth'}]
        initiatives[2]['fields'][self.DELIVERY_FIELD] = {'value': 'Unmapped'}
        projection = self.delivery_board(initiatives, [])
        self.assertEqual({'P-1': 'tech', 'P-2': 'product', 'P-3': 'none'},
                         {epic['key']: epic['projectClassification'] for epic in projection['epics']})
        self.assertEqual([[], [], []], [epic['children'] for epic in projection['epics']])
        # No Allocation field configured: every Initiative is No Allocation.
        blank = eng_board.project_board(
            initiatives[:1], [], project_map=(('PLAN', 'other'),), columns=self.columns,
            allocation_field_id='', allocation_types=self.DELIVERY_TYPES,
        )
        self.assertEqual('none', blank['epics'][0]['projectClassification'])
        shells = [{key: value for key, value in epic.items() if key != 'children'} for epic in projection['epics']]
        frame = {'protocolVersion': 1, 'generationId': 'synthetic-delivery', 'sequence': 1,
                 'type': 'index', 'epics': shells, 'membership': 'authoritative'}
        writer = EngBoardStreamWriter(delivery=True)
        writer.write({'protocolVersion': 1, 'generationId': 'synthetic-delivery', 'sequence': 0, 'type': 'start',
                      'scope': 'component', 'scopeVersion': 'scope-v1', 'scopeCohortDigest': 'a' * 64,
                      'columns': []})
        writer.write(frame)

    def test_delivery_children_inherit_the_initiative_class(self):
        initiatives = [issue('P-1', project_key='PLAN'), issue('P-2', project_key='PLAN')]
        initiatives[0]['fields'][self.DELIVERY_FIELD] = {'value': 'Platform'}
        initiatives[1]['fields']['parent'] = {'key': 'P-O1'}  # an Objective is never read
        children = [issue('P-10', parent='P-1', project_key='PLAN'), issue('P-11', parent='P-1', project_key='PLAN'),
                    issue('P-20', parent='P-2', project_key='PLAN'), issue('P-21', parent='P-2', project_key='PLAN')]
        children[1]['fields'][self.DELIVERY_FIELD] = {'value': 'Growth'}     # own value ignored
        children[3]['fields'][self.DELIVERY_FIELD] = {'value': 'Platform'}   # own Tech under an unmapped Initiative
        projection = self.delivery_board(initiatives, children)
        classes = {child['key']: child['projectClassification']
                   for epic in projection['epics'] for child in epic['children']}
        self.assertEqual({'P-10': 'tech', 'P-11': 'tech', 'P-20': 'none', 'P-21': 'none'}, classes)
        self.assertEqual({'P-1': 'tech', 'P-2': 'none'},
                         {epic['key']: epic['projectClassification'] for epic in projection['epics']})

    def test_legacy_frames_keep_the_project_map_and_no_epic_class(self):
        legacy = eng_board.project_board(
            [issue('P-1')], [issue('P-10', parent='P-1', project_key='OPS')],
            project_map=(('PROD', 'product'), ('OPS', 'other')), columns=self.columns,
        )
        self.assertNotIn('projectClassification', legacy['epics'][0])
        self.assertEqual('other', legacy['epics'][0]['children'][0]['projectClassification'])

    def test_unknown_status_falls_back_to_first_column_and_epic_link_precedes_parent(self):
        children = [issue('P-10', parent='P-2', epic_link='P-1')]
        result = eng_board.project_board(
            self.epics, children, project_map=(('PROD', 'product'),), columns=self.columns,
            epic_link_field_id='customfield_10014',
        )
        by_key = {row['key']: row for row in result['epics']}
        self.assertEqual('col-open', by_key['P-2']['columnId'])
        self.assertEqual(['P-10'], [row['key'] for row in by_key['P-1']['children']])
        self.assertEqual([], by_key['P-2']['children'])

    def test_configured_board_declares_only_configured_columns_in_stream_frames(self):
        board = eng_board.normalize_board({
            'columns': [
                {'id': 'col-00000001', 'name': 'To do', 'statuses': ['To Do'], 'colour': '#597ef7'},
                {'id': 'col-00000002', 'name': 'Done', 'statuses': ['Done'], 'colour': '#52c41a'},
            ],
            'doneEpicRetentionDays': 28,
        })
        projection = eng_board.project_board(
            [issue('P-1', status='Unexpected')], [issue('P-10', parent='P-1')],
            project_map=(('PROD', 'product'),), columns=board['columns'], require_children=True,
        )
        epics = projection['epics']
        declared_column_ids = [column['id'] for column in board['columns']]
        self.assertEqual(['col-00000001', 'col-00000002'], declared_column_ids)
        self.assertEqual('col-00000001', epics[0]['columnId'])
        self.assertIn(epics[0]['columnId'], declared_column_ids)

        writer = EngBoardStreamWriter()
        writer.write({
            'protocolVersion': 1, 'generationId': 'configured-sprint', 'sequence': 0,
            'type': 'start', 'scope': 'sprint', 'scopeVersion': 'scope-v1',
            'scopeCohortDigest': 'b' * 64,
            'columns': [{
                'id': column['id'], 'name': column['name'],
                'color': column.get('colour', '#6b7280'),
                'statusNames': list(column['statuses']),
                'terminal': index == len(board['columns']) - 1,
            } for index, column in enumerate(board['columns'])],
        })
        writer.write({
            'protocolVersion': 1, 'generationId': 'configured-sprint', 'sequence': 1,
            'type': 'index',
            'epics': [{key: value for key, value in epic.items() if key != 'children'} for epic in epics],
            'membership': 'authoritative',
        })
        writer.write({
            'protocolVersion': 1, 'generationId': 'configured-sprint', 'sequence': 2,
            'type': 'column', 'columnId': 'col-00000001',
            'epics': [{key: value for key, value in epic.items() if key != 'children'} for epic in epics],
            'children': [child for epic in epics for child in epic['children']],
            'authoritative': True,
        })

    def test_projection_retains_closed_wire_identity_and_numeric_fields(self):
        epic = issue('P-1')
        epic['fields']['assignee'] = {
            'accountId': 'account-1', 'displayName': 'Owner',
            'avatarUrls': {'48x48': 'https://example.invalid/avatar.png'},
        }
        child = issue('P-10', parent='P-1', issue_type='Task')
        child['fields'].update({
            'customfield_10004': 3.5,
            'customfield_10101': [{'id': 42}, {'id': '43'}],
            'customfield_30101': {'id': 'team-1', 'name': 'Team One'},
        })
        result = eng_board.project_board(
            [epic], [child], project_map=(('PROD', 'product'),), columns=self.columns,
        )['epics'][0]
        self.assertEqual('account-1', result['assignee']['accountId'])
        self.assertEqual('https://example.invalid/avatar.png', result['assignee']['avatarUrl'])
        self.assertIsNone(result['parent'])
        self.assertEqual([42, 43], result['children'][0]['sprintIds'])
        self.assertEqual(3.5, result['children'][0]['storyPoints'])
        self.assertEqual({'id': 'team-1', 'name': 'Team One'}, result['children'][0]['team'])

    def test_projection_tolerates_permission_reduced_epic_parent_metadata(self):
        epic = issue('P-1')
        epic['fields']['parent'] = {'key': 'P-0'}

        result = eng_board.project_board(
            [epic], [], project_map=(('PROD', 'product'),), columns=self.columns,
        )['epics'][0]

        self.assertIsNone(result['parent'])

    def test_projection_normalizes_optional_custom_field_lists_without_failing_board(self):
        epic = issue('P-1')
        epic['fields']['customfield_77777'] = [{
            'accountId': 'owner-1', 'displayName': 'Owner One', 'avatarUrls': {},
        }]
        epic['fields']['customfield_88888'] = [{'value': 'Committed'}]

        result = eng_board.project_board(
            [epic], [], project_map=(('PROD', 'product'),), columns=self.columns,
            delivery_owner_field_id='customfield_77777',
            project_track_field_id='customfield_88888',
        )['epics'][0]

        self.assertEqual('owner-1', result['deliveryOwner']['accountId'])
        self.assertEqual('Committed', result['projectTrack'])

    def test_projection_accepts_existing_team_and_legacy_sprint_field_shapes(self):
        child = issue('P-10', parent='P-1', issue_type='Task')
        child['fields']['customfield_30101'] = 'team-1'
        child['fields']['customfield_10101'] = [
            'com.atlassian.greenhopper.service.sprint.Sprint@abc[id=42,state=ACTIVE,name=Sprint 42]',
        ]

        result = eng_board.project_board(
            [issue('P-1')], [child], project_map=(('PROD', 'product'),), columns=self.columns,
        )['epics'][0]['children'][0]

        self.assertIsNone(result['team'])
        self.assertEqual([42], result['sprintIds'])

    def test_projection_emits_only_one_stable_team_identity(self):
        cases = (
            ([{'teamId': 'team-1', 'title': 'Team One'}], {'id': 'team-1', 'name': 'Team One'}),
            ([{'id': 'team-1', 'name': 'Team One'}, {'id': 'team-2', 'name': 'Team Two'}], None),
            ({'name': 'Team without identity'}, None),
        )
        for raw_team, expected in cases:
            with self.subTest(raw_team=raw_team):
                child = issue('P-10', parent='P-1', issue_type='Task')
                child['fields']['customfield_30101'] = raw_team
                result = eng_board.project_board(
                    [issue('P-1')], [child], project_map=(('PROD', 'product'),), columns=self.columns,
                )['epics'][0]['children'][0]
                self.assertEqual(expected, result['team'])

    def test_projection_rejects_malformed_required_identity_without_type_errors(self):
        malformed = issue('P-1')
        malformed['fields']['status'] = []
        with self.assertRaisesRegex(eng_board.EngBoardError, 'board_projection_invalid') as raised:
            eng_board.project_board(
                [malformed], [], project_map=(('PROD', 'product'),), columns=self.columns,
            )
        self.assertEqual('epic.status', raised.exception.reason)


class FakeClock:
    """Deterministic stand-in for the service's monotonic clock seam."""

    def __init__(self):
        self.now = 100.0

    def advance(self, seconds):
        self.now += seconds

    def __call__(self):
        return self.now


class AllocationIndexStepTimingTests(unittest.TestCase):
    """Operational per-stage timings of the DELIVERY Allocation index (synthetic data only)."""

    def index(self, search, **extra):
        return eng_board.iter_allocation_cohort_batches(
            search, projects=(('PLAN', 'other'),), planning_type_ids=('10002',), components=('Platform',),
            allocation_field_id='customfield_40001', parent_clause='issuetype = 10001',
            parent_fields=eng_board.EPIC_FIELDS + ('customfield_40001',), terminal_statuses=(),
            cohort=eng_board.LeafCohort(), **extra)

    @staticmethod
    def initiative(key='PLAN-I1'):
        row = issue(key, project_key='PLAN', issue_type='Initiative')
        row['fields']['customfield_40001'] = {'value': 'Platform'}
        return row

    def routed_search(self, clock, leaf_parent):
        initiative = self.initiative()
        leaf = issue('PLAN-E1', project_key='PLAN', parent=leaf_parent, issue_type='Epic')

        def search(payload):
            jql = payload['jql']
            if 'cf[40001]' in jql:
                clock.advance(0.010)
                return {'issues': [initiative], 'isLast': True}
            if 'parent in' in jql:
                clock.advance(0.020)
                return {'issues': [leaf], 'isLast': True}
            if jql.startswith('key in'):
                clock.advance(0.040)
                return {'issues': [], 'isLast': True}
            clock.advance(0.030)
            return {'issues': [], 'isLast': True}
        return search

    def assert_steps(self, expected, steps):
        self.assertEqual(set(expected), set(steps))
        for key, value in expected.items():
            self.assertAlmostEqual(value, steps[key], places=6, msg=key)

    def test_steps_time_each_stage_and_skipped_stages_stay_zero(self):
        clock, steps = FakeClock(), {}
        with patch.object(eng_board, '_monotonic', clock, create=True):
            list(self.index(self.routed_search(clock, 'PLAN-I1'), step_ms=steps))
        self.assert_steps({'allocation_ms': 10.0, 'leaves_ms': 20.0, 'parents_ms': 0.0, 'lookup_ms': 0.0}, steps)

    def test_steps_time_both_fallback_lookups_for_a_non_admitted_parent(self):
        clock, steps = FakeClock(), {}
        with patch.object(eng_board, '_monotonic', clock, create=True):
            list(self.index(self.routed_search(clock, 'PLAN-I9'), step_ms=steps))
        self.assert_steps({'allocation_ms': 10.0, 'leaves_ms': 20.0, 'parents_ms': 30.0, 'lookup_ms': 40.0}, steps)

    def test_time_suspended_at_an_intermediate_yield_is_not_counted(self):
        clock, steps = FakeClock(), {}
        with patch.object(eng_board, '_monotonic', clock, create=True):
            for _epics, _complete in self.index(self.routed_search(clock, 'PLAN-I9'), step_ms=steps):
                clock.advance(5.0)  # the consumer is slow between frames
        self.assert_steps({'allocation_ms': 10.0, 'leaves_ms': 20.0, 'parents_ms': 30.0, 'lookup_ms': 40.0}, steps)

    def test_yields_are_unchanged_when_the_timing_dict_is_omitted(self):
        """Characterization: the optional argument never changes what is yielded."""
        clock = FakeClock()
        with patch.object(eng_board, '_monotonic', clock, create=True):
            without = list(self.index(self.routed_search(clock, 'PLAN-I9')))
            with_steps = list(self.index(self.routed_search(clock, 'PLAN-I9'), step_ms={}))
        self.assertEqual(without, with_steps)


if __name__ == '__main__':
    unittest.main()


class AllocationInitiativeFirstScanTests(unittest.TestCase):
    """The DELIVERY Allocation scan matches Initiatives by their own Allocation; Epic Allocation never gates."""

    def _run(self, leaves_by_parent):
        initiatives = []
        for key in leaves_by_parent:
            row = issue(key, project_key='PLAN', issue_type='Initiative')
            row['fields']['customfield_40001'] = {'value': 'Platform'}
            initiatives.append(row)
        calls = []

        def search(payload):
            calls.append(payload['jql'])
            if 'cf[40001] in' in payload['jql']:
                return {'issues': initiatives, 'isLast': True}
            keys = re.findall(r'"(PLAN-I\d+)"', payload['jql'])
            rows = []
            for key in keys:
                for leaf in leaves_by_parent[key]:
                    row = issue(leaf, project_key='PLAN', parent=key, issue_type='Epic')
                    # Epic-level Allocation values must be irrelevant to admission.
                    row['fields']['customfield_40001'] = {'value': 'Other'} if leaf.endswith('X') else None
                    rows.append(row)
            return {'issues': rows, 'isLast': True}
        cohort = eng_board.LeafCohort()
        final = None
        for final in eng_board.iter_allocation_cohort_batches(
                search, projects=(('PLAN', 'other'),), planning_type_ids=('10002',), components=('Platform',),
                allocation_field_id='customfield_40001', parent_clause='issuetype = 10001',
                parent_fields=eng_board.EPIC_FIELDS + ('customfield_40001',), terminal_statuses=(),
                cohort=cohort):
            pass
        return calls, cohort, final

    def test_initiative_shows_with_epics_lacking_or_differing_allocation(self):
        calls, cohort, final = self._run({'PLAN-I1': ['PLAN-E1A', 'PLAN-E1X']})
        self.assertEqual(['PLAN-I1'], [row['key'] for row in final[0]])
        self.assertEqual({'PLAN-E1A': 'PLAN-I1', 'PLAN-E1X': 'PLAN-I1'}, cohort.leaf_parent)
        child_jql = [jql for jql in calls if 'parent in' in jql]
        self.assertEqual(1, len(child_jql))
        self.assertNotIn('cf[40001]', child_jql[0])

    def test_matching_initiative_without_epics_still_shows(self):
        _calls, cohort, final = self._run({'PLAN-I2': []})
        self.assertEqual(['PLAN-I2'], [row['key'] for row in final[0]])
        self.assertEqual({}, cohort.leaf_parent)

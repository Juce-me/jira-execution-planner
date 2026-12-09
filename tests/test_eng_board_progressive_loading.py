import json
import re
import unittest
import threading
from types import SimpleNamespace
from unittest.mock import patch

from backend.routes import eng_board_routes
from backend.services import eng_board
from backend.services.eng_board_stream import (
    EngBoardRequestBudget, EngBoardRequestTransport, EngBoardStreamWriter,
)
from tests.test_eng_board_routes import FakeResponse, board_snapshot, db_context, epic, child
from tests.oauth_test_helpers import set_up_db_oauth


class EngBoardProgressiveLoadingTests(unittest.TestCase):
    def setUp(self):
        set_up_db_oauth(self)

    def test_parent_candidates_filtered_before_admitted_epic_limit(self):
        calls = []
        parent_count = 1001
        def search(payload, **kwargs):
            jql = payload['jql']
            calls.append(jql)
            if 'component in' in jql:
                return FakeResponse({'issues': [epic('ABC-1', 'To Do')], 'isLast': True})
            if 'issuetype = Epic' in jql:
                # Oracle: only ABC-2 passes the existing parent eligibility query.
                keys = re.findall(r'"(ABC-\d+)"', jql)
                rows = [epic('ABC-2', 'To Do')] if 'ABC-2' in keys else []
                return FakeResponse({'issues': rows, 'isLast': True})
            if 'cf[30101]' in jql:
                offset = int(payload.get('nextPageToken', '0'))
                rows = [child(f'ABC-{10000 + i}', f'ABC-{2 + i}')
                        for i in range(offset, min(offset + 100, parent_count))]
                last = offset + 100 >= parent_count
                return FakeResponse({'issues': rows, 'isLast': last,
                                     **({} if last else {'nextPageToken': str(offset + 100)})})
            return FakeResponse({'issues': [], 'isLast': True})
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search),
                board_snapshot(teams=('team-a',)), EngBoardRequestTransport())]
        self.assertEqual('complete', frames[-1]['type'])
        self.assertEqual('success', frames[-1]['outcome'])
        self.assertEqual(2, frames[-1]['epicCount'])
        self.assertEqual(0, frames[-1]['childCount'])
        self.assertEqual(26, sum('issuetype = Epic' in q and 'component in' not in q for q in calls))

    def test_true_admitted_parent_overflow_keeps_epic_limit(self):
        parent_count = eng_board.MAX_EPICS + 1
        parent_lookups = []

        def search(payload, **kwargs):
            jql = payload['jql']
            if 'issuetype = Epic' in jql:
                keys = re.findall(r'"(ABC-\d+)"', jql)
                parent_lookups.append(tuple(keys))
                return FakeResponse({'issues': [epic(key, 'To Do') for key in keys], 'isLast': True})
            if 'cf[30101]' in jql:
                offset = int(payload.get('nextPageToken', '0'))
                rows = [child(f'ABC-{20000 + i}', f'ABC-{2 + i}')
                        for i in range(offset, min(offset + 100, parent_count))]
                last = offset + 100 >= parent_count
                return FakeResponse({'issues': rows, 'isLast': last,
                                     **({} if last else {'nextPageToken': str(offset + 100)})})
            return FakeResponse({'issues': [], 'isLast': True})

        with self.assertLogs(eng_board_routes.LOGGER, level='WARNING') as logs, patch.object(
            eng_board_routes, '_assert_current', return_value=db_context(),
        ):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search),
                board_snapshot(components=(), teams=('team-a',)), EngBoardRequestTransport())]

        self.assertEqual('error', frames[-1]['type'])
        self.assertEqual('scope_too_large', frames[-1]['code'])
        self.assertFalse(any(frame.get('outcome') == 'success' for frame in frames))
        self.assertFalse(any(frame['type'] in {'progress', 'column', 'column_error'} for frame in frames))
        evidence = '\n'.join(logs.output)
        self.assertIn('code=board_scope_too_large', evidence)
        self.assertIn('phase=index', evidence)
        self.assertIn('limit=unique_keys', evidence)
        self.assertIn('observed=1001', evidence)
        candidates = [frame for frame in frames
                      if frame['type'] == 'index' and frame.get('membership') == 'candidate']
        self.assertTrue(candidates, 'the admitted prefix must be visible before true overflow')
        self.assertEqual(eng_board.MAX_EPICS, len(candidates[-1]['epics']))
        self.assertEqual(26, len(parent_lookups))
        self.assertTrue(all(len(batch) <= eng_board.MAX_BATCH_SIZE for batch in parent_lookups))

    def test_exact_team_parent_epic_limit_completes_authoritatively(self):
        parent_count = eng_board.MAX_EPICS
        parent_lookups = []

        def search(payload, **kwargs):
            jql = payload['jql']
            if 'issuetype = Epic' in jql:
                keys = re.findall(r'"(ABC-\d+)"', jql)
                parent_lookups.append(tuple(keys))
                return FakeResponse({
                    'issues': [epic(key, 'To Do') for key in keys], 'isLast': True,
                })
            if 'cf[30101]' in jql:
                offset = int(payload.get('nextPageToken', '0'))
                rows = [child(f'WORK-{i + 1:04d}', f'ABC-{i + 1:04d}')
                        for i in range(offset, min(offset + 100, parent_count))]
                last = offset + 100 >= parent_count
                return FakeResponse({
                    'issues': rows, 'isLast': last,
                    **({} if last else {'nextPageToken': str(offset + 100)}),
                })
            return FakeResponse({'issues': [], 'isLast': True})

        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search),
                board_snapshot(components=(), teams=('team-a',)), EngBoardRequestTransport())]

        candidates = [frame for frame in frames
                      if frame['type'] == 'index' and frame.get('membership') == 'candidate']
        authoritative = [frame for frame in frames
                         if frame['type'] == 'index' and frame.get('membership') == 'authoritative']
        self.assertTrue(candidates)
        self.assertEqual(1, len(authoritative))
        self.assertEqual(parent_count, len(authoritative[0]['epics']))
        self.assertEqual(('complete', 'success', parent_count), (
            frames[-1]['type'], frames[-1]['outcome'], frames[-1]['epicCount'],
        ))
        self.assertEqual(25, len(parent_lookups))
        self.assertTrue(all(len(batch) <= eng_board.MAX_BATCH_SIZE for batch in parent_lookups))

    def test_cumulative_candidates_fit_generation_budget(self):
        page_size = 10
        summaries = 'x' * 4096
        component_pages = []

        def search(payload, **kwargs):
            jql = payload['jql']
            if 'component in' in jql:
                offset = int(payload.get('nextPageToken', '0'))
                component_pages.append(offset)
                rows = []
                for index in range(offset, offset + page_size):
                    row = epic(f'ABC-{index + 1}', 'To Do')
                    row['fields']['summary'] = summaries
                    rows.append(row)
                last = offset + page_size == eng_board.MAX_EPICS
                return FakeResponse({'issues': rows, 'isLast': last,
                                     **({} if last else {'nextPageToken': str(offset + page_size)})})
            # Team discovery and child hydration are deliberately empty.
            return FakeResponse({'issues': [], 'isLast': True})

        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            lines = list(eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search),
                board_snapshot(teams=('team-a',)), EngBoardRequestTransport()))
        frames = [json.loads(line) for line in lines]
        candidate_pairs = [(line, frame) for line, frame in zip(lines, frames)
                           if frame['type'] == 'index' and frame['membership'] == 'candidate']
        candidates = [line for line, _frame in candidate_pairs]
        indexes = [frame for frame in frames if frame['type'] == 'index']

        self.assertEqual(list(range(0, eng_board.MAX_EPICS, page_size)), component_pages)
        self.assertEqual('success', frames[-1]['outcome'])
        self.assertEqual(eng_board.MAX_EPICS, frames[-1]['epicCount'])
        self.assertEqual(0, frames[-1]['childCount'])
        self.assertTrue(candidates)
        self.assertTrue(all(frame['membership'] == 'candidate' for frame in indexes[:-1]))
        self.assertEqual('authoritative', indexes[-1]['membership'])
        candidate_key_sets = [set(row['key'] for row in frame['epics'])
                              for _line, frame in candidate_pairs]
        self.assertTrue(all(left <= right for left, right in zip(
            candidate_key_sets, candidate_key_sets[1:],
        )))
        self.assertEqual(eng_board.MAX_EPICS, len(indexes[-1]['epics']))
        self.assertLessEqual(sum(map(len, candidates)), 8 * 1024 * 1024)
        self.assertLessEqual(sum(map(len, lines)), 32 * 1024 * 1024)
        self.assertLessEqual(max(map(len, lines)), 8 * 1024 * 1024 + 1)

    def test_injected_candidate_schedule_bounds_multibyte_cumulative_frames(self):
        rows = []
        updates = []
        for offset in range(0, eng_board.MAX_EPICS, 10):
            for index in range(offset, offset + 10):
                row = epic(f'ABC-{index + 1}', 'To Do')
                row['fields']['summary'] = '🚀' * 1024
                rows.append(row)
            updates.append({
                'phase': 'component', 'epics': tuple(rows),
                'phaseComplete': offset == eng_board.MAX_EPICS - 10,
                'final': offset == eng_board.MAX_EPICS - 10,
            })

        server = SimpleNamespace(current_jira_search=lambda *_args, **_kwargs: FakeResponse({
            'issues': [], 'isLast': True,
        }))
        projection_sizes = []
        real_project_board = eng_board.project_board

        def observe_projection(epics, *args, **kwargs):
            projection_sizes.append(len(epics))
            return real_project_board(epics, *args, **kwargs)

        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()), \
             patch.object(eng_board, 'project_board', side_effect=observe_projection):
            lines = list(eng_board_routes._frame_stream(
                server, board_snapshot(), EngBoardRequestTransport(),
                _candidate_updates=updates,
            ))

        frames = [json.loads(line) for line in lines]
        candidate_lines = [line for line, frame in zip(lines, frames)
                           if frame['type'] == 'index'
                           and frame.get('membership') == 'candidate']
        indexes = [frame for frame in frames if frame['type'] == 'index']
        self.assertEqual(
            [10, 20, 40, 80, 160, 320, 640, 1000],
            [len(frame['epics']) for frame in indexes],
        )
        self.assertLessEqual(sum(map(len, candidate_lines)), 8 * 1024 * 1024)
        self.assertLessEqual(sum(map(len, lines)), 32 * 1024 * 1024)
        self.assertEqual(100, projection_sizes.count(10))
        self.assertFalse(set(projection_sizes).intersection({20, 40, 80, 160, 320, 640}))
        self.assertGreaterEqual(projection_sizes.count(1000), 2)
        self.assertEqual(('complete', 'success', 1000), (
            frames[-1]['type'], frames[-1]['outcome'], frames[-1]['epicCount'],
        ))

    def test_candidate_policy_suppresses_duplicates_and_shares_phase_allocation(self):
        rows = [epic(f'ABC-{index}', 'To Do') for index in range(1, 6)]
        updates = (
            {'phase': 'component', 'epics': rows[:1]},
            {'phase': 'component', 'epics': rows[:1]},
            {'phase': 'component', 'epics': rows[:2], 'phaseComplete': True},
            {'phase': 'team', 'epics': rows[:3]},
            {'phase': 'team', 'epics': rows[:3]},
            {'phase': 'team', 'epics': rows[:4]},
            {'phase': 'team', 'epics': rows, 'phaseComplete': True, 'final': True},
        )
        server = SimpleNamespace(current_jira_search=lambda *_args, **_kwargs: FakeResponse({
            'issues': [], 'isLast': True,
        }))
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                server, board_snapshot(), EngBoardRequestTransport(),
                _candidate_updates=updates,
            )]

        indexes = [frame for frame in frames if frame['type'] == 'index']
        self.assertEqual([1, 2, 3, 5], [len(frame['epics']) for frame in indexes])
        self.assertEqual(['candidate', 'candidate', 'candidate', 'authoritative'], [
            frame['membership'] for frame in indexes
        ])

    def test_exhausted_candidate_allocation_skips_optional_updates_but_keeps_final_union(self):
        rows = []
        for index in range(3):
            row = epic(f'ABC-{index + 1}', 'To Do')
            row['fields']['summary'] = '🚀' * 1000
            rows.append(row)
        updates = (
            {'phase': 'component', 'epics': rows[:1], 'phaseComplete': True},
            {'phase': 'team', 'epics': rows[:2]},
            {'phase': 'team', 'epics': rows, 'phaseComplete': True, 'final': True},
        )
        server = SimpleNamespace(current_jira_search=lambda *_args, **_kwargs: FakeResponse({
            'issues': [], 'isLast': True,
        }))
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()), \
             patch.object(eng_board_routes, '_CANDIDATE_INDEX_BYTES', 5000):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                server, board_snapshot(), EngBoardRequestTransport(),
                _candidate_updates=updates,
            )]

        indexes = [frame for frame in frames if frame['type'] == 'index']
        self.assertEqual([1, 3], [len(frame['epics']) for frame in indexes])
        self.assertEqual(['candidate', 'authoritative'], [frame['membership'] for frame in indexes])
        self.assertEqual('success', frames[-1]['outcome'])

    def test_retainable_discovery_failure_offers_latest_suppressed_union(self):
        rows = [epic(f'ABC-{index}', 'To Do') for index in range(1, 4)]

        def updates():
            yield {'phase': 'component', 'epics': rows[:1]}
            yield {'phase': 'component', 'epics': rows[:2]}
            yield {'phase': 'component', 'epics': rows}
            raise eng_board_routes.EngBoardRequestDeadline('deadline_exceeded')

        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=lambda *_args, **_kwargs: None),
                board_snapshot(), EngBoardRequestTransport(),
                _candidate_updates=updates(),
            )]

        candidates = [frame for frame in frames if frame['type'] == 'index']
        self.assertEqual([1, 2, 3], [len(frame['epics']) for frame in candidates])
        self.assertEqual(('error', 'deadline_exceeded'), (
            frames[-1]['type'], frames[-1]['code'],
        ))

    def test_candidate_policy_validates_in_place_updates_without_mutating_prior_frames(self):
        row = epic('ABC-1', 'To Do')

        def updates():
            yield {'phase': 'component', 'epics': [row]}
            row['fields']['summary'] = 'mutated after validation'
            yield {
                'phase': 'component', 'epics': [row],
                'phaseComplete': True, 'final': True,
            }

        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=lambda *_args, **_kwargs: FakeResponse({
                    'issues': [], 'isLast': True,
                })),
                board_snapshot(), EngBoardRequestTransport(),
                _candidate_updates=updates(),
            )]

        indexes = [frame for frame in frames if frame['type'] == 'index']
        self.assertEqual(['candidate', 'authoritative'], [
            frame['membership'] for frame in indexes
        ])
        self.assertEqual('ABC-1 summary', indexes[0]['epics'][0]['summary'])
        self.assertEqual('mutated after validation', indexes[1]['epics'][0]['summary'])
        self.assertEqual('success', frames[-1]['outcome'])

    def test_team_parent_first_batch_is_visible_while_second_lookup_is_held_then_fails(self):
        second_lookup_started = threading.Event()
        release = threading.Event()
        published = threading.Event()
        observed = []
        lookup_calls = []
        parent_keys = [f'ABC-{index + 2:04d}' for index in range(80)]

        def search(payload, **kwargs):
            jql = payload['jql']
            if 'cf[30101]' in jql:
                return FakeResponse({
                    'issues': [child(f'ABC-{10000 + i}', key) for i, key in enumerate(parent_keys)],
                    'isLast': True,
                })
            if 'issuetype = Epic' in jql:
                keys = re.findall(r'"(ABC-\d+)"', jql)
                lookup_calls.append(tuple(keys))
                if parent_keys[40] in keys:
                    second_lookup_started.set()
                    release.wait(2)
                    raise eng_board_routes.EngBoardRequestDeadline('deadline_exceeded')
                return FakeResponse({'issues': [epic(key, 'To Do') for key in keys], 'isLast': True})
            return FakeResponse({'issues': [], 'isLast': True})

        stream = eng_board_routes._frame_stream(
            SimpleNamespace(current_jira_search=search),
            board_snapshot(components=(), teams=('team-a',)), EngBoardRequestTransport())

        def consume():
            try:
                for line in stream:
                    frame = json.loads(line)
                    observed.append(frame)
                    if frame['type'] == 'index' and frame.get('membership') == 'candidate':
                        published.set()
            finally:
                stream.close()

        worker = threading.Thread(target=consume, daemon=True)
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            worker.start()
            try:
                self.assertTrue(second_lookup_started.wait(1), 'second parent lookup did not start')
                self.assertTrue(published.wait(0.25), 'first eligible parent batch was not published')
            finally:
                release.set()
                worker.join(3)

        self.assertFalse(worker.is_alive())
        candidates = [frame for frame in observed
                      if frame['type'] == 'index' and frame.get('membership') == 'candidate']
        self.assertEqual(parent_keys[:40], [row['key'] for row in candidates[0]['epics']])
        self.assertEqual(('error', 'deadline_exceeded'), (observed[-1]['type'], observed[-1]['code']))
        self.assertEqual(2, len(lookup_calls))
        self.assertTrue(all(len(batch) <= eng_board.MAX_BATCH_SIZE for batch in lookup_calls))
        self.assertFalse(any(frame['type'] in {'column', 'column_error'} for frame in observed))
        self.assertFalse(any(frame.get('outcome') == 'success' for frame in observed))

    def test_component_overlap_and_ineligible_team_parents_do_not_inflate_admission(self):
        parent_queries = []

        def search(payload, **kwargs):
            jql = payload['jql']
            if 'component in' in jql:
                return FakeResponse({'issues': [epic('ABC-1', 'To Do')], 'isLast': True})
            if 'cf[30101]' in jql:
                # ABC-1 overlaps Component membership. ABC-3 is a discovered
                # parent but is filtered out by the existing eligible-Epic JQL.
                return FakeResponse({'issues': [
                    child('ABC-101', 'ABC-1'), child('ABC-102', 'ABC-2'),
                    child('ABC-103', 'ABC-3'),
                ], 'isLast': True})
            if 'issuetype = Epic' in jql:
                parent_queries.append(jql)
                return FakeResponse({
                    'issues': [epic('ABC-2', 'To Do')] if 'ABC-2' in jql else [],
                    'isLast': True,
                })
            return FakeResponse({'issues': [], 'isLast': True})

        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search),
                board_snapshot(teams=('team-a',)), EngBoardRequestTransport())]

        self.assertEqual('success', frames[-1]['outcome'])
        self.assertEqual(2, frames[-1]['epicCount'])
        authoritative = [frame for frame in frames
                         if frame['type'] == 'index' and frame['membership'] == 'authoritative']
        self.assertEqual(['ABC-1', 'ABC-2'], [row['key'] for row in authoritative[-1]['epics']])
        self.assertTrue(parent_queries)
        self.assertTrue(all('ABC-1' not in query.split('key in (', 1)[-1]
                            for query in parent_queries))

    def test_non_string_team_relationship_and_epic_keys_fail_before_candidate(self):
        cases = (
            ('parent_bool', None, {'key': True}, True, 'invalid_page'),
            ('epic_link_number', 123, {'key': 'ABC-2'}, 123, 'invalid_page'),
            ('returned_epic_number', None, {'key': '123'}, 123, 'board_data_invalid'),
        )
        for name, epic_link, parent, returned_key, error_code in cases:
            with self.subTest(name=name):
                def search(payload, **kwargs):
                    if 'cf[30101]' in payload['jql']:
                        fields = {'parent': parent, 'customfield_10014': epic_link}
                        return FakeResponse({
                            'issues': [{'key': 'WORK-1', 'fields': fields}], 'isLast': True,
                        })
                    row = epic(returned_key, 'To Do')
                    row['key'] = returned_key
                    return FakeResponse({'issues': [row], 'isLast': True})

                snapshot = board_snapshot(
                    components=(), teams=('team-a',),
                    epic_link_field_id='customfield_10014' if epic_link is not None else None,
                )
                with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
                    frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                        SimpleNamespace(current_jira_search=search), snapshot,
                        EngBoardRequestTransport())]

                self.assertEqual(('error', error_code), (
                    frames[-1]['type'], frames[-1]['code'],
                ))
                self.assertFalse(any(frame['type'] == 'index' for frame in frames))

    def test_component_first_page_is_visible_while_second_page_is_held(self):
        second_page_started = threading.Event()
        release = threading.Event()
        published = threading.Event()
        observed = []
        page_calls = []

        def search(payload, **kwargs):
            jql = payload['jql']
            if 'component in' not in jql:
                return FakeResponse({'issues': [], 'isLast': True})
            token = payload.get('nextPageToken')
            page_calls.append(dict(payload))
            if token:
                second_page_started.set()
                release.wait(2)
                return FakeResponse({'issues': [epic('ABC-2', 'To Do')], 'isLast': True})
            return FakeResponse({
                'issues': [epic('ABC-1', 'To Do')], 'isLast': False, 'nextPageToken': 'page-2',
            })

        stream = eng_board_routes._frame_stream(
            SimpleNamespace(current_jira_search=search), board_snapshot(), EngBoardRequestTransport())

        def consume():
            try:
                for line in stream:
                    frame = json.loads(line)
                    observed.append(frame)
                    if frame['type'] == 'index' and frame.get('membership') == 'candidate':
                        published.set()
            finally:
                stream.close()

        worker = threading.Thread(target=consume, daemon=True)
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            worker.start()
            try:
                self.assertTrue(second_page_started.wait(1), 'second Component page did not start')
                self.assertTrue(published.wait(0.25), 'first Component page was not published')
                pre_release = [frame for frame in observed
                               if frame['type'] == 'index'
                               and frame.get('membership') == 'candidate']
                self.assertTrue(pre_release)
                self.assertEqual(['ABC-1'], [row['key'] for row in pre_release[-1]['epics']])
            finally:
                release.set()
                worker.join(3)

        self.assertFalse(worker.is_alive())
        self.assertEqual([None, 'page-2'], [payload.get('nextPageToken') for payload in page_calls])
        self.assertEqual(2, len(page_calls))
        self.assertTrue(all(eng_board.encoded_search_bytes(
            payload['jql'], payload['fields'], payload.get('nextPageToken'),
        ) <= eng_board.MAX_ENCODED_REQUEST_BYTES for payload in page_calls))
        self.assertEqual('success', observed[-1]['outcome'])

    def test_component_deadline_retains_first_page_candidate(self):
        clock = [0.0]
        calls = []

        def search(payload, **kwargs):
            if 'component in' not in payload['jql']:
                return FakeResponse({'issues': [], 'isLast': True})
            calls.append(payload.get('nextPageToken'))
            if payload.get('nextPageToken'):
                raise AssertionError('deadline must stop the second page before dispatch')
            clock[0] = 31.0
            return FakeResponse({
                'issues': [epic('ABC-1', 'To Do')], 'isLast': False, 'nextPageToken': 'page-2',
            })

        transport = EngBoardRequestTransport(
            budget=EngBoardRequestBudget.start(now_fn=lambda: clock[0]))
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search), board_snapshot(), transport)]

        candidates = [frame for frame in frames
                      if frame['type'] == 'index' and frame.get('membership') == 'candidate']
        self.assertEqual([None], calls)
        self.assertTrue(candidates, 'the validated page-1 Epic must survive the deadline')
        self.assertEqual(['ABC-1'], [row['key'] for row in candidates[-1]['epics']])
        self.assertEqual(('error', 'deadline_exceeded'), (frames[-1]['type'], frames[-1]['code']))

    def test_byte_limit_emits_parseable_terminal(self):
        large = epic('ABC-1', 'To Do')
        large['fields']['summary'] = 'x' * 4096

        def search(payload, **kwargs):
            if 'issuetype = Epic' in payload['jql']:
                return FakeResponse({'issues': [large], 'isLast': True})
            return FakeResponse({'issues': [], 'isLast': True})

        real_writer = EngBoardStreamWriter
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()), patch.object(
            eng_board_routes, 'EngBoardStreamWriter',
            side_effect=lambda **options: real_writer(max_frame_bytes=1024, max_generation_bytes=8192, **options),
        ):
            try:
                lines = list(eng_board_routes._frame_stream(
                    SimpleNamespace(current_jira_search=search), board_snapshot(),
                    EngBoardRequestTransport()))
            except Exception as error:
                self.fail(f'writer exception escaped instead of a parseable terminal: {type(error).__name__}')

        frames = [json.loads(line.decode('utf-8')) for line in lines]
        self.assertEqual(['start', 'error'], [frame['type'] for frame in frames])
        self.assertEqual(list(range(len(frames))), [frame['sequence'] for frame in frames])
        self.assertEqual(1, sum(frame['type'] == 'error' for frame in frames))
        self.assertEqual(('error', 'scope_too_large'), (frames[-1]['type'], frames[-1]['code']))
        self.assertLessEqual(len(lines[-1]), 1024)

    def test_generation_overflow_preserves_the_last_reserved_terminal(self):
        snapshot = board_snapshot()
        generation_id = 'generation-boundary'
        start_line = EngBoardStreamWriter().prepare(
            eng_board_routes._start_frame(snapshot, generation_id)
        )
        generation_limit = len(start_line) + 1024
        real_writer = EngBoardStreamWriter
        server = SimpleNamespace(current_jira_search=lambda *_args, **_kwargs: FakeResponse({
            'issues': [], 'isLast': True,
        }))

        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()), patch.object(
            eng_board_routes, 'EngBoardStreamWriter',
            side_effect=lambda **options: real_writer(max_generation_bytes=generation_limit, **options),
        ):
            lines = list(eng_board_routes._frame_stream(
                server, snapshot, EngBoardRequestTransport(), generation_id=generation_id,
            ))

        frames = [json.loads(line) for line in lines]
        self.assertEqual(['start', 'error'], [frame['type'] for frame in frames])
        self.assertEqual([0, 1], [frame['sequence'] for frame in frames])
        self.assertEqual('scope_too_large', frames[-1]['code'])
        self.assertLessEqual(len(lines[-1]), 1024)
        self.assertLessEqual(sum(map(len, lines)), generation_limit)

    def test_required_column_overflow_stops_children_and_emits_scope_terminal(self):
        large_child = child('ABC-11', 'ABC-1')
        large_child['fields']['summary'] = 'x' * 4096

        def search(payload, **_kwargs):
            if 'issuetype = Epic' in payload['jql']:
                return FakeResponse({'issues': [epic('ABC-1', 'To Do')], 'isLast': True})
            return FakeResponse({'issues': [large_child], 'isLast': True})

        real_writer = EngBoardStreamWriter
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()), patch.object(
            eng_board_routes, 'EngBoardStreamWriter',
            side_effect=lambda **options: real_writer(max_frame_bytes=1024, max_generation_bytes=8192, **options),
        ):
            lines = list(eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search), board_snapshot(),
                EngBoardRequestTransport(),
            ))

        frames = [json.loads(line) for line in lines]
        self.assertEqual(list(range(len(frames))), [frame['sequence'] for frame in frames])
        self.assertEqual('start', frames[0]['type'])
        self.assertEqual('index', frames[1]['type'])
        self.assertFalse(any(frame['type'] == 'column' for frame in frames))
        self.assertEqual(('error', 'scope_too_large'), (
            frames[-1]['type'], frames[-1]['code'],
        ))
        self.assertLessEqual(len(lines[-1]), 1024)

    def test_large_component_index_is_batched_before_authoritative_frame(self):
        components = tuple(f'Component {index:03d} ' + ('x' * 48) for index in range(150))
        queries = []

        def search(payload, **kwargs):
            queries.append(payload)
            if 'issuetype = Epic' in payload['jql']:
                return FakeResponse({'issues': [epic('ABC-1', 'To Do')], 'isLast': True})
            return FakeResponse({'issues': [], 'isLast': True})

        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search), board_snapshot(components=components),
                EngBoardRequestTransport(),
            )]

        index_queries = [query for query in queries if 'issuetype = Epic' in query['jql']]
        self.assertGreater(len(index_queries), 1)
        for query in index_queries:
            self.assertLessEqual(
                eng_board.encoded_search_bytes(query['jql'], query['fields']),
                eng_board.MAX_ENCODED_REQUEST_BYTES,
            )
        indexes = [frame for frame in frames if frame['type'] == 'index']
        self.assertEqual(2, len(indexes))
        self.assertEqual('candidate', indexes[0]['membership'])
        self.assertEqual('authoritative', indexes[-1]['membership'])
        self.assertEqual(['ABC-1'], [row['key'] for row in indexes[-1]['epics']])
        self.assertEqual('success', frames[-1]['outcome'])

    def test_repeated_component_epic_refreshes_final_representation_without_extra_candidate(self):
        components = tuple(f'Component {index:03d} ' + ('x' * 48) for index in range(150))
        index_calls = 0

        def search(payload, **_kwargs):
            nonlocal index_calls
            if 'issuetype = Epic' not in payload['jql']:
                return FakeResponse({'issues': [], 'isLast': True})
            index_calls += 1
            row = epic('ABC-1', 'To Do')
            row['fields']['summary'] = f'validated representation {index_calls}'
            return FakeResponse({'issues': [row], 'isLast': True})

        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search),
                board_snapshot(components=components), EngBoardRequestTransport(),
            )]

        self.assertGreater(index_calls, 1)
        indexes = [frame for frame in frames if frame['type'] == 'index']
        self.assertEqual(['candidate', 'authoritative'], [
            frame['membership'] for frame in indexes
        ])
        self.assertEqual('validated representation 1', indexes[0]['epics'][0]['summary'])
        self.assertEqual(
            f'validated representation {index_calls}', indexes[1]['epics'][0]['summary'],
        )
        self.assertEqual('success', frames[-1]['outcome'])

    def test_distinct_component_batches_publish_second_candidate_before_next_request(self):
        components = ('First', 'Second', 'Third')
        third_request_started = threading.Event()
        release = threading.Event()
        second_candidate_published = threading.Event()
        observed = []
        index_calls = 0

        def search(payload, **_kwargs):
            nonlocal index_calls
            if 'issuetype = Epic' not in payload['jql']:
                return FakeResponse({'issues': [], 'isLast': True})
            index_calls += 1
            if index_calls == 3:
                third_request_started.set()
                release.wait(2)
            return FakeResponse({
                'issues': [epic(f'ABC-{index_calls}', 'To Do')], 'isLast': True,
            })

        stream = eng_board_routes._frame_stream(
            SimpleNamespace(current_jira_search=search),
            board_snapshot(components=components), EngBoardRequestTransport(),
        )

        def consume():
            try:
                for line in stream:
                    frame = json.loads(line)
                    observed.append(frame)
                    if (frame['type'] == 'index'
                            and frame.get('membership') == 'candidate'
                            and len(frame['epics']) == 2):
                        second_candidate_published.set()
            finally:
                stream.close()

        worker = threading.Thread(target=consume, daemon=True)
        with patch.object(eng_board, 'MAX_BATCH_SIZE', 1), patch.object(
            eng_board_routes, '_assert_current', return_value=db_context(),
        ):
            worker.start()
            try:
                self.assertTrue(third_request_started.wait(1), 'third Component request did not start')
                self.assertTrue(
                    second_candidate_published.wait(0.25),
                    'second candidate was not published before the next request',
                )
            finally:
                release.set()
                worker.join(3)

        self.assertFalse(worker.is_alive())
        indexes = [frame for frame in observed if frame['type'] == 'index']
        self.assertEqual(['candidate', 'candidate', 'authoritative'], [
            frame['membership'] for frame in indexes
        ])
        self.assertEqual(['ABC-1', 'ABC-2', 'ABC-3'], [
            row['key'] for row in indexes[-1]['epics']
        ])
        self.assertEqual('success', observed[-1]['outcome'])

    def test_component_epics_are_visible_before_team_discovery_deadline(self):
        clock = [0.0]
        def search(payload, **kwargs):
            if 'issuetype = Epic' in payload['jql']:
                return FakeResponse({'issues': [epic('ABC-1', 'To Do')], 'isLast': True})
            clock[0] = 31.0
            return FakeResponse({'issues': [], 'isLast': False, 'nextPageToken': 'next'})
        transport = EngBoardRequestTransport(budget=EngBoardRequestBudget.start(now_fn=lambda: clock[0]))
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search), board_snapshot(teams=('team-a',)), transport,
            )]
        self.assertEqual('deadline_exceeded', frames[-1]['code'])
        indexes = [frame for frame in frames if frame['type'] == 'index']
        self.assertTrue(indexes, 'Component Epics disappeared behind the team discovery deadline')
        self.assertEqual('ABC-1', indexes[0]['epics'][0]['key'])
        self.assertEqual('candidate', indexes[0]['membership'])

    def test_story_progress_arrives_before_second_page_finishes(self):
        release = threading.Event()
        second_started = threading.Event()
        def search(payload, **kwargs):
            if 'issuetype = Epic' in payload['jql']:
                return FakeResponse({'issues': [epic('ABC-1', 'To Do')], 'isLast': True})
            if payload.get('nextPageToken'):
                second_started.set()
                release.wait(5)
                return FakeResponse({'issues': [child('ABC-12', 'ABC-1')], 'isLast': True})
            return FakeResponse({'issues': [child('ABC-11', 'ABC-1')], 'isLast': False, 'nextPageToken': 'next'})
        frames = eng_board_routes._frame_stream(
            SimpleNamespace(current_jira_search=search), board_snapshot(), EngBoardRequestTransport(),
        )
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            try:
                self.assertEqual('start', json.loads(next(frames))['type'])
                self.assertEqual('index', json.loads(next(frames))['type'])
                progress = json.loads(next(frames))
                self.assertEqual('progress', progress['type'])
                self.assertEqual(1, progress['loadedChildren'])
                self.assertEqual({'In Progress': 1}, progress['byEpic'][0]['statusCounts'])
                self.assertTrue(second_started.wait(1))
            finally:
                release.set()
            remaining = [json.loads(line) for line in frames]
        self.assertEqual('success', remaining[-1]['outcome'])
        self.assertEqual(2, remaining[-1]['childCount'])
        last_progress = [row for row in remaining if row['type'] == 'progress'][-1]
        self.assertEqual(2, last_progress['loadedChildren'])
        self.assertEqual({'In Progress': 2}, last_progress['byEpic'][0]['statusCounts'])

    def test_discovery_paging_survives_page_tokens_that_scale_with_the_jql(self):
        pages = []

        def search(payload):
            if 'issuetype = Epic' in payload['jql']:
                return {'issues': [], 'isLast': True}
            pages.append(payload)
            if len(pages) > 1:
                return {'issues': [], 'isLast': True}
            # Jira Cloud returns a continuation token that scales with the JQL
            # text; observed between 1.35x and 1.5x of the query length.
            return {
                'issues': [child(f'ABC-{900 + index}', 'ABC-1') for index in range(100)],
                'isLast': False, 'nextPageToken': 'T' * round(len(payload['jql']) * 1.5),
            }

        eng_board.discover_team_epics(
            search, projects=(('ABC', 'product'),), issue_type_ids=('10001',),
            team_ids=('team-a',),
            existing_epics=[epic(f'ABC-{index}', 'To Do') for index in range(160)],
            epic_fields=eng_board.EPIC_FIELDS, terminal_statuses=('Done',),
            epic_link_field_id='customfield_10014',
        )
        self.assertEqual(2, len(pages))

    def test_paged_search_bytes_budgets_for_a_jql_proportional_page_token(self):
        jql = 'project in ("ABC") AND issuetype = Epic AND ' + ' AND '.join(
            f'labels = "value-{index}"' for index in range(50)
        )
        fields = ('summary', 'status')
        self.assertGreaterEqual(
            eng_board.paged_search_bytes(jql, fields),
            eng_board.encoded_search_bytes(jql, fields, 'T' * round(len(jql) * 1.5)),
        )

    def test_batch_splitters_keep_their_continuation_requests_within_budget(self):
        def child_jql(keys):
            return eng_board.build_child_jql(
                (('ABCDEFGH', 'product'),), ('10001',), keys,
                epic_link_field_id='customfield_10014',
            )

        keys = [f'ABCDEFGH-{100000 + index}' for index in range(400)]
        fields = eng_board.CHILD_BASE_FIELDS
        for batch in eng_board.split_epic_batches(keys, child_jql, fields):
            self.assertLessEqual(
                eng_board.paged_search_bytes(child_jql(list(batch)), fields),
                eng_board.MAX_ENCODED_REQUEST_BYTES,
            )

        def component_jql(batch):
            return eng_board.build_epic_index_jql(
                (('ABCDEFGH', 'product'),), batch, ('Done',), 28,
            )

        components = [f'Platform Component Number {index:03d}' for index in range(60)]
        for batch in eng_board.split_component_batches(components, component_jql, fields):
            self.assertLessEqual(
                eng_board.paged_search_bytes(component_jql(list(batch)), fields),
                eng_board.MAX_ENCODED_REQUEST_BYTES,
            )

    def test_slow_consumer_keeps_progress_queue_bounded_and_final_children_complete(self):
        import queue
        from backend.services.eng_board_stream import EngBoardChildScheduler
        all_pages_published = threading.Event()
        queues = []
        real_queue = queue.Queue
        class ObservedQueue(real_queue):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                self.peak = 0
                self.published = 0
                queues.append(self)
            def put_nowait(self, item):
                super().put_nowait(item)
                self.peak = max(self.peak, self.qsize())
                self.published += 1
                if self.published == 5:
                    all_pages_published.set()
        original_results = EngBoardChildScheduler.results
        def delayed_results(scheduler, **kwargs):
            self.assertTrue(all_pages_published.wait(2), 'Producer blocked on slow consumer')
            yield from original_results(scheduler, **kwargs)
        def search(payload, **kwargs):
            if 'issuetype = Epic' in payload['jql']:
                return FakeResponse({'issues': [epic('ABC-1', 'To Do')], 'isLast': True})
            page = int(payload.get('nextPageToken', '0'))
            return FakeResponse({
                'issues': [child(f'ABC-{100 + page}', 'ABC-1')], 'isLast': page == 4,
                **({'nextPageToken': str(page + 1)} if page < 4 else {}),
            })
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()), patch.object(
            eng_board_routes.queue, 'Queue', ObservedQueue,
        ), patch.object(EngBoardChildScheduler, 'results', delayed_results):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search), board_snapshot(), EngBoardRequestTransport(),
            )]
        self.assertEqual(2, queues[0].maxsize)
        self.assertEqual(2, queues[0].peak)
        self.assertEqual('success', frames[-1]['outcome'])
        self.assertEqual(5, frames[-1]['childCount'])
        progress = [frame for frame in frames if frame['type'] == 'progress']
        self.assertEqual(2, len(progress))
        self.assertEqual(5, progress[-1]['loadedChildren'])

    def _column_with_batches(self, epic_count, on_child_search):
        epics = [epic(f'ABC-{index}', 'To Do') for index in range(1, epic_count + 1)]

        def search(payload, **kwargs):
            if 'issuetype = Epic' in payload['jql']:
                start = int(payload.get('nextPageToken') or 0)
                end = start + payload['maxResults']
                return FakeResponse({'issues': epics[start:end], 'isLast': end >= len(epics),
                                     **({'nextPageToken': str(end)} if end < len(epics) else {})})
            first = re.search(r'"(ABC-\d+)"', payload['jql']).group(1)
            on_child_search()
            return FakeResponse({'issues': [child(f'ABC-{1000 + int(first[4:])}', first)], 'isLast': True})

        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            return [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search), board_snapshot(), EngBoardRequestTransport(),
            )]

    def test_one_column_runs_its_child_batches_side_by_side(self):
        both_batches = threading.Barrier(2, timeout=3)
        broken = []

        def meet():
            try:
                both_batches.wait()
            except threading.BrokenBarrierError:
                broken.append(True)

        frames = self._column_with_batches(eng_board.MAX_BATCH_SIZE + 1, meet)

        self.assertEqual([], broken, 'the second batch waited for the first')
        column = next(frame for frame in frames if frame['type'] == 'column' and frame['columnId'] == 'todo')
        self.assertEqual(2, len(column['children']))
        self.assertEqual('success', frames[-1]['outcome'])
        self.assertEqual(2, frames[-1]['diagnostics']['peakChildSearches'])

    def test_column_batches_share_the_child_search_limit(self):
        lock = threading.Lock()
        in_flight = [0, 0]

        def hold():
            with lock:
                in_flight[0] += 1
                in_flight[1] = max(in_flight[1], in_flight[0])
            threading.Event().wait(0.05)
            with lock:
                in_flight[0] -= 1

        frames = self._column_with_batches(eng_board.MAX_BATCH_SIZE * 5 + 1, hold)

        self.assertEqual('success', frames[-1].get('outcome'), frames[-1])
        self.assertEqual(6, frames[-1]['childCount'])
        self.assertEqual(4, in_flight[1])
        self.assertEqual(4, frames[-1]['diagnostics']['peakChildSearches'])

    def test_stream_logs_child_searches_and_freshness_time(self):
        with self.assertLogs(eng_board_routes.LOGGER, level='INFO') as logs:
            frames = self._column_with_batches(eng_board.MAX_BATCH_SIZE + 1, lambda: None)
        self.assertEqual('success', frames[-1]['outcome'])
        line = next(message for message in logs.output if 'ENG Board stream timings' in message)
        self.assertIn('outcome=success', line)
        self.assertIn('child_searches=2', line)
        self.assertRegex(line, r'freshness_checks=\d+ freshness_ms=\d+\.\d')

    def test_column_progress_never_moves_backward_between_its_batches(self):
        import queue
        calls, second_started, calls_lock = [], threading.Event(), threading.Lock()

        class SlowFirstProgressQueue(queue.Queue):
            """Delays the first progress enqueue, giving a sibling batch the chance to overtake it."""
            def put_nowait(self, item):
                with calls_lock:
                    calls.append(item)
                    first = len(calls) == 1
                if first:
                    second_started.wait(0.5)
                else:
                    second_started.set()
                return super().put_nowait(item)

        with patch.object(eng_board_routes.queue, 'Queue', SlowFirstProgressQueue):
            frames = self._column_with_batches(eng_board.MAX_BATCH_SIZE + 1, lambda: None)

        self.assertEqual('success', frames[-1]['outcome'])
        self.assertEqual(2, len(calls), 'both batches publish progress')
        loaded = [frame['loadedChildren'] for frame in frames
                  if frame['type'] == 'progress' and frame['columnId'] == 'todo']
        self.assertEqual(sorted(loaded), loaded, 'an older progress snapshot overwrote a newer one')


from backend.services import planning_work  # noqa: E402
from tests.test_planning_work_profiles import bundle as profile_bundle, context as profile_context  # noqa: E402
from tests.test_work_reader_routes import leaf, parent_shell  # noqa: E402


def delivery_snapshot(components=('Platform',), teams=(), scope='allocation', **overrides):
    """A DELIVERY Board snapshot for synthetic Allocation Initiatives (as ComponentBoardStreamTests builds it)."""
    roles = planning_work.WorkRoles(profile_context('2027Q1', profile_bundle(None)))
    return board_snapshot(
        query=eng_board_routes.BoardQuery('department-a', scope, None, 'todo', False),
        components=components, teams=teams, projects=(('PLAN', 'other'),),
        group={'id': 'department-a', 'allocationTypes': []},
        issue_type_ids=('10002',), epic_link_field_id=None,
        work_request=SimpleNamespace(roles=roles, context=roles.context),
        parent_clause=roles.parent_clause(), **overrides)


def delivery_search(initiatives, leaves, calls=None, lock=None):
    """JQL-routed fake Jira: Allocation query, `parent in` leaves, `key in` leaf rows."""
    def search(payload, **kwargs):
        jql = payload['jql']
        if calls is not None:
            calls.append(payload)
        keys = re.findall(r'"(PLAN-[A-Z0-9]+)"', jql)
        if 'issuetype = 10001' in jql and 'cf[40001]' in jql:
            start = int(payload.get('nextPageToken') or 0)
            rows = list(initiatives.values())[start:start + eng_board.PAGE_SIZE]
            last = start + eng_board.PAGE_SIZE >= len(initiatives)
            return FakeResponse({'issues': rows, 'isLast': last,
                                 **({} if last else {'nextPageToken': str(start + eng_board.PAGE_SIZE)})})
        elif 'issuetype = 10001' in jql:
            rows = [initiatives[key] for key in keys if key in initiatives]
        elif 'parent in' in jql:
            rows = [row for row in leaves.values() if row['fields']['parent']['key'] in keys]
        elif 'issuetype in ("10002")' in jql and 'key in' in jql:
            rows = [leaves[key] for key in keys if key in leaves]
        else:
            rows = []
        return FakeResponse({'issues': rows, 'isLast': True})
    return search


class AllocationIndexStepLogTests(unittest.TestCase):
    def setUp(self):
        set_up_db_oauth(self)

    def stream(self, snapshot, search):
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            return [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search), snapshot, EngBoardRequestTransport())]

    @staticmethod
    def initiatives(count):
        rows = {}
        for number in range(count):
            key = f'PLAN-I{number}'
            rows[key] = parent_shell(key)
            rows[key]['fields']['customfield_40001'] = {'value': 'Platform'}
        return rows

    def test_stream_log_carries_the_four_index_step_timings(self):
        initiatives = self.initiatives(1)
        leaves = {'PLAN-E1': leaf('PLAN-E1', 'PLAN-I0', 3, ())}
        with self.assertLogs(eng_board_routes.LOGGER, level='INFO') as logs:
            frames = self.stream(delivery_snapshot(), delivery_search(initiatives, leaves))
        self.assertEqual('success', frames[-1].get('outcome'), frames[-1])
        line = next(message for message in logs.output if 'ENG Board stream timings' in message)
        steps = eval(re.search(r'index_steps=(\{[^}]*\})', line).group(1), {})  # noqa: S307 - own log line
        self.assertEqual({'allocation_ms', 'leaves_ms', 'parents_ms', 'lookup_ms'}, set(steps))
        self.assertTrue(all(isinstance(value, float) and value >= 0 for value in steps.values()), steps)
        self.assertNotIn('index_steps', json.dumps(frames))

    def test_stream_log_has_empty_index_steps_outside_the_delivery_cohort_path(self):
        with self.assertLogs(eng_board_routes.LOGGER, level='INFO') as logs, patch.object(
                eng_board_routes, '_assert_current', return_value=db_context()):
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=lambda payload, **kwargs: FakeResponse(
                    {'issues': [], 'isLast': True})), board_snapshot(), EngBoardRequestTransport())]
        self.assertEqual('success', frames[-1].get('outcome'), frames[-1])
        line = next(message for message in logs.output if 'ENG Board stream timings' in message)
        self.assertIn('index_steps={}', line)


# --- concurrent Allocation leaf batches: route-level contract ------------------------------------

import base64  # noqa: E402
import os  # noqa: E402
import time  # noqa: E402
from contextlib import ExitStack  # noqa: E402
from flask import has_request_context  # noqa: E402

import jira_server  # noqa: E402
from backend.auth.db_browser_sessions import create_browser_session  # noqa: E402
from backend.auth.db_context import resolve_db_request_auth_context  # noqa: E402
from backend.auth.db_tokens import store_oauth_callback_tokens  # noqa: E402
from backend.auth.key_provider import key_provider_from_env  # noqa: E402
from backend.db import engine as db_engine, models  # noqa: E402
from backend.services import jira_batches  # noqa: E402
from tests.oauth_test_helpers import FULL_OAUTH_SCOPE  # noqa: E402
from tests.postgres_test_db import fresh_database_url  # noqa: E402
from tests.test_eng_board_index_latency import PagerTracker  # noqa: E402


def initiative_world(count, *, team_leaf=False, strays=0):
    """`count` Platform Initiatives with one Epic leaf each.

    `team_leaf` adds a Team-only leaf under an Initiative outside the Platform Allocation, so only the
    Team scan can find it; `strays` adds that many such non-admitted Initiatives, resolved by key.
    """
    initiatives, leaves = {}, {}
    for number in range(count):
        key = f'PLAN-I{number}'
        initiatives[key] = parent_shell(key)
        initiatives[key]['fields']['customfield_40001'] = {'value': 'Platform'}
        leaves[f'PLAN-E{number}'] = leaf(f'PLAN-E{number}', key, 1, ())
    for number in range(strays + (1 if team_leaf else 0)):
        key = f'PLAN-S{number}'
        initiatives[key] = parent_shell(key)
        initiatives[key]['fields']['customfield_40001'] = {'value': 'Other'}
    if team_leaf:
        leaves['PLAN-ET'] = leaf('PLAN-ET', 'PLAN-S0', 1, (), team='team-a')
    return initiatives, leaves


def batch_of(jql):
    return tuple(re.findall(r'"(PLAN-I\d+)"', jql))


def batch_of_keys(jql, letter):
    return tuple(re.findall(rf'"(PLAN-{letter}\d+)"', jql))


class AllocationLeafStreamTests(unittest.TestCase):
    """The DELIVERY Allocation index reads leaf batches side by side; terminals stay deterministic."""

    def setUp(self):
        set_up_db_oauth(self)
        patcher = patch.object(jira_batches, '_ADMISSION', jira_batches._ProcessAdmission())
        patcher.start()
        self.addCleanup(patcher.stop)

    def stream(self, snapshot, search, *, transport=None, assert_current=None):
        patched = patch.object(eng_board_routes, '_assert_current',
                               **({'side_effect': assert_current} if assert_current else {'return_value': db_context()}))
        with patched:
            return [json.loads(line) for line in eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=search), snapshot, transport or EngBoardRequestTransport())]

    def routed(self, count, *, on_leaves=None, team_leaf=False, strays=0, calls=None):
        """JQL-routed fake that also reports the thread and in-flight leaf searches to `on_leaves`."""
        initiatives, leaves = initiative_world(count, team_leaf=team_leaf, strays=strays)
        lock, state = threading.Lock(), {'leaf_active': 0, 'peak': 0}
        base = delivery_search(initiatives, leaves)

        def search(payload, **kwargs):
            jql = payload['jql']
            if calls is not None:
                calls.append(payload)
            if 'parent in' in jql:
                with lock:
                    state['leaf_active'] += 1
                    state['peak'] = max(state['peak'], state['leaf_active'])
                try:
                    if on_leaves is not None:
                        status = on_leaves(batch_of(jql))
                        if status is not None:
                            return FakeResponse({}, status)
                    return base(payload, **kwargs)
                finally:
                    with lock:
                        state['leaf_active'] -= 1
            if 'cf[30101]' in jql and 'issuetype in ("10002")' in jql:
                return FakeResponse({'issues': [row for row in leaves.values()
                                                if row['fields']['customfield_30101']], 'isLast': True})
            if 'issuetype in ("10002")' in jql and 'key in' in jql:
                state.setdefault('first_column_search_leaf_active', state['leaf_active'])
            return base(payload, **kwargs)
        search.state = state
        return search

    @staticmethod
    def shape(frames):
        return [(frame['type'], frame.get('columnId'), tuple(epic['key'] for epic in frame.get('epics', ())),
                 tuple(sorted(child['key'] for child in frame.get('children', ()))))
                for frame in frames if frame['type'] in {'index', 'column'}]

    def test_leaf_batches_overlap_on_worker_threads_before_any_column_search(self):
        threads, both = set(), threading.Barrier(2, timeout=3)
        broken = []

        def on_leaves(_batch):
            threads.add(threading.get_ident())
            try:
                both.wait()
            except threading.BrokenBarrierError:
                broken.append(True)
        search = self.routed(41, on_leaves=on_leaves)
        frames = self.stream(delivery_snapshot(), search)
        self.assertEqual('success', frames[-1].get('outcome'), frames[-1])
        self.assertEqual([], broken, 'the second leaf batch waited for the first')
        self.assertEqual(2, len(threads))
        self.assertEqual((41, 41), (frames[-1]['epicCount'], frames[-1]['childCount']))
        self.assertEqual(0, search.state['first_column_search_leaf_active'])

    def test_successful_concurrent_output_equals_the_serial_path(self):
        concurrent = self.stream(delivery_snapshot(), self.routed(81))
        with patch.object(eng_board_routes, 'ENG_BOARD_MAX_CHILD_SEARCHES', 1):
            serial_search = self.routed(81)
            serial = self.stream(delivery_snapshot(), serial_search)
        self.assertEqual(1, serial_search.state['peak'])
        self.assertEqual('success', concurrent[-1].get('outcome'))
        self.assertEqual(self.shape(serial), self.shape(concurrent))
        self.assertEqual((serial[-1]['epicCount'], serial[-1]['childCount']),
                         (concurrent[-1]['epicCount'], concurrent[-1]['childCount']))

    def test_all_work_keeps_serial_leaf_discovery_and_the_team_union(self):
        def children(frames):
            return {child['key'] for frame in frames if frame['type'] == 'column' for child in frame['children']}
        # Held 100 ms, two leaf batches would overlap if All work took the concurrent path.
        search = self.routed(41, team_leaf=True, on_leaves=lambda _batch: time.sleep(0.1))
        frames = self.stream(delivery_snapshot(teams=('team-a',), scope='all_work'), search)
        self.assertEqual('success', frames[-1].get('outcome'), frames[-1])
        self.assertEqual(1, search.state['peak'])
        self.assertIn('PLAN-ET', children(frames))
        self.assertEqual(41 + 1, len(children(frames)))
        # Control: PLAN-ET sits under a non-admitted Initiative, so without the Team scan it is absent.
        without = self.stream(delivery_snapshot(teams=(), scope='all_work'), self.routed(41, team_leaf=True))
        self.assertNotIn('PLAN-ET', children(without))

    def test_rotation_during_a_failed_fallback_lookup_publishes_no_held_candidate(self):
        def run(rotate):
            rotated = threading.Event()
            base = self.routed(41, strays=41)
            leaves_extra = [leaf(f'PLAN-X{n}', f'PLAN-S{n}', 1, ()) for n in range(41)]
            main = threading.get_ident()

            def search(payload, **kwargs):
                jql = payload['jql']
                response = base(payload, **kwargs)
                if 'parent in' in jql and 'PLAN-I0"' in jql:
                    return FakeResponse({'issues': response.json()['issues'] + leaves_extra, 'isLast': True})
                if 'issuetype = 10001' in jql and 'key in' in jql and len(batch_of_keys(jql, 'S')) == 1:
                    rotated.set()
                    return FakeResponse({}, 503)  # the last fallback batch fails after the scope rotated
                return response

            def assert_current(*_args):
                if rotate and rotated.is_set() and threading.get_ident() == main:
                    raise eng_board_routes.BoardScopeChanged('scope_changed')
                return db_context()
            return self.stream(delivery_snapshot(), search, assert_current=assert_current)

        def candidates(frames):
            return [len(frame['epics']) for frame in frames
                    if frame['type'] == 'index' and frame.get('membership') == 'candidate']
        retained = run(False)
        self.assertEqual('jira_unavailable', self.terminal(retained))
        self.assertEqual([41, 81], candidates(retained))  # control: the held 81 are offered when still current
        stale = run(True)
        self.assertEqual('scope_changed', self.terminal(stale))
        self.assertEqual([41], candidates(stale))

    def mixed_failure_world(self, *, high_status, low_status, rotate=False):
        """Batches 0-3 admitted; 3 fails at once, 1 after 3 is recorded, 0 and 2 wait for both."""
        batches = [batch_of(','.join(f'"{key}"' for key in batch))
                   for batch in (sorted(f'PLAN-I{n}' for n in range(200))[start:start + 40]
                                 for start in range(0, 200, 40))]
        first = {batch[0]: number for number, batch in enumerate(batches)}
        high_recorded, low_recorded, rotation = threading.Event(), threading.Event(), threading.Event()
        original = jira_batches._Run._fail

        def recording(run, index, error):
            original(run, index, error)
            {3: high_recorded, 1: low_recorded}.get(index, threading.Event()).set()

        def on_leaves(batch):
            if rotate:
                rotation.set()
            number = first[batch[0]]
            if number == 3:
                return high_status
            if number == 1:
                high_recorded.wait(5)
                return low_status
            low_recorded.wait(5)
            return None
        main = threading.get_ident()

        def assert_current(*_args):
            if rotation.is_set() and threading.get_ident() == main:
                raise eng_board_routes.BoardScopeChanged('scope_changed')
            return db_context()
        return on_leaves, assert_current, patch.object(jira_batches._Run, '_fail', recording)

    def terminal(self, frames):
        self.assertEqual('error', frames[-1]['type'], frames[-1])
        return frames[-1]['code']

    def test_mixed_failures_keep_the_lowest_batch_and_never_claim_the_next_batch(self):
        calls = []
        on_leaves, assert_current, recording = self.mixed_failure_world(high_status=401, low_status=500)
        with recording:
            frames = self.stream(delivery_snapshot(), self.routed(200, on_leaves=on_leaves, calls=calls),
                                 assert_current=assert_current)
        self.assertEqual('jira_unavailable', self.terminal(frames))
        self.assertEqual(4, len([call for call in calls if 'parent in' in call['jql']]))
        self.assertFalse(any(frame['type'] == 'column' for frame in frames))

    def test_rotation_after_the_join_outranks_the_recorded_failure(self):
        on_leaves, assert_current, recording = self.mixed_failure_world(
            high_status=401, low_status=500, rotate=True)
        with recording:
            frames = self.stream(delivery_snapshot(), self.routed(200, on_leaves=on_leaves),
                                 assert_current=assert_current)
        self.assertEqual('scope_changed', self.terminal(frames))
        self.assertFalse(any(frame['type'] == 'index' and frame.get('membership') == 'authoritative'
                             for frame in frames))

    def test_auth_failure_alone_ends_auth_required_and_scope_overflow_ends_scope_too_large(self):
        calls = []
        frames = self.stream(delivery_snapshot(), self.routed(
            200, on_leaves=lambda batch: 401 if batch[0] == sorted(f'PLAN-I{n}' for n in range(200))[80] else None,
            calls=calls))
        self.assertEqual('auth_required', self.terminal(frames))
        with patch.object(eng_board, 'MAX_CHILDREN', 5):
            frames = self.stream(delivery_snapshot(), self.routed(41))
        self.assertEqual('scope_too_large', self.terminal(frames))

    def test_request_expiry_ends_deadline_exceeded_and_a_late_worker_publishes_nothing(self):
        release, arrived, calls = threading.Event(), threading.Event(), []
        transport = EngBoardRequestTransport(budget=EngBoardRequestBudget.start(1.0))

        def on_leaves(_batch):
            arrived.set()
            release.wait(5)
        search = self.routed(120, on_leaves=on_leaves, calls=calls)
        # Keep the freshness patch alive until every released worker has left its pager (including the
        # post-response freshness check), so no worker touches the database after the test's scope ends.
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()), PagerTracker() as tracker:
            try:
                frames = self.stream(delivery_snapshot(), search, transport=transport)
            finally:
                release.set()
            self.assertTrue(tracker.wait_idle(), 'an index worker outlived the released deadline')
        self.assertTrue(arrived.is_set(), 'the request expired before an index worker started')
        self.assertEqual('deadline_exceeded', self.terminal(frames))
        self.assertFalse(any(frame['type'] == 'column' for frame in frames))
        self.assertFalse(any('issuetype in ("10002")' in call['jql'] and 'key in' in call['jql'] for call in calls))

    def test_closing_the_stream_after_the_first_candidate_issues_no_leaf_search(self):
        calls = []
        with patch.object(eng_board_routes, '_assert_current', return_value=db_context()):
            stream = eng_board_routes._frame_stream(
                SimpleNamespace(current_jira_search=self.routed(41, calls=calls)),
                delivery_snapshot(), EngBoardRequestTransport())
            for line in stream:
                frame = json.loads(line)
                if frame['type'] == 'index' and frame.get('membership') == 'candidate':
                    break
            stream.close()
        self.assertFalse(any('parent in' in call['jql'] for call in calls))


class AllocationLeafRealAuthTests(unittest.TestCase):
    """Index workers reach Jira through the real auth wrapper with the captured context and no Flask request."""

    def test_workers_use_the_captured_oauth_context_and_their_own_db_sessions(self):
        database_url = fresh_database_url(self.addCleanup)
        env = {
            'CONFIG_STORAGE_BACKEND': 'database', 'DATABASE_URL': database_url,
            'TEST_DATABASE_URL': '', 'APP_ENVIRONMENT_KEY': 'local',
            'TOKEN_ENCRYPTION_MASTER_KEY_B64': base64.b64encode(bytes([17]) * 32).decode('ascii'),
            'TOKEN_ENCRYPTION_KEY_ID': 'local-key',
        }
        with ExitStack() as stack:
            stack.enter_context(patch.dict(os.environ, env, clear=False))
            stack.callback(db_engine.dispose_engines)
            models.Base.metadata.create_all(db_engine.get_engine(database_url))
            with db_engine.session_scope(database_url) as session:
                stored = store_oauth_callback_tokens(
                    session,
                    token_data={'access_token': 'synthetic-access', 'refresh_token': 'synthetic-refresh',
                                'expires_in': 3600, 'scope': FULL_OAUTH_SCOPE},
                    resource={'id': 'cloud-1', 'url': 'https://example.atlassian.net', 'name': 'Example'},
                    user_profile={'account_id': 'account-1', 'account_status': 'active'},
                    environment_key='local', configured_jira_url='https://example.atlassian.net',
                    key_provider=key_provider_from_env())
                browser = create_browser_session(
                    session, user_id=stored.user_id, workspace_id=stored.workspace_id,
                    auth_connection_id=stored.connection_id)
            context = resolve_db_request_auth_context(
                {'db_browser_session_id': browser.id}, database_url=database_url, required_scopes='read:jira-work')
            authority = {'revision': 1}
            snapshot = delivery_snapshot(
                context=context, authority_payload=authority,
                scope_version=eng_board.build_scope_version(b'test-secret', authority,
                                                            token_version=context.token_version))
            initiatives, leaves = initiative_world(41)
            world = delivery_search(initiatives, leaves)
            lock, seen = threading.Lock(), {'threads': set(), 'flask': [], 'auth': set(), 'urls': set(),
                                            'active': 0, 'first_column_active': None, 'broken': []}
            both_leaf_batches = threading.Barrier(2, timeout=5)  # forces the two index workers to overlap

            def upstream(url, **kwargs):
                params = kwargs['params']
                with lock:
                    seen['auth'].add(kwargs['headers']['Authorization'])
                    seen['urls'].add(url)
                    seen['flask'].append(has_request_context())
                    is_leaf = 'parent in' in params['jql']
                    if is_leaf:
                        seen['threads'].add(threading.get_ident())
                        seen['active'] += 1
                    elif 'key in' in params['jql'] and 'issuetype in ("10002")' in params['jql']:
                        if seen['first_column_active'] is None:
                            seen['first_column_active'] = seen['active']
                try:
                    if is_leaf:
                        try:
                            both_leaf_batches.wait()
                        except threading.BrokenBarrierError:
                            seen['broken'].append(True)
                    return world({'jql': params['jql']})
                finally:
                    if is_leaf:
                        with lock:
                            seen['active'] -= 1

            forbidden = AssertionError('forbidden credential path')
            stack.enter_context(patch.object(jira_server, 'JIRA_AUTH_MODE', 'atlassian_oauth'))
            stack.enter_context(patch.object(jira_server, 'JIRA_URL', 'https://example.atlassian.net'))
            stack.enter_context(patch.object(jira_server, 'ATLASSIAN_CLIENT_ID', 'client-id'))
            stack.enter_context(patch.object(jira_server, 'ATLASSIAN_CLIENT_SECRET', 'client-secret'))
            stack.enter_context(patch.object(eng_board_routes, '_load_authority', return_value=(
                authority, {}, {'id': 'department-a'}, {'id': 'department-a'}, 1, 1)))
            stack.enter_context(patch.object(jira_server._jira_client, 'resilient_jira_get', side_effect=upstream))
            stack.enter_context(patch.object(jira_server, 'current_request_auth_context', side_effect=forbidden))
            stack.enter_context(patch.object(jira_server.HTTP_SESSION, 'post', side_effect=forbidden))
            stack.enter_context(patch.object(jira_server, 'current_jira_request', side_effect=forbidden))
            stack.enter_context(patch.object(jira_batches, '_ADMISSION', jira_batches._ProcessAdmission()))
            frames = [json.loads(line) for line in eng_board_routes._frame_stream(
                jira_server, snapshot, EngBoardRequestTransport())]

        self.assertEqual('success', frames[-1].get('outcome'), frames[-1])
        self.assertEqual([], seen['broken'], 'the second leaf batch waited for the first')
        self.assertEqual(2, len(seen['threads']))
        self.assertFalse(any(seen['flask']))
        self.assertEqual({'Bearer synthetic-access'}, seen['auth'])
        self.assertEqual({'https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/search/jql'}, seen['urls'])
        self.assertEqual(0, seen['first_column_active'])

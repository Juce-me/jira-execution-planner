"""Fake-Jira latency benchmark for the DELIVERY Allocation index (synthetic data only).

Each fake request sleeps 50 ms outside its bookkeeping lock. Assertions cover counts, claimed
pages and in-flight peaks only; the timings are printed for the plan's Execution Record and are
never asserted.
"""

import re
import statistics
import threading
import time
import unittest

from backend.services import eng_board
from tests.test_eng_board_service import issue

REQUEST_SECONDS = 0.050
REPETITIONS = 5
# size -> (total calls and claimed pages, stage-2 leaf batches)
BASELINE_SHAPE = {11: (2, 1), 33: (2, 1), 47: (3, 2), 120: (5, 3)}


class FakeAllocationJira:
    """Short-key, JQL-routed fake: pages the Allocation query and answers `parent in` leaf batches."""

    def __init__(self, initiatives):
        self.initiatives = []
        self.leaves_by_parent = {}
        for number in range(initiatives):
            row = issue(f'PLAN-I{number}', project_key='PLAN', issue_type='Initiative')
            row['fields']['customfield_40001'] = {'value': 'Platform'}
            self.initiatives.append(row)
            self.leaves_by_parent[f'PLAN-I{number}'] = [
                issue(f'PLAN-E{number}A', project_key='PLAN', parent=f'PLAN-I{number}', issue_type='Epic'),
                issue(f'PLAN-E{number}B', project_key='PLAN', parent=f'PLAN-I{number}', issue_type='Epic'),
            ]
        self.lock = threading.Lock()
        self.calls = 0
        self.active = 0
        self.peak = 0
        self.leaf_calls = 0

    def __call__(self, payload):
        jql = payload['jql']
        with self.lock:
            self.calls += 1
            self.active += 1
            self.peak = max(self.peak, self.active)
            if 'parent in' in jql:
                self.leaf_calls += 1
        try:
            time.sleep(REQUEST_SECONDS)
            if 'cf[40001]' in jql:
                return self.page(self.initiatives, payload.get('nextPageToken'))
            if 'parent in' in jql:
                if payload.get('nextPageToken'):
                    raise AssertionError('a leaf batch must fit one page')
                keys = re.findall(r'"(PLAN-I\d+)"', jql)
                return {'issues': [leaf for key in keys for leaf in self.leaves_by_parent[key]], 'isLast': True}
            raise AssertionError(f'unexpected query: {jql}')
        finally:
            with self.lock:
                self.active -= 1

    @staticmethod
    def page(rows, token):
        start = int(token or 0)
        chunk = rows[start:start + eng_board.PAGE_SIZE]
        last = start + eng_board.PAGE_SIZE >= len(rows)
        return {'issues': chunk, 'isLast': last, **({} if last else {'nextPageToken': str(start + eng_board.PAGE_SIZE)})}


def run_index(initiatives, **extra):
    """One full index over `initiatives` admitted Initiatives; returns the fake, counters, steps and seconds."""
    jira, counters, steps = FakeAllocationJira(initiatives), eng_board.PagerCounters(), {}
    cohort = eng_board.LeafCohort()
    started = time.monotonic()
    final = None
    for final in eng_board.iter_allocation_cohort_batches(
            jira, projects=(('PLAN', 'other'),), planning_type_ids=('10002',), components=('Platform',),
            allocation_field_id='customfield_40001', parent_clause='issuetype = 10001',
            parent_fields=eng_board.EPIC_FIELDS + ('customfield_40001',), terminal_statuses=(),
            cohort=cohort, counters=counters, step_ms=steps, **extra):
        pass
    return jira, counters, steps, time.monotonic() - started, final, cohort


class AllocationIndexLatencyBenchmark(unittest.TestCase):
    def test_allocation_index_search_shape(self):
        for size, (calls, leaf_batches) in BASELINE_SHAPE.items():
            with self.subTest(initiatives=size):
                totals, leaves, peaks = [], [], []
                for _ in range(REPETITIONS):
                    jira, counters, steps, seconds, final, cohort = run_index(size)
                    self.assertEqual(calls, jira.calls)
                    self.assertEqual(calls, counters.pages)
                    self.assertEqual(leaf_batches, jira.leaf_calls)
                    self.assertEqual(1, jira.peak)
                    self.assertEqual(size, len(final[0]))
                    self.assertEqual(2 * size, len(cohort.leaf_parent))
                    totals.append(seconds * 1000)
                    leaves.append(steps['leaves_ms'])
                    peaks.append(jira.peak)
                print(f'index-latency initiatives={size} calls={calls} leaf_batches={leaf_batches} '
                      f'total_ms_median={statistics.median(totals):.1f} '
                      f'leaves_ms_median={statistics.median(leaves):.1f} peak={max(peaks)}', flush=True)


if __name__ == '__main__':
    unittest.main()

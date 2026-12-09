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
from unittest.mock import patch

from backend.services import eng_board, jira_batches
from backend.services.jira_batches import JiraBatchIncomplete
from tests.test_eng_board_service import FakeClock, issue

REQUEST_SECONDS = 0.050
REPETITIONS = 5
# size -> (total calls and claimed pages, stage-2 leaf batches)
BASELINE_SHAPE = {11: (2, 1), 33: (2, 1), 47: (3, 2), 120: (5, 3)}


class FakeAllocationJira:
    """Short-key, JQL-routed fake: pages the Allocation query and answers `parent in` leaf batches."""

    def __init__(self, initiatives, *, delay=REQUEST_SECONDS, hook=None, extras=None, nonfinal_leaves=False):
        self.nonfinal_leaves = nonfinal_leaves  # first leaf page claims more pages follow; the next is empty
        self.delay = delay
        self.hook = hook          # called as hook(kind, keys) after the request is counted, outside the lock
        self.extras = extras      # optional callable(keys) -> extra leaf rows for one `parent in` batch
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
            time.sleep(self.delay)
            if 'cf[40001]' in jql:
                if self.hook is not None:
                    self.hook('allocation', ())
                return self.page(self.initiatives, payload.get('nextPageToken'))
            if 'parent in' in jql:
                if payload.get('nextPageToken'):
                    if not self.nonfinal_leaves:
                        raise AssertionError('a leaf batch must fit one page')
                    return {'issues': [], 'isLast': True}
                keys = re.findall(r'"(PLAN-I\d+)"', jql)
                if self.hook is not None:
                    self.hook('leaves', tuple(keys))
                rows = [leaf for key in keys for leaf in self.leaves_by_parent[key]]
                rows += self.extras(keys) if self.extras else []
                if self.nonfinal_leaves:
                    return {'issues': rows, 'isLast': False, 'nextPageToken': 'more'}
                return {'issues': rows, 'isLast': True}
            if 'key in' in jql:  # fallback lookups for a non-admitted parent: nothing readable
                if self.hook is not None:
                    self.hook('fallback', ())
                return {'issues': [], 'isLast': True}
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


def run_index(initiatives, *, jira=None, cohort=None, **extra):
    """One full index over `initiatives` admitted Initiatives; returns the fake, counters, steps and seconds."""
    jira, counters, steps = jira or FakeAllocationJira(initiatives), eng_board.PagerCounters(), {}
    cohort = cohort if cohort is not None else eng_board.LeafCohort()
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
    def measure(self, label, **extra):
        for size, (calls, leaf_batches) in BASELINE_SHAPE.items():
            with self.subTest(initiatives=size):
                totals, leaves, peaks = [], [], []
                for _ in range(REPETITIONS):
                    jira, counters, steps, seconds, final, cohort = run_index(size, **extra)
                    self.assertEqual(calls, jira.calls)
                    self.assertEqual(calls, counters.pages)
                    self.assertEqual(leaf_batches, jira.leaf_calls)
                    self.assertEqual(size, len(final[0]))
                    self.assertEqual(2 * size, len(cohort.leaf_parent))
                    totals.append(seconds * 1000)
                    leaves.append(steps['leaves_ms'])
                    peaks.append(jira.peak)
                print(f'index-latency {label} initiatives={size} calls={calls} leaf_batches={leaf_batches} '
                      f'total_ms_median={statistics.median(totals):.1f} '
                      f'leaves_ms_median={statistics.median(leaves):.1f} peak={max(peaks)}', flush=True)
                yield size, max(peaks)

    def test_allocation_index_search_shape(self):
        for _size, peak in self.measure('serial'):
            self.assertEqual(1, peak)

    def test_allocation_index_search_shape_with_four_concurrent_leaf_batches(self):
        """G2: the same fixture with the Board's four-search limit; counts and peak only."""
        with patch.object(jira_batches, '_ADMISSION', jira_batches._ProcessAdmission()):
            peaks = dict(self.measure('concurrent4', leaf_batch_concurrency=4))
        self.assertTrue(all(peak <= 4 for peak in peaks.values()), peaks)


class PagerTracker:
    """Counts strict pagers still running, so a test can wait until every worker has really exited."""

    def __init__(self):
        self.active = 0
        self.idle = threading.Condition()
        self.original = eng_board.iter_strict_search_pages

    def __enter__(self):
        self.patcher = patch.object(eng_board, 'iter_strict_search_pages', self.tracked)
        self.patcher.start()
        return self

    def __exit__(self, *_exc):
        self.patcher.stop()

    def tracked(self, *args, **kwargs):
        with self.idle:
            self.active += 1
        try:
            yield from self.original(*args, **kwargs)
        finally:
            with self.idle:
                self.active -= 1
                self.idle.notify_all()

    def wait_idle(self, timeout=5):
        with self.idle:
            return self.idle.wait_for(lambda: self.active == 0, timeout)


class MergeClockCohort(eng_board.LeafCohort):
    """A cohort whose merge costs one fake millisecond per leaf, to attribute the owner-side merge."""

    def __init__(self, clock):
        super().__init__()
        self.clock = clock

    def add_leaf(self, leaf_key, parent_key):
        self.clock.advance(0.001)
        return super().add_leaf(leaf_key, parent_key)


class Failure(Exception):
    """An ordinary worker failure with a name, so tests can tell which batch's error surfaced."""


class Rotated(Exception):
    """Stands in for a scope or auth rotation raised by the freshness check."""


def batches_of(size):
    keys = sorted(f'PLAN-I{number}' for number in range(size))
    return [tuple(keys[start:start + eng_board.MAX_BATCH_SIZE]) for start in range(0, size, eng_board.MAX_BATCH_SIZE)]


def cohort_state(cohort):
    return (list(cohort.leaf_parent.items()), sorted(cohort.parentless), sorted(cohort.excluded_parents),
            dict(cohort.orphans), cohort.signature())


def duplicate_and_parentless(_keys):
    """Rows every batch returns: one leaf listed by two independent searches and one parentless leaf."""
    return [issue('PLAN-DUP', project_key='PLAN', parent='PLAN-I0', issue_type='Epic'),
            issue('PLAN-PL', project_key='PLAN', parent=None, issue_type='Epic')]


class AllocationLeafConcurrencyTests(unittest.TestCase):
    """Concurrent leaf batches against the serial contract (counts and maxima only, never timings)."""

    def setUp(self):
        patcher = patch.object(jira_batches, '_ADMISSION', jira_batches._ProcessAdmission())
        patcher.start()
        self.addCleanup(patcher.stop)

    def serial_and_concurrent(self, size, **fake):
        serial_jira = FakeAllocationJira(size, delay=0, **fake)
        serial_cohort = eng_board.LeafCohort()
        serial = run_index(size, jira=serial_jira, cohort=serial_cohort)
        jira = FakeAllocationJira(size, delay=0, **fake)
        cohort = eng_board.LeafCohort()
        concurrent = run_index(size, jira=jira, cohort=cohort, leaf_batch_concurrency=4)
        return (serial_jira, serial_cohort, serial), (jira, cohort, concurrent)

    def test_default_concurrency_is_serial(self):
        jira = FakeAllocationJira(120, delay=0)
        run_index(120, jira=jira)
        self.assertEqual(1, jira.peak)

    def test_concurrent_result_equals_serial_at_batch_boundaries(self):
        for size in (40, 41, 80, 81):
            with self.subTest(initiatives=size):
                (sjira, scohort, serial), (jira, cohort, concurrent) = self.serial_and_concurrent(
                    size, extras=duplicate_and_parentless)
                self.assertEqual(cohort_state(scohort), cohort_state(cohort))
                self.assertEqual({'PLAN-PL'}, cohort.parentless)
                self.assertEqual(serial[4], concurrent[4])  # final yield
                self.assertEqual(sjira.calls, jira.calls)
                self.assertEqual(serial[1].pages, concurrent[1].pages)
                self.assertEqual(['PLAN-DUP'], [key for key in cohort.leaf_parent if key == 'PLAN-DUP'])

    def test_non_admitted_parent_fallback_is_unchanged(self):
        stray = lambda _keys: [issue('PLAN-STRAY', project_key='PLAN', parent='PLAN-I999', issue_type='Epic')]
        (sjira, scohort, _s), (jira, cohort, concurrent) = self.serial_and_concurrent(41, extras=stray)
        self.assertEqual(cohort_state(scohort), cohort_state(cohort))
        self.assertIn('PLAN-I999', cohort.orphans)
        self.assertEqual(sjira.calls, jira.calls)

    def test_four_batches_overlap_and_results_keep_batch_order(self):
        batches = batches_of(200)
        self.assertEqual(5, len(batches))
        gates = {batch[0]: threading.Event() for batch in batches[:4]}
        arrived = threading.Semaphore(0)

        def hook(kind, keys):
            if kind == 'leaves' and keys[0] in gates:
                arrived.release()
                gates[keys[0]].wait(5)
        jira = FakeAllocationJira(200, delay=0, hook=hook)
        observed = {}

        def controller():
            for _ in range(4):
                self.assertTrue(arrived.acquire(timeout=5))
            observed['active'] = jira.active
            for batch in reversed(batches[:4]):  # release the later batches first
                gates[batch[0]].set()
        thread = threading.Thread(target=controller)
        thread.start()
        try:
            cohort = eng_board.LeafCohort()
            run_index(200, jira=jira, cohort=cohort, leaf_batch_concurrency=4)
        finally:
            for gate in gates.values():
                gate.set()
            thread.join(5)
        self.assertEqual(4, observed['active'])
        self.assertEqual(4, jira.peak)
        self.assertEqual(5, jira.leaf_calls)
        expected = [f'PLAN-E{key[len("PLAN-I"):]}{suffix}' for batch in batches for key in batch for suffix in 'AB']
        self.assertEqual(expected, list(cohort.leaf_parent))

    def test_refused_helper_slots_degrade_to_one_worker_with_unchanged_output(self):
        (_sjira, scohort, _s), _unused = self.serial_and_concurrent(120)
        with patch.object(jira_batches, '_ADMISSION', jira_batches._ProcessAdmission(slots=0)):
            jira, cohort = FakeAllocationJira(120, delay=0), eng_board.LeafCohort()
            run_index(120, jira=jira, cohort=cohort, leaf_batch_concurrency=4)
        self.assertEqual(1, jira.peak)
        self.assertEqual(5, jira.calls)
        self.assertEqual(cohort_state(scohort), cohort_state(cohort))

    def failing_run(self, *, rotate=False):
        """Batches 0-3 are admitted; 3 fails at once, 1 fails after 3 is recorded, 0 and 2 wait for both."""
        batches = batches_of(200)
        first = {batch[0]: number for number, batch in enumerate(batches)}
        high_recorded, low_recorded = threading.Event(), threading.Event()
        rotation = threading.Event()
        original_fail = jira_batches._Run._fail

        def recording_fail(run, index, error):
            original_fail(run, index, error)
            {3: high_recorded, 1: low_recorded}.get(index, threading.Event()).set()

        def hook(kind, keys):
            if kind != 'leaves':
                return
            if rotate:
                rotation.set()
            number = first[keys[0]]
            if number == 3:
                raise Failure('high')
            if number == 1:
                high_recorded.wait(5)
                raise Failure('low')
            low_recorded.wait(5)
        main = threading.get_ident()

        def cancel_check():
            if rotation.is_set() and threading.get_ident() == main:
                raise Rotated()
        jira, cohort = FakeAllocationJira(200, delay=0, hook=hook), eng_board.LeafCohort()
        with patch.object(jira_batches._Run, '_fail', recording_fail):
            try:
                run_index(200, jira=jira, cohort=cohort, leaf_batch_concurrency=4, cancel_check=cancel_check)
            except Exception as error:  # the test inspects which one surfaced
                return error, jira, cohort
        self.fail('the run did not fail')

    def test_lowest_index_failure_wins_and_no_later_batch_is_claimed(self):
        error, jira, cohort = self.failing_run()
        self.assertIsInstance(error, Failure)
        self.assertEqual('low', str(error))
        self.assertEqual(4, jira.leaf_calls)  # batch 5 was never claimed
        self.assertEqual({}, cohort.leaf_parent)

    def test_rotation_outranks_the_recorded_failure(self):
        error, jira, cohort = self.failing_run(rotate=True)
        self.assertIsInstance(error, Rotated)
        self.assertEqual({}, cohort.leaf_parent)

    def test_rotation_after_clean_results_publishes_nothing(self):
        rotation = threading.Event()
        main = threading.get_ident()
        jira = FakeAllocationJira(120, delay=0, hook=lambda kind, keys: rotation.set() if kind == 'leaves' else None)
        cohort = eng_board.LeafCohort()

        def cancel_check():
            if rotation.is_set() and threading.get_ident() == main:
                raise Rotated()
        with self.assertRaises(Rotated):
            run_index(120, jira=jira, cohort=cohort, leaf_batch_concurrency=4, cancel_check=cancel_check)
        self.assertEqual({}, cohort.leaf_parent)

    def test_union_ceiling_crossed_by_two_concurrent_pages_fails_with_the_limit(self):
        batches = batches_of(41)
        jira, cohort = FakeAllocationJira(41, delay=0), eng_board.LeafCohort()
        for key in jira.leaves_by_parent:
            jira.leaves_by_parent[key] = []
        for number, batch in enumerate(batches):
            jira.leaves_by_parent[batch[0]] = [
                issue(f'PLAN-X{number}{n}', project_key='PLAN', parent=batch[0], issue_type='Epic') for n in range(3)]
        with patch.object(eng_board, 'MAX_CHILDREN', 5), self.assertRaises(eng_board.EngBoardError) as raised:
            run_index(41, jira=jira, cohort=cohort, leaf_batch_concurrency=4)
        self.assertEqual(('board_scope_too_large', 'unique_keys'), (raised.exception.code, raised.exception.limit))
        self.assertEqual({}, cohort.leaf_parent)

    def test_nonfinal_page_at_the_per_search_ceiling_still_fails(self):
        jira = FakeAllocationJira(41, delay=0, nonfinal_leaves=True)
        for key in jira.leaves_by_parent:
            jira.leaves_by_parent[key] = []
        first = batches_of(41)[0][0]
        jira.leaves_by_parent[first] = [
            issue(f'PLAN-X{n}', project_key='PLAN', parent=first, issue_type='Epic') for n in range(5)]
        with patch.object(eng_board, 'MAX_CHILDREN', 5), self.assertRaises(eng_board.EngBoardError) as raised:
            run_index(41, jira=jira, leaf_batch_concurrency=4)
        self.assertEqual('unique_keys', raised.exception.limit)

    def test_generation_page_budget_is_shared_by_concurrent_batches(self):
        with patch.object(eng_board, 'MAX_PAGES_PER_GENERATION', 3), self.assertRaises(eng_board.EngBoardError) as raised:
            run_index(120, jira=FakeAllocationJira(120, delay=0), leaf_batch_concurrency=4)
        self.assertEqual(('board_scope_too_large', 'pages'), (raised.exception.code, raised.exception.limit))

    def test_deadline_stops_admission_and_a_late_worker_never_mutates_the_cohort(self):
        release, late, arrived = threading.Event(), [], []

        def hook(kind, keys):
            if kind != 'leaves':
                return
            if release.is_set():
                late.append(keys[0])  # a batch claimed after the deadline released the workers
                return
            arrived.append(keys[0])
            release.wait(5)
        jira = FakeAllocationJira(200, delay=0, hook=hook)  # five batches, four workers
        cohort = eng_board.LeafCohort()
        with PagerTracker() as tracker:
            try:
                with self.assertRaises(JiraBatchIncomplete) as raised:
                    run_index(200, jira=jira, cohort=cohort, leaf_batch_concurrency=4,
                              deadline=time.monotonic() + 1.0)
            finally:
                release.set()
            self.assertTrue(tracker.wait_idle(), 'an index worker outlived the released deadline')
        self.assertEqual('deadline', raised.exception.reason)
        self.assertTrue(arrived, 'the deadline expired before any index worker started')
        self.assertEqual([], late, 'a leaf batch was claimed after the deadline')
        self.assertEqual({}, cohort.leaf_parent)

    def expiring_run(self, *, after, stray=False):
        """Run with a budget that the owner's own freshness check overruns once `after(jira)` holds."""
        offset, main = [0.0], threading.get_ident()
        extras = (lambda _keys: [issue('PLAN-STRAY', project_key='PLAN', parent='PLAN-I999', issue_type='Epic')]
                  ) if stray else None
        jira = FakeAllocationJira(41, delay=0, extras=extras, hook=lambda kind, keys: None)

        def cancel_check():
            if threading.get_ident() == main and after(jira):
                offset[0] = 1000.0  # the budget expires during this check; it makes no Jira call
        clock = lambda: time.monotonic() + offset[0]
        cohort = eng_board.LeafCohort()
        with patch.object(eng_board, '_monotonic', clock):
            try:
                run_index(41, jira=jira, cohort=cohort, leaf_batch_concurrency=4,
                          deadline=time.monotonic() + 60, cancel_check=cancel_check)
            except JiraBatchIncomplete as error:
                return error, cohort
        self.fail('the run published an authoritative index after its budget expired')

    def test_budget_expiring_during_the_post_join_check_publishes_nothing(self):
        error, cohort = self.expiring_run(after=lambda jira: jira.leaf_calls == 2)
        self.assertEqual('deadline', error.reason)
        self.assertEqual({}, cohort.leaf_parent)

    def test_budget_expiring_during_the_final_check_publishes_no_authoritative_frame(self):
        error, _cohort = self.expiring_run(after=lambda jira: jira.calls >= 4, stray=True)
        self.assertEqual('deadline', error.reason)

    def test_concurrent_leaf_stage_time_includes_the_owner_side_merge(self):
        for concurrency in (1, 4):
            with self.subTest(concurrency=concurrency):
                clock = FakeClock()
                jira, cohort, steps = FakeAllocationJira(41, delay=0), MergeClockCohort(clock), {}
                with patch.object(eng_board, '_monotonic', clock):
                    list(eng_board.iter_allocation_cohort_batches(
                        jira, projects=(('PLAN', 'other'),), planning_type_ids=('10002',),
                        components=('Platform',), allocation_field_id='customfield_40001',
                        parent_clause='issuetype = 10001',
                        parent_fields=eng_board.EPIC_FIELDS + ('customfield_40001',), terminal_statuses=(),
                        cohort=cohort, counters=eng_board.PagerCounters(), step_ms=steps,
                        leaf_batch_concurrency=concurrency))
                self.assertEqual(82, len(cohort.leaf_parent))
                self.assertEqual(82.0, round(steps['leaves_ms'], 3))
                self.assertEqual(0.0, steps['parents_ms'])

    def test_closing_the_generator_after_the_first_candidate_issues_no_leaf_search(self):
        jira = FakeAllocationJira(41, delay=0)
        generator = eng_board.iter_allocation_cohort_batches(
            jira, projects=(('PLAN', 'other'),), planning_type_ids=('10002',), components=('Platform',),
            allocation_field_id='customfield_40001', parent_clause='issuetype = 10001',
            parent_fields=eng_board.EPIC_FIELDS + ('customfield_40001',), terminal_statuses=(),
            cohort=eng_board.LeafCohort(), leaf_batch_concurrency=4)
        next(generator)
        generator.close()
        self.assertEqual(0, jira.leaf_calls)


if __name__ == '__main__':
    unittest.main()

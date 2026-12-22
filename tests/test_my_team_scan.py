"""Resumable My Team worklog discovery against synthetic Jira evidence."""

import json
import threading
import unittest
from collections import Counter
from dataclasses import replace

import jira_server
from backend.services import my_team, my_team_worklogs as logs
from backend.services.my_team_transport import MyTeamBudget
from tests.test_my_team_roles import FakeResponse, VIEWER
from tests.test_my_team_worklogs import SCOPE, entry, issue, page


def results(rows, **extra):
    return FakeResponse(200, {'isLast': True, 'issues': rows, **extra})


class ScanTests(unittest.TestCase):
    def collect(self, search, get, *, state=None, authors=(VIEWER,), limit=80, discovery=False):
        state = {} if state is None else state
        for _ in range(100):
            budget = MyTeamBudget('worklogs')
            budget.limit = limit

            def counted_search(payload):
                budget.reserve()
                self.assertNotIn('worklog', payload['fields'])
                self.assertNotIn('timespent', payload['fields'])
                if not discovery:
                    self.assertNotIn('worklogAuthor', payload['jql'])
                return search(payload)

            def counted_get(path, params):
                budget.reserve()
                return get(path, params)

            result = logs.advance(SCOPE, authors, counted_search, counted_get, budget, state, lambda _: None)
            if result is not None:
                self.assertEqual(state['checked'], state['total'])
                return result
            state = json.loads(json.dumps(state))
        self.fail('Collector stalled')

    def test_exact_member_seconds_across_issue_and_search_limits(self):
        authors = [VIEWER] + [f'peer-{i}' for i in range(250)]
        calls = Counter()
        lock = threading.Lock()
        both = threading.Barrier(2, timeout=5)

        def search(payload):
            start = int(payload.get('nextPageToken', 1))
            end = min(start + 10, 252)
            return results([issue([], i) for i in range(start, end)], isLast=end == 252,
                           nextPageToken=str(end) if end < 252 else None)

        def get(path, params):
            identity = int(path.split('/')[-2])
            with lock:
                calls[identity] += 1
            if identity <= 2:
                both.wait()
            self.assertEqual(params['maxResults'], 5000)
            rows = {1: [entry('1', seconds=144000)], 251: [
                entry('2', seconds=72000), entry('3', author=authors[-1], seconds=72000),
                entry('4', author='excluded'), entry('5', started='2027-01-01T00:00:00+1400'),
                entry('6', started='2026-09-30T23:59:59-1200')]}
            return FakeResponse(200, page(rows.get(identity, [])))

        data = self.collect(search, get, authors=authors)
        self.assertEqual(calls, Counter(range(1, 252)))
        self.assertEqual(len(data['verifiedIssues']), 251)
        self.assertEqual(data['teamSeconds'], 288000)
        self.assertEqual(data['memberSeconds'], {**dict.fromkeys(authors, 0), VIEWER: 216000, authors[-1]: 72000})
        self.assertNotIn('never return', json.dumps(data))

    def test_page_41_resumes_then_confirms_all_pages(self):
        offsets = []

        def get(path, params):
            offset = params['startAt']
            offsets.append(offset)
            author = VIEWER if offset == 40 else 'other'
            return FakeResponse(200, page([entry(str(offset + 1), author=author, seconds=1)], offset, 41))

        data = self.collect(lambda _: results([issue([])]), get, limit=43)
        self.assertEqual(offsets, list(range(41)) * 2)
        self.assertEqual(data['memberSeconds'], {VIEWER: 1})

    def test_server_caps_pages_and_equal_count_author_change_requires_stability(self):
        passes = 0

        def get(path, params):
            nonlocal passes
            start = params['startAt']
            if not start:
                passes += 1
            rows = [entry(str(i + 1), author='peer' if i == 0 and passes > 1 else VIEWER, seconds=1)
                    for i in range(start, min(start + 1000, 5001))]
            return FakeResponse(200, page(rows, start, 5001))

        data = self.collect(lambda _: results([issue([])]), get, authors=(VIEWER, 'peer'))
        self.assertEqual(passes, 3)
        self.assertEqual(data['memberSeconds'], {VIEWER: 5000, 'peer': 1})

    def test_reconcile_known_ids_with_target_receipt_outside_window(self):
        ids = [str(i) for i in range(1, 52)]
        batches = []

        def get(path, params):
            if path.endswith('/search/jql'):
                batches.append(params['reconcileIssues'])
                return results([issue([], 51)] if '51' in params['reconcileIssues'] else [])
            if not path.endswith('/worklog'):
                return FakeResponse(200, {'id': path.split('/')[-1], 'fields': {'sprint': [{'id': 13}]}})
            self.assertNotIn('startedAfter', params)
            return FakeResponse(200, page([entry(started='2027-01-01T00:00:00Z')]))

        data = self.collect(lambda _: results([]), get, state={'known': ids, 'targets': ['51']})
        self.assertEqual(sorted(len(batch) for batch in batches), [1, 50])
        self.assertEqual(set(data['departed']), set(ids[:-1]))
        self.assertEqual(data['teamSeconds'], 0)
        self.assertEqual(data['receiptDigests'], [SCOPE._sign('my-team-log-id-v1', '51', '1')])

    def test_log_moved_between_issues_counts_once(self):
        calls = Counter()

        def get(path, params):
            with lock:
                calls[path] += 1
            rows = [] if '/1/' in path and calls[path] > 1 else [entry()]
            return FakeResponse(200, page(rows))

        lock = threading.Lock()
        data = self.collect(lambda _: results([issue([], 1), issue([], 2)]), get)
        self.assertEqual(data['teamSeconds'], 60)
        self.assertEqual(data['issues'][0]['issueId'], '2')
        self.assertEqual(sorted(calls.values()), [2, 2])

    def test_no_publication_on_malformed_or_denied_data(self):
        for response in (FakeResponse(403), FakeResponse(404), FakeResponse(200, page([entry(author=' ')])),
                         FakeResponse(200, page([entry(), entry()])), FakeResponse(200, page([], 0, 3))):
            with self.assertRaises(my_team.MyTeamError):
                self.collect(lambda _: results([issue([])]), lambda *args: response)
        for response in (results([], warnings=['truncated']), results([issue([])], isLast=False),
                         results([issue([])], isLast=False, nextPageToken='again')):
            with self.assertRaises(my_team.MyTeamError):
                self.collect(lambda _: response, self.fail)

    def test_roster_missing_duplicate_and_restricted_watchers(self):
        def read(watchers, count):
            def get(path, params):
                if path.endswith('/watchers'):
                    return FakeResponse(200, {'watchCount': count, 'watchers': watchers})
                return FakeResponse(200, {'fields': {'reporter': {'accountId': VIEWER}}})
            return logs.fetch_roster({'ticketKey': 'CAP-1'}, jira_get=get, viewer_account_id=VIEWER)

        for rows in ([{'accountId': 'a'}] * 2, [{'accountId': ' '}], [{}]):
            with self.assertRaises(my_team.MyTeamError):
                read(rows, len(rows))
        self.assertEqual(read([{'accountId': 'a'}, {'accountId': 'b'}], 3).roster_status, 'partial')
        self.assertEqual(logs.eligible(read([{'accountId': VIEWER}], 1).people), (VIEWER,))

    def test_closing_batch_and_late_save_replace_only_changed_evidence(self):
        state, reads = {}, Counter()
        searches = 0

        def search(payload):
            nonlocal searches
            searches += 1
            rows = [issue([], i) for i in [1, 2]]
            rows[0]['fields']['updated'] = str(searches)
            return results(rows)

        def get(path, params):
            if path.endswith('/search/jql'):
                self.assertEqual(params['reconcileIssues'], ['2'])
                return results([issue([], 2)])
            identity = path.split('/')[-2]
            reads[identity] += 1
            return FakeResponse(200, page([entry(identity, seconds=reads[identity])]))

        initial = self.collect(search, get, state=state)
        self.assertEqual(initial['teamSeconds'], 3)
        self.assertEqual(reads, {'1': 2, '2': 1})
        logs.recheck(state, ['2'])
        final = self.collect(search, get, state=json.loads(json.dumps(state)))
        self.assertEqual(final['teamSeconds'], 4)
        self.assertEqual(reads, {'1': 2, '2': 2})
        self.assertEqual(searches, 2)

    def test_stable_issue_request_counts_with_simulated_400ms_round_trips(self):
        for size in (60, 300, 1500):
            with self.subTest(size=size):
                state, elapsed_ms, calls = {}, 0, Counter()
                lock = threading.Lock()

                def search(payload):
                    nonlocal elapsed_ms
                    budget.reserve()
                    elapsed_ms += 400
                    calls['search'] += 1
                    start = int(payload.get('nextPageToken', 1))
                    end = min(start + payload['maxResults'], size + 1)
                    return results([issue([], i) for i in range(start, end)], isLast=end > size,
                                   nextPageToken=str(end) if end <= size else None)

                def get(path, params):
                    nonlocal elapsed_ms
                    with lock:
                        budget.reserve()
                        # Each group of DETAIL_CONCURRENCY reads runs in parallel and costs one simulated round trip.
                        if calls['detail'] % logs.DETAIL_CONCURRENCY == 0:
                            elapsed_ms += 400
                        calls['detail'] += 1
                    return FakeResponse(200, page([]))

                for _ in range(50):
                    budget = MyTeamBudget('worklogs', clock=lambda: elapsed_ms / 1000)
                    result = logs.advance(SCOPE, (VIEWER,), search, get, budget, state, lambda _: None)
                    if result is not None:
                        break
                self.assertIsNotNone(result)
                self.assertEqual(calls['detail'], size)
                self.assertEqual(calls['search'], 2 * ((size + 99) // 100))
                self.assertEqual(elapsed_ms, (-(-size // logs.DETAIL_CONCURRENCY) + calls['search']) * 400)

    def test_detail_reads_pipeline_up_to_the_concurrency_limit(self):
        size, active, peak = 20, 0, 0
        lock, others_done = threading.Lock(), threading.Event()
        first = threading.Barrier(logs.DETAIL_CONCURRENCY, timeout=5)
        finished, started = Counter(), Counter()

        def search(payload):
            return results([issue([], i) for i in range(1, size + 1)])

        def get(path, params):
            nonlocal active, peak
            identity = int(path.split('/')[-2])
            with lock:
                active += 1
                peak = max(peak, active)
                started[identity] += 1
                opening = sum(started.values()) <= logs.DETAIL_CONCURRENCY
            try:
                # The first reads start together: lockstep pairs would never fill the barrier.
                if opening:
                    first.wait()
                # The first issue stays slow until every other issue was read: lockstep rounds would stall.
                if identity == 1:
                    self.assertTrue(others_done.wait(5), 'a slow read blocked later issues')
                return FakeResponse(200, page([entry(str(identity), seconds=1)]))
            finally:
                with lock:
                    active -= 1
                    finished[identity] += 1
                    if sum(finished.values()) == size - 1 and not finished[1]:
                        others_done.set()

        data = self.collect(search, get)
        self.assertEqual(peak, logs.DETAIL_CONCURRENCY)
        self.assertEqual(finished, Counter(range(1, size + 1)))
        self.assertEqual(data['memberSeconds'], {VIEWER: size})

    def test_two_scans_fit_the_worker_and_connection_pools(self):
        self.assertEqual(logs.DETAIL_CONCURRENCY, 12)
        self.assertGreaterEqual(logs.POOL._max_workers, 2 * logs.DETAIL_CONCURRENCY)
        adapter = jira_server.HTTP_SESSION.get_adapter('https://example.atlassian.net/')
        self.assertGreaterEqual(adapter._pool_maxsize, logs.POOL._max_workers)

    def test_detail_reads_never_spend_the_verification_attempts(self):
        state, limit = {}, 10

        def search(payload):
            return results([issue([], i) for i in range(1, 31)])

        for _ in range(20):
            budget = MyTeamBudget('worklogs')
            budget.limit = limit

            def counted(path, params):
                budget.reserve()
                return FakeResponse(200, page([]))

            def counted_search(payload):
                budget.reserve()
                return search(payload)

            result = logs.advance(SCOPE, (VIEWER,), counted_search, counted, budget, state, lambda _: None)
            self.assertLessEqual(budget.attempts, limit - 2)
            if result is not None:
                break
        self.assertIsNotNone(result)
        self.assertEqual(state['checked'], 30)

    def test_narrowed_scan_reads_discovered_targets_counted_and_changed_tickets_only(self):
        reads, listings, discovered = Counter(), 0, []

        def search(payload):
            nonlocal listings
            jql = payload['jql']
            if 'worklogAuthor' in jql:
                discovered.append(jql)
                return results([issue([], 2)])
            listings += 1
            rows = [issue([], i) for i in range(1, 7)]
            rows[5]['fields']['updated'] = str(listings)  # ticket 6 changes between opening and closing
            return results(rows)

        def get(path, params):
            if path.endswith('/search/jql'):
                return results([issue([], int(i)) for i in params['reconcileIssues']])
            identity = path.split('/')[-2]
            reads[identity] += 1
            rows = {'2': [entry('20', seconds=60)], '3': [entry('30', seconds=30)],
                    '5': [entry('50', seconds=999)], '6': [entry('60', seconds=5)]}
            return FakeResponse(200, page(rows.get(identity, [])))

        state = {'narrow': True, 'targets': ['3'], 'counted': ['4']}
        data = self.collect(search, get, state=state, discovery=True)
        # Ticket 5's log is missing from the worklog index: the accepted D9 risk reports zero.
        self.assertEqual(set(reads), {'2', '3', '4', '6'})
        self.assertEqual(len(data['verifiedIssues']), 6)
        self.assertEqual(data['teamSeconds'], 95)
        self.assertEqual(len(discovered), 1)
        jql = discovered[0]
        self.assertIn(SCOPE.predicate(), jql)
        self.assertIn('worklogAuthor in ("acc-viewer")', jql)
        self.assertIn('worklogDate >= "2026-09-30"', jql)
        self.assertIn('worklogDate < "2027-01-02"', jql)

    def test_unnarrowed_scan_reads_every_listed_ticket(self):
        reads = Counter()

        def search(payload):
            return results([issue([], i) for i in range(1, 5)])

        def get(path, params):
            reads[path.split('/')[-2]] += 1
            return FakeResponse(200, page([]))

        self.collect(search, get, state={'counted': ['1']})
        self.assertEqual(set(reads), {'1', '2', '3', '4'})

    def test_author_batches_fit_the_request_budget_and_progress_keeps_no_account_ids(self):
        from backend.services import eng_board
        authors = [VIEWER] + [f'712020:{i:08d}-aaaa-bbbb-cccc-{i:012d}' for i in range(250)]
        seen, fields = [], None

        def search(payload):
            nonlocal fields
            fields = payload['fields']
            if 'worklogAuthor' in payload['jql']:
                seen.append(payload['jql'])
                self.assertLessEqual(eng_board.paged_search_bytes(payload['jql'], ','.join(fields)),
                                     eng_board.MAX_ENCODED_REQUEST_BYTES)
            return results([issue([], 1)] if 't-alpha' in payload['jql'] else [])

        saved = []
        state = {'narrow': True}
        for _ in range(20):
            budget = MyTeamBudget('worklogs')
            result = logs.advance(SCOPE, authors, search, lambda path, params: FakeResponse(200, page([])),
                                  budget, state, lambda data: saved.append(json.dumps(data)))
            if result is not None:
                break
        self.assertIsNotNone(result)
        self.assertGreater(len([jql for jql in seen if 't-alpha' in jql]), 1)
        self.assertEqual({a for a in authors if any(f'"{a}"' in jql for jql in seen)}, set(authors))
        self.assertTrue(saved)
        self.assertFalse([a for a in authors if any(a in blob for blob in saved)])

    def test_move_outside_window_or_roster_still_invalidates_source_seconds(self):
        for destination in (entry(started='2027-01-01T00:00:00Z'), entry(author='outside')):
            with self.subTest(destination=destination):
                calls = Counter()

                def get(path, params):
                    identity = path.split('/')[-2]
                    calls[identity] += 1
                    if identity == '1':
                        rows = [entry()] if calls[identity] == 1 else []
                    else:
                        rows = [destination]
                    return FakeResponse(200, page(rows))

                result = self.collect(lambda _: results([issue([], 1), issue([], 2)]), get)
                self.assertEqual(result['teamSeconds'], 0)
                self.assertEqual(calls, {'1': 2, '2': 2})

    def test_failed_page_keeps_its_retry_count_when_peer_advances(self):
        search = lambda _: results([issue([], i) for i in range(1, 7 * logs.DETAIL_CONCURRENCY)])
        state, checked = {}, 0
        operation = 'detail:1:1'

        def get(path, params):
            if path.endswith('/1/worklog'):
                if not params['startAt']:
                    return FakeResponse(200, page([entry()], total=2))
                return FakeResponse(502)
            return FakeResponse(200, page([]))

        for attempt in range(4):
            with self.assertRaises(my_team.MyTeamError) as error:
                logs.advance(SCOPE, (VIEWER,), search, get, MyTeamBudget('worklogs'), state, lambda _: None)
            self.assertEqual(error.exception.operation, operation)
            # Peers in flight still complete while issue 1 keeps failing.
            self.assertGreater(state['checked'], checked)
            checked = state['checked']
            counts = state.setdefault('retryCounts', {})
            self.assertEqual(counts.get(operation, 0), attempt)
            counts[operation] = attempt + 1
            state = json.loads(json.dumps(state))
        logs.recheck(state, ['1'])
        self.assertNotIn('1', state['pages'])
        self.assertNotIn(operation, state['retryCounts'])

    def test_recheck_discards_target_receipts_and_prior_log_ids(self):
        state = {'targets': ['1']}

        def get(path, params):
            if path.endswith('/search/jql'):
                return results([issue([], 1)])
            return FakeResponse(200, page([entry()]))

        self.collect(lambda _: results([issue([], 1)]), get, state=state)
        self.assertTrue(state['receipts']['1'])
        self.assertTrue(state['logIds']['1'])
        logs.recheck(state, ['1'])
        for key in ('receipts', 'entries', 'logIds'):
            self.assertNotIn('1', state[key])

    def test_second_cursor_expiration_persists_local_rewind(self):
        requests = []
        checkpoints = []

        def search(payload):
            token = payload.get('nextPageToken')
            requests.append(token)
            if token:
                return FakeResponse(400)
            return results([issue([])], isLast=False, nextPageToken=str(len(requests)))

        with self.assertRaisesRegex(my_team.MyTeamError, 'worklog_cursor_expired'):
            logs.advance(SCOPE, (VIEWER,), search, self.fail, MyTeamBudget('worklogs'), {},
                         lambda state: checkpoints.append(json.loads(json.dumps(state))))
        self.assertEqual(requests, [None, '1', None, '3'])
        saved = checkpoints[-1]
        self.assertIsNone(saved['batches'][0]['token'])
        self.assertEqual(saved['batches'][0]['rows'], {})
        result = self.collect(lambda _: results([issue([])]), lambda *args: FakeResponse(200, page([])), state=saved)
        self.assertEqual(result['teamSeconds'], 0)

    def test_reduced_total_past_offset_rewinds_target_before_retry(self):
        checkpoints, offsets = [], []

        def get(path, params):
            offsets.append(params['startAt'])
            if len(offsets) == 1:
                return FakeResponse(200, page([entry(), entry('2')], total=3))
            if len(offsets) == 2:
                return FakeResponse(200, page([], 2, 1))
            return FakeResponse(200, page([entry('3', seconds=1)]))

        with self.assertRaises(my_team.MyTeamError) as raised:
            logs.advance(SCOPE, (VIEWER,), lambda _: results([issue([])]), get, MyTeamBudget('worklogs'),
                         {}, lambda state: checkpoints.append(json.loads(json.dumps(state))))
        self.assertTrue(raised.exception.invalid_evidence)
        self.assertEqual(checkpoints[-1]['pages']['1'], {'previous': None})
        result = self.collect(lambda _: results([issue([])]), get, state=checkpoints[-1])
        self.assertEqual(offsets, [0, 2, 0, 0])
        self.assertEqual(result['teamSeconds'], 1)

    def test_omission_retries_only_missing_id_until_reconciled(self):
        searches, state = [], {}

        def search(payload):
            searches.append(payload)
            return results([issue([])] if len(searches) == 1 else [])

        def get(path, params):
            if path.endswith('/worklog'):
                return FakeResponse(200, page([entry()]))
            if path.endswith('/search/jql'):
                return results([])
            return FakeResponse(200, issue([]))

        with self.assertRaises(my_team.MyTeamError) as raised:
            self.collect(search, get, state=state)
        self.assertTrue(raised.exception.invalid_evidence)
        self.assertEqual(raised.exception.code, 'worklog_departure_unverified')
        self.assertEqual(state['batches'][0]['ids'], ['1'])
        result = self.collect(self.fail, lambda *args: results([issue([])]), state=state)
        self.assertEqual(result['teamSeconds'], 60)
        self.assertEqual(result['departed'], [])

    def test_unrestricted_legacy_excludes_subtasks(self):
        scope = replace(SCOPE, issue_types=())
        self.assertIn('issuetype not in subTaskIssueTypes()', scope.predicate())
        fields = issue([])['fields']
        fields['issuetype']['subtask'] = True
        self.assertEqual(logs.issue_scope(scope, fields)[1], 'type_unverified')

    def test_deletion_requires_matching_id_and_follows_numeric_cursor(self):
        identity = SCOPE._sign('my-team-log-id-v1', '1', '37')
        calls = []

        def get(path, params):
            calls.append((path, params['since']))
            if len(calls) == 1:
                return FakeResponse(200, {'values': [{'worklogId': 12, 'updatedTime': 10}],
                                          'lastPage': False, 'nextPage': 'https://example.invalid/?since=10'})
            return FakeResponse(200, {'values': [{'worklogId': 37, 'updatedTime': 11}], 'lastPage': True})

        missing = {'1': {identity}}
        self.assertEqual(logs.deleted_evidence(SCOPE, get, 1, missing), [identity])
        self.assertEqual(calls, [('/rest/api/3/worklog/deleted', 1), ('/rest/api/3/worklog/deleted', 10)])
        self.assertEqual(logs.deleted_evidence(SCOPE, lambda *a, **k: FakeResponse(404), 1, missing), [])

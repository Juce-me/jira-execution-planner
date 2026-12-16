"""Lineage on the read routes (plan EXEC-stats-lineage-migration). Task 2: Catch Up related-item links.

Synthetic keys only (LEG-*, DLV-*). The Jira ``issuelinks`` stubs follow the standard Jira shape
(``type.name``, ``inwardIssue``/``outwardIssue`` with ``id``, ``key`` and ``fields.summary/status/issuetype``).
"""
import hashlib
import json
import re
from datetime import date
from unittest.mock import Mock, patch

import jira_server
from backend.routes import work_structure_routes as work_routes
from backend.services import stats_lineage
from tests.test_work_reader_routes import seed_department
from tests.test_work_structure_routes import SITE, WorkStructureRouteBase, jira_response

LEG_STORY = {'id': '10101', 'name': 'Story'}
LEG_EPIC = {'id': '10100', 'name': 'Epic'}
DLV_EPIC = {'id': '10002', 'name': 'Epic'}
DLV_INITIATIVE = {'id': '10001', 'name': 'Initiative'}


def stub(key, issue_type, status='In Progress', summary=None):
    fields = {'summary': summary or f'Summary {key}', 'status': {'name': status}}
    if issue_type is not None:
        fields['issuetype'] = dict(issue_type)
    return {'id': f'id-{key}', 'key': key, 'fields': fields}


def relates(key, issue_type, *, kind='Relates', inward=False, **extra):
    return {'id': '1', 'type': {'name': kind}, ('inwardIssue' if inward else 'outwardIssue'): stub(key, issue_type, **extra)}


def row(key, issue_type, links=(), parent=None, parent_type=None, status='To Do'):
    fields = {'summary': f'Row {key}', 'status': {'id': '1', 'name': status}, 'issuetype': dict(issue_type),
              'project': {'key': key.rsplit('-', 1)[0], 'name': key.rsplit('-', 1)[0]}, 'issuelinks': list(links),
              'customfield_211': 3}
    if parent:
        fields['parent'] = {'key': parent, 'fields': {'summary': f'Parent {parent}', 'issuetype': dict(parent_type)}}
    return {'id': f'row-{key}', 'key': key, 'fields': fields}


class Recorder:
    """Scripted ``jira_search_request``: first matching responder wins; payloads and keyword arguments are recorded."""

    def __init__(self, *responders):
        self.responders = list(responders)
        self.calls = []

    def __call__(self, payload, *args, **kwargs):
        self.calls.append((payload, kwargs))
        for pattern, rows in self.responders:
            if re.search(pattern, payload['jql']):
                return jira_response(200, {'issues': rows, 'isLast': True})
        return jira_response(200, {'issues': [], 'isLast': True})


LEGACY_ROWS = [
    row('LEG-1', LEG_STORY, [relates('DLV-10', DLV_EPIC)], parent='LEG-E1', parent_type=LEG_EPIC),
    row('LEG-2', LEG_STORY, [relates('DLV-10', DLV_EPIC), relates('DLV-11', DLV_EPIC, inward=True)],
        parent='LEG-E1', parent_type=LEG_EPIC),
    # Hidden or partial: a stub without its type, another link type, a project in no configuration, another level.
    row('LEG-3', LEG_STORY, [relates('DLV-12', None)], parent='LEG-E1', parent_type=LEG_EPIC),
    row('LEG-4', LEG_STORY, [relates('DLV-13', DLV_EPIC, kind='Blocks')], parent='LEG-E1', parent_type=LEG_EPIC),
    row('LEG-6', LEG_STORY, [relates('ZZZ-1', DLV_EPIC), relates('DLV-14', DLV_INITIATIVE)],
        parent='LEG-E1', parent_type=LEG_EPIC),
    row('LEG-7', LEG_STORY, [], parent='LEG-E1', parent_type=LEG_EPIC),
]
LEGACY_EPICS = [row('LEG-E1', LEG_EPIC, [relates('DLV-I1', DLV_INITIATIVE)])]
DELIVERY_ROWS = [
    row('DLV-10', DLV_EPIC, [relates('LEG-1', LEG_STORY, inward=True), relates('LEG-5', LEG_STORY, status='Killed')],
        parent='DLV-I1', parent_type=DLV_INITIATIVE),
    row('DLV-20', DLV_EPIC, [], parent='DLV-I1', parent_type=DLV_INITIATIVE),
]
DELIVERY_EPICS = [row('DLV-I1', DLV_INITIATIVE, [relates('LEG-E1', LEG_EPIC, inward=True)])]


def legacy_search():
    return Recorder((r'type = "Story"', LEGACY_ROWS), (r'issueKey in', LEGACY_EPICS))


def delivery_search():
    return Recorder((r'issuetype = 10002', DELIVERY_ROWS), (r'issueKey in', DELIVERY_EPICS))


class LineageTasksBase(WorkStructureRouteBase):
    def setUp(self):
        super().setUp()
        self.seed_lineage()
        seed_department(self)
        self.stack.enter_context(patch.object(jira_server, 'current_jira_get', return_value=jira_response(200, {})))
        self.stack.enter_context(patch.object(
            jira_server, 'resolve_request_catalog_sources', return_value=[Mock()]))
        self.stack.enter_context(patch.object(
            work_routes, 'admit_sprint_source', return_value=(Mock(), {'id': 5, 'name': '2027Q1'})))

    def seed_lineage(self):
        def mutate(bundle):
            legacy, delivery = bundle['configurations']
            legacy['scope']['projects'] = [{'key': 'LEG', 'type': 'product'}, {'key': 'LEGB', 'type': 'tech'}]
            legacy['scope']['boardId'] = '7001'
            delivery['scope']['projects'] = [{'key': 'DLV', 'type': 'other'}]
            delivery['hierarchy'].update(planningIssueTypeId='10002', parentIssueTypeId='10001')
            for name in ('sprint', 'storyPoints', 'team'):
                delivery['fields'][name] = {'fieldId': f'customfield_2{len(name)}', 'fieldName': name}
            legacy['fields']['team'] = dict(delivery['fields']['team'])
            delivery['fields']['team'] = {'fieldId': '', 'fieldName': '', 'mode': 'shared'}
        return self.seed(mutate=mutate)

    def tasks(self, quarter, search, **extra):
        with patch.object(jira_server, 'jira_search_request', side_effect=search):
            response = self.client.get('/api/tasks', query_string={
                'groupId': 'dept', 'quarter': quarter, 'sprint': '5', 'refresh': 'true', **extra})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return response.get_json()

    @staticmethod
    def by_key(body):
        return {issue['key']: issue['fields'] for issue in body['issues']}


class CatchUpLineageTests(LineageTasksBase):
    def test_tasks_lineage_both_sides_from_own_links(self):
        legacy = self.tasks('2026Q4', legacy_search())
        lineage = self.by_key(legacy)['LEG-1']['lineage']
        self.assertEqual({key: lineage[key] for key in ('id', 'headKey', 'headStatus', 'memberKeys', 'sourceKeys', 'state')}, {
            'id': 'DLV-10,LEG-1', 'headKey': 'DLV-10', 'headStatus': 'In Progress',
            'memberKeys': ['DLV-10', 'LEG-1'], 'sourceKeys': ['LEG-1'], 'state': 'valid'})
        # The row's own summary is already on the row; only the related items' summaries travel.
        self.assertEqual(lineage['summaries'], {'DLV-10': 'Summary DLV-10'})
        self.assertEqual(legacy['epics']['LEG-E1']['lineage']['headKey'], 'DLV-I1')
        self.assertEqual(legacy['epics']['LEG-E1']['lineage']['sourceKeys'], ['LEG-E1'])

        delivery = self.tasks('2027Q1', delivery_search(), teamIds='t1')
        lineage = self.by_key(delivery)['DLV-10']['lineage']
        self.assertEqual(lineage['headKey'], 'DLV-10')
        self.assertEqual(lineage['sourceKeys'], ['LEG-1', 'LEG-5'])
        self.assertEqual(lineage['state'], 'valid')
        self.assertEqual(lineage['summaries'], {'LEG-1': 'Summary LEG-1', 'LEG-5': 'Summary LEG-5'})
        self.assertNotIn('lineage', self.by_key(delivery)['DLV-20'])
        self.assertEqual(delivery['epics']['DLV-I1']['lineage']['sourceKeys'], ['LEG-E1'])

    def test_tasks_ambiguous_lists_keys_with_state(self):
        lineage = self.by_key(self.tasks('2026Q4', legacy_search()))['LEG-2']['lineage']
        self.assertEqual(lineage['state'], 'ambiguous')
        self.assertIsNone(lineage['headKey'])
        self.assertEqual(lineage['headKeys'], ['DLV-10', 'DLV-11'])
        self.assertEqual(set(lineage['summaries']), {'DLV-10', 'DLV-11'})

    def test_tasks_hidden_or_missing_stub_shows_nothing(self):
        rows = self.by_key(self.tasks('2026Q4', legacy_search()))
        for key in ('LEG-3', 'LEG-4', 'LEG-6', 'LEG-7'):
            self.assertNotIn('lineage', rows[key], key)

    def test_tasks_no_extra_jira_calls(self):
        with_links = legacy_search()
        self.tasks('2026Q4', with_links)
        with patch.object(stats_lineage.LineageRoles, 'from_entries', return_value=None):
            without = legacy_search()
            self.tasks('2026Q4', without)
        self.assertEqual(len(with_links.calls), len(without.calls))
        self.assertEqual([p['jql'] for p, _ in with_links.calls], [p['jql'] for p, _ in without.calls])
        # The links ride on the searches the route already makes.
        main = [p for p, _ in with_links.calls if 'type = "Story"' in p['jql'] and 'issueKey' not in p['jql']]
        self.assertTrue(main and all('issuelinks' in p['fields'] for p in main))
        details = [p for p, _ in with_links.calls if p['jql'].startswith('issueKey in')]
        self.assertTrue(details and all('issuelinks' in p['fields'] for p in details))
        self.assertTrue(all('issuelinks' not in p['fields'] for p, _ in without.calls))

    def test_tasks_raw_issuelinks_not_returned(self):
        for quarter, search, extra in (('2026Q4', legacy_search(), {}), ('2027Q1', delivery_search(), {'teamIds': 't1'})):
            body = self.tasks(quarter, search, **extra)
            self.assertNotIn('issuelinks', json.dumps(body))

    def test_tasks_lineage_payload_is_small_and_absent_elsewhere(self):
        rows = self.by_key(self.tasks('2026Q4', legacy_search()))
        lineage = dict(rows['LEG-1']['lineage'])
        summaries = lineage.pop('summaries')
        self.assertLessEqual(len(json.dumps(lineage, separators=(',', ':'))), 140)  # measured 138 bytes for one link
        self.assertEqual(list(summaries), ['DLV-10'])
        self.assertEqual(sum('lineage' in fields for fields in rows.values()), 2)

    def test_tasks_cache_key_gains_lineage_segment_only_when_applicable(self):
        args = ('5', 'dept', '', ['t1'], [], False, False)
        self.assertEqual(jira_server.build_tasks_cache_key(*args), jira_server.build_tasks_cache_key(*args, lineage=None))
        self.assertEqual(jira_server.build_tasks_cache_key(*args), jira_server.build_tasks_cache_key(*args, lineage=''))
        self.assertNotEqual(jira_server.build_tasks_cache_key(*args),
                            jira_server.build_tasks_cache_key(*args, lineage='lineage:a:b'))
        original = jira_server.build_tasks_cache_key
        with patch.object(jira_server, 'build_tasks_cache_key', side_effect=original) as spy:
            self.tasks('2026Q4', legacy_search())
        segments = {call.kwargs.get('lineage') for call in spy.call_args_list}
        self.assertEqual(len(segments), 1)
        segment = segments.pop()
        self.assertRegex(segment, r'^lineage:[0-9a-f]+:[0-9a-f]+$')
        # The segment changes only with what lineage reads: the two configurations' effective digests.
        from backend.services import work_structure as ws
        entries = ws.stored_bundle(self.row()[0])['configurations']
        legacy, delivery = entries
        self.assertEqual(segment, f'lineage:{ws.effective_digest(entries, legacy)}:{ws.effective_digest(entries, delivery)}')

    def test_epic_details_lineage_with_explicit_context(self):
        from backend.services import work_structure as ws
        entries = ws.stored_bundle(self.row()[0])['configurations']
        roles = stats_lineage.LineageRoles.from_entries(entries)
        context = object()
        search = Recorder((r'issueKey in', LEGACY_EPICS))
        with patch.object(jira_server, 'jira_search_request', side_effect=search):
            details = jira_server.fetch_epic_details_bulk(['LEG-E1'], None, None, lineage=(roles, 'legacy'), context=context)
        payload, kwargs = search.calls[0]
        self.assertIs(kwargs.get('context'), context)
        self.assertIn('issuelinks', payload['fields'])
        self.assertIn('issuetype', payload['fields'])
        self.assertEqual(details['LEG-E1']['lineage']['headKey'], 'DLV-I1')
        self.assertNotIn('issuelinks', json.dumps(details))
        # Without lineage the read is unchanged: no context argument, no link or type field.
        search = Recorder((r'issueKey in', LEGACY_EPICS))
        with patch.object(jira_server, 'jira_search_request', side_effect=search):
            details = jira_server.fetch_epic_details_bulk(['LEG-E1'], None, None)
        payload, kwargs = search.calls[0]
        self.assertEqual(kwargs, {})
        self.assertNotIn('issuelinks', payload['fields'])
        self.assertNotIn('issuetype', payload['fields'])
        self.assertNotIn('lineage', details['LEG-E1'])


class CacheGenerationTests(WorkStructureRouteBase):
    def test_task_cache_writes_still_compare_generation(self):
        import inspect
        source = inspect.getsource(jira_server.fetch_tasks)
        write = source.index('TASKS_CACHE[cache_key] =')
        guard = source.rindex('if get_jira_issue_cache_generation() == cache_generation:', 0, write)
        self.assertGreater(source.rindex('with _cache_lock:', 0, write), source.rindex('def publish_result', 0, write))
        self.assertLess(guard, write)


class UnpromotedTasksTests(WorkStructureRouteBase):
    def test_tasks_unpromoted_fields_cache_key_and_body_unchanged(self):
        self.stack.enter_context(patch.object(jira_server, 'current_jira_get', return_value=jira_response(200, {})))
        boom = AssertionError('lineage roles built on an unpromoted read')
        search = Recorder((r'.', [row('LEG-1', LEG_STORY, [relates('DLV-10', DLV_EPIC)], parent='LEG-E1', parent_type=LEG_EPIC)]))
        original = jira_server.build_tasks_cache_key
        with patch.object(stats_lineage.LineageRoles, 'from_entries', side_effect=boom), \
                patch.object(jira_server, 'jira_search_request', side_effect=search), \
                patch.object(jira_server, 'build_tasks_cache_key', side_effect=original) as spy, \
                patch.object(jira_server, 'get_story_points_field_id', return_value='customfield_10004'), \
                patch.object(jira_server, 'get_sprint_field_id', return_value='customfield_10101'):
            response = self.client.get('/api/tasks', query_string={'sprint': '5', 'refresh': 'true'})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        body = response.get_json()
        self.assertNotIn('lineage', json.dumps(body))
        self.assertNotIn('issuelinks', json.dumps(body))
        # The story search is the request thread's read; the reads beside it carry a captured context.
        main = next(payload for payload, options in search.calls if 'context' not in options)
        self.assertEqual(main['fields'][:10], ['summary', 'status', 'priority', 'issuetype', 'assignee', 'updated',
                                               'customfield_10004', 'parent', 'project', 'subtasks'])
        self.assertTrue(all('issuelinks' not in payload['fields'] for payload, _ in search.calls))
        # The key is byte-identical to the format before lineage: no lineage segment.
        call = spy.call_args_list[0]
        self.assertIn(call.kwargs.get('lineage'), (None, ''))
        sprint, group_id, project_filter, team_ids, team_labels, include_team_name, use_template, purpose, epic_keys = call.args
        raw = (f"{jira_server.TASKS_CACHE_SCHEMA_VERSION}::{purpose}::{sprint}::{call.kwargs.get('sprint_name', '')}::{group_id}::"
               f"{project_filter}::{','.join(team_ids)}::{','.join(sorted(team_labels))}::{include_team_name}::{use_template}::"
               f"{','.join(sorted(epic_keys or []))}")
        self.assertIsNone(call.kwargs.get('configuration'))
        self.assertIsNone(call.kwargs.get('department'))
        self.assertEqual(original(*call.args, **call.kwargs), f"tasks:{hashlib.sha1(raw.encode('utf-8')).hexdigest()[:12]}")


LEGACY_SELECTORS = {'quarter': '2026Q4', 'configurationId': 'legacy', 'configurationRevision': 1}
DELIVERY_SELECTORS = {'quarter': '2027Q1', 'configurationId': 'delivery', 'configurationRevision': 1}


def cohort_issue(key, issue_type, *, created, status='Done', resolved=None, links=(), issue_id=None):
    """A raw Jira cohort parent (Legacy Epic or DELIVERY Initiative) with its own ``issuelinks``."""
    return {'id': issue_id or f'id-{key}', 'key': key, 'fields': {
        'summary': f'Row {key}', 'created': f'{created}T10:00:00.000+0000', 'status': {'name': status},
        'resolutiondate': f'{resolved}T10:00:00.000+0000' if resolved else None, 'assignee': None,
        'project': {'key': key.rsplit('-', 1)[0]}, 'issuetype': dict(issue_type), 'issuelinks': list(links)}}


def leaf(key, parent):
    return {'key': key, 'fields': {'parent': {'key': parent}}}


def counterpart_keys(jql):
    """Keys of a lineage counterpart read (``key in (...)`` first), else None."""
    match = re.match(r'^key in \(([^)]*)\)', jql)
    return [item.strip('"') for item in match.group(1).split(',')] if match else None


class CohortSearch:
    """Scripted cohort search. ``counterparts`` answers ``key in`` reads by key; ``fail`` maps a key to a status."""

    def __init__(self, *responders, counterparts=(), fail=None, counterpart_reply=None):
        self.responders = list(responders)
        self.counterparts = {issue['key']: issue for issue in counterparts}
        self.fail = dict(fail or {})
        self.counterpart_reply = counterpart_reply
        self.calls = []

    def __call__(self, payload, *args, **kwargs):
        self.calls.append((payload, kwargs))
        keys = counterpart_keys(payload['jql'])
        if keys is not None:
            statuses = [self.fail[key] for key in keys if key in self.fail]
            if statuses:
                return jira_response(statuses[0], {'errorMessages': ['synthetic']}, text='synthetic')
            if self.counterpart_reply is not None:
                return jira_response(200, {'issues': self.counterpart_reply(keys), 'isLast': True})
            return jira_response(200, {'issues': [self.counterparts[key] for key in keys if key in self.counterparts],
                                       'isLast': True})
        for pattern, rows in self.responders:
            if re.search(pattern, payload['jql']):
                return jira_response(200, {'issues': rows, 'isLast': True})
        return jira_response(200, {'issues': [], 'isLast': True})

    def counterpart_calls(self):
        return [(payload, kwargs) for payload, kwargs in self.calls if counterpart_keys(payload['jql']) is not None]

    def main_calls(self):
        return [(payload, kwargs) for payload, kwargs in self.calls if counterpart_keys(payload['jql']) is None]


def to_legacy(key, **extra):
    return relates(key, LEG_EPIC, **extra)


def to_delivery(key, **extra):
    return relates(key, DLV_INITIATIVE, **extra)


class CohortLineageBase(LineageTasksBase):
    def setUp(self):
        super().setUp()
        self.stack.enter_context(patch.object(jira_server, 'jira_home_process_cache_enabled', return_value=False))
        original = jira_server.parse_epic_cohort_request
        from datetime import date
        self.stack.enter_context(patch.object(
            jira_server, 'parse_epic_cohort_request',
            side_effect=lambda payload, reference_date=None: original(payload, reference_date=date(2027, 6, 1))))

    def cohort(self, search, body, *, status=200):
        with patch.object(jira_server, 'jira_search_request', side_effect=search):
            response = self.client.post('/api/stats/epic-cohort', json=body, headers=self.headers())
        self.assertEqual(response.status_code, status, response.get_data(as_text=True))
        return response.get_json()

    def created(self, search, start='2026Q4', end='2026Q4'):
        return self.cohort(search, {'startQuarter': start, 'endQuarter': end, 'components': ['Comp A']})['data']

    def closed(self, search, start='2027Q1', end='2027Q1'):
        return self.cohort(search, {'mode': 'closed', 'startQuarter': start, 'endQuarter': end,
                                    'components': ['Comp A']})['data']

    def last_n(self, search, selectors=DELIVERY_SELECTORS):
        return self.cohort(search, {'mode': 'last_n', 'components': ['Comp A'], **selectors})['data']

    @staticmethod
    def rows(data):
        return {issue['key']: issue for issue in data['issues']}

    def entries(self):
        from backend.services import work_structure as ws
        return ws.stored_bundle(self.row()[0])['configurations']


LEG_E1_OPEN_HEAD = cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', status='Killed', resolved='2026-11-20',
                                links=[to_delivery('DLV-I1')])
DLV_I1_LATE = cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-10', status='Done', resolved='2027-03-01',
                           links=[to_legacy('LEG-E1', inward=True)])


def legacy_created(*rows, **kwargs):
    return CohortSearch((r'issuetype = Epic', list(rows)), **kwargs)


class CohortLineageTests(CohortLineageBase):
    def test_created_mode_annotates_lineage_and_reads_out_of_range_head(self):
        search = legacy_created(LEG_E1_OPEN_HEAD, counterparts=[DLV_I1_LATE])
        data = self.created(search)
        self.assertEqual(list(self.rows(data)), ['LEG-E1'])
        lineage = self.rows(data)['LEG-E1']['lineage']
        from datetime import date
        self.assertEqual({key: lineage[key] for key in (
            'id', 'headKey', 'headStatus', 'memberKeys', 'sourceKeys', 'startDate', 'startQuarter', 'startMonth',
            'endDate', 'status', 'leadTimeDays', 'terminalDateSource')}, {
            'id': 'DLV-I1,LEG-E1', 'headKey': 'DLV-I1', 'headStatus': 'Done', 'memberKeys': ['DLV-I1', 'LEG-E1'],
            'sourceKeys': ['LEG-E1'], 'startDate': '2026-10-05', 'startQuarter': '2026Q4', 'startMonth': '2026-10',
            'endDate': '2027-03-01', 'status': 'Done', 'leadTimeDays': (date(2027, 3, 1) - date(2026, 10, 5)).days,
            'terminalDateSource': 'resolutiondate'})
        members = {member['key']: member for member in lineage['members']}
        self.assertEqual(members['LEG-E1']['inFetchedSet'], True)
        self.assertEqual(members['DLV-I1'], {'key': 'DLV-I1', 'projectKey': 'DLV', 'createdDate': '2027-01-10',
                                             'terminalDate': '2027-03-01', 'status': 'Done', 'inFetchedSet': False})
        self.assertEqual(set(lineage['head']), {'summary', 'team', 'assignee', 'jiraStatus'})
        self.assertEqual((lineage['head']['summary'], lineage['head']['jiraStatus']), ('Row DLV-I1', 'Done'))
        self.assertEqual(data['meta']['lineage'], {'computed': True, 'leafComputed': False, 'valid': 1, 'ambiguous': 0,
                                                   'incomplete': 0, 'overlapSkipped': 0, 'counterpartPages': 1,
                                                   'otherTypeLinked': 0, 'linkTypesSeen': []})
        (payload, kwargs), = search.counterpart_calls()
        self.assertEqual(counterpart_keys(payload['jql']), ['DLV-I1'])
        self.assertIsNotNone(kwargs.get('context'))
        self.assertIn('issuelinks', payload['fields'])
        self.assertNotIn('issuelinks', json.dumps(data))

    def test_closed_mode_reaches_legacy_source_of_delivery_head(self):
        head = cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-02', status='Done', resolved='2027-02-01',
                            links=[to_legacy('LEG-E1', inward=True, status='Killed')])
        source = cohort_issue('LEG-E1', LEG_EPIC, created='2026-06-01', status='Killed', resolved='2026-12-01',
                              links=[to_delivery('DLV-I1')])
        search = CohortSearch((r'issuetype = 10002 AND parent is not EMPTY', [leaf('DLV-11', 'DLV-I1')]),
                              (r'issuetype = 10001 .*resolutiondate >=', [head]), counterparts=[source])
        data = self.closed(search)
        self.assertEqual(list(self.rows(data)), ['DLV-I1'])
        lineage = self.rows(data)['DLV-I1']['lineage']
        self.assertEqual((lineage['startDate'], lineage['endDate'], lineage['status']), ('2026-06-01', '2027-02-01', 'Done'))
        self.assertEqual({m['key']: m['inFetchedSet'] for m in lineage['members']}, {'DLV-I1': True, 'LEG-E1': False})
        self.assertEqual([counterpart_keys(p['jql']) for p, _ in search.counterpart_calls()], [['LEG-E1']])

    def test_last_n_annotates_without_changing_window_membership(self):
        head = cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-02', status='Done', resolved='2027-02-01',
                            links=[to_legacy('LEG-E1', inward=True)])
        other = cohort_issue('DLV-I2', DLV_INITIATIVE, created='2027-01-03', status='Done', resolved='2027-01-15')
        source = cohort_issue('LEG-E1', LEG_EPIC, created='2026-06-01', status='Incomplete', resolved='2026-12-01',
                              links=[to_delivery('DLV-I1')])

        def search():
            return CohortSearch((r'issuetype = 10002 AND parent is not EMPTY', [leaf('DLV-11', 'DLV-I1'), leaf('DLV-12', 'DLV-I2')]),
                                (r'issuetype = 10001 .*resolutiondate is not EMPTY', [head, other]), counterparts=[source])
        with patch.dict('os.environ', {'STATS_LINEAGE_LINKS': 'false'}):
            baseline = self.last_n(search())
        data = self.last_n(search())
        self.assertEqual([row['key'] for row in data['issues']], [row['key'] for row in baseline['issues']])
        self.assertEqual([row['key'] for row in data['issues']], ['DLV-I1', 'DLV-I2'])
        self.assertEqual(data['meta']['windowFull'], baseline['meta']['windowFull'])
        self.assertEqual(self.rows(data)['DLV-I1']['lineage']['sourceKeys'], ['LEG-E1'])
        self.assertNotIn('lineage', self.rows(data)['DLV-I2'])
        stripped = [{k: v for k, v in row.items() if k != 'lineage'} for row in data['issues']]
        self.assertEqual(stripped, baseline['issues'])

    def test_mixed_era_segments_merged_before_lineage(self):
        legacy = cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-02', status='Done', resolved='2026-11-05',
                              links=[to_delivery('DLV-I1')])
        head = cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-02', status='Done', resolved='2027-01-20',
                            links=[to_legacy('LEG-E1', inward=True, status='Done')])
        search = CohortSearch((r'issuetype = 10002 AND parent is not EMPTY', [leaf('DLV-11', 'DLV-I1')]),
                              (r'issuetype = Epic .*resolutiondate >=', [legacy]),
                              (r'issuetype = 10001 .*resolutiondate >=', [head]))
        data = self.closed(search, start='2026Q4', end='2027Q1')
        rows = self.rows(data)
        self.assertEqual(sorted(rows), ['DLV-I1', 'LEG-E1'])
        self.assertEqual(rows['DLV-I1']['lineage'], rows['LEG-E1']['lineage'])
        self.assertEqual({m['key']: m['inFetchedSet'] for m in rows['DLV-I1']['lineage']['members']},
                         {'DLV-I1': True, 'LEG-E1': True})
        self.assertEqual(search.counterpart_calls(), [])
        self.assertEqual(data['meta']['lineage']['counterpartPages'], 0)
        self.assertEqual(data['meta']['lineage']['valid'], 1)

    def test_counterpart_pages_capped_at_six_through_request_pager(self):
        rows = [cohort_issue(f'LEG-E{n}', LEG_EPIC, created='2026-10-05', status='To Do', links=[to_delivery(f'DLV-I{n}')])
                for n in range(1, 301)]
        heads = {f'DLV-I{n}': cohort_issue(f'DLV-I{n}', DLV_INITIATIVE, created='2027-01-10', status='To Do',
                                           links=[to_legacy(f'LEG-E{n}', inward=True)]) for n in range(1, 301)}
        search = legacy_created(*rows, counterpart_reply=lambda keys: [heads[key] for key in keys])
        pager, pager_reads = jira_server._make_cohort_pager, []

        def counting_pager(*args, **kwargs):
            pages = pager(*args, **kwargs)

            def search_pages(jql, **options):
                pager_reads.append(jql)
                return pages(jql, **options)
            return search_pages
        with patch.object(jira_server, '_make_cohort_pager', side_effect=counting_pager):
            data = self.created(search)
        requested = [key for payload, _ in search.counterpart_calls() for key in counterpart_keys(payload['jql'])]
        self.assertEqual(jira_server.LINEAGE_MAX_COUNTERPARTS, 200)
        self.assertEqual(len(set(requested)), 200)
        self.assertEqual(len(search.counterpart_calls()), 5)
        # Every counterpart read went through the cohort pager (the Created flat search does not use one).
        self.assertEqual(pager_reads, [payload['jql'] for payload, _ in search.counterpart_calls()])
        self.assertEqual((data['meta']['lineage']['valid'], data['meta']['lineage']['incomplete'],
                          data['meta']['lineage']['counterpartPages']), (200, 100, 5))
        self.assertEqual(len(data['issues']), 300)
        with patch.object(jira_server, 'LINEAGE_MAX_COUNTERPARTS', 1000):
            search = legacy_created(*rows, counterpart_reply=lambda keys: [])
            data = self.created(search)
        self.assertEqual(len(search.counterpart_calls()), jira_server.LINEAGE_MAX_PAGES)
        self.assertEqual(jira_server.LINEAGE_MAX_PAGES, 6)
        self.assertEqual(data['meta']['lineage']['counterpartPages'], 6)
        self.assertTrue(all(len(counterpart_keys(p['jql'])) <= 40 and p['maxResults'] == 100
                            for p, _ in search.counterpart_calls()))
        self.assertTrue(all(kwargs.get('context') is not None for _, kwargs in search.counterpart_calls()))

    def test_counterpart_scope_error_marks_incomplete_not_400(self):
        from backend.services import epic_cohort_closed
        search = legacy_created(LEG_E1_OPEN_HEAD, counterparts=[DLV_I1_LATE])
        with patch.object(epic_cohort_closed, 'key_batches',
                          side_effect=epic_cohort_closed.EpicCohortScopeError('too large')):
            data = self.created(search)
        self.assertNotIn('lineage', self.rows(data)['LEG-E1'])
        self.assertEqual(data['meta']['lineage']['incomplete'], 1)
        self.assertEqual(search.counterpart_calls(), [])

    def test_counterpart_batch_400_bisected_once_then_incomplete(self):
        rows = [cohort_issue(f'LEG-E{n}', LEG_EPIC, created='2026-10-05', status='To Do', links=[to_delivery(f'DLV-I{n}')])
                for n in (1, 2, 3)]
        heads = [cohort_issue(f'DLV-I{n}', DLV_INITIATIVE, created='2027-01-10', status='To Do',
                              links=[to_legacy(f'LEG-E{n}', inward=True)]) for n in (1, 2, 3)]
        search = legacy_created(*rows, counterparts=heads, fail={'DLV-I3': 400})
        data = self.created(search)
        self.assertEqual([counterpart_keys(p['jql']) for p, _ in search.counterpart_calls()],
                         [['DLV-I1', 'DLV-I2', 'DLV-I3'], ['DLV-I1'], ['DLV-I2', 'DLV-I3']])
        rows = self.rows(data)
        self.assertEqual(rows['LEG-E1']['lineage']['headKey'], 'DLV-I1')
        self.assertNotIn('lineage', rows['LEG-E2'])
        self.assertNotIn('lineage', rows['LEG-E3'])
        self.assertEqual((data['meta']['lineage']['valid'], data['meta']['lineage']['incomplete'],
                          data['meta']['lineage']['counterpartPages']), (1, 2, 3))

    def test_linked_id_missing_from_results_incomplete(self):
        stranger = cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-10', issue_id='some-other-id',
                                links=[to_legacy('LEG-E1', inward=True)])
        data = self.created(legacy_created(LEG_E1_OPEN_HEAD, counterparts=[stranger]))
        self.assertNotIn('lineage', self.rows(data)['LEG-E1'])
        self.assertEqual(data['meta']['lineage']['incomplete'], 1)
        data = self.created(legacy_created(LEG_E1_OPEN_HEAD))
        self.assertNotIn('lineage', self.rows(data)['LEG-E1'])
        self.assertEqual(data['meta']['lineage']['incomplete'], 1)

    def test_moved_counterpart_matched_by_id(self):
        moved = cohort_issue('DLV-I7', DLV_INITIATIVE, created='2027-01-10', status='Done', resolved='2027-03-01',
                             issue_id='id-DLV-I1', links=[to_legacy('LEG-E1', inward=True)])
        search = legacy_created(LEG_E1_OPEN_HEAD, counterpart_reply=lambda keys: [moved])
        data = self.created(search)
        lineage = self.rows(data)['LEG-E1']['lineage']
        self.assertEqual((lineage['headKey'], lineage['memberKeys']), ('DLV-I7', ['DLV-I7', 'LEG-E1']))
        self.assertEqual(data['meta']['lineage']['valid'], 1)

    def test_counterpart_changelog_reads_share_remaining_enrich_budget(self):
        rows = [cohort_issue(f'LEG-E{n}', LEG_EPIC, created='2026-10-05', status='Killed',
                             links=[to_delivery(f'DLV-I{n}')]) for n in (1, 2)]
        heads = [cohort_issue(f'DLV-I{n}', DLV_INITIATIVE, created='2027-01-10', status='Done',
                              links=[to_legacy(f'LEG-E{n}', inward=True)]) for n in (1, 2)]
        changelog = []

        def get(path, **kwargs):
            changelog.append(path)
            return jira_response(200, {'changelog': {'histories': [{'created': '2027-02-01T10:00:00.000+0000', 'items': [
                {'field': 'status', 'toString': 'Done'}, {'field': 'status', 'toString': 'Killed'}]}]}})
        with patch.object(jira_server, 'current_jira_get', side_effect=get), \
                patch.object(jira_server, 'EPIC_COHORT_ENRICH_MAX_ISSUES', 3):
            data = self.created(legacy_created(*rows, counterparts=heads))
        self.assertEqual(len(changelog), 3)
        self.assertEqual(sum('DLV-I' in path for path in changelog), 1)
        # The head whose changelog read did not fit the budget has no terminal date: incomplete, not merged.
        enriched = next(path for path in changelog if 'DLV-I' in path).rsplit('/', 1)[-1]
        rows = self.rows(data)
        annotated = {key for key, row in rows.items() if 'lineage' in row}
        self.assertEqual(annotated, {'LEG-E' + enriched.rsplit('I', 1)[-1]})
        self.assertEqual(rows[annotated.pop()]['lineage']['endDate'], '2027-02-01')
        self.assertEqual((data['meta']['lineage']['valid'], data['meta']['lineage']['incomplete']), (1, 1))

    def test_terminal_member_without_terminal_date_is_incomplete(self):
        # D-L3 rule 3 needs the Done source's date: a Killed head with an undated Done source never merges.
        source = cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', status='Done', links=[to_delivery('DLV-I1')])
        head = cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-10', status='Killed', resolved='2027-03-01',
                            links=[to_legacy('LEG-E1', inward=True)])
        data = self.created(legacy_created(source, counterparts=[head]))
        self.assertNotIn('lineage', self.rows(data)['LEG-E1'])
        self.assertEqual((data['meta']['lineage']['valid'], data['meta']['lineage']['incomplete']), (0, 1))

    def test_counterpart_transport_errors_mark_incomplete_not_500(self):
        import requests
        search = legacy_created(LEG_E1_OPEN_HEAD, counterpart_reply=Mock(side_effect=requests.ConnectionError('down')))
        data = self.created(search)
        self.assertEqual(list(self.rows(data)), ['LEG-E1'])
        self.assertNotIn('lineage', self.rows(data)['LEG-E1'])
        self.assertEqual(data['meta']['lineage']['incomplete'], 1)
        undated = cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-10', status='Done',
                               links=[to_legacy('LEG-E1', inward=True)])

        def get(path, **kwargs):
            raise requests.Timeout('slow')
        with patch.object(jira_server, 'current_jira_get', side_effect=get):
            data = self.created(legacy_created(LEG_E1_OPEN_HEAD, counterparts=[undated]))
        self.assertEqual(list(self.rows(data)), ['LEG-E1'])
        self.assertNotIn('lineage', self.rows(data)['LEG-E1'])
        self.assertEqual(data['meta']['lineage']['incomplete'], 1)

    def test_counterpart_auth_error_keeps_the_401(self):
        from backend.auth.jira_auth import AuthError
        search = legacy_created(LEG_E1_OPEN_HEAD, counterpart_reply=Mock(side_effect=AuthError('expired')))
        body = self.cohort(search, {'startQuarter': '2026Q4', 'endQuarter': '2026Q4', 'components': ['Comp A']},
                           status=401)
        self.assertEqual(body['error'], 'auth_required')

    def test_second_hop_reads_other_legacy_source_and_consolidates(self):
        head = cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-10', status='Done', resolved='2027-03-01',
                            links=[to_legacy('LEG-E1', inward=True), to_legacy('LEG-E2', inward=True)])
        other = cohort_issue('LEG-E2', LEG_EPIC, created='2026-04-01', status='Incomplete', resolved='2026-09-01',
                             links=[to_delivery('DLV-I1')])
        search = legacy_created(LEG_E1_OPEN_HEAD, counterparts=[head, other])
        data = self.created(search)
        self.assertEqual([counterpart_keys(p['jql']) for p, _ in search.counterpart_calls()], [['DLV-I1'], ['LEG-E2']])
        lineage = self.rows(data)['LEG-E1']['lineage']
        self.assertEqual((lineage['headKey'], lineage['sourceKeys'], lineage['startDate']),
                         ('DLV-I1', ['LEG-E1', 'LEG-E2'], '2026-04-01'))
        self.assertEqual({m['key']: m['inFetchedSet'] for m in lineage['members']},
                         {'DLV-I1': False, 'LEG-E1': True, 'LEG-E2': False})
        self.assertEqual(list(self.rows(data)), ['LEG-E1'])
        self.assertEqual(data['meta']['lineage']['counterpartPages'], 2)

    def test_ambiguous_counted_and_unread(self):
        row = cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', links=[to_delivery('DLV-I1'), to_delivery('DLV-I2')])
        search = legacy_created(row, counterparts=[DLV_I1_LATE])
        data = self.created(search)
        self.assertEqual(self.rows(data)['LEG-E1']['lineage'], {'state': 'ambiguous', 'headKeys': ['DLV-I1', 'DLV-I2']})
        self.assertEqual((data['meta']['lineage']['ambiguous'], data['meta']['lineage']['valid']), (1, 0))
        self.assertEqual(search.counterpart_calls(), [])

    def test_ambiguous_closed_legacy_row_carries_held_back_marker(self):
        # Operator 2026-12-01 ("hold back"): a Legacy row related to two or more DELIVERY items is marked so the
        # client counts it as open; nothing merges and no counterpart is read.
        for status in ('Done', 'Killed', 'Incomplete'):
            row = cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', status=status, resolved='2026-11-20',
                               links=[to_delivery('DLV-I2'), to_delivery('DLV-I1')])
            plain = cohort_issue('LEG-E3', LEG_EPIC, created='2026-10-07', status=status, resolved='2026-11-21')
            search = legacy_created(row, plain, counterparts=[DLV_I1_LATE])
            data = self.created(search)
            rows = self.rows(data)
            self.assertEqual(rows['LEG-E1']['lineage'], {'state': 'ambiguous', 'headKeys': ['DLV-I1', 'DLV-I2']}, status)
            self.assertEqual((rows['LEG-E1']['status'], rows['LEG-E1']['terminalDate']), (status, '2026-11-20'), status)
            self.assertNotIn('lineage', rows['LEG-E3'], status)
            self.assertEqual(list(rows), ['LEG-E1', 'LEG-E3'], status)
            self.assertEqual((data['meta']['lineage']['ambiguous'], data['meta']['lineage']['valid']), (1, 0), status)
            self.assertEqual(search.counterpart_calls(), [], status)

    def test_ambiguous_marker_only_on_legacy_rows_of_the_group(self):
        legacy = cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', status='Done', resolved='2026-11-20',
                              links=[to_delivery('DLV-I1'), to_delivery('DLV-I2')])
        head = cohort_issue('DLV-I1', DLV_INITIATIVE, created='2026-10-10', links=[to_legacy('LEG-E1', inward=True)])
        search = CohortSearch((r'issuetype = Epic', [legacy]), (r'issuetype = Initiative', [head]))
        rows = self.rows(self.created(search))
        self.assertEqual(rows['LEG-E1']['lineage']['state'], 'ambiguous')
        if 'DLV-I1' in rows:
            self.assertNotIn('lineage', rows['DLV-I1'])

    def test_link_stub_without_id_is_incomplete_and_not_read(self):
        stub_without_id = {'id': '1', 'type': {'name': 'Relates'}, 'outwardIssue': {
            'key': 'DLV-I1', 'fields': {'summary': 'Summary DLV-I1', 'status': {'name': 'Done'},
                                        'issuetype': dict(DLV_INITIATIVE)}}}
        row = cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', links=[stub_without_id])
        search = legacy_created(row, counterparts=[DLV_I1_LATE])
        data = self.created(search)
        self.assertNotIn('lineage', self.rows(data)['LEG-E1'])
        self.assertEqual(data['meta']['lineage']['incomplete'], 1)
        self.assertEqual(search.counterpart_calls(), [])

    def test_counterpart_never_admitted_as_row_and_scope_not_widened(self):
        extra = cohort_issue('DLV-I9', DLV_INITIATIVE, created='2026-10-10', status='Done', resolved='2026-11-01')
        search = legacy_created(LEG_E1_OPEN_HEAD, counterpart_reply=lambda keys: [DLV_I1_LATE, extra])
        data = self.created(search)
        self.assertEqual(list(self.rows(data)), ['LEG-E1'])
        self.assertEqual(self.rows(data)['LEG-E1']['lineage']['memberKeys'], ['DLV-I1', 'LEG-E1'])
        (payload, _), = search.counterpart_calls()
        self.assertEqual(payload['jql'], 'key in ("DLV-I1") AND project in ("DLV", "LEG", "LEGB")')
        self.assertNotIn('DLV-I9', json.dumps(data))

    def test_request_body_and_created_cache_key_unchanged(self):
        original = jira_server._build_epic_cohort_cache_key
        results = []
        ambiguous = cohort_issue('LEG-E5', LEG_EPIC, created='2026-10-06', status='Done', resolved='2026-11-20',
                                 links=[to_delivery('DLV-I1'), to_delivery('DLV-I2')])
        for switch in ('false', 'true'):
            search = legacy_created(LEG_E1_OPEN_HEAD, ambiguous, counterparts=[DLV_I1_LATE])
            with patch.dict('os.environ', {'STATS_LINEAGE_LINKS': switch}), \
                    patch.object(jira_server, '_build_epic_cohort_cache_key', side_effect=original) as spy:
                self.created(search)
            (call,) = spy.call_args_list
            results.append((call.args, call.kwargs, original(*call.args, **call.kwargs), search.main_calls()))
        (off_args, off_kwargs, off_key, off_calls), (on_args, on_kwargs, on_key, on_calls) = results
        self.assertEqual((off_args, off_key), (on_args, on_key))
        self.assertEqual([p['jql'] for p, _ in off_calls], [p['jql'] for p, _ in on_calls])
        for (off, _), (on, _) in zip(off_calls, on_calls):
            self.assertEqual(on['fields'], off['fields'] + ['issuetype', 'issuelinks'])
            self.assertEqual({k: v for k, v in on.items() if k != 'fields'}, {k: v for k, v in off.items() if k != 'fields'})

    def test_lineage_roles_single_snapshot_read(self):
        counts = []
        for switch in ('false', 'true'):
            snapshot = work_routes.workspace_snapshot
            with patch.dict('os.environ', {'STATS_LINEAGE_LINKS': switch}), \
                    patch.object(work_routes, 'workspace_snapshot', side_effect=snapshot) as spy:
                self.created(legacy_created(LEG_E1_OPEN_HEAD, counterparts=[DLV_I1_LATE]))
                self.last_n(legacy_created(LEG_E1_OPEN_HEAD, counterparts=[DLV_I1_LATE]), selectors=LEGACY_SELECTORS)
            counts.append(spy.call_count)
        self.assertEqual(counts[0], counts[1])

    def test_oauth_context_only(self):
        boom = AssertionError('forbidden credential helper')
        with patch.object(jira_server, 'build_jira_headers', side_effect=boom), \
                patch.object(jira_server, 'oauth_session_data', side_effect=boom), \
                patch.object(jira_server, 'save_oauth_session', side_effect=boom):
            created = self.created(legacy_created(LEG_E1_OPEN_HEAD, counterparts=[DLV_I1_LATE]))
            head = cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-02', status='Done', resolved='2027-02-01',
                                links=[to_legacy('LEG-E1', inward=True)])
            closed = self.closed(CohortSearch((r'issuetype = 10002 AND parent is not EMPTY', [leaf('DLV-11', 'DLV-I1')]),
                                              (r'issuetype = 10001 .*resolutiondate >=', [head]),
                                              counterparts=[LEG_E1_OPEN_HEAD]))
        self.assertEqual(self.rows(created)['LEG-E1']['lineage']['headKey'], 'DLV-I1')
        self.assertEqual(self.rows(closed)['DLV-I1']['lineage']['sourceKeys'], ['LEG-E1'])

    def test_switch_off_requests_no_issuelinks(self):
        with patch.dict('os.environ', {'STATS_LINEAGE_LINKS': 'false'}):
            search = legacy_created(LEG_E1_OPEN_HEAD, counterparts=[DLV_I1_LATE])
            data = self.created(search)
            tasks = legacy_search()
            body = self.tasks('2026Q4', tasks)
        self.assertTrue(all('issuelinks' not in p['fields'] for p, _ in search.calls + tasks.calls))
        self.assertEqual(search.counterpart_calls(), [])
        self.assertNotIn('lineage', json.dumps(data))
        self.assertNotIn('lineage', json.dumps(body))


class CohortLineageTeamFieldTests(CohortLineageBase):
    """Team is one field for every configuration: a DELIVERY ``own`` Team mapping is stored as Legacy's.

    So the two sides can never map Team differently, and the request's Team field is each counterpart's.
    """

    def seed_lineage(self):
        def mutate(bundle):
            legacy, delivery = bundle['configurations']
            legacy['scope']['projects'] = [{'key': 'LEG', 'type': 'product'}, {'key': 'LEGB', 'type': 'tech'}]
            legacy['scope']['boardId'] = '7001'
            delivery['scope']['projects'] = [{'key': 'DLV', 'type': 'other'}]
            delivery['hierarchy'].update(planningIssueTypeId='10002', parentIssueTypeId='10001')
            for name in ('sprint', 'storyPoints'):
                delivery['fields'][name] = {'fieldId': f'customfield_2{len(name)}', 'fieldName': name}
            legacy['fields']['team'] = {'fieldId': 'customfield_701', 'fieldName': 'Legacy team'}
            delivery['fields']['team'] = {'fieldId': 'customfield_702', 'fieldName': 'Delivery team', 'mode': 'own'}
        return self.seed(mutate=mutate)

    def test_counterpart_team_uses_the_one_shared_team_field(self):
        from backend.services import planning_work, work_structure as ws
        entries = self.entries()
        self.assertEqual({planning_work.WorkRoles(ws._context_for(ws.effective_entry(entries, entry), '')).team_field_id
                          for entry in entries}, {'customfield_701'})
        head = cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-10', status='Done', resolved='2027-03-01',
                            links=[to_legacy('LEG-E1', inward=True)])
        head['fields']['customfield_701'] = {'id': 'team-d', 'name': 'Delivery Team'}
        head['fields']['customfield_702'] = {'id': 'wrong', 'name': 'Wrong team'}
        search = legacy_created(LEG_E1_OPEN_HEAD, counterparts=[head])
        data = self.created(search)
        (payload, _), = search.counterpart_calls()
        self.assertIn('customfield_701', payload['fields'])
        self.assertNotIn('customfield_702', payload['fields'])
        team = self.rows(data)['LEG-E1']['lineage']['head']['team']
        self.assertIn('team-d', json.dumps(team))
        self.assertNotIn('wrong', json.dumps(team))


class CohortLineageOverlapTests(CohortLineageBase):
    def seed_lineage(self):
        def mutate(bundle):
            legacy, delivery = bundle['configurations']
            # DELIVERY has one project; listing it in the Legacy scope too makes it overlapping.
            legacy['scope']['projects'] = [{'key': 'LEG', 'type': 'product'}, {'key': 'DLV', 'type': 'tech'}]
            legacy['scope']['boardId'] = '7001'
            delivery['scope']['projects'] = [{'key': 'DLV', 'type': 'other'}]
            delivery['hierarchy'].update(planningIssueTypeId='10002', parentIssueTypeId='10001')
            for name in ('sprint', 'storyPoints', 'team'):
                delivery['fields'][name] = {'fieldId': f'customfield_2{len(name)}', 'fieldName': name}
            legacy['fields']['team'] = dict(delivery['fields']['team'])
            delivery['fields']['team'] = {'fieldId': '', 'fieldName': '', 'mode': 'shared'}
        return self.seed(mutate=mutate)

    def test_overlapping_project_link_skipped_and_counted(self):
        row = cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', links=[to_delivery('DLV-I1')])
        search = legacy_created(row)
        data = self.created(search)
        self.assertNotIn('lineage', self.rows(data)['LEG-E1'])
        self.assertEqual(data['meta']['lineage']['overlapSkipped'], 1)
        self.assertEqual(search.counterpart_calls(), [])

    def test_overlapping_project_other_type_link_never_counted(self):
        row = cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', links=[real_link('DLV-I1', DLV_INITIATIVE, link_type=BLOCKS_TYPE)])
        lineage = self.created(legacy_created(row))['meta']['lineage']
        self.assertEqual((lineage['otherTypeLinked'], lineage['linkTypesSeen']), (0, []))


# Task 12 (EXEC-statistics-source-fixes-and-era-compatibility): the Jira shape recorded in design F-C.
RELATES_TYPE = {'id': '10003', 'name': 'Relates', 'inward': 'relates to', 'outward': 'relates to'}
BLOCKS_TYPE = {'id': '10000', 'name': 'Blocks', 'inward': 'is blocked by', 'outward': 'blocks'}
CLONERS_TYPE = {'id': '10001', 'name': 'Cloners', 'inward': 'is cloned by', 'outward': 'clones'}
HIERARCHY_LEVELS = {'Epic': 1, 'Story': 0, 'Initiative': 2}
STATUS_CATEGORIES = {'To Do': ('2', 'new', 'To Do'), 'Done': ('3', 'done', 'Done'), 'Killed': ('3', 'done', 'Done'),
                     'Incomplete': ('3', 'done', 'Done')}


def real_fields(fields, issue_type, planning=False):
    """``fields`` with the Jira extras: ``status.statusCategory``, ``priority``, ``issuetype.hierarchyLevel``."""
    status = fields['status']['name']
    category = STATUS_CATEGORIES.get(status, ('4', 'indeterminate', 'In Progress'))
    fields['status'] = {'id': '1', 'name': status, 'statusCategory': dict(zip(('id', 'key', 'name'), category))}
    fields['priority'] = {'id': '3', 'name': 'Medium'}
    fields['issuetype'] = {**issue_type, 'hierarchyLevel': HIERARCHY_LEVELS[issue_type['name']],
                           **({'subtask': False} if planning else {})}
    return fields


def real_link(key, issue_type, *, inward=False, link_type=RELATES_TYPE, status='In Progress', planning=False):
    end = stub(key, issue_type, status=status)
    real_fields(end['fields'], issue_type, planning)
    return {'id': f'link-{key}', 'type': dict(link_type), ('inwardIssue' if inward else 'outwardIssue'): end}


def real_cohort_issue(key, issue_type, **kwargs):
    issue = cohort_issue(key, issue_type, **kwargs)
    real_fields(issue['fields'], issue_type)
    return issue


class CohortRealShapeTests(CohortLineageBase):
    def test_initiative_created_in_legacy_owned_quarter_with_no_child_epics_and_open_legacy_epic(self):
        source = real_cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', status='To Do',
                                   links=[real_link('DLV-I1', DLV_INITIATIVE, inward=True, status='To Do')])
        head = real_cohort_issue('DLV-I1', DLV_INITIATIVE, created='2026-11-15', status='To Do',
                                 links=[real_link('LEG-E1', LEG_EPIC, status='To Do')])
        search = legacy_created(source, counterparts=[head])
        data = self.created(search)
        self.assertEqual(list(self.rows(data)), ['LEG-E1'])
        lineage = self.rows(data)['LEG-E1']['lineage']
        self.assertEqual((lineage['headKey'], lineage['sourceKeys'], lineage['startDate'], lineage['startQuarter']),
                         ('DLV-I1', ['LEG-E1'], '2026-10-05', '2026Q4'))
        self.assertEqual((lineage['endDate'], lineage['leadTimeDays']),
                         (None, (date.today() - date(2026, 10, 5)).days))
        self.assertEqual({m['key']: m['inFetchedSet'] for m in lineage['members']}, {'DLV-I1': False, 'LEG-E1': True})
        self.assertEqual([counterpart_keys(p['jql']) for p, _ in search.counterpart_calls()], [['DLV-I1']])

    def test_last_n_with_legacy_selector_annotates_lineage(self):
        source = real_cohort_issue('LEG-E1', LEG_EPIC, created='2026-06-01', status='Done', resolved='2026-11-20',
                                   links=[real_link('DLV-I1', DLV_INITIATIVE, inward=True, status='To Do')])
        other = real_cohort_issue('LEG-E2', LEG_EPIC, created='2026-06-02', status='Done', resolved='2026-11-10')
        head = real_cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-10', status='To Do',
                                 links=[real_link('LEG-E1', LEG_EPIC, status='Done')])
        search = CohortSearch((r'issuetype = Epic .*resolutiondate is not EMPTY', [source, other]), counterparts=[head])
        data = self.last_n(search, selectors=LEGACY_SELECTORS)
        rows = self.rows(data)
        self.assertEqual(sorted(rows), ['LEG-E1', 'LEG-E2'])
        self.assertEqual((rows['LEG-E1']['lineage']['headKey'], rows['LEG-E1']['lineage']['sourceKeys']), ('DLV-I1', ['LEG-E1']))
        self.assertEqual(rows['LEG-E1']['lineage']['endDate'], None)
        self.assertNotIn('lineage', rows['LEG-E2'])
        self.assertEqual((data['meta']['lineage']['valid'], data['meta']['lineage']['incomplete']), (1, 0))

    def test_counterpart_returned_without_its_back_link_still_merges(self):
        source = real_cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', status='Killed', resolved='2026-11-20',
                                   links=[real_link('DLV-I1', DLV_INITIATIVE, inward=True)])
        head = real_cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-10', status='Done', resolved='2027-03-01')
        data = self.created(legacy_created(source, counterparts=[head]))
        lineage = self.rows(data)['LEG-E1']['lineage']
        self.assertEqual((lineage['headKey'], lineage['status'], lineage['endDate']), ('DLV-I1', 'Done', '2027-03-01'))
        self.assertEqual(data['meta']['lineage']['valid'], 1)

    def test_unset_lineage_switch_defaults_on(self):
        import os
        with patch.dict('os.environ'):
            os.environ.pop('STATS_LINEAGE_LINKS', None)
            self.assertTrue(jira_server.stats_lineage_links_enabled())
            source = real_cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', status='Killed', resolved='2026-11-20',
                                       links=[real_link('DLV-I1', DLV_INITIATIVE, inward=True)])
            head = real_cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-10', status='To Do',
                                     links=[real_link('LEG-E1', LEG_EPIC, status='Killed')])
            search = legacy_created(source, counterparts=[head])
            data = self.created(search)
        self.assertTrue(all('issuelinks' in p['fields'] for p, _ in search.calls))
        self.assertEqual(self.rows(data)['LEG-E1']['lineage']['headKey'], 'DLV-I1')

    def test_parent_only_link_one_lineage_with_earliest_creation_and_open_head_after_legacy_epic_closes(self):
        legacy = real_cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', status='Done', resolved='2026-11-20',
                                   links=[real_link('DLV-I1', DLV_INITIATIVE, inward=True, status='In Progress')])
        head = real_cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-10', status='In Progress',
                                 links=[real_link('LEG-E1', LEG_EPIC, status='Done')])
        search = CohortSearch((r'issuetype = Epic AND', [legacy]),
                              (r'issuetype = 10002 AND parent is not EMPTY', [leaf('DLV-11', 'DLV-I1')]),
                              (r'issuetype = 10001', [head]))
        data = self.created(search, start='2026Q4', end='2027Q1')
        rows = self.rows(data)
        self.assertEqual(sorted(rows), ['DLV-I1', 'LEG-E1'])
        self.assertEqual(rows['DLV-I1']['lineage'], rows['LEG-E1']['lineage'])
        lineage = rows['DLV-I1']['lineage']
        self.assertEqual((lineage['id'], lineage['startDate'], lineage['endDate'], lineage['status']),
                         ('DLV-I1,LEG-E1', '2026-10-05', None, 'open'))
        self.assertEqual(lineage['leadTimeDays'], (date.today() - date(2026, 10, 5)).days)
        self.assertEqual(data['meta']['lineage']['valid'], 1)
        self.assertEqual(search.counterpart_calls(), [])

    def test_leaf_link_alone_cannot_join_the_parents(self):
        # The Legacy Story <-> DELIVERY Epic link sits on the leaves; the parents carry no link of their own.
        legacy = real_cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', status='Done', resolved='2026-11-20')
        stray = real_cohort_issue('LEG-E2', LEG_EPIC, created='2026-10-06', status='To Do',
                                  links=[real_link('DLV-10', DLV_EPIC, inward=True)])
        search = legacy_created(legacy, stray)
        data = self.created(search)
        self.assertTrue(all('lineage' not in row for row in data['issues']))
        self.assertEqual((data['meta']['lineage']['valid'], data['meta']['lineage']['incomplete']), (0, 0))
        self.assertEqual(search.counterpart_calls(), [])


class CohortOtherLinkTypeTests(CohortLineageBase):
    """Task 13: Legacy <-> DELIVERY parent pairs linked only by another type are counted, never combined."""

    def meta(self, *rows, **kwargs):
        search = legacy_created(*rows, **kwargs)
        data = self.created(search)
        return data, data['meta']['lineage'], search

    def test_other_type_pair_counted_listed_and_never_combined(self):
        row = real_cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05',
                                links=[real_link('DLV-I1', DLV_INITIATIVE, link_type=BLOCKS_TYPE)])
        data, lineage, search = self.meta(row, counterparts=[DLV_I1_LATE])
        self.assertEqual((lineage['otherTypeLinked'], lineage['linkTypesSeen']), (1, ['Blocks']))
        self.assertEqual((lineage['valid'], lineage['incomplete']), (0, 0))
        self.assertNotIn('lineage', self.rows(data)['LEG-E1'])
        self.assertEqual(search.counterpart_calls(), [])

    def test_multiple_types_and_both_directions_dedupe_by_unordered_pair(self):
        rows = [real_cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', links=[
                    real_link('DLV-I1', DLV_INITIATIVE, link_type=BLOCKS_TYPE),
                    real_link('DLV-I1', DLV_INITIATIVE, inward=True, link_type=BLOCKS_TYPE),
                    real_link('DLV-I1', DLV_INITIATIVE, inward=True, link_type=CLONERS_TYPE)]),
                real_cohort_issue('LEG-E2', LEG_EPIC, created='2026-10-06', links=[
                    real_link('DLV-I2', DLV_INITIATIVE, link_type=CLONERS_TYPE)])]
        _data, lineage, _search = self.meta(*rows)
        self.assertEqual((lineage['otherTypeLinked'], lineage['linkTypesSeen']), (2, ['Blocks', 'Cloners']))

    def test_dual_link_with_relates_is_subtracted_and_merges(self):
        row = real_cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', status='Killed', resolved='2026-11-20',
                                links=[real_link('DLV-I1', DLV_INITIATIVE, link_type=BLOCKS_TYPE)])
        head = real_cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-10', status='Done', resolved='2027-03-01',
                                 links=[real_link('LEG-E1', LEG_EPIC, status='Killed')])
        # The Blocks link is on the Legacy row, the Relates link only on the head: the pair is linked by Relates.
        row['fields']['issuelinks'].append(real_link('DLV-I1', DLV_INITIATIVE, inward=True))
        data, lineage, _search = self.meta(row, counterparts=[head])
        self.assertEqual((lineage['otherTypeLinked'], lineage['linkTypesSeen'], lineage['valid']), (0, [], 1))
        self.assertEqual(self.rows(data)['LEG-E1']['lineage']['headKey'], 'DLV-I1')

    def test_relates_subtraction_follows_alias_reconciliation(self):
        # The moved head (new key, same id) carries only a Blocks link back; its Relates pair is the aliased one.
        row = real_cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', status='Killed', resolved='2026-11-20',
                                links=[real_link('DLV-I1', DLV_INITIATIVE, inward=True)])
        moved = real_cohort_issue('DLV-I7', DLV_INITIATIVE, created='2027-01-10', status='Done', resolved='2027-03-01',
                                  issue_id='id-DLV-I1', links=[real_link('LEG-E1', LEG_EPIC, link_type=BLOCKS_TYPE)])
        data, lineage, _search = self.meta(row, counterpart_reply=lambda keys: [moved])
        self.assertEqual(self.rows(data)['LEG-E1']['lineage']['headKey'], 'DLV-I7')
        self.assertEqual((lineage['otherTypeLinked'], lineage['linkTypesSeen']), (0, []))

    def test_same_era_level_mismatch_and_pairs_not_touching_rows_never_counted(self):
        row = real_cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05', status='Killed', resolved='2026-11-20', links=[
            real_link('LEG-E5', LEG_EPIC, link_type=BLOCKS_TYPE),
            real_link('DLV-10', DLV_EPIC, link_type=BLOCKS_TYPE),
            real_link('DLV-I1', DLV_INITIATIVE, inward=True)])
        # The read head has a Blocks link to a Legacy Epic that is not a returned row.
        head = real_cohort_issue('DLV-I1', DLV_INITIATIVE, created='2027-01-10', status='Done', resolved='2027-03-01',
                                 links=[real_link('LEG-E1', LEG_EPIC), real_link('LEG-E8', LEG_EPIC, link_type=BLOCKS_TYPE)])
        _data, lineage, search = self.meta(row, counterparts=[head])
        self.assertEqual((lineage['otherTypeLinked'], lineage['linkTypesSeen'], lineage['valid']), (0, [], 1))
        self.assertEqual([counterpart_keys(p['jql']) for p, _ in search.counterpart_calls()], [['DLV-I1']])

    def test_no_other_type_reads_and_absent_when_lineage_is_off(self):
        row = real_cohort_issue('LEG-E1', LEG_EPIC, created='2026-10-05',
                                links=[real_link('DLV-I1', DLV_INITIATIVE, link_type=BLOCKS_TYPE)])
        _data, _lineage, search = self.meta(row)
        self.assertEqual(len(search.calls), 1)
        with patch.dict('os.environ', {'STATS_LINEAGE_LINKS': 'false'}):
            data = self.created(legacy_created(row))
        self.assertNotIn('lineage', data['meta'])
        self.assertNotIn('otherTypeLinked', json.dumps(data))


class CohortLineageNoRequestContextTests(WorkStructureRouteBase):
    """No Flask request and no ``current_jira_get`` stub: the counterpart read goes through the real OAuth wrapper."""

    entries = CohortLineageBase.entries

    def test_lineage_reads_without_request_context_reach_real_auth_wrapper(self):
        LineageTasksBase.seed_lineage(self)
        from backend.auth.jira_auth import AuthConfig
        from backend.auth.context import RequestAuthContext
        import time
        context = RequestAuthContext(
            auth_mode='atlassian_oauth', user_id='user:me-1', stable_subject='me-1', atlassian_account_id='me-1',
            workspace_id='workspace-1', auth_connection_id='connection:me-1', cloud_id='cloud-1',
            site_url='https://cloud-1.example.test', token_version='1', account_status='active', is_admin=False,
            granted_scopes=('read:jira-work', 'read:jira-user'), granted_scopes_verified=True)
        lineage = jira_server.cohort_lineage_scope(self.entries())
        rows, _truncated = jira_server._normalize_cohort_issues(
            [LEG_E1_OPEN_HEAD], None, None, set(), None, [], today=jira_server.date(2027, 6, 1))
        lineage.collect([LEG_E1_OPEN_HEAD], rows)
        payload = {'issues': rows, 'meta': {}}
        reply = Mock(status_code=200, headers={})
        reply.json.return_value = {'issues': [DLV_I1_LATE], 'isLast': True}
        config = AuthConfig(auth_mode='atlassian_oauth', jira_url='https://example.test')
        session_data = {'access_token': 'synthetic-oauth', 'expires_at': time.time() + 3600}
        with patch.object(jira_server, 'current_auth_config', return_value=config), \
                patch.object(jira_server, 'db_oauth_session_data_for_auth_context', return_value=session_data), \
                patch.object(jira_server, 'oauth_session_data_for_auth_context', side_effect=AssertionError('local token store')), \
                patch.object(jira_server, 'build_jira_headers', side_effect=AssertionError('basic headers')), \
                patch.object(jira_server.HTTP_SESSION, 'request', return_value=reply) as transport:
            jira_server.annotate_cohort_lineage(payload, lineage, context=context, team_field_id=None,
                                                ad_hoc_key_set=set(), full_changelog=False)
        self.assertEqual(payload['issues'][0]['lineage']['headKey'], 'DLV-I1')
        self.assertEqual(transport.call_count, 1)
        call = transport.call_args
        self.assertEqual(call.kwargs['headers']['Authorization'], 'Bearer synthetic-oauth')
        self.assertTrue(call.args[1].startswith('https://api.atlassian.com/ex/jira/cloud-1/'))


class UnpromotedCohortTests(WorkStructureRouteBase):
    def test_unpromoted_no_issuelinks_and_byte_identical(self):
        self.stack.enter_context(patch.object(jira_server, 'jira_home_process_cache_enabled', return_value=False))
        self.stack.enter_context(patch.object(jira_server, '_cohort_project_scope', return_value=['LEG']))
        self.stack.enter_context(patch.object(jira_server, 'resolve_team_field_id', return_value='customfield_1'))
        bodies = []
        for switch in ('false', 'true'):
            search = legacy_created(LEG_E1_OPEN_HEAD, counterparts=[DLV_I1_LATE])
            with patch.dict('os.environ', {'STATS_LINEAGE_LINKS': switch}), \
                    patch.object(stats_lineage.LineageRoles, 'from_entries', side_effect=AssertionError('lineage roles')), \
                    patch.object(jira_server, 'jira_search_request', side_effect=search):
                response = self.client.post('/api/stats/epic-cohort', json={
                    'startQuarter': '2026Q4', 'endQuarter': '2026Q4', 'components': ['Comp A']}, headers=self.headers())
            self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
            body = response.get_json()
            body.pop('generatedAt')
            bodies.append(json.dumps(body, sort_keys=True))
            self.assertTrue(all('issuelinks' not in p['fields'] for p, _ in search.calls))
            self.assertEqual(search.counterpart_calls(), [])
            self.assertTrue(all(kwargs == {} for _, kwargs in search.calls))
        self.assertEqual(bodies[0], bodies[1])
        self.assertNotIn('lineage', bodies[1])



# Task 5: the Statistics stats source (D-L5). Legacy Sprint 11 (2026Q4), DELIVERY Sprint 22 (2027Q1).
STATS_SPRINTS = {'11': ('legacy', '2026Q4'), '22': ('delivery', '2027Q1')}
STATS_LEGACY_ROWS = [
    row('LEG-1', LEG_STORY, [relates('DLV-10', DLV_EPIC)], parent='LEG-E1', parent_type=LEG_EPIC),
    row('LEG-2', LEG_STORY, [relates('DLV-10', DLV_EPIC), relates('DLV-11', DLV_EPIC, inward=True)],
        parent='LEG-E1', parent_type=LEG_EPIC),
    row('LEG-7', LEG_STORY, [], parent='LEG-E1', parent_type=LEG_EPIC),
    row('LEG-8', LEG_STORY, [], parent='LEG-E2', parent_type=LEG_EPIC),
]
STATS_DELIVERY_ROWS = [
    row('DLV-10', DLV_EPIC, [relates('LEG-1', LEG_STORY, inward=True), relates('LEG-5', LEG_STORY, status='Killed')],
        parent='DLV-I1', parent_type=DLV_INITIATIVE),
    row('DLV-20', DLV_EPIC, [], parent='DLV-I1', parent_type=DLV_INITIATIVE),
]
STATS_LEGACY_EPICS = LEGACY_EPICS + [
    row('LEG-E2', LEG_EPIC, [relates('DLV-I1', DLV_INITIATIVE), relates('DLV-I2', DLV_INITIATIVE)])]
SHARED_SHAPE = {'id', 'headKey', 'headStatus', 'memberKeys', 'sourceKeys'}


def stats_search():
    return Recorder((r'Sprint in \(11\)', STATS_LEGACY_ROWS), (r'cf\[26\] in \(22\)', STATS_DELIVERY_ROWS),
                    (r'^key in \("LEG-E', STATS_LEGACY_EPICS), (r'^key in \("DLV-I', DELIVERY_EPICS))


def summary_calls(search):
    return [(payload, kwargs) for payload, kwargs in search.calls if payload['jql'].startswith('key in (')]


def main_calls(search):
    return [(payload, kwargs) for payload, kwargs in search.calls if not payload['jql'].startswith('key in (')]


class StatsSourceLineageBase(LineageTasksBase):
    def setUp(self):
        super().setUp()
        # The route fixture's connection site; the runner's JIRA_URL names another one (stale-site check).
        self.stack.enter_context(patch.object(jira_server, 'JIRA_URL', SITE))

        def admit(auth_context, sources, sprint_id, configuration_id=None, quarter=None):
            if sprint_id not in STATS_SPRINTS:  # Catch Up's Sprint, as the base admits it
                return Mock(), {'id': 5, 'name': '2027Q1'}
            configuration, name = STATS_SPRINTS[sprint_id]
            return Mock(configuration_id=configuration), {'id': int(sprint_id), 'name': name}
        self.stack.enter_context(patch.object(work_routes, 'admit_sprint_source', side_effect=admit))
        self.stack.enter_context(patch.object(jira_server, 'load_team_catalog', return_value={}))
        self.stack.enter_context(patch.object(jira_server, 'EXCLUDED_CAPACITY_STATS_SOURCE_CACHE', {}))
        self.stack.enter_context(patch.object(jira_server, 'EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE', {}))

    def source(self, search, sprint_ids=('11', '22'), **extra):
        with patch.object(jira_server, 'jira_search_request', side_effect=search):
            response = self.client.post('/api/stats/excluded-capacity-source', headers=self.headers(), json={
                'groupId': 'dept', 'sprintIds': list(sprint_ids), **extra})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return response.get_json()

    def entries(self):
        from backend.services import work_structure as ws
        return ws.stored_bundle(self.row()[0])['configurations']


class StatsSourceLineageTests(StatsSourceLineageBase):
    def test_stats_source_leaf_lineage_with_head_status_from_stub(self):
        body = self.source(stats_search())
        rows = self.by_key(body['data'])
        # A Legacy Story: its head DELIVERY Epic is known only from the link stub, so its status is the stub's.
        self.assertEqual(rows['LEG-1']['lineage'], {
            'id': 'DLV-10,LEG-1', 'headKey': 'DLV-10', 'headStatus': 'In Progress',
            'memberKeys': ['DLV-10', 'LEG-1'], 'sourceKeys': ['LEG-1']})
        # The DELIVERY Epic is the head: its own status, its Legacy sources from its own links.
        self.assertEqual(rows['DLV-10']['lineage'], {
            'id': 'DLV-10,LEG-1,LEG-5', 'headKey': 'DLV-10', 'headStatus': 'To Do',
            'memberKeys': ['DLV-10', 'LEG-1', 'LEG-5'], 'sourceKeys': ['LEG-1', 'LEG-5']})
        # Ambiguous: nothing merges; the Legacy row carries the held-back marker of Lead Times (Task 4).
        self.assertEqual(rows['LEG-2']['lineage'], {'state': 'ambiguous', 'headKeys': ['DLV-10', 'DLV-11']})
        for key in ('LEG-7', 'LEG-8', 'DLV-20'):
            self.assertNotIn('lineage', rows[key], key)
        self.assertEqual(body['data']['meta']['lineage'], {
            'computed': True, 'leafComputed': True, 'valid': 1, 'ambiguous': 1, 'incomplete': 0,
            'overlapSkipped': 0, 'counterpartPages': 0})
        self.assertEqual(body['data']['meta']['warnings'], [])

    def test_parent_lineage_from_summary_fetch(self):
        search = stats_search()
        rows = self.by_key(self.source(search)['data'])
        legacy_parent = {'id': 'DLV-I1,LEG-E1', 'headKey': 'DLV-I1', 'headStatus': 'In Progress',
                         'memberKeys': ['DLV-I1', 'LEG-E1'], 'sourceKeys': ['LEG-E1']}
        for key in ('LEG-1', 'LEG-2', 'LEG-7'):
            self.assertEqual(rows[key]['epicKey'], 'LEG-E1')
            self.assertEqual(rows[key]['epicLineage'], legacy_parent, key)
        self.assertEqual(rows['LEG-8']['epicLineage'], {'state': 'ambiguous', 'headKeys': ['DLV-I1', 'DLV-I2']})
        for key in ('DLV-10', 'DLV-20'):
            self.assertEqual(rows[key]['epicLineage'], {
                'id': 'DLV-I1,LEG-E1', 'headKey': 'DLV-I1', 'headStatus': 'To Do',
                'memberKeys': ['DLV-I1', 'LEG-E1'], 'sourceKeys': ['LEG-E1']}, key)
        summaries = summary_calls(search)
        self.assertEqual(len(summaries), 2)
        for payload, kwargs in summaries:
            self.assertIn('issuelinks', payload['fields'])
            self.assertIn('issuetype', payload['fields'])
            self.assertIsNotNone(kwargs.get('context'))

    def test_summary_cache_segment_has_both_digests_and_refresh_bypasses_it(self):
        from backend.services import work_structure as ws
        entries = self.entries()
        legacy, delivery = entries
        scope = jira_server.stats_source_lineage_scope(entries)
        self.assertEqual(scope[1], f'lineage:{ws.effective_digest(entries, legacy)}:{ws.effective_digest(entries, delivery)}')
        plain = jira_server.excluded_capacity_epic_summary_cache_key('LEG-E1')
        self.assertEqual(plain, ('excluded-capacity-epic-summary', 'basic', 'LEG-E1'))
        self.assertEqual(jira_server.excluded_capacity_epic_summary_cache_key('LEG-E1', lineage=None), plain)
        self.assertEqual(jira_server.excluded_capacity_epic_summary_cache_key('LEG-E1', lineage=scope[1]),
                         (*plain, scope[1]))
        search = stats_search()
        self.source(search, sprint_ids=('11',))
        jira_server.EXCLUDED_CAPACITY_STATS_SOURCE_CACHE.clear()  # isolate the parent-summary cache
        self.source(search, sprint_ids=('11',))
        self.assertEqual(len(summary_calls(search)), 1)
        self.assertTrue(jira_server.EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE)
        self.assertTrue(all(key[-1] == scope[1] for key in jira_server.EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE))
        refreshed = self.source(search, sprint_ids=('11',), refresh=True)
        self.assertEqual(len(summary_calls(search)), 2)
        self.assertEqual(self.by_key(refreshed['data'])['LEG-1']['epicLineage']['headKey'], 'DLV-I1')

    def test_failed_parent_read_is_not_cached_and_is_counted_incomplete(self):
        class FailsFirstSummaryRead(Recorder):
            failed = False

            def __call__(self, payload, *args, **kwargs):
                if payload['jql'].startswith('key in (') and not self.failed:
                    self.failed = True
                    self.calls.append((payload, kwargs))
                    return jira_response(500, {})
                return super().__call__(payload, *args, **kwargs)

        search = FailsFirstSummaryRead((r'Sprint in \(11\)', STATS_LEGACY_ROWS), (r'cf\[26\] in \(22\)', STATS_DELIVERY_ROWS),
                                       (r'^key in \("LEG-E', STATS_LEGACY_EPICS), (r'^key in \("DLV-I', DELIVERY_EPICS))
        first = self.source(search, sprint_ids=('11',))
        self.assertNotIn('epicLineage', self.by_key(first['data'])['LEG-1'])
        self.assertGreaterEqual(first['data']['meta']['lineage']['incomplete'], 1, 'an unread parent is incomplete, not standalone')
        jira_server.EXCLUDED_CAPACITY_STATS_SOURCE_CACHE.clear()  # only the parent-summary cache may remember the failure
        second = self.source(search, sprint_ids=('11',))
        self.assertEqual(self.by_key(second['data'])['LEG-1']['epicLineage']['headKey'], 'DLV-I1',
                         'the failed read is retried on the next request instead of cached as standalone for an hour')
        self.assertEqual(second['data']['meta']['lineage']['incomplete'], 0)

    def test_stats_source_no_extra_jira_calls(self):
        with_links = stats_search()
        self.source(with_links)
        jira_server.EXCLUDED_CAPACITY_STATS_SOURCE_CACHE.clear()
        jira_server.EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE.clear()
        with patch.object(stats_lineage.LineageRoles, 'from_entries', return_value=None):
            without = stats_search()
            self.source(without)
        self.assertEqual([p['jql'] for p, _ in with_links.calls], [p['jql'] for p, _ in without.calls])
        self.assertEqual(len(main_calls(with_links)), 2)
        for (on, _), (off, _) in zip(with_links.calls, without.calls):
            self.assertEqual(on['fields'], off['fields'] + [f for f in ('issuetype', 'issuelinks') if f not in off['fields']])
            self.assertEqual({k: v for k, v in on.items() if k != 'fields'}, {k: v for k, v in off.items() if k != 'fields'})
        self.assertTrue(all('issuelinks' not in p['fields'] for p, _ in without.calls))

    def test_stats_source_switch_off_matches_no_lineage_roles(self):
        # Promoted with the switch off: the same requests and body as without lineage roles.
        bodies = []
        for variant in ('switch-off', 'no-roles'):
            jira_server.EXCLUDED_CAPACITY_STATS_SOURCE_CACHE.clear()
            jira_server.EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE.clear()
            search = stats_search()
            env = {'STATS_LINEAGE_LINKS': 'false' if variant == 'switch-off' else 'true'}
            with patch.dict('os.environ', env), \
                    patch.object(stats_lineage.LineageRoles, 'from_entries',
                                 **({'return_value': None} if variant == 'no-roles' else {'side_effect': AssertionError('roles')})):
                body = self.source(search)
            body.pop('generatedAt')
            bodies.append((json.dumps(body, sort_keys=True), [p for p, _ in search.calls]))
            self.assertTrue(all('issuelinks' not in p['fields'] for p, _ in search.calls))
            self.assertFalse(any(str(part).startswith('lineage:')
                                 for key in jira_server.EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE for part in key))
        self.assertEqual(bodies[0], bodies[1])
        self.assertNotIn('ineage', bodies[0][0])


class UnpromotedStatsSourceTests(WorkStructureRouteBase):
    def test_stats_source_unpromoted_byte_identical(self):
        self.stack.enter_context(patch.object(jira_server, 'JIRA_URL', SITE))
        self.stack.enter_context(patch.object(jira_server, 'load_team_catalog', return_value={}))
        self.stack.enter_context(patch.object(jira_server, 'EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE', {}))
        self.stack.enter_context(patch.object(jira_server, 'resolve_team_field_id', return_value='customfield_1'))
        self.stack.enter_context(patch.object(jira_server, 'resolve_epic_link_field_id', return_value='customfield_2'))
        self.stack.enter_context(patch.object(jira_server, 'get_sprint_field_id', return_value='customfield_3'))
        self.stack.enter_context(patch.object(jira_server, 'get_story_points_field_id', return_value='customfield_4'))
        self.stack.enter_context(patch.object(jira_server, 'get_project_track_field_id', return_value='customfield_5'))
        bodies = []
        for refresh in (False, True):
            search = Recorder((r'^key in', LEGACY_EPICS), (r'.', [row('LEG-1', LEG_STORY, [relates('DLV-10', DLV_EPIC)],
                                                                      parent='LEG-E1', parent_type=LEG_EPIC)]))
            spy_key = jira_server.excluded_capacity_epic_summary_cache_key
            with patch.object(stats_lineage.LineageRoles, 'from_entries', side_effect=AssertionError('lineage roles')), \
                    patch.object(jira_server, 'jira_search_request', side_effect=search), \
                    patch.object(jira_server, 'excluded_capacity_epic_summary_cache_key', side_effect=spy_key) as keys:
                response = self.client.post('/api/stats/excluded-capacity-source', headers=self.headers(),
                                            json={'sprintIds': ['101'], 'refresh': refresh})
            self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
            body = response.get_json()
            body.pop('generatedAt')
            bodies.append(json.dumps(body, sort_keys=True))
            main = search.calls[0][0]
            self.assertEqual(main['fields'], ['customfield_4', 'parent', 'project', 'customfield_3', 'customfield_2',
                                              'customfield_1', 'status'])
            self.assertTrue(all('issuelinks' not in p['fields'] for p, _ in search.calls))
            self.assertTrue(all(set(call.kwargs) <= {'context', 'configuration'} for call in keys.call_args_list))
            # The parent-summary cache keeps its pre-lineage behaviour: a refresh does not bypass it.
            self.assertEqual(len([p for p, _ in search.calls if p['jql'].startswith('key in')]), 0 if refresh else 1)
        self.assertEqual(bodies[0], bodies[1])
        self.assertNotIn('ineage', bodies[0])
        self.assertNotIn('issuelinks', bodies[0])


class StatsSourceShapeTests(StatsSourceLineageBase):
    def test_raw_issuelinks_not_returned(self):
        body = self.source(stats_search())
        self.assertNotIn('issuelinks', json.dumps(body))
        self.assertNotIn('issuelinks', json.dumps(list(jira_server.EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE.values())))
        self.assertNotIn('issuelinks', json.dumps(list(jira_server.EXCLUDED_CAPACITY_STATS_SOURCE_CACHE.values()),
                                                  default=str))

    def test_shared_shape_matches_cohort_and_tasks(self):
        rows = self.by_key(self.source(stats_search())['data'])
        stats_leaf = rows['LEG-1']['lineage']
        self.assertEqual(set(stats_leaf), SHARED_SHAPE)
        self.assertEqual(set(rows['LEG-1']['epicLineage']), SHARED_SHAPE)
        # Catch Up reads the same issue the same way: the shared keys carry the same values.
        tasks = self.by_key(self.tasks('2026Q4', legacy_search()))
        self.assertEqual({key: tasks['LEG-1']['lineage'][key] for key in SHARED_SHAPE}, stats_leaf)
        # The cohort shape is the same compact shape before its lead-time additions.
        roles = stats_lineage.LineageRoles.from_entries(self.entries())
        group = stats_lineage.issue_lineage_group(STATS_LEGACY_ROWS[0], level='planning', side='legacy', roles=roles)
        self.assertEqual(set(stats_lineage.compact_lineage(group, surface='cohort')), SHARED_SHAPE)
        self.assertEqual(stats_lineage.compact_lineage(group, surface='stats'), stats_leaf)


if __name__ == '__main__':
    import unittest
    unittest.main()

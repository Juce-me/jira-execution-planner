"""Pure Legacy <-> DELIVERY lineage model and its isolation guard (plan EXEC-stats-lineage-migration, Task 1)."""
import ast
import re
import unittest
from copy import deepcopy
from datetime import date
from pathlib import Path

from backend.services import stats_lineage as sl
from backend.services import work_structure as ws
from backend.services.stats_lineage import LineageRoles, group_lineages, lineage_links

REPO_ROOT = Path(__file__).resolve().parents[1]
MODULE = REPO_ROOT / 'backend' / 'services' / 'stats_lineage.py'
CLIENT_FILES = (
    REPO_ROOT / 'frontend' / 'src' / 'stats' / 'statsLineage.js',
    REPO_ROOT / 'frontend' / 'src' / 'eng' / 'RelatedItemsControl.jsx',
)

EPIC = ('10100', 'Epic')
STORY = ('10101', 'Story')
BUG = ('10199', 'Bug')
INITIATIVE = ('20001', 'Initiative')
DLV_EPIC = ('20002', 'Epic')
TYPES = {'LEG': {'parent': EPIC, 'planning': STORY}, 'DLV': {'parent': INITIATIVE, 'planning': DLV_EPIC}}


def entries(mutate=None):
    bundle = ws.capture_virtual_bundle({})
    legacy, delivery = bundle['configurations']
    legacy['scope']['projects'] = [{'key': 'LEG', 'type': 'product'}, {'key': 'LEGB', 'type': 'tech'}]
    delivery['scope']['projects'] = [{'key': 'DLV', 'type': 'other'}]
    delivery['hierarchy'].update(planningIssueTypeId=DLV_EPIC[0], parentIssueTypeId=INITIATIVE[0],
                                 ancestorIssueTypeId='20003')
    if mutate:
        mutate(legacy, delivery)
    return ws.normalize_work_configurations(bundle)['configurations']


def roles(mutate=None):
    return LineageRoles.from_entries(entries(mutate))


def key_project(key):
    return key.rsplit('-', 1)[0]


def ident(key):
    return f'id-{key}'


def stub(key, type_pair, status='In Progress', summary=None, level=None, subtask=None):
    issue_type = {'id': type_pair[0], 'name': type_pair[1]}
    if level is not None:
        issue_type['hierarchyLevel'] = level
    if subtask is not None:
        issue_type['subtask'] = subtask
    return {'id': ident(key), 'key': key, 'fields': {
        'summary': summary or f'Summary {key}', 'status': {'name': status}, 'issuetype': issue_type}}


def link(other, other_type, *, status='In Progress', kind='Relates', inward=False, **extra):
    end = stub(other, other_type, status, **extra)
    return {'type': {'name': kind}, ('inwardIssue' if inward else 'outwardIssue'): end}


def issue(key, type_pair, links=(), status='In Progress', **extra):
    row = stub(key, type_pair, status, **extra)
    row['fields']['project'] = {'key': key_project(key)}
    row['fields']['issuelinks'] = list(links)
    return row


def leg_epic(key, *links, **kw):
    return issue(key, EPIC, links, **kw)


def dlv_init(key, *links, **kw):
    return issue(key, INITIATIVE, links, **kw)


def rel_d(key, **kw):
    return link(key, INITIATIVE, **kw)


def rel_l(key, **kw):
    return link(key, EPIC, **kw)


class LinkTests(unittest.TestCase):
    def test_no_entries_returns_none(self):
        self.assertIsNone(LineageRoles.from_entries(None))
        self.assertIsNone(LineageRoles.from_entries([]))
        self.assertIsNone(LineageRoles.from_entries(entries()[:1]))

    def test_relates_cross_configuration_same_level_is_lineage(self):
        r = roles()
        ends = lineage_links(leg_epic('LEG-1', rel_d('DLV-1', summary='Head')), level='parent', side='legacy', roles=r)
        self.assertEqual([(e.id, e.key, e.status, e.summary) for e in ends],
                         [(ident('DLV-1'), 'DLV-1', 'In Progress', 'Head')])
        back = lineage_links(dlv_init('DLV-1', rel_l('LEG-1', inward=True)), level='parent', side='delivery', roles=r)
        self.assertEqual([e.key for e in back], ['LEG-1'])

    def test_other_link_types_same_project_or_other_level_ignored(self):
        r = roles()
        cases = {
            'blocks': leg_epic('LEG-1', rel_d('DLV-1', kind='Blocks')),
            'same project': leg_epic('LEG-1', rel_l('LEG-2')),
            'story linked to initiative': leg_epic('LEG-1', link('DLV-1', DLV_EPIC)),
            'unrelated project': leg_epic('LEG-1', link('OTH-1', INITIATIVE)),
            'no type on stub': leg_epic('LEG-1', {'type': {'name': 'Relates'},
                                                  'outwardIssue': {'id': 'x', 'key': 'DLV-1', 'fields': {}}}),
            'own type wrong': issue('LEG-1', BUG, [rel_d('DLV-1')]),
        }
        for label, row in cases.items():
            self.assertEqual(lineage_links(row, level='parent', side='legacy', roles=r), [], label)
        wrong_side = lineage_links(leg_epic('LEG-1', rel_d('DLV-1')), level='parent', side='delivery', roles=r)
        self.assertEqual(wrong_side, [])
        self.assertEqual(lineage_links(leg_epic('LEG-1', {'type': {'name': 'relates'}, 'inwardIssue': stub('DLV-1', INITIATIVE)}),
                                       level='parent', side='legacy', roles=r)[0].key, 'DLV-1')

    def test_overlapping_project_skipped_and_counted(self):
        def overlap(legacy, _delivery):
            legacy['scope']['projects'].append({'key': 'DLV', 'type': 'tech'})
        r = roles(overlap)
        self.assertIsNotNone(r)
        self.assertEqual(lineage_links(leg_epic('LEG-1', rel_d('DLV-1')), level='parent', side='legacy', roles=r), [])
        self.assertEqual(lineage_links(dlv_init('DLV-2', rel_l('LEG-2', inward=True)), level='parent', side='delivery', roles=r), [])
        result = group_lineages([leg_epic('LEG-1', rel_d('DLV-1')), dlv_init('DLV-2', rel_l('LEG-2', inward=True))],
                                level='parent', roles=r)
        self.assertEqual((result['valid'], result['ambiguous'], result['incomplete']), ([], [], []))
        self.assertEqual(result['overlap_skipped'], 2)

    def test_parent_matched_by_name_in_compatibility_mode_and_by_id_otherwise(self):
        compat = roles()
        renamed = issue('LEG-1', ('99999', 'Epic'), [rel_d('DLV-1')])
        self.assertEqual(len(lineage_links(renamed, level='parent', side='legacy', roles=compat)), 1)
        lowered = issue('LEG-1', ('99999', 'epic'), [rel_d('DLV-1')])
        self.assertEqual(len(lineage_links(lowered, level='parent', side='legacy', roles=compat)), 1)

        def mapped(legacy, _delivery):
            legacy['legacyHierarchyModes']['parent'] = 'mapped'
            legacy['hierarchy']['parentIssueTypeId'] = '55555'
        by_id = roles(mapped)
        self.assertEqual(lineage_links(renamed, level='parent', side='legacy', roles=by_id), [])
        self.assertEqual(len(lineage_links(issue('LEG-1', ('55555', 'Anything'), [rel_d('DLV-1')]),
                                           level='parent', side='legacy', roles=by_id)), 1)
        wrong_head = issue('LEG-1', EPIC, [link('DLV-1', ('99999', 'Initiative'))])
        self.assertEqual(lineage_links(wrong_head, level='parent', side='legacy', roles=compat), [])

    def test_planning_names_mapped_id_and_unrestricted_with_and_without_hierarchy_level(self):
        def story_to_epic(row_type, **kw):
            return issue('LEG-1', row_type, [link('DLV-1', DLV_EPIC, **kw)])

        named = roles()
        self.assertEqual(len(lineage_links(story_to_epic(STORY), level='planning', side='legacy', roles=named)), 1)
        self.assertEqual(lineage_links(story_to_epic(BUG), level='planning', side='legacy', roles=named), [])

        def mapped(legacy, _delivery):
            legacy['legacyIssueTypeNames'] = None
            legacy['hierarchy']['planningIssueTypeId'] = BUG[0]
        by_id = roles(mapped)
        self.assertEqual(len(lineage_links(story_to_epic(BUG), level='planning', side='legacy', roles=by_id)), 1)
        self.assertEqual(lineage_links(story_to_epic(STORY), level='planning', side='legacy', roles=by_id), [])

        def unrestricted(legacy, _delivery):
            legacy['legacyIssueTypeNames'] = []
        free = roles(unrestricted)
        level0 = issue('LEG-1', ('1', 'Task'), [link('DLV-1', DLV_EPIC)])
        level0['fields']['issuetype'].update(hierarchyLevel=0, subtask=False)
        self.assertEqual(len(lineage_links(level0, level='planning', side='legacy', roles=free)), 1)
        no_level = issue('LEG-1', ('1', 'Task'), [link('DLV-1', DLV_EPIC)])
        self.assertEqual(lineage_links(no_level, level='planning', side='legacy', roles=free), [])
        subtask = deepcopy(level0)
        subtask['fields']['issuetype']['subtask'] = True
        self.assertEqual(lineage_links(subtask, level='planning', side='legacy', roles=free), [])
        epic_level = deepcopy(level0)
        epic_level['fields']['issuetype']['hierarchyLevel'] = 1
        self.assertEqual(lineage_links(epic_level, level='planning', side='legacy', roles=free), [])

    def test_delivery_planning_matches_mapped_type_id_only(self):
        r = roles()
        row = issue('DLV-1', DLV_EPIC, [link('LEG-1', STORY, inward=True)])
        self.assertEqual([e.key for e in lineage_links(row, level='planning', side='delivery', roles=r)], ['LEG-1'])
        other = issue('DLV-1', ('1', 'Epic'), [link('LEG-1', STORY, inward=True)])
        self.assertEqual(lineage_links(other, level='planning', side='delivery', roles=r), [])


class GroupTests(unittest.TestCase):
    def setUp(self):
        self.r = roles()

    def group(self, issues):
        return group_lineages(issues, level='parent', roles=self.r)

    def test_consolidation_two_sources_one_head_valid(self):
        result = self.group([leg_epic('LEG-1', rel_d('DLV-1')), leg_epic('LEG-2', rel_d('DLV-1')),
                             dlv_init('DLV-1', rel_l('LEG-1', inward=True), rel_l('LEG-2', inward=True))])
        self.assertEqual((result['ambiguous'], result['incomplete'], result['overlap_skipped']), ([], [], 0))
        (group,) = result['valid']
        self.assertEqual(group['head_key'], 'DLV-1')
        self.assertEqual(group['source_keys'], ['LEG-1', 'LEG-2'])
        self.assertEqual(group['member_keys'], ['DLV-1', 'LEG-1', 'LEG-2'])
        self.assertEqual(group['id'], 'DLV-1,LEG-1,LEG-2')

    def test_legacy_item_with_two_heads_ambiguous_unmerged(self):
        result = self.group([leg_epic('LEG-1', rel_d('DLV-1'), rel_d('DLV-2'))])
        self.assertEqual(result['valid'], [])
        (group,) = result['ambiguous']
        self.assertEqual(group['state'], 'ambiguous')
        self.assertIsNone(group['head_key'])
        self.assertEqual(group['head_keys'], ['DLV-1', 'DLV-2'])
        self.assertEqual(group['source_keys'], ['LEG-1'])

    def test_ambiguity_via_hop_two_covers_the_whole_component(self):
        result = self.group([
            leg_epic('LEG-1', rel_d('DLV-1')),
            dlv_init('DLV-1', rel_l('LEG-1', inward=True), rel_l('LEG-2', inward=True)),
            leg_epic('LEG-2', rel_d('DLV-1'), rel_d('DLV-2')),
        ])
        self.assertEqual(result['valid'], [])
        (group,) = result['ambiguous']
        self.assertEqual(group['member_keys'], ['DLV-1', 'DLV-2', 'LEG-1', 'LEG-2'])

    def test_unread_member_incomplete(self):
        result = self.group([dlv_init('DLV-1', rel_l('LEG-1', inward=True), rel_l('LEG-2', inward=True)),
                             leg_epic('LEG-1', rel_d('DLV-1'))])
        self.assertEqual((result['valid'], result['ambiguous']), ([], []))
        (group,) = result['incomplete']
        self.assertEqual(group['state'], 'incomplete')
        self.assertEqual(group['unread_keys'], ['LEG-2'])

    def test_unread_head_does_not_make_a_group_incomplete(self):
        result = self.group([leg_epic('LEG-1', rel_d('DLV-1'))])
        self.assertEqual(len(result['valid']), 1)
        self.assertEqual(result['valid'][0]['head_key'], 'DLV-1')

    def test_stray_relates_at_matching_levels_merges_and_exposes_source_keys(self):
        result = self.group([leg_epic('LEG-9', rel_d('DLV-5', summary='Unrelated work', status='Done'))])
        (group,) = result['valid']
        self.assertEqual((group['head_key'], group['source_keys']), ('DLV-5', ['LEG-9']))
        compact = sl.compact_lineage(group, surface='cohort')
        self.assertEqual(compact, {'id': 'DLV-5,LEG-9', 'headKey': 'DLV-5', 'headStatus': 'Done',
                                   'memberKeys': ['DLV-5', 'LEG-9'], 'sourceKeys': ['LEG-9']})

    def test_issues_without_links_or_out_of_scope_form_no_group(self):
        result = self.group([leg_epic('LEG-1'), dlv_init('DLV-1'), issue('OTH-1', EPIC, [rel_d('DLV-1')])])
        self.assertEqual((result['valid'], result['ambiguous'], result['incomplete']), ([], [], []))

    def test_compact_lineage_for_catch_up_adds_state_and_summaries(self):
        ambiguous = sl.issue_lineage_group(leg_epic('LEG-1', rel_d('DLV-1', summary='Head'), rel_d('DLV-2')),
                                           level='parent', side='legacy', roles=self.r)
        compact = sl.compact_lineage(ambiguous, surface='tasks')
        self.assertEqual(compact['state'], 'ambiguous')
        self.assertEqual(compact['headKeys'], ['DLV-1', 'DLV-2'])
        self.assertIsNone(compact['headKey'])
        self.assertEqual(compact['summaries']['DLV-1'], 'Head')
        self.assertIsNone(sl.compact_lineage(self.group([leg_epic('LEG-1', rel_d('DLV-1'), rel_d('DLV-2'))])['ambiguous'][0],
                                             surface='cohort'))
        valid = sl.issue_lineage_group(leg_epic('LEG-1', rel_d('DLV-1', summary='Head')),
                                       level='parent', side='legacy', roles=self.r)
        self.assertEqual(sl.compact_lineage(valid, surface='tasks')['state'], 'valid')

    def test_catch_up_state_comes_from_own_links_only(self):
        # A DELIVERY row sees its Legacy sources as stubs; the unloaded LEG-2 never hides either row.
        head = dlv_init('DLV-1', rel_l('LEG-1', inward=True), rel_l('LEG-2', inward=True))
        group = sl.issue_lineage_group(head, level='parent', side='delivery', roles=self.r)
        compact = sl.compact_lineage(group, surface='tasks')
        self.assertEqual((compact['state'], compact['headKey'], compact['sourceKeys']),
                         ('valid', 'DLV-1', ['LEG-1', 'LEG-2']))
        source = sl.issue_lineage_group(leg_epic('LEG-1', rel_d('DLV-1')), level='parent', side='legacy', roles=self.r)
        self.assertEqual(sl.compact_lineage(source, surface='tasks')['headKey'], 'DLV-1')
        self.assertIsNone(sl.issue_lineage_group(leg_epic('LEG-3'), level='parent', side='legacy', roles=self.r))
        self.assertEqual([g['state'] for g in self.group([head])['incomplete']], ['incomplete'])

    def test_head_read_reported_per_group(self):
        unread = self.group([leg_epic('LEG-1', rel_d('DLV-1'))])['valid'][0]
        self.assertEqual((unread['head_read'], unread['unread_heads']), (False, ['DLV-1']))
        read = self.group([leg_epic('LEG-1', rel_d('DLV-1')), dlv_init('DLV-1', rel_l('LEG-1', inward=True))])['valid'][0]
        self.assertEqual((read['head_read'], read['unread_heads']), (True, []))

    def test_overlap_counts_only_links_that_would_match_and_once_per_pair(self):
        def overlap(legacy, _delivery):
            legacy['scope']['projects'].append({'key': 'DLV', 'type': 'tech'})
        r = roles(overlap)
        both_read = group_lineages([leg_epic('LEG-1', rel_d('DLV-1')),
                                    dlv_init('DLV-1', rel_l('LEG-1', inward=True))], level='parent', roles=r)
        self.assertEqual(both_read['overlap_skipped'], 1)
        # mixed: DELIVERY-project Initiative (overlap) related to a Legacy-only Epic would match; a wrong type would not.
        mixed = group_lineages([leg_epic('LEG-2', rel_d('DLV-2')), leg_epic('LEG-3', link('DLV-3', DLV_EPIC))],
                               level='parent', roles=r)
        self.assertEqual(mixed['overlap_skipped'], 1)
        by_level = [group_lineages([leg_epic('LEG-2', rel_d('DLV-2'))], level=level, roles=r)['overlap_skipped']
                    for level in ('parent', 'planning')]
        self.assertEqual(by_level, [1, 0])
        other = group_lineages([leg_epic('LEG-4', link('DLV-4', INITIATIVE, kind='Blocks'))], level='parent', roles=r)
        self.assertEqual(other['overlap_skipped'], 0)

    def test_stub_and_read_issue_are_one_node_by_upper_cased_key(self):
        no_id = leg_epic('LEG-1', rel_d('DLV-1'))
        no_id.pop('id')
        head = dlv_init('DLV-1', rel_l('LEG-1', inward=True))
        head['id'] = '999'
        (group,) = self.group([no_id, head])['valid']
        self.assertEqual((group['member_keys'], group['head_read']), (['DLV-1', 'LEG-1'], True))
        lower = leg_epic('LEG-1', rel_d('DLV-1'))
        lower['key'] = 'leg-1'
        self.assertEqual(len(self.group([lower, head])['valid'][0]['member_keys']), 2)

    def test_read_issue_status_wins_over_stub_in_either_order(self):
        legacy = leg_epic('LEG-1', rel_d('DLV-1', status='Stale'))
        head = dlv_init('DLV-1', rel_l('LEG-1', inward=True), status='Done')
        for issues in ([legacy, head], [head, legacy]):
            (group,) = self.group(issues)['valid']
            self.assertEqual(group['members']['DLV-1']['status'], 'Done')
            self.assertEqual(sl.compact_lineage(group, surface='cohort')['headStatus'], 'Done')

    def test_planning_level_groups(self):
        story = issue('LEG-1', STORY, [link('DLV-1', DLV_EPIC, status='Done')])
        epic = issue('DLV-1', DLV_EPIC, [link('LEG-1', STORY, inward=True)])
        result = group_lineages([story, epic], level='planning', roles=self.r)
        (group,) = result['valid']
        self.assertEqual((group['head_key'], group['source_keys'], group['head_read']), ('DLV-1', ['LEG-1'], True))
        self.assertEqual(group_lineages([story, epic], level='parent', roles=self.r)['valid'], [])

    def test_ambiguous_outranks_incomplete(self):
        result = self.group([leg_epic('LEG-1', rel_d('DLV-1'), rel_d('DLV-2')),
                             dlv_init('DLV-1', rel_l('LEG-1', inward=True), rel_l('LEG-2', inward=True))])
        self.assertEqual(result['incomplete'], [])
        self.assertEqual(result['ambiguous'][0]['unread_keys'], ['LEG-2'])


# Task 12 (EXEC-statistics-source-fixes-and-era-compatibility): the Jira shape recorded in design F-C.
RELATES_TYPE = {'id': '10003', 'name': 'Relates', 'inward': 'relates to', 'outward': 'relates to'}
BLOCKS_TYPE = {'id': '10000', 'name': 'Blocks', 'inward': 'is blocked by', 'outward': 'blocks'}
CLONERS_TYPE = {'id': '10001', 'name': 'Cloners', 'inward': 'is cloned by', 'outward': 'clones'}
HIERARCHY_LEVELS = {EPIC: 1, STORY: 0, BUG: 0, INITIATIVE: 2, DLV_EPIC: 1}
STATUS_CATEGORIES = {'To Do': ('2', 'new', 'To Do'), 'Done': ('3', 'done', 'Done'), 'Killed': ('3', 'done', 'Done')}


def real_stub(key, type_pair, status='In Progress', planning=False):
    """A link stub as Jira returns it: ``status.statusCategory``, ``priority``, ``issuetype.hierarchyLevel``."""
    category = STATUS_CATEGORIES.get(status, ('4', 'indeterminate', 'In Progress'))
    issue_type = {'id': type_pair[0], 'name': type_pair[1], 'hierarchyLevel': HIERARCHY_LEVELS[type_pair]}
    if planning:
        issue_type['subtask'] = False
    return {'id': ident(key), 'key': key, 'fields': {
        'summary': f'Summary {key}',
        'status': {'id': '1', 'name': status,
                   'statusCategory': dict(zip(('id', 'key', 'name'), category))},
        'priority': {'id': '3', 'name': 'Medium'}, 'issuetype': issue_type}}


def real_link(other, other_type, *, inward=False, link_type=RELATES_TYPE, status='In Progress', planning=False):
    return {'id': f'link-{other}', 'type': dict(link_type),
            ('inwardIssue' if inward else 'outwardIssue'): real_stub(other, other_type, status, planning)}


def real_issue(key, type_pair, links=(), status='In Progress', planning=False):
    row = real_stub(key, type_pair, status, planning)
    row['fields']['project'] = {'key': key_project(key)}
    row['fields']['issuelinks'] = list(links)
    return row


class RealShapeTests(unittest.TestCase):
    def setUp(self):
        self.r = roles()

    def test_real_shape_initiative_outward_and_epic_inward_form_one_valid_group(self):
        head = real_issue('DLV-1', INITIATIVE, [real_link('LEG-1', EPIC)])
        source = real_issue('LEG-1', EPIC, [real_link('DLV-1', INITIATIVE, inward=True)])
        self.assertEqual([e.key for e in lineage_links(head, level='parent', side='delivery', roles=self.r)], ['LEG-1'])
        self.assertEqual([e.key for e in lineage_links(source, level='parent', side='legacy', roles=self.r)], ['DLV-1'])
        result = group_lineages([head, source], level='parent', roles=self.r)
        (group,) = result['valid']
        self.assertEqual((group['head_key'], group['source_keys'], group['head_read']), ('DLV-1', ['LEG-1'], True))

    def test_real_shape_counterpart_without_its_back_link_still_joins(self):
        head = real_issue('DLV-1', INITIATIVE, [real_link('LEG-1', EPIC)])
        source = real_issue('LEG-1', EPIC)
        (group,) = group_lineages([head, source], level='parent', roles=self.r)['valid']
        self.assertEqual((group['head_key'], group['source_keys']), ('DLV-1', ['LEG-1']))

    def test_real_shape_terminal_state_comes_from_status_name(self):
        head = real_issue('DLV-1', INITIATIVE, [real_link('LEG-1', EPIC, status='Killed')], status='To Do')
        (group,) = group_lineages([head], level='parent', roles=self.r)['incomplete']
        self.assertEqual(group['members']['LEG-1']['status'], 'Killed')
        self.assertEqual(group['members']['DLV-1']['status'], 'To Do')

    def test_real_shape_planning_level_legacy_story_stub(self):
        def unrestricted(legacy, _delivery):
            legacy['legacyIssueTypeNames'] = []
        for label, r in (('named', self.r), ('unrestricted', roles(unrestricted))):
            epic = real_issue('DLV-2', DLV_EPIC, [real_link('LEG-5', STORY, inward=True, planning=True)], planning=True)
            self.assertEqual([e.key for e in lineage_links(epic, level='planning', side='delivery', roles=r)], ['LEG-5'], label)

    def test_real_shape_leaf_link_alone_cannot_join_the_parents(self):
        story = real_issue('LEG-5', STORY, [real_link('DLV-2', DLV_EPIC, planning=True)], planning=True)
        epic = real_issue('DLV-2', DLV_EPIC, [real_link('LEG-5', STORY, inward=True, planning=True)], planning=True)
        parents = [real_issue('LEG-1', EPIC), real_issue('DLV-1', INITIATIVE)]
        self.assertEqual(len(group_lineages([story, epic], level='planning', roles=self.r)['valid']), 1)
        result = group_lineages(parents + [story, epic], level='parent', roles=self.r)
        self.assertEqual((result['valid'], result['ambiguous'], result['incomplete']), ([], [], []))

    def test_real_shape_parent_link_open_head_after_legacy_epic_closes(self):
        head = real_issue('DLV-1', INITIATIVE, [real_link('LEG-1', EPIC, status='Done')], status='To Do')
        source = real_issue('LEG-1', EPIC, [real_link('DLV-1', INITIATIVE, inward=True, status='To Do')], status='Done')
        (group,) = group_lineages([head, source], level='parent', roles=self.r)['valid']
        rows = {'DLV-1': row('DLV-1', '2026-11-20', 'To Do'), 'LEG-1': row('LEG-1', '2026-03-02', 'Done', '2026-10-01')}
        result = sl.lineage_summary(group, rows, today=TODAY, period_of=period_of)
        self.assertEqual((result['startDate'], result['status'], result['endDate'], result['leadTimeDays']),
                         ('2026-03-02', 'To Do', None, (TODAY - date(2026, 3, 2)).days))


class OtherLinkTypeTests(unittest.TestCase):
    """Task 13: a Legacy <-> DELIVERY pair at matching levels linked only by another type is reported, never joined."""

    def setUp(self):
        self.r = roles()

    def scan(self, issues, touching=None, r=None):
        return sl.other_type_links(issues, level='parent', roles=r or self.r, touching=touching)

    def test_other_type_pair_counted_with_its_type_name_and_never_grouped(self):
        source = real_issue('LEG-1', EPIC, [real_link('DLV-1', INITIATIVE, link_type=BLOCKS_TYPE)])
        self.assertEqual(self.scan([source]), (1, ['Blocks']))
        self.assertEqual(group_lineages([source], level='parent', roles=self.r)['valid'], [])

    def test_pair_seen_from_both_ends_counts_once(self):
        source = real_issue('LEG-1', EPIC, [real_link('DLV-1', INITIATIVE, link_type=BLOCKS_TYPE)])
        head = real_issue('DLV-1', INITIATIVE, [real_link('LEG-1', EPIC, inward=True, link_type=BLOCKS_TYPE)])
        self.assertEqual(self.scan([source, head]), (1, ['Blocks']))

    def test_multiple_other_types_on_one_pair_count_once_and_list_distinct_names(self):
        source = real_issue('LEG-1', EPIC, [real_link('DLV-1', INITIATIVE, link_type=BLOCKS_TYPE),
                                            real_link('DLV-1', INITIATIVE, inward=True, link_type=CLONERS_TYPE)])
        other = real_issue('LEG-2', EPIC, [real_link('DLV-2', INITIATIVE, link_type=BLOCKS_TYPE)])
        self.assertEqual(self.scan([source, other]), (2, ['Blocks', 'Cloners']))

    def test_pair_with_relates_in_either_direction_is_subtracted(self):
        dual = real_issue('LEG-1', EPIC, [real_link('DLV-1', INITIATIVE, link_type=BLOCKS_TYPE), real_link('DLV-1', INITIATIVE)])
        self.assertEqual(self.scan([dual]), (0, []))
        source = real_issue('LEG-1', EPIC, [real_link('DLV-1', INITIATIVE, link_type=BLOCKS_TYPE)])
        head = real_issue('DLV-1', INITIATIVE, [real_link('LEG-1', EPIC)])
        self.assertEqual(self.scan([source, head]), (0, []))

    def test_same_era_level_mismatch_overlap_and_unknown_projects_never_counted(self):
        cases = {
            'same era': real_issue('LEG-1', EPIC, [real_link('LEG-2', EPIC, link_type=BLOCKS_TYPE)]),
            'same era delivery': real_issue('DLV-1', INITIATIVE, [real_link('DLV-2', INITIATIVE, link_type=BLOCKS_TYPE)]),
            'level mismatch': real_issue('LEG-1', EPIC, [real_link('DLV-2', DLV_EPIC, link_type=BLOCKS_TYPE)]),
            'own level mismatch': real_issue('LEG-5', STORY, [real_link('DLV-1', INITIATIVE, link_type=BLOCKS_TYPE)]),
            'unknown project': real_issue('LEG-1', EPIC, [real_link('OTH-1', INITIATIVE, link_type=BLOCKS_TYPE)]),
            'unknown own project': real_issue('OTH-1', EPIC, [real_link('DLV-1', INITIATIVE, link_type=BLOCKS_TYPE)]),
        }
        for label, issue_row in cases.items():
            self.assertEqual(self.scan([issue_row]), (0, []), label)

        def overlap(legacy, _delivery):
            legacy['scope']['projects'].append({'key': 'DLV', 'type': 'tech'})
        source = real_issue('LEG-1', EPIC, [real_link('DLV-1', INITIATIVE, link_type=BLOCKS_TYPE)])
        self.assertEqual(self.scan([source], r=roles(overlap)), (0, []))

    def test_only_pairs_touching_the_given_rows_are_counted(self):
        source = real_issue('LEG-1', EPIC, [real_link('DLV-1', INITIATIVE, link_type=BLOCKS_TYPE)])
        self.assertEqual(self.scan([source], touching={'LEG-1'}), (1, ['Blocks']))
        self.assertEqual(self.scan([source], touching={'DLV-1'}), (1, ['Blocks']))
        self.assertEqual(self.scan([source], touching={'LEG-9'}), (0, []))

    def test_no_links_gives_zero_and_empty_list(self):
        self.assertEqual(self.scan([real_issue('LEG-1', EPIC), real_issue('DLV-1', INITIATIVE)]), (0, []))
        self.assertEqual(self.scan([]), (0, []))


TODAY = date(2026, 12, 1)


def period_of(day, group_by):
    if group_by == 'month':
        return f'{day.year}-{day.month:02d}'
    return f'{day.year}Q{(day.month - 1) // 3 + 1}'


def row(key, created, status='In Progress', terminal=None, **extra):
    return {'key': key, 'projectKey': key_project(key), 'createdDate': created, 'terminalDate': terminal,
            'status': status, **extra}


class LeadTimeTests(unittest.TestCase):
    def summary(self, head, *legacy):
        r = roles()
        sources = [leg_epic(item['key'], rel_d(head['key'])) for item in legacy]
        group = group_lineages(sources, level='parent', roles=r)['valid'][0]
        rows = {item['key']: item for item in (head, *legacy)}
        return sl.lineage_summary(group, rows, today=TODAY, period_of=period_of)

    def test_start_is_earliest_created(self):
        result = self.summary(row('DLV-1', '2027-01-10', 'Done', '2027-03-01'),
                              row('LEG-1', '2026-02-03', 'Killed', '2026-11-01'),
                              row('LEG-2', '2026-05-09', 'Killed', '2026-11-01'))
        self.assertEqual(result['startDate'], '2026-02-03')

    def test_open_head_open_from_start(self):
        result = self.summary(row('DLV-1', '2026-11-01', 'In Progress'), row('LEG-1', '2026-10-02', 'Done', '2026-11-05'))
        self.assertEqual((result['status'], result['endDate'], result['leadTimeDays']), ('In Progress', None, 60))

    def test_head_done_end_is_later_of_head_and_legacy_done(self):
        later_legacy = self.summary(row('DLV-1', '2026-06-01', 'Done', '2026-08-01'),
                                    row('LEG-1', '2026-01-01', 'Done', '2026-09-01'))
        self.assertEqual((later_legacy['status'], later_legacy['endDate']), ('Done', '2026-09-01'))
        later_head = self.summary(row('DLV-1', '2026-06-01', 'Done', '2026-10-01', terminalDateSource='resolutiondate'),
                                  row('LEG-1', '2026-01-01', 'Done', '2026-09-01'))
        self.assertEqual((later_head['endDate'], later_head['terminalDateSource'], later_head['leadTimeDays']),
                         ('2026-10-01', 'resolutiondate', 273))

    def test_head_killed_legacy_done_is_done_at_legacy_date(self):
        result = self.summary(row('DLV-1', '2026-06-01', 'Killed', '2026-10-01'),
                              row('LEG-1', '2026-01-01', 'Done', '2026-09-01'),
                              row('LEG-2', '2026-02-01', 'Done', '2026-07-01'))
        self.assertEqual((result['status'], result['endDate']), ('Done', '2026-09-01'))
        incomplete = self.summary(row('DLV-1', '2026-06-01', 'Incomplete', '2026-10-01'), row('LEG-1', '2026-01-01', 'Done', '2026-09-01'))
        self.assertEqual(incomplete['status'], 'Done')

    def test_legacy_killed_or_incomplete_continues_in_open_head(self):
        for legacy_status in ('Killed', 'Incomplete'):
            result = self.summary(row('DLV-1', '2026-06-01', 'In Progress'), row('LEG-1', '2026-01-01', legacy_status, '2026-05-01'))
            self.assertEqual((result['status'], result['endDate']), ('In Progress', None), legacy_status)

    def test_head_killed_without_legacy_done_keeps_head_status_and_date(self):
        result = self.summary(row('DLV-1', '2026-06-01', 'Killed', '2026-10-01'), row('LEG-1', '2026-01-01', 'Killed', '2026-05-01'))
        self.assertEqual((result['status'], result['endDate']), ('Killed', '2026-10-01'))

    def test_postponed_head_terminal_for_created_mode(self):
        result = self.summary(row('DLV-1', '2026-06-01', 'Postponed', '2026-10-01'), row('LEG-1', '2026-01-01', 'Killed', '2026-05-01'))
        self.assertEqual((result['status'], result['endDate'], result['leadTimeDays']), ('Postponed', '2026-10-01', 273))

    def test_start_quarter_and_month(self):
        result = self.summary(row('DLV-1', '2027-01-10', 'In Progress'), row('LEG-1', '2026-11-20', 'Killed', '2027-01-05'))
        self.assertEqual((result['startQuarter'], result['startMonth']), ('2026Q4', '2026-11'))

    def test_members_listed_with_row_fields(self):
        result = self.summary(row('DLV-1', '2026-06-01', 'Done', '2026-10-01'),
                              row('LEG-1', '2026-01-01', 'Killed', '2026-05-01', capacityType='ad_hoc', inFetchedSet=False))
        by_key = {m['key']: m for m in result['members']}
        self.assertEqual(by_key['LEG-1'], {'key': 'LEG-1', 'projectKey': 'LEG', 'createdDate': '2026-01-01',
                                           'terminalDate': '2026-05-01', 'status': 'Killed',
                                           'capacityType': 'ad_hoc', 'inFetchedSet': False})
        self.assertTrue(by_key['DLV-1']['inFetchedSet'])
        self.assertNotIn('capacityType', by_key['DLV-1'])

    def test_head_done_without_terminal_date_has_no_end(self):
        result = self.summary(row('DLV-1', '2026-06-01', 'Done', None), row('LEG-1', '2026-01-01', 'Killed', '2026-05-01'))
        self.assertEqual((result['status'], result['endDate'], result['leadTimeDays']), ('Done', None, None))
        with_legacy = self.summary(row('DLV-1', '2026-06-01', 'Done', None), row('LEG-1', '2026-01-01', 'Done', '2026-05-01'))
        self.assertEqual((with_legacy['endDate'], with_legacy['leadTimeDays']), ('2026-05-01', 120))

    def test_missing_head_row_gives_no_summary(self):
        r = roles()
        group = group_lineages([leg_epic('LEG-1', rel_d('DLV-1'))], level='parent', roles=r)['valid'][0]
        self.assertIsNone(sl.lineage_summary(group, {'LEG-1': row('LEG-1', '2026-01-01')}, today=TODAY, period_of=period_of))


FORBIDDEN_CREDENTIAL_TOKENS = ('build_jira_headers', 'HTTPBasicAuth', 'service_integration', 'oauth_session_data',
                               'save_oauth_session', 'oauth_refresh_lock')
TOUCHED_JIRA_SERVER_FUNCTIONS = (
    'admit_work_request', 'fetch_tasks', 'build_tasks_cache_key', 'fetch_epic_details_bulk', 'admit_last_n_request',
    'admit_sprint_id_groups', 'fetch_epic_cohort_data', 'fetch_closed_epic_cohort_data', '_normalize_cohort_issues',
    '_cohort_range_fetch', 'get_epic_cohort_stats', '_build_excluded_capacity_stats_source_fields',
    'build_excluded_capacity_issue_payload', 'fetch_cached_excluded_capacity_epic_summaries',
    'excluded_capacity_epic_summary_cache_key', 'fetch_excluded_capacity_stats_source',
    'cohort_lineage_scope', 'annotate_cohort_lineage', '_read_lineage_counterparts', '_cohort_lineage_groups',
    '_cohort_lineage_shape', 'stats_source_lineage_scope', 'stats_source_lineage', 'stats_source_lineage_meta',
)
ALLOWED_STDLIB = {'__future__', 'collections', 'dataclasses', 'datetime', 're', 'typing'}
ALLOWED_BACKEND = {'backend.services.planning_work', 'backend.services.work_structure'}
JS_IMPORT = re.compile(r'''(?:import\s[^'"]*?from\s*|import\s*\(?\s*|require\(\s*)['"]([^'"]+)['"]''')


class IsolationGuardTests(unittest.TestCase):
    def test_lineage_modules_import_only_allowed_modules(self):
        tree = ast.parse(MODULE.read_text())
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                if node.level:
                    self.fail(f'relative import in {MODULE.name}')
                base = node.module or ''
                names = [f'{base}.{alias.name}' for alias in node.names] if base == 'backend.services' else [base]
            else:
                continue
            for name in names:
                self.assertTrue(name.split('.')[0] in ALLOWED_STDLIB or name in ALLOWED_BACKEND,
                                f'{MODULE.name} imports {name}')
        for path in CLIENT_FILES:
            if not path.exists():
                continue
            for target in JS_IMPORT.findall(path.read_text()):
                if path.name == 'statsLineage.js':
                    ok = target.startswith(('./', '../cohort/', '../eng/engWorkModel')) and (
                        not target.startswith('../') or target.startswith(('../cohort/', '../eng/engWorkModel')))
                else:
                    ok = target.startswith('./') or target.startswith('../ui/') or target.startswith('react')
                    ok = ok or target.startswith('../issues/') or target.startswith('../lib/')
                self.assertTrue(ok, f'{path.name} imports {target}')

    def test_lineage_code_uses_no_basic_or_service_credentials(self):
        segments = {}
        for path in (MODULE, *CLIENT_FILES):
            if path.exists():
                segments[path.name] = path.read_text()
        source = (REPO_ROOT / 'jira_server.py').read_text()
        for node in ast.walk(ast.parse(source)):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in TOUCHED_JIRA_SERVER_FUNCTIONS:
                segments[f'jira_server.{node.name}'] = ast.get_source_segment(source, node)
        for name in TOUCHED_JIRA_SERVER_FUNCTIONS:
            self.assertIn(f'jira_server.{name}', segments, f'{name} not found in jira_server.py')
        for name, text in segments.items():
            for token in FORBIDDEN_CREDENTIAL_TOKENS:
                self.assertNotIn(token, text, f'{name} uses {token}')


if __name__ == '__main__':
    unittest.main()

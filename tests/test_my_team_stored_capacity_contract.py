"""#311 Task 4: the stored Team capacity number as My Team's number-only editor uses it (spec section 8).

My Team makes exactly two calls on the existing routes: `POST .../assignee-capacity/planned/read` with `{teamIds: [team]}` and
`PATCH .../assignee-capacity` with one of two bodies, set `{teamId, changes: [], planned: {value: "5", source: "user"}}` or clear
`{teamId, changes: [], planned: {value: null}}`. These characterization tests pin the route behaviour that contract relies on:
the planned-only first PATCH on an inherited Sprint materializes the earlier document's rows, a `source` beside a null value and
a top-level `planned: null` are rejected, the response keys, and a readback that tells an absent document, an inherited number
and an own document with no number apart. No Jira call is made on any of these paths.
"""
import unittest
from unittest.mock import patch

import jira_server
from tests import test_assignee_capacity_routes as capacity_routes

SET_BODY = {'teamId': 'team-a', 'changes': [], 'planned': {'value': '5', 'source': 'user'}}
CLEAR_BODY = {'teamId': 'team-a', 'changes': [], 'planned': {'value': None}}
RESPONSE_KEYS = {'teamId', 'sprintId', 'revision', 'rows', 'planned', 'inherited', 'capabilities'}


class MyTeamStoredCapacityContractTests(capacity_routes.AssigneeCapacityRouteTests):
    # Reuses the Planning route tests' session, CSRF and auth helpers; `load_tests` below runs only this class's own tests.

    def patch_body(self, body, sprint='18'):
        return self.client.patch(f'/api/eng/sprints/{sprint}/assignee-capacity', json=body, headers=self.headers())

    def read(self, sprint='18', team='team-a'):
        response = self.client.post(f'/api/eng/sprints/{sprint}/assignee-capacity/planned/read', json={'teamIds': [team]},
                                    headers=self.headers())
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return response.get_json()['teams'][0]

    def no_jira(self):
        def forbidden(*_args, **_kwargs):
            raise AssertionError('the stored number never calls Jira')
        return patch.object(jira_server, 'current_jira_request', side_effect=forbidden)

    def test_my_team_set_and_clear_bodies_are_accepted_and_respond_with_the_pinned_keys(self):
        with self.auth(), self.no_jira():
            saved = self.patch_body(SET_BODY)
            self.assertEqual(saved.status_code, 200, saved.get_data(as_text=True))
            self.assertEqual(set(saved.get_json()), RESPONSE_KEYS)
            self.assertEqual(saved.get_json()['planned'], {'value': '5', 'source': 'user'})
            cleared = self.patch_body(CLEAR_BODY)
            self.assertEqual(cleared.status_code, 200, cleared.get_data(as_text=True))
            self.assertEqual(set(cleared.get_json()), RESPONSE_KEYS)
            self.assertIsNone(cleared.get_json()['planned'])

    def test_my_team_null_value_with_a_source_and_top_level_null_are_rejected(self):
        with self.auth(), self.no_jira():
            for body in ({'teamId': 'team-a', 'changes': [], 'planned': {'value': None, 'source': 'user'}},
                         {'teamId': 'team-a', 'changes': [], 'planned': None}):
                with self.subTest(body=body):
                    response = self.patch_body(body)
                    self.assertEqual((response.status_code, response.get_json()), (400, {'error': 'invalid_review_request'}))
            self.assertEqual(self.read()['revision'], 0, 'a rejected body writes nothing')

    def test_my_team_first_planned_only_patch_on_an_inherited_sprint_materializes_the_earlier_rows(self):
        with self.auth(), self.no_jira():
            earlier = self.client.patch('/api/eng/sprints/17/assignee-capacity', headers=self.headers(), json={
                'teamId': 'team-a', 'changes': [{'assigneeKey': 'acct-1', 'displayName': 'Person One', 'capacity': '8'}],
                'planned': {'value': '12', 'source': 'user'}})
            self.assertEqual(earlier.status_code, 200, earlier.get_data(as_text=True))
            before = self.read()
            self.assertEqual((before['revision'], before['planned']), (0, None))
            self.assertEqual(before['inherited']['planned'], {'value': '12', 'source': 'inherited'})
            # A number equal to the inherited one still writes: the source changes from inherited to own.
            saved = self.patch_body({'teamId': 'team-a', 'changes': [], 'planned': {'value': '12', 'source': 'user'}})
            body = saved.get_json()
            self.assertEqual(body['revision'], 1)
            self.assertEqual(body['planned'], {'value': '12', 'source': 'user'})
            self.assertEqual([(row['assigneeKey'], row['capacity']) for row in body['rows']], [('acct-1', '8')],
                             "the earlier document's people and per-person Capacity are copied into the new document")
            after = self.read()
            self.assertEqual((after['revision'], after['planned']), (1, {'value': '12', 'source': 'user'}))

    def test_my_team_readback_tells_absent_inherited_and_own_empty_apart(self):
        with self.auth(), self.no_jira():
            absent = self.read(team='team-z')
            self.assertEqual((absent['revision'], absent['planned'], absent['inherited']), (0, None, None))
            self.client.patch('/api/eng/sprints/17/assignee-capacity', headers=self.headers(),
                              json={'teamId': 'team-a', 'changes': [], 'planned': {'value': '9', 'source': 'user'}})
            inherited = self.read()
            self.assertEqual((inherited['revision'], inherited['planned']), (0, None))
            self.assertEqual(inherited['inherited'], {'fromSprintId': '17', 'planned': {'value': '9', 'source': 'inherited'}})
            self.patch_body(SET_BODY)
            self.patch_body(CLEAR_BODY)
            own_empty = self.read()
            self.assertEqual(own_empty['revision'], 2)
            self.assertIsNone(own_empty['planned'], 'an own document with no number is not an inherited one')


def load_tests(loader, _tests, _pattern):
    names = [name for name in loader.getTestCaseNames(MyTeamStoredCapacityContractTests) if name.startswith('test_my_team_')]
    return unittest.TestSuite(MyTeamStoredCapacityContractTests(name) for name in names)


if __name__ == '__main__':
    unittest.main()

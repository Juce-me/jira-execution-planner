"""Keep My Team's shared ticket and worklog key validator anchored."""

import unittest

from backend.services.my_team import ISSUE_KEY_RE


class MyTeamIssueKeyTests(unittest.TestCase):
    def test_only_whole_ascii_keys_match(self):
        # Even a search must not restart at a later project prefix.
        for key in ('AB-1', 'TEAM_2-103'):
            self.assertIsNotNone(ISSUE_KEY_RE.fullmatch(key))
        for key in ('!AB-1', 'A-1', 'ab-1', 'AB-1\n', 'AB-١', 'AB-1-extra'):
            with self.subTest(key=key):
                self.assertIsNone(ISSUE_KEY_RE.search(key))

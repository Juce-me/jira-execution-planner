"""Exact text and linear running time of the JQL clause helpers."""
import time
import unittest

import jira_server
from backend.services.planning_scope import planning_candidate_intersection_jql, remove_discovery_team_filter


class JqlClauseTests(unittest.TestCase):
    def assert_cases(self, function, cases):
        for jql, expected in cases:
            with self.subTest(jql=jql):
                self.assertEqual(function(jql), expected)

    def test_team_filter_removal(self):
        self.assert_cases(remove_discovery_team_filter, [
            (None, None),
            ('', ''),
            ('project = SYN AND "Team[Team]" in ("a", "b") ORDER BY created', 'project = SYN ORDER BY created'),
            ('project = SYN  and\n"team[team]" IN("a")  AND  type = Bug', 'project = SYN  AND  type = Bug'),
            ('"Team[Team]" = "a" AND project = SYN', 'project = SYN'),
            ('"Team[Team]" in ("a") order by created', 'order by created'),
            ('"Team[Team]" = "a"ORDER BY created', 'ORDER BY created'),
            ('"Team[Team]" = a', ''),
            ('x = 1 AND "Team[Team]" = a AND "Team[Team]" in (b) AND y = 2', 'x = 1 AND y = 2'),
            # Unmatched shapes stay: negation, OR, empty list, no closing parenthesis.
            ('"Team[Team]" != a AND x = 1', '"Team[Team]" != a AND x = 1'),
            ('"Team[Team]" in (a) OR x = 1', '"Team[Team]" in (a) OR x = 1'),
            ('x = 1 AND "Team[Team]" in ()', 'x = 1 AND "Team[Team]" in ()'),
            ('x = 1 AND "Team[Team]" in (a', 'x = 1 AND "Team[Team]" in (a'),
            # A list opened inside an unclosed one still ends at the shared parenthesis.
            ('x = 1 AND "Team[Team]" in ("Team[Team]" in (a) AND y = 2', 'x = 1 AND y = 2'),
            ('x = 1\u00a0AND\u3000"Team[Team]"\tin\n(a)\nORDER BY rank', 'x = 1\nORDER BY rank'),
        ])

    def test_project_filter_removal(self):
        self.assert_cases(jira_server.remove_project_filter_from_jql, [
            (None, None),
            ('type = Bug AND project IN (A, "B C") ORDER BY rank', 'type = Bug ORDER BY rank'),
            ('Project in ("A") AND type = Bug', 'type = Bug'),
            ('type = Bug and project="A B"  ORDER BY rank', 'type = Bug  ORDER BY rank'),
            ('project = "A" ORDER BY rank', 'ORDER BY rank'),
            ('project = "A"', ''),
            ('project = SYN AND type = Bug', 'project = SYN AND type = Bug'),
        ])

    def test_sprint_clause_removal(self):
        self.assert_cases(jira_server.strip_sprint_clause, [
            (None, None),
            ('x = 1 AND Sprint = 101 AND y = 2', 'x = 1 AND y = 2'),
            ('x = 1 and sprint in (1, 2) ORDER BY rank ', 'x = 1 ORDER BY rank '),
            ('x = 1 AND Sprint in openSprints()', 'x = 1 AND Sprint in openSprints()'),
            ('Sprint = 101 AND x = 1', 'Sprint = 101 AND x = 1'),
        ])

    def test_team_id_extraction(self):
        self.assert_cases(jira_server.extract_team_ids_from_jql, [
            (None, []),
            ('x = 1 AND "Team[Team]" in ("a", \'b\', c, ) AND y = 2', ['a', 'b', 'c']),
            ('"team[team]" = "a" AND x = 1', ['a']),
            ('"Team[Team]" = a)', ['a']),
            ('x = 1', []),
        ])

    def test_sprint_label_alternative(self):
        labels = 'labels in ("Q1", "Q1_candidate")'
        self.assert_cases(lambda jql: jira_server.add_sprint_label_alternative_to_jql(jql, 'Q1'), [
            ('Sprint = 101 AND x = 1', f'(Sprint = 101 OR {labels}) AND x = 1'),
            ('x = 1  and  sprint="Q 1" ORDER BY rank', f'x = 1  and  (sprint="Q 1" OR {labels}) ORDER BY rank'),
            ('x = 1 AND Sprint = 1 AND Sprint = 2', f'x = 1 AND (Sprint = 1 OR {labels}) AND Sprint = 2'),
            ('x = 1 OR Sprint = 1', f'x = 1 OR Sprint = 1 AND {labels}'),
            ('x = 1 ORDER BY rank', f'x = 1 AND {labels} ORDER BY rank'),
        ])

    def test_hostile_queries_are_processed_in_linear_time(self):
        # Quadratic scanning needs over ten seconds here; linear scanning needs well under one.
        count = 50_000
        functions = (
            remove_discovery_team_filter, jira_server.remove_project_filter_from_jql,
            jira_server.strip_sprint_clause, jira_server.extract_team_ids_from_jql,
            lambda jql: jira_server.add_sprint_label_alternative_to_jql(jql, 'Q1'),
            lambda jql: planning_candidate_intersection_jql(['1'], jql),
        )
        queries = {
            'whitespace': 'x' + ' ' * count + 'x',
            'top-level words': 'x ' * count * 10,
            'unclosed team lists': 'x' + ' AND "Team[Team]" in (' * count,
            'nested team lists': '"Team[Team]" in (' * count + 'a)' + ' ' * count + 'x',
            'chained team values': '"Team[Team]"=' * count + 'a x',
            'unclosed project lists': 'x' + ' AND project in (' * count,
            'nested project lists': 'project in (' * count + 'a)' + ' ' * count + 'x',
            'unclosed sprint lists': 'x' + ' AND Sprint in (' * count,
            'unclosed sprint quotes': 'x' + ' OR Sprint = "' * count,
        }
        for name, jql in queries.items():
            for index, function in enumerate(functions):
                with self.subTest(query=name, function=index):
                    started = time.process_time()
                    try:
                        function(jql)
                    except ValueError:
                        pass  # The candidate check rejects unbalanced queries.
                    self.assertLess(time.process_time() - started, 5)


if __name__ == '__main__':
    unittest.main()

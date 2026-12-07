"""Read-only GitHub backlog contract; no application or network imports."""
import importlib.util
import io
import json
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/noodle/github_backlog.py"


class NoodleGithubBacklogTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("noodle_github_backlog", SCRIPT)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)

    def test_sync_includes_every_page_and_skips_pull_requests(self):
        pages = [[{"number": 1, "title": "Synthetic issue", "body": "Details",
                   "labels": [{"name": "bug"}], "html_url": "https://example.test/1"},
                  {"number": 2, "title": "A PR", "pull_request": {}}],
                 [{"number": 3, "title": "Second page", "body": None, "labels": []}]]
        with patch.object(self.module, "gh", side_effect=["example/project", json.dumps(pages)]) as gh:
            output = io.StringIO()
            with redirect_stdout(output):
                self.assertEqual(self.module.main(["sync"]), 0)
        rows = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([row["id"] for row in rows], ["1", "3"])
        self.assertEqual(rows[0]["description"], "Details")
        self.assertEqual(rows[0]["tags"], ["bug"])
        self.assertEqual(rows[1]["description"], "")
        self.assertIn("--paginate", gh.call_args.args)
        self.assertIn("--slurp", gh.call_args.args)

    def test_empty_backlog(self):
        with patch.object(self.module, "gh", side_effect=["example/project", "[[]]"]):
            output = io.StringIO()
            with redirect_stdout(output):
                self.assertEqual(self.module.main(["sync"]), 0)
            self.assertEqual(output.getvalue(), "")

    def test_failure_is_not_an_empty_success_or_sensitive_output(self):
        failure = subprocess.CalledProcessError(1, ["gh"], stderr="private diagnostic")
        with patch.object(self.module, "gh", side_effect=failure):
            output, error = io.StringIO(), io.StringIO()
            with redirect_stdout(output), redirect_stderr(error):
                self.assertEqual(self.module.main(["sync"]), 1)
            self.assertEqual(output.getvalue(), "")
            self.assertNotIn("private diagnostic", error.getvalue())

    def test_done_leaves_issue_for_operator_without_remote_write(self):
        with patch.object(self.module, "gh") as gh, redirect_stderr(io.StringIO()):
            self.assertEqual(self.module.main(["done", "42"]), 0)
            gh.assert_not_called()

    def test_add_and_edit_are_explicitly_read_only(self):
        with patch.object(self.module, "gh") as gh, redirect_stderr(io.StringIO()):
            self.assertEqual(self.module.main(["add"]), 2)
            self.assertEqual(self.module.main(["edit", "42"]), 2)
            gh.assert_not_called()


if __name__ == "__main__":
    unittest.main()

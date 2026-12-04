"""Sync this checkout's GitHub Issues to Noodle without remote mutations."""
import json
import subprocess
import sys


def gh(*args):
    return subprocess.run(
        ["gh", *args], check=True, capture_output=True, text=True, timeout=120
    ).stdout.strip()


def main(args):
    if args and args[0] == "done" and len(args) == 2:
        print("Execution finished; close the GitHub issue after approved integration.", file=sys.stderr)
        return 0
    if args != ["sync"]:
        print("GitHub backlog is read-only; create/edit issues through the normal workflow.", file=sys.stderr)
        return 2
    try:
        repo = gh("repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner")
        pages = json.loads(gh(
            "api", "--paginate", "--slurp",
            f"repos/{repo}/issues?state=open&per_page=100",
        ))
        rows = []
        for page in pages:
            for issue in page:
                if "pull_request" in issue:
                    continue
                rows.append({
                    "id": str(issue["number"]),
                    "title": issue["title"],
                    "description": issue.get("body") or "",
                    "status": "open",
                    "tags": [label["name"] for label in issue.get("labels", [])],
                    "url": issue.get("html_url", ""),
                })
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        print("GitHub backlog sync failed; check gh authentication and repository access.", file=sys.stderr)
        return 1
    for row in rows:
        print(json.dumps(row))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

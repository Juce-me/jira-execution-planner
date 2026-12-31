import json
import os
import pathlib
import re
import subprocess
import tempfile
import unittest


ROOT = pathlib.Path(__file__).resolve().parents[1]


class ProjectPackagingTests(unittest.TestCase):
    def test_pyproject_declares_runtime_package_and_python_version(self):
        source = (ROOT / "pyproject.toml").read_text(encoding="utf8")
        self.assertIn('name = "jira-execution-planner"', source)
        self.assertIn('requires-python = ">=3.11"', source)
        self.assertIn('jira-execution-planner = "jira_server:main"', source)

    def test_runtime_pins_match_build_and_verification(self):
        major = (ROOT / ".nvmrc").read_text().strip()
        self.assertEqual(major, "26")
        package = json.loads((ROOT / "package.json").read_text())
        lock = json.loads((ROOT / "package-lock.json").read_text())
        for manifest in (package, lock["packages"][""]):
            self.assertEqual(manifest["engines"]["node"], f"{major}.x")
        dockerfile = (ROOT / "Dockerfile").read_text()
        self.assertIn(f"/node:{major}-bookworm-slim AS frontend-build", dockerfile)
        self.assertIn("/python:3.11-slim AS runtime", dockerfile)
        for name in ("release-latest", "verify-frontend-build"):
            workflow = (ROOT / ".github" / "workflows" / f"{name}.yml").read_text()
            self.assertRegex(workflow, rf"(?m)^ +node-version: {major}$")
        for guard in ("scripts/verify_tests.py", "tests/run_isolated_runtime_tests.py"):
            self.assertIn(rf'fullmatch(r"v{major}\.', (ROOT / guard).read_text())

    def test_source_install_checks_node_and_propagates_npm_failures(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            tools = root / ".venv/bin"
            tools.mkdir(parents=True)
            (root / "frontend/src").mkdir(parents=True)
            for name, body in {
                "python": "exit 0",
                "node": 'echo "$VERSION"',
                "npm": 'echo "npm $*"\nif [ "$1" = ci ]; then exit "$CI_STATUS"; fi\nexit "$BUILD_STATUS"',
            }.items():
                tool = tools / name
                tool.write_text("#!/bin/sh\n" + body + "\n")
                tool.chmod(0o755)
            for version, ci, build, expected in (
                ("v20.20.2", 0, 0, 1),
                ("v26.14.0", 17, 0, 17),
                ("v26.14.0", 0, 23, 23),
                ("v26.14.0", 0, 0, 0),
            ):
                with self.subTest(version=version, ci=ci, build=build):
                    result = subprocess.run(
                        ["bash", ROOT / "scripts/install.sh"], cwd=root, text=True, capture_output=True,
                        env={"PATH": str(tools) + os.pathsep + os.defpath, "VERSION": version,
                             "CI_STATUS": str(ci), "BUILD_STATUS": str(build)},
                    )
                    self.assertEqual(result.returncode, expected, result.stderr)
                    self.assertEqual("Installation complete." in result.stdout, expected == 0)
                    self.assertEqual("npm run build" in result.stdout.splitlines(), expected in (0, 23))

    def test_install_script_uses_requirements_file(self):
        source = (ROOT / "scripts" / "install.sh").read_text(encoding="utf8")
        self.assertIn(".venv/bin/python -m pip install -r requirements.txt", source)
        self.assertIn(".venv/bin/python -m pip install -e .", source)
        self.assertNotIn("pip3 install --user flask flask-cors requests", source)

    def test_makefile_exposes_standard_targets(self):
        source = (ROOT / "Makefile").read_text(encoding="utf8")
        for target in ("install:", "build:", "test:", "test-security:", "verify-fast:", "preflight:", "run:"):
            self.assertIn(target, source)

    def test_startup_preflight_script_exists(self):
        source = (ROOT / "scripts" / "check_startup_preflight.py").read_text(encoding="utf8")
        self.assertIn("run_preflight", source)
        self.assertIn("validate_config_storage_startup", source)
        self.assertIn("key_provider_from_env", source)

    def test_release_workflow_defines_runnable_zip_shape(self):
        source = (ROOT / ".github" / "workflows" / "release-latest.yml").read_text(encoding="utf8")

        for runtime_file in (
            "jira_server.py",
            "jira-dashboard.html",
            "requirements.txt",
            "pyproject.toml",
            ".env.example",
            "INSTALL.md",
            "README.md",
        ):
            self.assertIn(runtime_file, source)

        self.assertIn("cp -R backend planning frontend release-root/", source)
        self.assertIn("rm -rf release-root/frontend/src", source)
        self.assertIn("find release-root/frontend -mindepth 1 -maxdepth 1 ! -name dist", source)
        self.assertIn("cp -R assets release-root/", source)
        self.assertIn("cp -R scripts release-root/", source)

    def test_release_workflow_builds_frontend_before_zip(self):
        source = (ROOT / ".github" / "workflows" / "release-latest.yml").read_text(encoding="utf8")

        build = source.index("npm run build")
        guard = source.index("test -f release-root/frontend/dist/dashboard.js")
        zip_step = source.index("zip -r ../jira-execution-planner-latest.zip")
        self.assertLess(build, guard)
        self.assertLess(guard, zip_step)

    def test_ci_tests_each_merge_once_and_bounds_every_job(self):
        workflows = {
            path.stem: path.read_text(encoding="utf8")
            for path in (ROOT / ".github" / "workflows").glob("*.yml")
        }
        for name, source in workflows.items():
            with self.subTest(workflow=name):
                self.assertEqual(
                    len(re.findall(r"(?m)^    runs-on:", source)),
                    len(re.findall(r"(?m)^    timeout-minutes: \d+$", source)),
                )
                if re.search(r"(?m)^  pull_request:", source):
                    self.assertIn("cancel-in-progress:", source)

        # release-latest is the only full-suite run on main, so it must cover both suites before publishing.
        self.assertNotRegex(workflows["verify-frontend-build"], r"(?m)^  push:")
        release = workflows["release-latest"]
        self.assertRegex(release, r"(?m)^  push:")
        publish = release.index("ncipollo/release-action")
        for command in ("tests/run_isolated_runtime_tests.py", "npm run test:frontend:unit"):
            self.assertLess(release.index(command), publish)

    def test_docs_state_release_zip_is_runnable_package(self):
        readme = (ROOT / "README.md").read_text(encoding="utf8")
        install = (ROOT / "INSTALL.md").read_text(encoding="utf8")

        for source in (readme, install):
            self.assertIn("release zip is the runnable package", source)
            self.assertIn("Editable installs assume the source checkout or extracted release directory is still present", source)

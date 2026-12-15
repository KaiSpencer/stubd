import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
import xml.etree.ElementTree as ET

SCRIPT = Path(__file__).with_name("report.py").resolve()
FIXTURE = """<testsuites time="1.25" name="PRIVATE">
<testsuite file="tests/journeys/demo.test.ts" hostname="PRIVATE">
<testcase name="PRIVATE" time="0.25" line="7"><system-out>PRIVATE</system-out></testcase>
<testcase name="PRIVATE [cli]" classname="PRIVATE" line="8">
<failure message="Daemon exited: Authorization: Bearer PRIVATE">body PRIVATE</failure>
</testcase>
<testcase name="PRIVATE" line="PRIVATE"><skipped message="PRIVATE"/></testcase>
</testsuite>
<testsuite file="/tmp/PRIVATE.sock"><testcase name="PRIVATE" time="PRIVATE">
<error>Timed out waiting for the session socket PRIVATE</error>
</testcase></testsuite></testsuites>"""


class Reporting(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root / "stubd-reports"
        self.summary = self.root / "summary"
        (self.root / "tests/journeys").mkdir(parents=True)
        (self.root / "tests/journeys/demo.test.ts").touch()

    def stage(self, code, reports):
        child = """
from pathlib import Path
import os
root = Path(os.environ["STUBD_JUNIT_DIR"])
for name, xml in reports.items():
    (root / name).mkdir()
    if xml:
        (root / name / "raw.xml").write_text(xml)
"""
        result = subprocess.run(
            [sys.executable, SCRIPT, "tests", sys.executable, "-c",
             f"reports = {reports!r}\n{child}\nraise SystemExit({code})"],
            cwd=self.root, capture_output=True, text=True,
            env={**os.environ, "RUNNER_TEMP": str(self.root),
                 "GITHUB_STEP_SUMMARY": str(self.summary)},
        )
        self.assertEqual(result.returncode, code, result.stderr)
        summary = self.summary.read_text()
        published = "".join(path.read_text() for path in self.out.iterdir())
        self.assertNotIn("PRIVATE", result.stdout + result.stderr + summary + published)
        return summary

    def test_parallel_reports_and_redaction(self):
        summary = self.stage(37, {"contracts-PRIVATE": FIXTURE, "journeys-PRIVATE": FIXTURE})
        self.assertIn("Failed (exit 37)", summary)
        self.assertEqual(summary.count("| 4 | 1 | 2 | 1 | 1.25s |"), 2)
        self.assertIn("demo.test.ts · case 2 at line 8 [cli]", summary)
        self.assertIn("Daemon startup timed out", (self.out / "tests.txt").read_text())
        for label in ("contracts-1", "journeys-2"):
            xml = ET.parse(self.out / f"{label}.xml")
            self.assertEqual(len(xml.findall(".//testcase")), 4)
            self.assertEqual(xml.find(".//failure").get("message"),
                             "Daemon exited before socket readiness")

    def test_incomplete_reports_do_not_replace_status(self):
        summary = self.stage(19, {"source-a": None, "source-b": "<PRIVATE"})
        self.assertEqual(summary.count("JUnit missing or unreadable"), 2)
        self.assertFalse(list(self.out.glob("*.xml")))

    def test_success(self):
        summary = self.stage(0, {"source-a": "<testsuites><testsuite><testcase/></testsuite></testsuites>"})
        self.assertIn("Passed", summary)
        self.assertIn("| 1 | 1 | 0 | 0 |", summary)
        self.assertFalse((self.out / "tests.txt").exists())


if __name__ == "__main__":
    unittest.main()

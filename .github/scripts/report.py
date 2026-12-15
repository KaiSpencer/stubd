"""Run a verification stage. Only reconstructed reports leave the private directory."""
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET


def reason(failure):
    # Never copy error messages, stack traces, stdout or arbitrary XML attributes.
    message = failure.get("message", "") + (failure.text or "")
    for marker, label in (
        ("Daemon exited:", "Daemon exited before socket readiness"),
        ("Timed out waiting for the session socket", "Daemon startup timed out"),
        ("MCP closed before replying", "MCP closed before reply"),
        ("OUTCOME_UNKNOWN", "Lost daemon reply"),
        ("REQUEST_TIMEOUT", "Daemon request timed out"),
        ("TimeoutException", "Effect timeout"),
        ("timed out", "Test timeout"),
        ("expect(", "Assertion failed"),
    ):
        if marker in message:
            return label
    return "Test failed"


def seconds(node):
    value = node.get("time", "")
    return value if re.fullmatch(r"[0-9]{1,8}(?:\.[0-9]{1,12})?", value) else "0"


def sanitize(raw, label, output):
    source = ET.parse(raw).getroot()
    report = ET.Element("testsuites", name=label, time=seconds(source))
    failures = []
    files = {str(path) for path in Path("tests").rglob("*.ts")}
    for suite in source.findall("testsuite"):
        file = suite.get("file")
        if file not in files or not re.fullmatch(r"tests/(?:[\w-]+/)*[\w.-]+\.(?:test|spec)\.ts", file):
            file = "unknown"
        group = ET.SubElement(report, "testsuite", name=file, file=file, time=seconds(suite))
        for index, case in enumerate(suite.findall("testcase"), 1):
            line = case.get("line", "")
            line = line if re.fullmatch("[0-9]{1,7}", line) else "0"
            target = re.search(r" \[(cli|mcp|js|effect)\]$", case.get("name", ""))
            name = f"case {index} at line {line}" + (target[0] if target else "")
            clean = ET.SubElement(group, "testcase", name=name, classname=f"{label}.{file}",
                                  file=file, line=line, time=seconds(case))
            failure = case.find("failure")
            if failure is None:
                failure = case.find("error")
            if failure is not None:
                detail = reason(failure)
                failures.append(f"{label} · {file} · {name} · {detail}")
                ET.SubElement(clean, "failure", message=detail).text = detail
            elif case.find("skipped") is not None:
                ET.SubElement(clean, "skipped")
        group.attrib.update(counts(group))
    report.attrib.update(counts(report))
    if report.get("tests") == "0":
        raise ValueError("Empty report")
    ET.ElementTree(report).write(output, encoding="utf-8", xml_declaration=True)
    return report.attrib, failures


def counts(node):
    return dict(tests=str(len(node.findall(".//testcase"))),
                failures=str(len(node.findall(".//failure"))),
                skipped=str(len(node.findall(".//skipped"))))


def publish(stage, status, elapsed, raw, out):
    result = "Passed" if status == 0 else f"Failed (exit {status})"
    lines = [f"## {stage} · {result} · {elapsed:.2f}s", ""]
    diagnostics = []
    runs = sorted(raw.iterdir())
    if runs:
        lines += ["| Suite | Total | Passed | Failed | Skipped | Time |",
                  "| --- | ---: | ---: | ---: | ---: | ---: |"]
    for index, run in enumerate(runs, 1):
        suite = run.name.partition("-")[0]
        if suite not in {"source", "contracts", "journeys", "binary", "installed"}:
            suite = "tests"
        label = f"{suite}-{index}"
        try:
            stats, failures = sanitize(run / "raw.xml", label, out / f"{label}.xml")
        except (OSError, ET.ParseError, ValueError):
            diagnostics.append(f"{label} · JUnit missing or unreadable")
            lines.append(f"| {label} | — | — | — | — | — |")
            continue
        diagnostics.extend(failures)
        total, failed, skipped = (int(stats[key]) for key in ("tests", "failures", "skipped"))
        lines.append(f"| {label} | {total} | {total-failed-skipped} | {failed} | {skipped} | {float(stats['time']):.2f}s |")
    if status and not diagnostics:
        diagnostics.append(f"{stage} exited with status {status} outside a reported test case")
    if diagnostics:
        lines += ["", "### Diagnostics", *["- " + item for item in diagnostics[:20]]]
        (out / f"{stage}.txt").write_text("\n".join(diagnostics) + "\n")
    summary = "\n".join(lines) + "\n"
    print(summary)
    if "GITHUB_STEP_SUMMARY" in os.environ:
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as stream:
            stream.write(summary)


def main(stage, command):
    if not re.fullmatch("[a-z-]+", stage):
        raise ValueError("Invalid stage")
    out = Path(os.environ["RUNNER_TEMP"]) / "stubd-reports"
    with tempfile.TemporaryDirectory() as raw:
        start = time.monotonic()
        code = subprocess.run(command, env={**os.environ, "STUBD_JUNIT_DIR": raw}).returncode
        status = code if code >= 0 else 128 - code
        try:
            out.mkdir(exist_ok=True)
            publish(stage, status, time.monotonic() - start, Path(raw), out)
        except OSError:
            print("::warning::Could not write verification report")
        return status


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2:]))

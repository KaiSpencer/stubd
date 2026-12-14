"""CPU inference and real stubd MCP benchmark on GitHub-hosted Linux."""

import json
import os
import statistics
import subprocess
import time
import urllib.request
from pathlib import Path

from trial import trial

base = "http://127.0.0.1:8080"
result = {
    "model": os.environ["MODEL"],
    "arch": os.uname().machine,
    "download_s": int(os.environ["DOWNLOAD"]),
    "trials": [],
}


def start():
    t = time.monotonic()
    server = subprocess.Popen(
        [
            "llama-server",
            "--port",
            "8080",
            "-m",
            "model.gguf",
            "-t",
            "4",
            "-c",
            "8192",
            "-np",
            "1",
            "--alias",
            "benchmark",
            "--jinja",
            "--reasoning",
            "off",
            "--temp",
            "0",
            "--seed",
            "42",
        ]
    )
    for _ in range(600):
        if server.poll() is not None:
            raise RuntimeError("llama-server exited")
        try:
            with urllib.request.urlopen(base + "/health", timeout=1):
                return server, round(time.monotonic() - t, 2)
        except OSError:
            time.sleep(0.2)
    server.kill()
    server.wait()
    raise RuntimeError("server startup timeout")


def stop(server):
    server.terminate()
    server.wait(timeout=10)


server, result["first_start_s"] = start()
stop(server)
server, result["restart_s"] = start()
try:
    request = urllib.request.Request(
        base + "/completion",
        headers={"Content-Type": "application/json"},
        data=json.dumps(
            {
                "prompt": " inventory" * 512,
                "n_predict": 128,
                "ignore_eos": True,
                "temperature": 0,
                "cache_prompt": False,
            }
        ).encode(),
    )
    with urllib.request.urlopen(request, timeout=240) as response:
        result["timings"] = json.load(response)["timings"]
    for i in range(5):
        row = trial()
        print("Trial", i + 1, row, flush=True)
        result["trials"].append(row)
        if row["status"] == "error":
            break
    result["peak_server_mib"] = (
        int(
            next(
                line.split()[1]
                for line in Path(f"/proc/{server.pid}/status").read_text().splitlines()
                if line.startswith("VmHWM:")
            )
        )
        // 1024
    )
finally:
    stop(server)

trials = result["trials"]
result["passes"] = sum(t["status"] == "pass" for t in trials)
result["median_s"] = statistics.median(t["seconds"] for t in trials)
print("RESULT", json.dumps(result), flush=True)
Path("result.json").write_text(json.dumps(result, indent=2))
with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
    print(f"### {result['model']} on {result['arch']}", file=summary)
    print(
        f"- {result['passes']}/{len(trials)} passed, median {result['median_s']}s",
        file=summary,
    )
    print(
        f"- Prompt {result['timings']['prompt_per_second']:.1f} tok/s, generation {result['timings']['predicted_per_second']:.1f} tok/s",
        file=summary,
    )
    print(
        f"- Download {result['download_s']}s, first start {result['first_start_s']}s, restart {result['restart_s']}s, peak server RSS {result['peak_server_mib']} MiB",
        file=summary,
    )
if any(t["status"] == "error" for t in trials):
    raise SystemExit("OpenCode failed")

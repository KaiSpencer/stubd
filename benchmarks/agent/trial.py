"""Run one isolated OpenCode session against the local llama-server."""

import json
import os
import shutil
import signal
import socket
import subprocess
import tempfile
import time
import urllib.request
import uuid
from pathlib import Path

CLI = [shutil.which("bun"), str(Path("apps/cli/src/main.ts").resolve())]
MODEL = "local/benchmark"
CONFIG = {
    "model": MODEL,
    "small_model": MODEL,
    "enabled_providers": ["local"],
    "autoupdate": False,
    "share": "disabled",
    "provider": {
        "local": {
            "npm": "@ai-sdk/openai-compatible",
            "name": "Local",
            "options": {"baseURL": "http://127.0.0.1:8080/v1", "apiKey": "local"},
            "models": {
                "benchmark": {
                    "name": "benchmark",
                    "tool_call": True,
                    "limit": {"context": 8192, "output": 256},
                }
            },
        }
    },
    "agent": {"build": {"temperature": 0, "steps": 3}},
    "permission": {"*": "deny", "stubd_get": "allow"},
    "mcp": {"stubd": {"type": "local", "command": [*CLI, "mcp"]}},
}


def trial():
    with tempfile.TemporaryDirectory() as home, socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        sock.close()
        session = str(uuid.uuid4())
        env = {
            "HOME": home,
            "PATH": os.environ["PATH"],
            "STUBD_SESSION": session,
            "STUBD_IDLE_MS": "60000",
            "OPENCODE_DISABLE_MODELS_FETCH": "1",
            "OPENCODE_DISABLE_AUTOUPDATE": "1",
            "OPENCODE_DISABLE_DEFAULT_PLUGINS": "1",
        }
        Path(home, "opencode.json").write_text(json.dumps(CONFIG))
        daemon = subprocess.Popen([*CLI, "_daemon", session], env=env, cwd=home)
        try:
            for _ in range(100):
                if Path(f"/tmp/stubd-{os.getuid()}/v2-{session}.sock").exists():
                    break
                time.sleep(0.05)
            else:
                raise RuntimeError("daemon startup failed")
            # Keep the owned daemon alive during a long first prefill.
            subprocess.run(
                [*CLI, "get", ":0/keepalive", "--text", "ready"],
                env=env,
                cwd=home,
                check=True,
                stdout=subprocess.DEVNULL,
                timeout=10,
            )
            prompt = (
                f"Use the stubd MCP tool to mock GET /stock on port {port} "
                'with response body exactly "available" (one word, no quotes or newline). '
                "Leave it running. "
                "After registering it reply only DONE."
            )
            start = time.monotonic()
            proc = subprocess.Popen(
                ["opencode", "run", "--format", "json", prompt],
                cwd=home,
                env=env,
                start_new_session=True,
                stdout=subprocess.PIPE,
                text=True,
            )
            try:
                output, _ = proc.communicate(timeout=240)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()
                return {
                    "status": "timeout",
                    "seconds": round(time.monotonic() - start, 2),
                }
            events = [json.loads(line) for line in output.splitlines()]
            calls = [e["part"] for e in events if e["type"] == "tool_use"]
            matches = []
            for call in calls:
                args = call["state"].get("input", {})
                matches.append(
                    {
                        "port": args.get("port") == port,
                        "path": args.get("path") == "/stock",
                        "text": args.get("text") == "available",
                    }
                )
            errors = [e for e in events if e["type"] == "error"]
            if errors or proc.returncode:
                print("OpenCode error", errors[:1], proc.returncode, flush=True)
                status = "error"
            elif any(
                c["tool"] == "stubd_get" and c["state"]["status"] == "completed"
                for c in calls
            ):
                try:
                    with urllib.request.urlopen(
                        f"http://127.0.0.1:{port}/stock", timeout=3
                    ) as r:
                        status = (
                            "pass"
                            if r.status == 200 and r.read() == b"available"
                            else "wrong response"
                        )
                except OSError:
                    status = "no response"
            else:
                status = "no successful call"
            return {
                "status": status,
                "seconds": round(time.monotonic() - start, 2),
                "calls": len(calls),
                "matches": matches,
            }
        finally:
            daemon.terminate()
            daemon.wait(timeout=5)


if __name__ == "__main__":
    print(trial())

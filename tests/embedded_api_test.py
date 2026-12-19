"""Exercise the embedded native API from a release archive, with owned PTYs only."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import platform
import signal
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request

root = Path(__file__).resolve().parents[1]
arch = "arm64" if platform.machine() in ("arm64", "aarch64") else "x86_64"
binary = Path(os.environ["ORMOS_TEST_CLI_BINARY"])
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
with tempfile.TemporaryDirectory(prefix="ormos-native-smoke-") as directory:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    child = subprocess.Popen([str(binary), "ui", "--port", str(port)],
                             env={**os.environ, "HOME": directory, "SHELL": "/bin/sh"},
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    def request(path, body=None):
        raw = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(origin + path, data=raw,
                                     headers={"Origin": origin, "Content-Type": "application/json"})
        with opener.open(req, timeout=5) as response:
            return json.load(response)
    try:
        deadline = time.monotonic() + 15
        while True:
            try:
                report = request("/api/system")
                break
            except (OSError, urllib.error.URLError):
                assert child.poll() is None, "embedded API exited before readiness"
                assert time.monotonic() < deadline, "embedded API readiness timed out"
                time.sleep(0.05)
        assert report["v"] == 1 and report["terminals"] == 0
        assert request("/api/terminals")["sharedTabs"]
        with ThreadPoolExecutor(max_workers=2) as pool:
            opened, other = pool.map(lambda _: request("/api/action", {"action": "open", "ifEmpty": True}), range(2))
        assert opened["id"] == other["id"] and opened["number"] == 1
        assert opened["id"].startswith("t_")
        rows = request("/api/terminals")["terminals"]
        assert len(rows) == 1 and rows[0]["alive"]
        rename = {"id": opened["id"], "label": "From phone", "ifUnset": True}
        assert request("/api/terminal-label", rename)["label"] == "From phone"
        rename["label"] = "Stale name"
        assert request("/api/terminal-label", rename)["label"] == "From phone"
        assert request("/api/terminal-label", {"id": opened["id"], "label": "Desktop"})["label"] == "Desktop"
        assert request("/api/terminals")["terminals"][0]["label"] == "Desktop"
        for label in [" ", "x" * 25, "one\ntwo", "😀" * 13]:
            try:
                request("/api/terminal-label", {"id": opened["id"], "label": label})
                raise AssertionError("invalid label accepted")
            except urllib.error.HTTPError as error:
                assert error.code == 400
        assert request("/api/terminals")["sharedPreviews"]
        assert request("/api/terminals")["terminals"][0]["preview"] is None
        address = {"id": opened["id"], "port": 3000, "path": "/start?q=1#top", "ifUnset": True}
        assert request("/api/terminal-preview", address)["preview"] == {"port": 3000, "path": "/start?q=1#top"}
        address["port"] = 5173
        assert request("/api/terminal-preview", address)["preview"]["port"] == 3000
        assert request("/api/terminal-preview", {"id": opened["id"], "port": 5173, "path": "/"})["preview"] == {"port": 5173, "path": "/"}
        assert request("/api/terminals")["terminals"][0]["preview"] == {"port": 5173, "path": "/"}
        for port, path in [(0, "/"), (70000, "/"), (3000, "about"), (3000, "//other.test/"), (3000, "/a\\b"), (3000, "/" + "a" * 2048)]:
            try:
                request("/api/terminal-preview", {"id": opened["id"], "port": port, "path": path})
                raise AssertionError("invalid preview address accepted")
            except urllib.error.HTTPError as error:
                assert error.code == 400
        try:
            request("/api/terminal-preview", {"id": "t_missing", "port": 3000, "path": "/"})
            raise AssertionError("preview accepted for a missing terminal")
        except urllib.error.HTTPError as error:
            assert error.code == 404
        killed = request("/api/action", {"action": "kill", "id": opened["id"]})
        assert killed["alive"] is False
        assert request("/api/terminal/" + opened["id"] + "/output")["v"] == 1
    finally:
        if child.poll() is None:
            child.send_signal(signal.SIGTERM)
        child.wait(timeout=10)
    assert child.returncode == 0
print("embedded Rust API: listener, real PTY, scoped kill, and shutdown passed")

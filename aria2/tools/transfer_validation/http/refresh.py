#!/usr/bin/env python3

from __future__ import annotations

import hashlib
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from core.engine import EngineProcess
from core.report import run_validation
from core.runtime import RunDirectory, sha256


def validate(run: RunDirectory, engine_path: Path | None) -> dict[str, object]:
    chunk = 64 * 1024
    payload = bytes(range(256)) * 32768
    expired = threading.Event()
    allow_bulk = threading.Event()
    changed = threading.Event()
    resumed_offsets: list[int] = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args: object) -> None:
            pass

        def do_GET(self) -> None:
            if self.path in ("/expired", "/fresh"):
                if self.path == "/expired" and expired.is_set():
                    self.send_error(403)
                    return
                if self.path == "/fresh" and self.headers.get("X-Refresh-Token") != "current":
                    self.send_error(403)
                    return
                self.send_response(302)
                self.send_header("Location", "/asset")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return

            match = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
            if not match:
                self.send_error(400)
                return
            first = int(match[1])
            last = int(match[2]) if match[2] else len(payload) - 1
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {first}-{last}/{len(payload)}")
            self.send_header("Content-Length", str(last - first + 1))
            self.send_header("ETag", '"different"' if changed.is_set() else '"asset-v1"')
            self.end_headers()
            if first:
                resumed_offsets.append(first)
            try:
                for offset in range(first, last + 1, chunk):
                    self.wfile.write(payload[offset:min(offset + chunk, last + 1)])
                    if not allow_bulk.is_set():
                        time.sleep(0.035)
            except (BrokenPipeError, ConnectionResetError):
                return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    engine = EngineProcess(run, "refresh", engine_path)
    session = engine.root / "aria2.session"
    session.touch()
    options = [f"--save-session={session}", f"--input-file={session}"]
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        engine.start(options)
        gid = engine.add_uri(base + "/expired", {
            "split": "1", "max-tries": "1", "out": "asset.bin",
            "incomplete-suffix": ".partial",
        })
        for _ in range(200):
            progress = engine.rpc.call("aria2.tellStatus", [gid])
            if int(progress["completedLength"]) >= chunk * 2:
                break
            time.sleep(0.025)
        else:
            raise RuntimeError("The fixture did not write a partial download")
        engine.rpc.call("aria2.forcePause", [gid])
        paused = engine.rpc.wait_status(gid, "paused")
        before = int(paused["completedLength"])
        assert 0 < before < len(payload)
        partial = engine.download_dir / "asset.bin.partial"
        original = sha256(partial)
        expired.set()
        # Equivalent length and ETag from another resource are insufficient.
        assert engine.rpc.call("aria2.refreshUri", [gid, base + "/other"]) is False
        assert sha256(partial) == original
        assert engine.rpc.call("aria2.refreshUri", [gid, base + "/fresh"]) is False
        assert engine.rpc.call(
            "aria2.refreshUri", [gid, base + "/fresh", "X-Refresh-Token: current"]
        ) is True
        engine.rpc.wait_status(gid, "paused")
        # Restart after verification, then reject a server that changed since probing.
        engine.stop()
        engine.start(options)
        restored = engine.rpc.wait_status(gid, "paused")
        assert int(restored["completedLength"]) == before
        assert sha256(partial) == original
        changed.set()
        engine.rpc.call("aria2.unpause", [gid])
        rejected = engine.rpc.wait_status(gid, "error")
        assert int(rejected["completedLength"]) == before, rejected
        assert sha256(partial) == original, "Revalidation changed the partial file"
        changed.clear()
        allow_bulk.set()
        separate = engine.add_uri(base + "/other", {
            "out": "asset.bin",
            "incomplete-suffix": ".partial",
            "reuse-partial-file": "false",
        })
        separate_status = engine.rpc.wait_complete(separate)
        separate_path = Path(separate_status["files"][0]["path"])
        assert separate_path != engine.download_dir / "asset.bin"
        assert sha256(partial) == original
        assert engine.rpc.call("aria2.refreshUri", [gid, base + "/fresh"]) is True
        engine.rpc.wait_complete(gid)
        expected = hashlib.sha256(payload).hexdigest()
        assert sha256(engine.download_dir / "asset.bin") == expected
        assert before in resumed_offsets
        return {"resumedBytes": before, "sha256": expected}
    finally:
        engine.stop()
        server.shutdown()
        thread.join()
        server.server_close()


if __name__ == "__main__":
    raise SystemExit(run_validation("refresh", validate))

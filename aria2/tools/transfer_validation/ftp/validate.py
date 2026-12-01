#!/usr/bin/env python3

from __future__ import annotations

import hashlib
import ipaddress
import logging
import sys
import threading
import time
from contextlib import ExitStack, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from pyftpdlib.authorizers import DummyAuthorizer
from pyftpdlib.handlers import FTPHandler, TLS_FTPHandler
from pyftpdlib.ioloop import IOLoop
from pyftpdlib.log import config_logging
from pyftpdlib.servers import FTPServer

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from core.engine import EngineProcess
from core.report import run_validation
from core.runtime import RunDirectory, sha256


def certificate(directory: Path) -> tuple[Path, Path]:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "FTP fixture")])
    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(hours=1))
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .add_extension(
            x509.SubjectAlternativeName([x509.IPAddress(ipaddress.IPv4Address("127.0.0.1"))]),
            critical=False,
        )
        .sign(key, hashes.SHA256())
    )
    cert_path = directory / "certificate.pem"
    key_path = directory / "key.pem"
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    key_path.write_bytes(key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ))
    return cert_path, key_path


@contextmanager
def serve(handler: type[FTPHandler]):
    server = FTPServer(("127.0.0.1", 0), handler, ioloop=IOLoop())
    stop = threading.Event()

    def run():
        while not stop.is_set():
            server.serve_forever(timeout=0.05, blocking=False, handle_exit=False)

    thread = threading.Thread(target=run)
    thread.start()
    try:
        yield server.socket.getsockname()[1]
    finally:
        stop.set()
        thread.join()
        server.close_all()


def pause_after_progress(engine: EngineProcess, gid: str, size: int) -> int:
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        current = engine.rpc.call("aria2.tellStatus", [gid])
        assert current["status"] != "error", current.get("errorMessage")
        if int(current["completedLength"]) >= 64 * 1024:
            break
        time.sleep(0.05)
    else:
        raise RuntimeError("The FTP fixture did not write a partial download")
    engine.rpc.call("aria2.forcePause", [gid])
    paused = engine.rpc.wait_status(gid, "paused")
    offset = int(paused["completedLength"])
    assert 0 < offset < size
    return offset


def validate(run: RunDirectory, engine_path: Path | None) -> dict[str, object]:
    config_logging(level=logging.WARNING)
    payload = bytes(range(256)) * 32768
    (run.fixtures / "payload.bin").write_bytes(payload)
    (run.fixtures / "empty.bin").touch()
    expected = hashlib.sha256(payload).hexdigest()
    cert, key = certificate(run.state)
    authorizer = DummyAuthorizer()
    authorizer.add_anonymous(str(run.fixtures))
    for user in ("test-user", "no-rest"):
        authorizer.add_user(user, "fixture-password", str(run.fixtures), perm="elr")
    offsets: list[int] = []

    class TrackResume:
        def ftp_REST(self, line):
            offsets.append(int(line))
            if self.username == "no-rest":
                self.respond("502 REST is disabled for this fixture user.")
                return
            super().ftp_REST(line)

    class Plain(TrackResume, FTPHandler):
        auth_failed_timeout = 0

    class Explicit(TrackResume, TLS_FTPHandler):
        certfile = str(cert)
        keyfile = str(key)
        tls_control_required = True
        tls_data_required = True

    class Implicit(Explicit):
        def on_connect(self):
            self.secure_connection(self.ssl_context)

    for handler in (Plain, Explicit, Implicit):
        handler.authorizer = authorizer

    engine = EngineProcess(run, "engine", engine_path)
    with ExitStack() as stack:
        plain = f"ftp://127.0.0.1:{stack.enter_context(serve(Plain))}"
        explicit = f"ftpes://127.0.0.1:{stack.enter_context(serve(Explicit))}"
        implicit = f"ftps://127.0.0.1:{stack.enter_context(serve(Implicit))}"
        stack.enter_context(engine)

        def add(base: str, name: str, options: dict[str, str], file="payload.bin"):
            return engine.add_uri(f"{base}/{file}", {
                "out": name,
                "max-tries": "1",
                **options,
            })

        def reject(base: str, name: str, options: dict[str, str], reason: str):
            status = engine.rpc.wait_status(add(base, name, options), "error")
            assert int(status["completedLength"]) == 0, status
            assert reason in status["errorMessage"].lower(), status["errorMessage"]
            assert not (engine.download_dir / name).exists()

        engine.rpc.wait_complete(add(plain, "anonymous.bin", {}))
        assert sha256(engine.download_dir / "anonymous.bin") == expected
        engine.rpc.wait_complete(add(plain, "empty.bin", {}, "empty.bin"))
        assert (engine.download_dir / "empty.bin").stat().st_size == 0
        reject(plain, "bad-password.bin", {
            "ftp-user": "test-user", "ftp-passwd": "wrong-password",
        }, "530")

        credentials = {"ftp-user": "test-user", "ftp-passwd": "fixture-password"}
        result: dict[str, object] = {"sha256": expected}
        for protocol, base in (("ftp", plain), ("ftpes", explicit), ("ftps", implicit)):
            options = {**credentials, "max-download-limit": "128K"}
            if protocol != "ftp":
                reject(base, f"{protocol}-untrusted.bin", {
                    **credentials, "check-certificate": "false",
                }, "certificate")
                reject(base.replace("127.0.0.1", "localhost"), f"{protocol}-wrong-host.bin", {
                    **credentials, "ca-certificate": str(cert),
                }, "certificate")
                options["ca-certificate"] = str(cert)
            if protocol == "ftpes":
                base = base.replace("://", "://test-user:fixture-password@", 1)
                del options["ftp-user"], options["ftp-passwd"]
            name = f"{protocol}-resume.bin"
            gid = add(base, name, options)
            offset = pause_after_progress(engine, gid, len(payload))
            offsets.clear()
            engine.rpc.call("aria2.changeOption", [gid, {"max-download-limit": "0"}])
            engine.rpc.call("aria2.unpause", [gid])
            engine.rpc.wait_complete(gid)
            assert offset in offsets, f"Expected REST {offset}, got {offsets}"
            assert sha256(engine.download_dir / name) == expected
            result[protocol] = offset

        gid = add(plain, "no-rest.bin", {
            "ftp-user": "no-rest", "ftp-passwd": "fixture-password",
            "max-download-limit": "128K", "incomplete-suffix": ".partial",
        })
        offset = pause_after_progress(engine, gid, len(payload))
        partial = engine.download_dir / "no-rest.bin.partial"
        original = sha256(partial)
        engine.rpc.call("aria2.unpause", [gid])
        status = engine.rpc.wait_status(gid, "error")
        assert "refused to resume" in status["errorMessage"], status["errorMessage"]
        assert int(status["completedLength"]) == offset
        assert sha256(partial) == original
        return result


if __name__ == "__main__":
    raise SystemExit(run_validation("ftp", validate))

"""Minimal daemon environment for the historical, disposable shell QA harness."""
import os
from pathlib import Path


def disposable_shell_env(lab, port, origin, *, java=None):
    # The caller owns a fresh TemporaryDirectory; never inherit provider, worker,
    # instance or credential configuration from a real deployment shell.
    lab = Path(lab).resolve(strict=True)
    root = lab / "instances"
    root.mkdir(mode=0o700)
    env = {
        "PATH": os.environ.get("PATH", os.defpath),
        "HOME": str(lab),
        "TMPDIR": str(lab),
        "GOMAXPROCS": "2",
        "PANEL_DATA_DIR": str(lab / "state"),
        "PANEL_INSTANCES_DIR": str(root),
        "PANEL_LISTEN_ADDR": f"127.0.0.1:{port}",
        "PANEL_PUBLIC_ORIGIN": origin,
    }
    if java is not None:
        env["PANEL_JAVA_PATH"] = str(Path(java).resolve(strict=True))
    return env

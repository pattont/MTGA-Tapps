"""Exercise the local test guard without touching a developer's actual lock."""

import os
from pathlib import Path
import subprocess
import sys

import pytest

from scripts import heavy

pytestmark = pytest.mark.skipif(os.name != "posix", reason="POSIX local check runner")
RUNNER = [sys.executable, str(Path(heavy.__file__).resolve())]


@pytest.fixture
def private_home(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.delenv("TAPPS_CHECK_FD", raising=False)
    return tmp_path


def test_competing_worktree_is_blocked_until_exit(private_home):
    other = private_home / "other"
    other.mkdir()
    # Readiness is signalled from the exec'd program with the descriptor inherited.
    holder = subprocess.Popen(
        RUNNER + ["--", sys.executable, "-c", "print('ready', flush=True); input()"],
        cwd=private_home,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    command = RUNNER + ["--", sys.executable, "-c", "raise SystemExit(17)"]
    try:
        assert holder.stdout.readline() == "ready\n"
        blocked = subprocess.run(command, cwd=other, capture_output=True, text=True, timeout=10)
        assert blocked.returncode == 75
        assert f"PID {holder.pid}" in blocked.stderr
    finally:
        holder.communicate("\n", timeout=10)
    assert subprocess.run(command, cwd=other, timeout=10).returncode == 17


def test_wrapped_command_can_reuse_its_own_lock(private_home):
    result = subprocess.run(
        RUNNER + ["--"] + RUNNER + ["--", sys.executable, "-c", "pass"], timeout=10
    )
    assert result.returncode == 0


def test_blocked_loopback_releases_lock(private_home, monkeypatch):
    def denied(*args):
        raise PermissionError("no local sockets")

    monkeypatch.setattr(heavy.socket, "socket", denied)
    monkeypatch.setattr(heavy.os, "nice", lambda delta: 10)
    with pytest.raises(heavy.CheckBlocked) as error:
        heavy.acquire("full", loopback=True)
    assert error.value.code == 77
    with heavy.acquire("next"):
        pass

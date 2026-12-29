"""The overlay process supervisor and its settings/API surface."""

from __future__ import annotations

import json
import os
import stat
from pathlib import Path

import pytest

from mtga_tracker import overlay_launcher, settings_api
from mtga_tracker.overlay_launcher import OverlayManager, load_overlay_enabled, save_overlay_enabled


class FakeProcess:
    def __init__(self, args, **kwargs):
        self.args = args
        self.kwargs = kwargs
        self.returncode = None
        self.terminated = False
        self.killed = False

    def poll(self):
        return self.returncode

    def terminate(self):
        self.terminated = True
        self.returncode = 0

    def kill(self):
        self.killed = True
        self.returncode = -9

    def wait(self, timeout=None):
        return self.returncode


def _fake_binary(tmp_path: Path) -> Path:
    binary = tmp_path / "tapps-overlay"
    binary.write_bytes(b"#!/bin/sh\n")
    binary.chmod(0o644)
    return binary


def test_windows_process_discovery_reads_tasklist_csv(tmp_path, monkeypatch):
    binary = tmp_path / "tapps-overlay.exe"
    calls = []
    no_window = 0x08000000

    class Result:
        stdout = (
            '"tapps-overlay.exe","4321","Console","1","18,240 K"\n'
            '"tapps-overlay.exe","7654","Console","1","18,112 K"\n'
            'INFO: No tasks are running which match the specified criteria.\n'
        )

    def run(args, **kwargs):
        calls.append((args, kwargs))
        return Result()

    monkeypatch.setattr(overlay_launcher.sys, "platform", "win32")
    monkeypatch.setattr(
        overlay_launcher.subprocess,
        "CREATE_NO_WINDOW",
        no_window,
        raising=False,
    )
    monkeypatch.setattr(overlay_launcher.subprocess, "run", run)

    assert overlay_launcher._overlay_process_ids(binary) == [4321, 7654]
    assert calls[0][0] == [
        "tasklist",
        "/FI",
        "IMAGENAME eq tapps-overlay.exe",
        "/FO",
        "CSV",
        "/NH",
    ]
    assert calls[0][1]["creationflags"] == no_window


def test_enabled_flag_round_trips_without_touching_other_sections(tmp_path):
    path = tmp_path / "settings.json"
    path.write_text(json.dumps({"dashboard": {"port": 9000}}), encoding="utf-8")
    # No overlay section yet: on by default.
    assert load_overlay_enabled(path) is True
    save_overlay_enabled(False, path)
    assert load_overlay_enabled(path) is False
    document = json.loads(path.read_text(encoding="utf-8"))
    assert document["dashboard"] == {"port": 9000}
    assert document["overlay"] == {"enabled": False}
    save_overlay_enabled(True, path)
    assert load_overlay_enabled(path) is True


def test_missing_or_broken_settings_mean_the_default_on(tmp_path):
    assert load_overlay_enabled(tmp_path / "missing.json") is True
    broken = tmp_path / "settings.json"
    broken.write_text("{not json", encoding="utf-8")
    assert load_overlay_enabled(broken) is True
    save_overlay_enabled(False, broken)
    assert load_overlay_enabled(broken) is False


def test_manager_starts_with_api_url_and_stops(tmp_path):
    binary = _fake_binary(tmp_path)
    launched = []

    def popen(args, **kwargs):
        process = FakeProcess(args, **kwargs)
        launched.append(process)
        return process

    manager = OverlayManager(binary=binary, settings_path=tmp_path / "settings.json", popen=popen, log_dir=tmp_path / "data")
    manager.configure("http://127.0.0.1:8123")
    assert manager.available
    assert manager.running is False

    status = manager.set_enabled(True)
    assert status["running"] is True
    assert status["enabled"] is True
    assert launched[0].args == [
        str(binary),
        "--log",
        str(tmp_path / "data" / "overlay.log"),
        "--parent-pid",
        str(os.getpid()),
        "--minimized",
        "rail",
        "--panels",
        "both",
        "--api",
        "http://127.0.0.1:8123",
    ]
    assert launched[0].kwargs["cwd"] == str(tmp_path)
    assert (tmp_path / "data" / "overlay-stderr.log").exists()
    assert status["log"] == str(tmp_path / "data" / "overlay.log")
    if os.name != "nt":
        assert stat.S_IMODE(binary.stat().st_mode) & 0o111, "exec bit restored before launch"

    # Starting twice does not spawn twice.
    manager.start()
    assert len(launched) == 1

    status = manager.set_enabled(False)
    assert status["running"] is False
    assert launched[0].terminated
    assert load_overlay_enabled(tmp_path / "settings.json") is False


def test_manager_restarts_when_the_dashboard_url_changes(tmp_path):
    binary = _fake_binary(tmp_path)
    launched = []

    def popen(args, **kwargs):
        process = FakeProcess(args, **kwargs)
        launched.append(process)
        return process

    manager = OverlayManager(binary=binary, settings_path=tmp_path / "settings.json", popen=popen, log_dir=tmp_path)
    manager.configure("http://127.0.0.1:8765")
    manager.set_enabled(True)
    manager.configure("http://127.0.0.1:8766")
    assert len(launched) == 2
    assert launched[0].terminated
    assert launched[1].args[-1] == "http://127.0.0.1:8766"


def test_manager_reports_a_missing_binary(tmp_path, monkeypatch):
    monkeypatch.setattr(overlay_launcher, "overlay_binary_path", lambda: None)
    manager = OverlayManager(settings_path=tmp_path / "settings.json", popen=FakeProcess)
    assert manager.available is False
    status = manager.set_enabled(True)
    assert status["running"] is False
    assert "not included" in status["error"]


def test_send_launches_a_second_instance_with_the_flag(tmp_path, monkeypatch):
    binary = _fake_binary(tmp_path)
    launched = []

    def popen(args, **kwargs):
        process = FakeProcess(args, **kwargs)
        launched.append(process)
        return process

    manager = OverlayManager(binary=binary, settings_path=tmp_path / "settings.json", popen=popen, log_dir=tmp_path)
    assert manager.send("open-settings") is False  # not running yet
    manager.set_enabled(True)
    assert manager.send("open-settings") is True
    assert launched[-1].args == [str(binary), "--open-settings"]
    for request in ("preview", "end-preview"):
        assert manager.send(request)
        assert launched[-1].args == [str(binary), "--" + request]
    assert manager.running is True  # the request never replaces the real process
    with pytest.raises(ValueError):
        manager.send("dance")

    idle_manager = OverlayManager(
        binary=binary,
        settings_path=tmp_path / "idle-settings.json",
        popen=popen,
        log_dir=tmp_path,
        process_finder=lambda _binary: [],
    )
    monkeypatch.setattr(overlay_launcher, "_manager", idle_manager)
    code, body = settings_api.handle_post("/api/settings/overlay", {"request": "open-settings"})
    assert code == 400


def test_refresh_turns_the_setting_off_when_the_overlay_quits_itself(tmp_path):
    binary = _fake_binary(tmp_path)
    processes = []

    def popen(args, **kwargs):
        process = FakeProcess(args, **kwargs)
        processes.append(process)
        return process

    manager = OverlayManager(binary=binary, settings_path=tmp_path / "settings.json", popen=popen, log_dir=tmp_path)
    seen = []
    manager.add_listener(seen.append)
    manager.set_enabled(True)
    assert seen[-1]["running"] is True
    processes[0].returncode = overlay_launcher.USER_QUIT_EXIT_CODE
    # The player picked "Quit overlay" in its flyout.
    status = manager.refresh()
    assert status["running"] is False
    assert status["enabled"] is False
    assert f"exited with code {overlay_launcher.USER_QUIT_EXIT_CODE}" in status["error"]
    assert seen[-1]["running"] is False


def test_refresh_adopts_an_existing_singleton_after_handoff(tmp_path):
    binary = _fake_binary(tmp_path)
    processes = []
    external_pids = []

    def popen(args, **kwargs):
        process = FakeProcess(args, **kwargs)
        processes.append(process)
        return process

    manager = OverlayManager(
        binary=binary,
        settings_path=tmp_path / "settings.json",
        popen=popen,
        log_dir=tmp_path,
        process_finder=lambda _binary: list(external_pids),
    )
    manager.set_enabled(True)
    processes[0].returncode = 0
    external_pids.append(4321)

    status = manager.refresh()

    assert status["running"] is True
    assert status["enabled"] is True
    assert status["error"] is None


def test_crash_does_not_disable_future_overlay_launches(tmp_path):
    binary = _fake_binary(tmp_path)
    processes = []

    def popen(args, **kwargs):
        process = FakeProcess(args, **kwargs)
        processes.append(process)
        return process

    manager = OverlayManager(
        binary=binary,
        settings_path=tmp_path / "settings.json",
        popen=popen,
        log_dir=tmp_path,
        process_finder=lambda _binary: [],
    )
    manager.set_enabled(True)
    processes[0].returncode = 1

    status = manager.refresh()

    assert status["running"] is False
    assert status["enabled"] is True
    assert "exited with code 1" in status["error"]


def test_manager_recognizes_and_stops_external_overlay(tmp_path):
    binary = _fake_binary(tmp_path)
    external_pids = [4321]
    killed = []

    def kill(pid):
        killed.append(pid)
        external_pids.remove(pid)

    handoffs = []

    def popen(args, **kwargs):
        handoffs.append(FakeProcess(args, **kwargs))
        return handoffs[-1]

    manager = OverlayManager(
        binary=binary,
        settings_path=tmp_path / "settings.json",
        popen=popen,
        log_dir=tmp_path,
        process_finder=lambda _binary: list(external_pids),
        process_killer=kill,
    )

    assert manager.set_enabled(True)["running"] is True
    # The existing overlay is reused, not tracked as our child; the one
    # handoff launch tells it to follow this tracker's pid from now on.
    assert manager._process is None
    assert len(handoffs) == 1
    pid_flag = handoffs[0].args.index("--parent-pid")
    assert handoffs[0].args[pid_flag + 1] == str(os.getpid())
    status = manager.set_enabled(False)

    assert killed == [4321]
    assert status["running"] is False
    assert status["enabled"] is False


def test_panels_choice_is_saved_sent_to_a_running_overlay_and_passed_at_launch(tmp_path, monkeypatch):
    """Settings → In-game overlay → Panels: both, the deck panel alone, or the
    opponent panel alone. settings.json owns it; the overlay is told with a
    second launch, and every start carries it."""
    binary = _fake_binary(tmp_path)
    launched = []

    def popen(args, **kwargs):
        process = FakeProcess(args, **kwargs)
        launched.append(process)
        return process

    settings = tmp_path / "settings.json"
    settings.write_text(json.dumps({"overlay": {"enabled": False}, "startup": {"x": 1}}))
    manager = OverlayManager(
        binary=binary,
        settings_path=settings,
        popen=popen,
        log_dir=tmp_path,
        process_finder=lambda _binary: [],
    )
    assert manager.panels == "both" and overlay_launcher.load_overlay_panels(settings) == "both"

    # Not running: saved, nothing launched, other settings untouched.
    status = manager.set_panels("opponent")
    assert status["panels"] == "opponent" and launched == []
    saved = json.loads(settings.read_text())
    assert saved == {"overlay": {"enabled": False, "panels": "opponent"}, "startup": {"x": 1}}

    # The next start carries it.
    manager.set_enabled(True)
    assert launched[0].args[-2:] == ["--panels", "opponent"]

    # Running: the overlay is told at once.
    status = manager.set_panels("deck")
    assert status["panels"] == "deck"
    assert launched[-1].args == [str(binary), "--panels", "deck"]
    assert manager.running is True

    with pytest.raises(ValueError):
        manager.set_panels("neither")
    assert manager.panels == "deck"
    # A hand-edited unknown value reads as the default.
    settings.write_text(json.dumps({"overlay": {"panels": "sideways"}}))
    assert manager.panels == "both"

    monkeypatch.setattr(overlay_launcher, "_manager", manager)
    code, body = settings_api.handle_post("/api/settings/overlay", {"panels": "opponent"})
    assert code == 200 and body["overlay"]["panels"] == "opponent"
    code, body = settings_api.handle_post("/api/settings/overlay", {"panels": "none"})
    assert code == 400


def test_minimized_style_is_saved_sent_to_a_running_overlay_and_passed_at_launch(tmp_path, monkeypatch):
    """Settings → In-game overlay → When minimized: the rails or the bar.
    settings.json owns it; the overlay is told with a second launch, and
    every start carries it beside the Panels choice."""
    binary = _fake_binary(tmp_path)
    launched = []

    def popen(args, **kwargs):
        process = FakeProcess(args, **kwargs)
        launched.append(process)
        return process

    settings = tmp_path / "settings.json"
    settings.write_text(json.dumps({"overlay": {"enabled": False, "panels": "deck"}, "startup": {"x": 1}}))
    manager = OverlayManager(
        binary=binary,
        settings_path=settings,
        popen=popen,
        log_dir=tmp_path,
        process_finder=lambda _binary: [],
    )
    assert manager.minimized == "rail" and overlay_launcher.load_overlay_minimized(settings) == "rail"
    assert overlay_launcher.OVERLAY_MINIMIZED == ("rail", "bar", "minimal")
    assert overlay_launcher.OVERLAY_MINIMIZED_DEFAULT == "rail"

    # Not running: saved, nothing launched, other settings untouched.
    status = manager.set_minimized("bar")
    assert status["minimized"] == "bar" and launched == []
    saved = json.loads(settings.read_text())
    assert saved == {
        "overlay": {"enabled": False, "panels": "deck", "minimized": "bar"},
        "startup": {"x": 1},
    }

    # The next start carries it, with the Panels choice.
    manager.set_enabled(True)
    assert launched[0].args[-4:] == ["--minimized", "bar", "--panels", "deck"]

    # Running: the overlay is told at once.
    status = manager.set_minimized("rail")
    assert status["minimized"] == "rail"
    assert launched[-1].args == [str(binary), "--minimized", "rail"]
    assert manager.running is True

    with pytest.raises(ValueError):
        manager.set_minimized("dock")
    with pytest.raises(ValueError):
        overlay_launcher.save_overlay_minimized("dock", settings)
    assert manager.minimized == "rail"
    # A hand-edited unknown value reads as the default.
    settings.write_text(json.dumps({"overlay": {"minimized": "ribbon"}}))
    assert manager.minimized == "rail"

    monkeypatch.setattr(overlay_launcher, "_manager", manager)
    code, body = settings_api.handle_post("/api/settings/overlay", {"minimized": "bar"})
    assert code == 200 and body["overlay"]["minimized"] == "bar"
    assert body["overlay"]["panels"] == "both"
    code, body = settings_api.handle_post("/api/settings/overlay", {"minimized": "none"})
    assert code == 400


def test_the_minimal_bar_is_a_third_minimized_style(tmp_path, monkeypatch):
    """The black-and-white bar: saved, sent and launched as `minimal`."""
    binary = _fake_binary(tmp_path)
    launched = []

    def popen(args, **kwargs):
        process = FakeProcess(args, **kwargs)
        launched.append(process)
        return process

    settings = tmp_path / "settings.json"
    settings.write_text(json.dumps({"overlay": {"enabled": False, "minimized": "minimal"}}))
    manager = OverlayManager(
        binary=binary,
        settings_path=settings,
        popen=popen,
        log_dir=tmp_path,
        process_finder=lambda _binary: [],
    )
    # A saved "minimal" is read as it is, not as the default.
    assert overlay_launcher.load_overlay_minimized(settings) == "minimal"
    assert manager.minimized == "minimal" and manager.status()["minimized"] == "minimal"

    manager.set_enabled(True)
    assert launched[0].args[-4:] == ["--minimized", "minimal", "--panels", "both"]

    # Running: a change away and back is sent each time.
    assert manager.set_minimized("bar")["minimized"] == "bar"
    assert manager.set_minimized("minimal")["minimized"] == "minimal"
    assert launched[-1].args == [str(binary), "--minimized", "minimal"]
    assert json.loads(settings.read_text())["overlay"]["minimized"] == "minimal"

    monkeypatch.setattr(overlay_launcher, "_manager", manager)
    code, body = settings_api.handle_post("/api/settings/overlay", {"minimized": "rail"})
    assert code == 200 and body["overlay"]["minimized"] == "rail"
    code, body = settings_api.handle_post("/api/settings/overlay", {"minimized": "minimal"})
    assert code == 200 and body["overlay"]["minimized"] == "minimal"
    code, body = settings_api.handle_post("/api/settings/overlay", {"minimized": "tiny"})
    assert code == 400


def test_a_handoff_to_a_running_overlay_carries_the_minimized_style(tmp_path):
    binary = _fake_binary(tmp_path)
    launched = []

    def popen(args, **kwargs):
        process = FakeProcess(args, **kwargs)
        launched.append(process)
        return process

    settings = tmp_path / "settings.json"
    settings.write_text(json.dumps({"overlay": {"minimized": "bar"}}))
    manager = OverlayManager(
        binary=binary,
        settings_path=settings,
        popen=popen,
        log_dir=tmp_path,
        process_finder=lambda _binary: [4321],
    )

    assert manager.start() is True
    assert launched[0].args[-4:] == ["--minimized", "bar", "--panels", "both"]


def test_settings_api_exposes_and_toggles_the_overlay(tmp_path, monkeypatch):
    binary = _fake_binary(tmp_path)
    manager = OverlayManager(binary=binary, settings_path=tmp_path / "settings.json", popen=FakeProcess, log_dir=tmp_path)
    monkeypatch.setattr(overlay_launcher, "_manager", manager)

    code, body = settings_api.handle_post("/api/settings/overlay", {"enabled": True})
    assert code == 200
    assert body["overlay"]["running"] is True
    assert body["overlay"]["enabled"] is True

    code, body = settings_api.handle_post("/api/settings/overlay", {})
    assert code == 400

    code, body = settings_api.handle_post("/api/settings/overlay", {"enabled": False})
    assert code == 200
    assert body["overlay"]["running"] is False

    monkeypatch.setattr(overlay_launcher, "overlay_binary_path", lambda: None)
    manager._binary_override = None
    code, body = settings_api.handle_post("/api/settings/overlay", {"enabled": True})
    assert code == 400
    assert "not included" in body["error"]


def test_overlay_status_in_settings_get(tmp_path, monkeypatch):
    manager = OverlayManager(binary=_fake_binary(tmp_path), settings_path=tmp_path / "settings.json", popen=FakeProcess, log_dir=tmp_path)
    monkeypatch.setattr(overlay_launcher, "_manager", manager)
    code, body = settings_api.handle_get("/api/settings", None)
    assert code == 200
    assert body["overlay"] == {
        "enabled": True,  # on by default until turned off
        "panels": "both",
        "minimized": "rail",
        "available": True,
        "running": False,
        "binary": str(manager.binary),
        "log": str(tmp_path / "overlay.log"),
        "error": None,
    }


def test_settings_remain_available_when_overlay_status_fails(monkeypatch, caplog):
    def broken_refresh(self):
        raise RuntimeError("overlay probe failed")

    monkeypatch.setattr(OverlayManager, "refresh", broken_refresh)
    code, body = settings_api.handle_get("/api/settings", None)

    assert code == 200
    assert {"tracker", "deck_ai", "deck_finder", "platform", "startup"} <= body.keys()
    assert body["platform"] == settings_api._platform_info()
    overlay = body["overlay"]
    for field in ("enabled", "available", "running", "binary", "log"):
        assert overlay[field] is None
    assert "Reload Settings" in overlay["error"]
    assert "overlay probe failed" in caplog.text


@pytest.mark.parametrize("platform", ["darwin", "win32"])
def test_binary_candidates_follow_the_platform(monkeypatch, platform):
    monkeypatch.setattr(overlay_launcher.sys, "platform", platform)
    monkeypatch.delenv(overlay_launcher.BINARY_ENV, raising=False)
    # as_posix(): the host's separator is not what's under test here.
    names = [c.as_posix() for c in overlay_launcher.overlay_binary_candidates()]
    if platform == "darwin":
        assert any(name.endswith("Tapps Overlay.app/Contents/MacOS/tapps-overlay") for name in names)
    else:
        assert any(name.endswith("tapps-overlay.exe") for name in names)
    monkeypatch.setenv(overlay_launcher.BINARY_ENV, "/tmp/custom-overlay")
    assert overlay_launcher.overlay_binary_candidates()[0] == Path("/tmp/custom-overlay")


def test_frozen_mac_build_looks_in_contents_helpers_first(monkeypatch, tmp_path):
    """The macOS bundle carries the overlay as Contents/Helpers/Tapps
    Overlay.app (copied in after PyInstaller, which cannot hold a nested
    .app in its data tree); that is the first place a frozen build looks."""
    monkeypatch.setattr(overlay_launcher.sys, "platform", "darwin")
    monkeypatch.setattr(overlay_launcher.sys, "frozen", True, raising=False)
    monkeypatch.setattr(overlay_launcher.sys, "executable", str(tmp_path / "MTGA Tracker.app" / "Contents" / "MacOS" / "MTGA Tracker"))
    monkeypatch.delenv(overlay_launcher.BINARY_ENV, raising=False)
    first = overlay_launcher.overlay_binary_candidates()[0]
    assert first == tmp_path / "MTGA Tracker.app" / "Contents" / "Helpers" / "Tapps Overlay.app" / "Contents" / "MacOS" / "tapps-overlay"


def test_windows_app_control_block_gets_a_readable_error(tmp_path):
    binary = _fake_binary(tmp_path)

    def popen(args, **kwargs):
        error = OSError(22, "An Application Control policy has blocked this file")
        error.winerror = 4551
        raise error

    manager = OverlayManager(
        binary=binary,
        settings_path=tmp_path / "settings.json",
        popen=popen,
        log_dir=tmp_path,
        process_finder=lambda _binary: [],
    )

    assert manager.start() is False
    assert "Smart App Control" in manager.status()["error"]


def test_running_reuses_a_recent_process_scan_but_decisions_scan_afresh(tmp_path):
    """The tray asks `running` every 3 s; each scan spawns pgrep/tasklist, so
    a scan is trusted for a while. Start, stop, and the toggle's `running_now`
    always look again."""
    binary = _fake_binary(tmp_path)
    external_pids = [4321]
    scans = []

    def finder(_binary):
        scans.append(list(external_pids))
        return list(external_pids)

    manager = OverlayManager(
        binary=binary,
        settings_path=tmp_path / "settings.json",
        popen=lambda *args, **kwargs: FakeProcess(*args, **kwargs),
        log_dir=tmp_path,
        process_finder=finder,
        process_killer=lambda pid: external_pids.remove(pid),
    )

    assert manager.running is True
    assert manager.status()["running"] is True
    assert manager.running is True
    assert len(scans) == 1  # three questions, one scan

    external_pids.clear()  # the player quit that overlay from its own menu
    assert manager.running is True  # still the trusted answer...
    assert manager.running_now is False  # ...but a decision looks for itself
    assert len(scans) == 2
    assert manager.running is False  # and `running` now shares the fresh answer

    external_pids.append(4321)
    assert manager.set_enabled(True)["running"] is True  # start() scanned afresh
    assert manager._process is None
    manager.set_enabled(False)  # stop() scans, kills, and forgets the scan
    assert external_pids == []
    assert manager.running is False
    assert manager.enabled is False


def test_enabled_rereads_settings_only_when_the_file_changes(tmp_path, monkeypatch):
    settings = tmp_path / "settings.json"
    settings.write_text(json.dumps({"overlay": {"enabled": False}}))
    manager = OverlayManager(binary=_fake_binary(tmp_path), settings_path=settings)
    reads = []
    real = overlay_launcher.load_overlay_enabled

    def counting(path=None):
        reads.append(path)
        return real(path)

    monkeypatch.setattr(overlay_launcher, "load_overlay_enabled", counting)
    assert manager.enabled is False
    assert manager.enabled is False
    assert len(reads) == 1
    overlay_launcher.save_overlay_enabled(True, settings)
    assert manager.enabled is True
    assert len(reads) == 2

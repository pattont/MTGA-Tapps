"""The weekly deck-names job: retries, the this-week skip and Pushover alerts."""

import importlib.util
import json
import os
import urllib.parse
from datetime import datetime
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"


def _load_script(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


job = _load_script("deck_names_job")

TODAY = datetime(2026, 12, 4, 6, 0)
LATER_TODAY = datetime(2026, 12, 4, 21, 0)
TOMORROW = datetime(2026, 12, 5, 6, 0)


class Fake:
    """The builder's results in turn, and what the job slept and sent."""

    def __init__(self, *results, now=TODAY):
        self.results = list(results)
        self.commands = []
        self.sleeps = []
        self.sent = []
        self.clock = now

    def run(self, command):
        self.commands.append(command)
        return self.results.pop(0)

    def sleep(self, seconds):
        self.sleeps.append(seconds)

    def post(self, url, body):
        assert url == job.PUSHOVER_URL
        self.sent.append(dict(urllib.parse.parse_qsl(body.decode("utf-8"))))

    def now(self):
        return self.clock

    def main(self, state_dir, *args):
        return job.main(
            ["--state-dir", str(state_dir), *args],
            run=self.run,
            sleep=self.sleep,
            post=self.post,
            now=self.now,
        )


def _pushover(state_dir, text="PUSHOVER_TOKEN=tok\nPUSHOVER_USER=usr\n"):
    state_dir.mkdir(parents=True, exist_ok=True)
    path = state_dir / job.PUSHOVER_NAME
    path.write_text(text, encoding="utf-8")
    os.chmod(path, 0o600)
    return path


def _state(state_dir):
    return json.loads((state_dir / job.STATE_NAME).read_text(encoding="utf-8"))


QUIET = (
    "PUSHOVER_TOKEN=tok\nPUSHOVER_USER=usr\nPUSHOVER_ALERTS=failure,setup,crash,recovered,notes\n"
)


def test_a_success_is_sent_by_default_with_what_was_pushed(tmp_path):
    _pushover(tmp_path)
    output = (
        "Fetching...\nWrote deck_names.json (650,000 bytes).\n"
        "Pushed deck_names.json and SOURCES.txt.\n"
    )
    fake = Fake((0, output))
    assert fake.main(tmp_path) == 0
    assert [s["title"] for s in fake.sent] == ["Tapps deck names: published"]
    assert fake.sent[0]["message"].splitlines() == [
        "Wrote deck_names.json (650,000 bytes).",
        "Pushed deck_names.json and SOURCES.txt.",
    ]
    assert fake.sent[0]["priority"] == "0"


def test_a_first_try_success_sends_nothing_without_success_alerts(tmp_path):
    _pushover(tmp_path, QUIET)
    fake = Fake((0, "Wrote deck_names.json.\nPushed deck_names.json and SOURCES.txt.\n"))
    assert fake.main(tmp_path) == 0
    assert fake.sent == [] and fake.sleeps == []
    command = fake.commands[0]
    assert command[1].endswith("build_deck_names.py") and "--publish" in command
    assert command[command.index("--out") + 1] == str(tmp_path / "deck_names.json")
    assert _state(tmp_path) == {"last_success": "2026-12-04T06:00:00", "failing": False}


def test_a_failure_is_tried_again_after_15_minutes(tmp_path):
    _pushover(tmp_path, QUIET)
    fake = Fake((1, "Build refused: reading the ladder failed: timeout\n"), (0, "Pushed.\n"))
    assert fake.main(tmp_path) == 0
    assert fake.sleeps == [15 * 60]
    assert fake.sent == []


def test_three_failures_send_one_alert_with_the_reason_and_the_next_try(tmp_path, capsys):
    _pushover(tmp_path)
    failed = (1, "Fetching...\nBuild refused: standard lost half its names\n")
    fake = Fake(failed, failed, failed)
    assert fake.main(tmp_path) == 1
    assert fake.sleeps == [15 * 60, 60 * 60]
    assert len(fake.sent) == 1
    sent = fake.sent[0]
    assert sent["title"] == "Tapps deck names: build failed"
    assert sent["message"].startswith("Attempt 3 of 3 failed (exit 1).")
    assert "The next daily run tries again tomorrow." in sent["message"]
    assert "Build refused: standard lost half its names" in sent["message"]
    assert "Fetching" not in sent["message"]
    assert sent["token"] == "tok" and sent["user"] == "usr" and sent["priority"] == "0"
    assert _state(tmp_path)["failing"] is True
    assert "tok" not in capsys.readouterr().out


def test_a_traceback_alert_ends_with_the_error(tmp_path):
    _pushover(tmp_path)
    failed = (1, "Traceback (most recent call last):\n  ...\nOSError: no route\n")
    fake = Fake(failed, failed, failed)
    assert fake.main(tmp_path) == 1
    message = fake.sent[0]["message"]
    assert "tries again tomorrow" in message
    assert message.rstrip().endswith("OSError: no route")


def test_tries_sets_how_many_tries_a_run_gets(tmp_path):
    _pushover(tmp_path)
    failed = (1, "Build refused: x\n")
    fake = Fake(failed)
    assert fake.main(tmp_path, "--tries", "1") == 1
    assert len(fake.commands) == 1 and fake.sleeps == []
    assert fake.sent[0]["message"].startswith("Attempt 1 of 1 failed (exit 1).")
    fake = Fake(failed, failed, failed)
    assert fake.main(tmp_path, "--tries", "9") == 1
    assert len(fake.commands) == 3


def test_a_setup_problem_is_not_retried_and_says_so(tmp_path):
    _pushover(tmp_path)
    fake = Fake((2, "--publish: the clone has uncommitted changes; nothing was built.\n"))
    assert fake.main(tmp_path) == 2
    assert len(fake.commands) == 1 and fake.sleeps == []
    assert fake.sent[0]["title"] == "Tapps deck names: setup problem"
    assert "uncommitted changes" in fake.sent[0]["message"]


def test_a_day_already_published_is_skipped_unless_forced(tmp_path, capsys):
    (tmp_path / job.STATE_NAME).write_text(
        json.dumps({"last_success": "2026-12-04T06:01:00", "failing": False}), encoding="utf-8"
    )
    fake = Fake((0, "Pushed.\n"), now=LATER_TODAY)
    assert fake.main(tmp_path) == 0
    assert fake.commands == []
    assert "Already published today (2026-12-04T06:01:00)" in capsys.readouterr().out
    assert fake.main(tmp_path, "--force") == 0
    assert len(fake.commands) == 1


def test_yesterdays_success_does_not_skip_today(tmp_path):
    (tmp_path / job.STATE_NAME).write_text(
        json.dumps({"last_success": "2026-12-03T23:59:00"}), encoding="utf-8"
    )
    fake = Fake((0, "Pushed.\n"))
    assert fake.main(tmp_path) == 0
    assert len(fake.commands) == 1


@pytest.mark.parametrize(
    "last, now, skipped",
    [
        ("2026-12-04T00:00:00", TODAY, True),
        ("2026-12-04T23:59:00", TODAY, True),
        ("2026-12-03T23:59:59", TODAY, False),
        ("2026-12-04T06:00:00", TOMORROW, False),
        ("not a time", TODAY, False),
    ],
)
def test_published_today_compares_local_dates(last, now, skipped):
    assert bool(job.published_today({"last_success": last}, now)) is skipped


def test_a_success_after_a_failure_says_published_again(tmp_path):
    _pushover(tmp_path)
    (tmp_path / job.STATE_NAME).write_text(
        json.dumps({"last_success": "2026-11-27T06:00:00", "failing": True}), encoding="utf-8"
    )
    fake = Fake((0, "Pushed.\n"), now=TOMORROW)
    assert fake.main(tmp_path) == 0
    assert [s["title"] for s in fake.sent] == ["Tapps deck names: published again"]
    assert _state(tmp_path)["failing"] is False


def test_held_back_formats_send_a_quiet_note(tmp_path):
    _pushover(tmp_path, QUIET)
    output = "Held back standard: known-answer test 80%; its previous periods are kept.\n"
    fake = Fake((0, output + "Left out for brawl: no decks.\nPushed.\n"))
    assert fake.main(tmp_path) == 0
    assert len(fake.sent) == 1
    sent = fake.sent[0]
    assert sent["priority"] == "-1"
    assert sent["message"].splitlines() == [
        "Held back standard: known-answer test 80%; its previous periods are kept.",
        "Left out for brawl: no decks.",
    ]


def test_without_pushover_settings_the_job_still_runs(tmp_path, capsys):
    failed = (1, "Build refused: x\n")
    fake = Fake(failed, failed, failed)
    assert fake.main(tmp_path) == 1
    assert fake.sent == []
    assert "No Pushover settings at" in capsys.readouterr().out


def test_read_pushover_parses_quotes_comments_and_priority(tmp_path):
    path = _pushover(
        tmp_path,
        "# Pushover\n\nexport PUSHOVER_TOKEN='abc'\nPUSHOVER_USER=\"def\"\nPUSHOVER_PRIORITY=1\n",
    )
    assert job.read_pushover(path) == {
        "token": "abc",
        "user": "def",
        "priority": "1",
        "alerts": frozenset(job.ALERT_KINDS),
    }


@pytest.mark.parametrize(
    "value, kinds",
    [
        (None, set(job.ALERT_KINDS)),
        ("all", set(job.ALERT_KINDS)),
        ("none", set()),
        ("", set()),
        ("Failure, setup crash", {"failure", "setup", "crash"}),
    ],
)
def test_read_alerts_takes_a_list_all_or_none(value, kinds):
    assert job.read_alerts(value) == kinds


def test_read_alerts_names_an_unknown_kind():
    lines = []
    assert job.read_alerts("failure,sucess", log=lines.append) == {"failure"}
    assert "'sucess'" in lines[0]


def test_held_back_notes_ride_on_the_success_message(tmp_path):
    _pushover(tmp_path)
    fake = Fake((0, "Held back alchemy: no decks; its previous periods are kept.\nPushed x.\n"))
    assert fake.main(tmp_path) == 0
    assert len(fake.sent) == 1
    assert fake.sent[0]["title"] == "Tapps deck names: published"
    assert fake.sent[0]["message"].splitlines() == [
        "Pushed x.",
        "Held back alchemy: no decks; its previous periods are kept.",
    ]


def test_turned_off_kinds_are_not_sent(tmp_path):
    _pushover(tmp_path, "PUSHOVER_TOKEN=t\nPUSHOVER_USER=u\nPUSHOVER_ALERTS=none\n")
    failed = (1, "Build refused: x\n")
    fake = Fake(failed, failed, failed)
    assert fake.main(tmp_path) == 1
    assert fake.sent == []
    fake = Fake((0, "Pushed.\n"))
    assert fake.main(tmp_path) == 0
    assert fake.sent == []


def test_read_pushover_needs_both_keys_and_warns_on_an_open_file(tmp_path):
    lines = []
    path = _pushover(tmp_path, "PUSHOVER_TOKEN=abc\n")
    assert job.read_pushover(path, log=lines.append) is None
    os.chmod(path, 0o644)
    path.write_text("PUSHOVER_TOKEN=a\nPUSHOVER_USER=b\n", encoding="utf-8")
    assert job.read_pushover(path, log=lines.append) is not None
    assert any("chmod 600" in line for line in lines)


def test_messages_and_titles_are_capped():
    fake = Fake()
    settings = {"token": "t", "user": "u", "priority": "0"}
    assert job.send_pushover(settings, "T" * 300, "m" * 2000, post=fake.post, log=print)
    sent = fake.sent[0]
    assert len(sent["title"]) == job.TITLE_LIMIT and len(sent["message"]) == job.MESSAGE_LIMIT


def test_a_failed_send_is_tried_once_more():
    calls = []

    def flaky(url, body):
        calls.append(url)
        if len(calls) == 1:
            raise OSError("offline")

    sleeps = []
    settings = {"token": "t", "user": "u", "priority": "0"}
    assert job.send_pushover(settings, "t", "m", post=flaky, sleep=sleeps.append, log=print)
    assert len(calls) == 2 and sleeps == [job.PUSHOVER_RETRY_WAIT]


def test_test_alert_sends_one_notification(tmp_path):
    _pushover(tmp_path)
    fake = Fake()
    assert fake.main(tmp_path, "--test-alert") == 0
    assert fake.sent[0]["title"] == "Tapps deck names: test"
    assert fake.commands == []
    assert Fake().main(tmp_path / "none", "--test-alert") == 1


def test_builder_arguments_after_a_double_dash_are_passed_on(tmp_path):
    fake = Fake((0, "Pushed.\n"))
    assert fake.main(tmp_path, "--", "--repo", "/elsewhere") == 0
    assert fake.commands[0][-2:] == ["--repo", "/elsewhere"]


def test_a_crash_in_the_job_is_alerted(tmp_path):
    _pushover(tmp_path)

    def broken(command):
        raise RuntimeError("disk full")

    fake = Fake()
    code = job.main(
        ["--state-dir", str(tmp_path)], run=broken, sleep=fake.sleep, post=fake.post, now=fake.now
    )
    assert code == 1
    assert fake.sent[0]["title"] == "Tapps deck names: job crashed"
    assert "disk full" in fake.sent[0]["message"]

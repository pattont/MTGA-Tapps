#!/usr/bin/env python3
"""The weekly deck-names job: run the builder with ``--publish``, retry, alert by Pushover.

launchd runs this on the builder's machine on Friday, Saturday and Sunday at 06:00
(``scripts/com.tappstracker.decknames.plist.example``; guide: docs/DECK_NAMES.md). It
is not a service: each run takes a minute or two and exits.

- A week counts from Friday 00:00 local time. Once a run has published this week, the
  later runs of the week print one line and exit (``--force`` runs anyway).
- A failed build is tried three times in a run, 15 minutes and then an hour apart. A
  setup problem (the builder's exit 2) is not retried in the run.
- Pushover alerts, from ``<state dir>/pushover.env`` (``PUSHOVER_TOKEN``,
  ``PUSHOVER_USER``, optional ``PUSHOVER_PRIORITY`` and ``PUSHOVER_ALERTS``). The kinds
  (``ALERT_KINDS``): ``success`` (every publish), ``notes`` (a quiet note when a format
  was held back or left out), ``recovered`` (the first publish after a failure),
  ``failure`` (a run that fails every try), ``setup`` (the builder's exit 2) and
  ``crash`` (this script failed). ``PUSHOVER_ALERTS`` lists the ones wanted,
  comma-separated (``all``, ``none``); without it every kind is sent. One publish sends
  one message: recovered, else success, else notes. ``--test-alert`` always sends.

    venv/bin/python scripts/deck_names_job.py               # what launchd runs
    venv/bin/python scripts/deck_names_job.py --force       # publish again this week
    venv/bin/python scripts/deck_names_job.py --test-alert  # check the Pushover settings
    venv/bin/python scripts/deck_names_job.py -- --repo ~/elsewhere   # builder arguments

Standard library only: it runs before anything else can be checked.
"""

import argparse
import json
import os
import stat
import subprocess
import sys
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Callable, Dict, FrozenSet, List, Optional, Sequence, Tuple

SCRIPTS = Path(__file__).resolve().parent
BUILDER = SCRIPTS / "build_deck_names.py"

RETRY_WAITS = (15 * 60, 60 * 60)  # three tries in a run
BUILD_TIMEOUT = 30 * 60
SETUP_EXIT = 2
FRIDAY, SATURDAY, SUNDAY = 4, 5, 6  # datetime.weekday(); keep the plist's days in step

PUSHOVER_URL = "https://api.pushover.net/1/messages.json"
PUSHOVER_TIMEOUT = 30
PUSHOVER_RETRY_WAIT = 30
MESSAGE_LIMIT = 1024
TITLE_LIMIT = 250

STATE_NAME = "deck-names-job.json"
PUSHOVER_NAME = "pushover.env"
REASON_PREFIXES = (
    "Build refused",
    "Build stopped",
    "Publish failed",
    "--publish:",
    "Not ready",
)
REASON_LINES = 6
SUCCESS_PREFIXES = ("Wrote ", "Pushed ", "The published file is already")
ALERT_KINDS = ("success", "notes", "recovered", "failure", "setup", "crash")

Runner = Callable[[List[str]], Tuple[int, str]]
Poster = Callable[[str, bytes], None]


def default_state_dir() -> Path:
    return Path.home() / ".config" / "tapps-tracker"


# --------------------------------------------------------------------------
# The week, and what the last run left


def week_start(now: datetime) -> datetime:
    """Friday 00:00 of the job's week holding ``now`` (local, naive)."""
    days = (now.weekday() - FRIDAY) % 7
    return (now - timedelta(days=days)).replace(hour=0, minute=0, second=0, microsecond=0)


def read_state(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def write_state(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    os.replace(temp, path)


def published_this_week(state: dict, now: datetime) -> Optional[str]:
    """The last success's time when it falls in this week, else None."""
    last = state.get("last_success")
    if not isinstance(last, str):
        return None
    try:
        when = datetime.fromisoformat(last)
    except ValueError:
        return None
    return last if when >= week_start(now) else None


# --------------------------------------------------------------------------
# Pushover


def read_alerts(value: Optional[str], log: Callable[[str], None] = print) -> FrozenSet[str]:
    """The alert kinds a ``PUSHOVER_ALERTS`` value asks for: every kind when unset."""
    if value is None:
        return frozenset(ALERT_KINDS)
    wanted = set()
    for word in value.replace(",", " ").lower().split():
        if word == "all":
            wanted.update(ALERT_KINDS)
        elif word == "none":
            continue
        elif word in ALERT_KINDS:
            wanted.add(word)
        else:
            log(
                f"PUSHOVER_ALERTS: unknown kind {word!r} ignored (kinds: {', '.join(ALERT_KINDS)})."
            )
    return frozenset(wanted)


def read_pushover(path: Path, log: Callable[[str], None] = print) -> Optional[Dict[str, Any]]:
    """``{"token", "user", "priority", "alerts"}`` from a KEY=VALUE file, or None without
    both keys."""
    try:
        text = path.read_text(encoding="utf-8")
        mode = path.stat().st_mode
    except OSError:
        log(f"No Pushover settings at {path}; alerts are off.")
        return None
    if mode & (stat.S_IRWXG | stat.S_IRWXO):
        log(f"Warning: {path} can be read by other accounts; chmod 600 it.")
    values: Dict[str, str] = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        if key.startswith("export "):
            key = key[len("export ") :].strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[key] = value
    token, user = values.get("PUSHOVER_TOKEN"), values.get("PUSHOVER_USER")
    if not token or not user:
        log(f"{path} lacks PUSHOVER_TOKEN or PUSHOVER_USER; alerts are off.")
        return None
    return {
        "token": token,
        "user": user,
        "priority": values.get("PUSHOVER_PRIORITY", "0"),
        "alerts": read_alerts(values.get("PUSHOVER_ALERTS"), log=log),
    }


def wants(settings: Optional[Dict[str, Any]], kind: str) -> bool:
    return settings is not None and kind in settings.get("alerts", ALERT_KINDS)


def cap(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _post(url: str, body: bytes) -> None:
    request = urllib.request.Request(url, data=body, method="POST")
    with urllib.request.urlopen(request, timeout=PUSHOVER_TIMEOUT) as response:
        response.read()


def send_pushover(
    settings: Optional[Dict[str, Any]],
    title: str,
    message: str,
    priority: Optional[int] = None,
    post: Poster = _post,
    sleep: Callable[[float], None] = time.sleep,
    log: Callable[[str], None] = print,
) -> bool:
    """Send one notification; True when Pushover took it. Tries twice. Never logs the
    token or user key."""
    if settings is None:
        return False
    if priority is None:
        try:
            priority = int(settings.get("priority", "0"))
        except ValueError:
            priority = 0
    fields = {
        "token": settings["token"],
        "user": settings["user"],
        "title": cap(title, TITLE_LIMIT),
        "message": cap(message, MESSAGE_LIMIT),
        "priority": str(priority),
    }
    body = urllib.parse.urlencode(fields).encode("utf-8")
    for attempt in (1, 2):
        try:
            post(PUSHOVER_URL, body)
            log(f"Pushover: sent \"{fields['title']}\".")
            return True
        except (OSError, urllib.error.URLError, ValueError) as exc:
            reason = getattr(exc, "code", None) or getattr(exc, "reason", None) or exc
            log(f"Pushover: sending failed ({reason}).")
            if attempt == 1:
                sleep(PUSHOVER_RETRY_WAIT)
    return False


# --------------------------------------------------------------------------
# The build


def run_builder(command: List[str]) -> Tuple[int, str]:
    """Run the builder; its exit code and its output, stdout and stderr together."""
    try:
        done = subprocess.run(
            command,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=BUILD_TIMEOUT,
            cwd=str(SCRIPTS.parent),
        )
    except subprocess.TimeoutExpired as exc:
        output = exc.stdout or ""
        if isinstance(output, bytes):
            output = output.decode("utf-8", "replace")
        return 1, output + f"\nBuild stopped: no answer after {BUILD_TIMEOUT // 60} minutes."
    except OSError as exc:
        return 1, f"Build stopped: could not start the builder: {exc}"
    return done.returncode, done.stdout or ""


def reasons(output: str) -> List[str]:
    """The lines that say why a build failed: the builder's own reasons, else the last
    line of a traceback, else the last lines printed."""
    lines = [line.rstrip() for line in output.splitlines() if line.strip()]
    found = [line for line in lines if line.startswith(REASON_PREFIXES)]
    if not found and any(line.startswith("Traceback") for line in lines):
        found = [lines[-1]]
    if not found:
        found = lines[-3:]
    return found[-REASON_LINES:]


def published(output: str) -> List[str]:
    """What a successful build says it wrote and pushed."""
    return [line.rstrip() for line in output.splitlines() if line.startswith(SUCCESS_PREFIXES)]


def notes(output: str) -> List[str]:
    return [
        line.rstrip() for line in output.splitlines() if line.startswith(("Held back", "Left out"))
    ]


def next_try(now: datetime) -> str:
    if now.weekday() in (FRIDAY, SATURDAY):
        return "launchd tries again tomorrow at 06:00."
    return "No more tries this week; run scripts/deck_names_job.py --force by hand."


def run_job(
    state_dir: Path,
    force: bool = False,
    builder_args: Sequence[str] = (),
    run: Runner = run_builder,
    sleep: Callable[[float], None] = time.sleep,
    post: Poster = _post,
    now: Callable[[], datetime] = datetime.now,
    log: Callable[[str], None] = print,
) -> int:
    state_path = state_dir / STATE_NAME
    state = read_state(state_path)
    started = now()
    done_at = published_this_week(state, started)
    if done_at and not force:
        log(f"Already published this week ({done_at}); nothing to do.")
        return 0

    pushover = read_pushover(state_dir / PUSHOVER_NAME, log=log)

    def alert(kind: str, title: str, message: str, priority: Optional[int] = None) -> None:
        if wants(pushover, kind):
            send_pushover(pushover, title, message, priority, post=post, sleep=sleep, log=log)

    command = [
        sys.executable,
        str(BUILDER),
        "--publish",
        "--out",
        str(state_dir / "deck_names.json"),
        *builder_args,
    ]
    tries = len(RETRY_WAITS) + 1
    code, output = 1, ""
    for attempt in range(1, tries + 1):
        log(f"=== {now().isoformat(timespec='seconds')} deck names, try {attempt} of {tries}")
        code, output = run(command)
        if output:
            log(output.rstrip("\n"))
        log(f"=== exit {code}")
        if code == 0 or code == SETUP_EXIT or attempt == tries:
            break
        wait = RETRY_WAITS[attempt - 1]
        log(f"Trying again in {wait // 60} minutes.")
        sleep(wait)

    if code == 0:
        was_failing = bool(state.get("failing"))
        write_state(
            state_path,
            {"last_success": now().isoformat(timespec="seconds"), "failing": False},
        )
        held = notes(output)
        summary = "\n".join((published(output) or ["Published."]) + held)
        if was_failing and wants(pushover, "recovered"):
            alert("recovered", "Tapps deck names: published again", summary)
        elif wants(pushover, "success"):
            alert("success", "Tapps deck names: published", summary)
        elif held:
            alert("notes", "Tapps deck names: published, with notes", "\n".join(held), -1)
        return 0

    write_state(state_path, dict(state, failing=True))
    if code == SETUP_EXIT:
        kind, title = "setup", "Tapps deck names: setup problem"
        first = f"The builder stopped before building (exit {code})."
    else:
        kind, title = "failure", "Tapps deck names: build failed"
        first = f"Attempt {attempt} of {tries} failed (exit {code})."
    alert(kind, title, "\n".join([first, next_try(now()), ""] + reasons(output)))
    return code


def main(
    argv: Optional[List[str]] = None,
    run: Runner = run_builder,
    sleep: Callable[[float], None] = time.sleep,
    post: Poster = _post,
    now: Callable[[], datetime] = datetime.now,
) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    builder_args: List[str] = []
    if "--" in argv:
        split = argv.index("--")
        argv, builder_args = argv[:split], argv[split + 1 :]
    parser = argparse.ArgumentParser(description="The weekly deck-names job.")
    parser.add_argument("--force", action="store_true", help="run even if published this week")
    parser.add_argument("--test-alert", action="store_true", help="send one test notification")
    parser.add_argument("--state-dir", type=Path, default=None)
    args = parser.parse_args(argv)
    state_dir = args.state_dir or default_state_dir()

    if args.test_alert:
        settings = read_pushover(state_dir / PUSHOVER_NAME)
        sent = send_pushover(
            settings,
            "Tapps deck names: test",
            "Alerts from the deck-names job reach you.",
            post=post,
            sleep=sleep,
        )
        return 0 if sent else 1

    try:
        return run_job(
            state_dir, args.force, builder_args, run=run, sleep=sleep, post=post, now=now
        )
    except Exception as exc:  # the job must never fail silently
        traceback.print_exc()
        settings = read_pushover(state_dir / PUSHOVER_NAME, log=lambda line: None)
        if not wants(settings, "crash"):
            return 1
        send_pushover(
            settings,
            "Tapps deck names: job crashed",
            f"{type(exc).__name__}: {exc}",
            post=post,
            sleep=sleep,
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())

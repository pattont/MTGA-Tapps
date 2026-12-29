"""Join the two writers and an independent reader by Arena match ID and game number."""

from __future__ import annotations

import hashlib
import json
import time
from datetime import datetime
from collections import Counter

from .compare import additions, compare, heartbeat, latest, read_db, snapshot, source_facts

SETTLE_SECONDS = 15


def capture_build(root, version):
    """Identify local edits even when two builds share a dirty git version."""
    digest = hashlib.sha256()
    files = [root / "scripts/parser_shadow.py"]
    for directory in ("src/mtga_tracker", "scripts/parser_validation"):
        files.extend(sorted((root / directory).glob("*.py")))
    for path in files:
        if path.name != "_version.py":
            digest.update(path.relative_to(root).as_posix().encode() + b"\0")
            digest.update(path.read_bytes() + b"\0")
    return f"{version.split('+')[0]}+{digest.hexdigest()[:12]}"


def trial(games):
    """Newest first, one entry per Arena match/game. Never certify a release."""
    counts = Counter()
    formats, lengths, failures, exclusions = Counter(), Counter(), Counter(), Counter()
    consecutive = True
    for game in games:
        status = game["status"]
        counts[status] += 1
        if status == "excluded":
            exclusions.update(game.get("notes") or ["Unspecified"])
        if status in ("waiting", "excluded"):
            continue
        if not game["evidence"]:
            counts["missing_evidence"] += 1
        if game["duplicate"]:
            counts["duplicates"] += 1
        if game["inherited"]:
            counts["inherited"] += 1
        if game["old_id"] and game["new_id"] and game["evidence"] and not game["duplicate"]:
            counts["eligible"] += 1
            formats[game["format"] or "Unknown"] += 1
            lengths[str(game["best_of"] or "Unknown")] += 1
            counts["sideboards"] += int(game["sideboard_checked"])
            counts["checks"] += game["checks"]
        else:
            consecutive = False
        if status in ("regression", "review"):
            consecutive = False
            failures.update(
                {
                    row["label"].split(" · T")[0]
                    for row in game["rows"]
                    if row["status"] in ("review", "regression")
                }
                or {"Other review"}
            )
        counts["unknown_outcomes"] += game["unknown_outcomes"]
        if consecutive:
            counts["consecutive"] += 1
    return dict(
        counts=counts,
        formats=formats,
        best_of=lengths,
        exclusions=exclusions,
        repeats={name: n for name, n in failures.items() if n > 1},
    )


def is_online(row):
    try:
        at = datetime.fromisoformat(row["updated_at"])
        return abs((datetime.now(at.tzinfo) - at).total_seconds()) <= 20
    except (TypeError, ValueError, KeyError):
        return False


def report(entry, old, new, now):
    item = dict(
        at=entry["at"],
        number=entry["number"],
        old_id=entry.get("old"),
        new_id=entry.get("new"),
        status="waiting",
        notes=[],
        changes=[],
        rows=[],
        quality={},
    )
    if old or new:
        sample = new or old
        item.update(
            at=sample["at"] or entry["at"],
            deck=sample["facts"].get("Deck name"),
            format=sample["facts"].get("Format"),
            result=sample["facts"]["Result"],
            quality=new["quality"] if new else {},
        )
    raw = entry.get("raw", {})
    if entry.get("excluded") and not new and (not old or entry["excluded"] == "Joined mid-game"):
        item.update(status="excluded", notes=[entry["excluded"]])
    elif old and new:
        item.update(compare(old, new, raw))
        if not raw.get("Result") and now - entry["seen"] < SETTLE_SECONDS:
            item["status"] = "waiting"
    else:
        if now - entry["seen"] >= SETTLE_SECONDS:
            item["status"] = (
                "regression" if old and not new and not entry.get("excluded") else "review"
            )
        for which, game in (("current", old), ("new", new)):
            if not game:
                item["notes"].append(f"No saved game from the {which} parser.")
        if entry.get("excluded"):
            item["notes"].append(entry["excluded"])
        for name, value in raw.items():
            if isinstance(value, dict):
                continue
            item["rows"].append(
                dict(
                    label=name,
                    old=old["facts"].get(name) if old else None,
                    new=new["facts"].get(name) if new else None,
                    raw=value,
                    status="review",
                )
            )
    if entry.get("duplicate"):
        item["status"] = "review"
        item["notes"].append("More than one game has the same Arena match and game number.")
    facts = new["facts"] if new else {}
    item.update(
        evidence={"Turns", "Result", "Local seat", "Main deck"} <= raw.keys(),
        checks=sum(key in facts for key in raw if key != "Ended before deal"),
        best_of=facts.get("Best of"),
        sideboard_checked="Sideboard" in raw and raw["Sideboard"] == facts.get("Sideboard"),
        unknown_outcomes=facts.get("Unknown stack outcomes", 0),
        duplicate=bool(entry.get("duplicate")),
        inherited=[
            key
            for key, value in raw.items()
            if old
            and new
            and key != "Ended before deal"
            and key in old["facts"]
            and old["facts"][key] == facts.get(key) != value
        ],
    )
    return item


class Monitor:
    def __init__(self, primary, shadow, ledger, tail, version):
        self.paths = {"old": primary, "new": shadow}
        self.path = ledger
        self.version = version
        self.entries = json.loads(ledger.read_text(encoding="utf-8")) if ledger.exists() else {}
        self.keys = {token: str(index) for index, token in enumerate(self.entries, 1)}
        self.tail = tail
        self.results = {}
        self.audit = None
        self.audit_due = 0
        self.settle = {}
        self.cursors = {}
        self.dirty = set(self.entries)
        self.unsaved = False
        self.last_summary = None
        self.log_activity = None
        for side, path in self.paths.items():
            with read_db(path) as db:
                self.cursors[side] = latest(db)

    def _note(self, key, now, **values):
        match, number = key
        token = f"{match}/{number}"
        if token not in self.entries:
            self.keys[token] = str(len(self.keys) + 1)
            self.entries[token] = dict(
                number=number,
                seen=now,
                at=datetime.fromtimestamp(now).isoformat(),
                version=self.version,
            )
        entry = self.entries[token]
        if any(entry.get(k) != v for k, v in values.items()):
            entry.update(values)
            # The core and optional detail tables commit separately. Re-read
            # once after both writers have had time to finish, even on a match.
            self.settle[token] = now + SETTLE_SECONDS
            self.audit_due = now + SETTLE_SECONDS
            self.dirty.add(token)
            self.unsaved = True

    def poll(self, excluded, now=None):
        now = time.time() if now is None else now
        previous = self.tail.offset
        self.tail.poll()
        if self.tail.offset != previous:
            self.log_activity = now
        evidence = self.tail.evidence
        # MatchCompleted also contains earlier games of an ongoing Bo3. Only
        # count games seen from their start while this instance was watching.
        for key, counts in evidence.games.items():
            if key in evidence.finished and key in evidence.starts:
                self._note(key, now, raw=source_facts(counts))
        for key, reason in excluded.items():
            self._note(key, now, excluded=reason)
        health = {}
        for side, path in self.paths.items():
            with read_db(path) as db:
                hb = heartbeat(db)
                health[side] = dict(online=is_online(hb), playing=bool(hb.get("in_game")))
                if latest(db) < self.cursors[side]:
                    self.cursors[side] = latest(db)
                    raise ValueError(
                        "History changed during validation. Check the selected database."
                    )
                for row in additions(db, self.cursors[side]):
                    match = row["raw_match_id"] or f"unmatched-{side}-{row['id']}"
                    key = match, row["game_number"] or 1
                    prior = self.entries.get(f"{match}/{key[1]}", {}).get(side)
                    if prior and prior != row["id"]:
                        self._note(key, now, duplicate=True)
                    self._note(key, now, **{side: row["id"]})
                    self.cursors[side] = row["rowid"]
        if self.unsaved:
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.entries), encoding="utf-8")
            tmp.replace(self.path)
            self.unsaved = False
        for token, deadline in list(self.settle.items()):
            if now >= deadline:
                self.dirty.add(token)
                del self.settle[token]
        if self.audit_due is not None and now >= self.audit_due and not health["new"]["playing"]:
            from mtga_tracker.db_audit import audit_database

            self.audit = dict(
                Counter(f.code for f in audit_database(self.paths["new"], readonly=True))
            )
            self.audit_due = None
        for token in list(self.dirty):
            entry = self.entries[token]
            games = []
            for side, path in self.paths.items():
                with read_db(path) as db:
                    games.append(snapshot(db, entry[side]) if side in entry else None)
            result = report(entry, *games, now)
            result["version"] = entry.get("version")
            result["key"] = self.keys[token]
            self.results[token] = result
            if result["status"] != "waiting":
                self.dirty.remove(token)
        ordered = sorted(self.results, key=lambda token: self.results[token]["at"], reverse=True)
        # Persist just the differences, so they can be reviewed after the
        # test is closed. No raw messages, notes, hidden opponent cards or credentials.
        summary = [
            {**item, "rows": [row for row in item["rows"] if row["status"] != "match"]}
            for item in (self.results[k] for k in ordered)
        ]
        grouped = {self.version: []}
        for item in summary:
            grouped.setdefault(item["version"] or "unversioned", []).append(item)
        builds = {key: trial(items) for key, items in grouped.items()}
        latest_report = {
            "games": summary,
            "audit": self.audit if self.audit_due is None else None,
            "builds": builds,
            "current": self.version,
            "reader_errors": evidence.errors,
        }
        if latest_report != self.last_summary:
            target = self.path.with_name("comparisons.json")
            tmp = target.with_suffix(".tmp")
            tmp.write_text(json.dumps(latest_report, indent=2), encoding="utf-8")
            tmp.replace(target)
            self.last_summary = latest_report
        return dict(
            health=health,
            audit=self.audit if self.audit_due is None else None,
            version=self.version,
            builds=builds,
            errors=evidence.errors,
            activity=self.log_activity,
            games=[self.results[key] for key in ordered],
            updated=now,
        )

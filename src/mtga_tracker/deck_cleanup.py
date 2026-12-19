"""Read-only cleanup suggestions and checks against the selection the player reviewed."""

import hashlib
from datetime import date, datetime

from . import deck_collections as dc
from . import deck_manager as dm
from . import native_deck_archive as na

CHANGED = "A selected deck changed. Open Clean up again to review the current list."


def _day(value):
    if not value:
        return None
    try:
        # Games use local wall time. Arena attributes and library writes use UTC.
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone().date()
    except (ValueError, OverflowError, OSError):
        return None


def _latest(days):
    return max((day for day in days if day), default=None)


def _tracked(conn):
    if not conn.execute("SELECT 1 FROM sqlite_master WHERE name='participants'").fetchone():
        return {}
    return {
        key: _day(when)
        for key, when in conn.execute(
            "SELECT p.deck_id, MAX(COALESCE(g.started_at, g.ended_at))"
            " FROM participants p JOIN games g ON g.id = p.game_id"
            " WHERE p.role='player' AND p.deck_id IS NOT NULL GROUP BY p.deck_id"
        )
    }


def favorite(summary):
    value = na.attribute({"summary": summary}, "IsFavorite")
    return str(value).strip().strip('"').lower() == "true"


def preview(conn, scope, roster):
    """Use only the cached roster on GET. The store job supplies a fresh one."""
    tracked = _tracked(conn)
    arena = {d["arena_id"]: d for d in roster}
    rows = []
    today = date.today()

    def add(identity, deck, ids, played, modified, fmt, collection=None):
        game = _latest(tracked.get(i) for i in ids)
        if game and (not played or game > played):
            played, source = game, "Tracked game"
        else:
            source = "Arena"
        if not played:
            return
        idle = (today - max(played, modified or played)).days
        if idle < 30:
            return
        key = dm.encoded([deck, str(played), str(modified), collection])
        rows.append(
            dict(
                id=identity,
                name=deck["name"],
                format_name=fmt,
                collection=collection,
                played=played.isoformat(),
                source=source,
                modified=modified.isoformat() if modified else None,
                idle_days=idle,
                cleanup_key=hashlib.sha256(key.encode()).hexdigest(),
            )
        )

    if scope == "arena":
        for identity, deck in arena.items():
            if favorite(deck["summary"]):
                continue
            times = dm.arena_dates(deck["summary"])
            add(
                identity,
                deck,
                [identity],
                _day(times["arena_played"]),
                _day(times["arena_modified"]),
                na.attribute(deck, "Format") or "",
            )
    elif scope == "saved":
        ids = dm.saved_arena_ids(conn)
        names = {c["id"]: c["name"] for c in dc.list_collections(conn)}
        protected = {
            r[0]
            for r in conn.execute(
                "SELECT deck_id FROM managed_deck_transfers WHERE phase NOT IN ('complete','cancelled')"
            )
        }
        for deck in dm.list_decks(conn):
            identity = deck["id"]
            if deck["trashed_at"] or identity in protected:
                continue
            linked = ids.get(identity, ())
            matches = [arena[i] for i in linked if i in arena]
            if any(favorite(d["summary"]) for d in matches):
                continue
            times = [deck] + [dm.arena_dates(d["summary"]) for d in matches]
            played = _latest(_day(t["arena_played"]) for t in times)
            modified = _latest(
                [_day(deck["updated_at"]), _day(deck["saved_at"])]
                + [_day(t["arena_modified"]) for t in times]
            )
            add(
                identity,
                deck,
                linked,
                played,
                modified,
                deck["format_name"],
                names.get(deck["collection_id"], "Unsorted"),
            )
    else:
        raise dm.DeckManagerError("Choose Arena or Saved Locally for cleanup.")
    return sorted(rows, key=lambda r: (r["played"], r["name"].casefold(), r["id"]))


def check(rows, ids, keys):
    current = {row["id"]: row["cleanup_key"] for row in rows}
    if (
        not isinstance(ids, list)
        or not isinstance(keys, dict)
        or any(not isinstance(i, str) or i not in current or keys.get(i) != current[i] for i in ids)
    ):
        raise dm.DeckManagerError(CHANGED)

"""Background native deck jobs. GET never attaches to Arena."""

from __future__ import annotations

from pathlib import Path
import re
import sqlite3
import sys
import threading
import time
import uuid

from . import deck_cleanup
from . import deck_duplicates
from . import deck_manager as dm
from . import deck_transfers as dt
from . import native_deck_bridge as nb
from .deck_colors import deck_colors
from .deck_native_cards import (
    art_lookup as _art_lookup,
    card_types as _card_types,
    resolve_names as _resolve_names,
    interchangeable_names as _interchangeable_names,
)

_LOCK = threading.Lock()
_FINISHED = threading.Condition(_LOCK)
_WAITERS = threading.BoundedSemaphore(4)
_WAIT_SECONDS = 1.5
# Decks archived per Arena frame during a backup; also the cancel granularity.
BACKUP_BATCH = 5
_JOBS = {}
_STATUS = {}
_ACTIVE = None


def _key(db_path):
    return str(Path(db_path).resolve())


def game_in_progress(db_path):
    """The live row's in_game flag, whatever the heartbeat's age (fail closed:
    a database read error propagates)."""
    from .live_api import game_activity

    return bool(game_activity(db_path)["in_game"])


def job_active():
    """True while a native deck job (backup, move, restore, add) is running."""
    with _LOCK:
        return _ACTIVE is not None


_WARMED = False


def _warm_caches():
    """Build the card-DB indexes a roster read uses (colors, art ids, names,
    printings) so the first Load Arena decks after a restart doesn't wait on them."""
    from . import card_art, deck_colors

    for step in (deck_colors.warm, _art_lookup, card_art._printings):
        try:
            step()
        except Exception:  # noqa: BLE001 - warming is an optimization only
            pass


def roster_snapshot(db_path):
    # Published by replacement only. Treat this private snapshot as immutable.
    with _LOCK:
        return _STATUS.get(_key(db_path), {})


def cleanup_roster(db_path):
    return roster_snapshot(db_path).get("_roster", [])


def status(db_path, *, since=None, summary=False):
    global _WARMED
    available, message = nb.availability()
    with _LOCK:
        if available and not _WARMED:
            # Deck Manager and Deck Finder can open at the same time.
            _WARMED = True
            threading.Thread(target=_warm_caches, name="deck-manager-warm", daemon=True).start()
        result = dict(_STATUS.get(_key(db_path), {}))
        active = _ACTIVE if _ACTIVE and _JOBS[_ACTIVE]["db"] == _key(db_path) else None
    account = result.pop("_account_key", None)
    result.pop("_cards", None)
    result.pop("_roster", None)
    pending = []
    path = Path(db_path)
    if path.is_file():
        conn = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=10)
        try:
            if conn.execute(
                "SELECT 1 FROM sqlite_master WHERE name='managed_deck_transfers'"
            ).fetchone():
                pending = [
                    {"id": r[0], "action": r[1], "phase": r[2], "deck_id": r[3]}
                    for r in conn.execute(
                        "SELECT id,action,phase,deck_id FROM managed_deck_transfers "
                        "WHERE phase NOT IN ('complete','cancelled')"
                        + (" AND account_key=?" if account else ""),
                        (account,) if account else (),
                    )
                ]
        finally:
            conn.close()
    if summary or (since and since == result.get("refreshed_at")):
        result["decks"] = []
        result["roster_omitted"] = True
    return {
        "available": available,
        "connected": False,
        "decks": [],
        "limit": None,
        "limit_reached": None,
        "deck_screen_open": False,
        "message": message,
        **result,
        "busy": active is not None,
        "active_job": active,
        "pending_transfers": pending,
        "in_game": game_in_progress(db_path),
    }


def _roster_colors(deck, pile_names):
    sections = {"Main": "Deck", "CommandZone": "Commander", "Companions": "Companion"}
    return deck_colors(
        {
            "section": sections.get(pile_names.get(str(p["pile"]))),
            "quantity": c["quantity"],
            "arena_id": c["id"],
        }
        for p in deck.get("piles", [])
        for c in p["entries"]
    )


_PILE_SECTIONS = {
    "Main": "Deck",
    "Sideboard": "Sideboard",
    "CommandZone": "Commander",
    "Companions": "Companion",
}
_DEFAULT_PILES = {"1": "Main", "2": "Sideboard", "3": "CommandZone", "4": "Companions"}


def _roster_cards(deck, pile_names):
    """The deck's cards as Arena reported them in the roster read (ids, not names)."""
    cards = []
    for pile in deck.get("piles", []):
        section = _PILE_SECTIONS.get(pile_names.get(str(pile["pile"])))
        for card in pile["entries"] if section else []:
            if type(card.get("id")) is int and card["id"] > 0 and card.get("quantity", 0) > 0:
                cards.append(
                    {"section": section, "quantity": card["quantity"], "arena_id": card["id"]}
                )
    return cards


def _tile_art(arena_id):
    """Direct image links for a tile card; best effort, never fails the roster."""
    from .card_art import tile_art

    try:
        return tile_art(arena_id)
    except Exception:  # noqa: BLE001 - art is cosmetic
        return {"art_url": None, "art_print": None}


def _card_name(resolve, arena_id):
    name = resolve(arena_id) if resolve and arena_id else ""
    return None if not name or name.startswith("Unknown Card") else name


def _public_roster(report):
    dt.roster_ids(report, fresh=False)  # display only
    pile_names = {str(k): v for k, v in (report.get("pile_names") or _DEFAULT_PILES).items()}
    art_index, resolve = _art_lookup()
    cards = {d["arena_id"]: _roster_cards(d, pile_names) for d in report["decks"]}
    tiles, commanders = {}, {}
    for deck in report["decks"]:
        key = deck["arena_id"]
        ids = [c["arena_id"] for c in cards[key] if c["section"] == "Commander"]
        commanders[key] = [_card_name(resolve, i) or f"Card #{i}" for i in ids]
        tiles[key] = ids[0] if ids else _roster_art_id(deck, art_index)
    art = {key: _tile_art(card) for key, card in tiles.items()}
    return {
        "connected": True,
        # Kept server-side for /native/deck; status() leaves it out of the poll.
        "_roster": report["decks"],
        "_cards": cards,
        "decks": [
            {
                "id": d["arena_id"],
                "name": d["name"],
                "commanders": commanders[d["arena_id"]],
                "art_card_id": tiles[d["arena_id"]],
                "art_card": _card_name(resolve, tiles[d["arena_id"]]),
                **art[d["arena_id"]],
                "format_name": next(
                    (
                        a["value"]
                        for a in d["summary"].get("Attributes", [])
                        if a["key"] == "Format"
                    ),
                    "",
                ),
                "colors": _roster_colors(d, pile_names),
                **dm.arena_dates(d["summary"]),
                "is_favorite": deck_cleanup.favorite(d["summary"]),
                "main_count": sum(
                    c["quantity"]
                    for p in d.get("piles", [])
                    if p["pile"] == 1
                    for c in p["entries"]
                ),
            }
            for d in report["decks"]
        ],
        "limit": report["limit"],
        "limit_reached": report["limit_reached"],
        "deck_screen_open": report["deck_screen_open"],
        "refreshed_at": dm.now(),
        "message": "Arena decks loaded. Transfers require the Decks screen outside a match.",
    }


def _roster_art_id(deck, art_index=None):
    """The card on the deck's Arena tile.

    DeckTileId is a card (GrpId). DeckArtId is an *art* id, which only names a
    card through Arena's card DB; using it as a card id showed unrelated art.
    """
    summary = deck["summary"]
    tile = summary.get("DeckTileId")
    if type(tile) is int and tile > 0:
        return tile
    ids = [
        card["id"]
        for pile_id in (3, 1)
        for pile in deck.get("piles", [])
        if pile["pile"] == pile_id
        for card in pile["entries"]
        if type(card.get("id")) is int and card["id"] > 0
    ]
    artwork = summary.get("DeckArtId")
    if type(artwork) is int and artwork > 0:
        candidates = (art_index or {}).get(artwork, [])
        chosen = next((g for g in candidates if g in ids), candidates[0] if candidates else None)
        if chosen:
            return chosen
    return ids[0] if ids else None


def execute(db_path, action, selections, request_id, progress, cancelled=lambda: False):
    """Every job uses a fresh native/account connection and this selected DB.

    Cancellation is checked only between decks: an Arena request already sent
    is always allowed to finish and be verified.
    """
    stopped = False
    started = time.monotonic()
    timings = []

    def mark(label):
        timings.append(f"{label} {time.monotonic() - started:.2f}s")

    if game_in_progress(db_path):
        raise dm.DeckManagerError(
            "Finish your game first. Deck Manager can work with Arena again when it ends."
        )
    conn = dm.library_connection(db_path)
    try:
        if action in ("add", "store") and selections:
            from .deck_collections import validate_destination

            validate_destination(conn, selections[0].get("collection_id"))
        with nb.attach() as bridge:
            mark("attached")
            steps = getattr(bridge, "connect_timings", None)
            if steps:
                timings.append("(" + ", ".join(f"{k} {v:.2f}s" for k, v in steps.items()) + ")")
            progress("Reading Arena’s current decks…")
            # A plain load reads Arena's own copy; jobs that change or back up
            # decks start from a server-refreshed list.
            report = bridge.roster(refresh=action != "connect")
            dt.roster_ids(report, fresh=action != "connect")
            mark(f"roster of {len(report['decks'])}")
            arena = report.get("timing_ms") or {}
            if arena:
                timings.append(
                    "(" + ", ".join(f"{k} {v / 1000:.2f}s" for k, v in arena.items()) + ")"
                )
            # Publish the fresh read at once, so a job that stops early (slots
            # full, wrong screen) still replaces an out-of-date status.
            key = _key(db_path)

            def publish(snapshot):
                # Local card lookups may be cold. Never hold up status, cancel or progress.
                current = _public_roster(snapshot)
                current["_account_key"] = bridge.account_key
                with _LOCK:
                    _STATUS[key] = current
                return snapshot

            pair = selections[0].get("duplicate_pair") if selections else None
            previous = roster_snapshot(db_path) if pair else None
            published = publish(report)
            mark("published")
            if action == "reconcile":
                report = dt.reconcile(conn, bridge, report, _resolve_names())
            elif action == "add":
                progress(
                    {
                        "detail": "Preparing the deck with Arena’s importer…",
                        "completed": 0,
                        "total": 3,
                    }
                )
                resolver = _resolve_names()
                report = dt.add_import(
                    conn,
                    bridge,
                    selections[0],
                    request_id,
                    report,
                    resolver,
                    lambda step, detail: progress(
                        {"detail": detail, "completed": step, "total": 3}
                    ),
                    _card_types(),
                    load_aliases=_interchangeable_names,
                )
            elif action in ("backup", "backup_changed"):
                if report.get("deck_screen_open") is not True:
                    raise dm.DeckManagerError(
                        "Open Arena’s Decks screen outside a match to back up decks."
                    )
                ids = [s["id"] for s in selections] if selections else dt.roster_ids(report)
                if action == "backup_changed":
                    ids = dt.changed_decks(conn, bridge.account_key, report)
                if not set(ids) <= set(dt.roster_ids(report)):
                    raise dm.DeckManagerError(
                        "A selected deck is no longer in Arena. Refresh the list."
                    )
                progress(f"Backing up {len(ids)} deck{'s' if len(ids) != 1 else ''}…")
                progress(
                    {"detail": "Reading full deck backups…", "completed": 0, "total": len(ids) * 2}
                )
                archives = []
                for i in range(0, len(ids), BACKUP_BATCH):
                    if cancelled():
                        # Keep the decks already read; they are verified and saved below.
                        stopped, ids = True, ids[:i]
                        break
                    batch = ids[i : i + BACKUP_BATCH]
                    chunk = bridge.archive(batch)
                    if [a["source_snapshot"]["arena_id"] for a in chunk] != batch:
                        raise dm.DeckManagerError("Arena returned a different backup identity.")
                    archives.extend(chunk)
                    read = i + len(batch)
                    progress(
                        {
                            "detail": f"Read {read} of {len(ids)} decks…",
                            "completed": read,
                            "total": len(ids) * 2,
                        }
                    )
                mark(f"read {len(archives)} backups")
                if (
                    len(archives) != len(ids)
                    or [a["source_snapshot"]["arena_id"] for a in archives] != ids
                ):
                    raise dm.DeckManagerError("Arena returned a different backup selection.")
                # Validate every returned archive before publishing the batch.
                from .native_deck_archive import validate_archive

                for archive in archives:
                    validate_archive(archive)
                resolver = _resolve_names()
                for i, archive in enumerate(archives):
                    saved = dt.persist_archive(conn, archive, bridge.account_key, resolver)
                    dt.set_presence(
                        conn,
                        bridge.account_key,
                        archive["source_snapshot"]["arena_id"],
                        saved["id"],
                        "present",
                    )
                    progress(
                        {
                            "detail": f"Verified {i + 1} of {len(ids)} saved backups…",
                            "completed": len(ids) + i + 1,
                            "total": len(ids) * 2,
                        }
                    )
            elif action in ("store", "restore", "delete_arena"):
                resolver = _resolve_names()
                reviewed = {}
                if pair:
                    reviewed = deck_duplicates.check_arena(
                        pair, previous, bridge.account_key, report
                    )
                elif any("cleanup_key" in item for item in selections):
                    # Check the whole selection before moving the first deck.
                    keys = {item["id"]: item.get("cleanup_key") for item in selections}
                    deck_cleanup.check(
                        deck_cleanup.preview(conn, "arena", report["decks"]), list(keys), keys
                    )
                    reviewed = {d["arena_id"]: d for d in report["decks"]}
                for i, selection in enumerate(selections):
                    if i and cancelled():
                        stopped, selections = True, selections[:i]
                        break
                    if game_in_progress(db_path):
                        raise dm.DeckManagerError(
                            "Arena entered a game. Remaining decks were not transferred."
                        )
                    progress(
                        {
                            "detail": (
                                {
                                    "store": "Moving to collection: ",
                                    "delete_arena": "Deleting from Arena: ",
                                    "restore": "Restoring to Arena: ",
                                }[action]
                            )
                            + f"{i + 1} of {len(selections)}…",
                            "completed": i * 3,
                            "total": len(selections) * 3,
                        }
                    )
                    report = dt.transfer(
                        conn,
                        bridge,
                        action,
                        selection,
                        request_id,
                        report,
                        resolver,
                        lambda step, detail: progress(
                            {
                                "detail": f"{i + 1} of {len(selections)} · {detail}",
                                "completed": i * 3 + step,
                                "total": len(selections) * 3,
                            }
                        ),
                        reviewed_snapshot=reviewed.get(selection["id"]),
                    )
                    progress(
                        {
                            "detail": f"Verified {i + 1} of {len(selections)} transfers…",
                            "completed": (i + 1) * 3,
                            "total": len(selections) * 3,
                        }
                    )
                    # Publish completed progress even if the next deck fails.
                    if report is not published:
                        published = publish(report)
            elif action == "favorite":
                # Arena's own star button: one deck, saved and read back by the adapter.
                choice = selections[0]
                if choice["id"] not in dt.roster_ids(report):
                    raise dm.DeckManagerError("This deck is no longer in Arena. Refresh the list.")
                progress(
                    "Adding the deck to Arena’s favorites…"
                    if choice["favorite"]
                    else "Removing the deck from Arena’s favorites…"
                )
                bridge.favorite(choice["id"], choice["favorite"])
                report = bridge.roster()
                dt.roster_ids(report)
            elif action != "connect":
                raise dm.DeckManagerError("Unknown native deck action.")
            mark(action)
            if report is not published:
                publish(report)
            if action in ("backup", "backup_changed"):
                count = len(ids)
            else:
                count = len(selections)
            result = {"count": count, "action": action, "cancelled": stopped}
            if action == "favorite":
                result["favorite"] = selections[0]["favorite"]
            return result
    finally:
        conn.close()
        # Durations only; never deck names or account details.
        mark("total")
        print(f"Deck Manager {action} timings (cumulative): " + ", ".join(timings), file=sys.stderr)


def _adapter_reason(text):
    """Frida reports "Error: <reason>" plus a script stack; keep only the reason."""
    reason = re.split(r"\n|\s+at\s+\S+\s+\(", text, maxsplit=1)[0].strip()
    return reason[len("Error:") :].strip() if reason.startswith("Error:") else reason


def _failure_message(exc, action):
    """The user-facing reason a job failed.

    The adapter's own errors (Frida RPC errors) carry messages written in
    arena_decks.js, such as "Open Arena's Decks screen…"; they contain no deck
    data or credentials, so they are shown as-is.
    """
    if isinstance(exc, (dm.DeckManagerError, ValueError, KeyError)):
        return str(exc).strip("'\"")
    if type(exc).__name__ == "RPCException" and _adapter_reason(str(exc)):
        return _adapter_reason(str(exc))
    if action in ("store", "restore", "delete_arena", "add"):
        return (
            "Arena could not complete this operation. "
            "Refresh and reconcile before repeating a transfer."
        )
    return (
        "Tapps Tracker lost its connection to Arena. Open Arena on the Decks screen "
        "outside a match, then click Rescan Arena."
    )


def start(db_path, payload):
    global _ACTIVE
    action = payload.get("action")
    if action not in (
        "connect",
        "backup",
        "backup_changed",
        "store",
        "restore",
        "reconcile",
        "add",
        "favorite",
        "delete_arena",
    ):
        raise dm.DeckManagerError("Choose a native deck action.")
    request_id = str(uuid.UUID(payload.get("request_id", "")))
    selections = payload.get("decks", [])
    if not isinstance(selections, list) or len(selections) > 2000:
        raise dm.DeckManagerError("Invalid deck selection.")
    if action == "backup_changed" and selections:
        raise dm.DeckManagerError("Changed decks are selected from the refreshed Arena list.")
    clean = []
    if action == "add":
        imported = payload.get("import")
        if not isinstance(imported, dict):
            raise dm.DeckManagerError("An Arena decklist is required.")
        text = imported.get("text")
        name = imported.get("name")
        format_name = imported.get("format_name", "")
        if (
            not isinstance(text, str)
            or not text
            or len(text) > 20000
            or not isinstance(name, str)
            or not name.strip()
            or not isinstance(format_name, str)
        ):
            raise dm.DeckManagerError("Invalid deck name, format or bounded Arena decklist.")
        saved_deck_id = imported.get("saved_deck_id")
        if saved_deck_id is not None:
            saved_deck_id = str(uuid.UUID(saved_deck_id))
        dm.parse_import(text, name, format_name)
        if selections:
            raise dm.DeckManagerError("Direct import accepts one decklist, not a deck selection.")
        clean.append(
            {
                "id": str(uuid.uuid5(uuid.UUID(request_id), "text-import-source")),
                "text": text,
                "name": name.strip(),
                "format_name": format_name,
                **({"saved_deck_id": saved_deck_id} if saved_deck_id else {}),
                # A name the player left blank may be numbered to avoid Arena's names.
                **({"rename_if_taken": True} if imported.get("rename_if_taken") is True else {}),
                **(
                    {"collection_id": imported["collection_id"]}
                    if imported.get("collection_id")
                    else {}
                ),
            }
        )
    destination = {}
    if action == "store" and "collection_id" in payload:
        # One destination for the whole move; None means Unsorted.
        if payload["collection_id"] is not None and not isinstance(payload["collection_id"], str):
            raise dm.DeckManagerError("Choose an existing collection or Unsorted.")
        destination = {"collection_id": payload["collection_id"] or None}
    if action == "store" and payload.get("trash") is True:
        # Move to Trash: back up, remove from Arena, then trash the saved copy.
        destination["trash"] = True
    for item in selections:
        if not isinstance(item, dict):
            raise dm.DeckManagerError("Invalid selected deck.")
        row = {"id": str(uuid.UUID(item.get("id", ""))), **destination}
        if action == "favorite":
            if not isinstance(item.get("favorite"), bool) or len(selections) != 1:
                raise dm.DeckManagerError("Choose one Arena deck to star or unstar.")
            row["favorite"] = item["favorite"]
        if "duplicate_pair" in item:
            if (
                action != "store"
                or len(selections) != 1
                or destination
                or "cleanup_key" in item
                or "revision" in item
            ):
                raise dm.DeckManagerError("A duplicate requires a verified local backup.")
            deck_duplicates.validate_pair([row["id"]], item["duplicate_pair"])
            row["duplicate_pair"] = item["duplicate_pair"]
        if "cleanup_key" in item:
            if (
                action not in ("store", "delete_arena")
                or destination
                or not isinstance(item["cleanup_key"], str)
            ):
                raise dm.DeckManagerError("Invalid Arena cleanup selection.")
            row["cleanup_key"] = item["cleanup_key"]
        if item.get("revision"):
            row["revision"] = str(uuid.UUID(item["revision"]))
        clean.append(row)
    if len({d["id"] for d in clean}) != len(clean) or (
        action in ("store", "restore", "favorite") and not clean
    ):
        raise dm.DeckManagerError("Select at least one distinct deck.")
    if action == "delete_arena" and (
        payload.get("confirm") != "DELETE_WITHOUT_BACKUP"
        or not clean
        or "trash" in payload
        or "collection_id" in payload
        or any(not item.get("cleanup_key") or "revision" in item for item in clean)
    ):
        raise dm.DeckManagerError("Review and confirm deletion from Arena without a local backup.")
    if action == "store" and payload.get("confirm") != "MOVE":
        raise dm.DeckManagerError(
            "Confirm moving the selected decks out of Arena after verified backup."
        )
    with _LOCK:
        if request_id in _JOBS:
            existing = _JOBS[request_id]
            if (
                existing["db"] != _key(db_path)
                or existing["action"] != action
                or existing["selections"] != clean
            ):
                raise dm.DeckManagerError("This request ID was already used for another action.")
            return request_id
        if _ACTIVE:
            raise dm.DeckManagerError("Wait for the current Arena deck operation to finish.")
        for key in list(_JOBS):
            if _JOBS[key]["state"] != "running" and time.monotonic() - _JOBS[key]["created"] > 3600:
                del _JOBS[key]
        _ACTIVE = request_id
        _JOBS[request_id] = {
            "db": _key(db_path),
            "action": action,
            "selections": clean,
            "state": "running",
            "detail": "Contacting Arena…",
            "progress": {"completed": 0, "total": None},
            "created": time.monotonic(),
        }

    def progress(message):
        with _LOCK:
            if isinstance(message, dict):
                _JOBS[request_id]["detail"] = message["detail"]
                _JOBS[request_id]["progress"] = {
                    key: message[key] for key in ("completed", "total")
                }
            else:
                _JOBS[request_id]["detail"] = message

    def run():
        global _ACTIVE
        outcome = {"state": "error", "detail": "Deck operation interrupted."}
        try:
            result = execute(
                db_path,
                action,
                clean,
                request_id,
                progress,
                lambda: _JOBS[request_id].get("cancel", False),
            )
            outcome = {"state": "done", "detail": "Completed.", "result": result}
        except Exception as exc:
            message = _failure_message(exc, action)
            print(f"Deck Manager {action} failed: {type(exc).__name__}: {exc}", file=sys.stderr)
            outcome["detail"] = message
        finally:
            with _FINISHED:
                job = _JOBS[request_id]
                job.update(outcome)
                if job["state"] == "done":
                    total = job["progress"]["total"] or 1
                    job["progress"] = {"completed": total, "total": total}
                _ACTIVE = None
                _FINISHED.notify_all()

    threading.Thread(target=run, name="arena-deck-manager", daemon=True).start()
    return request_id


def arena_deck(db_path, arena_id):
    """One Arena deck's cards from the last roster read. Never contacts Arena."""
    with _LOCK:
        current = _STATUS.get(_key(db_path), {})
        cards = (current.get("_cards") or {}).get(arena_id)
        deck = next((d for d in current.get("decks", []) if d["id"] == arena_id), None)
        refreshed_at = current.get("refreshed_at")
    if cards is None or deck is None:
        return 404, {"error": "Arena hasn’t reported this deck. Click Rescan Arena and try again."}
    from . import deck_manager_api

    resolve = _resolve_names()
    named = [
        {
            **card,
            "name": _card_name(resolve, card["arena_id"]) or f"Card #{card['arena_id']}",
            "set_code": None,
            "collector_number": None,
        }
        for card in cards
    ]
    named = deck_manager_api._with_printings({"cards": named})["cards"]
    return 200, {
        "id": deck["id"],
        "name": deck["name"],
        "format_name": deck["format_name"],
        "refreshed_at": refreshed_at,
        "cards": named,
        "card_info": deck_manager_api._card_info(named),
    }


def handle_get(path, query, db_path):
    if path == "/api/deck-manager/native":
        return 200, status(
            db_path, since=query.get("since", [None])[0], summary=query.get("summary") == ["1"]
        )
    if path == "/api/deck-manager/native/deck":
        return arena_deck(db_path, query.get("id", [""])[0])
    if path == "/api/deck-manager/native/job":
        key = _key(db_path)
        with _FINISHED:
            current = _JOBS.get(query.get("id", [""])[0])
            waited = False
            if (
                current
                and current["db"] == key
                and current["state"] == "running"
                and query.get("wait") == ["1"]
                and _WAITERS.acquire(blocking=False)
            ):
                try:
                    # Sample progress on timeout. Completion wakes every interested tab.
                    _FINISHED.wait_for(lambda: current["state"] != "running", _WAIT_SECONDS)
                    waited = True
                finally:
                    _WAITERS.release()
            job = dict(current or {})
        if not job or job.pop("db") != key:
            return 404, {
                "error": "Deck operation not found. Refresh and reconcile if the tracker restarted."
            }
        job.pop("created", None)
        job.pop("selections", None)
        if waited:
            job["waited"] = True
        return 200, job
    return None


def cancel(db_path, job_id):
    """Ask a running backup or bulk transfer to stop after its current deck."""
    with _LOCK:
        job = _JOBS.get(job_id)
        if not job or job["db"] != _key(db_path):
            raise dm.DeckManagerError("Deck operation not found.")
        if job["state"] == "running" and job["action"] in (
            "backup",
            "backup_changed",
            "store",
            "restore",
            "delete_arena",
        ):
            job["cancel"] = True
            job["detail"] = "Stopping after the current deck…"
        return {"state": job["state"], "cancel": bool(job.get("cancel"))}


def handle_post(path, payload, db_path):
    if path == "/api/deck-manager/native/cancel":
        try:
            if not isinstance(payload, dict) or not isinstance(payload.get("job_id"), str):
                raise dm.DeckManagerError("A deck operation is required.")
            return 200, cancel(db_path, payload["job_id"])
        except dm.DeckManagerError as exc:
            return 404, {"error": str(exc)}
    if path != "/api/deck-manager/native/run":
        return None
    try:
        if not isinstance(payload, dict):
            raise dm.DeckManagerError("Expected a deck action.")
        return 202, {"job_id": start(db_path, payload)}
    except (ValueError, TypeError, AttributeError) as exc:
        return 400, {
            "error": (
                str(exc)
                if isinstance(exc, dm.DeckManagerError)
                else "Invalid deck operation or identity."
            )
        }

"""Matched-scope descriptive samples for Coach. No win notes or win log text leave the tracker."""

from collections import defaultdict, Counter


def latest_games(conn, where, params):
    from .dashboard import _clean_card_name, _is_registered_list_game

    matches = {}
    lists = defaultdict(Counter)
    for game, match, number, name, quantity in conn.execute(
        f"""
        SELECT g.id,g.match_id,g.game_number,c.display_name,c.quantity FROM games g
        JOIN participants p ON p.game_id=g.id AND p.role='player'
        LEFT JOIN game_deck_cards c ON c.participant_id=p.id AND c.deck_zone='deck'
        WHERE {where} ORDER BY COALESCE(g.started_at,g.ended_at),g.id""",
        params,
    ):
        matches[game] = match or game
        if name and _is_registered_list_game(number):
            lists[match or game][_clean_card_name(name)] += quantity
    if not lists:
        return set()
    newest = lists[next(reversed(lists))]
    return {g for g, m in matches.items() if lists.get(m) == newest}


LABELS = {
    "draw": "On the draw",
    "mull": "Mulligan",
    "low": "Kept 0–2 lands",
    "early": "Cast by second own turn",
    "land": "Fewer than three land plays by third own turn",
    "flood": "Flood",
    "screw": "Mana screw",
}


def compare(conn, losses, win_ids):
    from .ai_losses import loss_rows, letter
    from .dashboard import _in_chunks, _visible_events_clause

    wins = loss_rows(conn, win_ids, outcome="win")
    ids = [r["game_id"] for r in losses + wins]
    hands = defaultdict(list)
    events = defaultdict(list)
    counts = {}
    for marks, chunk in _in_chunks(ids):
        for g, name, typ in conn.execute(
            f"""SELECT h.game_id,h.display_name,h.type_category FROM game_opening_hand_cards h
            JOIN participants p ON h.participant_id=p.id AND p.role='player'
            WHERE h.game_id IN ({marks}) ORDER BY h.hand_position""",
            chunk,
        ):
            hands[g].append((name, typ))
        for g, t, k, role, text in conn.execute(
            f"""SELECT game_id,turn_number,event_type,actor_role,text FROM game_events
            WHERE game_id IN ({marks}) AND event_type IN ('turn','cast','land'){_visible_events_clause(conn)} ORDER BY id""",
            chunk,
        ):
            events[g].append((t, k, role, text))
        for g, m in conn.execute(
            f"SELECT game_id,mulligans FROM participants WHERE role='player' AND game_id IN ({marks})",
            chunk,
        ):
            counts[g] = m
    metrics = {k: dict(label=v, loss=[0, 0], win=[0, 0], letters=[]) for k, v in LABELS.items()}
    excluded = []
    for side, rows in (("loss", losses), ("win", wins)):
        for idx, r in enumerate(rows):
            g = r["game_id"]
            log = events[g]
            hand = hands[g]
            r["kept"] = [name for name, _ in hand]
            if (r["total_turns"] or 0) <= 1 or not log:
                if side == "loss":
                    excluded.append(letter(idx))
                    r["limited"] = True
                continue
            facts = {}
            if counts.get(g) is not None:
                facts["mull"] = counts[g] > 0
            if r["went_first"] is not None:
                facts["draw"] = not r["went_first"]
            if hand and all(typ and typ not in ("Other", "Unknown") for _, typ in hand):
                facts["low"] = sum(typ == "Land" for _, typ in hand) <= 2
            if r["lands_seen"] is not None:
                for key in ("flood", "screw"):
                    facts[key] = key in r["flags"]
            turns = [
                t
                for t, k, _, text in log
                if k == "turn" and t and "YOUR TURN" in (text or "").upper()
            ]
            headers = [t for t, k, _, _ in log if k == "turn" and t]
            for n, key, action in ((2, "early", "cast"), (3, "land", "land")):
                if len(turns) < n:
                    continue
                end = turns[n - 1]
                if headers[: end + 1] != list(range(1, end + 2)):
                    continue
                num = sum(
                    1
                    for t, k, role, _ in log
                    if t and t <= end and k == action and role == "player"
                )
                facts[key] = num > 0 if key == "early" else num < 3
            r["development"] = [LABELS[k] for k in ("early", "land") if facts.get(k)]
            for k, v in facts.items():
                metrics[k][side][1] += 1
                if v:
                    metrics[k][side][0] += 1
                    if side == "loss":
                        metrics[k]["letters"].append(letter(idx))
    return {k: v for k, v in metrics.items() if v["loss"][1]}, excluded

"""Best-of-three context shared by the Review queue, Game Detail and Coach."""

from . import match_results, matchup_sideboard


def add_review_context(conn, rows):
    """Keep the Review response free of match ids and player identities."""
    from . import ai_settings, ai_store, dashboard, deck_llm

    matches = {}
    for marks, chunk in dashboard._in_chunks([r["game_id"] for r in rows if r["best_of"] == 3]):
        matches.update(conn.execute(f"SELECT id, match_id FROM games WHERE id IN ({marks})", chunk))
    if not matches:
        return
    held = match_results.columns_ready(conn)
    coach = ai_store.tables_ready(conn) and ai_settings.feature_enabled(
        "match", deck_llm.settings_path()
    )
    summaries = {}
    for marks, chunk in dashboard._in_chunks(sorted(set(filter(None, matches.values())))):
        for mid, number, outcome, stored, saved in conn.execute(
            f"""SELECT g.match_id,g.game_number,g.outcome,
              {"m.match_result" if held else "NULL"}, {"a.game_id" if coach else "NULL"}
              FROM games g LEFT JOIN matches m ON m.id=g.match_id
              {"LEFT JOIN (SELECT DISTINCT game_id FROM ai_reviews WHERE kind='match') a ON a.game_id=g.id" if coach else ""}
              WHERE g.match_id IN ({marks})
              ORDER BY g.match_id,g.game_number,g.started_at""",
            chunk,
        ):
            summary = summaries.setdefault(mid, {"result": stored, "games": [], "review": False})
            summary["games"].append({"number": number, "outcome": outcome})
            if saved:
                summary["review"] = True
    for row in rows:
        context = summaries.get(matches.get(row["game_id"]))
        if context:
            row["match"] = context


def add_details(conn, game, games):
    """Show actual incremental and cumulative swaps. Null means no comparison."""
    mid = game["match_id"]
    stored = None
    if match_results.columns_ready(conn):
        found = conn.execute("SELECT match_result FROM matches WHERE id=?", (mid,)).fetchone()
        stored = found[0] if found else None
    game["match_result"] = matchup_sideboard.match_result(games, stored)
    players = {}
    for gid, pid, first, mulligans, life, other in conn.execute(
        """SELECT g.id,p.id,p.went_first,p.mulligans,p.ending_life,o.ending_life
           FROM games g LEFT JOIN participants p ON p.game_id=g.id AND p.role='player'
           LEFT JOIN participants o ON o.game_id=g.id AND o.role='opponent'
           WHERE g.match_id=?""",
        (mid,),
    ):
        players[gid] = (pid, first, mulligans, life, other)
    lists, _ = matchup_sideboard._decklists(conn, [p[0] for p in players.values() if p[0]])
    mains = {}
    for row in games:
        pid, first, mulligans, life, other = players[row["game_id"]]
        row.update(went_first=first, mulligans=mulligans, player_life=life, opponent_life=other)
        n = row["game_number"]
        if n is None:
            continue
        main = lists.get(str(pid), {}).get("deck")
        mains[n] = main
        for key, base in (("changes", n - 1), ("from_first", 1)):
            if n <= 1:
                continue
            row[key] = None
            if main and mains.get(base):
                plus, minus = matchup_sideboard.swaps_between(mains[base], main)
                row[key] = {
                    "in": matchup_sideboard._lines(plus),
                    "out": matchup_sideboard._lines(minus),
                }

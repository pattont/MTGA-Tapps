from mtga_tracker.mana_odds import handle_get


def test_play_misses_turn_one_draw():
    query = {"size": ["8"], "sources": ["1"], "need": ["1"], "turn": ["1"]}
    code, body = handle_get(query)
    assert code == 200
    assert body["rows"][:3] == [
        {"sources": 0, "play": 0, "draw": 0},
        {"sources": 1, "play": 7 / 8, "draw": 1},
        {"sources": 2, "play": 1, "draw": 1},
    ]
    assert handle_get({**query, "turn": ["0"]})[0] == 400
    assert handle_get({**query, "size": ["500000"]})[0] == 400
    assert handle_get({})[0] == 400

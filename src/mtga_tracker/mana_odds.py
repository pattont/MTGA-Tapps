"""Exact source availability in a random seven and normal draw steps."""

from typing import Any, Dict, List, Tuple

from .draw_quality import hypergeom_tail_at_least


def handle_get(query: Dict[str, List[str]]) -> Tuple[int, Dict[str, Any]]:
    try:
        size, sources, need, turn = (int(query[k][0]) for k in ("size", "sources", "need", "turn"))
        if not (7 <= size <= 250 and 0 <= sources <= size and 1 <= need <= 10 and 1 <= turn <= 10):
            raise ValueError()
    except (KeyError, ValueError, TypeError, IndexError):
        return 400, {"error": "Invalid deck size, source count, target or turn."}

    def chance(draws: int, count: int) -> float:
        return hypergeom_tail_at_least(
            need, population_size=size, success_count=count, draw_count=min(draws, size)
        )

    return 200, {
        "rows": [
            {"sources": n, "play": chance(6 + turn, n), "draw": chance(7 + turn, n)}
            for n in range(max(0, sources - 2), min(size, sources + 2) + 1)
        ]
    }

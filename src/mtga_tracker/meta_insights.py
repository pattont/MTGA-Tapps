"""Extras for Personal Meta, scoped to the same two filtered sets of games."""

from collections import Counter, defaultdict
from datetime import date, timedelta

from . import dashboard, matchup_overview
from .colors import colors_in_name, normalize_colors


def collect(conn, games, labels, windows):
    """Use partial weeks at each window's left edge. Bound very long custom ranges."""
    weeks = []
    span = (windows[0][1] - windows[0][0]).days + 1
    step = max(1, (span + 90) // 91) * 7
    bins = {}
    for first, last in reversed(windows):
        for offset in reversed(range(0, span, step)):
            end = last - timedelta(days=offset)
            start = max(first, end - timedelta(days=step - 1))
            bins[first, offset // step] = len(weeks)
            weeks.append(dict(first=start.isoformat(), last=end.isoformat(), games=0))

    counts = defaultdict(Counter)
    opponents = {}
    names = defaultdict(set)
    plans = defaultdict(set)
    for started, pid, name, deck, bo3 in games:
        day = date.fromisoformat(started[:10])
        current = day >= windows[0][0]
        first, last = windows[0 if current else 1]
        index = bins[first, (last - day).days // step]
        weeks[index]["games"] += 1
        group = labels[name].casefold() if name else None
        counts[group][index] += 1
        if group:
            opponents[pid] = (group, current)
            names[group, current].add(name)
            if current and bo3 and deck and deck != "(unknown)":
                plans[group].add(deck)
    cards = matchup_overview._cards(conn, opponents)
    status = matchup_overview._plans(conn, set().union(*plans.values()))
    extras = {}
    for group, series in counts.items():
        active = names[group, True] or names[group, False]
        colors = [set(colors_in_name(name)) for name in active]
        extras[group] = {
            "trend": [series[i] for i in range(len(weeks))],
            "card": cards.get((group, True)) or cards.get((group, False)),
            "colors": normalize_colors("".join(set.intersection(*colors))) if colors else "",
            "plans": (
                {deck: status(deck, labels[min(active)], True) for deck in sorted(plans[group])}
                if status
                else {}
            ),
        }
    return weeks, extras

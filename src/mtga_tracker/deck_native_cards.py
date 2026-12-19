"""Reusable, file-scoped Arena card metadata for native deck jobs."""

import threading

_CARDS_LOCK = threading.Lock()
_CARDS = None
_CARDS_KEY = None


def _cards():
    """One generation of local lookups. No connection or Arena session is retained."""
    global _CARDS, _CARDS_KEY
    from .card_database import CardDatabase

    with _CARDS_LOCK:
        candidate = CardDatabase()
        path = candidate._resolve_mtga_db_path()
        if not path:
            return candidate
        stat = path.stat()
        key = (path, stat.st_mtime_ns, stat.st_size)
        if key != _CARDS_KEY:
            _CARDS, _CARDS_KEY = candidate, key
        return _CARDS


def art_lookup():
    """ArtId index and card-name resolver from Arena's card DB; empty without it."""
    try:
        cards = _cards()
        return cards.grp_ids_by_art_id(), cards.get_card_name
    except Exception:
        return {}, None


def card_types():
    try:
        return _cards().get_card_type_category
    except Exception:
        return None


def resolve_names():
    try:
        return _cards().get_card_name
    except Exception:
        return None


def interchangeable_names():
    try:
        return _cards().interchangeable_name_index()
    except Exception:
        return {}

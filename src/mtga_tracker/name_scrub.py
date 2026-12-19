"""Player names out of text: the deck report's notes and tags, and the free
text of everything sent to an AI provider (``ai_prompts._free_text``).

One rule, the same as the dashboard's share/names.ts (both read
``tests/fixtures/name_rule_cases.json``):

- The name and the text are composed (NFC) first; apostrophe forms (' ’ ‘ ʼ)
  match each other, any run of whitespace matches the spaces in a name of
  several words, case is ignored, and Turkish İ / ı match i / I.
- In spaced scripts the name must be a whole word, possibly with a possessive
  ('s, ’s, a trailing '): "Bob's" goes, "Bobby" and "time" (for "Tim") stay.
  In unspaced scripts (Chinese, Japanese, Korean, Thai and their neighbours)
  the name matches anywhere.
- Text inside ``[...]`` (a card name), any link or domain, the product name
  and its X handle are never altered.
- Every name is replaced in one pass, the longer name first, so one
  replacement never rewrites another's output.

The opponent's name becomes "Opponent" (its possessive kept: "Opponent's");
the player's own becomes "you", or "your" for a possessive, with a capital at
the start of a sentence. A name shorter than two characters is ignored.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Dict, List, Optional, Pattern, Sequence, Tuple

PRODUCT_NAME = "Tapps Tracker"
X_HANDLE = "@tappstracker"

OPPONENT_WORD = "Opponent"

_APOSTROPHES = "'’‘ʼ"
_MIN_NAME = 2

#: Scripts written without spaces between words: a name there matches anywhere.
_UNSPACED = re.compile(
    "["
    "฀-๿"  # Thai
    "຀-໿"  # Lao
    "က-႟"  # Myanmar
    "ᄀ-ᇿ"  # Hangul Jamo
    "ក-៿"  # Khmer
    "぀-ゟ"  # Hiragana
    "゠-ヿ"  # Katakana
    "㄰-㆏"  # Hangul compatibility Jamo
    "ㇰ-ㇿ"  # Katakana phonetic extensions
    "㐀-䶿"  # Han extension A
    "一-鿿"  # Han
    "가-힯"  # Hangul syllables
    "豈-﫿"  # Han compatibility
    "ｦ-ﾟ"  # Half-width Katakana
    "\U00020000-\U0002ebef"  # Han extensions B-F
    "]"
)

#: Endings a bare domain is recognised by (share/links.ts).
_KNOWN_ENDINGS = (
    "com|net|org|edu|gov|io|gg|tv|me|co|ly|be|gl|app|dev|info|biz|xyz|live|link|uk|us|ca|de|"
    "fr|jp|au|nl|es|it|eu"
)
_LINKS = re.compile(
    r'https?://[^\s<>"]+'
    r"|(?<![\w@.-])(?:[^\W_](?:(?:[^\W_]|-)*[^\W_])?\.)+(?:" + _KNOWN_ENDINGS + r")"
    r"(?:\.[a-z]{2})?(?![^\W_]|-)(?:/[^\s<>\"]*)?",
    re.IGNORECASE,
)
_TRAILING = ".,;:!?'\"’”)\\]}>"
_BRACKETS = re.compile(r"\[[^\[\]\n]*\]")


class NameLeft(ValueError):
    """A name is still in text that must not carry one (raised by callers that fail closed)."""


def _compose(text: Optional[str]) -> str:
    return unicodedata.normalize("NFC", str(text or ""))


def _char_pattern(ch: str) -> str:
    if ch in _APOSTROPHES:
        return f"[{_APOSTROPHES}]"
    if ch in "iIıİ":
        return "[iIıİ]"
    if ch in "ßẞ":
        return "(?:ß|ẞ|ss)"
    return re.escape(ch)


def _words(name: Optional[str]) -> List[str]:
    return _compose(name).split()


def _usable(name: Optional[str]) -> bool:
    return len("".join(_words(name))) >= _MIN_NAME


def _name_pattern(name: str, group: str) -> str:
    words = _words(name)
    body = r"\s+".join("".join(_char_pattern(ch) for ch in word) for word in words)
    if _UNSPACED.search("".join(words)):
        return f"(?P<{group}>{body})"
    return f"(?<!\\w)(?P<{group}>{body})(?P<{group}s>[{_APOSTROPHES}]s?)?(?!\\w)"


def _matcher(names: Sequence[Tuple[str, str]]) -> Optional[Tuple[Pattern[str], Dict[str, str]]]:
    """One pattern for every (role, name): the longer name first, so "Bob
    Smith" wins over "Bob". Returns the pattern and each group's role."""
    seen = set()
    parts: List[Tuple[int, str, str]] = []
    for role, name in names:
        if not _usable(name):
            continue
        key = (role, " ".join(_words(name)).casefold())
        if key in seen:
            continue
        seen.add(key)
        parts.append((len(_compose(name).strip()), role, name))
    if not parts:
        return None
    parts.sort(key=lambda part: -part[0])
    roles: Dict[str, str] = {}
    patterns = []
    for index, (_length, role, name) in enumerate(parts):
        group = f"n{index}"
        roles[group] = role
        patterns.append(_name_pattern(name, group))
    return re.compile("|".join(patterns), re.IGNORECASE), roles


def _protected(text: str) -> List[Tuple[int, int]]:
    """Ranges never touched: links and domains, card names in brackets, the
    product name and its X handle."""
    ranges: List[Tuple[int, int]] = []
    for match in _LINKS.finditer(text):
        start, end = match.start(), match.end()
        while end > start + 1 and text[end - 1] in _TRAILING:
            end -= 1
        ranges.append((start, end))
    for match in _BRACKETS.finditer(text):
        ranges.append((match.start(), match.end()))
    for fixed in (PRODUCT_NAME, X_HANDLE):
        for match in re.finditer(re.escape(fixed), text, re.IGNORECASE):
            ranges.append((match.start(), match.end()))
    return ranges


def _overlaps(ranges: List[Tuple[int, int]], start: int, end: int) -> bool:
    return any(start < r_end and end > r_start for r_start, r_end in ranges)


def _opens_sentence(before: str) -> bool:
    return (
        before.strip() == ""
        or re.search(r"[.!?]\s*$", before) is not None
        or re.search(r"\n[ \t]*$", before) is not None
    )


def _found(match: "re.Match[str]", roles: Dict[str, str]) -> Tuple[str, str, str]:
    """(group, role, possessive) of the name a match found."""
    for group, role in roles.items():
        if match.group(group) is not None:
            possessive = match.groupdict().get(f"{group}s") or ""
            return group, role, possessive
    raise AssertionError("a match always has a name group")


def scrub(
    text: Optional[str], *, opponent_names: Sequence[str], player_names: Sequence[str]
) -> str:
    """The text (composed, NFC) with the opponent's names as "Opponent" and the
    player's own as "you" / "your"."""
    source = _compose(text)
    if not source:
        return source
    names = [("opp", name) for name in opponent_names or ()] + [
        ("me", name) for name in player_names or ()
    ]
    # Most deck labels contain neither player. Avoid compiling a different
    # regex per game when even the first word of each name is absent. Only
    # ASCII on BOTH sides makes this literal test safe (e.g. İ, ß and ’).
    if source.isascii():
        lower = source.lower()
        if all(
            not name or (name.isascii() and name.strip() and name.split()[0].lower() not in lower)
            for _, name in names
        ):
            return source
    built = _matcher(names)
    if built is None:
        return source
    pattern, roles = built
    keep = _protected(source)

    def replace(match: "re.Match[str]") -> str:
        if _overlaps(keep, match.start(), match.end()):
            return match.group(0)
        _group, role, possessive = _found(match, roles)
        if role == "opp":
            return f"{OPPONENT_WORD}{possessive}"
        word = "your" if possessive else "you"
        if _opens_sentence(source[: match.start()]):
            word = word[0].upper() + word[1:]
        return word

    return pattern.sub(replace, source)


def find_names(text: Optional[str], names: Sequence[str]) -> List[str]:
    """The names (as given) still in the text under the same rule, outside the
    ranges the rule never touches. Empty when none is left."""
    source = _compose(text)
    left: List[str] = []
    keep = _protected(source)
    for name in names or ():
        built = _matcher([("opp", name)])
        if built is None:
            continue
        pattern, _roles = built
        if any(not _overlaps(keep, m.start(), m.end()) for m in pattern.finditer(source)):
            left.append(name)
    return left

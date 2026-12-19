"""Pure card-count parsing for the collection exporter. See collection_export for attribution."""

import heapq
import re
import struct
from dataclasses import dataclass, field
from typing import Dict, Iterable, Iterator, List, Tuple

MIN_ARENA_ID = 1000
MAX_ARENA_ID = 900_000
MIN_QTY = 1
MAX_QTY = 400
MIN_BLOCK_SIZE = 50
MAX_GAP = 64
STRIDES_WORDS = (2, 3, 4)

# A card id is at least 1000 and below 900000, its count is 1..400.
# In little endian, byte 2 of an id is either 1..13 or zero with byte 1
# at least 3. The next word's bytes 2 and 1 are zero and at most 1.
# The two regexes test just these necessary conditions. In each, the
# ranges are disjoint, so a match cannot hide an overlapping match.
_LOW_IDS = re.compile(rb"[\x03-\xff][\x00-\x01]")
_HIGH_IDS = re.compile(rb"[\x01-\x0d]\x00")
_PAIR = struct.Struct("<II")
_CHUNK = 1024 * 1024


def _candidate_pairs(data: bytes) -> Iterator[Tuple[int, int, int]]:
    """Decode only plausible adjacent words, in order, with bounded scratch space."""
    end = len(data) // 4 * 4
    for start in range(0, end, _CHUNK):
        # Include the following word so a pair can straddle a chunk boundary.
        limit = min(start + _CHUNK + 4, end)
        low = data[start + 1 : limit : 4]
        high = data[start + 2 : limit : 4]
        lows = (m.start() for m in _LOW_IDS.finditer(low) if high[m.start()] == 0)
        highs = (m.start() for m in _HIGH_IDS.finditer(high))
        for i in heapq.merge(lows, highs):
            pos = start + 4 * i
            key, qty = _PAIR.unpack_from(data, pos)
            if MIN_ARENA_ID <= key < MAX_ARENA_ID and MIN_QTY <= qty <= MAX_QTY:
                yield pos // 4, key, qty


@dataclass
class _BlockRun:
    """One alignment of one stride. Keep the first count for duplicate ids."""

    last: int = 0
    current: Dict[int, int] = field(default_factory=dict)
    duplicates: int = 0
    blocks: List[Tuple[Dict[int, int], int]] = field(default_factory=list)

    def flush(self) -> None:
        if len(self.current) >= MIN_BLOCK_SIZE:
            self.blocks.append((self.current, self.duplicates))
        self.current = {}
        self.duplicates = 0


def extract_blocks(data: bytes) -> List[Tuple[Dict[int, int], int]]:
    """Share one pass over possible card pairs across all strides and alignments."""
    runs = [[_BlockRun() for _ in range(stride)] for stride in STRIDES_WORDS]
    for i, key, qty in _candidate_pairs(data):
        for stride, group in zip(STRIDES_WORDS, runs):
            run = group[i % stride]
            # The gap counts missed pairs strictly between two hits.
            if i - run.last > (MAX_GAP + 1) * stride:
                run.flush()
            if key in run.current:
                run.duplicates += 1
            else:
                run.current[key] = qty
            run.last = i

    # Scoring breaks ties by discovery order (stride, then offset, then position).
    blocks = []
    for group in runs:
        for run in group:
            run.flush()
            blocks.extend(run.blocks)
    return blocks


class AnchorSearch:
    """Find the known card ids in a buffer, including unaligned and overlapping hits."""

    def __init__(self, ids: Iterable[int]):
        groups: Dict[bytes, List[bytes]] = {}
        for arena_id in ids:
            key = struct.pack("<I", arena_id)
            groups.setdefault(key[2:], []).append(key)

        self.grouped: List[re.Pattern] = []
        self.single: List[bytes] = []
        for suffix, keys in groups.items():
            if suffix[0] != 0 and len(keys) > 1:
                # Most ids share the same high word. A nonzero byte then zero
                # cannot overlap itself. Find that suffix once for the group
                # and check the four bytes ending there against the exact ids.
                ids_pattern = b"|".join(map(re.escape, keys))
                self.grouped.append(re.compile(re.escape(suffix) + b"(?<=" + ids_pattern + b")"))
            else:
                # Two zero bytes can overlap. Retain the individual search.
                self.single.extend(keys)

    def _positions(self, data: bytes) -> Iterator[int]:
        for group in self.grouped:
            for match in group.finditer(data):
                yield match.end() - 4
        for key in self.single:
            pos = data.find(key)
            while pos != -1:
                yield pos
                pos = data.find(key, pos + 1)

    def hits(self, data: bytes) -> List[int]:
        return [
            pos
            for pos in self._positions(data)
            if pos + _PAIR.size <= len(data)
            and MIN_QTY <= _PAIR.unpack_from(data, pos)[1] <= MAX_QTY
        ]

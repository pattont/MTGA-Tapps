"""Compare the sparse collection parser to exhaustive walks on synthetic data."""

import random
import struct

import pytest

from mtga_tracker import collection_blocks as blocks, collection_export as ce


def _reference(data):
    words = struct.unpack_from(f"<{len(data) // 4}I", data)
    found = []
    for stride in (2, 3, 4):
        for offset in range(stride):
            counts = {}
            duplicates = misses = 0
            for i in range(offset, len(words) - 1, stride):
                key, qty = words[i : i + 2]
                if 1000 <= key < 900000 and 1 <= qty <= 400:
                    duplicates += key in counts
                    counts.setdefault(key, qty)
                    misses = 0
                else:
                    misses += 1
                    if misses > 64:
                        if len(counts) >= 50:
                            found.append((counts, duplicates))
                        counts = {}
                        duplicates = misses = 0
            if len(counts) >= 50:
                found.append((counts, duplicates))
    return found


@pytest.mark.parametrize("stride", [2, 3, 4])
def test_same_blocks_across_chunks_and_gaps(monkeypatch, stride):
    monkeypatch.setattr(blocks, "_CHUNK", 256)
    rng = random.Random(80)
    for offset in range(stride):
        data = bytearray(rng.randbytes(4 * offset))
        for gap in [0, 64, 65]:
            data.extend(bytes(4 * stride * gap))
            for key in [999, 1000, 65535, 65536, 899999, 900000, 1000, *range(65500, 65600)]:
                qty = rng.choice([0, 1, 2, 4, 255, 256, 400, 401])
                data.extend(struct.pack("<II", key, qty))
                data.extend(rng.randbytes(4 * (stride - 2)))
        data.extend(b"abc")
        expected = _reference(data)
        assert expected and ce.extract_blocks(bytes(data)) == expected


def test_grouped_and_individual_search_match_every_byte():
    ids = [1024, 65535, 65536, 65537, 0x15B2A, 0x15C24, 899999]
    data = b"x" + b"".join(
        struct.pack("<II", key, qty) + b"z" for key in ids + [70000] for qty in [0, 1, 400, 401]
    )
    data += struct.pack("<I", 65537) + b"xx"
    expected = []
    for pos in range(len(data) - 7):
        key, qty = struct.unpack_from("<II", data, pos)
        if key in ids and 1 <= qty <= 400:
            expected.append(pos)
    assert sorted(blocks.AnchorSearch(ids).hits(data)) == expected


def test_progress_counts_bytes_and_skips_duplicate_percentages(monkeypatch):
    class Regions:
        def readable_regions(self):
            return [(1, 1), (2, 4), (3, 495), (4, 500)]

        def read_bytes(self, address, length):
            return bytes(length)

    monkeypatch.setattr(ce, "known_arena_ids", lambda _: set())
    monkeypatch.setattr(ce, "derive_anchors", lambda _: [])
    messages = []
    with pytest.raises(ce.CollectionNotFound):
        ce.scan_collection(None, memory=Regions(), progress=messages.append)
    assert [m.split()[-1] for m in messages if m.endswith("%")] == ["0%", "50%", "0%", "50%"]

import pytest

from mtga_tracker.format_normalizer import deck_pool


@pytest.mark.parametrize(
    "raw, pool",
    [
        ("Ladder", "standard"),
        ("Traditional_Ladder", "standard"),
        ("Play", "standard"),
        ("Explorer_Ladder", "explorer"),
        ("Pioneer_Play", "explorer"),
        ("Traditional_Historic_Ladder", "historic"),
        ("Timeless_Ladder", "timeless"),
        ("Alchemy_Ladder", "alchemy"),
        ("Play_Brawl_Historic", "brawl"),
        ("Brawl_Ladder", "brawl"),
        ("Play_Brawl", "brawl"),
        ("PremierDraft_FDN_20261101", None),
        ("Sealed_FDN_20261101", None),
        ("CubeDraft_Powered_20260908", None),
        ("MWM_Brawl_20261101", None),
        ("MWM_Historic_20261101", None),
        ("Jump_In_2024", None),
        ("ColorChallenge", None),
        ("DirectGame", None),
        ("Some_New_Queue", None),
        ("", None),
        (None, None),
    ],
)
def test_deck_pool(raw, pool):
    assert deck_pool(raw) == pool

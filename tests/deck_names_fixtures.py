"""A made-up deck-names file (schema 1) shared by the deck-names tests.

Every share and play count here is invented. Tests that damage the file work on
``copy.deepcopy(SAMPLE_FILE)``, never on this dict itself.
"""

SAMPLE_FILE = {
    "schema": 1,
    "built": "2026-11-27",
    "sources": ["made-up ladder data", "made-up rules"],
    "formats": {
        "standard": {
            "rules": [
                {
                    "name": "Energy",
                    "color": True,
                    "own": True,
                    "all": ["guide of souls"],
                    "any": [["amped raiders", "static prison"]],
                    "two": [["galvanic discharge", "ocelot pride", "ajani, nacatl pariah"]],
                    "none": ["ethereal armor"],
                },
                {
                    "name": "Prowess",
                    "color": True,
                    "own": False,
                    "all": ["monastery swiftspear", "slickshot show-off"],
                },
            ],
            "roles": {
                "Aggro": ["monastery swiftspear", "heartfire hero", "emberheart challenger"],
                "Control": [
                    "no more lies",
                    "memory deluge",
                    "sunfall",
                    "temporary lockdown",
                    "three steps ahead",
                ],
            },
            "makeup": {
                "aggro_creatures": 0.5,
                "aggro_mana": 2.3,
                "control_creatures": 0.2,
                "control_creatures_with_spells": 0.25,
                "control_spells": 0.4,
                "provisional": False,
            },
            "periods": [
                {
                    "id": 1,
                    "start": "2026-10-01T16:00:00+00:00",
                    "end": "2026-11-10T16:00:00+00:00",
                    "decks": [
                        {
                            "name": "Mono-White Auras",
                            "played": 9000,
                            "colors": "W",
                            "plain": False,
                            "cards": {
                                "ethereal armor": 0.97,
                                "sentinel of the nameless city": 0.6,
                                "audacity": 0.9,
                                "sheltered by ghosts": 0.85,
                                "shared card": 0.4,
                            },
                        },
                        {
                            "name": "Izzet Prowess",
                            "played": 7000,
                            "colors": "UR",
                            "plain": False,
                            "cards": {
                                "monastery swiftspear": 0.95,
                                "slickshot show-off": 0.9,
                                "opt": 0.8,
                                "stormchaser's talent": 0.7,
                                "shared card": 0.08,
                            },
                        },
                        {
                            "name": "Mardu",
                            "played": 3000,
                            "colors": "WBR",
                            "plain": True,
                            "cards": {
                                "guide of souls": 0.9,
                                "ocelot pride": 0.75,
                                "galvanic discharge": 0.8,
                                "static prison": 0.5,
                            },
                        },
                    ],
                },
                {
                    "id": 2,
                    "start": "2026-11-10T16:00:00+00:00",
                    "end": None,
                    "decks": [
                        {
                            "name": "Mono-White Auras",
                            "played": 12345,
                            "colors": "W",
                            "plain": False,
                            "cards": {
                                "ethereal armor": 0.97,
                                "sentinel of the nameless city": 0.65,
                                "audacity": 0.92,
                                "sheltered by ghosts": 0.88,
                                "kayla's reconstruction": 0.3,
                                "shared card": 0.5,
                            },
                        },
                        {
                            "name": "Izzet Prowess",
                            "played": 8000,
                            "colors": "UR",
                            "plain": False,
                            "cards": {
                                "monastery swiftspear": 0.96,
                                "slickshot show-off": 0.91,
                                "opt": 0.82,
                                "stormchaser's talent": 0.72,
                                "shared card": 0.1,
                            },
                        },
                        {
                            "name": "Mardu",
                            "played": 4000,
                            "colors": "WBR",
                            "plain": True,
                            "cards": {
                                "guide of souls": 0.92,
                                "ocelot pride": 0.8,
                                "galvanic discharge": 0.85,
                                "amped raiders": 0.55,
                                "shared card": 0.06,
                            },
                        },
                    ],
                },
            ],
        },
        "brawl": {
            "roles": {
                "Aggro": ["heartfire hero", "emberheart challenger", "manifold mouse"],
                "Control": ["sunfall", "memory deluge", "no more lies"],
            },
            "makeup": {
                "aggro_creatures": 0.45,
                "aggro_mana": 2.8,
                "control_creatures": 0.18,
                "control_creatures_with_spells": 0.25,
                "control_spells": 0.35,
                "provisional": True,
            },
        },
    },
}

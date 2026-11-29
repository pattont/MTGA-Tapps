# Deck naming rules of our own

`scripts/build_deck_names.py` reads this folder when it builds `deck_names.json`, the
file the tracker uses to name an opponent's deck.

- **Rules:** a rule of our own goes in `deck_rules/<pool>/<Name>.json`, where `<pool>` is
  `standard`, `alchemy`, `explorer`, `historic` or `timeless`. It uses MTGOFormatData's
  archetype shape (`Name`, `IncludeColorInName`, `Conditions`, optional `Variants`). The
  builder reads it as one of the format's own rules: it goes in ahead of the borrowed
  rules and is never vetted against the ladder lists.
- **Aliases:** `aliases.json` maps a ladder deck name to the name it should become, so two
  names for the same deck end up as one entry, for example
  `{"Orzhov Aristocrats": "Orzhov Sacrifice"}`.
- **Type aliases** are not here: a type that is another type under another name
  ("Lifedrain" is "Lifegain") goes in `TYPE_ALIASES` in `src/mtga_tracker/deck_names.py`,
  which covers every colour combination, the rules, Deck AI's names and names already
  stored. The builder applies it to ladder names too.

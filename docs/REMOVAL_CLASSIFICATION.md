# Removal / Wipe / Bounce / Counter Classification

The Combat & Resources panel's interaction stats come from text-based
classification (`removal_classifier.py`): a card's role is what its rules
text says, decided once per card. This file is the decision ledger — what
was ruled, why, and what's still open. **When a game's numbers look wrong,
check the card against these rules first, then add a case to Open Questions
below and raise it for a ruling.**

## Decided rules

| Rule | Ruling | Decided |
| --- | --- | --- |
| Battlefield removal ("destroy/exile target creature/permanent/…") | **Removal** | original design |
| Land destruction (incl. "target nonbasic land") | **Not counted** (event-based lands-lost stat covers it) | original design |
| Graveyard/hand/library effects ("exile target card from a graveyard") | **Not removal** — battlefield removal never targets a "card" | 2026-08-29 |
| Edicts ("target opponent exiles/sacrifices a creature of their choice") | **Removal** (Strategic Betrayal, Tribute to Hunger, Pick Your Poison, Sothera) | 2026-08-29 (Travis) |
| State-qualified sweeps ("destroy all tapped/untapped/attacking creatures") | **Removal, not wipe** — Split Up usually kills half a board | 2026-08-29 (Travis) |
| Conditional sweepers (damage-to-each, mass -X/-X, type-qualified destruction: Fire Magic, Desolation of Smaug) | **Judged by outcome**: board actually cleared → wipe; any survivor → removal. Historical games (no outcome data) default to removal. | 2026-08-29 (Travis) |
| Unconditional wipes vs indestructible (Ultima) | **Still a wipe** — no toughness beats "destroy all"; the survivor just doesn't appear in Creatures Lost to Removal | 2026-08-29 (Travis) |
| Temporary exile / O-Ring shells ("exile target … until this leaves") | **Removal** (leans-yes; see open questions) | 2026-08-29 (Travis, provisional) |
| Self-blink ("exile target creature **you control** …") | **Not counted** — protecting your own permanent | 2026-08-29 |
| Airbend (Avatar set: exile, owner may recast for {2}) | **Bounce** on the battlefield reading | 2026-08-29 (Travis) |
| Mass bounce subsets (Aetherize "all attacking creatures") | **Bounce** | 2026-08-29 |
| Hand disruption ("target opponent exiles/discards a card from their hand") | **Not removal** | 2026-08-29 |
| Deathtouch reminder text ("enough to destroy it") | **Not counted** (reminder text never matches) | original design |

## Open questions

- **Temporary exile as its own category?** O-Ring effects count as removal
  today, but enchantment removal on the shell gives the card back free —
  arguably its own stat. (Travis, undecided.)
- **Airbend on the stack** acts as a counterspell, not bounce. Text-based
  classification can't split one card's roles by zone; airbend cards count
  as bounce regardless of how they were used.
- **Activated-ability interaction on permanents**: a card is counted when
  PLAYED, even if its removal is an activated ability that never fired
  (text-based design). Ugin's cast trigger makes this mostly right.
- **Conditional sweepers drawn but not played** have no outcome to judge —
  they count as removal-in-hand (the conservative default).
- **Outcome detection mechanics**: the tracker snapshots the battlefield's
  creatures when a conditional sweeper is cast and rules wipe-vs-removal at
  the next turn header (or game end). Blinked/phased creatures returning
  after the verdict aren't re-litigated.

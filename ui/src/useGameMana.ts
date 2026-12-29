import { useEffect, useState } from 'react';
import type { GameDetail } from './api';
import { fetchManaCosts, seedManaCosts, type CardManaInfo } from './manaCosts';

export function useGameMana(loadedDetail: GameDetail | null, playedOnly = false) {
  // Mana costs for both seats' played cards feed the mana-value rows in
  // Combat & Resources: Arena-derived payload costs first, Scryfall for gaps.
  const [manaCosts, setManaCosts] = useState<Map<string, CardManaInfo | null>>(() => new Map());
  useEffect(() => {
    if (!loadedDetail) {
      return;
    }
    let cancelled = false;
    seedManaCosts(loadedDetail.card_mana);
    const names = Array.from(
      new Set(
        [
          ...loadedDetail.cards_played,
          ...loadedDetail.opponent_cards,
          ...(playedOnly ? [] : [...loadedDetail.opening_hand, ...loadedDetail.drawn, ...(loadedDetail.deck_cards ?? [])]),
        ].map((row) => row.display_name),
      ),
    );
    void fetchManaCosts(names).then((map) => {
      if (!cancelled) {
        setManaCosts(map);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadedDetail, playedOnly]);
  return manaCosts;
}

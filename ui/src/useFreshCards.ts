import { useEffect, useRef, useState } from 'react';
import type { LiveSeenCard } from './api';

const EMPTY = new Set<string>();

/** Only increased play counts flash. Identical polls must not cancel the expiry. */
export function useFreshCards(cards: LiveSeenCard[], game: string | null): Set<string> {
  const counts = useRef<{ game: string | null; seen: Map<string, number> } | null>(null);
  const [flash, setFlash] = useState<{ game: string | null; names: Set<string> } | null>(null);
  useEffect(() => {
    const before = counts.current;
    counts.current = { game, seen: new Map(cards.map(card => [card.name, card.count])) };
    if (!before || before.game !== game) return;
    const changed = cards.filter(card => card.count > (before.seen.get(card.name) ?? 0));
    if (changed.length) setFlash({ game, names: new Set(changed.map(card => card.name)) });
  }, [cards, game]);
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 4000);
    return () => window.clearTimeout(timer);
  }, [flash]);
  return flash?.game === game ? flash.names : EMPTY;
}

import { useEffect, useRef, useState } from 'preact/hooks';
import { freshPlays } from './opponentModel';
import type { OpponentCard, OverlayOpponent } from './types';

/** How long a new play stays highlighted (and the folded rail, or the bar's button, pulses). */
export const FRESH_MS = 4000;

/**
 * The opponent's new plays for a moment: `fresh` holds the names whose play
 * count just went up, and `pulse` is true when one of them is new this
 * game. Between games the block is gone, so a new game starts from nothing.
 */
export function useFreshPlays(opponent: OverlayOpponent | null): { fresh: Set<string>; pulse: boolean } {
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [pulse, setPulse] = useState(false);
  const lastSeen = useRef<OpponentCard[] | null>(null);
  useEffect(() => {
    const cards = opponent?.seen ?? [];
    const before = lastSeen.current;
    lastSeen.current = opponent ? cards : null;
    // The first look at a game is the game so far, not news.
    const changed = freshPlays(before, cards);
    if (changed.length === 0) return undefined;
    const known = new Set(before?.map((card) => card.name));
    setFresh(new Set(changed));
    setPulse(changed.some((name) => !known.has(name)));
    const timer = setTimeout(() => {
      setFresh(new Set());
      setPulse(false);
    }, FRESH_MS);
    return () => clearTimeout(timer);
  }, [opponent?.seen]);
  return { fresh, pulse };
}

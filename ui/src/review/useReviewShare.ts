import { useCallback, useRef, useState } from 'react';
import type { GameDetail, GameShare } from '../api';
import type { GameLoads } from './gameLoads';

export interface ReviewShareState {
  gameId: string;
  opener: HTMLElement | null;
  /** Each opening's own number: a late answer for an earlier one is dropped. */
  attempt: number;
  extras: Promise<GameShare | null>;
  /** The game page's payload the dialog is built from, once read. */
  detail: GameDetail | null;
  /** The dialog is on screen (the pill stops showing it is busy). */
  ready: boolean;
  error: string | null;
}

/**
 * "Share this game" from the Review page: the pill asks for the game's
 * payload (the recap's read when it already has it) and its share extras,
 * then the dialog opens over the page. Focus goes back to the pill.
 */
export function useReviewShare(loads: GameLoads) {
  const [share, setShare] = useState<ReviewShareState | null>(null);
  const attempts = useRef(0);

  const open = useCallback(
    (gameId: string, opener: HTMLElement | null) => {
      const attempt = ++attempts.current;
      const extras = loads.extras(gameId);
      setShare({ gameId, opener, attempt, extras, detail: null, ready: false, error: null });
      loads.detail(gameId).then(
        (detail) => setShare((current) => (current?.attempt === attempt ? { ...current, detail } : current)),
        (reason: unknown) =>
          setShare((current) =>
            current?.attempt === attempt
              ? {
                  ...current,
                  error: `Share could not open: the game could not be read.${reason instanceof Error && reason.message ? ` ${reason.message}` : ''}`,
                }
              : current,
          ),
      );
    },
    [loads],
  );

  const markReady = useCallback(() => {
    setShare((current) => (current && !current.ready ? { ...current, ready: true } : current));
  }, []);

  const close = useCallback(() => setShare(null), []);

  const fail = useCallback(() => {
    setShare((current) =>
      current ? { ...current, detail: null, error: "Couldn't open Share. Reload the page and try again." } : current,
    );
  }, []);

  /** The pill for `gameId` shows a spinner from the click until the dialog is up. */
  const busyFor = (gameId: string) => share?.gameId === gameId && !share.ready && !share.error;
  const errorFor = (gameId: string) => (share?.gameId === gameId ? share.error : null);

  return { share, open, markReady, close, fail, busyFor, errorFor };
}

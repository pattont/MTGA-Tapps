/**
 * The Review page's reads of one game, kept for the page's life: the game
 * page's payload (`/api/game`, for the recap and the Share dialog) and its
 * share extras (`/api/game/share`, card pictures and replay facts). Stepping
 * back to a game, or sharing one already open, asks for nothing again; a
 * failed read is forgotten so Try again asks once more.
 */
import { fetchGameDetail, type GameDetail, type GameShare } from '../api';
import { shareExtrasOf } from '../components/shareLauncher';

export interface GameLoads {
  update?: (id: string, patch: Partial<GameDetail>) => void;
  detail: (gameId: string) => Promise<GameDetail>;
  /** Never rejects: null when the extras could not be read in time. */
  extras: (gameId: string) => Promise<GameShare | null>;
}

export function createGameLoads(): GameLoads {
  const details = new Map<string, Promise<GameDetail>>();
  const extras = new Map<string, Promise<GameShare | null>>();
  return {
    update(id, patch) {
      const existing = details.get(id);
      if (existing) details.set(id, existing.then((detail) => ({...detail,...patch})));
    },
    detail(gameId) {
      let found = details.get(gameId);
      if (!found) {
        found = fetchGameDetail(gameId);
        details.set(gameId, found);
        found.catch(() => {
          if (details.get(gameId) === found) details.delete(gameId);
        });
      }
      return found;
    },
    extras(gameId) {
      let found = extras.get(gameId);
      if (!found) {
        found = shareExtrasOf(gameId).then((share) => {
          // A slow or failed answer is not kept: the next opening asks again.
          if (share === null) extras.delete(gameId);
          return share;
        });
        extras.set(gameId, found);
      }
      return found;
    },
  };
}

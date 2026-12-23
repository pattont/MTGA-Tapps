import { loadPrefs, PREFS_STORAGE_KEY, subscribePrefs, type ReplayPrefs } from './prefs';

// The desktop review has no browser storage. Mirror only the two sleeve keys.
// Serialize quick swatch clicks so a slow earlier save can't win.
export function syncReviewSleeves() {
  let last = '';
  let pending = Promise.resolve();
  function sync({ playerSleeve, opponentSleeve }: ReplayPrefs) {
    const body = JSON.stringify({ sleeves: [playerSleeve, opponentSleeve] });
    if (body === last) return;
    last = body;
    pending = pending.then(async () => {
      if (last !== body) return;
      try {
        const response = await fetch('/api/settings/post-game-review', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true,
        });
        if (response.ok) return;
      } catch {
        // The desktop app may be offline. Replay still works locally.
      }
      if (last === body) last = '';
    });
  }
  try {
    if (localStorage.getItem(PREFS_STORAGE_KEY)) sync(loadPrefs());
  } catch {
    // Storage is optional. In-memory sleeve changes still reach subscribers.
  }
  return subscribePrefs(sync);
}

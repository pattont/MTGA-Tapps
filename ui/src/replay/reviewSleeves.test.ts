import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PREFS, savePrefs } from './prefs';
import { syncReviewSleeves } from './reviewSleeves';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('mirrors existing sleeves and changes, including restore, without sending other preferences', async () => {
  const post = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', post);
  savePrefs({ playerSleeve: 'forest', opponentSleeve: 'gold' });
  const stop = syncReviewSleeves();
  try {
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith('/api/settings/post-game-review', expect.objectContaining({
      method: 'POST', body: '{"sleeves":["forest","gold"]}',
    }));
    savePrefs({ felt: 'espresso' });
    await Promise.resolve();
    expect(post).toHaveBeenCalledTimes(1);
    savePrefs({ playerSleeve: 'ivory' });
    savePrefs({ opponentSleeve: 'orchid' });
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1][1].body).toBe('{"sleeves":["ivory","orchid"]}');
    savePrefs(DEFAULT_PREFS);
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(3));
    expect(post.mock.calls[2][1].body).toBe('{"sleeves":["navy","crimson"]}');
  } finally {
    stop();
  }
});

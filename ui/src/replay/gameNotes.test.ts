import { afterEach, describe, expect, it, vi } from 'vitest';
import { readGameNotes, saveGameNotes, type GameNotes } from './gameNotes';

const game: GameNotes = {
  gameId: 'g', side: 'win', bestOf: 1, nothing: true, reasons: [], note: 'Good keep',
  options: [{ label: 'Played well', own: false, hidden: false, bo3_only: false }],
};

describe('whole-game replay notes', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('creates a custom win reason on Save and avoids a second write for the automatically cleared flag', async () => {
    const writes: unknown[] = [];
    const reason = { label: 'Bluff', own: true, hidden: false, bo3_only: false };
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      writes.push([url, JSON.parse(String(init.body))]);
      if (url === '/api/review/reasons') return Response.json({ reason, reasons: [...game.options, reason] });
      return Response.json({ reasons: ['Bluff'], nothing_to_learn: false });
    });
    let saved = game;
    await saveGameNotes(game, { ...game, reasons: ['Bluff'], nothing: false }, value => { saved = value; });
    expect(writes).toEqual([
      ['/api/review/reasons', { label: 'Bluff', side: 'win' }],
      ['/api/game/reasons', { game_id: 'g', reason: 'Bluff', on: true }],
    ]);
    expect(saved).toMatchObject({ reasons: ['Bluff'], nothing: false, options: [...game.options, reason] });
  });

  it('retries a failed note without removing a reason twice or touching an unrelated pick', async () => {
    const writes: unknown[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      writes.push(JSON.parse(String(init.body)));
      if (url === '/api/game/reasons') return Response.json({ reasons: ['Good matchup'], nothing_to_learn: false });
      if (writes.length === 2) return new Response('Busy', { status: 503 });
      return Response.json({ note: '' });
    });
    let saved = { ...game, reasons: ['Played well', 'Good matchup'], nothing: false };
    const draft = { ...saved, reasons: ['Good matchup'], note: '' };
    const confirm = (value: GameNotes) => { saved = value; };
    await expect(saveGameNotes(saved, draft, confirm)).rejects.toThrow(/Busy/);
    expect(saved.note).toBe('Good keep');
    await saveGameNotes(saved, draft, confirm);
    expect(writes).toEqual([
      { game_id: 'g', reason: 'Played well', on: false },
      { game_id: 'g', note: '' }, { game_id: 'g', note: '' },
    ]);
    expect(saved).toEqual(draft);
  });

  it('offers only the note on a draw, even with reason options in the payload', async () => {
    vi.stubGlobal('fetch', async () => Response.json({
      game: { outcome: 'draw', best_of: 3 }, reason_options: game.options, annotation: { note: 'Time' },
    }));
    expect(await readGameNotes('g', new AbortController().signal)).toMatchObject({ side: null, note: 'Time' });
  });
});

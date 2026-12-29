import { describe, expect, it } from 'vitest';
import { gamesReportCsv } from './gamesReportCsv';
import { gameRow, opponentNameOf } from './testRows';

describe('Games Report CSV', () => {
  it('keeps individual games together in playing order, with the actual match result even for an early loss', () => {
    const match = { best_of: 3, match_id: 'early', match_result: 'loss', match_wins: 1, match_losses: 0 };
    const rows = [
      gameRow(2, { ...match, game_number: 2, outcome: 'draw', went_first: 0 }),
      gameRow(1, { ...match, game_number: 1, outcome: 'win', went_first: null, mulligans: 0 }),
    ];
    const [header, first, second, end] = gamesReportCsv(rows, true).split('\r\n');
    expect(end).toBe('');
    expect(header).not.toContain('Opponent name');
    expect(first).toContain(',3,1,win,loss,,0,');
    expect(first).toMatch(/,early,game-1$/);
    expect(second).toContain(',3,2,draw,loss,Draw,');
    expect(second).toMatch(/,early,game-2$/);
    expect(gamesReportCsv(rows, true)).not.toContain(opponentNameOf(1));
    expect(gamesReportCsv(rows, false)).toContain(opponentNameOf(1));
  });

  it('protects spreadsheet cells, retains Unicode, quotes multiline fields and omits unrequested data', () => {
    const row = { ...gameRow(1, {
      deck_name: '  =SUM(1,2)', opponent_name: '@rival', commanders: ['Ángel, "the Brave"\nPartner'],
    }), note: 'Private note' };
    const csv = gamesReportCsv([row], false);
    expect(csv).toContain(`"'  =SUM(1,2)"`);
    expect(csv).toContain('"Ángel, ""the Brave""\nPartner"');
    expect(csv).toContain(",'@rival\r\n");
    expect(csv).not.toContain(row.note);
  });
});

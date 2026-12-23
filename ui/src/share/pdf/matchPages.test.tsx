/**
 * What the whole-match report's pages say, read as text, with react-pdf's
 * primitives stood in for by plain elements (as pages.test.tsx does).
 */
import { createElement, type ReactNode } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-pdf/renderer', () => {
  type Props = { children?: ReactNode; render?: (page: { pageNumber: number; totalPages: number; subPageNumber: number }) => ReactNode };
  const box =
    (tag: string) =>
    ({ children, render: draw }: Props) =>
      createElement(tag, null, draw ? draw({ pageNumber: 1, totalPages: 3, subPageNumber: 1 }) : children);
  const nothing = () => null;
  return {
    Document: box('div'),
    Page: box('section'),
    View: box('div'),
    Text: box('span'),
    Link: box('a'),
    Image: nothing,
    Svg: nothing,
    Rect: nothing,
    Path: nothing,
    Circle: nothing,
    Line: nothing,
    Defs: nothing,
    LinearGradient: nothing,
    Stop: nothing,
    Font: { register: vi.fn(), registerHyphenationCallback: vi.fn() },
    pdf: vi.fn(),
  };
});

import { containsName } from '../names';
import { MatchReport } from './MatchReport';
import { buildMatchReportModel, type MatchGameInput, type MatchReportOptions } from './matchModel';
import { bo3Match, savedReview } from './testGames';

function pagesOf(match: ReturnType<typeof bo3Match>, options: MatchReportOptions, changes: { unreadable?: string; reviews?: Record<string, ReturnType<typeof savedReview>> } = {}) {
  const inputs: MatchGameInput[] = match.games.map((game, index) => {
    const id = match.rows[index].game_id;
    const read = id !== changes.unreadable;
    return { row: match.rows[index], detail: read ? game.detail : null, share: read ? game.share : null, review: changes.reviews?.[id] ?? null };
  });
  const model = buildMatchReportModel(inputs, 'game-2', options);
  const { container, unmount } = render(<MatchReport model={model} images={{ cards: {}, art: {} }} />);
  const pages = [...container.querySelectorAll('section')].map((page) => page.textContent ?? '');
  unmount();
  return { model, pages };
}

describe('the whole-match report pages', () => {
  it('is the summary, then each game’s page 1, AI Coach answer and turn by turn, in game order', () => {
    const { pages } = pagesOf(bo3Match(), { theme: 'light', hideOpponentName: true }, { reviews: { 'game-2': savedReview({ game_id: 'game-2' }) } });
    expect(pages).toHaveLength(8);
    const kinds = pages.map((page) =>
      /BEST-OF-THREE MATCH/.test(page)
        ? 'summary'
        : /Game \d · AI Coach/.test(page)
          ? `ai ${/Game (\d) · AI Coach/.exec(page)?.[1]}`
          : /Game \d · Turn by Turn/.test(page)
            ? `turns ${/Game (\d) · Turn by Turn/.exec(page)?.[1]}`
            : `page 1 of game ${/Game (\d) of 3/.exec(page)?.[1]}`,
    );
    expect(kinds).toEqual(['summary', 'page 1 of game 1', 'turns 1', 'page 1 of game 2', 'ai 2', 'turns 2', 'page 1 of game 3', 'turns 3']);
    // Every page is headed MATCH REPORT.
    for (const page of pages) expect(page).toContain('MATCH REPORT');
    expect(pages.join('')).not.toContain('GAME REPORT');
  });

  it('prints the saved match answer once after the summary with names hidden', () => {
    const match = bo3Match();
    const saved = savedReview({ kind: 'match' }, 'PrivateOpponent');
    match.games[2].detail.opponent.display_name = 'PrivateOpponent';
    const { pages } = pagesOf(match, { theme: 'dark', hideOpponentName: true, matchReview: saved });
    expect(pages).toHaveLength(8);
    expect(pages[1]).toContain('Match review · AI Coach');
    expect(pages.join('')).not.toContain('PrivateOpponent');
  });

  it('sums the match up on its first page', () => {
    const [summary] = pagesOf(bo3Match(), { theme: 'dark', hideOpponentName: true }).pages;
    for (const text of [
      '2–1MATCH WON',
      'BEST-OF-THREE MATCH',
      'Izzet Spells',
      'VSOpponent·Mono-Green Stompy',
      'Standard BO3 · Ranked',
      '3 games · 33 min',
      'GAME 1On the playWon6 turns · 10 minOpponent reached 0 life on turn 6.Final life14–0',
      'GAME 2On the drawLost6 turns · 11 minYou conceded on turn 6.Final life6–14Sideboarded: +2x Negate · +1x Duress · −2x Opt · −1x Spell Pierce',
      'Each game follows in order',
    ]) {
      expect(summary).toContain(text);
    }
  });

  it('lists a game it could not read and gives it no pages', () => {
    const { pages } = pagesOf(bo3Match(), { theme: 'light', hideOpponentName: true }, { unreadable: 'game-3' });
    expect(pages).toHaveLength(5);
    expect(pages[0]).toContain('GAME 3WonDetails not available: this game has no pages in this file.');
    expect(pages[0]).toContain('Game 3 could not be read, so it has no pages here.');
    expect(pages.slice(1).join('')).not.toMatch(/Game 3 of 3/);
  });

  // [opponent name, how a note or answer writes it]: the forms the share templates are held to.
  const HOSTILE: Array<[string, string]> = [
    ['山田', '昨日山田さんに負けた'],
    ['김철수', '김철수가 이겼다'],
    ['สมชาย', 'แพ้สมชายอีกแล้ว'],
    ['José', 'GG José, well played'],
    ['José', 'GG José again'],
    ["O'Neil", 'O’Neil topdecked'],
    ['İlker', 'ilker topdecked'],
    ['Kim Lee', 'Kim  Lee topdecked and then Kim\nLee won'],
  ];

  it("keeps every hostile form of the opponent's name out of every game's pages, the summary and the file name while hidden", () => {
    for (const [name, said] of HOSTILE) {
      const match = bo3Match();
      for (const { detail } of match.games) {
        detail.opponent.display_name = name;
        detail.opponent.deck_label = `${name} Stompy`;
        detail.annotation = { game_id: detail.game.game_id, note: `${said}\n\nThen ${said}.`, tags: [said] };
      }
      const reviews = Object.fromEntries(match.rows.map((row) => [row.game_id, savedReview({ game_id: row.game_id }, said)]));
      const { model, pages } = pagesOf(match, { theme: 'dark', hideOpponentName: true }, { reviews });
      expect(pages).toHaveLength(10);
      const all = pages.join('\n');
      expect(containsName(all, name), `${name}: ${all.slice(0, 400)}`).toBe(false);
      expect(all.normalize('NFC').toLowerCase()).not.toContain(name.normalize('NFC').toLowerCase());
      for (const text of [model.title, model.fileName, JSON.stringify(model.summary)]) {
        expect(containsName(text, name), `${name}: ${text}`).toBe(false);
      }
    }
  });

  it("names the opponent when the name is shown", () => {
    const match = bo3Match();
    const { pages } = pagesOf(match, { theme: 'light', hideOpponentName: false });
    expect(pages[0]).toContain('VSQuillfeather·Mono-Green Stompy');
  });
});

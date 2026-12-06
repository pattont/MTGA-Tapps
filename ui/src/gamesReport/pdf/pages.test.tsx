/**
 * What the games report's pages say, read as text: react-pdf's primitives
 * are stood in for by plain elements, so the words each page draws can be
 * checked without decoding a PDF.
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
    Svg: nothing,
    Image: nothing,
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

import { gamesReportModel, listPageCount, selectGames, type GamesReportOptions } from '../gamesReportModel';
import { gameRow, gameRows, matchHistory, opponentNameOf } from '../testRows';
import { GamesReport } from './GamesReport';

const options = (extra: Partial<GamesReportOptions> = {}): GamesReportOptions => ({
  theme: 'dark',
  hideNames: true,
  include: { summary: true, games: true },
  fileBase: 'x',
  madeAt: new Date(2026, 11, 1),
  ...extra,
});

function pagesOf(model: ReturnType<typeof gamesReportModel>) {
  const { container } = render(<GamesReport model={model} />);
  return [...container.querySelectorAll('section')].map((page) => page.textContent ?? '');
}

describe('games report pages', () => {
  it('draws the summary on page 1: tiles, form, breakdowns and draw quality', () => {
    const [pageOne] = pagesOf(gamesReportModel(gameRows(60), { days: 30, formatLabel: 'Standard' }, options()));
    for (const text of [
      'GAMES REPORT',
      'All decks',
      'Last 30 days · Standard',
      'WIN RATE',
      'ON THE PLAY',
      'ON THE DRAW',
      'GAME LENGTH',
      'FORM · THE NEWEST 60 GAMES',
      'BY YOUR DECK',
      'Gearwright Artifacts (X)',
      '2 other decks',
      'BY FORMAT',
      'Standard BO1 · Ranked',
      'AGAINST OPPONENT COLORS',
      'Rakdos',
      'No color seen',
      'DRAW QUALITY',
      'FLOOD',
      'MANA SCREW',
      'LAND STREAK',
      'NORMAL',
      "Opponents' names hidden · Game times are local time",
      'Tapps Tracker · tappstracker.com · 1 / 3',
    ]) {
      expect(pageOne).toContain(text);
    }
    // Flood, Mana screw, Land streak, Normal: the Draw Status order.
    expect(pageOne.indexOf('FLOOD')).toBeLessThan(pageOne.indexOf('MANA SCREW'));
    expect(pageOne.indexOf('MANA SCREW')).toBeLessThan(pageOne.indexOf('LAND STREAK'));
    expect(pageOne.indexOf('LAND STREAK')).toBeLessThan(pageOne.indexOf('NORMAL'));
  });

  it('lists every game newest first, with the head on every page', () => {
    const rows = gameRows(120);
    const pages = pagesOf(gamesReportModel(rows, {}, options()));
    expect(pages).toHaveLength(1 + listPageCount(rows, false));
    expect(pages[1]).toContain('Every game');
    expect(pages[1]).toContain('120 games · newest first');
    for (const page of pages.slice(1)) {
      expect(page).toContain('DateYour deckFormatOpp.OrderMull.DrawsLandsTurnsTime');
      expect(page).toContain('GAMES REPORT');
    }
    expect(pages[1]).toContain('28 Nov 2026');
    expect(pages[1]).toContain('G2');
  });

  it("never prints an opponent's name while hidden, and lists them when shown", () => {
    const rows = gameRows(60);
    const hidden = pagesOf(gamesReportModel(rows, {}, options())).join('\n');
    expect(hidden).not.toContain('Zibbleworth');
    expect(hidden).toContain('Opp.OrderMull.');
    const shown = pagesOf(gamesReportModel(rows, {}, options({ hideNames: false }))).join('\n');
    expect(shown).toContain(`${opponentNameOf(0).slice(0, 14)}…`);
    expect(shown).toContain("Opponents' names shown");
    expect(shown).toContain('Opp.OpponentOrder');
  });

  it('puts the title over the list when there is no summary', () => {
    const pages = pagesOf(gamesReportModel([gameRow(1)], { deck: 'Boros Mice' }, options({ include: { summary: false, games: true } })));
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain('GAMES REPORT');
    expect(pages[0]).toContain('Boros Mice');
    expect(pages[0]).toContain('1 game · newest first');
  });

  it('says on page 1 and over the list when the report holds only the newest games', () => {
    const pages = pagesOf(gamesReportModel(gameRows(25), { cut: { newest: 25, of: 60 } }, options()));
    expect(pages[0]).toContain('Your games');
    expect(pages[0]).toContain('All decks · Newest 25 games · ');
    expect(pages[0]).not.toContain('Last 30 days');
    expect(pages[0]).toContain('Every figure on this page is over your newest 25 games, not all 60.');
    expect(pages[0]).toContain('Your newest 25 games follow, newest first, a Best-of-3 match together.');
    expect(pages[1]).toContain('Newest 25 games');
    expect(pages[1]).toContain('25 of 60 games · newest first');
  });

  it('draws a losses-only page 1 with shares, and no record, win rate or form', () => {
    const picked = selectGames(gameRows(200), 'loss', 25);
    const pages = pagesOf(gamesReportModel(picked.rows, { result: 'loss', cut: picked.cut }, options()));
    const [pageOne] = pages;
    for (const text of ['Your losses', 'Newest 25 losses', 'GAMES', 'Losses only', 'ON THE PLAY', 'ON THE DRAW', 'MULLIGANED', 'GAME LENGTH', 'Share', 'of losses', 'Losses only, so there is no record or win rate']) {
      expect(pageOne).toContain(text);
    }
    for (const text of ['WIN RATE', 'RECORD', 'FORM ·', 'W–L', '% won', '% of games']) {
      expect(pageOne).not.toContain(text);
    }
    expect(pages[1]).toContain('Newest 25 losses');
    expect(pages.join('\n')).not.toContain('Zibbleworth');
  });

  it('words a wins-only period over the list', () => {
    const rows = gameRows(60).filter((row) => row.outcome === 'win');
    const pages = pagesOf(gamesReportModel(rows, { days: 30, result: 'win' }, options({ include: { summary: false, games: true } })));
    expect(pages[0]).toContain('Your wins');
    expect(pages[0]).toContain('Last 30 days · wins only');
    expect(pages[0]).toContain('Every win');
    expect(pages[0]).toContain(`${rows.length} wins · newest first`);
  });

  it('draws a Best-of-3 match as one line with its games under it, and its record on page 1', () => {
    const history = matchHistory(60);
    const pages = pagesOf(gamesReportModel(history, { days: 30 }, options()));
    expect(pages[0]).toContain('Best-of-3 matches: ');
    expect(pages[0]).toContain('Every game follows, newest first, a Best-of-3 match together');
    const list = pages.slice(1).join('\n');
    for (const text of ['Won 2–1', 'Won 2–0', 'Lost 1–2', 'Lost 0–2', 'Lost · game score 1–0, ended early', 'Game score 1–1', 'G1', 'G2', 'G3']) {
      expect(list).toContain(text);
    }
    expect(list).not.toContain('Zibbleworth');
    const losses = pagesOf(gamesReportModel(selectGames(history, 'loss', null).rows, { days: 30, result: 'loss' }, options()));
    expect(losses.join('\n')).toContain('1 of 3 games shown');
    expect(losses[0]).not.toContain('Best-of-3 matches');
  });
});

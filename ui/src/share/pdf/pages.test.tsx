/**
 * What the game report's pages say, read as text: react-pdf's primitives are
 * stood in for by plain elements (as the deck report's page test does), so
 * the words each page draws can be checked without decoding a PDF.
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
import { buildReportModel, type ReportOptions } from './model';
import { GameReport } from './Report';
import { baseDetail, baseShare, izzetDeckCards, row, savedReview } from './testGames';

function pagesOf(options: ReportOptions, detail = baseDetail()) {
  const model = buildReportModel(detail, baseShare(), options);
  const { container } = render(<GameReport model={model} images={{ cards: {}, art: {} }} />);
  return [...container.querySelectorAll('section')].map((page) => page.textContent ?? '');
}

describe('game report pages: the AI Coach answer', () => {
  it('is its own page after page 1 and before the turn by turn', () => {
    const pages = pagesOf({ theme: 'light', hideOpponentName: true, review: savedReview() });
    expect(pages).toHaveLength(3);
    expect(pages[1]).toContain('AI Coach');
    expect(pages[2]).toContain('Turn by Turn');
    const page = pages[1];
    expect(page).not.toContain('Medium confidence');
    for (const text of [
      'AIAn AI opinion from the game log, gpt-6-luna, 1 Dec 2026',
      'THE SHORT VERSIONA clean race: the burn spell on turn 6 closed it before Garruk mattered.',
      '2 key moments',
      'YOU WROTEShould I have kept the two-lander?THE ANSWERYes. Two lands and two cheap spells on the play is a keep.',
      'Key Moments',
      'T31.  Strike on the ElvesGOODYou spent the burn spell on a mana creature.',
      'T42.  Pierce on GarrukMISTAKESpell Pierce countered the planeswalker.Try: Hold it one more turn when they have spare mana.',
      'TAKE AWAY1Burn the mana creature early.2Count their open mana before a soft counter.',
      "REVIEW NOTESThe log does not show the opponent's hand on turn 4.",
      'Omitted from the review\n• a moment at turn 9 (the game had 6 turns)',
    ]) {
      expect(page).toContain(text);
    }
  });

  it('keeps the omission reason without an empty moments section', () => {
    const review = savedReview();
    review.reply!.moments = [];
    const [, page] = pagesOf({ theme: 'dark', hideOpponentName: true, review });
    expect(page).toContain('Omitted from the review');
    expect(page).not.toMatch(/Key Moments|no turning moments|not a ruling/iu);
  });

  it('says whose turn a moment was when the log has its turn header', () => {
    const detail = baseDetail();
    detail.timeline.push(row(4, 'turn', null, "Turn 4 - OPPONENT'S TURN", [20, 20]));
    const [, page] = pagesOf({ theme: 'dark', hideOpponentName: true, review: savedReview() }, detail);
    expect(page).toContain('T4their turn2.  Pierce on Garruk');
  });

  it('prints a plain answer as written, with the question and no boilerplate', () => {
    const review = savedReview({ status: 'plain', reply: null, text: 'You won the race.\n\nTurn 4 was the risk.' });
    const [, page] = pagesOf({ theme: 'light', hideOpponentName: true, review });
    expect(page).toContain('YOU WROTEShould I have kept the two-lander?THE ANSWER, AS WRITTENYou won the race.Turn 4 was the risk.');
    expect(page).not.toContain('REVIEW NOTES');
    expect(page).not.toContain('THE SHORT VERSION');
  });

  it('is the same report as before without one', () => {
    const before = pagesOf({ theme: 'light', hideOpponentName: true });
    expect(before).toHaveLength(2);
    expect(before.join('')).not.toContain('AI Coach');
    expect(pagesOf({ theme: 'light', hideOpponentName: true, review: null })).toEqual(before);
  });

  it("never prints the opponent's name while it is hidden, nor the player's own", () => {
    const detail = baseDetail();
    const review = savedReview({}, "Quillfeather's turn, then Marisol's.");
    const pages = pagesOf({ theme: 'light', hideOpponentName: true, review }, detail);
    expect(containsName(pages[1], 'Quillfeather')).toBe(false);
    expect(containsName(pages[1], 'Marisol')).toBe(false);
    expect(pages[1]).toContain("My opponent's turn, then my.");
  });
});

describe('game report pages: the deck curve line', () => {
  it('sits on page 1 under the player’s deck', () => {
    const detail = baseDetail();
    detail.deck_cards = izzetDeckCards();
    const pages = pagesOf({ theme: 'light', hideOpponentName: false }, detail);
    expect(pages[0]).toContain('Izzet SpellsCurve: 1 ×22 · 2 ×8 · 3 ×3 · 5 ×3 · average 1.72 · 24 lands of 60VS');
    expect(pagesOf({ theme: 'light', hideOpponentName: false })[0]).not.toContain('Curve:');
  });
});

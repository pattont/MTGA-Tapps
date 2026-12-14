import { describe, expect, it } from 'vitest';
import {
  BAR_PILLS,
  DEFAULT_BAR_ORDER,
  applyDrop,
  dropTarget,
  hiddenItems,
  isBarStyle,
  isHideable,
  normalizeBarOrder,
  nudge,
  pillValue,
  toggleShown,
  type DropGeometry,
} from '../barModel';
import { drawQuality, idlePayload, offlinePayload, opponentBlock, opponentPayload, planPayload, todayRecord } from './fixtures';

describe('bar style', () => {
  it('is the bar and its minimal look, never the rails', () => {
    expect(isBarStyle('rail')).toBe(false);
    expect(isBarStyle('bar')).toBe(true);
    expect(isBarStyle('minimal')).toBe(true);
    expect(isBarStyle(undefined)).toBe(false);
  });
});

describe('bar order', () => {
  it('starts with both buttons, the land odds, the library and today', () => {
    expect(DEFAULT_BAR_ORDER).toEqual(['deck', 'opponent', 'land', 'library', 'today']);
    expect(normalizeBarOrder(undefined)).toEqual(DEFAULT_BAR_ORDER);
    expect(normalizeBarOrder('land')).toEqual(DEFAULT_BAR_ORDER);
  });

  it('drops ids it does not know and repeats, and keeps the order given', () => {
    expect(normalizeBarOrder(['today', 'deck', 'untapped', 'today', 'opponent', 7, 'land'])).toEqual(['today', 'deck', 'opponent', 'land']);
  });

  it('always has both panel buttons, put first when a file lost them', () => {
    expect(normalizeBarOrder(['land', 'turn'])).toEqual(['deck', 'opponent', 'land', 'turn']);
    expect(normalizeBarOrder(['land', 'opponent'])).toEqual(['deck', 'land', 'opponent']);
    expect(normalizeBarOrder([])).toEqual(['deck', 'opponent']);
  });

  it('hides every pill that is not listed, in one fixed order', () => {
    expect(hiddenItems(DEFAULT_BAR_ORDER)).toEqual(['turn', 'flood', 'versus', 'seen', 'rank']);
    expect(hiddenItems(['deck', 'opponent', 'rank', 'turn'])).toEqual(['land', 'library', 'today', 'flood', 'versus', 'seen']);
    // A pill a later release adds is in no saved order, so it starts hidden.
    for (const pill of BAR_PILLS) expect(hiddenItems(['deck', 'opponent'])).toContain(pill);
  });

  it('lets a pill be hidden but never a panel button', () => {
    expect(isHideable('land')).toBe(true);
    expect(isHideable('deck')).toBe(false);
    expect(isHideable('opponent')).toBe(false);
    expect(toggleShown(DEFAULT_BAR_ORDER, 'library')).toEqual(['deck', 'opponent', 'land', 'today']);
    expect(toggleShown(DEFAULT_BAR_ORDER, 'turn')).toEqual(['deck', 'opponent', 'land', 'library', 'today', 'turn']);
    expect(toggleShown(DEFAULT_BAR_ORDER, 'deck')).toEqual(DEFAULT_BAR_ORDER);
  });

  it('moves an item one place with the arrow keys and stops at the ends', () => {
    expect(nudge(DEFAULT_BAR_ORDER, 'land', -1)).toEqual(['deck', 'land', 'opponent', 'library', 'today']);
    expect(nudge(DEFAULT_BAR_ORDER, 'land', 1)).toEqual(['deck', 'opponent', 'library', 'land', 'today']);
    expect(nudge(DEFAULT_BAR_ORDER, 'deck', -1)).toEqual(DEFAULT_BAR_ORDER);
    expect(nudge(DEFAULT_BAR_ORDER, 'today', 1)).toEqual(DEFAULT_BAR_ORDER);
    // A hidden pill has no place to move in.
    expect(nudge(DEFAULT_BAR_ORDER, 'turn', 1)).toEqual(DEFAULT_BAR_ORDER);
  });
});

describe('dragging a pill', () => {
  // The bar's row at y 0–38 with the Hidden row under it; the shown items' centres.
  const below: DropGeometry = {
    centers: [
      { id: 'deck', x: 60 },
      { id: 'opponent', x: 150 },
      { id: 'land', x: 240 },
      { id: 'library', x: 300 },
      { id: 'today', x: 360 },
    ],
    boundary: 40,
    trayAbove: false,
  };

  it('drops where the pointer is among the other items', () => {
    expect(dropTarget('today', { x: 10, y: 20 }, below)).toEqual({ row: 'shown', index: 0 });
    expect(dropTarget('today', { x: 200, y: 20 }, below)).toEqual({ row: 'shown', index: 2 });
    expect(dropTarget('today', { x: 900, y: 20 }, below)).toEqual({ row: 'shown', index: 4 });
    // Its own centre does not count: held still, an item stays where it is.
    expect(dropTarget('land', { x: 240, y: 20 }, below)).toEqual({ row: 'shown', index: 2 });
    expect(applyDrop(DEFAULT_BAR_ORDER, 'today', { row: 'shown', index: 0 })).toEqual(['today', 'deck', 'opponent', 'land', 'library']);
    expect(applyDrop(DEFAULT_BAR_ORDER, 'land', { row: 'shown', index: 2 })).toEqual(DEFAULT_BAR_ORDER);
  });

  it('hides a pill dragged onto the Hidden row, below the bar or above it', () => {
    expect(dropTarget('land', { x: 200, y: 60 }, below)).toEqual({ row: 'hidden', index: 0 });
    expect(dropTarget('land', { x: 200, y: 20 }, { ...below, boundary: 46, trayAbove: true })).toEqual({ row: 'hidden', index: 0 });
    expect(dropTarget('land', { x: 200, y: 60 }, { ...below, boundary: 46, trayAbove: true }).row).toBe('shown');
    expect(applyDrop(DEFAULT_BAR_ORDER, 'land', { row: 'hidden', index: 0 })).toEqual(['deck', 'opponent', 'library', 'today']);
  });

  it('shows a hidden pill dragged into the bar, where it was dropped', () => {
    expect(dropTarget('turn', { x: 100, y: 20 }, below)).toEqual({ row: 'shown', index: 1 });
    expect(applyDrop(DEFAULT_BAR_ORDER, 'turn', { row: 'shown', index: 1 })).toEqual(['deck', 'turn', 'opponent', 'land', 'library', 'today']);
  });

  it('keeps a panel button in the bar wherever it is dragged', () => {
    // Over the Hidden row, past the Opponent button: it lands after that button, still in the bar.
    expect(dropTarget('deck', { x: 200, y: 60 }, below)).toEqual({ row: 'shown', index: 1 });
    expect(applyDrop(DEFAULT_BAR_ORDER, 'deck', { row: 'hidden', index: 0 })).toEqual(DEFAULT_BAR_ORDER);
  });
});

describe('what a pill shows', () => {
  const game = () => ({ ...opponentPayload(), today: todayRecord(), draw_quality: drawQuality() });

  it('reads the game on screen', () => {
    const payload = game();
    expect(pillValue('land', payload, 4)).toEqual({ id: 'land', pct: 27, danger: false });
    expect(pillValue('land', { ...payload, state: { ...payload.state!, land_odds: { '1': 12, '2': 20, '3': 30 } } }, 2)).toEqual({ id: 'land', pct: 12, danger: true });
    expect(pillValue('library', payload, 4)).toEqual({ id: 'library', left: 41, size: 60, tone: 'ok' });
    expect(pillValue('turn', payload, 4)).toEqual({ id: 'turn', turn: 5 });
    expect(pillValue('flood', payload, 4)).toEqual({ id: 'flood', status: 'flood', label: 'Flooding' });
    expect(pillValue('seen', payload, 4)).toEqual({ id: 'seen', count: 4 });
    expect(pillValue('versus', payload, 4)).toEqual({ id: 'versus', wins: 3, losses: 1 });
  });

  it('reads today from the record and the rank', () => {
    const payload = game();
    expect(pillValue('today', payload, 4)).toEqual({ id: 'today', wins: 6, losses: 2, draws: 0 });
    expect(pillValue('rank', payload, 4)).toEqual({ id: 'rank', text: 'Diamond 2', step: '3/6' });
    const mythic = { ...payload, today: { ...todayRecord(), rank: { rank_class: 'Mythic', rank_level: 0, rank_step: 0, rank_steps: 0, mythic_percentile: 94, mythic_rank: null } } };
    expect(pillValue('rank', mythic, 4)).toEqual({ id: 'rank', text: 'Mythic 94%', step: null });
    // Today's record stays between games; a day with no result yet has none.
    expect(pillValue('today', { ...idlePayload(), today: todayRecord() }, null)).toEqual({ id: 'today', wins: 6, losses: 2, draws: 0 });
    expect(pillValue('today', { ...idlePayload(), today: { ...todayRecord(), games: 0, wins: 0, losses: 0 } }, null)).toBeNull();
    expect(pillValue('rank', { ...idlePayload(), today: { ...todayRecord(), rank: null } }, null)).toBeNull();
  });

  it('has nothing to show between games, without an opponent, or with the tracker off', () => {
    const idle = { ...idlePayload(), draw_quality: drawQuality() };
    for (const id of ['land', 'library', 'turn', 'flood', 'seen', 'versus'] as const) expect(pillValue(id, idle, null)).toBeNull();
    for (const id of BAR_PILLS) expect(pillValue(id, { ...offlinePayload(), today: todayRecord() }, null)).toBeNull();
    for (const id of BAR_PILLS) expect(pillValue(id, null, null)).toBeNull();
    // No record beside a deck-names file name (the opponent rail's rule), and none before any game against it.
    const named = { ...game(), opponent: { ...opponentBlock(), deck: { label: 'Boros Mouse', source: 'list' as const, matched_cards: null } } };
    expect(pillValue('versus', named, 4)).toBeNull();
    expect(pillValue('versus', { ...game(), opponent: { ...opponentBlock(), record: null } }, 4)).toBeNull();
    // Between the games of a Bo3 the flood meter is not shown, so neither is its word.
    expect(pillValue('flood', { ...planPayload(), draw_quality: drawQuality() }, null)).toBeNull();
  });
});

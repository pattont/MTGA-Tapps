// @vitest-environment node
import { isValidElement, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { buildReportModel } from './model';
import { baseDetail, baseShare } from './testGames';
import { THEMES } from './theme';
import { TurnItemView } from './TurnPages';
import type { TurnItem } from './turns';

type Styled = ReactElement<{ style?: Record<string, unknown>; children?: unknown }>;

const model = buildReportModel(baseDetail(), baseShare(), { theme: 'light', hideOpponentName: false });
const view = (item: TurnItem) => TurnItemView({ t: THEMES.light, m: model, item }) as Styled;
const textOf = (box: Styled) =>
  (Array.isArray(box.props.children) ? box.props.children : [box.props.children]).find(
    (child: unknown): child is Styled => isValidElement(child) && typeof (child as Styled).props.style === 'object' && 'fontSize' in ((child as Styled).props.style ?? {}),
  );

describe('turn table cells', () => {
  it('gives a play with a target its own line, its text the room the mana cost leaves', () => {
    // Measured against the whole cell, "on <target>" ran into the next column (a real Sealed game's turn 7).
    const box = view({ kind: 'cast', name: 'Transporter Malfunction', pt: null, targets: ['Dominion Supervisor'], countered: false });
    expect(box.props.style).toMatchObject({ width: '100%' });
    expect(textOf(box)?.props.style).toMatchObject({ flexGrow: 1, flexBasis: 0, flexShrink: 1 });
  });

  it('lets a play without a target sit beside the others', () => {
    const box = view({ kind: 'cast', name: 'Opt', pt: null, targets: [], countered: false });
    expect(box.props.style).toMatchObject({ maxWidth: '100%' });
    expect(box.props.style).not.toHaveProperty('width');
    expect(textOf(box)?.props.style).not.toHaveProperty('flexBasis');
  });
});

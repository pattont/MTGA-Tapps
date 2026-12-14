import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Flyout } from '../components/Flyout';
import { Panel } from '../components/Panel';
import { trackerSections } from '../model';
import { defaultSettings } from '../tauri';
import { brawlState, drawQuality, inGamePayload, inGameState, planPayload, todayRecord } from './fixtures';

afterEach(cleanup);

const noop = () => undefined;
const tracker = () => ({ ...defaultSettings(), panelStyle: 'tracker' as const });

function panelProps(overrides: Partial<Parameters<typeof Panel>[0]> = {}) {
  return {
    payload: { ...inGamePayload(), today: todayRecord(), draw_quality: drawQuality() },
    link: 'online' as const,
    settings: tracker(),
    pinned: true,
    dock: 'right' as const,
    sort: 'odds' as const,
    onSort: noop,
    onCollapse: noop,
    onTogglePin: noop,
    onOpenSettings: noop,
    onDragStart: noop,
    onHover: noop,
    cursor: null,
    sideboardOpen: false,
    onToggleSideboard: noop,
    ...overrides,
  };
}

describe('trackerSections (the Stream Kit deck tracker\'s rows)', () => {
  it('lists spells by mana value then name, and the lands as one row from the tracker\'s own totals', () => {
    const { spells, lands } = trackerSections(inGameState(), 'grouped');
    expect(spells.map((row) => row.name).slice(0, 4)).toEqual(['Burst Lightning', 'Heartfire Hero', 'Kumano Faces Kakkazan', 'Monastery Swiftspear']);
    expect(spells.at(-1)?.name).toBe('Witchstalker Frenzy');
    // A 60-card deck keeps a card with no copies left in place (it is dimmed).
    expect(spells.find((row) => row.name === 'Shock')?.left).toBe(0);
    expect(lands).toHaveLength(1);
    expect(lands[0]).toMatchObject({ key: 'group:lands', name: 'Lands', left: 11, total: 20, odds: { '1': 26.8 } });
  });

  it('lists every land by name when the Lands setting says so', () => {
    const { lands } = trackerSections(inGameState(), 'all');
    expect(lands.map((row) => row.name)).toEqual(['Mountain', 'Rockface Village']);
  });

  it('drops a drawn card from a singleton list, so the list shrinks as the game goes', () => {
    const { spells } = trackerSections(brawlState(), 'grouped');
    expect(spells).toHaveLength(5);
    expect(spells.every((row) => row.left > 0)).toBe(true);
  });
});

describe('Panel: the Deck tracker list', () => {
  it('is the Stream Kit deck tracker: a two-line header, plain rows and one footer line', () => {
    const { container } = render(<Panel {...panelProps()} />);
    expect(container.querySelector('.panel.dt')).toBeTruthy();
    expect(container.querySelector('.head .deck b')?.textContent).toBe('Mono-Red Aggro');
    expect(container.querySelector('.dt-sub')?.textContent).toBe('Library 41Land next draw 27%');
    expect(container.querySelector('.dt-foot')?.textContent).toBe('Copies left · next-draw odds');
    const rows = Array.from(container.querySelectorAll('.dt-row'));
    // 12 spells, then the lands as one row after a gap.
    expect(rows).toHaveLength(13);
    expect(container.querySelector('.dt-gap')).toBeTruthy();
    const swiftspear = rows.find((row) => row.textContent?.includes('Monastery Swiftspear'))!;
    expect(swiftspear.querySelector('.dt-count')?.textContent).toBe('2');
    expect(swiftspear.querySelector('.dt-name')?.textContent).toBe('Monastery Swiftspear');
    expect(swiftspear.querySelector('.dt-cost .mana')).toBeTruthy();
    expect(swiftspear.querySelector('.dt-odds')?.textContent).toBe('5%');
    expect(swiftspear.classList.contains('dt-creature')).toBe(true);
    const lands = rows.at(-1)!;
    expect(lands.textContent).toBe('11Lands27%');
    expect(lands.classList.contains('dt-land')).toBe(true);
    // A card with no copies left stays, dimmed, with a dash for its odds.
    const shock = rows.find((row) => row.textContent?.includes('Shock'))!;
    expect(shock.classList.contains('dt-out')).toBe(true);
    expect(shock.querySelector('.dt-odds')?.textContent).toBe('—');
  });

  it('has none of the full list\'s extras, and keeps the fold, pin and settings controls', () => {
    const payload = { ...inGamePayload(), today: todayRecord(), draw_quality: drawQuality() };
    payload.state!.sideboard = [{ name: 'Obliterating Bolt', type_category: 'Sorcery', mana_cost: '{1}{R}', mana_value: 2, count: 3, land: false }];
    const onCollapse = vi.fn();
    const onOpenSettings = vi.fn();
    const { container } = render(<Panel {...panelProps({ payload, onCollapse, onOpenSettings })} />);
    for (const gone of ['.lands', '.tools', '.side-row', '.land-row', '.fm', '.ss', '.head .turn', '.pips']) expect(container.querySelector(gone)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse to rail' }));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('button', { name: 'Pin' })).toBeTruthy();
    expect(onCollapse).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    // The full list still has them.
    cleanup();
    const full = render(<Panel {...panelProps({ payload, settings: defaultSettings() })} />);
    for (const there of ['.lands', '.tools', '.side-row', '.land-row', '.fm', '.ss']) expect(full.container.querySelector(there)).toBeTruthy();
    expect(full.container.querySelector('.dt-row')).toBeNull();
  });

  it('marks counts as ceilings and keeps the note when cards left the library unseen', () => {
    const payload = inGamePayload();
    payload.state = { ...payload.state!, library_size: 21, unseen: 24, draw_pool: 45 };
    const { container } = render(<Panel {...panelProps({ payload })} />);
    expect(container.querySelector('.note.warn')?.textContent).toMatch(/24 cards left your library/);
    const rage = Array.from(container.querySelectorAll('.dt-row')).find((row) => row.textContent?.includes('Monstrous Rage'))!;
    expect(rage.querySelector('.dt-count')?.textContent).toBe('≤4');
    expect(Array.from(container.querySelectorAll('.dt-row')).at(-1)?.querySelector('.dt-count')?.textContent).toBe('≤11');
    // A card with none left is exact.
    const shock = Array.from(container.querySelectorAll('.dt-row')).find((row) => row.textContent?.includes('Shock'))!;
    expect(shock.querySelector('.dt-count')?.textContent).toBe('0');
  });

  it('tags the results screen Final and shows every land with the Lands setting', () => {
    const payload = inGamePayload();
    payload.state = { ...payload.state!, game_active: false, game_over: true };
    const { container } = render(<Panel {...panelProps({ payload, settings: { ...tracker(), lands: 'all' } })} />);
    expect(container.querySelector('.dt-sub .dt-tag')?.textContent).toBe('Final');
    expect(Array.from(container.querySelectorAll('.dt-row.dt-land')).map((row) => row.querySelector('.dt-name')?.textContent)).toEqual(['Mountain', 'Rockface Village']);
  });

  it('still shows the sideboard plan in the list\'s place between the games of a Bo3', () => {
    const { container } = render(<Panel {...panelProps({ payload: planPayload() })} />);
    expect(container.querySelector('.plan-view')).toBeTruthy();
    expect(container.querySelector('.dt-row')).toBeNull();
    expect(container.querySelector('.plan-sub')?.textContent).toContain('vs Azorius Lifegain');
  });

  it('keeps the waiting state between games', () => {
    const payload = inGamePayload();
    payload.state = { ...payload.state!, game_active: false, cards: [] };
    render(<Panel {...panelProps({ payload })} />);
    expect(screen.getByText('Waiting for a match…')).toBeTruthy();
  });

  it('previews the card under the cursor, and never the Lands row', () => {
    const onHover = vi.fn();
    const { rerender, container } = render(<Panel {...panelProps({ onHover })} />);
    const rows = container.querySelectorAll<HTMLElement>('.dt-row[data-key]');
    const original = document.elementFromPoint;
    try {
      document.elementFromPoint = () => rows[1];
      rerender(<Panel {...panelProps({ onHover, cursor: { x: 40, y: 120 } })} />);
      expect(rows[1].classList.contains('hot')).toBe(true);
      expect(onHover.mock.calls.at(-1)![0].key).toBe(rows[1].dataset.key);
      const lands = rows[rows.length - 1];
      document.elementFromPoint = () => lands;
      rerender(<Panel {...panelProps({ onHover, cursor: { x: 40, y: 400 } })} />);
      expect(lands.classList.contains('hot')).toBe(true);
      expect(onHover.mock.calls.at(-1)).toEqual([null, null]);
    } finally {
      document.elementFromPoint = original;
    }
  });
});

describe('Flyout: Deck list', () => {
  it('chooses between the full list and the Deck tracker', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Flyout settings={defaultSettings()} platform="macos" onChange={onChange} onClose={noop} onQuit={noop} />);
    const group = screen.getByRole('group', { name: 'Deck list' });
    expect(group.querySelector('button.on')?.textContent).toBe('Full');
    fireEvent.click(screen.getByRole('button', { name: 'Deck tracker' }));
    expect(onChange.mock.calls.at(-1)![0].panelStyle).toBe('tracker');
    rerender(<Flyout settings={tracker()} platform="macos" onChange={onChange} onClose={noop} onQuit={noop} />);
    expect(screen.getByRole('group', { name: 'Deck list' }).querySelector('button.on')?.textContent).toBe('Deck tracker');
    // What the Deck tracker list does not draw is marked as having nothing to do.
    expect(screen.getByRole('group', { name: 'Bottom of the panel' }).classList.contains('off')).toBe(true);
    // (Today's record has a Full of its own.)
    fireEvent.click(within(screen.getByRole('group', { name: 'Deck list' })).getByRole('button', { name: 'Full' }));
    expect(onChange.mock.calls.at(-1)![0].panelStyle).toBe('full');
  });

  it('words the rail\'s rows for the bar when that is the minimized style', () => {
    const { rerender } = render(<Flyout settings={defaultSettings()} platform="macos" onChange={noop} onClose={noop} onQuit={noop} />);
    expect(screen.getByText('Rail opacity')).toBeTruthy();
    expect(screen.getByText('Toggle rail / panel')).toBeTruthy();
    expect(screen.getByText('Unpinned: return to rail after')).toBeTruthy();
    rerender(<Flyout settings={{ ...defaultSettings(), minimized: 'bar' }} platform="macos" onChange={noop} onClose={noop} onQuit={noop} />);
    expect(screen.getByText('Bar opacity')).toBeTruthy();
    expect(screen.getByText('Toggle deck panel')).toBeTruthy();
    expect(screen.getByText('Unpinned: fold away after')).toBeTruthy();
    expect(screen.queryByText('Rail opacity')).toBeNull();
  });
});

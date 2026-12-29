import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { previewGame } from '../preview';
import { Flyout, restoredDefaults } from '../components/Flyout';
import { OpponentPanel, headLine } from '../components/OpponentPanel';
import { OpponentRail } from '../components/OpponentRail';
import { panelContentHeight } from '../panelHeight';
import { OpponentApp } from '../OpponentApp';
import { bandText, colorLetters, deckLine, freshPlays, groupSeen, landsText, opponentOf, railTitle } from '../opponentModel';
import { __setShell, defaultSettings } from '../tauri';
import { idlePayload, offlinePayload, opponentBlock, opponentPayload } from './fixtures';

afterEach(cleanup);

const noop = () => undefined;

describe('opponent model', () => {
  it('groups by type, cheapest first, with lands apart, most played first', () => {
    const { groups, lands } = groupSeen(opponentBlock().seen);
    expect(groups.map((g) => g.label)).toEqual(['Creatures', 'Instants & sorceries', 'Artifacts & enchantments']);
    expect(groups[1].cards.map((c) => c.name)).toEqual(['Cut Down', 'Go for the Throat']);
    expect(lands.map((c) => c.name)).toEqual(['Swamp', 'Blood Crypt', 'Mountain']);
    expect(landsText(lands)).toBe('Swamp ×2 · Blood Crypt · Mountain');
  });

  it('words the deck line by where the name came from, a guess always as one', () => {
    const block = opponentBlock();
    expect(deckLine(block)).toEqual({ name: 'Rakdos Midrange', note: 'Likely · 3 cards match your history' });
    expect(deckLine({ ...block, deck: { label: 'Rakdos', source: 'colors', matched_cards: null } }).note).toBe('From the colours shown');
    expect(deckLine({ ...block, deck: { label: 'Kenrith', source: 'commander', matched_cards: null } }).note).toBe('Commander');
    expect(deckLine({ ...block, deck: { label: null, source: 'none', matched_cards: null } })).toEqual({ name: 'Not revealed yet', note: null });
    expect(deckLine(null).name).toBe('Not revealed yet');
    expect(railTitle(block)).toBe('Rakdos Midrange (likely · 3 cards match your history) · You 3–1');
  });

  it('keeps the band note short enough for one line', () => {
    const block = opponentBlock();
    expect(bandText(block)).toEqual({ label: 'Likely deck', note: '3 cards match history' });
    expect(bandText({ ...block, deck: { label: 'Kenrith', source: 'commander', matched_cards: null } }).note).toBe('Their commander');
    expect(bandText({ ...block, deck: { label: 'Rakdos', source: 'colors', matched_cards: null } }).note).toBe('From their colours');
    expect(bandText(null)).toEqual({ label: 'Their deck', note: 'Nothing revealed yet' });
  });

  it('orders colours WUBRG and ignores anything else', () => {
    expect(colorLetters('RBx')).toEqual(['B', 'R']);
    expect(colorLetters('')).toEqual([]);
    expect(colorLetters(null)).toEqual([]);
  });

  it('finds new plays, and treats the first look at a game as nothing new', () => {
    const before = opponentBlock().seen;
    const after = before.map((c) => (c.name === 'Cut Down' ? { ...c, count: 2 } : c)).concat([{ name: 'Duress', type: 'Sorcery', mana_cost: '{B}', mana_value: 1, count: 1 }]);
    expect(freshPlays(before, after)).toEqual(['Cut Down', 'Duress']);
    expect(freshPlays(null, after)).toEqual([]);
  });

  it('shows the block only while the tracker answers with one', () => {
    expect(opponentOf(opponentPayload())?.colors).toBe('BR');
    expect(opponentOf(idlePayload())).toBeNull();
    expect(opponentOf({ ...offlinePayload(), opponent: opponentBlock() })).toBeNull();
    expect(opponentOf(null)).toBeNull();
  });
});

describe('OpponentRail', () => {
  it('shows public counts and distinguishes unknown mana value from zero', () => {
    const payload = opponentPayload();
    payload.state!.opponent_zones = { library: 43, size: 61, hand: 0, graveyard: 4, graveyard_mv: null };
    const { container } = render(<OpponentRail payload={payload} order={['oppLibrary', 'oppHand', 'oppGrave', 'oppMana']}
      opponent={opponentBlock()} dock="right" pulse={false} onOpenPanel={noop} onDragStart={noop} />);
    expect(Array.from(container.querySelectorAll('.cell .v'), el => el.textContent)).toEqual(['43/61', '0', '4', '—']);
  });
  it('shows the colours and lands played, and names the deck in its tooltip', () => {
    const { container } = render(<OpponentRail payload={opponentPayload()} opponent={opponentBlock()} dock="right" pulse={false} onOpenPanel={noop} onDragStart={noop} />);
    expect(Array.from(container.querySelectorAll('.opp-pips img')).map((img) => img.getAttribute('alt'))).toEqual(['B', 'R']);
    expect(screen.queryByText('Seen')).toBeNull();
    expect(screen.getByText('Lands').nextElementSibling?.textContent).toBe(String(opponentBlock().lands));
    expect(container.querySelector('.opp-rail')?.getAttribute('title')).toMatch(/^Rakdos Midrange/);
    expect(container.querySelector('.cell.pulse')).toBeNull();
  });

  it('pulses the opponent label, and shows an empty ring and dashes before anything is known', () => {
    const pulsing = render(<OpponentRail payload={opponentPayload()} opponent={opponentBlock()} dock="right" pulse onOpenPanel={noop} onDragStart={noop} />);
    expect(pulsing.container.querySelector('.cell.pulse')).toBeTruthy();
    cleanup();
    const { container } = render(<OpponentRail payload={null} opponent={null} dock="left" pulse={false} onOpenPanel={noop} onDragStart={noop} />);
    expect(container.querySelector('.opp-ring')).toBeTruthy();
    expect(screen.getByText('Lands').nextElementSibling?.textContent).toBe('—');
  });

  it('opens the panel from its arrow', () => {
    const open = vi.fn();
    render(<OpponentRail payload={opponentPayload()} opponent={opponentBlock()} dock="right" pulse={false} onOpenPanel={open} onDragStart={noop} />);
    fireEvent.click(screen.getByRole('button', { name: /open the opponent panel/i }));
    expect(open).toHaveBeenCalled();
  });
});

function panelProps(overrides: Partial<Parameters<typeof OpponentPanel>[0]> = {}) {
  const payload = opponentPayload();
  return {
    payload,
    opponent: payload.opponent ?? null,
    settings: defaultSettings(),
    pinned: true,
    dock: 'right' as const,
    fresh: new Set<string>(),
    onCollapse: noop,
    onTogglePin: noop,
    onDragStart: noop,
    onHover: noop,
    cursor: null,
    ...overrides,
  };
}

describe('OpponentPanel', () => {
  it('switches between earlier games without mixing counts or marking reveals as plays', () => {
    const props = panelProps({ payload: previewGame, opponent: previewGame.opponent });
    const { container, rerender } = render(<OpponentPanel {...props} />);
    const list = () => container.querySelector('.list')!.textContent;
    expect(list()).toContain('Bloodtithe Harvester');
    fireEvent.click(screen.getByText('Game 1'));
    expect(list()).toContain('Duress×2');
    expect(screen.getByRole('button', { name: 'Lands, 3 played' })).toBeTruthy();
    expect(container.querySelector('[data-key="Abrade"] .right')?.textContent).toBe('Shown');
    expect(list()).not.toContain('Bloodtithe');
    fireEvent.click(screen.getByText('Game 2'));
    expect(container.querySelector('[data-key="Go for the Throat"] .cnt')?.textContent).toBe('×1');
    expect(list()).not.toContain('Abrade');
    fireEvent.click(screen.getByText('Current'));
    expect(container.querySelector('[data-key="Go for the Throat"] .cnt')?.textContent).toBe('×2');
    fireEvent.click(screen.getByText('Game 1'));
    rerender(<OpponentPanel {...props} settings={{ ...defaultSettings(), opponentHistory: false }} />);
    expect(screen.queryByText('Game 1')).toBeNull();
    expect(list()).toContain('Bloodtithe Harvester');
  });

  it('shows reveal-only cards on the results screen with history on', () => {
    const opponent = { ...opponentBlock(), opponent_revealed: [{ name: 'Shock', type: 'Instant', mana_cost: '{R}', mana_value: 1, count: 0 }] };
    const { rerender } = render(<OpponentPanel {...panelProps({ opponent })} />);
    expect(screen.getByText('Shock')).toBeTruthy();
    rerender(<OpponentPanel {...panelProps({ opponent, settings: { ...defaultSettings(), opponentHistory: false } })} />);
    expect(screen.queryByText('Shock')).toBeNull();
  });

  it('shows counts above the list and distinguishes zero from unknown', () => {
    const props = panelProps();
    props.payload!.state!.opponent_zones = { library: 43, size: 61, hand: 0, graveyard: 4, graveyard_mv: null };
    const { container } = render(<OpponentPanel {...props} />);
    expect(container.querySelector('.opp-zones')?.textContent).toBe('Library43/61Hand0Graveyard4 cards · — mana value');
    expect(container.querySelector('.opp-zones + .list')).toBeTruthy();
  });

  it('is laid out like the deck panel: deck name in the header, the band with two boxes, rows by type, lands folded', () => {
    const { container } = render(<OpponentPanel {...panelProps()} />);
    expect(container.querySelector('.head .deck b')?.textContent).toBe('Rakdos Midrange');
    expect(screen.getByText('Std. BO1 Ranked · vs sansastark (1–2)')).toBeTruthy();
    // The deck panel's land-drop band, reused: label, note and two boxes.
    expect(container.querySelector('.lands.opp-band .t')?.textContent).toBe('Likely deck3 cards match history');
    expect(Array.from(container.querySelectorAll('.opp-band .odd')).map((box) => box.textContent)).toEqual(['LANDS4', 'YOU3–1']);
    expect(container.querySelector('.list .grp')).toBeNull();
    // The deck panel's row: name over cost, the count in the number column.
    const row = container.querySelector('.row[data-key="Go for the Throat"]')!;
    expect(row.querySelector('.body .nm')?.textContent).toBe('Go for the Throat');
    expect(row.querySelector('.body .mana')).toBeTruthy();
    expect(row.querySelector('.right .cnt')?.textContent).toBe('×2');
    expect(screen.getByText('Fable of the Mirror-Breaker')).toBeTruthy();
    // Lands fold into one row, like the deck panel's, and open on click.
    const landsRow = container.querySelector<HTMLButtonElement>('.row.land-row')!;
    expect(landsRow.querySelector('.cnt')?.textContent).toBe('×4');
    expect(container.querySelector('.row[data-key="Blood Crypt"]')).toBeNull();
    fireEvent.click(landsRow);
    expect(container.querySelector('.row.sub[data-key="Blood Crypt"]')).toBeTruthy();
  });

  it('highlights new plays and says when nothing is played yet', () => {
    const { container } = render(<OpponentPanel {...panelProps({ fresh: new Set(['Cut Down']) })} />);
    expect(container.querySelector('.row.fresh')?.getAttribute('data-key')).toBe('Cut Down');
    cleanup();
    const empty = render(<OpponentPanel {...panelProps({ opponent: { ...opponentBlock(), seen: [], lands: 0, deck: { label: null, source: 'none', matched_cards: null }, record: null } })} />);
    expect(empty.getByText('Nothing played yet')).toBeTruthy();
    expect(empty.container.querySelector('.list-body.bare')).toBeTruthy();
    expect(empty.container.querySelector('.head .deck b')?.textContent).toBe('Opponent');
    expect(empty.container.querySelector('.opp-band .t small')?.textContent).toBe('Nothing revealed yet');
    expect(empty.container.querySelector('.opp-band .odd.you')?.textContent).toBe('YOU—');
  });

  it('reports the row under the shell-reported cursor for the hover card', () => {
    const onHover = vi.fn();
    const { container, rerender } = render(<OpponentPanel {...panelProps({ onHover })} />);
    const row = container.querySelector<HTMLElement>('.row[data-key="Cut Down"]')!;
    const original = document.elementFromPoint;
    document.elementFromPoint = () => row;
    try {
      rerender(<OpponentPanel {...panelProps({ onHover, cursor: { x: 10, y: 10 } })} />);
      expect(onHover).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Cut Down' }), expect.anything());
      expect(container.querySelector('.row.hot')?.getAttribute('data-key')).toBe('Cut Down');
      // The Lands row highlights but has no card to show.
      const lands = container.querySelector<HTMLElement>('.row.land-row')!;
      document.elementFromPoint = () => lands;
      rerender(<OpponentPanel {...panelProps({ onHover, cursor: { x: 10, y: 300 } })} />);
      expect(lands.classList.contains('hot')).toBe(true);
      expect(onHover).toHaveBeenLastCalledWith(null, null);
    } finally {
      document.elementFromPoint = original;
    }
    rerender(<OpponentPanel {...panelProps({ onHover, cursor: null })} />);
    expect(onHover).toHaveBeenLastCalledWith(null, null);
    expect(container.querySelector('.list [data-key].hot')).toBeNull();
  });

  it('words the header line like the deck panel', () => {
    expect(headLine(false, 'Standard Best-of-1 (Ranked)', 'sansastark', { wins: 1, losses: 2 })).toBe('Std. BO1 Ranked · vs sansastark (1–2)');
    expect(headLine(true, 'Standard Best-of-1 (Ranked)', 'sansastark', null)).toBe('Game over · Std. BO1 Ranked · vs sansastark');
    expect(headLine(false, null, null, null)).toBe('');
  });

  it('measures its natural height from its blocks, so a short list shrinks the window', () => {
    const panel = document.createElement('div');
    const block = (cls: string, height: number) => {
      const el = document.createElement('div');
      el.className = cls;
      Object.defineProperty(el, 'offsetHeight', { value: height });
      return el;
    };
    const list = document.createElement('div');
    list.className = 'list';
    list.appendChild(block('list-body', 120));
    panel.append(block('head', 40), block('lands opp-band', 40), list);
    expect(panelContentHeight(panel)).toBe(200);
  });
});

describe('Flyout: opponent panel', () => {
  it('has no switch for the panels (the tracker\'s Settings owns them); a panel that is off has no hotkey', () => {
    const onChange = vi.fn();
    render(<Flyout settings={defaultSettings()} platform="windows" onChange={onChange} onClose={noop} onQuit={noop} />);
    expect(screen.queryByLabelText('Opponent panel')).toBeNull();
    expect((screen.getByText('Alt+Shift+O') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByText('Alt+Shift+T') as HTMLButtonElement).disabled).toBe(false);
    cleanup();
    render(<Flyout settings={{ ...defaultSettings(), opponentPanel: false }} platform="windows" onChange={onChange} onClose={noop} onQuit={noop} />);
    const hotkey = screen.getByText('Alt+Shift+O') as HTMLButtonElement;
    expect(hotkey.disabled).toBe(true);
    expect(hotkey.closest('.r')?.classList.contains('off')).toBe(true);
    cleanup();
    // Opponent only: the deck panel's toggle is the one without a use.
    render(<Flyout settings={{ ...defaultSettings(), deckPanel: false }} platform="windows" onChange={onChange} onClose={noop} onQuit={noop} />);
    expect((screen.getByText('Alt+Shift+T') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByText('Alt+Shift+O') as HTMLButtonElement).disabled).toBe(false);
  });

  it('Restore defaults leaves which panels are on, and their open and pin state, alone', () => {
    const current = { ...defaultSettings(), deckPanel: false, opponentPanel: true, opponentOpen: true, opponentPinned: false };
    const next = restoredDefaults(current);
    expect(next.deckPanel).toBe(false);
    expect(next.opponentPanel).toBe(true);
    expect(next.opponentOpen).toBe(true);
    expect(next.opponentPinned).toBe(false);
  });

  it('shows the settings gear on the opponent panel only when asked to (the deck panel is off)', () => {
    render(<OpponentPanel {...panelProps()} />);
    expect(screen.queryByLabelText('Settings')).toBeNull();
    cleanup();
    const onOpenSettings = vi.fn();
    render(<OpponentPanel {...panelProps({ onOpenSettings })} />);
    fireEvent.click(screen.getByLabelText('Settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});

describe('OpponentApp: accessibility looks', () => {
  it('puts the attributes on the opponent window\'s root and follows the settings', async () => {
    __setShell(null);
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    (window as { __TAPPS_SETTINGS__?: object }).__TAPPS_SETTINGS__ = { palette: 'colorblind', highContrast: true, railOpacity: 0 };
    const { container } = render(<OpponentApp />);
    await vi.waitFor(() => expect(container.querySelector('.opp-root')).toBeTruthy());
    const root = container.querySelector('.opp-root') as HTMLElement;
    expect(root.getAttribute('data-palette')).toBe('colorblind');
    expect(root.getAttribute('data-contrast')).toBe('high');
    expect(root.classList.contains('has-bg')).toBe(true);
    expect(root.style.getPropertyValue('--rail-alpha')).toBe('1');
    // The deck window sends every change over (overlay-settings).
    window.dispatchEvent(new CustomEvent('tapps:overlay-settings', { detail: { ...defaultSettings(), palette: 'colorblind' } }));
    await vi.waitFor(() => expect(root.hasAttribute('data-contrast')).toBe(false));
    expect(root.getAttribute('data-palette')).toBe('colorblind');
    window.dispatchEvent(new CustomEvent('tapps:overlay-settings', { detail: defaultSettings() }));
    await vi.waitFor(() => expect(root.hasAttribute('data-palette')).toBe(false));
    delete (window as { __TAPPS_SETTINGS__?: object }).__TAPPS_SETTINGS__;
    __setShell(null);
    vi.unstubAllGlobals();
  });
});

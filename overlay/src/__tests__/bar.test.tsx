import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, tintAlpha } from '../App';
import { BarApp, fitBar, measureBar } from '../BarApp';
import { OpponentApp } from '../OpponentApp';
import { Bar } from '../components/Bar';
import { restoredDefaults } from '../components/Flyout';
import { __setShell, defaultSettings, pageView } from '../tauri';
import type { BarInfo, Settings } from '../types';
import { drawQuality, idlePayload, inGamePayload, offlinePayload, planPayload, opponentBlock, opponentPayload, todayRecord } from './fixtures';

afterEach(cleanup);

const noop = () => undefined;
const free = { top: false, bottom: false, left: false, right: false };
const closed: BarInfo = { visible: true, trayAbove: false, attached: free, deckOpen: false, opponentOpen: false };
const game = () => ({ ...opponentPayload(), today: todayRecord(), draw_quality: drawQuality() });

const detailed = (): Settings => ({ ...defaultSettings(), barOrder: ['deck', 'opponent', 'turn', 'land', 'library', 'today'] });

function barProps(overrides: Partial<Parameters<typeof Bar>[0]> = {}) {
  return {
    payload: game(),
    offline: false,
    settings: detailed(),
    info: closed,
    landsInPlay: 4,
    pulse: false,
    customizing: false,
    onToggle: noop,
    onCustomize: noop,
    onDone: noop,
    onOpenSettings: noop,
    onOrder: noop,
    onDragStart: noop,
    ...overrides,
  };
}

/** The bar's items, left to right, by their `data-item`. */
const itemsOf = (container: Element, row = '.bar') => Array.from(container.querySelectorAll<HTMLElement>(`${row} [data-item]`)).map((el) => el.dataset.item);

describe('Bar', () => {
  it.each(['bar', 'minimal'] as const)('starts %s with only the buttons, turn and land odds', (minimized) => {
    const settings = { ...defaultSettings(), minimized };
    const { container } = render(<Bar {...barProps({ settings })} />);
    expect(itemsOf(container)).toEqual(['deck', 'opponent', 'turn', 'land']);
  });


  it('shows both panel buttons, turn, the land odds, the library and today when configured', () => {
    const { container } = render(<Bar {...barProps()} />);
    expect(itemsOf(container)).toEqual(['deck', 'opponent', 'turn', 'land', 'library', 'today']);
    expect(container.querySelector('[data-item="land"] .v')?.textContent).toBe('27%');
    expect(container.querySelector('[data-item="library"] .v')?.textContent).toBe('41/60');
    expect(container.querySelector('[data-item="today"] .v')?.textContent).toBe('6–2');
    // No second row, and nothing to drag, until Customize.
    expect(container.querySelector('.bar-tray')).toBeNull();
    expect(container.querySelector('.bar-edit')).toBeNull();
  });

  it('follows the saved order and draws only the pills listed', () => {
    const settings = { ...defaultSettings(), barOrder: ['turn', 'opponent', 'flood', 'deck', 'oppLands', 'rank'] };
    const { container } = render(<Bar {...barProps({ settings })} />);
    expect(itemsOf(container)).toEqual(['turn', 'opponent', 'flood', 'deck', 'oppLands', 'rank']);
    expect(container.querySelector('[data-item="turn"] .v')?.textContent).toBe('5');
    expect(container.querySelector('[data-item="flood"] .v')?.textContent).toBe('Flooding');
    expect(container.querySelector('[data-item="oppLands"] .v')?.textContent).toBe(String(opponentBlock().lands));
    expect(container.querySelector('[data-item="seen"]')).toBeNull();
    expect(container.querySelector('[data-item="rank"] .v')?.textContent).toBe('Diamond 23/6');
  });

  it.each(['bar', 'minimal'] as const)('keeps only the logo and gear at Home on %s', (minimized) => {
    const settings = { ...defaultSettings(), minimized };
    const onCustomize = vi.fn();
    const idle = { ...idlePayload(), today: todayRecord() };
    const { container, rerender } = render(<Bar {...barProps({ settings, payload: idle, onCustomize })} />);
    expect(itemsOf(container)).toEqual([]);
    expect(container.querySelector('.logo')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Customize the bar' }));
    expect(onCustomize).toHaveBeenCalledOnce();
    for (const payload of [game(), planPayload()]) {
      rerender(<Bar {...barProps({ settings, payload })} />);
      expect(itemsOf(container)).toContain('deck');
    }
    rerender(<Bar {...barProps({ settings, payload: idle })} />);
    expect(itemsOf(container)).toEqual([]);
  });

  it('shows on each button whether its panel is open, and toggles it', () => {
    const onToggle = vi.fn();
    render(<Bar {...barProps({ onToggle, info: { ...closed, deckOpen: true } })} />);
    const deck = screen.getByRole('button', { name: 'Hide the deck panel' });
    expect(deck.getAttribute('aria-pressed')).toBe('true');
    expect(deck.textContent).toBe('Deck');
    const opponent = screen.getByRole('button', { name: 'Show the opponent panel' });
    expect(opponent.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(deck);
    fireEvent.click(opponent);
    expect(onToggle.mock.calls).toEqual([['deck'], ['opponent']]);
  });

  it('carries the opponent on its button: their colours and the deck name, with the full line as its tooltip', () => {
    const { container } = render(<Bar {...barProps({ pulse: true })} />);
    const button = container.querySelector('[data-item="opponent"]') as HTMLButtonElement;
    expect(Array.from(button.querySelectorAll('.bar-pips img')).map((img) => img.getAttribute('alt'))).toEqual(['B', 'R']);
    expect(button.querySelector('.bar-name')?.textContent).toBe('Rakdos Midrange');
    expect(button.getAttribute('title')).toMatch(/^Rakdos Midrange \(likely/);
    expect(button.disabled).toBe(false);
    // A card new this game: the button pulses, as the opponent rail's label does.
    expect(button.classList.contains('pulse')).toBe(true);
  });

  it('names no deck before one is known', () => {
    const unknown = { ...game(), opponent: { ...opponentBlock(), colors: '', deck: { label: null, source: 'none' as const, matched_cards: null } } };
    const early = render(<Bar {...barProps({ payload: unknown })} />);
    const live = early.container.querySelector('[data-item="opponent"]') as HTMLButtonElement;
    expect(live.disabled).toBe(false);
    expect(live.textContent).toBe('Opponent');
    expect(live.querySelector('.bar-pips')).toBeNull();
  });

  it('has no button for a panel that is turned off in the tracker', () => {
    const deckOnly = render(<Bar {...barProps({ settings: { ...defaultSettings(), opponentPanel: false } })} />);
    expect(itemsOf(deckOnly.container)).toEqual(['deck', 'turn', 'land']);
    cleanup();
    const opponentOnly = render(<Bar {...barProps({ settings: { ...defaultSettings(), deckPanel: false } })} />);
    expect(itemsOf(opponentOnly.container)).toEqual(['opponent', 'turn', 'land']);
  });

  it('says the tracker is not running on the logo, and hides game controls', () => {
    const { container } = render(<Bar {...barProps({ payload: offlinePayload(), offline: true })} />);
    expect(container.querySelector('.logo-wrap.offline .warn-badge')).toBeTruthy();
    expect(container.querySelector('.logo-wrap')?.getAttribute('title')).toMatch(/Not connected to Tapps Tracker/);
    expect(itemsOf(container)).toEqual([]);
    cleanup();
    const online = render(<Bar {...barProps()} />);
    expect(online.container.querySelector('.warn-badge')).toBeNull();
  });

  it('is dragged by its logo and opens Customize from its gear', () => {
    const onDragStart = vi.fn();
    const onCustomize = vi.fn();
    const { container } = render(<Bar {...barProps({ onDragStart, onCustomize })} />);
    fireEvent.mouseDown(container.querySelector('.bar .logo') as HTMLElement);
    expect(onDragStart).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Customize the bar' }));
    expect(onCustomize).toHaveBeenCalledTimes(1);
  });
});

describe('Bar: Customize', () => {
  const customizing = (overrides: Partial<Parameters<typeof Bar>[0]> = {}) => barProps({ customizing: true, ...overrides });
  /** A click without a drag: down and up in one place. */
  const tap = (el: Element) => {
    fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: 5, clientY: 5 });
    fireEvent.pointerUp(el, { button: 0, pointerId: 1, clientX: 5, clientY: 5 });
  };

  it('gives every shown item a grip and lists the hidden pills in a second row', () => {
    const { container } = render(<Bar {...customizing()} />);
    expect(itemsOf(container)).toEqual(['deck', 'opponent', 'turn', 'land', 'library', 'today']);
    expect(container.querySelectorAll('.bar .bar-edit .grip').length).toBe(6);
    const tray = container.querySelector('.bar-tray') as HTMLElement;
    expect(within(tray).getByText('Hidden')).toBeTruthy();
    expect(itemsOf(container, '.bar-tray')).toEqual(['flood', 'oppLands', 'rank']);
    // The gear is the way in; in Customize the row's own buttons take its place.
    expect(screen.queryByRole('button', { name: 'Customize the bar' })).toBeNull();
    // The buttons do not toggle a panel while they are being arranged.
    expect(screen.queryByRole('button', { name: /the deck panel/ })).toBeNull();
  });

  it('draws every pill while customizing, with a dash where it has nothing to show', () => {
    const { container } = render(<Bar {...customizing({ payload: idlePayload() })} />);
    expect(itemsOf(container)).toEqual(['deck', 'opponent', 'turn', 'land', 'library', 'today']);
    expect(container.querySelector('.bar [data-item="land"] .v')?.textContent).toBe('—');
    expect(container.querySelector('.bar-tray [data-item="rank"] .v')?.textContent).toBe('—');
  });

  it('puts the second row above the bar when the shell says there is no room below', () => {
    const below = render(<Bar {...customizing()} />);
    expect(below.container.querySelector('.bar-shell')?.classList.contains('tray-above')).toBe(false);
    cleanup();
    const above = render(<Bar {...customizing({ info: { ...closed, trayAbove: true } })} />);
    expect(above.container.querySelector('.bar-shell')?.classList.contains('tray-above')).toBe(true);
  });

  it('hides a shown pill and shows a hidden one on a click', () => {
    const onOrder = vi.fn();
    const { container } = render(<Bar {...customizing({ onOrder })} />);
    tap(container.querySelector('.bar [data-item="library"]') as HTMLElement);
    expect(onOrder).toHaveBeenLastCalledWith(['deck', 'opponent', 'turn', 'land', 'today']);
    tap(container.querySelector('.bar-tray [data-item="rank"]') as HTMLElement);
    expect(onOrder).toHaveBeenLastCalledWith(['deck', 'opponent', 'turn', 'land', 'library', 'today', 'rank']);
  });

  it('never hides a panel button', () => {
    const onOrder = vi.fn();
    const { container } = render(<Bar {...customizing({ onOrder })} />);
    tap(container.querySelector('.bar [data-item="deck"]') as HTMLElement);
    fireEvent.keyDown(container.querySelector('.bar [data-item="opponent"]') as HTMLElement, { key: 'Enter' });
    expect(onOrder).not.toHaveBeenCalled();
  });

  it('moves the focused item with the arrow keys and hides or shows it with Enter or Space', () => {
    const onOrder = vi.fn();
    const { container } = render(<Bar {...customizing({ onOrder })} />);
    const land = container.querySelector('.bar [data-item="land"]') as HTMLElement;
    fireEvent.keyDown(land, { key: 'ArrowRight' });
    expect(onOrder).toHaveBeenLastCalledWith(['deck', 'opponent', 'turn', 'library', 'land', 'today']);
    fireEvent.keyDown(land, { key: 'ArrowLeft' });
    expect(onOrder).toHaveBeenLastCalledWith(['deck', 'opponent', 'land', 'turn', 'library', 'today']);
    fireEvent.keyDown(land, { key: 'Enter' });
    expect(onOrder).toHaveBeenLastCalledWith(['deck', 'opponent', 'turn', 'library', 'today']);
    fireEvent.keyDown(container.querySelector('.bar-tray [data-item="flood"]') as HTMLElement, { key: ' ' });
    expect(onOrder).toHaveBeenLastCalledWith(['deck', 'opponent', 'turn', 'land', 'library', 'today', 'flood']);
  });

  it('reorders by dragging: the item follows the pointer among the others', () => {
    const onOrder = vi.fn();
    const { container } = render(<Bar {...customizing({ onOrder })} />);
    // jsdom lays nothing out: give the bar's row and its items their places.
    const place = (el: Element, left: number, top: number, width: number, height: number) => {
      (el as HTMLElement).getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    };
    place(container.querySelector('.bar') as HTMLElement, 0, 0, 400, 38);
    place(container.querySelector('.bar-tray') as HTMLElement, 0, 42, 400, 38);
    const order = ['deck', 'opponent', 'turn', 'land', 'library', 'today'];
    const layout = () => order.forEach((id, index) => { const el = container.querySelector(`.bar [data-item="${id}"]`); if (el) place(el, 30 + index * 70, 4, 60, 30); });
    layout();
    const today = container.querySelector('.bar [data-item="today"]') as HTMLElement;
    fireEvent.pointerDown(today, { button: 0, pointerId: 1, clientX: 340, clientY: 19 });
    // Dragged left to between Deck (centre 60) and Opponent (centre 130).
    fireEvent.pointerMove(today, { pointerId: 1, clientX: 100, clientY: 19 });
    expect(itemsOf(container)).toEqual(['deck', 'today', 'opponent', 'turn', 'land', 'library']);
    expect(container.querySelector('.bar [data-item="today"]')?.classList.contains('dragging')).toBe(true);
    // Nothing is saved until it is dropped.
    expect(onOrder).not.toHaveBeenCalled();
    fireEvent.pointerUp(container.querySelector('.bar [data-item="today"]') as HTMLElement, { pointerId: 1, clientX: 100, clientY: 19 });
    expect(onOrder).toHaveBeenCalledWith(['deck', 'today', 'opponent', 'turn', 'land', 'library']);
  });

  it('hides a pill dragged onto the Hidden row', () => {
    const onOrder = vi.fn();
    const { container } = render(<Bar {...customizing({ onOrder })} />);
    const place = (el: Element, left: number, top: number, width: number, height: number) => {
      (el as HTMLElement).getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    };
    place(container.querySelector('.bar') as HTMLElement, 0, 0, 400, 38);
    place(container.querySelector('.bar-tray') as HTMLElement, 0, 42, 400, 38);
    const land = container.querySelector('.bar [data-item="land"]') as HTMLElement;
    fireEvent.pointerDown(land, { button: 0, pointerId: 1, clientX: 200, clientY: 19 });
    fireEvent.pointerMove(land, { pointerId: 1, clientX: 200, clientY: 60 });
    expect(itemsOf(container, '.bar-tray')).toContain('land');
    fireEvent.pointerUp(container.querySelector('[data-item="land"]') as HTMLElement, { pointerId: 1, clientX: 200, clientY: 60 });
    expect(onOrder).toHaveBeenCalledWith(['deck', 'opponent', 'turn', 'library', 'today']);
  });

  it('closes with Done or Esc, and opens the overlay settings from its row', () => {
    const onDone = vi.fn();
    const onOpenSettings = vi.fn();
    const { container } = render(<Bar {...customizing({ onDone, onOpenSettings })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Overlay settings' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.keyDown(container.querySelector('.bar [data-item="land"]') as HTMLElement, { key: 'Escape' });
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it('says so when nothing is hidden', () => {
    const settings = { ...defaultSettings(), barOrder: ['deck', 'opponent', 'land', 'library', 'today', 'turn', 'flood', 'oppLands', 'rank'] };
    const { container } = render(<Bar {...customizing({ settings })} />);
    expect(itemsOf(container, '.bar-tray')).toEqual([]);
    expect(container.querySelector('.bar-tray')?.textContent).toContain('Nothing hidden');
  });
});

describe('the bar\'s styles', () => {
  it('never style a bare `.bar`: the rail\'s deck meter has that class too', async () => {
    // Read from disk: vitest hands tests an empty string for a stylesheet import.
    // @ts-expect-error -- the page's tsconfig has no Node types; vitest runs in Node.
    const fs = (await import('node:fs')) as { readFileSync: (path: string, encoding: string) => string };
    // From the package folder, where vitest runs (jsdom gives this module an http address).
    const styles = fs.readFileSync('src/styles.css', 'utf8');
    // The sheet itself, not a test stand-in for it.
    expect(styles).toContain('.rail .bar {');
    expect(styles).toContain('.bar-shell .bar {');
    // Every selector that ends in `.bar` must come under the rail or the bar's own shell.
    const loose = styles
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('}')
      .map((rule: string) => (rule.includes('{') ? rule.slice(0, rule.indexOf('{')) : ''))
      .flatMap((selectors: string) => selectors.split(','))
      .map((selector: string) => selector.trim())
      .filter((selector: string) => /(^|\s)\.bar$/.test(selector) && !/\.rail |\.bar-shell/.test(selector));
    expect(loose).toEqual([]);
  });
});

describe('the bar on a screen edge', () => {
  it('squares the corners on the edges it is attached to, and floats with none', () => {
    const floating = render(<Bar {...barProps()} />);
    expect(floating.container.querySelector('.bar-shell')?.className).toBe('bar-shell');
    cleanup();
    const corner = render(<Bar {...barProps({ info: { ...closed, attached: { ...free, bottom: true, left: true } } })} />);
    const shell = corner.container.querySelector('.bar-shell') as HTMLElement;
    expect(shell.classList.contains('at-bottom')).toBe(true);
    expect(shell.classList.contains('at-left')).toBe(true);
    expect(shell.classList.contains('at-top')).toBe(false);
    expect(shell.classList.contains('at-right')).toBe(false);
  });

  it('keeps the edge while customizing, with the Hidden row on the inner side', () => {
    const { container } = render(<Bar {...barProps({ customizing: true, info: { ...closed, trayAbove: true, attached: { ...free, bottom: true, right: true } } })} />);
    const shell = container.querySelector('.bar-shell') as HTMLElement;
    expect(shell.classList.contains('customizing')).toBe(true);
    expect(shell.classList.contains('tray-above')).toBe(true);
    expect(shell.classList.contains('at-bottom')).toBe(true);
    expect(shell.classList.contains('at-right')).toBe(true);
  });
});

describe('the minimal bar', () => {
  const minimal = (overrides: Partial<Settings> = {}) => ({ ...detailed(), minimized: 'minimal' as const, ...overrides });

  it('is the same bar as one plain line: icons for the land odds and library', () => {
    const { container } = render(<Bar {...barProps({ settings: minimal() })} />);
    expect(container.querySelector('.bar-shell')?.classList.contains('minimal')).toBe(true);
    expect(itemsOf(container)).toEqual(['deck', 'opponent', 'turn', 'land', 'library', 'today']);
    expect(container.querySelectorAll('.stat-icon')).toHaveLength(4);
    expect(container.querySelector('[data-item="land"]')?.textContent).toBe('27%');
    expect(container.querySelector('[data-item="library"]')?.textContent).toBe('41/60');
    expect(container.querySelector('[data-item="today"]')?.textContent).toBe('6–2');
    // The ordinary bar keeps its own labels.
    cleanup();
    const bar = render(<Bar {...barProps()} />);
    expect(bar.container.querySelector('.bar-shell')?.classList.contains('minimal')).toBe(false);
    expect(bar.container.querySelector('[data-item="library"] .k')?.textContent).toBe('Library');
  });

  it('words every other pill tersely too, and leaves a figure that explains itself bare', () => {
    const settings = minimal({ barOrder: ['deck', 'opponent', 'turn', 'flood', 'oppLands', 'rank'] });
    const { container } = render(<Bar {...barProps({ settings })} />);
    expect(container.querySelector('[data-item="turn"]')?.textContent).toBe('5');
    expect(container.querySelector('[data-item="flood"]')?.textContent).toBe('Flooding');
    expect(container.querySelector('[data-item="oppLands"]')?.textContent).toBe(String(opponentBlock().lands));
    expect(container.querySelector('[data-item="rank"] .k')).toBeNull();
    expect(container.querySelector('[data-item="rank"]')?.textContent).toBe('Diamond 23/6');
  });

  it('keeps the opponent name without repeating the colors', () => {
    const { container } = render(<Bar {...barProps({ settings: minimal(), pulse: true })} />);
    const button = container.querySelector('[data-item="opponent"]') as HTMLButtonElement;
    expect(button.querySelector('.bar-pips')).toBeNull();
    expect(button.querySelector('img')).toBeNull();
    expect(button.querySelector('.bar-letters')).toBeNull();
    expect(button.querySelector('.bar-name')?.textContent).toBe('Rakdos Midrange');
    expect(button.classList.contains('pulse')).toBe(true);
  });

  it('keeps the buttons, the gear and Customize', () => {
    const onToggle = vi.fn();
    const onCustomize = vi.fn();
    const { container } = render(<Bar {...barProps({ settings: minimal(), onToggle, onCustomize, info: { ...closed, deckOpen: true } })} />);
    const deck = screen.getByRole('button', { name: 'Hide the deck panel' });
    expect(deck.getAttribute('aria-pressed')).toBe('true');
    expect(deck.querySelectorAll('svg path')).toHaveLength(1);
    expect(container.querySelectorAll('.bar-btn.opp svg path')).toHaveLength(2);
    fireEvent.click(deck);
    fireEvent.click(screen.getByRole('button', { name: 'Customize the bar' }));
    expect(onToggle).toHaveBeenCalledWith('deck');
    expect(onCustomize).toHaveBeenCalled();
    cleanup();
    const editing = render(<Bar {...barProps({ settings: minimal(), customizing: true })} />);
    expect(editing.container.querySelector('.bar-shell.minimal.customizing')).toBeTruthy();
    expect(itemsOf(editing.container, '.bar-tray')).toEqual(['flood', 'oppLands', 'rank']);
    expect(container).toBeTruthy();
  });

  it('draws its logo in white as a line drawing, still the handle it is dragged by', () => {
    const onDragStart = vi.fn();
    const { container } = render(<Bar {...barProps({ settings: minimal(), onDragStart })} />);
    // No image anywhere: the card mark and the mana pips are the coloured ones.
    expect(container.querySelector('.bar img')).toBeNull();
    const logo = container.querySelector('.bar svg.logo') as SVGElement;
    expect(logo.getAttribute('aria-label')).toBe('Tapps Tracker');
    fireEvent.mouseDown(logo);
    expect(onDragStart).toHaveBeenCalled();
  });

  it('says offline with a plain mark beside the logo', () => {
    const { container } = render(<Bar {...barProps({ settings: minimal(), offline: true, payload: null })} />);
    expect(container.querySelector('.logo-wrap.offline .warn-badge')?.textContent?.trim()).toBe('!');
  });
});

/** A shell that records what the page asks of it and lets a test send it events. */
function fakeShell(settings: Settings, bar: BarInfo = closed) {
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  const listeners = new Map<string, (payload: unknown) => void>();
  __setShell({
    async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
      calls.push([command, args]);
      if (command === 'get_settings') return settings as T;
      if (command === 'update_settings') return args?.settings as T;
      if (command === 'get_bar' || command === 'set_bar_size') return bar as T;
      if (command === 'set_bar_order') return { ...settings, barOrder: args?.order } as T;
      if (command === 'get_layout') return { layout: 'rail', pinned: true, panelOpen: false, visible: true, dock: 'left' } as T;
      if (command === 'platform') return 'macos' as T;
      return undefined as T;
    },
    async listen<T>(event: string, handler: (payload: T) => void) {
      listeners.set(event, handler as (payload: unknown) => void);
      return () => listeners.delete(event);
    },
    async startDragging() {
      calls.push(['startDragging', undefined]);
    },
  });
  return {
    calls,
    send: (event: string, payload: unknown) => listeners.get(event)?.(payload),
    /** The page has subscribed to this event. */
    hears: (event: string) => listeners.has(event),
    named: (command: string) => calls.filter(([name]) => name === command).map(([, args]) => args),
  };
}

describe('BarApp', () => {
  afterEach(() => {
    __setShell(null);
    vi.unstubAllGlobals();
    delete (window as { __TAPPS_VIEW__?: string }).__TAPPS_VIEW__;
  });

  it('is the page of the window the shell marks as the bar', () => {
    expect(pageView()).toBe('deck');
    (window as { __TAPPS_VIEW__?: string }).__TAPPS_VIEW__ = 'bar';
    expect(pageView()).toBe('bar');
  });

  it.each(['bar', 'minimal'] as const)('passes the %s logo grab point to the shell', async (minimized) => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const shell = fakeShell({ ...defaultSettings(), minimized });
    const { container } = render(<BarApp />);
    await vi.waitFor(() => expect(container.querySelector('.logo')).toBeTruthy());
    const logo = container.querySelector('.logo')!;
    fireEvent.mouseDown(logo, { button: 2 });
    fireEvent.mouseDown(logo, { button: 0, clientX: 21, clientY: 75 });
    await vi.waitFor(() => expect(shell.named('start_bar_drag')).toEqual([{ x: 21, y: 75 }]));
    expect(shell.named('startDragging')).toEqual([]);
  });

  it('draws the body the deck page shares, and the panels the shell says are open', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const shell = fakeShell({ ...defaultSettings(), minimized: 'bar' });
    const { container } = render(<BarApp />);
    await vi.waitFor(() => expect(shell.hears('overlay-payload')).toBe(true));
    // Nothing shared yet: the logo says the tracker is not answering.
    expect(container.querySelector('.logo-wrap.offline')).toBeTruthy();
    shell.send('overlay-payload', game());
    await vi.waitFor(() => expect(container.querySelector('[data-item="land"] .v')?.textContent).toBe('27%'));
    expect(container.querySelector('.logo-wrap.offline')).toBeNull();
    shell.send('overlay-bar', { ...closed, deckOpen: true });
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Hide the deck panel' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Hide the deck panel' }));
    await vi.waitFor(() => expect(shell.named('toggle_pane')).toEqual([{ pane: 'deck' }]));
    // The link is lost: the deck page shares null.
    shell.send('overlay-payload', null);
    await vi.waitFor(() => expect(container.querySelector('.logo-wrap.offline')).toBeTruthy());
  });

  it('saves a new order through the shell and opens the settings in the deck window', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const shell = fakeShell({ ...defaultSettings(), minimized: 'bar' });
    const { container } = render(<BarApp />);
    await vi.waitFor(() => expect(shell.hears('overlay-payload')).toBe(true));
    shell.send('overlay-payload', game());
    fireEvent.click(screen.getByRole('button', { name: 'Customize the bar' }));
    await vi.waitFor(() => expect(container.querySelector('.bar-tray')).toBeTruthy());
    const rank = container.querySelector('.bar-tray [data-item="rank"]') as HTMLElement;
    fireEvent.keyDown(rank, { key: 'Enter' });
    await vi.waitFor(() => expect(shell.named('set_bar_order')).toEqual([{ order: ['deck', 'opponent', 'turn', 'land', 'rank'] }]));
    await vi.waitFor(() => expect(itemsOf(container)).toEqual(['deck', 'opponent', 'turn', 'land', 'rank']));
    fireEvent.click(screen.getByRole('button', { name: 'Overlay settings' }));
    await vi.waitFor(() => expect(shell.named('open_settings').length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await vi.waitFor(() => expect(container.querySelector('.bar-tray')).toBeNull());
    // Another window changed the settings (the flyout's Restore defaults): the bar follows.
    shell.send('overlay-settings', { ...defaultSettings(), minimized: 'bar', barOrder: ['deck', 'opponent'] });
    await vi.waitFor(() => expect(itemsOf(container)).toEqual(['deck', 'opponent']));
  });

  it('measures its whole content and its own row for the shell, which sizes the window to them', async () => {
    const shell = document.createElement('div');
    const row = document.createElement('div');
    row.className = 'bar';
    shell.append(row);
    const sized = (el: HTMLElement, width: number, height: number) => {
      Object.defineProperty(el, 'offsetWidth', { value: width });
      Object.defineProperty(el, 'offsetHeight', { value: height });
    };
    sized(shell, 663, 80);
    sized(row, 463, 38);
    // A pixel wider than measured: the shell rounds the scaled size down.
    expect(measureBar(shell)).toEqual({ width: 664, height: 80, rowWidth: 464, rowHeight: 38 });
    expect(fitBar(shell, 1366, 200)).toEqual({ scale: 200, size: measureBar(shell) });
    expect(fitBar(shell, 664, 200)).toEqual({
      scale: 100,
      size: { width: 332, height: 40, rowWidth: 232, rowHeight: 19 },
    });
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const fake = fakeShell({ ...defaultSettings(), minimized: 'bar' });
    render(<BarApp />);
    // jsdom lays nothing out, so the numbers are zeros; the report is what matters.
    await vi.waitFor(() => expect(fake.named('set_bar_size')).toEqual([{ width: 1, height: 0, rowWidth: 1, rowHeight: 0 }]));
  });

  it('takes the look settings: scale, the rail opacity and the accessibility looks', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    fakeShell({ ...defaultSettings(), minimized: 'bar', scale: 150, railOpacity: 0, palette: 'colorblind' });
    const { container } = render(<BarApp />);
    await vi.waitFor(() => expect(container.querySelector('.bar-root')).toBeTruthy());
    const root = container.querySelector('.bar-root') as HTMLElement;
    expect(root.style.getPropertyValue('--scale')).toBe('1.5');
    expect(root.classList.contains('no-bg')).toBe(true);
    expect(root.getAttribute('data-palette')).toBe('colorblind');
  });

  it('draws the minimal bar on its own background, half opaque by default', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    fakeShell({ ...defaultSettings(), minimized: 'minimal' });
    const { container } = render(<BarApp />);
    await vi.waitFor(() => expect(container.querySelector('.bar-root')).toBeTruthy());
    const root = container.querySelector('.bar-root') as HTMLElement;
    expect(root.classList.contains('has-bg')).toBe(true);
    expect(root.style.getPropertyValue('--rail-alpha')).toBe(String(tintAlpha(0.5)));
  });

  it('takes the minimal bar off its background at 0, whatever the rail opacity', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    fakeShell({ ...defaultSettings(), minimized: 'minimal', minimalOpacity: 0, railOpacity: 0.9 });
    const { container } = render(<BarApp />);
    await vi.waitFor(() => expect(container.querySelector('.bar-root')).toBeTruthy());
    expect((container.querySelector('.bar-root') as HTMLElement).classList.contains('no-bg')).toBe(true);
  });

  it('keeps the bar its background at the same opacity', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    fakeShell({ ...defaultSettings(), minimized: 'bar', railOpacity: 0.8 });
    const { container } = render(<BarApp />);
    await vi.waitFor(() => expect(container.querySelector('.bar-root')).toBeTruthy());
    expect((container.querySelector('.bar-root') as HTMLElement).classList.contains('has-bg')).toBe(true);
  });

  it('gives the minimal bar a solid ground under high contrast', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    fakeShell({ ...defaultSettings(), minimized: 'minimal', highContrast: true });
    const { container } = render(<BarApp />);
    await vi.waitFor(() => expect(container.querySelector('.bar-root')).toBeTruthy());
    expect((container.querySelector('.bar-root') as HTMLElement).classList.contains('has-bg')).toBe(true);
  });
});

describe('bar style in the other windows', () => {
  afterEach(() => {
    __setShell(null);
    vi.unstubAllGlobals();
    delete (window as { __TAPPS_SETTINGS__?: object }).__TAPPS_SETTINGS__;
  });

  it('draws no deck rail: the folded deck window is empty until the settings open in it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(inGamePayload()), { status: 200, headers: { ETag: '"1"' } })));
    (window as { __TAPPS_SETTINGS__?: object }).__TAPPS_SETTINGS__ = { minimized: 'bar' };
    const { container } = render(<App />);
    await vi.waitFor(() => expect(container.querySelector('.root.bar-style')).toBeTruthy());
    expect(container.querySelector('.rail')).toBeNull();
    expect(container.querySelector('.panel')).toBeNull();
    window.dispatchEvent(new CustomEvent('tapps:overlay-open-settings'));
    await vi.waitFor(() => expect(screen.getByRole('dialog', { name: 'Overlay settings' })).toBeTruthy());
    expect(container.querySelector('.rail')).toBeNull();
    // The tracker switches back to the rails: the rail returns.
    window.dispatchEvent(new CustomEvent('tapps:overlay-settings', { detail: { ...defaultSettings(), minimized: 'rail' } }));
    await vi.waitFor(() => expect(container.querySelector('.rail')).toBeTruthy());
  });

  it('edits the sample rail live and keeps the change after closing preview', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(idlePayload())));
    const shell = fakeShell(defaultSettings());
    const { container } = render(<App />);
    await vi.waitFor(() => expect(shell.hears('overlay-open-settings')).toBe(true));
    const layout = { layout: 'rail', pinned: true, visible: true, dock: 'left', panelOpen: false };
    shell.send('overlay-layout', { ...layout, preview: true });
    shell.send('overlay-open-settings', undefined);
    await vi.waitFor(() => expect(container.querySelector('.fly')).toBeTruthy());
    fireEvent.click(container.querySelector('.rail-editor summary')!);
    fireEvent.click(container.querySelector('[data-stat="today"]')!);
    await vi.waitFor(() => expect(container.querySelector('.rail')?.textContent).toContain('6–2'));
    expect(shell.named('update_settings')[0]?.settings).toMatchObject({ railOrder: ['turn', 'land', 'library', 'today'] });
    shell.send('overlay-layout', { ...layout, preview: false });
    await vi.waitFor(() => expect(container.querySelector('.fly')).toBeNull());
    expect(container.querySelector('.rail')?.textContent).toContain('Today');
  });

  it('ends preview on a real game even with only the deck rail enabled', async () => {
    let live = false;
    const fetchGame = vi.fn(async () => Response.json(live ? inGamePayload() : idlePayload()));
    vi.stubGlobal('fetch', fetchGame);
    const shell = fakeShell({ ...defaultSettings(), opponentPanel: false });
    render(<App />);
    await vi.waitFor(() => expect(fetchGame).toHaveBeenCalled());
    const layout = { layout: 'rail', pinned: false, panelOpen: false, visible: true, dock: 'left', preview: true };
    fetchGame.mockClear();
    shell.send('overlay-layout', layout);
    await vi.waitFor(() => expect(fetchGame).toHaveBeenCalled());
    expect(shell.named('end_preview')).toHaveLength(0);
    live = true;
    shell.send('overlay-settings', { ...defaultSettings(), opponentPanel: false });
    await vi.waitFor(() => expect(shell.named('end_preview').length).toBeGreaterThan(0));
  });

  it('shares each body with the bar even with the opponent panel off', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(inGamePayload()), { status: 200, headers: { ETag: '"1"' } })));
    const shell = fakeShell({ ...defaultSettings(), minimized: 'bar', opponentPanel: false });
    render(<App />);
    type Shared = { payload: { state: { deck_name: string } } | null };
    const bodies = () => (shell.named('share_payload') as Shared[]).filter((call) => call.payload !== null);
    await vi.waitFor(() => expect(bodies().length).toBeGreaterThan(0));
    expect(bodies()[0].payload?.state.deck_name).toBe('Mono-Red Aggro');
    cleanup();
    __setShell(null);
    // Rails, opponent panel off: nobody to share with.
    const rails = fakeShell({ ...defaultSettings(), opponentPanel: false });
    render(<App />);
    await vi.waitFor(() => expect(rails.named('get_layout').length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(rails.named('share_payload')).toEqual([]);
  });

  it('draws no opponent rail either', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(opponentPayload()), { status: 200, headers: { ETag: '"1"' } })));
    (window as { __TAPPS_SETTINGS__?: object }).__TAPPS_SETTINGS__ = { minimized: 'bar' };
    const { container } = render(<OpponentApp />);
    await vi.waitFor(() => expect(container.querySelector('.opp-root.bar-style')).toBeTruthy());
    expect(container.querySelector('.opp-rail')).toBeNull();
    window.dispatchEvent(new CustomEvent('tapps:overlay-settings', { detail: defaultSettings() }));
    await vi.waitFor(() => expect(container.querySelector('.opp-rail')).toBeTruthy());
  });

  it('treats the minimal bar as bar style in every window', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(opponentPayload()), { status: 200, headers: { ETag: '"1"' } })));
    (window as { __TAPPS_SETTINGS__?: object }).__TAPPS_SETTINGS__ = { minimized: 'minimal' };
    const deck = render(<App />);
    await vi.waitFor(() => expect(deck.container.querySelector('.root.bar-style')).toBeTruthy());
    expect(deck.container.querySelector('.rail')).toBeNull();
    cleanup();
    const opponent = render(<OpponentApp />);
    await vi.waitFor(() => expect(opponent.container.querySelector('.opp-root.bar-style')).toBeTruthy());
    expect(opponent.container.querySelector('.opp-rail')).toBeNull();
    cleanup();
    __setShell(null);
    // And the deck page shares bodies with it, opponent panel or not.
    const shell = fakeShell({ ...defaultSettings(), minimized: 'minimal', opponentPanel: false });
    render(<App />);
    type Shared = { payload: object | null };
    await vi.waitFor(() => expect((shell.named('share_payload') as Shared[]).some((call) => call.payload !== null)).toBe(true));
  });

  it('shows a sample while previewing and returns to the actual idle payload', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const shell = fakeShell({ ...defaultSettings(), minimized: 'bar' });
    const { container } = render(<BarApp />);
    await vi.waitFor(() => expect(shell.hears('overlay-payload')).toBe(true));
    shell.send('overlay-payload', idlePayload());
    shell.send('overlay-bar', { ...closed, preview: true });
    await vi.waitFor(() => expect(itemsOf(container)).toContain('land'));
    expect(container.textContent).toContain('Rakdos Midrange');
    fireEvent.click(screen.getByRole('button', { name: 'Customize the bar' }));
    await vi.waitFor(() => expect(container.querySelector('.bar-tray')).toBeTruthy());
    shell.send('overlay-bar', { ...closed, preview: false });
    await vi.waitFor(() => expect(container.querySelector('.bar-tray')).toBeNull());
    expect(itemsOf(container)).toEqual([]);
  });

  it('reuses the bar after Rail without reopening Customize', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const shell = fakeShell({ ...defaultSettings(), minimized: 'minimal' });
    const { container } = render(<BarApp />);
    await vi.waitFor(() => expect(shell.hears('overlay-settings')).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Customize the bar' }));
    await vi.waitFor(() => expect(container.querySelector('.bar-tray')).toBeTruthy());
    shell.send('overlay-settings', { ...defaultSettings(), minimized: 'rail' });
    shell.send('overlay-settings', { ...defaultSettings(), minimized: 'bar' });
    await vi.waitFor(() => expect(container.querySelector('.bar-tray')).toBeNull());
    expect(container.querySelector('.bar-shell')).toBeTruthy();
  });

  it('gives the bar window the minimal look and the edges the shell reports', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const shell = fakeShell({ ...defaultSettings(), minimized: 'minimal' }, { ...closed, attached: { ...free, top: true, right: true } });
    const { container } = render(<BarApp />);
    await vi.waitFor(() => expect(container.querySelector('.bar-shell.minimal')).toBeTruthy());
    const root = container.querySelector('.bar-root') as HTMLElement;
    expect(root.classList.contains('at-top')).toBe(true);
    expect(root.classList.contains('at-right')).toBe(true);
    // Dropped away from the edges: the shell says so and the classes go.
    shell.send('overlay-bar', closed);
    await vi.waitFor(() => expect(root.classList.contains('at-right')).toBe(false));
    // The tracker switches to the ordinary bar: same window, the other look.
    shell.send('overlay-settings', { ...defaultSettings(), minimized: 'bar' });
    await vi.waitFor(() => expect(container.querySelector('.bar-shell.minimal')).toBeNull());
    expect(container.querySelector('.bar-shell')).toBeTruthy();
  });

  it('keeps the minimized style through Restore defaults: it is the tracker\'s choice', () => {
    const restored = restoredDefaults({ ...defaultSettings(), minimized: 'bar', barOrder: ['deck', 'opponent', 'rank'], panelStyle: 'tracker' });
    expect(restored.minimized).toBe('bar');
    // The bar's own arrangement and the list's look are preferences: back to their defaults.
    expect(restored.barOrder).toEqual(['deck', 'opponent', 'turn', 'land']);
    expect(restored.panelStyle).toBe('full');
  });
});

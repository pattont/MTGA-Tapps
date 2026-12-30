import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Panel, deckColors } from '../components/Panel';
import { Rail, deckTone } from '../components/Rail';
import { Flyout } from '../components/Flyout';
import { rankText } from '../components/TodayRecord';
import { App, hoverSide, measureContentHeight, rootLook, tintAlpha } from '../App';
import { __setShell, defaultSettings } from '../tauri';
import { scalePercent, windowScale } from '../scale';
import { brawlState, drawQuality, inGamePayload, idlePayload, offlinePayload, todayRecord } from './fixtures';

afterEach(cleanup);

const noop = () => undefined;

function panelProps(overrides: Partial<Parameters<typeof Panel>[0]> = {}) {
  return {
    payload: inGamePayload(),
    link: 'online' as const,
    settings: defaultSettings(),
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

describe('Rail', () => {
  it('shows turn, land odds and library during a game', () => {
    render(<Rail payload={inGamePayload()} link="online" dock="right" landsInPlay={4} onOpenPanel={noop} onOpenSettings={noop} onDragStart={noop} />);
    expect(screen.getByText('5')).toBeTruthy();
    expect(screen.getByText('27').closest('.v.land')?.textContent).toBe('27%');
    expect(screen.getByText('41')).toBeTruthy();
    expect(screen.getByRole('button', { name: /open the deck panel/i })).toBeTruthy();
  });

  it('marks the optional draw reading with the meter’s Mana screw tone', () => {
    const payload = { ...inGamePayload(), draw_quality: { ...drawQuality(), lands_seen: 1, is_flood: false, is_screw: true } };
    render(<Rail order={['flood']} payload={payload} link="online" dock="right" landsInPlay={1} onOpenPanel={noop} onOpenSettings={noop} onDragStart={noop} />);
    expect(screen.getByText('Screw').classList.contains('zone-screw')).toBe(true);
  });

  it('shows dashes and a status dot when the tracker is down', () => {
    const { container } = render(<Rail payload={offlinePayload()} link="offline" dock="right" landsInPlay={null} onOpenPanel={noop} onOpenSettings={noop} onDragStart={noop} />);
    // No status dot: a broken tracker link shows as a warning badge on the
    // icon with a tooltip that says what to do; a working one shows nothing.
    expect(container.querySelector('.logo-wrap.offline .warn-badge')).toBeTruthy();
    expect(container.querySelector('.logo-wrap')?.getAttribute('title')).toMatch(/Not connected to Tapps Tracker/);
    const online = render(<Rail payload={inGamePayload()} link="online" dock="right" landsInPlay={4} onOpenPanel={noop} onOpenSettings={noop} onDragStart={noop} />);
    expect(online.container.querySelector('.warn-badge')).toBeNull();
  });
});

describe('Panel', () => {
  it('renders the header line, land strip and grouped lands', () => {
    const { container } = render(<Panel {...panelProps()} />);
    expect(screen.getByText('Mono-Red Aggro')).toBeTruthy();
    expect(screen.getByText('Std. BO1 Ranked · vs sansastark (1–2)')).toBeTruthy();
    expect(screen.getByText('PLAY')).toBeTruthy();
    // Lands fold into one row until opened.
    const landRow = screen.getByRole('button', { name: /Lands, 11 of 20 left/ });
    expect(landRow.textContent).toContain('11/20');
    expect(landRow.textContent).toContain('27%');
    expect(landRow.textContent).not.toContain('26.8');
    expect(screen.queryByText('Basic lands')).toBeNull();
    fireEvent.click(landRow);
    expect(screen.getByText('Basic lands')).toBeTruthy();
    expect(screen.getByText('Nonbasic lands')).toBeTruthy();
    expect(container.querySelectorAll('.pips img').length).toBe(1);
    expect(container.querySelector('.pips img')?.getAttribute('alt')).toBe('R');
    // No "Spells" caption: the list starts straight at the cards, and the
    // opened land rows sit a step in under the Lands row.
    expect(container.querySelector('.grp')).toBeNull();
    expect(container.querySelectorAll('.row.sub').length).toBe(2);
  });

  it('dims exhausted rows in 60-card and collapses them in Brawl', () => {
    const { container, rerender } = render(<Panel {...panelProps()} />);
    const shock = Array.from(container.querySelectorAll('.row')).find((r) => r.textContent?.includes('Shock'));
    expect(shock?.classList.contains('dim')).toBe(true);
    const brawl = { ...inGamePayload(), state: brawlState() };
    rerender(<Panel {...panelProps({ payload: brawl })} />);
    const toggle = screen.getByRole('button', { name: /drawn \(3\)/i });
    expect(container.querySelectorAll('.row.dim').length).toBe(0);
    fireEvent.click(toggle);
    expect(container.querySelectorAll('.row.dim').length).toBe(3);
  });

  it('shows every land when asked', () => {
    render(<Panel {...panelProps({ settings: { ...defaultSettings(), lands: 'all' } })} />);
    fireEvent.click(screen.getByRole('button', { name: /^Lands,/ }));
    expect(screen.getByText('Mountain')).toBeTruthy();
    expect(screen.getByText('Rockface Village')).toBeTruthy();
  });

  it('offers the sideboard as a row when the deck has one', () => {
    const onToggleSideboard = vi.fn();
    const payload = inGamePayload();
    payload.state = {
      ...payload.state!,
      sideboard: [
        { name: 'Obliterating Bolt', type_category: 'Sorcery', mana_cost: '{1}{R}', mana_value: 2, count: 3, land: false },
        { name: 'Urabrask\'s Forge', type_category: 'Artifact', mana_cost: '{2}{R}', mana_value: 3, count: 2, land: false },
      ],
    };
    render(<Panel {...panelProps({ payload, onToggleSideboard })} />);
    const row = screen.getByRole('button', { name: /Sideboard, 5 cards/ });
    fireEvent.click(row);
    expect(onToggleSideboard).toHaveBeenCalled();
  });

  it('marks counts as ceilings and says why when cards left the library unseen', () => {
    const payload = inGamePayload();
    payload.state = { ...payload.state!, library_size: 21, unseen: 24, draw_pool: 45 };
    const { container } = render(<Panel {...panelProps({ payload })} />);
    expect(container.querySelector('.note.warn')?.textContent).toContain('24 cards are unaccounted for');
    // The note leads the list, where it cannot scroll out of sight.
    expect(container.querySelector('.list-body')?.firstElementChild?.className).toBe('note warn');
    expect(screen.getByRole('button', { name: /Lands, 11 of 20 left/ }).textContent).toContain('≤11/20');
    expect(container.querySelector('.lands small')?.textContent).toBe('up to 11 of 21 left');
    const rage = container.querySelector('[data-key="Monstrous Rage"] .cnt');
    expect(rage?.textContent).toBe('≤4/4');
    expect(rage?.getAttribute('title')).toBe('At most 4 left');
    // A card with none left is certain: no ceiling mark.
    expect(container.querySelector('[data-key="Shock"] .cnt')?.textContent).toBe('0/4');
  });

  it('warns that counts may be stale after a message Arena only summarized', () => {
    const payload = inGamePayload();
    payload.state = { ...payload.state!, log_gap: true };
    const { container } = render(<Panel {...panelProps({ payload })} />);
    expect(container.querySelector('.note.warn')?.textContent).toContain("Arena's log skipped a large move");
    expect(container.querySelector('[data-key="Monstrous Rage"] .cnt')?.textContent).toBe('4/4');
  });

  it('shows no note while every card is accounted for', () => {
    const { container } = render(<Panel {...panelProps()} />);
    expect(container.querySelector('.note.warn')).toBeNull();
  });

  it('keeps the final library up on the results screen', () => {
    const payload = inGamePayload();
    payload.state = { ...payload.state!, game_active: false, game_over: true };
    const { container } = render(<Panel {...panelProps({ payload })} />);
    expect(screen.getByText('Mono-Red Aggro')).toBeTruthy();
    expect(screen.getByText('FINAL')).toBeTruthy();
    expect(screen.getByText(/Game over · Std\. BO1 Ranked/)).toBeTruthy();
    expect(container.querySelectorAll('.row').length).toBeGreaterThan(5);
  });

  it('has empty states for idle and offline', () => {
    const { container, rerender } = render(<Panel {...panelProps({ payload: idlePayload() })} />);
    expect(screen.getByText(/Waiting for a match/)).toBeTruthy();
    expect(screen.getByText('Tapps Tracker')).toBeTruthy();
    // Between games: no turn box, no subtitle — the pill says it all.
    expect(container.querySelector('.turn')).toBeNull();
    expect(container.querySelector('.head .deck > span')).toBeNull();
    rerender(<Panel {...panelProps({ payload: offlinePayload(), link: 'offline' })} />);
    expect(screen.getByText(/Tracker not running/)).toBeTruthy();
    expect(container.querySelector('.pill.off')).toBeTruthy();
  });
});

describe("Today's record", () => {
  const withSession = (today = todayRecord(), base = inGamePayload()) => ({ ...base, today });
  it('uses Full even if an older shell omits the record setting', () => {
    const settings = defaultSettings();
    Reflect.deleteProperty(settings, 'sessionRecord');
    const { container } = render(<Panel {...panelProps({ payload: withSession(), settings })} />);
    expect(container.querySelector('.ss-split')).toBeTruthy();
    render(<Flyout settings={settings} platform="windows" onChange={noop} onClose={noop} onQuit={noop} />);
    expect(screen.getByRole('group', { name: "Today's record" }).querySelector('.on')?.textContent).toBe('Full');
  });

  it('keeps ranked progress visible exactly once when a rail expands', () => {
    const settings = { ...defaultSettings(), sessionRecord: 'split' as const };
    const payload = withSession();
    const { container, rerender } = render(<Panel {...panelProps({ payload, settings })} />);
    expect(container.querySelectorAll('.ss-chip-rank')).toHaveLength(1);
    expect(container.querySelector('.panel-rank')).toBeNull();
    const first = withSession({ ...todayRecord(), games: 0, wins: 0, losses: 0, draws: 0 });
    rerender(<Panel {...panelProps({ payload: first, settings })} />);
    expect(container.querySelector('.panel-rank')?.textContent).toContain('Diamond 2 · 3/6');
    for (const change of [{ sessionRecord: 'off' }, { sessionRecord: 'scoreboard' }, { panelStyle: 'tracker' }] as const) {
      rerender(<Panel {...panelProps({ payload, settings: { ...settings, ...change } })} />);
      expect(container.querySelector('.panel-rank')).toBeTruthy();
    }
    for (const minimized of ['bar', 'minimal'] as const) {
      rerender(<Panel {...panelProps({ payload: first, settings: { ...settings, minimized } })} />);
      expect(container.querySelector('.panel-rank')).toBeNull();
    }
    rerender(<Panel {...panelProps({ payload: withSession({ ...todayRecord(), rank: null }), settings })} />);
    expect(container.querySelector('.ss-chip-rank')).toBeNull();
  });


  it('shows the record, win rate and Play / Draw win rates in One line mode', () => {
    const { container } = render(<Panel {...panelProps({ payload: withSession(), settings: { ...defaultSettings(), sessionRecord: "scoreboard" } })} />);
    const footer = container.querySelector('.ss.ss-line');
    expect(footer).toBeTruthy();
    expect(footer?.querySelector('.ss-lab')?.textContent).toBe('Today');
    expect(footer?.querySelector('.ss-rec')?.textContent).toBe('6–2');
    expect(footer?.querySelector('.ss-rate')?.textContent).toBe('75%');
    expect(Array.from(footer?.querySelectorAll('.ss-pd-v .ss-up') ?? []).map((el) => el.textContent)).toEqual(['67%', '80%']);
    expect(footer?.getAttribute('aria-label')).toMatch(/on the play: 2 wins, 1 loss/);
    // The last thing in the panel, after the card list.
    expect(container.querySelector('.panel')?.lastElementChild).toBe(footer);
  });

  describe('full (the Stream Kit record widget)', () => {
    const settings = { ...defaultSettings(), sessionRecord: 'split' as const };
    const footer = (session = todayRecord()) => render(<Panel {...panelProps({ payload: withSession(session), settings })} />).container.querySelector('.ss.ss-split');

    it('puts the record over the rank and deck chips, with Play and Draw columns', () => {
      const el = footer();
      expect(el?.querySelector('.ss-rec')?.textContent).toBe('6–2');
      expect(el?.querySelector('.ss-rate')?.textContent).toBe('75%');
      expect(Array.from(el?.querySelectorAll('.ss-chip') ?? []).map((chip) => chip.textContent)).toEqual(['Diamond 2 · 3/6', 'Deck 3–1']);
      // Each side's win rate over its record, from the first game.
      expect(Array.from(el?.querySelectorAll('.ss-col') ?? []).map((col) => col.textContent)).toEqual(['Play67%2–1', 'Draw80%4–1']);
      expect(el?.getAttribute('aria-label')).toMatch(/rank: Diamond 2 · 3\/6; with this deck: 3 wins, 1 loss/);
    });

    it('shows no rank outside ranked queues and keeps the deck record', () => {
      const el = footer({ ...todayRecord(), rank: null });
      expect(Array.from(el?.querySelectorAll('.ss-chip') ?? []).map((chip) => chip.textContent)).toEqual(['Deck 3–1']);
    });

    it('drops the chips without a rank or a deck result, and a side with no games', () => {
      // An older tracker sends neither field.
      const { rank: _rank, deck: _deck, ...older } = todayRecord();
      const el = footer({ ...older, draw: { wins: 0, losses: 0 } });
      expect(el?.querySelector('.ss-chips')).toBeNull();
      expect(Array.from(el?.querySelectorAll('.ss-col') ?? []).map((col) => col.textContent)).toEqual(['Play67%2–1']);
      expect(footer({ ...todayRecord(), deck: { wins: 0, losses: 0 }, rank: null })?.querySelector('.ss-chips')).toBeNull();
    });

    it('names Mythic by rank or percentile', () => {
      const mythic = { rank_class: 'Mythic', rank_level: 1, rank_step: 0, rank_steps: 1, mythic_percentile: 92, mythic_rank: null };
      expect(rankText(mythic)).toBe('Mythic 92%');
      expect(rankText({ ...mythic, mythic_rank: 431 })).toBe('Mythic #431');
      expect(rankText({ ...mythic, mythic_percentile: null })).toBe('Mythic');
    });
  });

  it('shows draws, a red rate under 50% and a dash for a side with no games', () => {
    const session = { ...todayRecord(), wins: 1, losses: 3, draws: 1, win_rate: 25, play: { wins: 1, losses: 3 }, draw: { wins: 0, losses: 0 } };
    const { container } = render(<Panel {...panelProps({ payload: withSession(session), settings: { ...defaultSettings(), sessionRecord: "scoreboard" } })} />);
    expect(container.querySelector('.ss-rec')?.textContent).toBe('1–3–1');
    expect(container.querySelector('.ss-pd-v .ss-down')?.textContent).toBe('25%');
    expect(container.querySelector('.ss-pd-v')?.textContent).toBe('25%/–');
  });

  it('stays between games and hides when off, before the first result, or without a tracker', () => {
    const { container, rerender } = render(<Panel {...panelProps({ payload: withSession(todayRecord(), idlePayload()) })} />);
    expect(screen.getByText(/Waiting for a match/)).toBeTruthy();
    expect(container.querySelector('.ss')).toBeTruthy();
    rerender(<Panel {...panelProps({ payload: withSession(), settings: { ...defaultSettings(), sessionRecord: 'off' } })} />);
    expect(container.querySelector('.ss')).toBeNull();
    rerender(<Panel {...panelProps({ payload: withSession({ ...todayRecord(), games: 0, wins: 0, losses: 0, win_rate: null, play: { wins: 0, losses: 0 }, draw: { wins: 0, losses: 0 } }) })} />);
    expect(container.querySelector('.ss')).toBeNull();
    rerender(<Panel {...panelProps({ payload: offlinePayload(), link: 'offline' })} />);
    expect(container.querySelector('.ss')).toBeNull();
  });
});

describe('flood meter', () => {
  const withMeter = (floodMeter: 'off' | 'above' | 'below', payload = inGamePayload()) =>
    render(
      <Panel
        {...panelProps({
          payload: { ...payload, today: todayRecord(), draw_quality: drawQuality() },
          settings: { ...defaultSettings(), floodMeter },
        })}
      />,
    ).container;

  it('sits at the very bottom when set below today\'s record', () => {
    const container = withMeter('below');
    const meter = container.querySelector('.fm');
    expect(meter?.classList.contains('fm-flood')).toBe(true);
    expect(meter?.querySelector('.fm-status')?.textContent).toBe('Flooding');
    expect(meter?.querySelector('.fm-numbers')?.textContent).toBe('7 of 10 · exp 4.0 (+3.0)');
    expect(container.querySelector('.panel')?.lastElementChild).toBe(meter);
    expect(meter?.previousElementSibling?.classList.contains('ss')).toBe(true);
    // The gauge: orange screw zone from the left, blue flood zone to the right, the dot at 7 of 10.
    const style = (meter as HTMLElement).style;
    expect(style.getPropertyValue('--fm-now')).toBe('70%');
    expect(style.getPropertyValue('--fm-expected')).toBe('40%');
    expect(parseFloat(style.getPropertyValue('--fm-screw'))).toBeLessThan(40);
    expect(parseFloat(style.getPropertyValue('--fm-flood'))).toBeGreaterThan(40);
  });

  it('goes above today\'s record by default, or nowhere when off', () => {
    expect(defaultSettings().floodMeter).toBe('above');
    const above = withMeter('above');
    expect(above.querySelector('.fm')?.nextElementSibling?.classList.contains('ss')).toBe(true);
    cleanup();
    expect(withMeter('off').querySelector('.fm')).toBeNull();
  });

  it('shows only with a game on screen, and not before a card is seen', () => {
    expect(withMeter('below', idlePayload()).querySelector('.fm')).toBeNull();
    cleanup();
    const { container } = render(
      <Panel {...panelProps({ payload: { ...inGamePayload(), draw_quality: { ...drawQuality(), total_cards_seen: 0, lands_seen: 0 } } })} />,
    );
    expect(container.querySelector('.fm')).toBeNull();
  });
});

describe('deckColors', () => {
  it('reads colours from casting costs, hybrid included, in WUBRG order', () => {
    expect(deckColors([{ mana_cost: '{1}{G}' }, { mana_cost: '{W/U}' }, { mana_cost: null }])).toEqual(['W', 'U', 'G']);
  });
});

describe('tintAlpha', () => {
  it('drives only the ground: solid at the top, linear, gone at zero', () => {
    expect(tintAlpha(1)).toBe(1);
    expect(tintAlpha(0.6)).toBe(0.6);
    expect(tintAlpha(0)).toBe(0);
  });
});

describe('deckTone', () => {
  it('goes yellow at half the deck and red under 15 cards', () => {
    expect(deckTone(41, 60)).toBe('ok');
    expect(deckTone(30, 60)).toBe('warn');
    expect(deckTone(15, 60)).toBe('warn');
    expect(deckTone(14, 60)).toBe('low');
    expect(deckTone(60, 100)).toBe('ok');
    expect(deckTone(50, 100)).toBe('warn');
  });
});

describe('App with the deck panel off (opponent only)', () => {
  it('draws nothing of the deck panel, and still opens the settings when asked', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    (window as { __TAPPS_SETTINGS__?: object }).__TAPPS_SETTINGS__ = { deckPanel: false };
    const { container } = render(<App />);
    await vi.waitFor(() => expect(container.querySelector('.root.deck-off')).toBeTruthy());
    expect(container.querySelector('.rail')).toBeNull();
    expect(container.querySelector('.panel')).toBeNull();
    expect(container.querySelector('.root')?.children.length).toBe(0);
    // The tracker's menu, or the opponent panel's gear, asks for the settings.
    window.dispatchEvent(new CustomEvent('tapps:overlay-open-settings'));
    await vi.waitFor(() => expect(screen.getByRole('dialog', { name: 'Overlay settings' })).toBeTruthy());
    expect(container.querySelector('.rail')).toBeNull();
    // The tracker turns the deck panel back on: the rail returns.
    window.dispatchEvent(new CustomEvent('tapps:overlay-settings', { detail: { ...defaultSettings(), deckPanel: true } }));
    await vi.waitFor(() => expect(container.querySelector('.rail')).toBeTruthy());
    delete (window as { __TAPPS_SETTINGS__?: object }).__TAPPS_SETTINGS__;
    vi.unstubAllGlobals();
  });
});

describe('the accessibility looks on the root', () => {
  it('leaves the standard look without attributes and the sliders in charge', () => {
    const look = rootLook(defaultSettings(), 0.8);
    expect(look.attrs).toEqual({ 'data-palette': undefined, 'data-contrast': undefined });
    expect(look.background).toBe('has-bg');
    expect(look.tintAlpha).toBe(tintAlpha(0.83));
    expect(look.railAlpha).toBe(tintAlpha(0.84));
    expect(rootLook({ ...defaultSettings(), opacity: 0 }, 0).background).toBe('no-bg');
  });

  it('keeps the ground solid under high contrast, whatever the sliders say', () => {
    const look = rootLook({ ...defaultSettings(), highContrast: true, opacity: 0, railOpacity: 0 }, 0);
    expect(look.attrs['data-contrast']).toBe('high');
    expect(look.background).toBe('has-bg');
    expect(look.tintAlpha).toBe(1);
    expect(look.railAlpha).toBe(1);
    expect(rootLook({ ...defaultSettings(), palette: 'colorblind' }, 0.8).attrs['data-palette']).toBe('colorblind');
  });

  it('puts the attributes on the deck window\'s root and takes them off again', async () => {
    __setShell(null);
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    (window as { __TAPPS_SETTINGS__?: object }).__TAPPS_SETTINGS__ = { palette: 'colorblind', highContrast: true, opacity: 0, railOpacity: 0 };
    const { container } = render(<App />);
    await vi.waitFor(() => expect(container.querySelector('.rail')).toBeTruthy());
    const root = container.querySelector('.root') as HTMLElement;
    expect(root.getAttribute('data-palette')).toBe('colorblind');
    expect(root.getAttribute('data-contrast')).toBe('high');
    expect(root.classList.contains('has-bg')).toBe(true);
    expect(root.style.getPropertyValue('--tint-alpha')).toBe('1');
    expect(root.style.getPropertyValue('--rail-alpha')).toBe('1');
    window.dispatchEvent(new CustomEvent('tapps:overlay-settings', { detail: { ...defaultSettings(), railOpacity: 0 } }));
    await vi.waitFor(() => expect(root.hasAttribute('data-contrast')).toBe(false));
    expect(root.hasAttribute('data-palette')).toBe(false);
    expect(root.classList.contains('no-bg')).toBe(true);
    expect(root.style.getPropertyValue('--tint-alpha')).toBe(String(tintAlpha(0.83)));
    delete (window as { __TAPPS_SETTINGS__?: object }).__TAPPS_SETTINGS__;
    __setShell(null);
    vi.unstubAllGlobals();
  });
});

describe('App helpers', () => {
  it('flies the hover card toward the board', () => {
    expect(hoverSide('right')).toBe('left');
    expect(hoverSide('left')).toBe('right');
    expect(hoverSide('float')).toBe('left');
  });

  it('keeps the same natural height across the two rounded window sizes at 150% display scaling', () => {
    const panel = document.createElement('div');
    panel.innerHTML = `
      <div style="height: 39px"></div><div style="height: 39.546875px"></div>
      <div style="height: 25px"></div>
      <div class="list" style="padding-bottom: 2px"><div class="list-body" style="height: 560px"></div></div>
      <div style="height: 55px"></div><div style="height: 72px"></div>`;
    const list = panel.querySelector<HTMLElement>('.list')!;
    const rows = list.querySelector<HTMLElement>('.list-body')!;
    document.body.append(panel);
    Object.defineProperty(rows, 'offsetHeight', { get: () => parseInt(rows.style.height) });
    // Chromium rounds the panel and its flexed list independently. Subtracting
    // these readings used to resize 793 to 792 and then 792 back to 793.
    for (const [windowHeight, visible] of [[793, 563], [792, 561], [620, 389], [900, 669]]) {
      Object.defineProperty(panel, 'offsetHeight', { value: windowHeight, configurable: true });
      Object.defineProperty(list, 'clientHeight', { value: visible, configurable: true });
      expect(measureContentHeight(panel)).toBe(793);
    }
    rows.style.height = '561px';
    expect(measureContentHeight(panel)).toBe(794);
    rows.style.height = '100px';
    expect(measureContentHeight(panel)).toBe(333);
    panel.remove();
  });

  it('allows for physical pixel rounding only at fractional Windows display scales', () => {
    const panel = document.createElement('div');
    panel.innerHTML = '<div style="height: 572.95px"></div>';
    panel.dataset.platform = 'windows';
    document.body.append(panel);
    try {
      // 573 at 63% asks for 361 logical px. At 125% that rounds to 451
      // physical px, leaving only 360.8 logical px for the content.
      vi.stubGlobal('devicePixelRatio', 1.25);
      expect(measureContentHeight(panel)).toBe(574);
      panel.dataset.platform = 'macos';
      expect(measureContentHeight(panel)).toBe(573);
      panel.dataset.platform = 'windows';
      vi.stubGlobal('devicePixelRatio', 2);
      expect(measureContentHeight(panel)).toBe(573);
    } finally {
      vi.unstubAllGlobals();
      panel.remove();
    }
  });

  it('respects the minimum height and space for settings beside the panel', () => {
    const panel = document.createElement('div');
    panel.innerHTML = '<div style="height: 90px"></div>';
    expect(measureContentHeight(panel, null)).toBe(160);
    expect(measureContentHeight(panel, { offsetTop: 34, scrollHeight: 300 } as HTMLElement)).toBe(344);
  });
});

describe('Flyout', () => {
  it('can hide the icon independently of the bookmark shortcut', () => {
    const settings = defaultSettings();
    const onChange = vi.fn();
    render(<Flyout settings={settings} platform="windows" onChange={onChange} onClose={() => undefined} onQuit={() => undefined} />);
    const toggle = screen.getByRole('checkbox', { name: 'Show bookmark icon' });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith({ ...settings, showBookmarkIcon: false });
  });
  it('edits the two rails independently and preserves the bar', () => {
    const settings = defaultSettings();
    const onChange = vi.fn();
    const { container } = render(<Flyout settings={settings} platform="windows" onChange={onChange} onClose={noop} onQuit={noop} />);
    const editor = container.querySelector('.rail-editor')!;
    fireEvent.click(editor.querySelector('summary')!);
    fireEvent.keyDown(editor.querySelector('[data-stat="land"]')!, { key: 'ArrowUp' });
    expect(onChange.mock.calls[0][0]).toEqual({ ...settings, railOrder: ['land', 'turn', 'library'] });
    fireEvent.click(editor.querySelector('[data-stat="today"]')!);
    expect(onChange.mock.calls[1][0].railOrder).toEqual([...settings.railOrder, 'today']);
    fireEvent.click(editor.querySelector('.seg button:last-child')!);
    expect(editor.querySelector('[data-stat="seen"]')).toBeNull();
    expect(Array.from(editor.querySelectorAll('[data-stat]'), el => el.getAttribute('data-stat')))
      .toEqual(['oppLibrary', 'oppLands', 'oppHand', 'oppGrave', 'oppMana']);
    fireEvent.click(editor.querySelector('[data-stat="oppLands"]')!);
    expect(onChange.mock.calls[2][0]).toEqual({ ...settings, opponentRailOrder: ['oppLibrary', 'oppHand', 'oppGrave'] });
  });
  it('docks the solo opponent independently and leaves the tracker address to the launcher', () => {
    const onChange = vi.fn();
    render(<Flyout settings={{ ...defaultSettings(), deckPanel: false }} platform="windows" onChange={onChange} onClose={() => undefined} onQuit={() => undefined} />);
    expect(screen.queryByText('Tracker API')).toBeNull();
    const dock = screen.getByRole('group', { name: 'Dock' });
    expect(dock.querySelector('.on')?.textContent).toBe('Right');
    fireEvent.click(within(dock).getByText('Left'));
    expect(onChange.mock.calls[0][0].opponentOnlyDock).toBe('left');
  });
  it('groups sizing and background sliders', () => {
    render(<Flyout settings={defaultSettings()} platform="windows" onChange={() => undefined} onClose={() => undefined} onQuit={() => undefined} />);
    const labels = Array.from(document.querySelectorAll('.fly .scale-label label, .fly label.r > span:first-child')).map((el) => el.textContent);
    expect(labels.slice(0, 4)).toEqual(['Scale', 'Max panel height', 'Rail', 'Open panels']);
    expect(screen.getByText('1100 px')).toBeTruthy();
  });

  it('round trips every scale tick and reads saved sizes without moving them', () => {
    for (let tick = 60; tick <= 235; tick += 5) {
      expect(scalePercent(windowScale(tick))).toBe(tick);
    }
    for (let raw = 50; raw <= 200; raw++) {
      expect(windowScale(scalePercent(raw))).toBe(raw);
    }
  });

  it.each(['windows', 'macos'])('shows the recommended size as 100%% on %s and resets scale alone', platform => {
    const onChange = vi.fn();
    const props = { platform, onChange, onClose: noop, onQuit: noop };
    const current = { ...defaultSettings(), scale: 100, opacity: 0.4, panelMaxHeight: 720 };
    const { rerender } = render(<Flyout settings={current} {...props} />);
    const slider = screen.getByLabelText('Scale, percent') as HTMLInputElement;
    const reset = screen.getByRole('button', { name: 'Reset scale to 100%' }) as HTMLButtonElement;
    expect(slider.getAttribute('aria-valuetext')).toBe('118%');
    expect(slider.value).toBe('118');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(reset);
    expect(onChange).toHaveBeenCalledWith({ ...current, scale: 85 });
    rerender(<Flyout settings={defaultSettings()} {...props} />);
    expect(slider.value).toBe('100');
    expect(reset.disabled).toBe(true);
    fireEvent.input(slider, { target: { value: '150' } });
    expect(slider.getAttribute('aria-valuetext')).toBe('150%');
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.change(slider);
    expect(onChange).toHaveBeenLastCalledWith({ ...defaultSettings(), scale: 128 });
  });

  it("switches today's record between off, one line and full", () => {
    const onChange = vi.fn();
    render(<Flyout settings={defaultSettings()} platform="windows" onChange={onChange} onClose={() => undefined} onQuit={() => undefined} />);
    const group = screen.getByRole('group', { name: "Today's record" });
    expect(group.querySelector('button.on')?.textContent).toBe('Full');
    fireEvent.click(within(group).getByText('One line'));
    expect(onChange.mock.calls[0][0].sessionRecord).toBe('scoreboard');
    fireEvent.click(within(group).getByText('Off'));
    expect(onChange.mock.calls[1][0].sessionRecord).toBe('off');
  });

  it('frames today\'s record and the flood meter together, under Rows', () => {
    const onChange = vi.fn();
    const { container } = render(<Flyout settings={defaultSettings()} platform="windows" onChange={onChange} onClose={() => undefined} onQuit={() => undefined} />);
    const box = screen.getByRole('group', { name: 'Bottom of the panel' });
    expect(box.previousElementSibling?.textContent).toMatch(/^Rows/);
    expect(Array.from(box.querySelectorAll('.r > span:first-child')).map((el) => el.textContent)).toEqual(['Flood meter', "Today's record"]);
    const flood = within(box).getByRole('group', { name: 'Flood meter' });
    expect(flood.querySelector('button.on')?.textContent).toBe('Above');
    fireEvent.click(within(flood).getByText('Below'));
    expect(onChange.mock.calls[0][0].floodMeter).toBe('below');
    fireEvent.click(within(flood).getByText('Off'));
    expect(onChange.mock.calls[1][0].floodMeter).toBe('off');
    expect(container.querySelectorAll('.box')).toHaveLength(4);
  });

  it('frames Colors and High contrast as Accessibility, after the bottom of the panel', () => {
    render(<Flyout settings={defaultSettings()} platform="windows" onChange={() => undefined} onClose={() => undefined} onQuit={() => undefined} />);
    const box = screen.getByRole('group', { name: 'Accessibility' });
    expect(box.querySelector('.box-h')?.textContent).toBe('Accessibility');
    expect(box.previousElementSibling?.getAttribute('aria-label')).toBe('Bottom of the panel');
    expect(Array.from(box.querySelectorAll('.r > span:first-child')).map((el) => el.textContent)).toEqual(['Colors', 'High contrast']);
    const colours = within(box).getByRole('group', { name: 'Colors' });
    expect(Array.from(colours.querySelectorAll('button')).map((el) => el.textContent)).toEqual(['Standard', 'Colorblind']);
    expect(colours.querySelector('button.on')?.textContent).toBe('Standard');
    expect((within(box).getByRole('checkbox', { name: 'High contrast' }) as HTMLInputElement).checked).toBe(false);
  });

  it('switches the colours between standard and colourblind', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Flyout settings={defaultSettings()} platform="windows" onChange={onChange} onClose={() => undefined} onQuit={() => undefined} />);
    fireEvent.click(within(screen.getByRole('group', { name: 'Colors' })).getByText('Colorblind'));
    expect(onChange.mock.calls[0][0].palette).toBe('colorblind');
    expect(onChange.mock.calls[0][0].highContrast).toBe(false);
    rerender(<Flyout settings={{ ...defaultSettings(), palette: 'colorblind' }} platform="windows" onChange={onChange} onClose={() => undefined} onQuit={() => undefined} />);
    const colours = screen.getByRole('group', { name: 'Colors' });
    expect(colours.querySelector('button.on')?.textContent).toBe('Colorblind');
    fireEvent.click(within(colours).getByText('Standard'));
    expect(onChange.mock.calls[1][0].palette).toBe('standard');
  });

  it('turns high contrast on and off', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Flyout settings={defaultSettings()} platform="windows" onChange={onChange} onClose={() => undefined} onQuit={() => undefined} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'High contrast' }));
    expect(onChange.mock.calls[0][0].highContrast).toBe(true);
    expect(onChange.mock.calls[0][0].palette).toBe('standard');
    rerender(<Flyout settings={{ ...defaultSettings(), highContrast: true }} platform="windows" onChange={onChange} onClose={() => undefined} onQuit={() => undefined} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'High contrast' }));
    expect(onChange.mock.calls[1][0].highContrast).toBe(false);
  });

  it('gives the minimal bar a slider of its own, at 50% by default', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Flyout settings={{ ...defaultSettings(), minimized: 'minimal' }} platform="windows" onChange={onChange} onClose={() => undefined} onQuit={() => undefined} />);
    const slider = screen.getByLabelText('Minimal bar background opacity') as HTMLInputElement;
    expect(slider.disabled).toBe(false);
    expect(slider.value).toBe('50');
    fireEvent.input(slider, { target: { value: '70' } });
    expect(onChange.mock.calls[0][0].minimalOpacity).toBe(0.7);
    // The rail and the bar's own slider is left as it was.
    expect(onChange.mock.calls[0][0].railOpacity).toBe(0.84);
    // On the bar the same row is the rail opacity again.
    rerender(<Flyout settings={{ ...defaultSettings(), minimized: 'bar' }} platform="windows" onChange={onChange} onClose={() => undefined} onQuit={() => undefined} />);
    expect((screen.getByLabelText('Minimized bar background opacity') as HTMLInputElement).value).toBe('84');
  });

  it('disables both opacity sliders under high contrast, with one line saying why', () => {
    const { rerender } = render(<Flyout settings={defaultSettings()} platform="windows" onChange={() => undefined} onClose={() => undefined} onQuit={() => undefined} />);
    const rail = () => screen.getByLabelText('Minimized rail background opacity') as HTMLInputElement;
    const panel = () => screen.getByLabelText('Expanded panel background opacity') as HTMLInputElement;
    expect(rail().disabled).toBe(false);
    expect(panel().disabled).toBe(false);
    expect(screen.queryByText('High contrast keeps the background solid.')).toBeNull();
    rerender(<Flyout settings={{ ...defaultSettings(), highContrast: true }} platform="windows" onChange={() => undefined} onClose={() => undefined} onQuit={() => undefined} />);
    expect(rail().disabled).toBe(true);
    expect(panel().disabled).toBe(true);
    expect(panel().value).toBe('100');
    expect(rail().value).toBe('100');
    const note = screen.getByText('High contrast keeps the background solid.');
    // Right under the two sliders, and named as their description.
    expect(note.previousElementSibling).toBe(panel().closest('.r'));
    expect(panel().getAttribute('aria-describedby')).toBe(note.id);
    expect(rail().getAttribute('aria-describedby')).toBe(note.id);
    expect(document.querySelectorAll('.fly-note')).toHaveLength(1);
    // The other sliders stay usable.
    expect((screen.getByLabelText('Scale, percent') as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByLabelText('Max panel height, pixels') as HTMLInputElement).disabled).toBe(false);
  });

  it('restores every preference but keeps the window and the panel state', () => {
    const current = {
      ...defaultSettings(),
      sessionRecord: 'off' as const,
      opacity: 0.2,
      scale: 150,
      panelMaxHeight: 400,
      dock: 'right' as const,
      hotkeysWindows: { toggle: 'Ctrl+Alt+T', visibility: 'Ctrl+Alt+H', opponent: 'Ctrl+Alt+O' },
      panelOpen: true,
      panelPinned: true,
      positions: { leftY: 120, rightY: null, floatX: 40, floatY: 50 },
      monitor: 'DELL U2723QE',
    };
    const onChange = vi.fn();
    render(<Flyout settings={current} platform="windows" onChange={onChange} onClose={() => undefined} onQuit={() => undefined} />);
    fireEvent.click(screen.getByText('Restore defaults'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0];
    expect(next.opacity).toBe(0.83);
    expect(next.railOpacity).toBe(0.84);
    expect(next.minimalOpacity).toBe(0.5);
    expect(next.scale).toBe(85);
    expect(next.panelMaxHeight).toBe(1100);
    expect(next.dock).toBe('left');
    expect(next.sessionRecord).toBe('split');
    expect(next.hotkeysWindows.toggle).toBe('Alt+Shift+T');
    expect(next.panelOpen).toBe(true);
    expect(next.panelPinned).toBe(true);
    expect(next.positions).toEqual(current.positions);
    expect(next.monitor).toBe('DELL U2723QE');
  });
});

describe('Panel hover', () => {
  it('highlights the row under the shell-reported cursor and reports it, and clears when the cursor leaves', () => {
    const onHover = vi.fn();
    const { rerender, container } = render(<Panel {...panelProps({ onHover })} />);
    const rows = container.querySelectorAll<HTMLElement>('.row[data-key]');
    expect(rows.length).toBeGreaterThan(0);
    const target = rows[1];
    // jsdom has no layout: point elementFromPoint at the row ourselves.
    const original = document.elementFromPoint;
    document.elementFromPoint = () => target;
    try {
      rerender(<Panel {...panelProps({ onHover, cursor: { x: 40, y: 120 } })} />);
      expect(target.classList.contains('hot')).toBe(true);
      const call = onHover.mock.calls.at(-1)!;
      expect(call[0].key).toBe(target.dataset.key);
      // Cursor off the window: highlight and card go at once.
      rerender(<Panel {...panelProps({ onHover, cursor: null })} />);
      expect(target.classList.contains('hot')).toBe(false);
      expect(onHover.mock.calls.at(-1)).toEqual([null, null]);
    } finally {
      document.elementFromPoint = original;
    }
  });

  it('clears the highlight when the cursor moves onto the board beside the panel', () => {
    // The gutter is still inside the window, so the shell keeps reporting a
    // point; it is just not on a row.
    const onHover = vi.fn();
    const { rerender, container } = render(<Panel {...panelProps({ onHover })} />);
    const target = container.querySelectorAll<HTMLElement>('.row[data-key]')[2];
    const gutter = document.createElement('div');
    const original = document.elementFromPoint;
    try {
      document.elementFromPoint = () => target;
      rerender(<Panel {...panelProps({ onHover, cursor: { x: 40, y: 140 } })} />);
      // (.pct.hot is an odds colour, not a highlight.)
      expect(container.querySelectorAll('.list [data-key].hot')).toHaveLength(1);
      document.elementFromPoint = () => gutter;
      rerender(<Panel {...panelProps({ onHover, cursor: { x: 450, y: 140 } })} />);
      expect(container.querySelectorAll('.list [data-key].hot')).toHaveLength(0);
      expect(onHover.mock.calls.at(-1)).toEqual([null, null]);
    } finally {
      document.elementFromPoint = original;
    }
  });

  it('highlights the Lands and Sideboard rows under the cursor without a card preview', () => {
    const onHover = vi.fn();
    const payload = inGamePayload();
    payload.state!.sideboard = [{ name: 'Obliterating Bolt', type_category: 'Sorcery', mana_cost: '{1}{R}', mana_value: 2, count: 3, land: false }];
    const { rerender, container } = render(<Panel {...panelProps({ payload, onHover })} />);
    const original = document.elementFromPoint;
    try {
      for (const selector of ['.land-row', '.side-row']) {
        const target = container.querySelector<HTMLElement>(selector)!;
        document.elementFromPoint = () => target;
        rerender(<Panel {...panelProps({ payload, onHover, cursor: { x: 40, y: Math.random() * 500 } })} />);
        expect(target.classList.contains('hot')).toBe(true);
        expect(onHover.mock.calls.at(-1)).toEqual([null, null]);
      }
    } finally {
      document.elementFromPoint = original;
    }
  });

  it('never highlights list rows with CSS :hover, which sticks once the window passes the mouse to Arena', async () => {
    // From disk: vitest hands CSS imports (?raw included) back empty.
    const fsModule = 'node:fs';
    const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync: (path: string, encoding: 'utf8') => string };
    // Relative to overlay/, where vitest runs (npm test).
    const css = readFileSync('src/styles.css', 'utf8');
    expect(css).toMatch(/\.row\.hot \{/);
    expect(css).not.toMatch(/\.row:hover/);
    expect(css).not.toMatch(/\.grp-toggle:hover/);
  });
});

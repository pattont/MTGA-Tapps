import { LiveBookmark, useLiveBookmark } from './liveBookmark';
import { CardTooltip } from './components/CardTooltip';
import { previewGame } from './preview';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Flyout } from './components/Flyout';
import { Panel } from './components/Panel';
import { Rail } from './components/Rail';
import { formatPct, typeClass, type Row } from './model';
import { isBarStyle } from './barModel';
import { ManaCost } from './components/ManaCost';
import { OverlayPoller } from './poll';
import { showsPlan } from './sideboardPlan';
import { log, tauri } from './tauri';
import type { Link, LayoutInfo, OverlayPayload, Settings, SortKey } from './types';

/** Dwell on the rail before the panel flies out. */
/** Panel chrome (header + strip + tools) never scrolls; the list does. */
const PANEL_MIN_HEIGHT = 160;

interface HoverCard {
  row: Row;
  /** The hovered row's box, in window coordinates. */
  top: number;
}

/** The minimised rail draws a step larger than the panel at the same Scale setting. */
export const RAIL_BOOST = 1.2;

function verticalPadding(element: HTMLElement | null): number {
  if (!element || typeof getComputedStyle !== 'function') return 0;
  try {
    const style = getComputedStyle(element);
    return (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  } catch {
    return 0;
  }
}

/** Literal background opacity. The shell migrates the old curved values. */
export function tintAlpha(slider: number): number {
  return Math.max(0, Math.min(1, slider));
}

/**
 * What both windows' root takes from the look settings. `opacity` is the
 * slider for what is on screen (panel or rail), which decides `has-bg`.
 * High contrast keeps the ground solid whatever the sliders say; the
 * accessibility attributes are left off when not chosen, so the standard
 * look carries none.
 */
export function rootLook(settings: Settings, opacity: number, minimizedOpacity = settings.railOpacity) {
  const high = settings.highContrast === true;
  return {
    background: high || opacity > 0 ? 'has-bg' : 'no-bg',
    tintAlpha: high ? 1 : tintAlpha(settings.opacity),
    railAlpha: high ? 1 : tintAlpha(minimizedOpacity),
    attrs: {
      'data-palette': settings.palette === 'colorblind' ? 'colorblind' : undefined,
      'data-contrast': high ? 'high' : undefined,
    },
  };
}

/** Where the hover card goes: toward the board, i.e. away from the docked edge. */
export function hoverSide(dock: Settings['dock']): 'left' | 'right' {
  return dock === 'left' ? 'right' : 'left';
}

/**
 * Natural height of the panel: chrome plus the full (unscrolled) list — or,
 * while the settings flyout is open, enough for the flyout to show whole.
 */
export function measureContentHeight(panel: HTMLElement, list: HTMLElement | null, flyout: HTMLElement | null = null): number {
  const listVisible = list ? list.clientHeight : 0;
  // The list's own scrollHeight is never smaller than its visible height,
  // so a window that opened tall would never shrink; measure the rows.
  const body = list?.querySelector<HTMLElement>('.list-body') ?? null;
  const listFull = body ? body.offsetHeight + verticalPadding(list) : list ? list.scrollHeight : 0;
  const chrome = panel.offsetHeight - listVisible;
  const natural = Math.ceil(chrome + listFull);
  const forFlyout = flyout ? Math.ceil(flyout.offsetTop + flyout.scrollHeight + 10) : 0;
  return Math.max(PANEL_MIN_HEIGHT, natural, forFlyout);
}

/** Height the window needs for the settings flyout beside the rail (base px). */
export function measureFlyoutHeight(flyout: HTMLElement): number {
  return Math.ceil(flyout.offsetTop + flyout.scrollHeight + 10);
}

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [platform, setPlatform] = useState('windows');
  const [layout, setLayout] = useState<LayoutInfo>({ layout: 'rail', pinned: false, panelOpen: false, visible: true, dock: 'right' });
  const [livePayload, setPayload] = useState<OverlayPayload | null>(null);
  // Only legacy trackers show a plan inside the panel.
  const payload = layout.preview ? previewGame
    : livePayload?.state?.sideboarding && livePayload.sideboard_plan
      ? { ...livePayload, sideboard_plan: null } : livePayload;
  const [editor, setEditor] = useState<OverlayPayload | null>(null);
  const popupOpen = useRef(false);
  const [liveLink, setLink] = useState<Link>('connecting');
  const link = layout.preview ? 'online' : liveLink;
  const [sort, setSort] = useState<SortKey>('odds');
  const [hover, setHover] = useState<HoverCard | null>(null);
  /** The cursor over the page, as the shell sees it (null when off the window). */
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [flyout, setFlyout] = useState(false);
  const [sideboardOpen, setSideboardOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const pollerRef = useRef<OverlayPoller | null>(null);
  /** The opponent window and the bar have no poller of their own: this page
      hands them each body through the shell (only while one of them exists). */
  const shareRef = useRef<{ on: boolean; last: OverlayPayload | null; link: Link }>({ on: false, last: null, link: 'connecting' });
  shareRef.current.on = Boolean(settings?.opponentPanel) || isBarStyle(settings?.minimized);
  const share = useCallback(() => {
    const { on, last, link: current } = shareRef.current;
    if (!on) return;
    void tauri.invoke('share_payload', { payload: current === 'online' ? last : null });
  }, []);
  /** Last height reported to the shell, so re-opening the panel lands at the right size at once. */
  const lastHeight = useRef<number | null>(null);
  // Keep saved edits, but clear the preview controls before live play.
  const wasPreview = useRef(false);
  useEffect(() => {
    if (wasPreview.current && !layout.preview) {
      setFlyout(false);
      setSideboardOpen(false);
      setHover(null);
    }
    wasPreview.current = Boolean(layout.preview);
  }, [layout.preview]);

  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  // --- shell wiring -------------------------------------------------------
  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    (async () => {
      const [initial, os, current] = await Promise.all([
        tauri.invoke<Settings>('get_settings'),
        tauri.invoke<string>('platform'),
        tauri.invoke<LayoutInfo>('get_layout'),
      ]);
      if (disposed) return;
      log(`shell ready: platform=${os} layout=${current.layout} visible=${current.visible} api=${initial.apiUrl}`);
      setSettings(initial);
      setPlatform(os);
      setLayout(current);
      unlisteners.push(
        await tauri.listen<LayoutInfo>('overlay-layout', (info) => {
          setLayout(info);
          if (info.layout === 'rail') setHover(null);
        }),
        // Settings open beside whatever is showing — the rail stays a rail.
        await tauri.listen<void>('overlay-open-settings', () => setFlyout(true)),
        // The tracker's Settings changed which panels are on.
        await tauri.listen<Settings>('overlay-settings', (next) => setSettings(next)),
        // Hovering is the shell's to report: WebKit gives this never-focused
        // window no mouse-move events until it is clicked.
        await tauri.listen<{ x: number; y: number } | null>('overlay-cursor', (point) => setCursor(point)),
      );
    })();
    return () => {
      disposed = true;
      for (const off of unlisteners) off();
    };
  }, []);

  // --- polling --------------------------------------------------------------
  useEffect(() => {
    if (!settings) return;
    if (!pollerRef.current) {
      pollerRef.current = new OverlayPoller(settings.apiUrl, {
        onEditor: setEditor,
        onLiveGame: () => {
          if (layoutRef.current.preview) void tauri.invoke('end_preview');
        },
        onPayload: (next) => {
          setPayload(next);
          shareRef.current.last = next;
          share();
        },
        onLink: (next) => {
          log(`tracker link: ${next}`);
          setLink(next);
          // Lost: the opponent window hides. Back: it gets the last body
          // again (an unchanged tracker answers 304, which shares nothing).
          shareRef.current.link = next;
          share();
        },
      });
    } else {
      pollerRef.current.setBaseUrl(settings.apiUrl);
    }
  }, [settings?.apiUrl, settings]);

  useEffect(() => {
    const poller = pollerRef.current;
    if (!poller) return;
    // Keep detecting real games while the pages display their local sample.
    if (layout.visible || layout.preview) {
      poller.start();
      poller.kick();
    } else {
      poller.stop();
    }
  }, [layout.visible, layout.preview, settings]);

  useEffect(() => () => pollerRef.current?.stop(), []);

  useEffect(() => {
    const id = editor?.state?.sideboarding;
    if (id && layout.visible && !layout.preview && liveLink === 'online' && settings?.sideboardPopup && showsPlan(editor)) {
      const { scale, palette, highContrast } = settings;
      void tauri.invoke('set_sideboard', { view: { id, plan: editor.sideboard_plan, scale, palette, highContrast, reviewLeft: editor.state?.review_left, reviewRight: editor.state?.review_right } });
      popupOpen.current = true;
    } else if (popupOpen.current) {
      void tauri.invoke('set_sideboard', { view: null });
      popupOpen.current = false;
    }
  }, [editor, settings, layout.visible, layout.preview, liveLink]);

  // The opponent panel or the bar just turned on: its new window needs the game so far.
  useEffect(() => {
    if (settings?.opponentPanel || isBarStyle(settings?.minimized)) share();
  }, [settings?.opponentPanel, settings?.minimized, share]);

  // --- layout commands -------------------------------------------------------
  const contentHeight = useCallback(() => {
    const root = rootRef.current;
    const panel = root?.querySelector<HTMLElement>('.panel');
    if (!panel) return null;
    return measureContentHeight(panel, panel.querySelector<HTMLElement>('.list'), root?.querySelector<HTMLElement>('.fly') ?? null);
  }, []);

  /** Open the panel. The player's doing (arrow, gear) turns the panel "on";
   *  `auto` is the overlay restoring it at a game start. */
  const openPanel = useCallback(async (auto = false) => {
    const info = await tauri.invoke<LayoutInfo>('set_layout', { layout: 'panel', contentHeight: lastHeight.current, auto });
    setLayout(info);
  }, []);

  /** Fold into the rail. The chevron turns the panel "off"; `auto` (a game
   *  ending) leaves it on, so it comes back next game. */
  const collapse = useCallback(async (auto = false) => {
    setHover(null);
    setFlyout(false);
    setSideboardOpen(false);
    const info = await tauri.invoke<LayoutInfo>('set_layout', { layout: 'rail', contentHeight: null, auto });
    setLayout(info);
  }, []);

  const togglePin = useCallback(async () => {
    const info = await tauri.invoke<LayoutInfo>('set_pinned', { pinned: !layoutRef.current.pinned });
    setLayout(info);
  }, []);

  const updateSettings = useCallback(async (next: Settings) => {
    setSettings(next);
    const saved = await tauri.invoke<Settings>('update_settings', { settings: next });
    setSettings(saved);
  }, []);

  const quit = useCallback(() => void tauri.invoke('quit_overlay'), []);

  const dragStart = useCallback((event: MouseEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    void tauri.startDragging();
  }, []);

  // Report the panel's natural height whenever its content changes so the
  // window grows with the decklist and shrinks between games. With the
  // settings flyout open beside the rail, report the flyout's height
  // instead (kept apart from the panel's, which re-opens at its own size).
  const railFlyoutHeight = useRef<number | null>(null);
  useEffect(() => {
    const railWithSettings = layout.layout === 'rail' && flyout;
    if (layout.layout !== 'panel' && !railWithSettings) return;
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const report = () => {
      if (railWithSettings) {
        const fly = root.querySelector<HTMLElement>('.fly');
        const height = fly ? measureFlyoutHeight(fly) : null;
        if (height !== null && height !== railFlyoutHeight.current) {
          railFlyoutHeight.current = height;
          void tauri.invoke('set_content_height', { height });
        }
        return;
      }
      const height = contentHeight();
      // Only a real change reaches the shell: every report re-docks the window.
      if (height !== null && height !== lastHeight.current) {
        lastHeight.current = height;
        void tauri.invoke('set_content_height', { height });
      }
    };
    const observer = new ResizeObserver(report);
    const list = root.querySelector<HTMLElement>('.list');
    const body = root.querySelector<HTMLElement>('.list-body');
    const panel = root.querySelector<HTMLElement>('.panel');
    const fly = root.querySelector<HTMLElement>('.fly');
    if (panel) observer.observe(panel);
    if (fly) observer.observe(fly);
    if (body) observer.observe(body);
    else if (list) for (const child of Array.from(list.children)) observer.observe(child);
    report();
    return () => {
      observer.disconnect();
      if (railWithSettings) railFlyoutHeight.current = null;
    };
  }, [layout.layout, payload, settings?.lands, settings?.density, settings?.scale, sort, flyout, contentHeight]);

  // Between games the panel folds back into the rail on its own. When the
  // next game starts, a panel that is "on" and pinned comes straight back;
  // one that is on and unpinned waits in the rail for a hover; one that is
  // off stays a rail.
  const wasActive = useRef<boolean | null>(null);
  // "Active" for the fold-away rule includes the results screen: the
  // final library stays up until Arena leaves it (game_over clears). A deck
  // panel turned off (Settings → Panels) is never active; turned back on
  // mid-game it comes back as it would have at the game's start.
  // The sideboard plan between the games of a Bo3 counts too: it is the panel's content then.
  const gameActive = Boolean(
    settings?.deckPanel !== false &&
      ((payload?.state && (payload.state.game_active || payload.state.game_over) && !payload.state.mid_game_attach) || showsPlan(payload)),
  );
  useEffect(() => {
    if (layout.preview) return;
    const before = wasActive.current;
    wasActive.current = gameActive;
    if (before === null || before === gameActive) return;
    if (!gameActive) {
      if (layoutRef.current.layout === 'panel') void collapse(true);
    } else if (layoutRef.current.panelOpen && layoutRef.current.pinned && layoutRef.current.layout === 'rail') {
      void openPanel(true);
    }
  }, [gameActive, layout.preview, collapse, openPanel]);

  // The shell owns hovering: it watches the real cursor (the page's mouse
  // events are unreliable in a never-key overlay window), opens the panel
  // unpinned when the rail is hovered and folds an unpinned panel away once
  // the cursor has been off it for the return delay. It needs to know what
  // the page has flown out: the ⚙ flyout holds the panel open, and the
  // sideboard makes the gutter count as "over the panel". The flyout
  // closing also hands a window the tracker's menu forced open back to the
  // Arena rule.
  useEffect(() => {
    void tauri.invoke('set_page_open', { flyout, sideboard: sideboardOpen });
  }, [flyout, sideboardOpen]);

  // --- hover card ----------------------------------------------------------
  // Shown for the row under the shell-reported cursor and gone the moment
  // the cursor is off it (the panel hit-tests and calls this either way).
  const onHover = useCallback((row: Row | null, box: { top: number; bottom: number } | null) => {
    setHover((current) => {
      if (!row || !box) return current === null ? current : null;
      if (current && current.row.key === row.key && current.top === box.top) return current;
      return { row, top: box.top };
    });
  }, []);

  const landsInPlay = useMemo(() => {
    const state = payload?.state;
    if (!state) return null;
    // The overlay state carries lands drawn, not lands on the battlefield;
    // drawn is an upper bound on played, which is what the danger tone needs.
    return Math.max(0, state.lands_total - state.lands_left);
  }, [payload]);

  const bookmark = useLiveBookmark(payload, !layout.preview && layout.visible && liveLink === 'online' && settings?.deckPanel !== false, cursor);
  if (!settings) return <div ref={rootRef} class="root" />;

  // Opponent only: nothing of the deck panel is drawn. The window is still
  // there for the settings, on the edge the shell gave it (across from the
  // opponent panel), so the page follows the shell's dock, not the setting.
  const deckOff = !settings.deckPanel;
  // The bar: there are no rails. Folded, this window is as empty as it is
  // with the deck panel off, and like then it only ever shows the settings.
  const barStyle = isBarStyle(settings.minimized);
  const empty = deckOff || (barStyle && layout.layout === 'rail');
  const dock = deckOff ? layout.dock : settings.dock;
  const dockClass = `dock-${dock}`;
  const side = hoverSide(dock);
  const look = rootLook(settings, layout.layout === 'panel' ? settings.opacity : settings.railOpacity);

  return (
    <div
      ref={rootRef}
      class={`root ${dockClass} ${layout.layout === 'panel' && !deckOff ? 'is-panel' : 'is-rail'}${deckOff ? ' deck-off' : ''}${barStyle ? ' bar-style' : ''} ${look.background} names-${settings.nameColor}`}
      {...look.attrs}
      style={{ '--tint-alpha': look.tintAlpha, '--rail-alpha': look.railAlpha, '--scale': (settings.scale / 100) * (layout.layout === 'rail' ? RAIL_BOOST : 1), '--rail-boost': RAIL_BOOST } as never}
    >
      {empty ? (
        flyout ? (
          <div class={`gutter side-${side}`}>
            <Flyout settings={settings} platform={platform} onChange={updateSettings} onClose={() => setFlyout(false)} onQuit={quit} />
          </div>
        ) : null
      ) : layout.layout === 'panel' ? (
        <>
          <Panel
            bookmark={<LiveBookmark control={bookmark} showIcon={settings.showBookmarkIcon} />}
            payload={payload}
            link={link}
            settings={settings}
            pinned={layout.pinned}
            dock={settings.dock}
            sort={sort}
            onSort={setSort}
            onCollapse={() => void collapse()}
            onTogglePin={togglePin}
            onOpenSettings={() => setFlyout((v) => !v)}
            onDragStart={dragStart}
            onHover={onHover}
            cursor={cursor}
            sideboardOpen={sideboardOpen}
            onToggleSideboard={() => setSideboardOpen((v) => !v)}
          />
          {/* The transparent strip on the board side: the hover card and the
              sideboard fly out here, beside the panel rather than over it. */}
          <div class={`gutter side-${side}`}>
            {hover ? (
              <CardTooltip name={hover.row.name} rowTop={hover.top}>
                <div class="r">
                  <span>Next draw</span>
                  <span>{formatPct(hover.row.odds['1'])}</span>
                </div>
                <div class="r">
                  <span>Within 2</span>
                  <span>{formatPct(hover.row.odds['2'])}</span>
                </div>
                <div class="r">
                  <span>Within 3</span>
                  <span>{formatPct(hover.row.odds['3'])}</span>
                </div>
                <div class="r">
                  <span>Left</span>
                  <span>
                    {hover.row.left} of {hover.row.total}
                  </span>
                </div>
              </CardTooltip>
            ) : null}
            {flyout ? (
              <Flyout settings={settings} platform={platform} onChange={updateSettings} onClose={() => setFlyout(false)} onQuit={quit} />
            ) : null}
            {sideboardOpen && payload?.state?.sideboard?.length ? (
              <div class="sideboard" role="dialog" aria-label="Sideboard">
                <div class="sb-head">Sideboard</div>
                {payload.state.sideboard.map((card) => (
                  <div key={card.name} class="sb-row">
                    <span class="body">
                      <span class={`nm ${typeClass(card.type_category)}`} title={card.name}>
                        {card.name}
                      </span>
                      <ManaCost cost={card.mana_cost} />
                    </span>
                    <span class="cnt">
                      <b>{card.count}</b>
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <div class="rail-host">
            <Rail
            bookmark={<LiveBookmark control={bookmark} showIcon={settings.showBookmarkIcon} compact />}
              order={settings.railOrder}
              payload={payload}
              link={link}
              dock={settings.dock}
              landsInPlay={landsInPlay}
              onOpenPanel={() => void openPanel()}
              onOpenSettings={() => setFlyout((v) => !v)}
              onDragStart={dragStart}
            />
          </div>
          {/* The settings open beside the rail, in the same gutter the panel
              has; the shell widens the rail window while they are open. */}
          {flyout ? (
            <div class={`gutter side-${side}`}>
              <Flyout settings={settings} platform={platform} onChange={updateSettings} onClose={() => setFlyout(false)} onQuit={quit} />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

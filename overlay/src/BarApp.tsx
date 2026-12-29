import { LiveBookmark, useLiveBookmark } from './liveBookmark';
import { previewGame } from './preview';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { rootLook } from './App';
import { NO_EDGES, edgeClasses, type BarItemId } from './barModel';
import { Bar } from './components/Bar';
import { opponentOf } from './opponentModel';
import { OverlayPoller } from './poll';
import { isTauri, log, tauri } from './tauri';
import type { BarInfo, OverlayPayload, Settings } from './types';
import { useFreshPlays } from './useFreshPlays';

/** What the bar measures of itself for the shell: its whole content and its own row (base px). */
export function measureBar(shell: HTMLElement): { width: number; height: number; rowWidth: number; rowHeight: number } {
  const row = shell.querySelector<HTMLElement>('.bar');
  // A pixel to spare: the shell cuts the scaled size down to whole pixels.
  return {
    width: shell.offsetWidth + 1,
    height: shell.offsetHeight,
    rowWidth: (row ? row.offsetWidth : shell.offsetWidth) + 1,
    rowHeight: row ? row.offsetHeight : shell.offsetHeight,
  };
}

/**
 * The bar window: the overlay minimized as one small top or bottom strip in
 * place of both rails (the tracker's Settings → In-game overlay → When
 * minimized). Like the opponent window it never polls in the app: the deck
 * page shares each `/api/overlay` body through the shell, and null once the
 * tracker stops answering. The window is exactly this page's content, so
 * the page reports its size whenever that changes. In a browser (vitest,
 * `vite dev`, screenshots) it polls on its own.
 */
export function BarApp() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [info, setInfo] = useState<BarInfo>({ visible: true, trayAbove: false, attached: NO_EDGES, deckOpen: false, opponentOpen: false });
  /** The body on screen; null while the tracker is not answering (the deck page shares null then). */
  const [livePayload, setPayload] = useState<OverlayPayload | null>(null);
  const payload = info.preview ? previewGame : livePayload;
  const [customizing, setCustomizing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Keep saved edits, but clear the preview controls before live play.
  const wasPreview = useRef(false);
  useEffect(() => {
    if (wasPreview.current && !info.preview) setCustomizing(false);
    wasPreview.current = Boolean(info.preview);
  }, [info.preview]);

  // --- shell wiring -------------------------------------------------------
  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    (async () => {
      // A second style can be selected while this webview is loading.
      // Subscribe before reading settings so the change cannot fall in a gap.
      let receivedSettings = false;
      const offSettings = await tauri.listen<Settings>('overlay-settings', (next) => {
        receivedSettings = true;
        if (next.minimized === 'rail') setCustomizing(false);
        setSettings(next);
      });
      if (disposed) return offSettings();
      unlisteners.push(offSettings);
      const [initial, current] = await Promise.all([tauri.invoke<Settings>('get_settings'), tauri.invoke<BarInfo | undefined>('get_bar')]);
      if (disposed) return;
      log(`bar window ready: visible=${current?.visible}`);
      if (!receivedSettings) setSettings(initial);
      if (current) setInfo(current);
      unlisteners.push(
        await tauri.listen<BarInfo>('overlay-bar', (next) => {
          if (!next.visible) setCustomizing(false);
          setInfo(next);
        }),
        await tauri.listen<OverlayPayload | null>('overlay-payload', (next) => setPayload(next)),
      );
      if (isTauri()) {
        // A window built mid-game starts from the deck page's last body.
        const latest = await tauri.invoke<OverlayPayload | null>('latest_payload');
        if (!disposed && latest) setPayload(latest);
      }
    })();
    return () => {
      disposed = true;
      for (const off of unlisteners) off();
    };
  }, []);

  // Outside the app there is no deck page to share with this one: poll,
  // and stand in for its sharing (null while the link is down, the last
  // body again once it is back, since an unchanged tracker answers 304).
  useEffect(() => {
    if (!settings || isTauri()) return;
    let last: OverlayPayload | null = null;
    const poller = new OverlayPoller(settings.apiUrl, {
      onPayload: (next) => {
        last = next;
        setPayload(next);
      },
      onLink: (next) => setPayload(next === 'online' ? last : null),
    });
    poller.start();
    return () => poller.stop();
  }, [settings?.apiUrl]);

  // The window follows the content: wider with a long deck name, shorter
  // between games, a second row while customizing.
  const lastSize = useRef('');
  useEffect(() => {
    const shell = rootRef.current?.querySelector<HTMLElement>('.bar-shell');
    if (!shell || typeof ResizeObserver === 'undefined') return;
    const report = () => {
      const size = measureBar(shell);
      const key = `${size.width}x${size.height}/${size.rowWidth}x${size.rowHeight}`;
      if (key === lastSize.current) return;
      lastSize.current = key;
      void tauri.invoke<BarInfo | undefined>('set_bar_size', size).then((next) => {
        if (next) setInfo(next);
      });
    };
    const observer = new ResizeObserver(report);
    observer.observe(shell);
    report();
    return () => observer.disconnect();
  }, [settings, payload, info.trayAbove, info.attached, info.deckOpen, info.opponentOpen, customizing]);

  const dragStart = useCallback((event: MouseEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    void tauri.invoke('start_bar_drag', { x: event.clientX, y: event.clientY });
  }, []);

  const saveOrder = useCallback((order: BarItemId[]) => {
    // Drawn at once; the shell's answer (and its overlay-settings event) confirms it.
    setSettings((current) => (current ? { ...current, barOrder: order } : current));
    void tauri.invoke<Settings | undefined>('set_bar_order', { order }).then((saved) => {
      if (saved) setSettings(saved);
    });
  }, []);

  const landsInPlay = useMemo(() => {
    const state = payload?.state;
    // Lands drawn is an upper bound on lands played, which is what the danger tone needs (see App).
    return state ? Math.max(0, state.lands_total - state.lands_left) : null;
  }, [payload]);

  const offline = payload === null || payload.tracker.state === 'offline';
  const { pulse } = useFreshPlays(offline ? null : opponentOf(payload));

  const bookmark = useLiveBookmark(payload, !info.preview && info.visible);
  if (!settings) return <div ref={rootRef} class="root" />;

  const screenWidth = window.screen.availWidth;
  const barLimit = screenWidth > 0 ? `${Math.floor(screenWidth * 100 / settings.scale) - 1}px` : undefined;
  // The minimal bar has a slider of its own (half by default), since plain
  // text wants a lighter ground than the rail and the bar.
  const ownOpacity = settings.minimized === 'minimal' ? (settings.minimalOpacity ?? 0.5) : settings.railOpacity;
  const look = rootLook(settings, ownOpacity, ownOpacity);
  return (
    <div ref={rootRef} class={`root bar-root${edgeClasses(info.attached)} ${look.background}`} {...look.attrs} style={{ '--bar-limit': barLimit, '--tint-alpha': look.tintAlpha, '--rail-alpha': look.railAlpha, '--scale': settings.scale / 100 } as never}>
      <Bar
            bookmark={payload?.live_bookmark || bookmark.notice ? <LiveBookmark control={bookmark} showIcon={settings.showBookmarkIcon} /> : undefined}
        payload={payload}
        offline={offline}
        settings={settings}
        info={info}
        landsInPlay={landsInPlay}
        pulse={pulse}
        customizing={customizing}
        onToggle={(pane) => void tauri.invoke('toggle_pane', { pane })}
        onCustomize={() => setCustomizing(true)}
        onDone={() => setCustomizing(false)}
        onOpenSettings={() => void tauri.invoke('open_settings')}
        onOrder={saveOrder}
        onDragStart={dragStart}
      />
    </div>
  );
}

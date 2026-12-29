import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import cardMark from '../icons/card-mark.svg';
import {
  BAR_LABELS,
  applyDrop,
  dropTarget,
  edgeClasses,
  hiddenItems,
  isHideable,
  normalizeBarOrder,
  nudge,
  pillValue,
  toggleShown,
  type BarItemId,
  type BarPillId,
  type DropGeometry,
  type PillValue,
} from '../barModel';
import { colorLetters, opponentOf, railTitle } from '../opponentModel';
import type { BarInfo, OverlayOpponent, OverlayPayload, Settings } from '../types';
import { CardMarkMono, Eye, Gear, Grip } from './Icons';
import W from '../icons/W.svg';
import U from '../icons/U.svg';
import B from '../icons/B.svg';
import R from '../icons/R.svg';
import G from '../icons/G.svg';

const PIP_ICONS: Record<string, string> = { W, U, B, R, G };

/** A press that moves less than this is a click, not a drag. */
const DRAG_SLOP = 4;

interface Props {
  bookmark?: ComponentChildren;
  payload: OverlayPayload | null;
  /** The tracker is not answering: the logo says so and the game pills are gone. */
  offline: boolean;
  settings: Settings;
  info: BarInfo;
  landsInPlay: number | null;
  /** The opponent just played a card new this game: their button pulses. */
  pulse: boolean;
  customizing: boolean;
  onToggle: (pane: 'deck' | 'opponent') => void;
  onCustomize: () => void;
  onDone: () => void;
  onOpenSettings: () => void;
  /** The shown items in their new order (a drop, a click, a key). */
  onOrder: (order: BarItemId[]) => void;
  onDragStart: (event: MouseEvent) => void;
}

/** The deck the opponent button names: nothing until the tracker has a name for it. */
function opponentName(opponent: OverlayOpponent | null): string | null {
  const deck = opponent?.deck;
  return deck && deck.label && deck.source !== 'none' ? deck.label : null;
}

/** A pill's value: the rail's figures, on one line. `value` null draws a dash (Customize only). */
function PillValueText({ value }: { value: PillValue | null }) {
  if (!value) return <span class="v">—</span>;
  switch (value.id) {
    case 'land':
      return (
        <span class={`v land${value.danger ? ' danger' : ''}`}>
          {value.pct}
          <span class="of">%</span>
        </span>
      );
    case 'library':
      return (
        <span class={`v lib ${value.tone}`}>
          <b>{value.left}</b>
          <span class="of">/{value.size}</span>
        </span>
      );
    case 'today':
      return (
        <span class="v rec">
          <span class="w">{value.wins}</span>
          <span class="of">–</span>
          <span class="l">{value.losses}</span>
          {value.draws ? (
            <>
              <span class="of">–</span>
              <span>{value.draws}</span>
            </>
          ) : null}
        </span>
      );
    case 'turn':
      return <span class="v">{value.turn}</span>;
    case 'oppLands':
      return <span class="v">{value.count}</span>;
    case 'flood':
      return <span class={`v word zone-${value.status}`}>{value.label}</span>;
    case 'rank':
      return (
        <span class="v word rank">
          {value.text}
          {value.step ? <span class="of">{value.step}</span> : null}
        </span>
      );
  }
}

function pillSaid(value: PillValue): string {
  switch (value.id) {
    case 'land':
      return `${value.pct}%`;
    case 'library':
      return `${value.left} of ${value.size}`;
    case 'today':
      return `${value.wins} wins, ${value.losses} losses`;
    case 'turn':
      return String(value.turn);
    case 'oppLands':
      return String(value.count);
    case 'flood':
      return value.label;
    case 'rank':
      return value.step ? `${value.text}, ${value.step}` : value.text;
  }
}

// Minimal keeps the figures full size. Customize spells out each item.
const icons = {
  land: 'M2 20 10 5l4 7 3-4 5 12H2Zm5-9 3 2 2-2',
  library: 'M8 3h12v15H8zM4 7v14h12',
  turn: 'M20 12a8 8 0 1 1-2-5M18 2v5h-5',
  today: 'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4',
  oppLands: 'M2 21 8 10l4 6 4-5 6 10zM9 3l3 3 3-3',
};

function Pill({ id, value, minimal }: { id: BarPillId; value: PillValue | null; minimal: boolean }) {
  const icon = minimal && id !== 'rank' && id !== 'flood' ? icons[id] : null;
  return (
    <span class="bar-pill">
      {icon && (
        <svg class="stat-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
          <path d={icon} />
        </svg>
      )}
      {!minimal && <span class="k">{BAR_LABELS[id].label}</span>}
      <PillValueText value={value} />
    </span>
  );
}

/**
 * The bar: the overlay minimized as one small strip in place of the rails.
 * The logo drags it, the Deck and Opponent buttons show and fold the two
 * panels, the pills are the player's pick of glance figures, and the gear
 * opens Customize, where the items are dragged into a new order or onto the
 * Hidden row. With `minimized: 'minimal'` it is the same bar drawn as one
 * plain line of white text on a black strip (the `.minimal` rules in styles.css): icons and figures.
 */
export function Bar({ payload, offline, settings, info, landsInPlay, pulse, customizing, onToggle, onCustomize, onDone, onOpenSettings, onOrder, onDragStart, bookmark }: Props) {
  const saved = normalizeBarOrder(settings.barOrder);
  const minimal = settings.minimized === 'minimal';
  /** The look and the screen edges it sits on, for the shell's classes. */
  const shellLook = `${minimal ? ' minimal' : ''}${edgeClasses(info.attached)}`;
  /** The order while an item is being dragged; nothing is saved until the drop. */
  const [draft, setDraft] = useState<BarItemId[] | null>(null);
  const [dragging, setDragging] = useState<BarItemId | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const press = useRef<{ id: BarItemId; x: number; y: number; moved: boolean } | null>(null);
  /** The item to give the keyboard back to once it has moved rows. */
  const refocus = useRef<BarItemId | null>(null);
  const order = draft ?? saved;
  const opponent = offline ? null : opponentOf(payload);
  // A panel that is off in the tracker's Settings has no button here.
  const offered = (id: BarItemId) => (id === 'deck' ? settings.deckPanel : id === 'opponent' ? settings.opponentPanel : true);
  const valueOf = (id: BarPillId) => (offline ? null : pillValue(id, payload, landsInPlay));

  useEffect(() => {
    if (!customizing) {
      press.current = null;
      setDraft(null);
      setDragging(null);
    }
  }, [customizing]);

  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    refocus.current = null;
    shellRef.current?.querySelector<HTMLElement>(`[data-item="${id}"]`)?.focus();
  });

  const commit = (next: BarItemId[], focus: BarItemId | null = null) => {
    refocus.current = focus;
    setDraft(null);
    setDragging(null);
    if (next.join() !== saved.join()) onOrder(next);
  };

  /** Where the rows and the shown items are right now, for the drop rule. */
  const geometry = (): DropGeometry | null => {
    const shell = shellRef.current;
    const row = shell?.querySelector<HTMLElement>('.bar');
    const tray = shell?.querySelector<HTMLElement>('.bar-tray');
    if (!shell || !row || !tray) return null;
    const rowBox = row.getBoundingClientRect();
    const trayBox = tray.getBoundingClientRect();
    const centers = Array.from(row.querySelectorAll<HTMLElement>('[data-item]')).map((el) => {
      const box = el.getBoundingClientRect();
      return { id: el.dataset.item as BarItemId, x: box.left + box.width / 2 };
    });
    return { centers, boundary: info.trayAbove ? (trayBox.bottom + rowBox.top) / 2 : (rowBox.bottom + trayBox.top) / 2, trayAbove: info.trayAbove };
  };

  // The press is tracked on the shell, which holds the pointer: an item
  // changes rows as it is dragged, and its own element is not the same one after.
  const onPointerDown = (event: PointerEvent) => {
    if (!customizing || event.button !== 0) return;
    const el = (event.target as Element | null)?.closest<HTMLElement>('.bar-edit');
    if (!el?.dataset.item) return;
    press.current = { id: el.dataset.item as BarItemId, x: event.clientX, y: event.clientY, moved: false };
    try {
      shellRef.current?.setPointerCapture?.(event.pointerId);
    } catch {
      /* no pointer to hold (a synthetic event) */
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    const held = press.current;
    if (!held) return;
    if (!held.moved && Math.hypot(event.clientX - held.x, event.clientY - held.y) < DRAG_SLOP) return;
    held.moved = true;
    const where = geometry();
    if (!where) return;
    const next = applyDrop(order, held.id, dropTarget(held.id, { x: event.clientX, y: event.clientY }, where));
    setDragging(held.id);
    if (next.join() !== order.join()) setDraft(next);
  };

  const onPointerUp = (event: PointerEvent) => {
    const held = press.current;
    press.current = null;
    try {
      shellRef.current?.releasePointerCapture?.(event.pointerId);
    } catch {
      /* not held */
    }
    if (!held) return;
    // A click moves a pill to the other row; a drag ends where it is.
    commit(held.moved ? order : toggleShown(order, held.id), held.id);
  };

  const onPointerCancel = () => {
    press.current = null;
    setDraft(null);
    setDragging(null);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!customizing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onDone();
      return;
    }
    const el = (event.target as Element | null)?.closest<HTMLElement>('.bar-edit');
    const id = el?.dataset.item as BarItemId | undefined;
    if (!id) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      commit(nudge(order, id, event.key === 'ArrowLeft' ? -1 : 1), id);
    } else if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      commit(toggleShown(order, id), id);
    }
  };

  const logo = (
    <span class={`logo-wrap${offline ? ' offline' : ''}`} title={offline ? 'Not connected to Tapps Tracker. Start the tracker; the overlay reconnects on its own.' : 'Drag to move the bar'}>
      {minimal ? <CardMarkMono onMouseDown={onDragStart} /> : <img class="logo" src={cardMark} width={17} height={24} alt="Tapps Tracker" onMouseDown={onDragStart} draggable={false} />}
      {offline ? (
        <i class="warn-badge" aria-label="Tracker not running">
          !
        </i>
      ) : null}
    </span>
  );

  /** An item as Customize shows it: a chip with a grip, its label and what it reads now. */
  const chip = (id: BarItemId, shown: boolean) => {
    const hideable = isHideable(id);
    const hint = shown ? (hideable ? 'Drag to move it, or onto Hidden to hide it. Click hides it.' : 'Drag to move it. A panel button cannot be hidden.') : 'Drag it into the bar, or click, to show it.';
    return (
      <button
        key={id}
        type="button"
        class={`bar-edit${dragging === id ? ' dragging' : ''}`}
        data-item={id}
        title={`${BAR_LABELS[id].name}. ${hint}`}
        aria-label={`${BAR_LABELS[id].name}, ${shown ? 'shown' : 'hidden'}`}
      >
        <Grip />
        {hideable ? (
          <Pill id={id as BarPillId} value={valueOf(id as BarPillId)} minimal={false} />
        ) : (
          <span class="bar-edit-name">
            <Eye off={false} />
            {BAR_LABELS[id].label}
          </span>
        )}
      </button>
    );
  };

  if (customizing) {
    const hidden = hiddenItems(order);
    return (
      <div
        ref={shellRef}
        class={`bar-shell customizing${info.trayAbove ? ' tray-above' : ''}${shellLook}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onKeyDown={onKeyDown}
      >
        <div class="bar" role="group" aria-label="Shown on the bar">
          {logo}
          <span class="bar-items">{order.filter(offered).map((id) => chip(id, true))}</span>
          {bookmark}
        </div>
        <div class="bar-tray" role="group" aria-label="Customize the bar">
          <span class="bar-tray-k">Hidden</span>
          <span class="bar-items">{hidden.length > 0 ? hidden.map((id) => chip(id, false)) : <span class="bar-tray-none">Nothing hidden. Drag a pill here to hide it.</span>}</span>
          <span class="bar-tray-end">
            <button type="button" class="bar-tray-btn" onClick={onOpenSettings}>
              Overlay settings
            </button>
            <button type="button" class="bar-tray-btn done" onClick={onDone}>
              Done
            </button>
          </span>
        </div>
      </div>
    );
  }

  // Keep deck access through results and sideboarding. Home can still
  // have a daily record, but only the drag handle and gear belong there.
  const inMatch = payload?.state?.game_active || payload?.state?.game_over || payload?.sideboard_plan;
  const name = opponentName(opponent);
  const colors = colorLetters(opponent?.colors);
  return (
    <div ref={shellRef} class={`bar-shell${shellLook}`}>
      <div class="bar" role="toolbar" aria-label="Tapps Tracker">
        {logo}
        {inMatch && order.filter(offered).map((id) => {
          if (id === 'deck') {
            const label = info.deckOpen ? 'Hide the deck panel' : 'Show the deck panel';
            return (
              <button key={id} type="button" class="bar-btn" data-item={id} aria-pressed={info.deckOpen} aria-label={label} title={label} onClick={() => onToggle('deck')}>
                <Eye off={!info.deckOpen} />
                {!minimal && <span>Deck</span>}
              </button>
            );
          }
          if (id === 'opponent') {
            const label = info.opponentOpen ? 'Hide the opponent panel' : 'Show the opponent panel';
            return (
              <button
                key={id}
                type="button"
                class={`bar-btn opp${pulse ? ' pulse' : ''}`}
                data-item={id}
                aria-pressed={info.opponentOpen}
                aria-label={label}
                title={opponent ? railTitle(opponent) : 'The opponent panel shows during a game'}
                disabled={!opponent}
                onClick={() => onToggle('opponent')}
              >
                <Eye off={!info.opponentOpen} />
                {colors.length === 0 || (minimal && name) ? null : minimal ? (
                  <span class="bar-letters">{colors.join('')}</span>
                ) : (
                  <span class="bar-pips">
                    {colors.map((c) => (
                      <img key={c} src={PIP_ICONS[c]} alt={c} draggable={false} />
                    ))}
                  </span>
                )}
                <span class="bar-name">{name ?? (minimal ? 'Opp' : 'Opponent')}</span>
              </button>
            );
          }
          const value = valueOf(id);
          if (!value) return null;
          return (
            <span key={id} class="bar-cell" data-item={id} role="group" aria-label={`${BAR_LABELS[id].name}: ${pillSaid(value)}`} title={BAR_LABELS[id].name}>
              <Pill id={id} value={value} minimal={minimal} />
            </span>
          );
        })}
        {bookmark}
        <button type="button" class="bar-gear" onClick={onCustomize} title="Customize the bar" aria-label="Customize the bar">
          <Gear />
        </button>
      </div>
    </div>
  );
}

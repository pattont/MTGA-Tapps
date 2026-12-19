import type { ComponentChildren } from 'preact';
import cardMark from '../icons/card-mark.svg';
import { deckTone } from '../model';
import type { Link, OverlayPayload } from '../types';
import { Chevron, Gear } from './Icons';

import { RailCells } from './RailCells';
import type { BarPillId } from '../barModel';

interface Props {
  bookmark?: ComponentChildren;
  order?: BarPillId[];
  payload: OverlayPayload | null;
  link: Link;
  dock: 'left' | 'right' | 'float';
  landsInPlay: number | null;
  onOpenPanel: () => void;
  onOpenSettings: () => void;
  onDragStart: (event: MouseEvent) => void;
}

export { deckTone };

/** The logo, panel arrow and gear stay accessible even with all stats hidden. */
export function Rail({ order = ['turn', 'land', 'library'], payload, link, dock, landsInPlay, onOpenPanel, onOpenSettings, onDragStart, bookmark }: Props) {
  const offline = link !== 'online' || payload?.tracker.state === 'offline';
  return (
    <div class="rail" role="group" aria-label="Tapps Tracker">
      {/* The tracker link has no indicator while it works. When it does not,
          the icon itself says so: dimmed, with a warning badge and a tooltip. */}
      <span class={`logo-wrap${offline ? ' offline' : ''}`} title={offline ? 'Not connected to Tapps Tracker. Start the tracker; the overlay reconnects on its own.' : undefined}>
        <img class="logo" src={cardMark} width={20} height={28} alt="Tapps Tracker" onMouseDown={onDragStart} draggable={false} />
        {offline ? (
          <i class="warn-badge" aria-label="Tracker not running">
            !
          </i>
        ) : null}
      </span>
      <RailCells order={order} payload={payload} landsInPlay={landsInPlay} />
      <div class="sep" />
      {bookmark}
      {/* Points the way the panel opens: toward the board, away from the docked edge. */}
      <button type="button" class="open" onClick={onOpenPanel} title="Open the deck panel" aria-label="Open the deck panel">
        <Chevron dir={dock === 'left' ? 'right' : 'left'} />
      </button>
      <button type="button" class="gear" onClick={onOpenSettings} aria-label="Overlay settings">
        <Gear />
      </button>
    </div>
  );
}

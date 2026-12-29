import type { ComponentChildren } from 'preact';
import { colorLetters, railTitle } from '../opponentModel';
import { Fragment } from 'preact';
import { DEFAULT_OPP_RAIL, OPP_RAIL, type OppRailId } from '../barModel';
import type { OverlayOpponent, OverlayPayload } from '../types';
import { Chevron } from './Icons';
import W from '../icons/W.svg';
import U from '../icons/U.svg';
import B from '../icons/B.svg';
import R from '../icons/R.svg';
import G from '../icons/G.svg';

const PIP_ICONS: Record<string, string> = { W, U, B, R, G };

interface Props {
  bookmark?: ComponentChildren;
  payload: OverlayPayload | null;
  order?: OppRailId[];
  opponent: OverlayOpponent | null;
  dock: 'left' | 'right' | 'float';
  /** A card new this game just showed up: the Opp label pulses. */
  pulse: boolean;
  onOpenPanel: () => void;
  onDragStart: (event: MouseEvent) => void;
}

export function OpponentRail({ payload, order = DEFAULT_OPP_RAIL, opponent, dock, pulse, onOpenPanel, onDragStart, bookmark }: Props) {
  const zones = payload?.state?.opponent_zones;
  const values = {
    oppLands: opponent?.lands,
    oppLibrary: zones?.library,
    oppHand: zones?.hand,
    oppGrave: zones?.graveyard,
    oppMana: zones?.graveyard_mv,
  };
  const colors = colorLetters(opponent?.colors);
  return (
    <div class="rail opp-rail" role="group" aria-label="Opponent" title={railTitle(opponent)}>
      <div class={`cell opp-colors${pulse ? ' pulse' : ''}`} onMouseDown={onDragStart} aria-label={colors.length ? `Colours shown: ${colors.join('')}` : 'No colours shown yet'}>
        <span class="k">Opp</span>
        <span class="opp-pips">
          {colors.length > 0 ? colors.map((c) => <img key={c} src={PIP_ICONS[c]} alt={c} draggable={false} />) : <i class="opp-ring" aria-hidden="true" />}
        </span>
      </div>
      {order.map((id) => {
        const label = OPP_RAIL[id];
        const value = values[id];
        const size = id === 'oppLibrary' && value != null ? zones?.size : null;
        return <Fragment key={id}>
          <div class="sep" />
          <div class="cell" title={label.name} aria-label={label.name}>
            <span class="k">{label.short}</span>
            <span class={size ? 'v lib' + (size >= 100 || value! >= 100 ? ' wide' : '') : 'v'}>
              {value ?? '—'}{size ? <span class="of">/{size}</span> : null}
            </span>
          </div>
        </Fragment>;
      })}
      <div class="sep" />
      {bookmark}
      {/* Points the way the panel opens: toward the board, away from the docked edge. */}
      <button type="button" class="open" onClick={onOpenPanel} title="Open the opponent panel" aria-label="Open the opponent panel">
        <Chevron dir={dock === 'left' ? 'right' : 'left'} />
      </button>
    </div>
  );
}

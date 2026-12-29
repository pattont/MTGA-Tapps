import { useState } from 'react';
import { Ban, Coins, Eraser, Eye, HeartPulse, Layers3, Mountain, Shield, Swords, Undo2 } from 'lucide-react';
import type { DeckDetail, DeckInteractionProfile, DeckInteractionSide } from '../api';
import { DAMAGE_KEYS, interactionText, profileGroups, type InteractionRow } from '../combatResources';
import { damageTitle } from '../damageCount';
import { formatPercent } from '../dashboardData';
import { formatNumber, formatTurnDuration } from '../format';
import type { PlayedManaStats } from '../manaCosts';
import { Section } from './Section';
import './gameCombat.css';

// Use the game comparison layout, but keep the deck report's per-game
// averages, partial damage coverage and hidden opponent draw rules.
const lanes = [
  ['Attack', 'Block', 'Life'],
  ['Cards', 'Scry', 'Counter Magic'],
  ['Removal', 'Bounce', 'Tokens', 'Land Destruction'],
] as const;

const icons = {
  Attack: Swords,
  Block: Shield,
  Life: HeartPulse,
  Cards: Layers3,
  Scry: Eye,
  Removal: Eraser,
  Bounce: Undo2,
  'Land Destruction': Mountain,
  'Counter Magic': Ban,
  Tokens: Coins,
};

type Reading = { number: number; value: string; drawn?: string | null; share?: string | null } | null;

function reading(side: DeckInteractionSide, item: InteractionRow, player: boolean): Reading {
  const text = interactionText(side, item, player);
  return text && { ...text, number: side[item.key]! };
}

function manaReading(number: number | null): Reading {
  return number == null ? null : { number, value: String(number) };
}

function AverageRow({
  label,
  you,
  opponent,
  title,
}: {
  label: string;
  you: Reading;
  opponent: Reading;
  title?: string;
}) {
  const maximum = you && opponent ? Math.max(you.number, opponent.number) : 0;
  return (
    <div role="row" className={you?.number || opponent?.number ? 'battle-row' : 'battle-row quiet'} title={title}>
      <div role="rowheader">
        {label}
        {you?.drawn != null && <small className="draw-note">{you.drawn} drawn</small>}
      </div>
      <div role="cell" className="count">
        <b>{you?.value ?? '—'}</b>
        {you?.share && <small>({you.share})</small>}
      </div>
      <div aria-hidden="true" className="battle-meter">
        {[you, opponent].map((side, i) => (
          <i key={i}>
            <span style={{ width: maximum && side ? (100 * side.number) / maximum + '%' : 0 }} />
          </i>
        ))}
      </div>
      <div role="cell" className="count">
        <b>{opponent?.value ?? '—'}</b>
        {opponent?.share && <small>({opponent.share})</small>}
      </div>
    </div>
  );
}

export function DeckCombat({
  profile,
  playerMana,
  opponentMana,
}: {
  profile?: DeckInteractionProfile | null;
  playerMana: PlayedManaStats;
  opponentMana: PlayedManaStats;
}) {
  const [bars, setBars] = useState(true);
  if (!profile)
    return (
      <Section id="deck-interaction" title="Combat & Resources">
        <p className="empty-state">No combat stats recorded for this deck yet.</p>
      </Section>
    );
  const groups = profileGroups(profile);
  const coverage = damageTitle(profile, profile.games);
  return (
    <Section
      id="deck-interaction"
      title="Combat & Resources"
      badge={
        <span className="deck-sample">
          Averages across {profile.games_tracked.toLocaleString()} {profile.games_tracked === 1 ? 'game' : 'games'}
        </span>
      }
      headingAction={
        <label className="battle-option">
          <input type="checkbox" checked={bars} onChange={(event) => setBars(event.target.checked)} />
          Comparison bars
        </label>
      }
    >
      <div className={bars ? 'battle' : 'battle plain'}>
        {lanes.map((lane) => (
          <div className="battle-lane" key={lane[0]}>
            {lane.map((title) => {
              const Icon = icons[title];
              const group = groups.find((item) => item.title === title);
              return (
                <div className="battle-group" key={title} role="table" aria-label={title + ' stats by seat'}>
                  <div role="row" className="battle-heading">
                    <h4 role="columnheader">
                      <Icon size={16} aria-hidden />
                      {title === 'Life' ? 'Life & damage' : title}
                    </h4>
                    <b role="columnheader" className="mine">
                      You
                    </b>
                    <b role="columnheader" className="theirs">
                      Opp
                    </b>
                  </div>
                  {group?.rows.map((item) => (
                    <AverageRow
                      key={item.key}
                      label={item.label}
                      title={DAMAGE_KEYS.has(item.key) ? coverage : undefined}
                      you={reading(profile.player, item, true)}
                      opponent={reading(profile.opponent, item, false)}
                    />
                  ))}
                  {title === 'Cards' && (
                    <>
                      <AverageRow
                        label="Mana value / card played"
                        you={manaReading(playerMana.avg_per_card)}
                        opponent={manaReading(opponentMana.avg_per_card)}
                      />
                      <AverageRow
                        label="Mana spent / turn"
                        you={manaReading(playerMana.per_turn)}
                        opponent={manaReading(opponentMana.per_turn)}
                      />
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </Section>
  );
}

export function DeckDrawQuality({ profile }: { profile: DeckDetail['land_profile'] }) {
  return (
    <Section id="deck-draw-quality" title="Draw Quality">
      {profile?.avg_cards_seen != null ? (
        <div className="table-wrap">
          <table aria-label="Deck draw quality">
            <thead>
              <tr>
                <th scope="col">Per game</th>
                <th scope="col">Cards</th>
                <th scope="col">Lands</th>
                <th scope="col">Land %</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Drawn</th>
                <td>{formatNumber(profile.avg_cards_drawn)}</td>
                <td>{formatNumber(profile.avg_lands_drawn)}</td>
                <td>{formatPercent(profile.lands_drawn_pct)}</td>
              </tr>
              <tr>
                <th scope="row">Seen</th>
                <td>{formatNumber(profile.avg_cards_seen)}</td>
                <td>{formatNumber(profile.avg_lands_seen)}</td>
                <td>{formatPercent(profile.lands_seen_pct)}</td>
              </tr>
              <tr>
                <th scope="row" colSpan={2}>Expected lands</th>
                <td>{formatNumber(profile.expected_lands_seen)}</td>
                <td>{formatPercent(profile.expected_land_pct && profile.expected_land_pct > 0 ? profile.expected_land_pct : null)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty-state">No classified games for this deck yet.</p>
      )}
    </Section>
  );
}

function PaceCell({ value, maximum }: { value?: number | null; maximum: number }) {
  return (
    <td>
      {formatTurnDuration(value)}
      <span className="deck-pace-track" aria-hidden="true">
        {maximum > 0 && value != null && <span style={{ width: (100 * value) / maximum + '%' }} />}
      </span>
    </td>
  );
}

export function DeckTiming({ timing }: { timing: DeckDetail['turn_timing'] }) {
  const sides = [timing?.player, timing?.opponent];
  const longestGame = Math.max(...sides.map(side => side?.avg_total_seconds ?? 0));
  const longestTurn = Math.max(...sides.map(side => side?.avg_turn_seconds ?? 0));
  return (
    <Section id="deck-turn-timing" title="Turn Timing">
      {timing ? (
        <div className="table-wrap">
          <table aria-label="Deck turn timing">
            <thead>
              <tr>
                <th scope="col">Player</th>
                <th scope="col">Per game</th>
                <th scope="col">Per turn</th>
              </tr>
            </thead>
            <tbody>
              {sides.map((side, index) => (
                <tr key={index}>
                  <th scope="row">{index === 0 ? 'You' : 'Opponent'}</th>
                  <PaceCell value={side?.avg_total_seconds} maximum={longestGame} />
                  <PaceCell value={side?.avg_turn_seconds} maximum={longestTurn} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty-state">No turn timing recorded for this deck yet.</p>
      )}
    </Section>
  );
}

import { useState } from 'react';
import { Ban, Coins, Eraser, Eye, HeartPulse, Layers3, Mountain, Shield, Swords, Undo2 } from 'lucide-react';
import type { GameDetail, GameParticipantStatsRow, GamePlayedCardRow } from '../api';
import { interactionGroups, scryShare, type InteractionKey } from '../combatResources';
import { isNewDamageCount } from '../damageCount';
import { playedManaStats, type CardManaInfo, type PlayedManaStats } from '../manaCosts';
import { Section } from './Section';
import './gameCombat.css';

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
const titles: Record<string, string> = {
  Life: 'Life & damage',
  'Counter Magic': 'Counter magic',
  'Land Destruction': 'Land destruction',
};
const labels: Partial<Record<InteractionKey, string>> = {
  scry_top: 'Scried to top',
  scry_bottom: 'Scried to bottom',
  lands_lost: 'Lands destroyed',
  lands_replaced: 'Lands replaced',
  lands_unreplaced: 'Lands lost to destruction',
  land_replacement_pct: 'Land replacement rate',
};

type Row = {
  label: string;
  key: InteractionKey | 'deck_size' | keyof PlayedManaStats;
  drawnKey?: InteractionKey;
};
type Values = Partial<Record<Row['key'], number | null>>;
type Props = { detail: GameDetail; mana: Map<string, CardManaInfo | null> };

function groupsForGame(newDamage: boolean) {
  const groups = new Map<string, Row[]>();
  for (const group of interactionGroups(newDamage ? 'new' : 'old')) {
    const rows: Row[] = [];
    for (const row of group.rows) {
      if (row.key === 'library_remaining') rows.push({ label: 'Deck size', key: 'deck_size' });
      rows.push({ ...row, label: labels[row.key] ?? row.label });
    }
    if (group.title === 'Cards')
      rows.push(
        { label: 'Mana value / card played', key: 'avg_per_card' },
        { label: 'Mana value / turn', key: 'per_turn' },
      );
    groups.set(group.title, rows);
  }
  return groups;
}

function values(
  stats: GameParticipantStatsRow | undefined,
  other: GameParticipantStatsRow | undefined,
  cards: GamePlayedCardRow[],
  mana: Props['mana'],
  turns: number | null | undefined,
): Values {
  const costs = playedManaStats(
    cards.map(({ display_name, type_category, played_count }) => ({
      display_name,
      type_category,
      count: played_count,
    })),
    mana,
    turns,
  );
  if (!stats) return costs;
  // A successful counter by this seat is a countered spell on the other seat.
  const landed = other?.spells_countered;
  const { counters_played: played, lands_lost: lost, lands_replaced: replaced } = stats;
  return {
    ...stats,
    ...costs,
    ...(!isNewDamageCount(stats) && { damage_dealt: null, damage_taken: null, self_damage: null }),
    counters_landed: landed,
    counters_failed: played != null && landed != null ? Math.max(0, played - landed) : null,
    lands_unreplaced: lost != null && replaced != null ? Math.max(0, lost - replaced) : null,
    land_replacement_pct:
      lost != null && lost > 0 && replaced != null ? Math.round((100 * replaced) / lost) : null,
  };
}

function count(stats: Values, key: Row['key'], value: number | null | undefined) {
  const share =
    key === 'scry_top' || key === 'scry_bottom' ? scryShare(value, stats.scry_top, stats.scry_bottom) : null;
  return (
    <div role="cell" className="count">
      <b>{value == null ? '—' : key === 'land_replacement_pct' ? value + '%' : value}</b>
      {share != null && <small>({share}%)</small>}
    </div>
  );
}

function ComparisonRow({ row, you, opponent }: { row: Row; you: Values; opponent: Values }) {
  // Only this player's draws are public. Don't infer a comparison from a missing value.
  const drawn = row.drawnKey ? you[row.drawnKey] : null;
  const mine = you[row.key] ?? (drawn == null ? null : 0);
  const theirs = opponent[row.key];
  const maximum = mine != null && theirs != null ? Math.max(mine, theirs) : 0;
  const quiet = !mine && !theirs;
  return (
    <div role="row" className={quiet ? 'battle-row quiet' : 'battle-row'}>
      <div role="rowheader">
        {row.label}
        {drawn != null && <small className="draw-note">You drew {drawn}</small>}
      </div>
      {count(you, row.key, mine)}
      <div aria-hidden="true" className="battle-meter">
        <i>
          <span style={{ width: maximum && mine ? (mine / maximum) * 100 + '%' : 0 }} />
        </i>
        <i>
          <span style={{ width: maximum && theirs ? (theirs / maximum) * 100 + '%' : 0 }} />
        </i>
      </div>
      {count(opponent, row.key, theirs)}
    </div>
  );
}

export function GameCombat({ detail, mana, defaultCollapsed }: Props & { defaultCollapsed?: boolean }) {
  const [bars, setBars] = useState(true);
  const player = detail.participant_stats.find((row) => row.role === 'player');
  const rival = detail.participant_stats.find((row) => row.role === 'opponent');
  if (!player && !rival)
    return (
      <Section id="game-combat" title="Combat & Resources">
        <p className="empty-state">No combat stats recorded for this game.</p>
      </Section>
    );
  const you = values(player, rival, detail.cards_played, mana, detail.game.player_turns);
  const opponent = values(rival, player, detail.opponent_cards, mana, detail.game.opponent_turns);
  const groups = groupsForGame(isNewDamageCount(player));
  return (
    <Section
      id="game-combat"
      defaultCollapsed={defaultCollapsed}
      title="Combat & Resources"
      headingAction={
        <label className="battle-option">
          <input type="checkbox" checked={bars} onChange={(e) => setBars(e.target.checked)} />
          Comparison bars
        </label>
      }
    >
      <div className={bars ? 'battle' : 'battle plain'}>
        {lanes.map((lane) => (
          <div className="battle-lane" key={lane[0]}>
            {lane.map((title) => {
              const Icon = icons[title];
              return (
                <div className="battle-group" key={title} role="table" aria-label={title + ' stats by seat'}>
                  <div role="row" className="battle-heading">
                    <h4 role="columnheader">
                      <Icon size={16} aria-hidden />
                      {titles[title] ?? title}
                    </h4>
                    <b role="columnheader" className="mine">
                      You
                    </b>
                    <b role="columnheader" className="theirs">
                      Opp
                    </b>
                  </div>
                  {groups.get(title)?.map((row) => (
                    <ComparisonRow key={row.key} row={row} you={you} opponent={opponent} />
                  ))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </Section>
  );
}

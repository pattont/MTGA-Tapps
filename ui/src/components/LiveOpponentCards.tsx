import { useState } from 'react';
import type { LiveNow, LiveSeenCard } from '../api';
import { groupSeen, opponentDeckName, typeClass } from '../stream/liveView';
import { useFreshCards } from '../useFreshCards';
import { CardLink } from './CardLink';
import { ColorPips } from './ColorPips';
import { ManaCost } from './ManaCost';

function OpponentStats({ zones }: { zones: LiveNow['opponent_zones'] }) {
  if (!zones) return null;
  const { library, size, hand, graveyard, graveyard_mv: mana } = zones;
  return (
    <div className="live-opp-stats" role="group" aria-label="Opponent stats for the latest game">
      <span>Hand<strong>{hand ?? '—'}</strong></span>
      <span>Library<strong>{library ?? '—'}{library != null && size != null && <small>/{size}</small>}</strong></span>
      <span>Graveyard<strong>{graveyard ?? '—'}</strong></span>
      <span title="Total mana value of cards in the graveyard">Graveyard MV<strong>{mana ?? '—'}</strong></span>
    </div>
  );
}

function CardName({ card, fresh }: { card: LiveSeenCard; fresh: boolean }) {
  return (
    <span className={`live-type-${typeClass(card.type)}${fresh ? ' live-opp-fresh' : ''}`}>
      {card.count > 1 ? `${card.count}× ` : ''}
      <CardLink cardName={card.name} returnHash="#/live">{card.name}</CardLink>
    </span>
  );
}

/** The tabs change the card list only. Public zone counts always follow the game on screen. */
export function LiveOpponentCards({ cards, now }: { cards: LiveSeenCard[]; now?: LiveNow }) {
  const [selected, select] = useState<number | null>(null);
  const history = now?.opponent_history ?? [];
  const past = history.find(entry => entry.game === selected);
  const current = past ? past.cards.filter(card => card.count > 0) : cards;
  const reveals = past ? past.cards.filter(card => card.count === 0) : now?.opponent_revealed ?? [];
  const { groups, lands } = groupSeen(current);
  const played = current.reduce((total, card) => total + card.count, 0);
  const fresh = useFreshCards(cards, now?.game_id ?? null);
  const highlight = (card: LiveSeenCard) => !past && !!now?.in_game && fresh.has(card.name);
  if (!played && !reveals.length && !history.length && !now?.opponent_zones) return null;
  const deck = now && opponentDeckName(now);
  return (
    <section className="dashboard-section live-opp-cards">
      <div className="section-heading">
        <h3>Opponent</h3>
        <span className="live-opp-count">{played} played</span>
      </div>
      {deck?.name && (
        <div className="live-opp-deck" title={deck.note ?? undefined}>
          <ColorPips colors={now?.opponent_colors} />
          <span>{deck.name}</span>
        </div>
      )}
      <OpponentStats zones={now?.opponent_zones} />
      {history.length > 0 && (
        <div className="live-opp-tabs" role="group" aria-label="Opponent cards by game">
          <button type="button" aria-pressed={!past} onClick={() => select(null)}>
            {now?.in_game ? 'Current' : 'Latest'}
          </button>
          {history.map(({ game }) => (
            <button type="button" key={game} aria-pressed={past?.game === game}
              onClick={() => select(game)}>Game {game}</button>
          ))}
        </div>
      )}
      <div className="live-opp-list" key={past?.game ?? 'current'}>
        {!played && !reveals.length && <p className="empty-state">No cards seen yet.</p>}
        {groups.map(group => (
          <div key={group.key} className="live-opp-group">
            <h4>{group.label}</h4>
            <ul>
              {group.cards.map(card => (
                <li key={card.name}>
                  <span className="live-opp-name"><CardName card={card} fresh={highlight(card)} /></span>
                  {card.mana_cost && <ManaCost info={{ mana_cost: card.mana_cost, cmc: card.mana_value ?? 0 }} />}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {lands.length > 0 && (
          <div className="live-opp-group">
            <h4>Lands</h4>
            <p className="live-opp-lands">
              {lands.map((card, index) => (
                <span key={card.name}>
                  {index > 0 ? ', ' : ''}<CardName card={card} fresh={highlight(card)} />
                </span>
              ))}
            </p>
          </div>
        )}
        {reveals.length > 0 && (
          <div className="live-opp-group">
            <h4>Revealed only</h4>
            <ul>
              {reveals.map(card => <li key={card.name}><CardName card={card} fresh={false} /></li>)}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

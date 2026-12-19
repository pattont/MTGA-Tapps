import { useEffect, useRef, useState } from 'react';
import type { LiveNow, LiveSeenCard } from '../../api';
import { ColorPips } from '../../components/ColorPips';
import { artCropUrl, groupSeen, opponentDeckName, percent, rate, showsGame, typeClass } from '../liveView';
import { shows, type StreamOptions } from '../options';
import { useLiveSnapshot } from '../useLive';
import { AutoScroll } from './AutoScroll';
import { Brand } from './Brand';
import { ManaCost } from './ManaCost';

/** How long a newly played card stays highlighted. */
const FRESH_MS = 4000;

/** Card names whose play count went up since the last poll, for a short highlight. */
function useFresh(cards: LiveSeenCard[], gameId: string | null): Set<string> {
  const counts = useRef<{ game: string | null; seen: Map<string, number> } | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    const before = counts.current;
    const seen = new Map(cards.map((card) => [card.name, card.count]));
    counts.current = { game: gameId, seen };
    // The first look at a game is the game so far, not news.
    if (!before || before.game !== gameId) return undefined;
    const changed = cards.filter((card) => card.count > (before.seen.get(card.name) ?? 0)).map((card) => card.name);
    if (changed.length === 0) return undefined;
    setFresh(new Set(changed));
    const timer = window.setTimeout(() => setFresh(new Set()), FRESH_MS);
    return () => window.clearTimeout(timer);
  }, [cards, gameId]);
  return fresh;
}

function Art({ name }: { name: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="op-art op-art-none" aria-hidden="true" />;
  return <img className="op-art" src={artCropUrl(name)} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

function CardLine({ card, art, fresh }: { card: LiveSeenCard; art: boolean; fresh: boolean }) {
  return (
    <li className={`op-card sk-type-${typeClass(card.type)}${fresh ? ' op-fresh' : ''}`}>
      {art ? <Art name={card.name} /> : null}
      <span className="op-name">{card.name.split(' // ')[0]}</span>
      <span className="op-cost">
        <ManaCost cost={card.mana_cost} />
      </span>
      <span className="op-count">{card.count > 1 ? `×${card.count}` : ''}</span>
    </li>
  );
}

function OpponentStats({ now, options }: { now: LiveNow; options: StreamOptions }) {
  const zones = now.opponent_zones;
  const stats = [
    { key: 'landPlays', label: 'Lands', value: now.opponent_lands },
    { key: 'library', label: 'Library', value: zones?.library, total: zones?.size },
    { key: 'hand', label: 'Hand', value: zones?.hand },
  ].filter(({ key }) => shows(options, key));
  const count = shows(options, 'graveyard');
  const mana = shows(options, 'graveyardMV');
  if (!stats.some(({ value }) => value != null) &&
      !(count && zones?.graveyard != null) && !(mana && zones?.graveyard_mv != null)) return null;
  return (
    <div className="op-stats" role="group" aria-label="Opponent stats">
      {stats.map(({ key, label, value, total }) => (
        <div key={key} data-stat={key}>
          <span>{label}</span>
          <strong>{value ?? '—'}{value != null && total != null && <small>/{total}</small>}</strong>
        </div>
      ))}
      {(count || mana) && (
        <div data-stat="graveyard" title="Total mana value counts all cards in their graveyard">
          <span>Graveyard</span>
          {count && <strong>{zones?.graveyard ?? '—'}<small>{zones?.graveyard === 1 ? ' card' : ' cards'}</small></strong>}
          {count && mana && <small> · </small>}
          {mana && <strong>{zones?.graveyard_mv ?? '—'}<small> mana value</small></strong>}
        </div>
      )}
    </div>
  );
}

export function OpponentView({ now, options, fresh }: { now: LiveNow; options: StreamOptions; fresh: Set<string> }) {
  const [selected, select] = useState<number | null>(null);
  // The tracker supplies history only for completed games of this Bo3.
  const history = shows(options, 'history') ? now.opponent_history ?? [] : [];
  const past = history.find(entry => entry.game === selected);
  const cards = past ? past.cards.filter(card => card.count > 0) : now.opponent_seen ?? [];
  const reveals = past ? past.cards.filter(card => card.count === 0)
    : shows(options, 'history') ? now.opponent_revealed ?? [] : [];
  const { groups, lands } = groupSeen(cards);
  const guess = now.archetype_guess;
  const deck = opponentDeckName(now);
  const name = options.opponent && now.opponent_name ? now.opponent_name : 'Opponent';
  // The record against the history guess, unless a deck-names file name is shown instead.
  const guessShown = deck.source === 'history' || deck.source === 'commander';
  const record = shows(options, 'record') && guessShown && guess && guess.wins + guess.losses > 0 ? guess : null;
  const showLands = options.lands === 'all' ? lands : [];
  return (
    <div className="sk-panel op">
      <div className="op-head">
        <span className="sk-label">{name} is on</span>
        <Brand show={options.brand} />
      </div>
      <div className="op-deck">
        <span className="op-deck-name">{deck.name ?? 'Not revealed yet'}</span>
        <ColorPips colors={now.opponent_colors} size={16} />
      </div>
      {deck.note || record ? (
        <div className="op-guess">
          {deck.note ? <span>{deck.note}</span> : null}
          {record ? (
            <span>
              You{' '}
              <span className="sk-win">{record.wins}</span>
              <span className="sk-dash">–</span>
              <span className="sk-loss">{record.losses}</span> vs it ({percent(rate(record.wins, record.losses))})
            </span>
          ) : null}
        </div>
      ) : null}
      <OpponentStats now={now} options={options} />
      {history.length > 0 && (
        <div className="op-games" role="group" aria-label="Opponent cards by game">
          <button aria-pressed={!past} onClick={() => select(null)}>{now.in_game ? 'Current' : 'Latest'}</button>
          {history.map(({ game }) => (
            <button key={game} aria-pressed={past?.game === game} onClick={() => select(game)}>Game {game}</button>
          ))}
        </div>
      )}
      {groups.length > 0 || showLands.length > 0 || reveals.length > 0 ? (
        <AutoScroll key={past?.game ?? 'current'} frameClassName="op-list-frame" className="op-list" label="Cards they’ve played">
          {groups.map((group) => (
            <section key={group.key} className="op-group">
              <div className="op-group-label">
                {group.label}
                <span>{group.cards.reduce((sum, card) => sum + card.count, 0)}</span>
              </div>
              <ul>
                {group.cards.map((card) => (
                  <CardLine key={card.name} card={card} art={shows(options, 'art')} fresh={!past && fresh.has(card.name)} />
                ))}
              </ul>
            </section>
          ))}
          {showLands.length > 0 ? (
            <section className="op-group">
              <div className="op-group-label">
                Lands<span>{showLands.reduce((sum, card) => sum + card.count, 0)}</span>
              </div>
              <ul>
                {showLands.map((card) => (
                  <CardLine key={card.name} card={card} art={shows(options, 'art')} fresh={!past && fresh.has(card.name)} />
                ))}
              </ul>
            </section>
          ) : null}
          {reveals.length > 0 && (
            <section className="op-group op-history">
              <div className="op-group-label">Revealed only</div>
              <ul>
                {reveals.map(card => (
                  <CardLine key={card.name} card={card} art={shows(options, 'art')} fresh={false} />
                ))}
              </ul>
            </section>
          )}
        </AutoScroll>
      ) : (
        <div className="op-empty">Nothing played yet</div>
      )}
      {options.lands !== 'all' && lands.length > 0 ? (
        <div className="op-lands">
          <span className="op-lands-label">Lands</span>
          <span className="op-lands-names">
            {lands.map((card) => (card.count > 1 ? `${card.name} ×${card.count}` : card.name)).join(' · ')}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** What they're on: up during a game (and between games with idle=show). */
export function OpponentWidget({ options }: { options: StreamOptions }) {
  const payload = useLiveSnapshot(options.demo);
  const now = payload?.tracker.state === 'offline' ? null : payload?.now;
  const fresh = useFresh(now?.opponent_seen ?? EMPTY, now?.game_id ?? null);
  if (!showsGame(now, options.idle)) return null;
  return <OpponentView key={JSON.stringify([now.match_id, now.game_id, now.game_number, now.in_game, shows(options, 'history')])} now={now} options={options} fresh={fresh} />;
}

const EMPTY: LiveSeenCard[] = [];

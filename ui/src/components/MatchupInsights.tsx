import { useEffect, useState } from 'react';
import { ArrowRight, Clock3, Copy, Layers, Repeat2 } from 'lucide-react';
import type { GameRecord, MatchupCard, MatchupDetail } from '../api';
import { rateOf } from '../matchups';
import { fetchSideboardPlan, type SideboardPlan } from '../sideboardApi';
import { useBatchedCardImage } from '../useBatchedCardImage';
import { CardLink } from './CardLink';
import { RateCell } from './RateCell';

export function MatchupInsights({ detail }: { detail: MatchupDetail }) {
  const stats = detail.insights;
  if (!stats) return null;
  const frequent = detail.cards.filter((card) => card.games > 1);
  const featured = frequent.length ? frequent : detail.cards;
  return (
    <div className="mu-insights">
      <div>
        <Clock3 aria-hidden="true" />
        <span>Average length</span>
        <strong>{stats.avg_turns == null ? '—' : `${stats.avg_turns} turns`}</strong>
        {stats.turn_games > 0 && stats.turn_games < detail.games && <small>Across {stats.turn_games} {stats.turn_games === 1 ? 'game' : 'games'}</small>}
      </div>
      <div>
        <Repeat2 aria-hidden="true" />
        <span>You mulliganed</span>
        <strong>{stats.mulligan_games ? `${stats.mulliganed} of ${stats.mulligan_games} ${stats.mulligan_games === 1 ? 'game' : 'games'}` : '—'}</strong>
      </div>
      <div>
        <Copy aria-hidden="true" />
        <span>
          {frequent.length ? 'Recurring cards' : 'Cards played'}
          {featured.length > 2 && <small> · +{featured.length - 2} more</small>}
        </span>
        {featured.slice(0, 2).map((card) => (
          <div className="mu-featured-card" key={card.display_name}>
            <CardLink cardName={card.display_name} />
            <small>{card.games} of {detail.games} {detail.games === 1 ? 'game' : 'games'}</small>
          </div>
        ))}
        {!featured.length && <small>No spells recorded</small>}
      </div>
    </div>
  );
}

function Split({ title, record }: { title: string; record: GameRecord }) {
  const rate = rateOf(record.wins, record.losses);
  return (
    <div className="mu-split">
      <span>{title}</span>
      <b>{record.wins}–{record.losses}</b>
      <strong><RateCell rate={rate} /></strong>
      <span className="win-rate-track" aria-hidden="true">
        {rate.rate !== null && <span className="win-rate-fill" style={{ width: `${rate.rate}%` }} />}
      </span>
    </div>
  );
}

export function BoardingSplit({ detail }: { detail: MatchupDetail }) {
  const { game1, game2, game3 } = detail;
  if (!game1?.games || (!game2?.games && !game3?.games)) return null;
  const after = {
    games: (game2?.games ?? 0) + (game3?.games ?? 0),
    wins: (game2?.wins ?? 0) + (game3?.wins ?? 0),
    losses: (game2?.losses ?? 0) + (game3?.losses ?? 0),
  };
  return (
    <div className="mu-boarding">
      <Split title="Before boarding" record={game1} />
      <Split title="After boarding" record={after} />
    </div>
  );
}

export function PlanPreview({ group, deck, href }: { group: string; deck: string; href: string }) {
  const [plan, setPlan] = useState<SideboardPlan | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetchSideboardPlan(group, deck, null, controller.signal).then((result) => {
      if (!controller.signal.aborted && result.ready) setPlan(result.plan);
    }).catch(() => { /* The guide handles unavailable plans. */ });
    return () => controller.abort();
  }, [group, deck]);
  if (!plan) return null;
  return (
    <section className="matchup-focus-panel mu-plan" aria-label="Saved sideboard plan">
      <div className="mu-plan-heading">
        <h4 className="matchup-focus-panel-title"><Layers size={16} aria-hidden="true" /> Saved sideboard plan</h4>
        <a href={href}>Open guide <ArrowRight size={15} aria-hidden="true" /></a>
      </div>
      {(['in', 'out'] as const).map((side) => {
        const lines = side === 'in' ? plan.cards_in : plan.cards_out;
        if (!lines.length) return null;
        return (
          <div key={side} className={`mu-swaps mu-${side}`}>
            <b>{side}</b>
            {lines.slice(0, 4).map(({ name, quantity }) => (
              <CardLink key={name} cardName={name} previewOnly>{side === 'in' ? '+' : '−'}{quantity} {name}</CardLink>
            ))}
            {lines.length > 4 && <a href={href}>{lines.length - 4} more</a>}
          </div>
        );
      })}
      {!plan.cards_in.length && !plan.cards_out.length && <span>No swaps saved</span>}
    </section>
  );
}

export function PlayedCard({ card, games }: { card: MatchupCard; games: number }) {
  const url = useBatchedCardImage({ name: card.display_name, size: 'art_crop', single: false });
  return (
    <li className="matchup-focus-card">
      <span className="mu-art" aria-hidden="true" style={url ? { backgroundImage: `url("${url}")` } : undefined}>
        {!url && <Layers size={20} />}
      </span>
      <div className="matchup-focus-card-name">
        <CardLink cardName={card.display_name} />
        <div className="mu-card-facts">
          <span className="matchup-focus-card-count">{card.games} of {games} {games === 1 ? 'game' : 'games'}</span>
          {card.type_category && <span className="matchup-focus-card-type">{card.type_category}</span>}
        </div>
      </div>
      <span className="mu-frequency" aria-hidden="true">
        <span style={{ width: `${Math.min(100, 100 * card.games / games)}%` }} />
      </span>
    </li>
  );
}

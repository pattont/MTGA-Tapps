import { useState } from 'react';
import type { DeckDetail } from '../api';
import { CardLink } from './CardLink';

const PREVIEW_COUNT = 3;

export function BottomedCards({ detail, returnHash }: {
  detail: Pick<DeckDetail, 'bottomed' | 'mulligans'>;
  returnHash: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const { bottomed, mulligans } = detail;
  if (!bottomed?.cards.length) return null;

  const { cards, games } = bottomed;
  const total = mulligans.reduce((sum, row) => sum + (row.mulligans > 0 ? row.games : 0), 0);
  const coverage = games === total ? games : `${games} of ${total}`;
  return (
    <div className="deck-bottomed">
      <div>
        <strong>Most often bottomed</strong>
        <small>Recorded in {coverage} mulligan {total === 1 ? 'game' : 'games'}</small>
      </div>
      <ul className="mulligan-cards" aria-label="Cards put on the bottom after mulligans">
        {(expanded ? cards : cards.slice(0, PREVIEW_COUNT)).map(({ display_name, copies }) => (
          <li className="mulligan-card" key={display_name}>
            <CardLink cardName={display_name} returnHash={returnHash} />
            <strong>×{copies}</strong>
          </li>
        ))}
      </ul>
      {cards.length > PREVIEW_COUNT && (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show fewer' : `Show all ${cards.length}`}
        </button>
      )}
    </div>
  );
}

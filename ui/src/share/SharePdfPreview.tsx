/**
 * A drawing of the PDF report's two pages, in the chosen theme, with this
 * game's result, decks and life totals. An illustration of the layout, not
 * the report itself: the text bars stand in for its tables.
 */
import { PRODUCT_DOMAIN, PRODUCT_NAME } from '../branding';
import { formatDate } from '../format';
import { cleanDeckName } from './deckName';
import { formatInfo, sideText, type HandCardKind, type ShareGame } from './shareGame';

export interface PdfPreviewLife {
  turn: number;
  you: number;
  them: number;
}

const PIP_COLORS: Record<string, string> = { W: '#f3e7bf', U: '#4f8fd8', B: '#6f6475', R: '#e0603f', G: '#3f9b62' };


/** Widths for the text bars: steady from game to game, varied from row to row. */
const bar = (seed: number, min = 30, span = 55) => `${min + ((seed * 37) % span)}%`;

function Header({ game, page }: { game: ShareGame; page: 1 | 2 }) {
  return (
    <div className="share-pdf-head">
      <div>
        <span className="share-pdf-brand">{PRODUCT_NAME}</span>
        <span className="share-pdf-pips" aria-hidden="true">
          {'WUBRG'.split('').map((c) => (
            <i key={c} style={{ background: PIP_COLORS[c] }} />
          ))}
        </span>
      </div>
      <div className="share-pdf-head-right">
        <span>Game report</span>
        <b>{game.startedAt ? formatDate(game.startedAt) : ''}</b>
        <span>Page {page} of 2</span>
      </div>
    </div>
  );
}

function Footer() {
  return (
    <div className="share-pdf-foot">
      <span className="share-pdf-brand">{PRODUCT_NAME}</span>
      <span className="share-pdf-domain">{PRODUCT_DOMAIN}</span>
    </div>
  );
}

function LifeChart({ life, start }: { life: PdfPreviewLife[]; start: number }) {
  const points = life.length ? life : [{ turn: 0, you: start, them: start }];
  const lastTurn = Math.max(1, ...points.map((p) => p.turn));
  const values = points.flatMap((p) => [p.you, p.them]);
  const top = Math.max(start, ...values);
  const bottom = Math.min(0, ...values);
  const x = (turn: number) => (turn / lastTurn) * 100;
  const y = (value: number) => 4 + ((top - value) / Math.max(1, top - bottom)) * 52;
  const line = (pick: (p: PdfPreviewLife) => number) => points.map((p) => `${x(p.turn).toFixed(1)},${y(pick(p)).toFixed(1)}`).join(' ');
  return (
    <svg className="share-pdf-chart" viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <line key={i} x1="0" x2="100" y1={4 + i * 17.3} y2={4 + i * 17.3} className="share-pdf-grid" />
      ))}
      <polyline points={line((p) => p.them)} className="share-pdf-line-them" />
      <polyline points={line((p) => p.you)} className="share-pdf-line-you" />
    </svg>
  );
}

export function SharePdfPreview({
  theme,
  game,
  life,
  hand,
}: {
  theme: 'light' | 'dark';
  game: ShareGame;
  life: PdfPreviewLife[];
  /** The kept hand's cards in order; seven blanks when unknown. */
  hand: HandCardKind[];
}) {
  const tone = game.outcome === 'win' ? 'win' : game.outcome === 'loss' ? 'loss' : 'draw';
  const result = { win: 'Win', loss: 'Loss', draw: 'Draw', unknown: '?' }[game.outcome];
  const format = formatInfo(game.formatLabel).short;
  const side = sideText(game);
  const start = life[0] ? Math.max(life[0].you, life[0].them) : 20;
  const cards: Array<HandCardKind | null> = hand.length ? hand.slice(0, 7) : Array.from({ length: 7 }, () => null);
  const rows = Math.max(6, Math.min(14, game.turns ?? 10));
  const lifeAt = new Map(life.map((p) => [p.turn, p]));
  const lifeText = (n: number | null) => (n === null ? '—' : String(n));
  return (
    <div className={`share-pdf-pages share-pdf-${theme}`} aria-label={`Preview of the ${theme} report`} role="img">
      <figure>
        <div className="share-pdf-sheet">
          <div className="share-pdf-page">
            <Header game={game} page={1} />
            <div className="share-pdf-result">
              <span className={`share-pdf-badge share-pdf-${tone}`}>{result}</span>
              <div className="share-pdf-title">
                <b>{cleanDeckName(game.yourDeck) || 'Your deck'}</b>
                <span>vs {game.theirDeck ? cleanDeckName(game.theirDeck) : 'Unknown deck'}</span>
                <span className="share-pdf-chips">
                  <i>{format}</i>
                  {side ? <i className={game.wentFirst ? 'share-pdf-side-play' : 'share-pdf-side-draw'}>{side[0].toUpperCase() + side.slice(1)}</i> : null}
                  {game.turns !== null ? <i>{game.turns} turns</i> : null}
                </span>
              </div>
            </div>
            <span className="share-pdf-label">Opening hand</span>
            <div className="share-pdf-hand">
              {cards.map((kind, i) => (
                <i key={i} className={kind ? `share-pdf-card-${kind}` : undefined} />
              ))}
            </div>
            <div className="share-pdf-split">
              <div className="share-pdf-box">
                <span className="share-pdf-label">Life by turn</span>
                <LifeChart life={life} start={start} />
              </div>
              <div className="share-pdf-box share-pdf-stats">
                <span className="share-pdf-label">This game</span>
                {Array.from({ length: 7 }, (_, i) => (
                  <span key={i} className="share-pdf-stat">
                    <i style={{ width: bar(i + 1) }} />
                    <b />
                    <b />
                  </span>
                ))}
              </div>
            </div>
            <div className="share-pdf-tiles">
              {[0, 1, 2, 3].map((i) => (
                <span key={i}>
                  <i style={{ width: bar(i + 3, 40, 40) }} />
                  <b />
                </span>
              ))}
            </div>
            <div className="share-pdf-notes">
              <span className="share-pdf-label">Notes</span>
              {game.note ? (
                <>
                  <i style={{ width: '92%' }} />
                  <i style={{ width: '64%' }} />
                </>
              ) : (
                <i style={{ width: '38%' }} />
              )}
            </div>
            <Footer />
          </div>
        </div>
        <figcaption>Page 1</figcaption>
      </figure>
      <figure>
        <div className="share-pdf-sheet">
          <div className="share-pdf-page">
            <Header game={game} page={2} />
            <span className="share-pdf-heading">Turn by turn</span>
            <div className="share-pdf-turns">
              {Array.from({ length: rows }, (_, i) => {
                const turn = i + 1;
                const point = lifeAt.get(turn);
                const mine = game.wentFirst === null ? i % 2 === 0 : game.wentFirst === (i % 2 === 0);
                return (
                  <span key={turn} className={`share-pdf-turn ${mine ? 'share-pdf-turn-you' : 'share-pdf-turn-them'}`}>
                    <b>{turn}</b>
                    <i style={{ width: bar(turn, 22, 50) }} />
                    <em>{point ? `${point.you} · ${point.them}` : ''}</em>
                  </span>
                );
              })}
            </div>
            <div className={`share-pdf-final share-pdf-${tone}`}>
              <b>{game.outcome === 'win' ? 'Victory' : game.outcome === 'loss' ? 'Defeat' : game.outcome === 'draw' ? 'Draw' : 'Game over'}</b>
              <span>
                {lifeText(game.yourLife)} – {lifeText(game.theirLife)}
              </span>
            </div>
            <Footer />
          </div>
        </div>
        <figcaption>Page 2</figcaption>
      </figure>
    </div>
  );
}

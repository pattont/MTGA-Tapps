/**
 * A drawing of the PDF report's pages in the chosen theme, with this game's
 * result, decks and life totals. An illustration of the layout, not the
 * report itself: bars stand in for its tables and text. It shows only the
 * sections the report will have for this game, in the report's own colours
 * (`share/pdf/theme.ts`).
 */
import type { CSSProperties } from 'react';
import { PRODUCT_DOMAIN, PRODUCT_NAME } from '../branding';
import { formatDate } from '../format';
import { cleanDeckName } from './deckName';
import { endReason } from './endReason';
import { matchGameWord, type MatchResultText } from './matchReport';
import { num } from './pdf/layout';
import { MANA_BG, reportTheme, type ReportPalette } from './pdf/theme';
import { formatInfo, shownOpponentDeck, sideText, type HandCardKind, type ShareGame } from './shareGame';

export interface PdfPreviewLife {
  turn: number;
  you: number;
  them: number;
}

export interface PdfPreviewFacts {
  life: PdfPreviewLife[];
  /** The kept hand's cards in order; empty when the game has none (the report leaves the section out). */
  hand: HandCardKind[];
  /** Whether the report has its turn-by-turn pages (a timeline that belongs to this game). */
  hasTurns: boolean;
  /** Rows the turn table has: the game's turns, or the log's when it stops early. */
  turnRows: number | null;
  /** The turn the log stops at, when it stops before the game ended (the report says so). */
  logStopsAt: number | null;
  /** The log runs past the game's turns: the report has no turn table and says so. */
  logRunsPast: boolean;
  /** Whether the report has its draw tiles (the game has draws). */
  hasDraws: boolean;
}

/** The shape of the saved AI Coach answer the report will print (never its words); null when it is left out. */
export interface PdfPreviewReview {
  /** A reply that was not in the asked format: printed as text. */
  plain: boolean;
  question: boolean;
  /** Each key moment's turn and assessment, in order. */
  moments: Array<{ turn: number; assessment: string }>;
  takeaways: number;
}

/** One game of the whole-match report, as its drawing needs it. */
export interface PdfPreviewMatchGame {
  number: number;
  outcome: string | null;
  /** The game the dialog was opened on. */
  current: boolean;
  /** Its saved AI Coach answer is in the file (an extra page). */
  review: boolean;
  /** It has turn pages (assumed for the other games, which are read only when the PDF is made). */
  turns: boolean;
}

/** The whole match's file: its summary page, then every game's pages. */
export interface PdfPreviewMatch {
  coach?: boolean;
  games: PdfPreviewMatchGame[];
  result: MatchResultText;
}

/** The report's palette as CSS variables, so the drawing can never drift from it. */
function palette(theme: 'light' | 'dark', colors: ReportPalette): CSSProperties {
  const t = reportTheme(theme, colors);
  const vars: Record<string, string> = {
    '--pg-bg': t.bg,
    '--pg-panel': t.panel,
    '--pg-surface': t.surface,
    '--pg-footer': t.footer,
    '--pg-text': t.text,
    '--pg-muted': t.muted,
    '--pg-subtle': t.subtle,
    '--pg-border': t.border,
    '--pg-line': t.rowLine,
    '--pg-accent': t.accent,
    '--pg-title': theme === 'dark' ? t.accentStrong : t.text,
    '--pg-win': t.success,
    '--pg-win-bg': t.successBg,
    '--pg-win-border': t.successBorder,
    '--pg-loss': t.danger,
    '--pg-loss-bg': t.dangerBg,
    '--pg-loss-border': t.dangerBorder,
    '--pg-play': t.onPlay,
    '--pg-play-bg': t.onPlayBg,
    '--pg-on-draw': t.onDraw,
    '--pg-on-draw-bg': t.onDrawBg,
    '--pg-you': t.you,
    '--pg-them': t.opp,
    '--pg-you-tint': t.youTint,
    '--pg-them-tint': t.oppTint,
    '--pg-note': t.noteBg,
    '--pg-chart-you': t.chartYou,
    '--pg-chart-them': t.chartOpp,
    '--pg-chart-grid': t.chartGrid,
    '--pg-chart-band': t.chartBand,
    '--pg-wordmark-1': t.wordmark[0],
    '--pg-wordmark-2': t.wordmark[1],
    '--pg-wordmark-3': t.wordmark[2],
    '--pg-link-text': t.linkText,
    '--pg-link-bg': t.linkBg,
    '--pg-link-border': t.linkBorder,
    '--pg-placeholder': t.placeholder,
    '--pg-hero': t.heroBase,
    '--pg-ai': t.ai,
    '--pg-ai-tint': t.aiTint,
    '--pg-ai-border': t.aiBorder,
    '--pg-unclear': t.accentStrong,
    '--pg-unlucky': t.unlucky,
  };
  return vars as CSSProperties;
}

/** Widths for the stand-in text: steady from game to game, varied from row to row. */
const bar = (seed: number, min = 30, span = 55) => `${min + ((seed * 37) % span)}%`;

function Pips() {
  return (
    <span className="share-pdf-pips" aria-hidden="true">
      {'wubrg'.split('').map((c) => (
        <i key={c} style={{ background: MANA_BG[c] }} />
      ))}
    </span>
  );
}

function Header({ game, page, label = 'Game report' }: { game: ShareGame; page: number; label?: string }) {
  return (
    <div className="share-pdf-head">
      <div>
        <span className="share-pdf-brand">{PRODUCT_NAME}</span>
        <Pips />
      </div>
      <div className="share-pdf-head-right">
        <span>{label}</span>
        <b>{game.startedAt ? formatDate(game.startedAt) : ''}</b>
        <span>Page {page}</span>
      </div>
    </div>
  );
}

function Footer() {
  return (
    <div className="share-pdf-foot">
      <Pips />
      <span className="share-pdf-brand">{PRODUCT_NAME}</span>
      <i className="share-pdf-foot-line" />
      <span className="share-pdf-domain">{PRODUCT_DOMAIN}</span>
    </div>
  );
}

function LifeChart({ life }: { life: PdfPreviewLife[] }) {
  const start = life[0] ? Math.max(life[0].you, life[0].them) : 20;
  const points = life.length ? life : [{ turn: 0, you: start, them: start }];
  const lastTurn = Math.max(1, ...points.map((p) => p.turn));
  const values = points.flatMap((p) => [p.you, p.them]);
  const top = Math.max(start, ...values);
  const bottom = Math.min(0, ...values);
  const x = (turn: number) => (turn / lastTurn) * 100;
  const y = (value: number) => 4 + ((top - value) / Math.max(1, top - bottom)) * 52;
  // Life holds until it changes: steps, as the report draws them.
  const steps = (pick: (p: PdfPreviewLife) => number) =>
    points
      .map((p, i) => {
        const here = `${x(p.turn).toFixed(1)},${y(pick(p)).toFixed(1)}`;
        return i === 0 ? here : `${x(p.turn).toFixed(1)},${y(pick(points[i - 1])).toFixed(1)} ${here}`;
      })
      .join(' ');
  return (
    <svg className="share-pdf-chart" viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <line key={i} x1="0" x2="100" y1={4 + i * 17.3} y2={4 + i * 17.3} className="share-pdf-grid" />
      ))}
      <polyline points={steps((p) => p.them)} className="share-pdf-line-them" />
      <polyline points={steps((p) => p.you)} className="share-pdf-line-you" />
    </svg>
  );
}

const TONES = new Set(['good', 'mistake', 'unlucky', 'unclear']);

/** The AI Coach page: the verdict card, the question, the moments and the takeaways, as the report lays them out. */
function ReviewSheet({ game, review, page }: { game: ShareGame; review: PdfPreviewReview; page: number }) {
  // The page holds about four moment cards; the drawing shows at most that many.
  const moments = review.moments.slice(0, 4);
  return (
    <div className="share-pdf-page">
      <Header game={game} page={page} />
      <span className="share-pdf-heading">AI Coach</span>
      <span className="share-pdf-ai-line">
        <b>AI</b>
        <i style={{ width: '46%' }} />
      </span>
      {review.plain ? (
        <>
          {review.question ? (
            <div className="share-pdf-box share-pdf-asked">
              <i style={{ width: '60%' }} />
            </div>
          ) : null}
          <div className="share-pdf-verdict share-pdf-plain">
            {[92, 86, 95, 64, 0, 90, 78, 88, 52].map((width, i) =>
              width ? <i key={i} style={{ width: `${width}%` }} /> : <span key={i} className="share-pdf-gap" />,
            )}
          </div>
        </>
      ) : (
        <>
          <div className="share-pdf-verdict">
            <i style={{ width: '94%' }} />
            <i style={{ width: '70%' }} />
            <small>
              <u />
              <i style={{ width: '22%' }} />
            </small>
          </div>
          {review.question ? (
            <div className="share-pdf-box share-pdf-asked">
              <i style={{ width: '58%' }} />
              <i style={{ width: '88%' }} />
            </div>
          ) : null}
          {moments.length ? (
            <div className="share-pdf-moments">
              {moments.map((moment, i) => (
                <span key={i} className={`share-pdf-moment share-pdf-tone-${TONES.has(moment.assessment) ? moment.assessment : 'unclear'}`}>
                  <b>T{moment.turn}</b>
                  <span>
                    <i style={{ width: bar(i + 2, 35, 30) }} />
                    <i style={{ width: bar(i + 5, 70, 25) }} />
                  </span>
                  <em />
                </span>
              ))}
            </div>
          ) : null}
        </>
      )}
      <div className={`share-pdf-split${!review.plain && review.takeaways ? '' : ' share-pdf-split-one'} share-pdf-review-boxes`}>
        {!review.plain && review.takeaways ? (
          <div className="share-pdf-box share-pdf-takeaways">
            {Array.from({ length: Math.min(3, review.takeaways) }, (_, i) => (
              <span key={i}>
                <b />
                <i style={{ width: bar(i + 4, 55, 35) }} />
              </span>
            ))}
          </div>
        ) : null}
        <div className="share-pdf-box">
          <i style={{ width: '84%' }} />
          <i style={{ width: '62%' }} />
        </div>
      </div>
      <Footer />
    </div>
  );
}

type Tone = 'win' | 'loss' | 'other';

function toneOf(outcome: string | null | undefined): Tone {
  return outcome === 'win' ? 'win' : outcome === 'loss' ? 'loss' : 'other';
}

interface MatchNames {
  yourDeck: string;
  opponent: string;
  theirDeck: string | null;
  format: string;
}

/** The match summary page: the score, both decks, then a card per game. */
function MatchSheet({ game, match, names }: { game: ShareGame; match: PdfPreviewMatch; names: MatchNames }) {
  const tone = toneOf(match.result.result);
  const word = match.result.result ? `Match ${{ win: 'won', loss: 'lost', draw: 'drawn' }[match.result.result]}` : 'Game score';
  return (
    <div className="share-pdf-page">
      <Header game={game} page={1} label="Match report" />
      <div className="share-pdf-result">
        <span className={`share-pdf-badge share-pdf-badge-${tone} share-pdf-badge-score`}>
          <b>{match.result.score}</b>
          <small>{word}</small>
        </span>
        <div className="share-pdf-title">
          <b>{names.yourDeck}</b>
          <span>
            <em>vs</em> {names.opponent}
            {names.theirDeck ? ` · ${names.theirDeck}` : ''}
          </span>
          <span className="share-pdf-chips">
            <i className="share-pdf-chip-plain">{names.format}</i>
            <i className="share-pdf-chip-plain">{match.games.length} games</i>
          </span>
        </div>
      </div>
      <span className="share-pdf-label">Games</span>
      <div className="share-pdf-match-games" style={{ gridTemplateColumns: `repeat(${match.games.length}, minmax(0, 1fr))` }}>
        {match.games.map((entry) => (
          <span key={entry.number} className={`share-pdf-match-game share-pdf-match-${toneOf(entry.outcome)}`}>
            <small>Game {entry.number}</small>
            <b>{matchGameWord(entry.outcome)}</b>
            <i style={{ width: bar(entry.number + 2, 45, 40) }} />
            <i style={{ width: bar(entry.number + 6, 60, 30) }} />
          </span>
        ))}
      </div>
      <div className="share-pdf-notes share-pdf-match-contents">
        <i style={{ width: '88%' }} />
        <i style={{ width: '52%' }} />
      </div>
      <Footer />
    </div>
  );
}

/** A game's page 1 on top of the rest of its pages. */
function GameStack({ theme, game, entry, names, page }: { theme: 'light' | 'dark'; game: ShareGame; entry: PdfPreviewMatchGame; names: MatchNames; page: number }) {
  const tone = toneOf(entry.outcome);
  const pages = 1 + (entry.review ? 1 : 0) + (entry.turns ? 1 : 0);
  return (
    <div className={`share-pdf-page share-pdf-stack-${Math.min(3, pages)}`}>
      {theme === 'dark' ? <span className="share-pdf-hero" aria-hidden="true" /> : null}
      <Header game={game} page={page} label="Match report" />
      <div className="share-pdf-result">
        <span className={`share-pdf-badge share-pdf-badge-${tone}`}>
          <b>{{ win: 'Win', loss: 'Loss', other: entry.outcome === 'draw' ? 'Draw' : '—' }[tone]}</b>
          <small>Game {entry.number}</small>
        </span>
        <div className="share-pdf-title">
          <b>{names.yourDeck}</b>
          <span>
            <em>vs</em> {names.opponent}
          </span>
        </div>
      </div>
      <div className="share-pdf-hand">
        {Array.from({ length: 7 }, (_, i) => (
          <i key={i} className={`share-pdf-card-${(i + entry.number) % 3 === 0 ? 'land' : (i + entry.number) % 3 === 1 ? 'spell' : 'creature'}`} />
        ))}
      </div>
      <div className="share-pdf-split">
        <div className="share-pdf-box">
          <span className="share-pdf-label">Life totals by turn</span>
          <i className="share-pdf-chart-stand-in" />
        </div>
        <div className="share-pdf-box share-pdf-stats">
          {Array.from({ length: 5 }, (_, i) => (
            <span key={i} className="share-pdf-stat">
              <i style={{ width: bar(i + entry.number) }} />
              <b />
              <b />
            </span>
          ))}
        </div>
      </div>
      <Footer />
    </div>
  );
}

export function SharePdfPreview({
  theme,
  colors = 'standard',
  game,
  facts,
  hideName,
  review = null,
  match = null,
}: {
  theme: 'light' | 'dark';
  /** The PDF's Colors choice: wins in blue with `colorblind`. */
  colors?: ReportPalette;
  game: ShareGame;
  facts: PdfPreviewFacts;
  hideName: boolean;
  /** The saved AI Coach answer's page, when the report will have it. */
  review?: PdfPreviewReview | null;
  /** Whole match: the summary page, then each game's pages stacked. */
  match?: PdfPreviewMatch | null;
}) {
  const tone = game.outcome === 'win' ? 'win' : game.outcome === 'loss' ? 'loss' : 'other';
  const word = { win: 'Win', loss: 'Loss', draw: 'Draw', unknown: 'Unknown' }[game.outcome];
  const reason =
    game.outcome === 'unknown' ? 'Result not recorded' : (endReason(game.outcomeReason, game.outcome)?.text ?? null);
  const format = [formatInfo(game.formatLabel).short, game.matchGame].filter(Boolean).join(' · ');
  const side = sideText(game);
  const opponent = hideName ? 'Opponent' : (game.opponentName ?? 'Opponent');
  const shownDeck = shownOpponentDeck(game.theirDeck, game.theirColors, game.opponentName, hideName);
  const theirDeck = shownDeck ? cleanDeckName(shownDeck) : null;
  const pages = 1 + (review ? 1 : 0) + (facts.hasTurns ? 1 : 0);
  const length = [
    game.durationSeconds ? `${Math.max(1, Math.round(game.durationSeconds / 60))} min` : null,
    game.turns ? `${game.turns} turns` : null,
  ].filter(Boolean);
  const rows = Math.max(1, Math.min(14, facts.turnRows ?? 10));
  const lifeAt = new Map(facts.life.map((p) => [p.turn, p]));
  const life = (n: number | null) => (n === null ? '—' : num(n));
  if (match) {
    const names: MatchNames = { yourDeck: cleanDeckName(game.yourDeck) || 'Unknown deck', opponent, theirDeck, format: formatInfo(game.formatLabel).short };
    // Each game's first page number: the summary is page 1.
    const sizes = match.games.map((entry) => 1 + (entry.review ? 1 : 0) + (entry.turns ? 1 : 0));
    const starts = sizes.map((_, index) => (match.coach ? 3 : 2) + sizes.slice(0, index).reduce((sum, size) => sum + size, 0));
    return (
      <div
        className={`share-pdf-pages share-pdf-${theme} share-pdf-match share-pdf-cols-${match.games.length + 1}`}
        style={palette(theme, colors)}
        aria-label={`Preview of the ${theme} match report`}
        role="img"
      >
        <figure>
          <div className="share-pdf-sheet">
            <MatchSheet game={game} match={match} names={names} />
          </div>
          <figcaption>Summary{match.coach ? ' · AI Coach' : ''}</figcaption>
        </figure>
        {match.games.map((entry, index) => (
          <figure key={entry.number}>
            <div className="share-pdf-sheet">
              <GameStack theme={theme} game={game} entry={entry} names={names} page={starts[index]} />
            </div>
            <figcaption>
              Game {entry.number}
              {entry.review ? ' · AI Coach' : ''}
            </figcaption>
          </figure>
        ))}
      </div>
    );
  }
  const ending = (
    <div className={`share-pdf-final share-pdf-final-${tone}`}>
      <b>{{ win: 'Victory', loss: 'Defeat', draw: 'Draw', unknown: 'Game over' }[game.outcome]}</b>
      <i style={{ width: '34%' }} />
      <span>
        {life(game.yourLife)} – {life(game.theirLife)}
      </span>
    </div>
  );
  return (
    <div
      className={`share-pdf-pages share-pdf-${theme}${pages === 1 ? ' share-pdf-one' : pages === 3 ? ' share-pdf-three' : ''}`}
      style={palette(theme, colors)}
      aria-label={`Preview of the ${theme} report`}
      role="img"
    >
      <figure>
        <div className="share-pdf-sheet">
          <div className="share-pdf-page">
            {theme === 'dark' ? <span className="share-pdf-hero" aria-hidden="true" /> : null}
            <Header game={game} page={1} />
            <div className="share-pdf-result">
              <span className={`share-pdf-badge share-pdf-badge-${tone}`}>
                <b>{word}</b>
                {reason ? <small>{reason}</small> : null}
              </span>
              <div className="share-pdf-title">
                <b>{cleanDeckName(game.yourDeck) || 'Unknown deck'}</b>
                <span>
                  <em>vs</em> {opponent}
                  {theirDeck ? ` · ${theirDeck}` : ''}
                </span>
                <span className="share-pdf-chips">
                  <i className="share-pdf-chip-plain">{format}</i>
                  {side ? <i className={game.wentFirst ? 'share-pdf-side-play' : 'share-pdf-side-draw'}>{side[0].toUpperCase() + side.slice(1)}</i> : null}
                  {length.length ? <i className="share-pdf-chip-plain">{length.join(' · ')}</i> : null}
                </span>
              </div>
            </div>
            {facts.hand.length ? (
              <>
                <span className="share-pdf-label">Opening hand</span>
                <div className="share-pdf-hand">
                  {facts.hand.slice(0, 7).map((kind, i) => (
                    <i key={i} className={`share-pdf-card-${kind}`} />
                  ))}
                </div>
              </>
            ) : null}
            <div className={`share-pdf-split${facts.hasTurns ? '' : ' share-pdf-split-one'}`}>
              {facts.hasTurns ? (
                <div className="share-pdf-box">
                  <span className="share-pdf-label">Life totals by turn</span>
                  <LifeChart life={facts.life} />
                </div>
              ) : null}
              <div className="share-pdf-box share-pdf-stats">
                <span className="share-pdf-label share-pdf-label-gold">This game</span>
                {Array.from({ length: 7 }, (_, i) => (
                  <span key={i} className="share-pdf-stat">
                    <i style={{ width: bar(i + 1) }} />
                    <b />
                    <b />
                  </span>
                ))}
              </div>
            </div>
            {facts.hasDraws ? (
              <div className="share-pdf-tiles">
                {[0, 1, 2, 3].map((i) => (
                  <span key={i}>
                    <i style={{ width: bar(i + 3, 40, 40) }} />
                    <b />
                  </span>
                ))}
              </div>
            ) : null}
            {game.note ? (
              <div className="share-pdf-notes">
                <span className="share-pdf-label">Notes</span>
                <i style={{ width: '92%' }} />
                <i style={{ width: '64%' }} />
              </div>
            ) : null}
            {facts.hasTurns ? null : ending}
            {facts.logRunsPast ? (
              <span className="share-pdf-turn-note">Turn by turn is not available for this game.</span>
            ) : null}
            <Footer />
          </div>
        </div>
        <figcaption>Page 1</figcaption>
      </figure>
      {review ? (
        <figure className="share-pdf-review-figure">
          <div className="share-pdf-sheet">
            <ReviewSheet game={game} review={review} page={2} />
          </div>
          <figcaption>AI Coach</figcaption>
        </figure>
      ) : null}
      {facts.hasTurns ? (
        <figure>
          <div className="share-pdf-sheet">
            <div className="share-pdf-page">
              <Header game={game} page={review ? 3 : 2} />
              <span className="share-pdf-heading">Turn by Turn</span>
              <div className="share-pdf-turns">
                <span className="share-pdf-turn share-pdf-turn-head">
                  <b>Turn</b>
                  <em className="share-pdf-you">You</em>
                  <em className="share-pdf-them">{opponent}</em>
                  <em>Life</em>
                </span>
                {Array.from({ length: rows }, (_, i) => {
                  const turn = i + 1;
                  const point = lifeAt.get(turn);
                  const mine = game.wentFirst === null ? i % 2 === 0 : game.wentFirst === (i % 2 === 0);
                  return (
                    <span key={turn} className={`share-pdf-turn ${mine ? 'share-pdf-turn-you' : 'share-pdf-turn-them'}`}>
                      <b>{turn}</b>
                      <span className="share-pdf-cell">{mine ? <i style={{ width: bar(turn, 30, 55) }} /> : null}</span>
                      <span className="share-pdf-cell">{mine ? null : <i style={{ width: bar(turn + 3, 30, 55) }} />}</span>
                      <em>{point ? `${num(point.you)} · ${num(point.them)}` : ''}</em>
                    </span>
                  );
                })}
              </div>
              {ending}
              {facts.logStopsAt ? <span className="share-pdf-turn-note">The log for this game stops at turn {facts.logStopsAt}.</span> : null}
              <Footer />
            </div>
          </div>
          <figcaption>Turn by turn</figcaption>
        </figure>
      ) : null}
    </div>
  );
}

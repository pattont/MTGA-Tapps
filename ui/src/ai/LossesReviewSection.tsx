import { useMemo, useState, type ReactNode } from 'react';
import type { AiLossesReply, AiLossesReview } from '../api';
import { ColorPips } from '../components/ColorPips';
import { DeckModal } from '../components/DeckModal';
import { Section } from '../components/Section';
import { formatDate, formatDateTime } from '../format';
import { gameRouteHash } from '../routes';
import type { LossesTarget } from './aiApi';
import { SpendingPause } from './CostLine';
import { JobProgress } from './JobProgress';
import {
  DEFAULT_LOSSES,
  KIND_LABELS,
  LOSS_COUNTS,
  MIN_LOSSES,
  cardTone,
  chartTop,
  chipEnding,
  chipOpponent,
  firstLitPattern,
  landBar,
  lossCards,
  lossesCostText,
  lossesTitle,
  lookAgainText,
  patternGames,
  savedScopeText,
  type LossCard,
  type LossCount,
  type LossesOpponent,
} from './lossesReview';
import { SETTINGS_AI_HASH } from './ProviderMissing';
import { actualCostText, answeredBy, formatClock } from './secondOpinion';
import { useLossesReview, type LossesReview } from './useLossesReview';

const LEAVE_NOTE = 'You can leave this page. The answer is saved with this deck when it arrives.';
const LIMITS =
  'Coach reads short summaries and may see your kept cards. The opponent’s hidden hand and future draws are unknown. Check the linked games before changing how you play.';

function isLossCount(value: number): value is LossCount {
  return (LOSS_COUNTS as readonly number[]).includes(value);
}

/** One loss in the strip: its letter, the opponent deck, play or draw, the end, and lands seen against expected. */
function LossChip({ card, tone, returnHash }: { card: LossCard; tone: string; returnHash?: string }) {
  const game = card.game;
  const bar = landBar(game);
  const opponent = chipOpponent(game);
  const title = game
    ? `${card.letter}: ${game.started_at ? formatDate(game.started_at) : ''}${game.format_label ? ` · ${game.format_label}` : ''}${
        opponent.commander ? ` · vs ${opponent.text} (commander)${opponent.deck ? `, deck ${opponent.deck}` : ''}` : ''
      }`
    : `${card.letter}: no longer in this database`;
  return (
    <a
      className={`lr-chip${tone ? ` lr-chip-${tone}` : ''}`}
      data-letter={card.letter}
      href={gameRouteHash(card.gameId, returnHash)}
      title={title}
    >
      <span className="lr-chip-top">
        <span className="lr-letter">{card.letter}</span>
        {game ? <ColorPips colors={game.colors} size={12} /> : null}
      </span>
      <span className="lr-chip-opp">{opponent.text}</span>
      {game ? (
        <>
          <span className="lr-chip-top">
            {game.went_first === null ? (
              <span />
            ) : (
              <span className={game.went_first ? 'lr-pd lr-pd-play' : 'lr-pd lr-pd-draw'}>
                {game.went_first ? 'Play' : 'Draw'}
              </span>
            )}
            <span className="lr-life" title="Life at the end: you–opponent">
              {game.player_life ?? '?'}–{game.opponent_life ?? '?'}
            </span>
          </span>
          <span className="lr-chip-end">{chipEnding(game)}</span>
          {bar ? (
            <span
              className="lr-landbar"
              title={`Lands seen ${bar.seen} of ${bar.total}, expected ${bar.expected.toFixed(1)}`}
            >
              <i style={{ width: `${bar.seenPct}%` }} />
              <u style={{ left: `calc(${bar.expectedPct}% - 1px)` }} />
            </span>
          ) : null}
        </>
      ) : null}
    </a>
  );
}

/** Lands seen (bars) against expected (marks) in each loss, by letter. */
function LandChart({ cards }: { cards: LossCard[] }) {
  const width = 300;
  const height = 150;
  const left = 22;
  const bottom = 18;
  const topPad = 16;
  const max = chartTop(cards);
  const step = (width - left - 6) / Math.max(1, cards.length);
  const y = (value: number) => topPad + (1 - value / max) * (height - topPad - bottom);
  const ticks = [0, max / 2, max];
  return (
    <svg
      aria-label="Lands seen against expected in each loss"
      className="lr-chart"
      role="img"
      viewBox={`0 0 ${width} ${height}`}
    >
      <text className="lr-chart-caption" x={left} y={10}>
        Lands seen (bar) vs expected (line), per game
      </text>
      {ticks.map((tick) => (
        <g key={tick}>
          <line className="lr-chart-grid" x1={left} x2={width - 4} y1={y(tick)} y2={y(tick)} />
          <text className="lr-chart-axis" x={2} y={y(tick) + 3}>
            {tick}
          </text>
        </g>
      ))}
      {cards.map((card, index) => {
        const bar = landBar(card.game);
        const x0 = left + index * step + Math.min(4, step * 0.15);
        const barWidth = Math.max(2, step - 2 * Math.min(4, step * 0.15));
        return (
          <g key={card.letter}>
            {bar ? (
              <>
                <rect
                  className="lr-chart-bar"
                  height={y(0) - y(bar.seen)}
                  rx={2}
                  width={barWidth}
                  x={x0}
                  y={y(bar.seen)}
                >
                  <title>{`${card.letter}: ${bar.seen} lands seen, ${bar.expected.toFixed(1)} expected`}</title>
                </rect>
                <line
                  className="lr-chart-mark"
                  x1={x0 - 2}
                  x2={x0 + barWidth + 2}
                  y1={y(bar.expected)}
                  y2={y(bar.expected)}
                />
              </>
            ) : null}
            <text className="lr-chart-letter" textAnchor="middle" x={x0 + barWidth / 2} y={height - 5}>
              {card.letter}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Answer({
  deckPage,
  review,
  reply,
  cards,
  returnHash,
}: {
  deckPage: boolean;
  review: AiLossesReview;
  reply: AiLossesReply;
  cards: LossCard[];
  returnHash?: string;
}) {
  const games = useMemo(() => patternGames(reply), [reply]);
  const [lit, setLit] = useState<number | null>(() => firstLitPattern(reply));
  const litLetters = lit === null ? null : (games[lit] ?? null);
  const metrics = review.scope?.metrics;
  const strip = (
    <div className="lr-strip" style={{ ['--lr-cols' as string]: Math.min(10, Math.max(1, cards.length)) }}>
      {cards.map((card) => (
        <LossChip key={card.letter} card={card} returnHash={returnHash} tone={cardTone(litLetters, card.letter)} />
      ))}
    </div>
  );
  const comparisons = metrics && (
    <div>
      <h4 className="lr-comparison-title">Compared with recent wins</h4>
      <div className="lr-comparison">
        {Object.entries(metrics).map(([key, m]) => (
          <span key={key}>
            <b>{m.label}</b>
            {m.loss.join('/')} losses · {m.win[1] ? m.win.join('/') + ' wins' : 'No win data'}
          </span>
        ))}
      </div>
      <p className="so-fine">
        Counts use games with recorded evidence for each measure.{' '}
        {review.scope?.excluded?.length
          ? 'Quick or incomplete losses excluded from patterns: ' + review.scope.excluded.join(', ')
          : ''}
      </p>
    </div>
  );
  const steps = reply.next_steps.length ? (
    <>
      <span className="so-label">{deckPage ? 'What to try next' : 'Next steps'}</span>
      <ol className="so-takeaways">
        {reply.next_steps.map((step, index) => (
          <li key={index}>
            <span>{step}</span>
          </li>
        ))}
      </ol>
    </>
  ) : null;
  const evidence = (
    <>
      <div className="lr-luck">
        <div className="lr-luck-text">
          <span className="so-label lr-luck-label">Luck · draws and mana</span>
          <p>{reply.luck_note ?? 'The review did not cover draws or mana.'}</p>
          {!deckPage && steps}
        </div>
        <LandChart cards={cards} />
      </div>
      <p className="so-opinion-note lr-note">
        {LIMITS}
        {reply.dropped?.length ? ` Left out of this answer: ${reply.dropped.join('; ')}.` : ''}
      </p>
    </>
  );
  return (
    <>
      {!deckPage && strip}
      <div className="so-verdict lr-verdict">
        <div className="so-kicker">{deckPage ? 'Key findings' : 'The short version'}</div>
        <p className="so-verdict-text">{reply.summary || 'The model gave no short version.'}</p>
        <div className="so-verdict-meta">
          <span>
            {cards.length} losses · {reply.patterns.length} patterns
          </span>
          {!deckPage && (
            <span>
              An opinion from {review.model} ({review.provider_label}), from game summaries, not full logs
            </span>
          )}
        </div>
      </div>
      {!deckPage && comparisons}
      {reply.patterns.length ? (
        <div className="lr-patterns">
          {reply.patterns.map((pattern, index) => (
            <div
              className={lit === index ? 'lr-pattern lr-pattern-on' : 'lr-pattern'}
              data-pattern={index}
              key={index}
              tabIndex={0}
              onFocus={() => setLit(index)}
              onMouseEnter={() => setLit(index)}
            >
              <h4>
                {pattern.title || 'A pattern'}
                {pattern.kind ? <span className="lr-kind">{KIND_LABELS[pattern.kind] ?? pattern.kind}</span> : null}
              </h4>
              <div className="lr-pattern-games">
                {games[index].length ? (
                  games[index].map((letter) => {
                    const card = cards.find((c) => c.letter === letter);
                    return card?.game ? (
                      <a
                        href={gameRouteHash(card.gameId, returnHash)}
                        key={letter}
                        aria-label={'Review loss ' + letter}
                      >
                        <b>{letter}</b>
                      </a>
                    ) : (
                      <b key={letter}>{letter}</b>
                    );
                  })
                ) : (
                  <span className="so-fine">No games singled out</span>
                )}
              </div>
              {pattern.metric && metrics?.[pattern.metric] && (
                <p className="so-fine">
                  {metrics[pattern.metric].label} · {metrics[pattern.metric].loss.join('/')} losses ·{' '}
                  {metrics[pattern.metric].win[1] ? metrics[pattern.metric].win.join('/') + ' wins' : 'No win data'}
                </p>
              )}
              {pattern.explanation ? <p>{pattern.explanation}</p> : null}
              {pattern.advice ? (
                <p className="lr-advice">
                  <b>Try:</b> {pattern.advice}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {deckPage ? (
        <>
          {steps && <div className="lr-next">{steps}</div>}
          <details className="lr-details">
            <summary>Games reviewed ({cards.length})</summary>
            {strip}
          </details>
          <details className="lr-details">
            <summary>Draws, comparisons and review limits</summary>
            {comparisons}
            {evidence}
          </details>
        </>
      ) : (
        evidence
      )}
    </>
  );
}

function Controls({
  children,
  deckPage,
  ai,
  n,
  onN,
  options,
  choice,
  onChoice,
  saved,
}: {
  children?: ReactNode;
  deckPage: boolean;
  ai: LossesReview;
  n: LossCount;
  onN: (value: LossCount) => void;
  options: readonly LossesOpponent[] | undefined;
  choice: string;
  onChoice: (value: string) => void;
  saved: boolean;
}) {
  if (ai.job) return null;
  const ask = deckPage ? 'Analyze losses' : '✦ Ask the AI Coach';
  const repeat = deckPage ? 'Analyze again' : 'Look again';
  const blocked =
    !ai.estimate || !ai.estimate.provider_ready || !ai.estimate.fits || Boolean(ai.estimate.spending_pause);
  return (
    <div className="lr-controls">
      <label className="lr-select">
        <span className="so-visually-hidden">How many losses</span>
        <select value={n} onChange={(event) => onN(Number(event.target.value) as LossCount)}>
          {LOSS_COUNTS.map((count) => (
            <option key={count} value={count}>
              Last {count} losses
            </option>
          ))}
        </select>
      </label>
      {options && options.length ? (
        <label className="lr-select">
          <span className="so-visually-hidden">Against</span>
          <select value={choice} onChange={(event) => onChoice(event.target.value)}>
            <option value="">{deckPage ? 'All opponents' : 'Every opponent'}</option>
            {options.map((option) => (
              <option key={`${option.kind}:${option.value}`} value={`${option.kind}:${option.value}`}>
                {option.value}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {children}
      {ai.providerReady ? (
        <button
          className={saved ? 'so-button so-button-ai so-button-small' : 'so-button so-button-ai'}
          disabled={ai.starting || blocked}
          type="button"
          onClick={ai.start}
        >
          {ai.starting ? 'Starting…' : ai.failure ? 'Try again' : saved ? repeat : ask}
        </button>
      ) : null}
    </div>
  );
}

function CostText({ ai, saved, deckPage }: { ai: LossesReview; saved: boolean; deckPage: boolean }) {
  if (!ai.providerReady) {
    return (
      <>
        Needs an AI provider: your own key (OpenAI, Anthropic, Google, xAI) or a model on this computer.
        {ai.providerMissing ? ` No ${ai.providerMissing} is set yet.` : ''} Set one up in{' '}
        <a href={SETTINGS_AI_HASH}>Settings → AI</a>.
      </>
    );
  }
  if (ai.estimateError)
    return (
      <>
        {ai.estimateError}{' '}
        <button type="button" className="so-link" onClick={ai.refresh}>
          Refresh estimate
        </button>
      </>
    );
  if (!ai.estimate) return <span aria-busy="true">Working out the size and cost…</span>;
  if (ai.estimate.spending_pause) return <SpendingPause message={ai.estimate.spending_pause} />;
  if (deckPage && ai.estimate.fits && ai.estimate.provider_ready) {
    const estimate = ai.estimate;
    const { money, detail } = lossesCostText(estimate);
    const count = estimate.losses?.losses_sent;
    const provider = estimate.provider_label ?? 'Your AI provider';
    return (
      <>
        <b>{money}</b>{' '}
        {estimate.local || !estimate.cost.priced ? (
          detail
        ) : (
          <>
            {provider}
            {estimate.model && ` (${estimate.model})`} receives{' '}
            {count === 1 ? 'one loss summary' : `${count ?? ''} loss summaries`} and win statistics
            {estimate.input_tokens ? ` (about ${estimate.input_tokens.toLocaleString()} tokens)` : ''}. Billed to your
            key.
          </>
        )}{' '}
        <button className="so-link" type="button" onClick={ai.showSent}>
          Preview data
        </button>
      </>
    );
  }
  if (saved && ai.estimate.fits) {
    return (
      <>
        Looking again: <b>{lookAgainText(ai.estimate)}</b>.{' '}
        <button className="so-link" type="button" onClick={ai.showSent}>
          What is sent
        </button>
      </>
    );
  }
  if (!ai.estimate.fits) {
    return (
      <>
        <b>Too long for this model.</b> Even cut down, it is about {ai.estimate.input_tokens.toLocaleString()} tokens
        {ai.estimate.local ? `; your local model is set to ${ai.estimate.context_tokens.toLocaleString()}` : ''}. Pick
        fewer losses, or raise the context size in Settings → AI provider if your model allows it.
      </>
    );
  }
  const { money, detail } = lossesCostText(ai.estimate);
  return (
    <>
      <b>{money}</b>
      {detail} Check personal details in the preview.{' '}
      <button className="so-link" type="button" onClick={ai.showSent}>
        What is sent
      </button>
    </>
  );
}

/**
 * The AI Coach on the newest losses with one deck, read together: on the
 * deck page (every opponent, or one opponent deck picked here) and on a
 * matchup page's Overview tab (that opponent deck, for the deck in `deck=`).
 * Not rendered while Settings → AI or Losses review is off, or with fewer
 * than three losses.
 */
export function LossesReviewSection({
  filters,
  id,
  deck,
  group,
  opponentDeck,
  opponentOptions,
  returnHash,
}: {
  filters?: import('../api').CoachFilters;
  id: string;
  deck: string;
  /** The matchup page's opponent: an archetype group by its name... */
  group?: string;
  /** ...or an exact opponent deck name. */
  opponentDeck?: string;
  /** The deck page's choices besides Every opponent. */
  opponentOptions?: readonly LossesOpponent[];
  /** The page a loss card's game page comes back to. */
  returnHash?: string;
}) {
  const [choice, setChoice] = useState('');
  const [picked, setPicked] = useState<LossCount | null>(null);
  const pickedOpponent = opponentOptions?.find((option) => `${option.kind}:${option.value}` === choice) ?? null;
  const chosen = pickedOpponent ? choice : '';
  const deckPage = id === 'deck-losses-review';
  const fixed = group ?? opponentDeck ?? null;
  const target = useMemo<LossesTarget>(() => {
    if (group) return { deck, group };
    if (opponentDeck) return { deck, opponent_deck: opponentDeck };
    if (pickedOpponent)
      return pickedOpponent.kind === 'group'
        ? { deck, group: pickedOpponent.value }
        : { deck, opponent_deck: pickedOpponent.value };
    return { deck };
  }, [deck, group, opponentDeck, pickedOpponent]);
  // Until the player picks, the number the saved review read (else 10).
  const [n, setN] = useState<LossCount>(DEFAULT_LOSSES);
  const [scope, setScope] = useState('all');
  const [notes, setNotes] = useState(false);
  const page = { days: filters?.days, format: filters?.format, since: filters?.since, until: filters?.until };
  const ai = useLossesReview(
    { ...target, include_notes: notes, filters: scope === 'latest' ? { latest: true } : scope === 'page' ? page : {} },
    n,
  );
  const savedN = ai.shown?.scope?.n;
  const effective: LossCount = picked ?? (savedN && isLossCount(savedN) ? savedN : DEFAULT_LOSSES);
  if (effective !== n) setN(effective);

  if (!ai.enabled || !ai.loaded || ai.lossCount < MIN_LOSSES) return null;

  const shown = ai.shown;
  const running = ai.job !== null;
  const reply = shown?.status === 'structured' ? shown.reply : null;
  const cards = shown ? lossCards(shown.scope, ai.lossGames) : [];
  const cost = shown ? actualCostText(shown) : null;
  const by = shown ? answeredBy(shown) : null;
  const opponent = fixed ?? pickedOpponent?.value ?? null;
  // The heading says AI Coach, so no separate AI tag beside it.
  const badge = (
    <>
      {shown && !running ? (
        <>
          {shown.status === 'plain' ? <span className="so-plain-tag">Plain text</span> : null}
          <span className="so-saved">
            <span>
              Saved {formatDateTime(shown.created_at)}
              {by ? ` · ${by}` : ''}
              {cost ? ` · ${cost}` : ''}
            </span>
          </span>
        </>
      ) : null}
    </>
  );
  const reviewOptions = (
    <>
      <label className="lr-select">
        {deckPage ? 'Review period' : 'Next review'}{' '}
        <select value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="all">All history</option>
          <option value="latest">Latest registered main deck</option>
          {Object.values(page).some(Boolean) && <option value="page">Page dates and format</option>}
        </select>
      </label>
      <label>
        <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} /> Include notes and reasons
      </label>
    </>
  );
  const controls = (
    <Controls
      deckPage={deckPage}
      ai={ai}
      choice={chosen}
      n={n}
      options={fixed ? undefined : opponentOptions}
      saved={Boolean(shown)}
      onChoice={setChoice}
      onN={setPicked}
    >
      {deckPage && reviewOptions}
    </Controls>
  );
  const headingAction =
    running && ai.job ? (
      <span className="so-clock" aria-label="Waiting for">
        {formatClock(ai.job.elapsed)}
      </span>
    ) : shown && !deckPage ? (
      controls
    ) : undefined;

  const failure = ai.failure ? (
    <div className="so-error" role="alert">
      <b>{ai.failure.message}.</b> {ai.failure.hint ?? ''}
      {ai.failure.code === 'no_provider' ? (
        <>
          {' '}
          <a href={SETTINGS_AI_HASH}>Settings → AI</a>
        </>
      ) : null}
    </div>
  ) : null;

  let body;
  if (running && ai.job) {
    body = (
      <JobProgress
        cancelling={ai.cancelling}
        job={ai.job}
        leaveNote={LEAVE_NOTE}
        subject="your losses"
        onCancel={ai.cancel}
      />
    );
  } else if (shown) {
    const scopeText = savedScopeText(shown);
    const filter = shown.scope?.filters;
    const savedFilter = [
      filter?.format,
      filter?.days ? filter.days + ' days at review time' : '',
      filter?.since && 'From ' + filter.since,
      filter?.until && 'Through ' + filter.until,
    ]
      .filter(Boolean)
      .join(' · ');
    body = (
      <div className="lr-body">
        <p className="lr-desc" role="status">
          {shown.scope?.filters?.latest
            ? 'Latest registered main deck · '
            : Object.keys(shown.scope?.filters ?? {}).length
              ? savedFilter + ' · '
              : 'All history · '}
          {scopeText ? `${scopeText} ` : ''}
          {!deckPage && reply && reply.patterns.length ? 'Point at a pattern to light up its games. ' : ''}
          {(!deckPage || !ai.providerReady) && <CostText deckPage={deckPage} ai={ai} saved />}
        </p>
        {failure}
        {ai.notice ? (
          <p className="so-fine" role="status">
            {ai.notice}
          </p>
        ) : null}
        {reply ? (
          // A new answer starts with its own first pattern lit.
          <Answer
            deckPage={deckPage}
            key={shown.id}
            cards={cards}
            reply={reply}
            returnHash={returnHash}
            review={shown}
          />
        ) : (
          <div className="so-plain">
            <p className="so-fine">
              The model didn&apos;t answer in the format Tapps asked for, so here is what it wrote.
            </p>
            <div className="so-raw">{shown.text}</div>
          </div>
        )}
      </div>
    );
  } else {
    body = (
      <div className="so-ready lr-ready">
        {deckPage ? (
          !ai.providerReady && <p className="lr-intro">Connect an AI provider to review your recent losses.</p>
        ) : (
          <p className="lr-intro">
            Get an AI opinion on your last losses with {deck}
            {opponent ? ` against ${opponent}` : ''}, read together: what keeps going wrong, what was in your hands and
            what was luck. You have {ai.lossCount.toLocaleString()} {ai.lossCount === 1 ? 'loss' : 'losses'}
            {opponent ? ' against it' : ' with it'}.
            {ai.providerReady
              ? ''
              : ` It needs an AI provider: your own key (OpenAI, Anthropic, Google, xAI) or a model on this computer (Ollama, LM Studio).${
                  ai.providerMissing ? ` No ${ai.providerMissing} is set yet.` : ''
                }`}
          </p>
        )}
        {failure}
        {ai.estimate && ai.estimate.fits && ai.estimate.cut_level > 0 && ai.estimate.cut_text ? (
          <div className="so-notice" role="note">
            To fit{' '}
            {ai.estimate.local
              ? `your local model (${ai.estimate.context_tokens.toLocaleString()} tokens)`
              : 'the request'}
            , Tapps sends shorter summaries: {ai.estimate.cut_text.charAt(0).toLowerCase()}
            {ai.estimate.cut_text.slice(1)}.
          </div>
        ) : null}
        {!deckPage && ai.providerReady && (
          <>
            <p className="so-cost-line" role="status">
              <CostText deckPage={false} ai={ai} saved={false} />
            </p>
            {controls}
          </>
        )}
        {!ai.providerReady ? (
          <div className="so-row">
            <a className="so-button" href={SETTINGS_AI_HASH}>
              Set up in Settings → AI
            </a>
            {!deckPage && <span className="so-fine">Don&apos;t want AI? Turn it off there.</span>}
          </div>
        ) : null}
        {ai.notice ? (
          <p className="so-fine" role="status">
            {ai.notice}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <Section badge={badge} headingAction={headingAction} id={id} title={deckPage ? 'AI Coach' : lossesTitle(opponent)}>
      <div className="lr-wrap">
        {ai.providerReady && !running && (
          <>
            {deckPage && !shown && (
              <p className="lr-intro">Find patterns in your recent losses and get suggestions for your next game.</p>
            )}
            <div className="coach-options">
              {deckPage && controls}
              {!deckPage && reviewOptions}
              {!deckPage && ai.estimate?.losses && (
                <span>
                  {ai.estimate.losses.losses_sent} of {ai.estimate.losses.losses_total} losses · recent wins as
                  aggregate counts
                </span>
              )}
            </div>
            {deckPage && (
              <p className="so-cost-line" role="status">
                <CostText deckPage ai={ai} saved={Boolean(shown)} />
              </p>
            )}
          </>
        )}
        {body}
      </div>
      {ai.sent ? (
        <DeckModal
          busy={false}
          className="so-sent-dialog"
          returnFocus={null}
          subtitle={
            <span className="so-fine">
              Exactly this text goes to {ai.estimate?.provider_label ?? 'your AI provider'}: a short summary of each
              loss, with you and your opponents as &quot;You&quot; and &quot;Opponent&quot;. Check for other personal
              details before sending.
            </span>
          }
          title="What is sent"
          wide
          onClose={ai.closeSent}
        >
          {ai.sent === 'loading' ? (
            <p role="status">Loading…</p>
          ) : 'error' in ai.sent ? (
            <p className="so-error" role="alert">
              {ai.sent.error}
            </p>
          ) : (
            <pre className="so-sent-text">{ai.sent.text}</pre>
          )}
        </DeckModal>
      ) : null}
    </Section>
  );
}

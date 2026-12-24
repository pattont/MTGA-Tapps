import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Fragment, useId, useState } from 'react';
import { COMMANDER_JOIN, commanderList, frontFace, opponentName } from '../commanderNames';
import { CardLink } from '../components/CardLink';
import { ColorPips } from '../components/ColorPips';
import { ReasonChips } from './ReasonChips';
import { reasonSettingsHash } from './reasonSettings';
import type { ReviewCount, ReviewData, SideRate, WinSideRate, YouSaidRow } from './reviewApi';
import {
  beforeText,
  deltaOf,
  gamesWord,
  isWins,
  lossesSaw,
  nothingPicked,
  offeredChips,
  shortDate,
  sideText,
  shownWeeks,
  sidesBeforeText,
  trackerRows,
  weekTitles,
  winSideText,
  winSidesBeforeText,
  winTrackerRows,
  winsSaw,
  type LossFilter,
  type TrackerRow,
} from './reviewModel';

const REASONS_PER_PAGE = 10;

export interface WhatRepeatsActions {
  /** Pick a reason on a loss (or a win) with a note and none yet. */
  onNoteReason: (gameId: string, label: string) => Promise<void>;
}

/** The change against the period before: red more and green fewer on losses; on wins neither is good or bad. */
function DeltaText({ count, before, wins = false }: { count: number; before: number | null; wins?: boolean }) {
  const delta = deltaOf(count, before);
  const tone = wins && delta.tone !== 'none' ? 'same' : delta.tone;
  return <span className={`review-delta review-delta-${tone}`}>{delta.text}</span>;
}

/** One small bar per week, oldest on the left. */
function WeekBars({ data, counts: all }: { data: Pick<ReviewData, 'weeks'>; counts: readonly number[] }) {
  const { weeks, counts } = shownWeeks(data.weeks, all);
  const top = Math.max(1, ...counts);
  const titles = weekTitles(weeks, counts);
  return (
    <span aria-label={`By week: ${titles.join('; ')}`} className="review-spark" role="img">
      {counts.map((count, index) => (
        <i
          // Weeks are positional: the index is the week.
          key={index}
          className={count ? undefined : 'review-spark-zero'}
          style={{ height: count ? `${Math.max(18, (count / top) * 100)}%` : undefined }}
          title={titles[index]}
        />
      ))}
    </span>
  );
}

/** A clickable row: label and bar, the count, the change against before, the weeks. */
function CountRow({
  label,
  sub,
  row,
  top,
  data,
  pressed,
  onClick,
}: {
  label: string;
  sub?: string;
  row: ReviewCount;
  top: number;
  data: Pick<ReviewData, 'weeks' | 'period' | 'result'>;
  pressed: boolean;
  onClick: () => void;
}) {
  const delta = deltaOf(row.count, row.before);
  const before = beforeText(data.period);
  const wins = isWins(data);
  return (
    <button
      aria-label={`${label}: ${gamesWord(row.count, wins)}${delta.text && before ? `, ${delta.text === 'same' ? 'the same as' : `${delta.text} than`} ${before}` : ''}. Show these ${wins ? 'wins' : 'losses'}.`}
      aria-pressed={pressed}
      className="review-row"
      type="button"
      onClick={onClick}
    >
      <span className="review-row-label">
        <span>
          {label}
          {sub ? <small>{sub}</small> : null}
        </span>
        <span aria-hidden="true" className="review-bar">
          <i style={{ width: `${(row.count / Math.max(1, top)) * 100}%` }} />
        </span>
      </span>
      <span className="review-row-count">{row.count}</span>
      <DeltaText before={row.before} count={row.count} wins={wins} />
      {data.weeks.length > 1 ? <WeekBars counts={row.by_week} data={data} /> : null}
    </button>
  );
}

function ColumnHeads({ first, hasBefore, weeks, wins = false }: { first: string; hasBefore: boolean; weeks: boolean; wins?: boolean }) {
  return (
    <div aria-hidden="true" className="review-cols">
      <span>{first}</span>
      <span>{wins ? 'Wins' : 'Losses'}</span>
      <span>{hasBefore ? 'Before' : ''}</span>
      {weeks ? <span>By week</span> : null}
    </div>
  );
}

function EmptySaid({ data, actions }: { data: ReviewData; actions: WhatRepeatsActions }) {
  const id = useId().replace(/:/gu, '');
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(data.loss_games.map((loss) => [loss.game_id, loss]));
  return (
    <div className="review-empty-said">
      <p className="review-empty-message">
        <b>Nothing picked in {data.period.label} yet.</b> Pick a reason on a {isWins(data) ? 'win' : 'loss'} and it is
        counted here, next to what the tracker saw.
      </p>
      {data.notes_without_reason.length ? (
        <section aria-labelledby={`notes-wo-${id}`} className="review-said-block review-notes-wo">
          <h5 id={`notes-wo-${id}`}>A note without a reason</h5>
          {data.notes_without_reason.map((note, index) => {
            const loss = byId.get(note.game_id);
            const chips = offeredChips(data.reasons, { best_of: loss?.best_of ?? 1, reasons: [], suggested: loss?.suggested });
            return (
              <div key={note.game_id} className="review-suggest-note">
                <p className="review-quote" id={`note-wo-${id}-${index}`}>
                  {note.note}
                </p>
                <small>
                  {shortDate(note.started_at)} · {note.deck} vs {(loss ? opponentName(loss) : null) ?? note.opponent_deck ?? 'deck not named'}
                </small>
                <ReasonChips
                  chips={chips}
                  labelledBy={`note-wo-${id}-${index}`}
                  small
                  onToggle={(label) => {
                    setError(null);
                    actions
                      .onNoteReason(note.game_id, label)
                      .catch((reason: unknown) =>
                        setError(`${label} was not saved.${reason instanceof Error && reason.message ? ` ${reason.message}` : ''}`),
                      );
                  }}
                />
              </div>
            );
          })}
        </section>
      ) : null}
      {error ? (
        <p className="review-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function SideLine({ name, side, tone }: { name: string; side: SideRate | WinSideRate; tone: 'play' | 'draw' }) {
  const wins = 'wins' in side;
  const text = wins ? winSideText(side) : sideText(side);
  const rate = wins ? side.win_rate : side.loss_rate;
  return (
    <div className="review-side-line">
      <span className={`review-on-${tone}`}>{name}</span>
      <span aria-hidden="true" className="review-bar">
        <i className={`review-bar-${tone}`} style={{ width: `${text ? (rate ?? 0) : 0}%` }} />
      </span>
      <span className="review-side-value">
        {text ? (
          <>
            <b>{text.rate}</b> {text.detail}
          </>
        ) : (
          'No games'
        )}
      </span>
    </div>
  );
}

/**
 * The tracker's own deck row: Lost to most, or on wins Beat most. When it
 * counts a Brawl commander (`commander`), the name links to the card (partners
 * one link each) and a button shows its games, since a commander has no
 * matchup page.
 */
function TopDeck({
  top,
  wins,
  before,
  pressed,
  matchupHref,
  onToggle,
}: {
  top: ReviewCount & { opponent_deck: string; colors: string; commander?: boolean };
  wins: boolean;
  before: string | null;
  pressed: boolean;
  matchupHref: (deck: string) => string;
  onToggle: () => void;
}) {
  const kicker = wins ? 'Beat most' : 'Lost to most';
  const show = wins ? 'Show these wins' : 'Show these losses';
  if (top.commander) {
    const names = commanderList(top.opponent_deck.split(COMMANDER_JOIN));
    return (
      <div className="review-top-opp">
        <span className="review-kicker">{kicker} (commander)</span>
        <span className="review-top-opp-cmdr">
          <span className="review-top-opp-cmdr-names">
            {names.map((name, index) => (
              <Fragment key={`${name}-${index}`}>
                {index ? COMMANDER_JOIN : null}
                <CardLink cardName={name}>{frontFace(name)}</CardLink>
              </Fragment>
            ))}
          </span>
          <ColorPips colors={top.colors} size={15} />
        </span>
        <span className="review-top-opp-sub">
          {gamesWord(top.count, wins)}
          {top.before !== null && before ? `, ${top.before} in ${before}` : ''}
          <button aria-pressed={pressed} className="review-link-button review-top-opp-show" type="button" onClick={onToggle}>
            {show}
          </button>
        </span>
        <span className="review-top-opp-n">
          <strong>{top.count}</strong>
          <DeltaText before={top.before} count={top.count} wins={wins} />
        </span>
      </div>
    );
  }
  return (
    <div className="review-top-opp">
      <span className="review-kicker">{kicker}</span>
      <button
        aria-pressed={pressed}
        className="review-top-opp-name"
        title={show}
        type="button"
        onClick={onToggle}
      >
        {top.opponent_deck}
        <ColorPips colors={top.colors} size={15} />
      </button>
      <span className="review-top-opp-sub">
        {gamesWord(top.count, wins)}
        {top.before !== null && before ? `, ${top.before} in ${before}` : ''} ·{' '}
        <a className="review-link review-link-primary" href={matchupHref(top.opponent_deck)}>
          Open matchup
        </a>
      </span>
      <span className="review-top-opp-n">
        <strong>{top.count}</strong>
        <DeltaText before={top.before} count={top.count} wins={wins} />
      </span>
    </div>
  );
}

/**
 * What repeats: what you said (your reasons, against the period before and
 * by week) beside what the tracker saw on its own. A row shows its losses
 * (or, on the wins, its wins).
 */
export function WhatRepeats({
  data,
  filter,
  onFilter,
  matchupHref,
  actions,
}: {
  data: ReviewData;
  filter: LossFilter | null;
  onFilter: (filter: LossFilter | null) => void;
  matchupHref: (deck: string) => string;
  actions: WhatRepeatsActions;
}) {
  const wins = isWins(data);
  const lossSaw = lossesSaw(data);
  const winSaw = winsSaw(data);
  const rows: TrackerRow[] = winSaw ? winTrackerRows(winSaw) : lossSaw ? trackerRows(lossSaw) : [];
  const said = data.you_said;
  const [requestedPage, setPage] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const pageCount = Math.ceil(said.length / REASONS_PER_PAGE);
  const page = Math.min(requestedPage, Math.max(0, pageCount - 1));
  const start = page * REASONS_PER_PAGE;
  const pages = showAll ? [said] : Array.from({ length: pageCount }, (_, i) =>
    said.slice(i * REASONS_PER_PAGE, (i + 1) * REASONS_PER_PAGE),
  );
  const hasBefore = data.period.before !== null;
  const before = beforeText(data.period);
  const empty = nothingPicked(data);
  const saidTop = Math.max(1, ...said.map((row) => row.count));
  const sawTop = Math.max(1, ...rows.map((row) => row.count));
  const top = winSaw ? winSaw.beat_most : (lossSaw?.lost_to_most ?? null);
  const topKey = wins ? 'beat_most' : 'lost_to_most';
  const sides = winSaw ?? lossSaw;
  const sidesBefore = winSaw ? winSidesBeforeText(winSaw, data.period) : lossSaw ? sidesBeforeText(lossSaw, data.period) : null;
  const isPressed = (candidate: LossFilter) =>
    filter !== null &&
    filter.kind === candidate.kind &&
    (filter.kind === 'reason'
      ? candidate.kind === 'reason' && filter.label === candidate.label
      : candidate.kind === 'fact' && filter.key === candidate.key);
  const toggle = (candidate: LossFilter) => onFilter(isPressed(candidate) ? null : candidate);
  // One week has nothing to chart: the column goes.
  const weeks = data.weeks.length > 1;
  const rowsClass = weeks ? 'review-rows' : 'review-rows review-rows-one-week';

  function reasonRow(row: YouSaidRow) {
    const candidate: LossFilter = { kind: 'reason', label: row.label };
    return (
      <CountRow
        key={row.label}
        data={data}
        label={row.label}
        pressed={isPressed(candidate)}
        row={row}
        sub={row.hidden ? 'hidden' : row.own ? 'your own' : undefined}
        top={saidTop}
        onClick={() => toggle(candidate)}
      />
    );
  }

  return (
    <div className="review-repeats">
      <div className="review-source review-said">
        <div className="review-source-head">
          <h4>You said</h4>
          <span>{data.with_reason ? `${gamesWord(data.with_reason, wins)} with a reason` : 'reasons you pick'}</span>
          {data.ready && !empty && pageCount > 1 ? (
            <button
              aria-expanded={showAll}
              className="review-link-button review-reasons-expand"
              type="button"
              onClick={() => setShowAll(!showAll)}
            >
              {showAll ? `Show ${REASONS_PER_PAGE} per page` : `Show all ${said.length}`}
            </button>
          ) : null}
        </div>
        {!data.ready ? (
          <p className="review-plain">Reasons arrive after one tracker restart.</p>
        ) : empty ? (
          <EmptySaid actions={actions} data={data} />
        ) : (
          <div className={rowsClass}>
            <ColumnHeads first="Reason" hasBefore={hasBefore} weeks={weeks} wins={wins} />
            <div className="review-reason-pages">
              {pages.map((items, index) => {
                const off = !showAll && index !== page;
                return (
                  <div className="review-reason-page" key={index} inert={off} aria-hidden={off}>
                    {items.map(reasonRow)}
                  </div>
                );
              })}
            </div>
            {!showAll && pageCount > 1 ? (
              <nav className="review-reason-pager" aria-label="Review reasons">
                <button className="review-button" type="button" aria-label="Previous reasons" disabled={!page} onClick={() => setPage(page - 1)}>
                  <ChevronLeft aria-hidden="true" />
                </button>
                <span aria-live="polite" aria-atomic="true">
                  {start + 1}–{Math.min(start + REASONS_PER_PAGE, said.length)} of {said.length}
                </span>
                <button className="review-button" type="button" aria-label="Next reasons" disabled={page === pageCount - 1} onClick={() => setPage(page + 1)}>
                  <ChevronRight aria-hidden="true" />
                </button>
              </nav>
            ) : null}
          </div>
        )}
        {data.ready ? (
          <div className="review-said-foot">
            <span>
              Marked nothing to learn: <b>{data.nothing_to_learn}</b>
            </span>
            <span aria-hidden="true">·</span>
            {/* Rename, hide, delete or add reasons: one editor, in Settings. */}
            <a className="review-link" href={reasonSettingsHash(wins ? 'win' : 'loss')}>
              Manage reasons
            </a>
          </div>
        ) : null}
      </div>

      <div className="review-source review-saw">
        <div className="review-source-head">
          <h4>The tracker saw</h4>
          <span>from the game logs, no tagging needed</span>
        </div>
        {top ? (
          <TopDeck
            before={before}
            matchupHref={matchupHref}
            pressed={isPressed({ kind: 'fact', key: topKey, label: top.opponent_deck, deck: top.opponent_deck })}
            top={top}
            wins={wins}
            onToggle={() =>
              toggle({
                kind: 'fact',
                key: topKey,
                label: `${wins ? 'Beat' : 'Lost to'} ${top.opponent_deck}`,
                deck: top.opponent_deck,
                ...(top.commander ? { commander: true } : {}),
              })
            }
          />
        ) : null}
        {rows.length ? (
          <div className={rowsClass}>
            <ColumnHeads first={`Of ${gamesWord(data.losses, wins)}`} hasBefore={hasBefore} weeks={weeks} wins={wins} />
            {rows.map((row) => {
              const candidate: LossFilter = { kind: 'fact', key: row.key, label: row.label };
              return (
                <CountRow
                  key={row.key}
                  data={data}
                  label={row.label}
                  pressed={isPressed(candidate)}
                  row={row}
                  sub={row.sub}
                  top={sawTop}
                  onClick={() => toggle(candidate)}
                />
              );
            })}
          </div>
        ) : (
          <p className="review-plain">Nothing the tracker counts came up in these {wins ? 'wins' : 'losses'}.</p>
        )}
        {sides ? (
          <div className="review-sides">
            <SideLine name="On the play" side={sides.play} tone="play" />
            <SideLine name="On the draw" side={sides.draw} tone="draw" />
            {sidesBefore ? <p className="review-plain">{sidesBefore}</p> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { colorComboLabel } from '../colorCombos';
import { opponentName } from '../commanderNames';
import { countColorOptions, hasColors } from '../colorOptions';
import { ColorPips } from '../components/ColorPips';
import { ColorSelect } from '../components/ColorSelect';
import { FilterBar } from '../components/FilterBar';
import { LazyShareDialog } from '../components/LazyShareDialog';
import { MetricCard } from '../components/MetricCard';
import { Section } from '../components/Section';
import { matchupRouteHash, reviewRouteHash, type ReviewRoute } from '../routes';
import { createGameLoads } from './gameLoads';
import { recapStep } from './recapModel';
import { ReviewSelectionBar } from './ReviewSelectionBar';
import { useReviewSelection } from './reviewSelection';
import { GameRecap } from './GameRecap';
import { LossCard, type LossCardActions, type LossCardLinks } from './LossCard';
import {
  addOwnReason,
  markNothingToLearn,
  reasonFromTags,
  saveLossNote,
  setGameReason,
  setNothingToLearn,
  setOwnReasonHidden,
  type ReviewData,
  type ReviewLoss,
} from './reviewApi';
import {
  FIRST_CARDS,
  MORE_CARDS,
  PERIODS,
  STATE_LABELS,
  WIN_STATE_LABELS,
  agreeCards,
  caughtUp,
  defaultTab,
  gamesWord,
  isWins,
  fold,
  lastReviewText,
  longerPeriod,
  quickToFold,
  repeatsDescription,
  shortDate,
  stripDensity,
  stripSummary,
  tabCounts,
  tabForFilter,
  tabsFor,
  tabList,
  toggledReasons,
  type LossFilter,
  type ReviewTab,
} from './reviewModel';
import { useReview } from './useReview';
import { useReviewShare } from './useReviewShare';
import { WhatRepeats } from './WhatRepeats';


/** What a loss held when it first changed on this visit of the To review tab, for Undo. */
interface Before {
  reasons: string[];
  nothing_to_learn: boolean;
}

function go(hash: string) {
  window.location.hash = hash;
}

/**
 * The filter row stays at the top of the window while games are ticked, so
 * the Games Report is in reach from the cards far below. `sentinel` marks
 * where the row starts in the page: once it is above the window the row is
 * stuck (`stuck`: it draws its bottom edge). When the row changes height while
 * the page is scrolled past it (the bar appears and needs a line of its own,
 * or goes), the page scrolls by the same amount, so the cards under the
 * pointer do not move. The page turns the browser's own scroll anchoring off
 * (`overflow-anchor`), so this is the only correction.
 */
function useStickyFilters(on: boolean) {
  const sentinel = useRef<HTMLDivElement | null>(null);
  const row = useRef<HTMLDivElement | null>(null);
  const height = useRef<number | null>(null);
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    const mark = sentinel.current;
    if (!on || !mark || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      setStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    observer.observe(mark);
    return () => observer.disconnect();
  }, [on]);

  // Every render: cheap, and the bar's size follows the selection, its note and its error line.
  useLayoutEffect(() => {
    const box = row.current;
    const mark = sentinel.current;
    if (!box || !mark) {
      height.current = null;
      return;
    }
    const now = box.offsetHeight;
    const before = height.current;
    height.current = now;
    if (before === null || before === now) return;
    if (mark.getBoundingClientRect().top < 0) window.scrollBy(0, now - before);
  });

  return { sentinel, row, stuck: on && stuck };
}

/** Losses | Wins at the top of the page: the side the page reviews (`result=wins`). */
function ResultSwitch({ route }: { route: ReviewRoute }) {
  return (
    <div aria-label="Review your" className="opponents-section-switch review-period-switch review-result-switch" role="group">
      {[
        { wins: false, label: 'Losses' },
        { wins: true, label: 'Wins' },
      ].map((side) => (
        <button
          key={side.label}
          aria-pressed={Boolean(route.wins) === side.wins}
          className={side.wins ? 'review-result-wins' : 'review-result-losses'}
          type="button"
          onClick={() => go(reviewRouteHash({ ...route, wins: side.wins }))}
        >
          {side.label}
        </button>
      ))}
    </div>
  );
}

/** The period switch in Your losses' heading. */
function PeriodSwitch({ route }: { route: ReviewRoute }) {
  return (
    <div aria-label="Period" className="opponents-section-switch review-period-switch" role="group">
      {PERIODS.map((period) => (
        <button
          key={period.label}
          aria-pressed={route.days === period.days}
          type="button"
          onClick={() => go(reviewRouteHash({ ...route, days: period.days }))}
        >
          {period.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Your losses: how many are reviewed, one mark per loss, and two tiles. On
 * the wins nothing is owed: "N of M wins reviewed", Worth a look and Reviewed
 * this week, and no Caught up.
 */
function YourLosses({ data }: { data: ReviewData }) {
  const wins = isWins(data);
  const labels = wins ? WIN_STATE_LABELS : STATE_LABELS;
  const done = !wins && caughtUp(data);
  const density = stripDensity(data.strip.length);
  const byId = useMemo(() => new Map(data.loss_games.map((loss) => [loss.game_id, loss])), [data.loss_games]);
  const first = data.strip[0];
  const last = data.strip[data.strip.length - 1];
  return (
    <div className="review-band">
      <div className="review-band-main">
        {data.losses ? (
          <>
            <p className="review-figure">
              <strong>
                {data.reviewed} <small>of {data.losses}</small>
              </strong>
              <span>
                {wins ? 'wins' : 'losses'} reviewed in {data.period.label}
              </span>
              {done ? (
                <span className="review-done">
                  <Check aria-hidden="true" />
                  Caught up
                </span>
              ) : null}
            </p>
            <div aria-label={stripSummary(data)} className={`review-strip review-strip-${density}`} role="img">
              {data.strip.map((mark) => {
                const loss = byId.get(mark.game_id);
                return (
                  <i
                    key={mark.game_id}
                    className={`review-mark review-mark-${mark.state}`}
                    title={`${shortDate(mark.started_at)}: ${(loss ? opponentName(loss) : null) ?? 'deck not named'}, ${labels[mark.state].toLowerCase()}`}
                  />
                );
              })}
            </div>
            <div aria-hidden="true" className="review-strip-axis">
              <span>{shortDate(first?.started_at)}</span>
              <span>One mark per {wins ? 'win' : 'loss'}</span>
              <span>{shortDate(last?.started_at)}</span>
            </div>
            <ul aria-label="What the marks mean" className="review-legend">
              <li>
                <i className="review-mark review-mark-reason" />
                Reason, note, tags or bookmark
              </li>
              <li>
                <i className="review-mark review-mark-nothing" />
                Nothing to learn
              </li>
              <li>
                <i className="review-mark review-mark-to_review" />
                {labels.to_review}
              </li>
              <li>
                <i className="review-mark review-mark-quick" />
                {labels.quick}
              </li>
            </ul>
          </>
        ) : (
          <p className="review-figure">
            <strong>0</strong>
            <span>
              {wins ? 'wins' : 'losses'} in {data.period.label}
            </span>
          </p>
        )}
      </div>
      <div className="review-tiles">
        {wins ? (
          <MetricCard
            detail={data.worth_a_look_count ? 'flagged by the tracker' : 'none flagged in this period'}
            label="Worth a look"
            value={data.worth_a_look_count ?? 0}
          />
        ) : (
          <MetricCard
            detail={
              data.oldest_unreviewed
                ? `oldest from ${shortDate(data.oldest_unreviewed.started_at)}`
                : data.losses
                  ? 'none in this period'
                  : 'no losses in this period'
            }
            label="Left to review"
            value={data.to_review}
          />
        )}
        <MetricCard
          detail={lastReviewText(data.last_reviewed_at)}
          label="Reviewed this week"
          value={data.reviewed_this_week}
        />
      </div>
    </div>
  );
}

function CaughtUpCard({
  data,
  route,
  onFilter,
}: {
  data: ReviewData;
  route: ReviewRoute;
  onFilter: (filter: LossFilter) => void;
}) {
  const next = longerPeriod(route.days);
  const notes = data.loss_games.filter((loss) => loss.note.trim()).length;
  const cards = agreeCards(data.loss_games);
  return (
    <>
      <div className="review-caught">
        <span aria-hidden="true" className="review-caught-mark">
          <Check />
        </span>
        <div>
          <h4>You are caught up</h4>
          <p>
            Every loss in {data.period.label} has a reason, a note or Nothing to learn. Your next loss shows up
            here.
          </p>
          <div className="review-caught-row">
            {next ? (
              <button className="review-button review-button-gold" type="button" onClick={() => go(reviewRouteHash({ ...route, days: next.days }))}>
                {next.days ? `Look at the last ${next.label}` : 'Look at all your losses'}
              </button>
            ) : null}
            <a className="review-link" href="#review-repeats">
              See what you said
            </a>
          </div>
        </div>
      </div>
      <div className="review-recap">
        <MetricCard
          detail={`${data.with_reason} with a reason, ${data.nothing_to_learn} nothing to learn`}
          label={`Reviewed in ${data.period.label}`}
          value={data.reviewed}
        />
        <MetricCard detail="shown on the game pages" label="Notes written" value={notes} />
      </div>
      {cards.length ? <AgreeCards cards={cards} onFilter={onFilter} /> : null}
    </>
  );
}

function AgreeCards({ cards, onFilter }: { cards: ReturnType<typeof agreeCards>; onFilter?: (filter: LossFilter) => void }) {
  return (
    <div className="review-agree">
      <h5>Where you and the tracker agree</h5>
      <div className="review-agree-grid">
        {cards.map((card) => (
          <div key={card.key} className="review-agree-card">
            <span className="review-kicker">{card.title}</span>
            <div className="review-agree-pair">
              <div>
                {card.said.label}
                <b>{card.said.count}</b>
              </div>
              <div className="review-agree-saw">
                {card.saw.label}
                <b>{card.saw.count}</b>
              </div>
            </div>
            <p>{card.text}</p>
            {card.link && onFilter ? (
              <button className="review-link-button review-link-gold" type="button" onClick={() => onFilter(card.link!.filter)}>
                {card.link.label}
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The Review page (`#/review`): your losses in a period, one at a time with
 * one-click reasons, and what keeps coming back: what you said beside what
 * the tracker saw.
 */
export function ReviewPage({ route }: { route: ReviewRoute }) {
  const query = useMemo(
    () => ({ deck: route.deck, format: route.format, days: route.days, ...(route.wins ? { result: 'win' as const } : {}) }),
    [route.deck, route.format, route.days, route.wins],
  );
  const wins = Boolean(route.wins);
  const { state, write, writeOther, reload } = useReview(query);
  // Null until picked: the side's own first tab (wins: Worth a look when it has any, else All wins).
  const [pickedTab, setTab] = useState<ReviewTab | null>(null);
  const [filter, setFilter] = useState<LossFilter | null>(null);
  const [oldestFirst, setOldestFirst] = useState(false);
  const [shown, setShown] = useState(FIRST_CARDS);
  const [kept, setKept] = useState<Map<string, Before>>(() => new Map());
  const [bulk, setBulk] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const queueRef = useRef<HTMLDivElement | null>(null);
  const selection = useReviewSelection();
  // The row is on the page once the review is read: the observer starts then.
  const { sentinel: filtersSentinel, row: filtersRow, stuck: filtersStuck } = useStickyFilters(
    selection.count > 0 && state.status === 'loaded',
  );
  const returnHash = reviewRouteHash(route);
  // Game details and Share read each game once for the page's life.
  const [loads] = useState(createGameLoads);
  const sharing = useReviewShare(loads);
  /** The recap open over the page: its game, the pill that opened it, and its last place in the list. */
  const [recap, setRecap] = useState<{ gameId: string; opener: HTMLElement | null; lastIndex: number } | null>(null);
  const closeRecap = useCallback(() => {
    const shown = recap?.gameId;
    setRecap(null);
    // Focus goes back to the pill that opened it, or to the card of the game it ended on.
    window.requestAnimationFrame(() => {
      const pill = shown ? document.querySelector<HTMLElement>(`[data-recap-pill="${CSS.escape(shown)}"]`) : null;
      if (pill && pill !== recap?.opener) pill.focus();
    });
  }, [recap]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  function changeTab(next: ReviewTab, nextFilter: LossFilter | null = null) {
    setTab(next);
    setFilter(nextFilter);
    setShown(FIRST_CARDS);
    setKept(new Map());
  }

  const data = state.status === 'loaded' ? state.data : null;
  const tab: ReviewTab = pickedTab ?? (data ? defaultTab(data) : wins ? 'worth' : 'to_review');
  /** The tab whose changed cards stay, with Undo: To review, or Worth a look on the wins. */
  const keepsCards = tab === 'to_review' || tab === 'worth';

  /** Keep a changed loss on the To review tab (a win on Worth a look), remembering where it started for Undo. */
  function keep(loss: ReviewLoss) {
    if (!keepsCards || kept.has(loss.game_id)) return;
    setKept((current) => new Map(current).set(loss.game_id, { reasons: loss.reasons, nothing_to_learn: loss.nothing_to_learn }));
  }

  const actions: LossCardActions = {
    onToggleReason: (loss, label, on) => {
      keep(loss);
      const reasons = toggledReasons(loss.reasons, label, on, data?.reasons ?? []);
      return write({ [loss.game_id]: { reasons, ...(on ? { nothing_to_learn: false } : {}) } }, () =>
        setGameReason(loss.game_id, label, on),
      );
    },
    onNothing: (loss, value) => {
      keep(loss);
      return write({ [loss.game_id]: { nothing_to_learn: value } }, () => setNothingToLearn(loss.game_id, value));
    },
    onSaveNote: (loss, note) => {
      keep(loss);
      return write({ [loss.game_id]: { note: note.trim() } }, () => saveLossNote(loss.game_id, note.trim()));
    },
    onOwnReason: async (loss, choice) => {
      keep(loss);
      let label = choice.label;
      // A new reason, an older tag's or a hidden one is added (or shown) first.
      const known = data?.reasons.find((option) => fold(option.label) === fold(choice.label));
      if (!known || known.hidden) {
        const answer = await addOwnReason(choice.label, wins ? 'win' : 'loss');
        label = answer.reason.label;
      } else {
        label = known.label;
      }
      const options = data?.reasons ?? [];
      const reasons = toggledReasons(loss.reasons, label, true, [...options, { label, own: true, hidden: false, bo3_only: false }]);
      await write({ [loss.game_id]: { reasons, nothing_to_learn: false } }, () => setGameReason(loss.game_id, label, true));
    },
  };

  function undo(loss: ReviewLoss) {
    const before = kept.get(loss.game_id);
    if (!before) return;
    const added = loss.reasons.filter((reason) => !before.reasons.some((old) => fold(old) === fold(reason)));
    const removed = before.reasons.filter((old) => !loss.reasons.some((reason) => fold(reason) === fold(old)));
    void write({ [loss.game_id]: { reasons: before.reasons, nothing_to_learn: before.nothing_to_learn } }, async () => {
      for (const label of added) await setGameReason(loss.game_id, label, false);
      for (const label of removed) await setGameReason(loss.game_id, label, true);
      if (loss.nothing_to_learn !== before.nothing_to_learn) await setNothingToLearn(loss.game_id, before.nothing_to_learn);
    }).catch(() => reload());
  }

  function showFilter(next: LossFilter | null) {
    if (!next) {
      setFilter(null);
      setShown(FIRST_CARDS);
      return;
    }
    changeTab(tabForFilter(next), next);
    queueRef.current?.scrollIntoView?.({ block: 'start' });
  }

  if (state.status === 'loading') {
    return <p className="state-panel">Loading your {wins ? 'wins' : 'losses'}…</p>;
  }
  if (state.status === 'error') {
    return (
      <div className="state-panel error-state" role="alert">
        <p>{state.message}</p>
        <button className="review-button" type="button" onClick={() => reload()}>
          Try again
        </button>
      </div>
    );
  }
  const review = state.data;
  // The opponent-color picker narrows the list and its tabs; the summary above stays the whole view's.
  const oppColors = route.opp ?? '';
  const oppLabel = colorComboLabel(oppColors) ?? oppColors;
  const games = oppColors ? review.loss_games.filter((loss) => hasColors(loss.colors, oppColors)) : review.loss_games;
  const oppChoices = countColorOptions(review.loss_games.map((loss) => loss.colors));
  const counts = tabCounts(games);
  const list = tabList(games, tab, { filter, kept: new Set(kept.keys()), oldestFirst });
  const visible = list.slice(0, shown);
  const quick = quickToFold(games);
  const showQuick = keepsCards && !filter && quick.length > 0;
  const tabs = tabsFor(wins);
  const options = review.filter_options ?? { decks: route.deck ? [route.deck] : [], formats: [] };
  const filterScope = filter ? (filter.kind === 'reason' ? counts.reviewed : counts.all) : 0;
  const listIds = list.map((loss) => loss.game_id);
  const links: LossCardLinks = {
    onDetails: (loss, opener) => setRecap({ gameId: loss.game_id, opener, lastIndex: Math.max(0, listIds.indexOf(loss.game_id)) }),
    onShare: (loss, opener) => sharing.open(loss.game_id, opener),
    shareBusy: sharing.busyFor,
    shareError: sharing.errorFor,
  };
  const recapLoss = recap ? review.loss_games.find((loss) => loss.game_id === recap.gameId) ?? null : null;
  const step = recap ? recapStep(listIds, recap.gameId, recap.lastIndex) : null;
  const stepTo = (gameId: string) => {
    const index = listIds.indexOf(gameId);
    if (index < 0) return;
    setRecap((current) => (current ? { ...current, gameId, lastIndex: index } : current));
    // The card of the game shown is on the page, so focus can go back to it.
    if (index >= shown) setShown(index + 1);
  };
  const shareLoss = sharing.share ? review.loss_games.find((loss) => loss.game_id === sharing.share?.gameId) : undefined;
  const matchupHref = (deck: string) =>
    matchupRouteHash(deck, {
      filters: { deck: route.deck, format: route.format, days: route.days ?? undefined },
    });

  return (
    <div className="review-page">
      <p className="review-intro">
        {wins
          ? 'Your wins: the ones worth a second look first, and what keeps coming back.'
          : 'Your losses, one at a time, and what keeps coming back.'}
      </p>
      <div ref={filtersSentinel} aria-hidden="true" className="review-filters-sentinel" />
      <div
        ref={filtersRow}
        className={[
          'review-filters-row',
          selection.count ? 'review-filters-sticky' : '',
          filtersStuck ? 'review-filters-stuck' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <ResultSwitch route={route} />
        <FilterBar
          filters={{ deck: route.deck, format: route.format, colors: route.opp }}
          hidePeriod
          options={options}
          onChange={(next) =>
            go(reviewRouteHash({ deck: next.deck, format: next.format, days: route.days, wins, opp: next.colors }))
          }
          extra={
            <div className="filter-field">
              <span className="filter-field-label" aria-hidden="true">
                Opp
              </span>
              <ColorSelect
                label="Their colors"
                options={
                  oppColors && !oppChoices.some((option) => option.value === oppColors)
                    ? [{ value: oppColors, label: oppLabel, games: 0 }, ...oppChoices]
                    : oppChoices
                }
                value={oppColors}
                onChange={(opp) => go(reviewRouteHash({ ...route, opp: opp || undefined }))}
              />
            </div>
          }
        />
        <ReviewSelectionBar />
      </div>
      <Section headingAction={<PeriodSwitch route={route} />} id="review-losses" title={wins ? 'Your wins' : 'Your losses'}>
        <YourLosses data={review} />
      </Section>

      <div className="review-grid">
        <div ref={queueRef} className="review-main">
          <Section
            description={
              wins
                ? 'Newest first. Worth a look holds the close ones: a win at 5 life or less, after a mulligan, or against the deck you lose to most. All wins has every win.'
                : 'Newest first. One click on a reason files the loss; it then counts under What repeats.'
            }
            id="review-queue"
            title={wins ? 'Wins' : 'To review'}
          >
            <div className="review-tabs-row">
              <div aria-label={wins ? 'Which wins' : 'Which losses'} className="review-tabs" role="group">
                {tabs.map((item) => (
                  <button
                    key={item.id}
                    aria-pressed={tab === item.id}
                    className="review-tab"
                    type="button"
                    onClick={() => changeTab(item.id)}
                  >
                    {item.label} <b>{counts[item.id]}</b>
                  </button>
                ))}
              </div>
              <label className="review-order">
                <span className="visually-hidden">Order</span>
                <select value={oldestFirst ? 'oldest' : 'newest'} onChange={(event) => setOldestFirst(event.target.value === 'oldest')}>
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </label>
            </div>
            <div className="review-queue">
              {!review.ready ? (
                <p className="review-notice">
                  Restart the tracker to pick reasons: it adds what this page stores to your database the next time it
                  starts. Notes work now.
                </p>
              ) : null}
              {oppColors ? (
                <div className="review-filter-line">
                  <span>Showing {wins ? 'wins' : 'losses'} against</span>
                  <span className="review-filter-pill review-filter-pill-tracker">
                    <ColorPips colors={oppColors} />
                    {oppLabel}
                    <button
                      aria-label={`Stop showing only ${oppLabel}`}
                      type="button"
                      onClick={() => go(reviewRouteHash({ ...route, opp: undefined }))}
                    >
                      <X aria-hidden="true" />
                    </button>
                  </span>
                  <span>
                    {games.length} of {review.loss_games.length} {wins ? 'wins' : 'losses'}
                  </span>
                </div>
              ) : null}
              {filter ? (
                <div className="review-filter-line">
                  <span>
                    {filter.kind === 'reason'
                      ? `Showing ${wins ? 'wins' : 'losses'} where you said`
                      : `Showing ${wins ? 'wins' : 'losses'} where the tracker saw`}
                  </span>
                  <span className={filter.kind === 'reason' ? 'review-filter-pill' : 'review-filter-pill review-filter-pill-tracker'}>
                    {filter.label}
                    <button aria-label={`Stop showing only ${filter.label}`} type="button" onClick={() => showFilter(null)}>
                      <X aria-hidden="true" />
                    </button>
                  </span>
                  <span>
                    {list.length} of {filterScope} {filter.kind === 'reason' ? 'reviewed' : wins ? 'wins' : 'losses'}
                  </span>
                </div>
              ) : null}
              {review.losses === 0 ? (
                <NoLosses data={review} route={route} />
              ) : tab === 'worth' && !filter && list.length === 0 ? (
                <NothingFlagged data={review} onAll={() => changeTab('all')} />
              ) : tab === 'to_review' && !filter && caughtUp(review) && kept.size === 0 ? (
                <CaughtUpCard data={review} route={route} onFilter={showFilter} />
              ) : (
                <>
                  {visible.length ? (
                    <div className="review-cards">
                      {visible.map((loss) => (
                        <LossCard
                          key={loss.game_id}
                          actions={actions}
                          justSaved={keepsCards && kept.has(loss.game_id)}
                          loss={loss}
                          olderTags={review.older_tags}
                          options={review.reasons}
                          ready={review.ready}
                          wins={wins}
                          links={links}
                          returnHash={returnHash}
                          onUndo={kept.has(loss.game_id) ? () => undo(loss) : undefined}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="review-plain">
                      {oppColors && !filter
                        ? tab === 'reviewed'
                          ? `No ${wins ? 'win' : 'loss'} against ${oppLabel} is reviewed yet.`
                          : tab === 'to_review'
                            ? `No ${wins ? 'wins' : 'losses'} against ${oppLabel} left to review.`
                            : `No ${wins ? 'wins' : 'losses'} against ${oppLabel} here.`
                        : tab === 'reviewed' && !filter
                        ? `No ${wins ? 'win' : 'loss'} in ${review.period.label} is reviewed yet.`
                        : tab === 'to_review'
                          ? 'Only quick concessions are left to review.'
                          : `No ${wins ? 'wins' : 'losses'} here.`}
                    </p>
                  )}
                  {showQuick ? (
                    <div className="review-quick">
                      <div>
                        <b>
                          {quick.length} quick{' '}
                          {wins ? (quick.length === 1 ? 'win' : 'wins') : quick.length === 1 ? 'concession' : 'concessions'}
                        </b>{' '}
                        left out of this list
                        <small>
                          {wins
                            ? `Games your opponent left by turn 1, before anything happened. They still count in the ${review.losses}.`
                            : `Games you left by turn 1, before anything happened. They still count in the ${review.losses}.`}
                        </small>
                      </div>
                      {review.ready ? (
                        <button
                          className="review-button"
                          disabled={bulk.busy}
                          type="button"
                          onClick={() => {
                            setBulk({ busy: true, error: null });
                            const ids = quick.map((loss) => loss.game_id);
                            write(Object.fromEntries(ids.map((id) => [id, { nothing_to_learn: true }])), () => markNothingToLearn(ids))
                              .then(() => setBulk({ busy: false, error: null }))
                              .catch((reason: unknown) =>
                                setBulk({
                                  busy: false,
                                  error: `They were not marked and are back in the list.${reason instanceof Error && reason.message ? ` ${reason.message}` : ''}`,
                                }),
                              );
                          }}
                        >
                          {bulk.busy ? 'Marking…' : 'Mark as nothing to learn'}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {bulk.error ? (
                    <p className="review-error" role="alert">
                      {bulk.error}
                    </p>
                  ) : null}
                  {list.length ? (
                    <div className="review-more">
                      <span>
                        Showing {visible.length} of {list.length}
                      </span>
                      {list.length > visible.length ? (
                        <button className="review-button" type="button" onClick={() => setShown((current) => current + MORE_CARDS)}>
                          Show {Math.min(MORE_CARDS, list.length - visible.length)} more
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </Section>
        </div>
        <div className="review-side">
          <Section description={repeatsDescription(review.period, wins)} id="review-repeats" title="What repeats">
            <WhatRepeats
              actions={{
                onNoteReason: (gameId, label) => {
                  const loss = review.loss_games.find((item) => item.game_id === gameId);
                  if (!loss) return setGameReason(gameId, label, true).then(() => reload()).then(() => undefined);
                  return actions.onToggleReason(loss, label, true);
                },
                onAddFromTags: (group) =>
                  writeOther(() => reasonFromTags(group.reason ?? group.label, group.tags.map((tag) => tag.tag))),
                onSetHidden: (label, hidden) => writeOther(() => setOwnReasonHidden(label, hidden, wins ? 'win' : 'loss')),
              }}
              data={review}
              filter={filter}
              matchupHref={matchupHref}
              onFilter={showFilter}
            />
          </Section>
        </div>
      </div>
      {recap && recapLoss && step ? (
        <GameRecap
          actions={actions}
          gameId={recap.gameId}
          links={links}
          loads={loads}
          loss={recapLoss}
          options={review.reasons}
          ready={review.ready}
          returnFocus={recap.opener}
          returnHash={returnHash}
          step={step}
          wins={wins}
          onAnswerSaved={reload}
          onClose={closeRecap}
          onStep={stepTo}
        />
      ) : null}
      {sharing.share?.detail ? (
        <LazyShareDialog
          attempt={sharing.share.attempt}
          detail={
            shareLoss
              ? {
                  ...sharing.share.detail,
                  annotation: { game_id: sharing.share.gameId, tags: [], ...sharing.share.detail.annotation, note: shareLoss.note },
                }
              : sharing.share.detail
          }
          returnFocus={sharing.share.opener}
          returnHash={returnHash}
          share={sharing.share.extras}
          onClose={sharing.close}
          onFailed={sharing.fail}
          onReady={sharing.markReady}
        />
      ) : null}
    </div>
  );
}

function NoLosses({ data, route }: { data: ReviewData; route: ReviewRoute }) {
  const next = longerPeriod(route.days);
  const wins = isWins(data);
  return (
    <div className="review-empty">
      <p>
        <b>
          No {wins ? 'wins' : 'losses'} in {data.period.label}.
        </b>{' '}
        {wins
          ? next
            ? 'Look further back for older ones.'
            : ''
          : next
            ? 'Look further back to review older ones.'
            : 'Nothing to review.'}
      </p>
      {next ? (
        <button className="review-button" type="button" onClick={() => go(reviewRouteHash({ ...route, days: next.days }))}>
          {next.days ? `Look at the last ${next.label}` : `Look at all your ${wins ? 'wins' : 'losses'}`}
        </button>
      ) : null}
    </div>
  );
}

/** Worth a look with nothing flagged: no debt, just the way to every win. */
function NothingFlagged({ data, onAll }: { data: ReviewData; onAll: () => void }) {
  return (
    <div className="review-empty">
      <p>
        <b>No wins flagged in {data.period.label}.</b> All wins has every one.
      </p>
      <button className="review-button" type="button" onClick={onAll}>
        Show all {gamesWord(data.losses, true)}
      </button>
    </div>
  );
}

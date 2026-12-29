/**
 * The Review page's pure parts: periods, the lists behind the tabs, the
 * reason chips a loss (or a win) offers, what a write changes before the page
 * reads again, the rows of What repeats and their wording.
 */
import type {
  LossState,
  ReasonOption,
  ReviewCount,
  ReviewData,
  ReviewLoss,
  ReviewPeriod,
  SideRate,
  TrackerSaw,
  TrackerSawWins,
  WinSideRate,
  WorthKey,
} from './reviewApi';
import { isOpponentCommander, opponentCommander } from '../commanderNames';

// --- losses or wins ---------------------------------------------------------

/** The page's side: the wins' payload says `result: "win"`, the losses' nothing. */
export function isWins(data: Pick<ReviewData, 'result'>): boolean {
  return data.result === 'win';
}

/** "loss" / "losses", or "win" / "wins". */
export function gamesWord(count: number, wins: boolean): string {
  if (wins) return `${count} ${count === 1 ? 'win' : 'wins'}`;
  return `${count} ${count === 1 ? 'loss' : 'losses'}`;
}

/** The wins' tracker figures, or null on the losses' payload. */
export function winsSaw(data: Pick<ReviewData, 'result' | 'tracker_saw'>): TrackerSawWins | null {
  return isWins(data) ? (data.tracker_saw as TrackerSawWins) : null;
}

/** The losses' tracker figures, or null on the wins' payload. */
export function lossesSaw(data: Pick<ReviewData, 'result' | 'tracker_saw'>): TrackerSaw | null {
  return isWins(data) ? null : (data.tracker_saw as TrackerSaw);
}

/**
 * A win's flags as its pills say them: "Won at 3 life", "After a mulligan"
 * ("After a mulligan to 5" for two or more), "Against your toughest matchup"
 * ("Against the commander you lose to most" when the game's opponent
 * commander is known: review.py then counts the matchup by commander).
 * The mulligan flag stands in for the card's Mulligan badge.
 */
export function worthTexts(
  loss: Pick<ReviewLoss, 'worth_a_look' | 'player_life'> & Partial<Pick<ReviewLoss, 'mulligans' | 'opponent_commanders'>>,
): { key: WorthKey; text: string }[] {
  const toughest = opponentCommander(loss) ? 'Against the commander you lose to most' : 'Against your toughest matchup';
  const mulligans = loss.mulligans ?? 0;
  return (loss.worth_a_look ?? []).map((key) => ({
    key,
    text:
      key === 'low_life'
        ? `Won at ${loss.player_life ?? 'low'} life`
        : key === 'mulligan'
          ? mulligans >= 2
            ? `After a mulligan to ${Math.max(0, 7 - mulligans)}`
            : 'After a mulligan'
          : toughest,
  }));
}

// --- periods ----------------------------------------------------------------

/** The period switch: 7, 30 and 90 calendar days, and all time (null). */
export const PERIODS: readonly { days: number | null; label: string }[] = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: null, label: 'All time' },
];

export const DEFAULT_DAYS = 30;

/** The next longer period than `days`, or null at all time. */
export function longerPeriod(days: number | null): { days: number | null; label: string } | null {
  const index = PERIODS.findIndex((period) => period.days === days);
  if (index < 0 || index === PERIODS.length - 1) return null;
  return PERIODS[index + 1];
}

/** "the 30 days before" / "the period before", or null for all time. */
export function beforeText(period: Pick<ReviewPeriod, 'days' | 'before'>): string | null {
  if (!period.before) return null;
  return period.days ? `the ${period.days} days before` : 'the period before';
}

function capitalize(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

/** What Repeats' line: "Last 30 days, against the 30 days before. Pick a row to see its losses." */
export function repeatsDescription(period: Pick<ReviewPeriod, 'days' | 'before' | 'label'>, wins = false): string {
  const before = beforeText(period);
  return `${capitalize(period.label)}${before ? `, against ${before}` : ''}. Pick a row to see its ${wins ? 'wins' : 'losses'}.`;
}

// --- dates and words ----------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** A stored local time ("2026-11-30T21:44:00") as a Date in this computer's zone. */
function localDate(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/u.exec(iso);
  if (!match) return null;
  const [, y, mo, d, h = '0', mi = '0', s = '0'] = match;
  return new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
}

/** "Nov 30". */
export function shortDate(iso: string | null | undefined): string {
  const date = iso ? localDate(iso) : null;
  return date ? `${MONTHS[date.getMonth()]} ${date.getDate()}` : '';
}

/** "Mon, Nov 30 · 9:44 PM". */
export function whenText(iso: string): string {
  const date = localDate(iso);
  if (!date) return iso;
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${DAYS[date.getDay()]}, ${MONTHS[date.getMonth()]} ${date.getDate()} · ${hours % 12 || 12}:${minutes} ${hours >= 12 ? 'PM' : 'AM'}`;
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** The Reviewed this week tile's line: "last review today" / "last review Nov 18" / "no reviews yet". */
export function lastReviewText(iso: string | null, today: Date = new Date()): string {
  const date = iso ? localDate(iso) : null;
  if (!date) return 'no reviews yet';
  return sameDay(date, today) ? 'last review today' : `last review ${shortDate(iso)}`;
}

/** "Standard Best-of-1 (Ranked)" as "Standard Bo1 (Ranked)". */
export function shortFormat(label: string): string {
  return label.replace(/Best-of-(\d)/gu, 'Bo$1');
}

/** How the game ended, with its turn: "Conceded on turn 6", "Reached 0 life on turn 14"; with no reason "Lost" (a win: "Won"). */
export function endingText(loss: Pick<ReviewLoss, 'outcome_reason' | 'total_turns'>, wins = false): string {
  const reason = (loss.outcome_reason ?? '').trim();
  const plain = wins ? 'Won' : 'Lost';
  const words = !reason || reason === 'unknown' ? plain : capitalize(reason.replace(/^You\s+/u, ''));
  const turns = loss.total_turns;
  if (turns === null || turns === undefined) return words;
  if (turns <= 0) return `${words} before turn 1`;
  return `${words} on turn ${turns}`;
}

/** "Mulligan" / "Mulligan to 5", or null. */
export function mulliganText(mulligans: number): string | null {
  if (!mulligans || mulligans < 1) return null;
  return mulligans === 1 ? 'Mulligan' : `Mulligan to ${Math.max(0, 7 - mulligans)}`;
}

/** The Draw Status verdict the pages show: Flood, then Mana screw, then a land streak. */
export function landVerdict(flags: readonly string[]): 'flood' | 'screw' | 'land_streak' | null {
  if (flags.includes('flood')) return 'flood';
  if (flags.includes('screw')) return 'screw';
  if (flags.includes('land_streak')) return 'land_streak';
  return null;
}

export interface LandBar {
  seen: number;
  total: number;
  expected: number;
  /** 0 to 100 of the cards seen. */
  seenPct: number;
  expectedPct: number;
}

/** Lands seen of cards seen, with the expected mark, or null without draw figures. */
export function landBar(
  loss: Pick<ReviewLoss, 'lands_seen' | 'total_cards_seen' | 'expected_lands_seen'>,
): LandBar | null {
  const { lands_seen: seen, total_cards_seen: total, expected_lands_seen: expected } = loss;
  if (seen == null || expected == null || !total) return null;
  return {
    seen,
    total,
    expected,
    seenPct: Math.min(100, (seen / total) * 100),
    expectedPct: Math.min(100, (expected / total) * 100),
  };
}

// --- reasons ----------------------------------------------------------------

/** review_store.fold: letters and digits, case set aside ("Mana-Screw" is "manascrew"). */
export function fold(text: string): string {
  return Array.from(text.toLocaleLowerCase()).filter((ch) => /[\p{L}\p{N}]/u.test(ch)).join('');
}

/** An own reason as the server stores it, or the words of the refusal. */
export function cleanOwnLabel(text: string): { label: string } | { error: string } {
  const label = text.split(/\s+/u).filter(Boolean).join(' ');
  if (!label) return { error: 'Type a reason first.' };
  if (label.length > 30) return { error: 'A reason can be at most 30 characters.' };
  if (!fold(label)) return { error: 'A reason needs a letter or a digit.' };
  return { label };
}

export interface OfferedChip {
  label: string;
  own: boolean;
  picked: boolean;
  /** The tracker's Draw Status points at it (never picked for you). */
  suggested: boolean;
  detectedScrew?: boolean;
}

/**
 * The chips a loss offers, in the list's order: every reason not hidden
 * (Sideboarding only on a best-of-three game), and any reason already picked
 * even when it is hidden now, so it can be taken off.
 */
export function offeredChips(
  options: readonly ReasonOption[],
  loss: { best_of: number | null; reasons: readonly string[]; suggested?: readonly string[] },
): OfferedChip[] {
  const picked = new Set(loss.reasons.map(fold));
  const suggested = new Set((loss.suggested ?? []).map(fold));
  const chips: OfferedChip[] = [];
  const seen = new Set<string>();
  for (const option of options) {
    const key = fold(option.label);
    const isPicked = picked.has(key);
    if (!isPicked && (option.hidden || (option.bo3_only && loss.best_of !== 3))) continue;
    seen.add(key);
    const detected = suggested.has(key) || option.suggested === true;
    chips.push({
      label: option.label,
      own: option.own,
      picked: isPicked,
      suggested: !isPicked && detected,
      detectedScrew: detected && !option.own && (option.builtin ?? option.label) === 'Mana screw',
    });
  }
  // A picked label the list no longer holds (removed elsewhere) stays, so it can be unpicked.
  for (const label of loss.reasons) {
    if (!seen.has(fold(label))) chips.push({ label, own: true, picked: true, suggested: false });
  }
  return chips;
}

export type ReasonSuggestion =
  | { kind: 'reason'; label: string; hidden: boolean; detail: string }
  | { kind: 'new'; label: string; detail: string };

/**
 * What the typed text could be, an existing reason first
 * (a built-in one, one of your own, one switched off here), then a new reason
 * (left out when the text is a reason already).
 */
export function ownReasonSuggestions(
  text: string,
  options: readonly ReasonOption[],
  picked: readonly string[] = [],
): ReasonSuggestion[] {
  const key = fold(text);
  if (!key) return [];
  const pickedKeys = new Set(picked.map(fold));
  const out: ReasonSuggestion[] = [];
  const taken = new Set<string>();
  for (const option of options) {
    const optionKey = fold(option.label);
    if (!optionKey.includes(key) || pickedKeys.has(optionKey)) continue;
    taken.add(optionKey);
    out.push({
      kind: 'reason',
      label: option.label,
      hidden: option.hidden,
      detail: option.hidden
        ? option.own
          ? 'one of your reasons, switched off here'
          : 'on the list, switched off here'
        : option.own
          ? 'one of your reasons'
          : 'on the list',
    });
  }
  const clean = cleanOwnLabel(text);
  if ('label' in clean && !taken.has(fold(clean.label)) && !pickedKeys.has(fold(clean.label))) {
    out.push({ kind: 'new', label: clean.label, detail: 'Use now and in future reviews' });
  }
  return out.slice(0, 6);
}

// --- state after a write ------------------------------------------------------

/** A loss's state, as review.py words it (in its order of precedence). */
export function lossState(
  loss: Pick<ReviewLoss, 'reasons' | 'nothing_to_learn' | 'note' | 'tags' | 'quick' | 'bookmarks' | 'pending_bookmarks'>,
): LossState {
  if (loss.reasons.length) return 'reason';
  if (loss.nothing_to_learn) return 'nothing';
  // A bookmark reviews a game as a note does.
  if (loss.note.trim() || loss.tags.length || (loss.bookmarks ?? 0) > (loss.pending_bookmarks ?? 0)) return 'note';
  if (loss.pending_bookmarks) return 'to_review';
  if (loss.quick) return 'quick';
  return 'to_review';
}

function isReviewed(state: LossState): boolean {
  return state === 'reason' || state === 'nothing' || state === 'note';
}

export interface LossChange {
  reasons?: string[];
  nothing_to_learn?: boolean;
  note?: string;
}

/**
 * The payload as it reads once these losses changed: their states, the strip
 * and the counts. What Repeats waits for the page to read again.
 */
export function withChanges(data: ReviewData, changes: Readonly<Record<string, LossChange>>): ReviewData {
  if (!Object.keys(changes).length) return data;
  const lossGames = data.loss_games.map((loss) => {
    const change = changes[loss.game_id];
    if (!change) return loss;
    const next = { ...loss, ...change };
    const state = lossState(next);
    return { ...next, state, reviewed: isReviewed(state) };
  });
  const byId = new Map(lossGames.map((loss) => [loss.game_id, loss]));
  const toReview = lossGames.filter((loss) => !loss.reviewed);
  const oldest = toReview[toReview.length - 1];
  return {
    ...data,
    loss_games: lossGames,
    strip: data.strip.map((mark) => ({ ...mark, state: byId.get(mark.game_id)?.state ?? mark.state })),
    reviewed: lossGames.length - toReview.length,
    to_review: toReview.length,
    quick_to_review: quickToFold(toReview).length,
    nothing_to_learn: lossGames.filter((loss) => loss.nothing_to_learn).length,
    with_reason: lossGames.filter((loss) => loss.reasons.length > 0).length,
    oldest_unreviewed: oldest ? { game_id: oldest.game_id, started_at: oldest.started_at } : null,
    ...(isWins(data) ? { worth_a_look_count: tabList(lossGames, 'worth').length } : {}),
  };
}

/** A loss's reasons after one chip is clicked, in the offer list's order. */
export function toggledReasons(
  current: readonly string[],
  label: string,
  on: boolean,
  options: readonly ReasonOption[],
): string[] {
  const key = fold(label);
  const kept = current.filter((reason) => fold(reason) !== key);
  if (!on) return kept;
  const next = [...kept, label];
  const order = new Map(options.map((option, index) => [fold(option.label), index]));
  return next.sort((a, b) => (order.get(fold(a)) ?? 999) - (order.get(fold(b)) ?? 999));
}

// --- the list -----------------------------------------------------------------

/** Losses: To review, Reviewed, All losses. Wins: Worth a look, Reviewed, All wins. */
export type ReviewTab = 'to_review' | 'worth' | 'reviewed' | 'all';

export type FactKey =
  | 'after_two_losses'
  | 'conceded_by_turn_6'
  | 'after_mulligan'
  | 'mana_screw'
  | 'flood'
  | 'land_streak'
  | 'lost_to_most'
  /** Put down to luck (Unlucky) with lands that looked normal. */
  | 'unlucky_lands_normal'
  /** Wins: the opponent conceded by turn 6. */
  | 'opponent_conceded_by_turn_6'
  /** Wins: at 5 life or less. */
  | 'won_at_low_life'
  /** Wins: against the deck beaten most. */
  | 'beat_most';

/** A win at this life or less is "Won at N life" (review.py `LOW_LIFE`). */
export const LOW_LIFE = 5;

export type LossFilter =
  | { kind: 'reason'; label: string }
  /** `commander`: `deck` is an opponent commander's name (Lost to most, Beat most). */
  | { kind: 'fact'; key: FactKey; label: string; deck?: string; commander?: boolean; reason?: string };

/**
 * Against this deck, or with `commander` this opponent commander? A game whose
 * opponent commander is known counts under the commander only (review.py
 * `_matchup_key`).
 */
function against(loss: ReviewLoss, deck: string | undefined, commander: boolean): boolean {
  if (!deck) return false;
  if (commander) return isOpponentCommander(loss, deck);
  return !opponentCommander(loss) && loss.opponent_deck === deck;
}

/** Does this loss hold the tracker fact (the rule review.py counts it by)? */
export function hasFact(
  loss: ReviewLoss,
  key: FactKey,
  deck?: string,
  commander = false,
  /** The name the player gave the built-in Unlucky reason. */
  unlucky = 'Unlucky',
): boolean {
  switch (key) {
    case 'after_two_losses':
      return loss.after_two_losses;
    case 'conceded_by_turn_6':
      return /^You conceded/u.test(loss.outcome_reason ?? '') && loss.total_turns !== null && loss.total_turns <= 6;
    case 'opponent_conceded_by_turn_6':
      return /^Opponent conceded/u.test(loss.outcome_reason ?? '') && loss.total_turns !== null && loss.total_turns <= 6;
    case 'won_at_low_life':
      return loss.player_life !== null && loss.player_life <= LOW_LIFE;
    case 'beat_most':
      return against(loss, deck, commander);
    case 'after_mulligan':
      return loss.mulligans >= 1;
    case 'mana_screw':
      return landVerdict(loss.flags) === 'screw';
    case 'flood':
      return landVerdict(loss.flags) === 'flood';
    case 'land_streak':
      return landVerdict(loss.flags) === 'land_streak';
    case 'lost_to_most':
      return against(loss, deck, commander);
    case 'unlucky_lands_normal':
      return loss.reasons.some((reason) => fold(reason) === fold(unlucky)) && landVerdict(loss.flags) === null;
    default:
      return false;
  }
}

export function matchesFilter(loss: ReviewLoss, filter: LossFilter | null): boolean {
  if (!filter) return true;
  if (filter.kind === 'reason') return loss.reasons.some((reason) => fold(reason) === fold(filter.label));
  return hasFact(loss, filter.key, filter.deck, filter.commander === true, filter.reason);
}

/** The tab a filter shows its games on: a reason under Reviewed, a tracker fact under All losses (or All wins). */
export function tabForFilter(filter: LossFilter): ReviewTab {
  return filter.kind === 'reason' ? 'reviewed' : 'all';
}

/**
 * The cards a tab lists, newest first unless `oldestFirst`. To review leaves
 * out the quick concessions (they fold into one row) and keeps the losses
 * reviewed since the tab opened (`kept`), so a pick can be seen and undone.
 * Worth a look (wins) is the unreviewed wins the tracker flags, quick wins
 * aside, with the same `kept`.
 */
export function tabList(
  losses: readonly ReviewLoss[],
  tab: ReviewTab,
  options: { filter?: LossFilter | null; kept?: ReadonlySet<string>; oldestFirst?: boolean } = {},
): ReviewLoss[] {
  const kept = options.kept ?? new Set<string>();
  const list = losses.filter((loss) => {
    if (!matchesFilter(loss, options.filter ?? null)) return false;
    if (tab === 'all') return true;
    if (tab === 'reviewed') return loss.reviewed;
    if (loss.pending_bookmarks && !loss.reviewed) return true;
    if (kept.has(loss.game_id)) return true;
    if (tab === 'worth') return !loss.reviewed && !loss.quick && (loss.worth_a_look?.length ?? 0) > 0;
    return !loss.reviewed && !loss.quick;
  });
  return options.oldestFirst ? [...list].reverse() : list;
}

/** The unreviewed quick concessions: the folded row and its one button. */
export function quickToFold(losses: readonly ReviewLoss[]): ReviewLoss[] {
  return losses.filter((loss) => loss.quick && !loss.reviewed && !loss.pending_bookmarks);
}

export function tabCounts(losses: readonly ReviewLoss[]): Record<ReviewTab, number> {
  const reviewed = losses.filter((loss) => loss.reviewed).length;
  const worth = tabList(losses, 'worth').length;
  return { to_review: losses.length - reviewed, worth, reviewed, all: losses.length };
}

/** The tab a side opens on: To review for losses; Worth a look for wins when it has any, else All wins. */
export function defaultTab(data: Pick<ReviewData, 'result' | 'loss_games'>): ReviewTab {
  if (!isWins(data)) return 'to_review';
  return tabCounts(data.loss_games).worth > 0 ? 'worth' : 'all';
}

/** The tabs a side shows, in order. */
export function tabsFor(wins: boolean): { id: ReviewTab; label: string }[] {
  return wins
    ? [
        { id: 'worth', label: 'Worth a look' },
        { id: 'reviewed', label: 'Reviewed' },
        { id: 'all', label: 'All wins' },
      ]
    : [
        { id: 'to_review', label: 'To review' },
        { id: 'reviewed', label: 'Reviewed' },
        { id: 'all', label: 'All losses' },
      ];
}

/** The cards shown first, and how many more each Show more adds. */
export const FIRST_CARDS = 6;
export const MORE_CARDS = 10;

// --- the strip ----------------------------------------------------------------

/** How tightly the strip draws its marks: one gap each, a hairline, or none. */
export function stripDensity(count: number): 'normal' | 'dense' | 'solid' {
  if (count <= 90) return 'normal';
  if (count <= 240) return 'dense';
  return 'solid';
}

export const STATE_LABELS: Record<LossState, string> = {
  reason: 'Reason picked',
  note: 'Note, tags or bookmark',
  nothing: 'Nothing to learn',
  to_review: 'To review',
  quick: 'Quick concession',
};

/** The wins' words for a state: nothing is owed, so "Not reviewed", and a quick game is a quick win. */
export const WIN_STATE_LABELS: Record<LossState, string> = {
  ...STATE_LABELS,
  to_review: 'Not reviewed',
  quick: 'Quick win',
};

/** The strip's words for a screen reader: "73 losses, oldest first: 1 reviewed, 72 to review." */
export function stripSummary(data: Pick<ReviewData, 'losses' | 'reviewed' | 'to_review' | 'result'>): string {
  if (isWins(data)) {
    return `${gamesWord(data.losses, true)}, oldest first: ${data.reviewed} reviewed, ${data.to_review} not reviewed.`;
  }
  return `${data.losses} ${data.losses === 1 ? 'loss' : 'losses'}, oldest first: ${data.reviewed} reviewed, ${data.to_review} to review.`;
}

// --- What repeats ---------------------------------------------------------------

export interface Delta {
  text: string;
  tone: 'up' | 'down' | 'same' | 'none';
}

/** The Before column: "3 more", "2 fewer", "same", or nothing for all time. */
export function deltaOf(count: number, before: number | null): Delta {
  if (before === null || before === undefined) return { text: '', tone: 'none' };
  const change = count - before;
  if (change === 0) return { text: 'same', tone: 'same' };
  return change > 0 ? { text: `${change} more`, tone: 'up' } : { text: `${-change} fewer`, tone: 'down' };
}

/** The most weeks a row draws: a longer period shows its newest 12. */
export const MAX_WEEK_BARS = 12;

/** The weeks a row's bars draw (the newest `MAX_WEEK_BARS`), with their counts. */
export function shownWeeks(
  weeks: readonly { first: string; last: string }[],
  counts: readonly number[],
): { weeks: { first: string; last: string }[]; counts: number[] } {
  const from = Math.max(0, counts.length - MAX_WEEK_BARS);
  return { weeks: weeks.slice(from), counts: counts.slice(from) };
}

/** The bars' tooltips: "Nov 26 to Dec 2: 4". */
export function weekTitles(weeks: readonly { first: string; last: string }[], counts: readonly number[]): string[] {
  return counts.map((count, index) => {
    const week = weeks[index];
    return week ? `${shortDate(week.first)} to ${shortDate(week.last)}: ${count}` : String(count);
  });
}

export interface TrackerRow extends ReviewCount {
  key: FactKey;
  label: string;
  sub?: string;
}

/** The tracker's fact rows, in the mock's order; a row at 0 now and 0 before is left out. */
export function trackerRows(saw: TrackerSaw): TrackerRow[] {
  const mulligan = saw.after_mulligan;
  const fiveOrFewer = mulligan.to_five_or_fewer;
  const rows: TrackerRow[] = [
    { key: 'after_two_losses', label: 'After two losses in a row', sub: 'same sitting', ...saw.after_two_losses },
    { key: 'conceded_by_turn_6', label: 'Conceded by turn 6', ...saw.conceded_by_turn_6 },
    {
      key: 'after_mulligan',
      label: 'After a mulligan',
      sub: fiveOrFewer ? `${fiveOrFewer} to five or fewer` : 'none to five or fewer',
      count: mulligan.count,
      before: mulligan.before,
      by_week: mulligan.by_week,
    },
    { key: 'mana_screw', label: 'Mana screw', ...saw.mana_screw },
    { key: 'flood', label: 'Flood', ...saw.flood },
    { key: 'land_streak', label: 'Land streak', ...saw.land_streak },
  ];
  return rows.filter((row) => row.count > 0 || (row.before ?? 0) > 0);
}

/** The wins' fact rows: opponent conceded by turn 6, after a mulligan, won at 5 life or less; 0 now and 0 before left out. */
export function winTrackerRows(saw: TrackerSawWins): TrackerRow[] {
  const mulligan = saw.after_mulligan;
  const fiveOrFewer = mulligan.to_five_or_fewer;
  const rows: TrackerRow[] = [
    { key: 'opponent_conceded_by_turn_6', label: 'Opponent conceded by turn 6', ...saw.opponent_conceded_by_turn_6 },
    {
      key: 'after_mulligan',
      label: 'After a mulligan',
      sub: fiveOrFewer ? `${fiveOrFewer} to five or fewer` : 'none to five or fewer',
      count: mulligan.count,
      before: mulligan.before,
      by_week: mulligan.by_week,
    },
    { key: 'won_at_low_life', label: `Won at ${LOW_LIFE} life or less`, ...saw.won_at_low_life },
  ];
  return rows.filter((row) => row.count > 0 || (row.before ?? 0) > 0);
}

/** "63% won · 30 of 48", or null for a side with no games. */
export function winSideText(side: WinSideRate): { rate: string; detail: string } | null {
  if (!side.games || side.win_rate === null) return null;
  return { rate: `${Math.round(side.win_rate)}%`, detail: `won · ${side.wins} of ${side.games}` };
}

/** "The 30 days before: won 60% on the play, 52% on the draw." */
export function winSidesBeforeText(saw: TrackerSawWins, period: Pick<ReviewPeriod, 'days' | 'before'>): string | null {
  const before = beforeText(period);
  const play = saw.play.before;
  const draw = saw.draw.before;
  if (!before || !play || !draw) return null;
  const part = (side: WinSideRate, name: string) =>
    side.games && side.win_rate !== null ? `${Math.round(side.win_rate)}% on the ${name}` : `no games on the ${name}`;
  return `${capitalize(before)}: won ${part(play, 'play')}, ${part(draw, 'draw')}.`;
}

/** "58% lost · 32 of 55", or "No games" for a side with none. */
export function sideText(side: SideRate): { rate: string; detail: string } | null {
  if (!side.games || side.loss_rate === null) return null;
  return { rate: `${Math.round(side.loss_rate)}%`, detail: `lost · ${side.losses} of ${side.games}` };
}

/** "The 30 days before: lost 40% on the play, 58% on the draw." */
export function sidesBeforeText(saw: TrackerSaw, period: Pick<ReviewPeriod, 'days' | 'before'>): string | null {
  const before = beforeText(period);
  const play = saw.play.before;
  const draw = saw.draw.before;
  if (!before || !play || !draw) return null;
  const part = (side: SideRate, name: string) =>
    side.games && side.loss_rate !== null ? `${Math.round(side.loss_rate)}% on the ${name}` : `no games on the ${name}`;
  return `${capitalize(before)}: lost ${part(play, 'play')}, ${part(draw, 'draw')}.`;
}

/** No reason given on a loss of this period: What repeats shows its empty state. */
export function nothingPicked(data: Pick<ReviewData, 'you_said'>): boolean {
  return !data.you_said.some((row) => row.count > 0);
}

// --- caught up ------------------------------------------------------------------

export function caughtUp(data: Pick<ReviewData, 'losses' | 'to_review'>): boolean {
  return data.losses > 0 && data.to_review === 0;
}

export interface AgreeCard {
  key: string;
  title: string;
  said: { label: string; count: number };
  saw: { label: string; count: number };
  text: string;
  link: { label: string; filter: LossFilter } | null;
}

/** The name a built-in reason has now: the player may have renamed it in Settings. */
export function builtinLabel(options: readonly ReasonOption[], builtin: string): string {
  const key = fold(builtin);
  return options.find((option) => !option.own && fold(option.builtin ?? option.label) === key)?.label ?? builtin;
}

/**
 * "Where you and the tracker agree": your Tilted losses against the losses
 * after two in a row, and your Unlucky losses against the land flags (each
 * under the name you gave the reason). Each card only when both sides have
 * something to compare.
 */
export function agreeCards(losses: readonly ReviewLoss[], options: readonly ReasonOption[] = []): AgreeCard[] {
  const said = (loss: ReviewLoss, label: string) => loss.reasons.some((reason) => fold(reason) === fold(label));
  const cards: AgreeCard[] = [];
  const tiltedName = builtinLabel(options, 'Tilted');
  const unluckyName = builtinLabel(options, 'Unlucky');
  const tilted = losses.filter((loss) => said(loss, tiltedName));
  const streak = losses.filter((loss) => loss.after_two_losses);
  if (tilted.length && streak.length) {
    const both = tilted.filter((loss) => loss.after_two_losses).length;
    const other = streak.length - both;
    cards.push({
      key: 'streaks',
      title: 'Losing streaks',
      said: { label: `You said ${tiltedName}`, count: tilted.length },
      saw: { label: 'After two losses in a row', count: streak.length },
      text: `${both} of your ${tilted.length} ${tiltedName} ${tilted.length === 1 ? 'loss' : 'losses'} came after two losses in a row.${other ? ` ${other} more streak ${other === 1 ? 'loss has' : 'losses have'} another reason.` : ''}`,
      link: { label: `Show the ${streak.length} ${streak.length === 1 ? 'loss' : 'losses'}`, filter: { kind: 'fact', key: 'after_two_losses', label: 'After two losses in a row' } },
    });
  }
  const unlucky = losses.filter((loss) => said(loss, unluckyName));
  const flagged = losses.filter((loss) => landVerdict(loss.flags) !== null);
  if (unlucky.length) {
    const both = unlucky.filter((loss) => landVerdict(loss.flags) !== null).length;
    const normal = unlucky.length - both;
    cards.push({
      key: 'lands',
      title: 'Land draws',
      said: { label: `You said ${unluckyName}`, count: unlucky.length },
      saw: { label: 'Flood, screw or streak', count: flagged.length },
      text: `The tracker flagged ${both} of the ${unlucky.length} you put down to luck.${normal ? ` In the other ${normal}, lands looked normal.` : ''}`,
      link: normal ? { label: `Show the ${normal} that looked normal`, filter: { kind: 'fact', key: 'unlucky_lands_normal', label: `${unluckyName}, lands looked normal`, reason: unluckyName } } : null,
    });
  }
  return cards;
}

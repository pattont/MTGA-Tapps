/**
 * What a shared deck says, read once from the deck page's own payload (the
 * page has it loaded; no request is made for the words): the record, the
 * format when every game in view is one, the period the page is filtered to,
 * the best and toughest matchups as the page's Matchups tiles pick them, and
 * the record on the play and on the draw. So the post and the picture never
 * disagree with the page. Pure; the words are `deckTemplates.ts`.
 */
import type { DeckDetail, SnapshotFilters } from '../api';
import { DECK_HIGHLIGHT_MIN_GAMES, buildSingleDeckGrid, matchupHighlights, type OpponentGrouping } from '../opponentGrid';
import { cleanDeckName } from '../share/deckName';
import { formatInfo } from '../share/shareGame';

/** A win rate is printed only over at least this many decided games. */
export const RATE_MIN_DECIDED = 5;
/** Under this many decided games a deck has no record to post, only its name. */
export const RECORD_MIN_DECIDED = 3;

export interface WinLossFact {
  wins: number;
  losses: number;
}

export interface MatchupFact extends WinLossFact {
  /** The opponent deck as the Matchups section names its row (an archetype name). */
  name: string;
}

export interface DeckShareFacts {
  /** The deck's name as shared: its trailing tags dropped (`cleanDeckName`). */
  deck: string;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  /** "Standard", "Ranked Standard BO3", "MSH Premier Draft"; null for a mix of formats. */
  format: string | null;
  /** The same for a title: "Standard", "Standard Ranked BO3". */
  formatTitle: string | null;
  /** The period inside a sentence: "in the last 30 days", "today", "since 3 Mar 2026"; null for all time. */
  period: string | null;
  /** The period as a label: "Last 30 days", "Today", "Since 3 Mar 2026"; null for all time. */
  periodLabel: string | null;
  best: MatchupFact | null;
  toughest: MatchupFact | null;
  play: WinLossFact | null;
  draw: WinLossFact | null;
  /** The deck's colours, WUBRG letters ('' when unknown). */
  colors: string;
}

/** Decided games: wins and losses (draws and unfinished games are in no rate). */
export const decided = (side: WinLossFact) => side.wins + side.losses;

/** A whole-number win rate over decided games, or null under `RATE_MIN_DECIDED` of them. */
export function winRate(side: WinLossFact): number | null {
  const n = decided(side);
  return n >= RATE_MIN_DECIDED ? Math.round((100 * side.wins) / n) : null;
}

/** "112–80", "2–1–1" with draws. */
export function recordText(side: WinLossFact & { draws?: number }): string {
  return `${side.wins}–${side.losses}${side.draws ? `–${side.draws}` : ''}`;
}

/** "Standard" from "Standard Best-of-3 (Ranked)", "Brawl" from "Brawl (Ranked)"; limited labels keep their set. */
function baseFormat(label: string): string {
  return label
    .replace(/\s*\((?:Ranked|Unranked)\)\s*$/u, '')
    .replace(/\s+Best-of-\d\s*$/u, '')
    .trim();
}

/** The games' format: one label as `formatInfo` words it, else the base every label shares, else none. */
export function formatOf(labels: readonly string[]): { phrase: string; title: string } | null {
  const unique = [...new Set(labels.map((label) => label.trim()).filter(Boolean))];
  if (unique.length === 0) return null;
  if (unique.length === 1) {
    const info = formatInfo(unique[0]);
    return info.phrase ? { phrase: info.phrase, title: info.title } : null;
  }
  const bases = new Set(unique.map(baseFormat));
  if (bases.size !== 1) return null;
  const base = [...bases][0];
  return base ? { phrase: base, title: base } : null;
}

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function dayText(iso: string | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!match) return null;
  return DAY.format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))));
}

/** The page's period in words: a sentence part and a label; both null for all time. */
export function periodOf(filters: SnapshotFilters): { period: string; label: string } | null {
  const since = dayText(filters.since);
  const until = dayText(filters.until);
  if (since && until) return { period: `from ${since} to ${until}`, label: `${since} – ${until}` };
  if (since) return { period: `since ${since}`, label: `Since ${since}` };
  if (until) return { period: `until ${until}`, label: `Until ${until}` };
  const days = filters.days && filters.days > 0 ? Math.floor(filters.days) : 0;
  if (days === 1) return { period: 'today', label: 'Today' };
  if (days > 1) return { period: `in the last ${days} days`, label: `Last ${days} days` };
  return null;
}

/**
 * The facts of the deck page as it is on screen: its payload and filters,
 * and the Matchups grouping the page shows (Archetype unless Exact name was
 * chosen there).
 */
export function deckShareFacts(
  detail: Pick<DeckDetail, 'deck_name' | 'summary' | 'formats' | 'midweek_formats' | 'matchups' | 'matchup_decks' | 'play_draw' | 'deck_colors'>,
  filters: SnapshotFilters = {},
  grouping: OpponentGrouping = 'archetype',
): DeckShareFacts {
  const formats = [...(detail.formats ?? []), ...(detail.midweek_formats ?? [])].filter((row) => row.games > 0);
  const format = formatOf(formats.map((row) => row.format_label));
  const period = periodOf(filters);
  const model = buildSingleDeckGrid(detail.matchups ?? [], detail.matchup_decks, { grouping });
  const { best, toughest } = matchupHighlights(model, DECK_HIGHLIGHT_MIN_GAMES);
  const matchup = (row: typeof best): MatchupFact | null =>
    row ? { name: row.label, wins: row.total.wins, losses: row.total.losses } : null;
  const side = (value: { wins: number; losses: number } | undefined): WinLossFact | null =>
    value ? { wins: Number(value.wins) || 0, losses: Number(value.losses) || 0 } : null;
  return {
    deck: cleanDeckName(detail.deck_name) || 'my deck',
    games: detail.summary.games,
    wins: detail.summary.wins,
    losses: detail.summary.losses,
    draws: detail.summary.draws ?? 0,
    format: format?.phrase ?? null,
    formatTitle: format?.title ?? null,
    period: period?.period ?? null,
    periodLabel: period?.label ?? null,
    best: matchup(best),
    toughest: matchup(toughest),
    play: side(detail.play_draw?.play),
    draw: side(detail.play_draw?.draw),
    colors: detail.deck_colors ?? '',
  };
}

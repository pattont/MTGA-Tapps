/**
 * The game report's view model: everything the PDF shows, shaped from the
 * game payload (`/api/game`) and the report's extras (`/api/game/share`).
 * Pure: no React, no fetching. A section the data cannot support is left out.
 */
import type { AiSavedReview, CardManaMap, GameDetail, GameShare as ApiGameShare } from '../../api';
import { turnOwner } from '../../ai/secondOpinion';
import { normalizeColors } from '../../colorCombos';
import { formatTurnDuration } from '../../format';
import { cardManaCostOf, curveLine, manaCurve } from '../../manaCurve';
import { cleanDeckName } from '../deckName';
import { scrubNames } from '../names';
import { gameFileBase } from '../fileName';
import {
  fileFactsOf,
  matchGameText,
  opponentColorsName,
  opponentCommanderName,
  opponentDeckName,
  shownOpponentDeck,
  turnFacts,
} from '../shareGame';
import { describeEnding, type ReportEnding } from './ending';
import { gameReviewRow, paragraphsOf, type GameReviewRow } from './review';
import { printable, printableName, mulliganText, queueText } from './text';
import { biggestHit, buildTurns, lifeSeries, type EventFact, type TurnRow } from './turns';
import type { ReportPalette, ReportThemeName } from './theme';

/** `GET /api/game/share` with the report's replay facts. */
export type GameShare = ApiGameShare<EventFact>;

export interface ReportOptions {
  theme: ReportThemeName;
  /** Wins in blue with `colorblind`; left out, standard. */
  palette?: ReportPalette;
  hideOpponentName: boolean;
  /**
   * The game's newest saved AI Coach answer (`GET /api/ai-review?kind=game`),
   * printed on its own pages after page 1; left out (null or missing) the
   * report is exactly what it was without one.
   */
  review?: AiSavedReview | null;
}

export interface ReportTile {
  tone?: 'drawScrew';
  label: string;
  value: string;
  extra: string | null;
}

export interface ReportModel {
  theme: ReportThemeName;
  palette: ReportPalette;
  /** The document's title metadata. */
  title: string;
  fileName: string;
  /** "Wed, Aug 12, 2026 · 11:22 PM". */
  dateText: string;
  ending: ReportEnding;
  myDeck: string;
  myColors: string;
  myCommanders: string[];
  /**
   * The player's deck's curve on one line, as the deck page counts it:
   * "Curve: 1 ×11 · 2 ×11 · 3 ×11 · 4 ×3 · average 2.17 · 24 lands of 60";
   * null without the game's deck cards or their costs.
   */
  myCurve: string | null;
  opponentName: string;
  /** The opponent's deck name, else their colours' name; null when neither is known. */
  oppDeck: string | null;
  oppColors: string;
  oppCommanders: string[];
  /** "Named by Deck AI", "Named by you". */
  oppDeckNote: string | null;
  /** "Standard BO1 · Casual", with "Game 2 of 3" for a Bo3 game. */
  formatText: string;
  turnOrder: 'play' | 'draw' | null;
  /** "10 min · 16 turns". */
  lengthText: string;
  hand: { cards: string[]; label: string } | null;
  startingLife: [number, number];
  /** Life before turn 1 and at the end of each turn; null without a timeline. */
  lifePoints: [number, number][] | null;
  compare: [string, string, string][];
  tiles: ReportTile[];
  note: { paragraphs: string[]; tags: string[] } | null;
  /** The saved AI Coach answer for its own pages; null when it is not included. */
  review: GameReviewRow | null;
  turns: TurnRow[];
  /**
   * One plain line about the turn table when the event log disagrees with the
   * game's turns: it stops early ("The log for this game stops at turn 29."),
   * or runs past them, when the table is left out ("Turn by turn is not
   * available for this game.").
   */
  turnNote: string | null;
  /** The game's turns when the log agrees, for the turn pages' heading; null otherwise. */
  turnCount: number | null;
  /** Name → printed cost ("{1}{U}"), for the turn table. */
  cardMana: Record<string, string>;
  /** The card behind each side of the dark header. */
  art: { player: string | null; opponent: string | null };
  /** Every card whose image the report draws: the hand (whole cards) and the backdrop (art crops). */
  images: { cards: string[]; art: string[] };
}

const DECK_NOTES: Record<string, string> = { ai: 'Named by Deck AI', user: 'Named by you' };

function dateText(startedAt: string): string {
  // Stored as local time without a zone, which Date reads as local time.
  const started = new Date(startedAt);
  if (Number.isNaN(started.getTime())) return '';
  const day = started.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const time = started.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${day} · ${time}`;
}

function count(value: number | null | undefined): string {
  return typeof value === 'number' ? String(value) : '—';
}

function plural(value: number, word: string): string {
  return `${value} ${word}${value === 1 ? '' : 's'}`;
}

/**
 * Text the player or an AI wrote, with names out the way every shared text
 * takes them (`share/names`): the player's own name always, the opponent's
 * while hidden. Then only what the font draws.
 */
export function nameScrubber(detail: GameDetail, hideName: boolean): (text: string) => string {
  const rules = {
    opponentName: detail.opponent.display_name,
    playerName: detail.player.display_name,
    hideOpponentName: hideName,
  };
  // Scrubbed composed (scrubNames composes, so a decomposed accent still matches), then
  // cut to what the font draws; scrubbed once more with the names as the font draws
  // them when that differs, so no remnant of a name prints.
  const drawn = { ...rules, opponentName: printable(String(rules.opponentName ?? '')), playerName: printable(String(rules.playerName ?? '')) };
  const again = drawn.opponentName !== String(rules.opponentName ?? '').normalize('NFC') || drawn.playerName !== String(rules.playerName ?? '').normalize('NFC');
  return (text: string) => {
    const once = printable(scrubNames(text, rules));
    return again && (drawn.opponentName || drawn.playerName) ? scrubNames(once, drawn) : once;
  };
}

/**
 * The note with names out (`nameScrubber`), and beside it what decided the
 * game: the reasons picked on it (and the tags of a game from before tags
 * became reasons), each once.
 */
function noteOf(detail: GameDetail, scrub: (text: string) => string): ReportModel['note'] {
  const raw = String(detail.annotation?.note ?? '');
  const paragraphs = paragraphsOf(raw, scrub);
  const seen = new Set<string>();
  const tags = [...(detail.annotation?.tags ?? []), ...(detail.reasons ?? [])]
    .map((tag) => scrub(String(tag)))
    .filter((tag) => {
      const key = tag.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      if (!tag || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  return paragraphs.length || tags.length ? { paragraphs, tags } : null;
}

function drawStatus(detail: GameDetail): Pick<ReportTile, 'value' | 'tone'> {
  const quality = detail.draw_quality;
  if (!quality.total_draws) return { value: 'No Draws' };
  if (quality.is_flood) return { value: 'Flood' };
  if (quality.is_screw || (quality.longest_low_land_drought ?? 0) >= 3) return { value: 'Mana Screw', tone: 'drawScrew' };
  if (quality.is_land_streak) return { value: 'Land streak' };
  return { value: 'Normal' };
}

function tilesOf(detail: GameDetail, startingLife: number): ReportTile[] {
  const quality = detail.draw_quality;
  const tiles: ReportTile[] = [];
  const seen = quality?.total_cards_seen ?? (quality ? detail.opening_hand.length + quality.total_draws : 0);
  if (quality && seen > 0) {
    const lands = quality.lands_seen ?? (quality.opening_lands ?? 0) + quality.land_draws;
    const pct = quality.land_seen_pct ?? (seen ? (100 * lands) / seen : null);
    tiles.push({ label: 'Total Cards Seen', value: String(seen), extra: null });
    const expected = typeof quality.expected_lands_seen === 'number'
      ? `expected ${quality.expected_lands_seen.toFixed(1)}${quality.land_rate_source === 'estimate' ? ' est.' : ''}`
      : null;
    tiles.push({ label: pct === null ? 'Lands Seen' : `Lands Seen (${Math.round(pct)}%)`, value: String(lands), extra: expected });
    tiles.push({ label: 'Draw Status', ...drawStatus(detail), extra: null });
  }
  const hit = biggestHit(detail.timeline ?? [], startingLife);
  if (hit) {
    tiles.push({ label: 'Biggest Hit', value: String(hit.amount), extra: hit.source ? `${hit.source.split(',')[0]}, turn ${hit.turn}` : `turn ${hit.turn}` });
  } else if (quality && seen > 0 && (quality.longest_land_streak ?? 0) > 0) {
    tiles.push({ label: 'Longest Land Streak', value: String(quality.longest_land_streak ?? 0), extra: null });
  }
  return tiles;
}

function compareRows(detail: GameDetail): [string, string, string][] {
  const stats = (role: string) => detail.participant_stats?.find((row) => row.role === role);
  const you = stats('player');
  const opp = stats('opponent');
  const rows: [string, number | string | null | undefined, number | string | null | undefined][] = [
    ['Mulligans', detail.player.mulligans, detail.opponent.mulligans],
    ['Cards drawn', you?.cards_drawn, opp?.cards_drawn],
    ['Cards played', you?.cards_played, opp?.cards_played],
    ['Discarded', you?.cards_discarded, opp?.cards_discarded],
    ['Counters played', you?.counters_played, opp?.counters_played],
    ['Removal played', you?.removal_played, opp?.removal_played],
    // Life lost, never the stored damage_dealt: that also counts damage to
    // creatures and has been seen counting a hit twice.
    ['Life lost', you?.life_lost, opp?.life_lost],
  ];
  const timing = detail.turn_timing;
  const out: [string, string, string][] = rows
    .filter(([, a, b]) => (a !== null && a !== undefined) || (b !== null && b !== undefined))
    .map(([label, a, b]) => [label, count(a as number | null | undefined), count(b as number | null | undefined)]);
  if (timing && (timing.player.avg_seconds !== null || timing.opponent.avg_seconds !== null)) {
    const time = (value: number | null) => (value === null ? '—' : formatTurnDuration(value));
    out.push(['Avg turn', time(timing.player.avg_seconds), time(timing.opponent.avg_seconds)]);
    out.push(['Turn time', time(timing.player.total_seconds), time(timing.opponent.total_seconds)]);
  }
  return out;
}

function cardManaOf(map: CardManaMap | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, entry] of Object.entries(map ?? {})) {
    if (entry?.mana_cost) out[name] = entry.mana_cost;
  }
  return out;
}

/** The game's own deck on one line (`manaCurve.curveLine`); null without its cards or costs. */
function deckCurveLine(detail: GameDetail): string | null {
  const cards = detail.deck_cards ?? [];
  if (!cards.length || !detail.card_mana) return null;
  const line = curveLine(manaCurve(cards, cardManaCostOf(detail.card_mana)));
  return line ? printable(line) : null;
}

export function buildReportModel(detail: GameDetail, share: GameShare, options: ReportOptions): ReportModel {
  const { game, player, opponent } = detail;
  const opponentName = options.hideOpponentName ? 'Opponent' : printableName(opponent.display_name, 'Opponent');
  const startingLife: [number, number] = [player.starting_life ?? 20, opponent.starting_life ?? 20];
  const timeline = detail.timeline ?? [];
  const turnsOf = turnFacts(detail);
  // A log that runs past the game's turns holds another game's events: no table from it.
  const turns = turnsOf.logRunsPast ? [] : buildTurns({ timeline, turns: detail.turns, facts: share.facts, startingLife });
  const lifePoints = turns.length ? lifeSeries(turns, startingLife) : null;
  const finalTurns = turns.length ? turns[turns.length - 1].life : null;
  const ending = describeEnding({
    outcome: game.outcome,
    reason: share.outcome_reason ?? game.outcome_reason,
    // One turn number: the game's, and none at all when the log disagrees with it.
    turn: turnsOf.agree ? (turnsOf.turns ?? turnsOf.logTurn) : null,
    totalTurns: game.total_turns,
    durationSeconds: game.duration_seconds,
    yourLife: player.ending_life ?? finalTurns?.[0],
    theirLife: opponent.ending_life ?? finalTurns?.[1],
  });

  // Deck names as every shared text shows them: without their trailing tags.
  const myDeck = printableName(cleanDeckName(player.deck_name), 'Unknown deck');
  // With the name hidden, their player name is out of their deck name too (the colours' name when nothing is left).
  const oppDeckShown = shownOpponentDeck(opponentDeckName(detail), opponentColorsName(detail), opponent.display_name, options.hideOpponentName);
  const oppDeck = oppDeckShown ? printableName(cleanDeckName(oppDeckShown), '') || null : null;
  // A Brawl game names their commander, which no one named: no note beside it.
  const source = opponentCommanderName(detail)
    ? null
    : opponent.deck_label
      ? opponent.deck_label_source
      : opponent.deck_archetype
        ? 'ai'
        : null;

  const handCards = detail.opening_hand.map((card) => card.display_name).filter(Boolean);
  const mulligans = player.mulligans;
  const hand = handCards.length
    ? {
        cards: handCards,
        label: typeof mulligans === 'number' ? `Kept ${handCards.length} · ${mulliganText(mulligans)}` : `Kept ${handCards.length}`,
      }
    : null;

  const parts = [queueText(game.format_label)];
  const match = matchGameText(detail);
  if (match) parts.push(match);
  const length: string[] = [];
  if (typeof game.duration_seconds === 'number' && game.duration_seconds > 0) {
    length.push(`${Math.max(1, Math.round(game.duration_seconds / 60))} min`);
  }
  if (game.total_turns) length.push(plural(game.total_turns, 'turn'));

  const scrub = nameScrubber(detail, options.hideOpponentName);
  // Whose turn each turn was, from the log's turn headers; unknown when the log is another game's.
  const owner = (turn: number) => (turnsOf.logRunsPast ? null : turnOwner(timeline, turn));
  const review = options.review ? gameReviewRow(options.review, scrub, owner) : null;

  const art = {
    player: share.art?.player ?? null,
    opponent: share.art?.opponent ?? null,
  };
  return {
    theme: options.theme,
    palette: options.palette ?? 'standard',
    title: `Game report – ${myDeck} vs ${opponentName}`,
    fileName: `${gameFileBase(fileFactsOf(detail), options.hideOpponentName)}.pdf`,
    dateText: dateText(game.started_at),
    ending,
    myDeck,
    myColors: normalizeColors(share.player_deck_colors),
    myCommanders: (player.commanders ?? []).map((c) => printable(c.card_name)).filter(Boolean),
    myCurve: deckCurveLine(detail),
    opponentName,
    oppDeck,
    oppColors: normalizeColors(opponent.colors),
    oppCommanders: (opponent.commanders ?? []).map((c) => printable(c.card_name)).filter(Boolean),
    oppDeckNote: (source && DECK_NOTES[source]) || null,
    formatText: parts.filter(Boolean).join(' · '),
    turnOrder: player.went_first === 1 ? 'play' : player.went_first === 0 ? 'draw' : null,
    lengthText: length.join(' · '),
    hand,
    startingLife,
    lifePoints,
    compare: compareRows(detail),
    tiles: tilesOf(detail, startingLife[1]),
    note: noteOf(detail, scrub),
    review,
    turns,
    turnNote: turnsOf.logRunsPast
      ? 'Turn by turn is not available for this game.'
      : turnsOf.logStopsEarly && turnsOf.logTurn !== null
        ? `The log for this game stops at turn ${turnsOf.logTurn}.`
        : null,
    turnCount: turnsOf.agree ? turnsOf.turns : null,
    cardMana: cardManaOf(detail.card_mana),
    art,
    images: {
      cards: [...new Set(handCards)],
      art: [art.player, art.opponent].filter((name): name is string => Boolean(name)),
    },
  };
}

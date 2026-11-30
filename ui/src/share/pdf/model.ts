/**
 * The game report's view model: everything the PDF shows, shaped from the
 * game payload (`/api/game`) and the report's extras (`/api/game/share`).
 * Pure: no React, no fetching. A section the data cannot support is left out.
 */
import type { CardManaMap, GameDetail } from '../../api';
import { normalizeColors } from '../../colorCombos';
import { formatTurnDuration } from '../../format';
import { describeEnding, type ReportEnding } from './ending';
import { printable, printableName, mulliganText, queueText, reportFileName } from './text';
import { biggestHit, buildTurns, lifeSeries, type EventFact, type TurnRow } from './turns';
import type { ReportThemeName } from './theme';

/** `GET /api/game/share` (`src/mtga_tracker/game_share.py`). */
export interface GameShare {
  game_id: string;
  player_deck_colors: string | null;
  ended_turn: number | null;
  outcome_reason: string | null;
  cards: Record<string, { image_url: string | null; art_url: string | null; print: string | null }>;
  art: { player: string | null; opponent: string | null };
  facts: Record<string, EventFact>;
}

export interface ReportOptions {
  theme: ReportThemeName;
  hideOpponentName: boolean;
}

export interface ReportTile {
  label: string;
  value: string;
  extra: string | null;
}

export interface ReportModel {
  theme: ReportThemeName;
  /** The document's title metadata. */
  title: string;
  fileName: string;
  /** "Wed, Aug 12, 2026 · 11:22 PM". */
  dateText: string;
  ending: ReportEnding;
  myDeck: string;
  myColors: string;
  myCommanders: string[];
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
  turns: TurnRow[];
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

/** The opponent's player name out of a note the player wrote, for a report that hides it. */
function withoutName(text: string, name: string | null | undefined): string {
  const clean = String(name ?? '').trim();
  if (clean.length < 3) return text;
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu'), 'Opponent');
}

function noteOf(detail: GameDetail, hideName: boolean): ReportModel['note'] {
  const raw = String(detail.annotation?.note ?? '');
  const scrub = (text: string) => printable(hideName ? withoutName(text, detail.opponent.display_name) : text);
  const paragraphs = raw
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((part) => scrub(part.split('\n').map((line) => line.trim()).join('\n')))
    .filter(Boolean);
  const tags = (detail.annotation?.tags ?? []).map((tag) => scrub(String(tag))).filter(Boolean);
  return paragraphs.length || tags.length ? { paragraphs, tags } : null;
}

function drawStatus(detail: GameDetail): string {
  const quality = detail.draw_quality;
  if (!quality.total_draws) return 'No Draws';
  if (quality.is_flood) return 'Flood';
  if (quality.is_screw || (quality.longest_low_land_drought ?? 0) >= 3) return 'Mana Screw';
  if (quality.is_land_streak) return 'Land streak';
  return 'Normal';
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
    tiles.push({ label: 'Draw Status', value: drawStatus(detail), extra: null });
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

function matchText(detail: GameDetail): string | null {
  const number = detail.game.game_number;
  if ((detail.game.best_of ?? 1) < 2 || !number) return null;
  const games = detail.match_games?.length ?? 0;
  return games >= number ? `Game ${number} of ${games}` : `Game ${number}`;
}

function cardManaOf(map: CardManaMap | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, entry] of Object.entries(map ?? {})) {
    if (entry?.mana_cost) out[name] = entry.mana_cost;
  }
  return out;
}

export function buildReportModel(detail: GameDetail, share: GameShare, options: ReportOptions): ReportModel {
  const { game, player, opponent } = detail;
  const opponentName = options.hideOpponentName ? 'Opponent' : printableName(opponent.display_name, 'Opponent');
  const startingLife: [number, number] = [player.starting_life ?? 20, opponent.starting_life ?? 20];
  const timeline = detail.timeline ?? [];
  const turns = buildTurns({ timeline, turns: detail.turns, facts: share.facts, startingLife });
  const lifePoints = turns.length ? lifeSeries(turns, startingLife) : null;
  const finalTurns = turns.length ? turns[turns.length - 1].life : null;
  const ending = describeEnding({
    outcome: game.outcome,
    reason: share.outcome_reason ?? game.outcome_reason,
    turn: share.ended_turn ?? (turns.length ? turns[turns.length - 1].turn : game.total_turns),
    totalTurns: game.total_turns,
    durationSeconds: game.duration_seconds,
    yourLife: player.ending_life ?? finalTurns?.[0],
    theirLife: opponent.ending_life ?? finalTurns?.[1],
  });

  const myDeck = printableName(player.deck_name, 'Unknown deck');
  const colorName = opponent.color_label ?? null;
  const shownName = opponent.deck_label ?? opponent.deck_archetype ?? null;
  const oppDeckRaw = shownName || colorName;
  const oppDeck = oppDeckRaw ? printableName(oppDeckRaw, '') || null : null;
  const source = opponent.deck_label ? opponent.deck_label_source : opponent.deck_archetype ? 'ai' : null;

  const handCards = detail.opening_hand.map((card) => card.display_name).filter(Boolean);
  const mulligans = player.mulligans;
  const hand = handCards.length
    ? {
        cards: handCards,
        label: typeof mulligans === 'number' ? `Kept ${handCards.length} · ${mulliganText(mulligans)}` : `Kept ${handCards.length}`,
      }
    : null;

  const parts = [queueText(game.format_label)];
  const match = matchText(detail);
  if (match) parts.push(match);
  const length: string[] = [];
  if (typeof game.duration_seconds === 'number' && game.duration_seconds > 0) {
    length.push(`${Math.max(1, Math.round(game.duration_seconds / 60))} min`);
  }
  if (game.total_turns) length.push(plural(game.total_turns, 'turn'));

  const art = {
    player: share.art?.player ?? null,
    opponent: share.art?.opponent ?? null,
  };
  return {
    theme: options.theme,
    title: `Game report – ${myDeck} vs ${opponentName}`,
    fileName: reportFileName(player.deck_name, oppDeckRaw, game.started_at),
    dateText: dateText(game.started_at),
    ending,
    myDeck,
    myColors: normalizeColors(share.player_deck_colors),
    myCommanders: (player.commanders ?? []).map((c) => printable(c.card_name)).filter(Boolean),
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
    note: noteOf(detail, options.hideOpponentName),
    turns,
    cardMana: cardManaOf(detail.card_mana),
    art,
    images: {
      cards: [...new Set(handCards)],
      art: [art.player, art.opponent].filter((name): name is string => Boolean(name)),
    },
  };
}

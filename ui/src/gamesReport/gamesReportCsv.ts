import type { AllGamesRow } from '../api';
import { drawStatusOf } from '../drawStatus';
import { matchOutcome } from '../matchResult';
import { DRAW_WORDS, playOrDraw } from './gamesReportModel';
import { gamePagesOrder } from './selectedGames';
import { startDownload } from './pdf/download';

type Value = string | number | null | undefined;
type Column = [string, (game: AllGamesRow) => Value];

// Explicit fields only. Never copy notes, search terms or other payload fields.
const COLUMNS: Column[] = [
  ['Started', g => g.started_at],
  ['Deck', g => g.deck_name],
  ['Deck colors', g => g.deck_colors],
  ['Opponent colors', g => g.opp_colors],
  ['Format', g => g.format_label],
  ['Best of', g => g.best_of],
  ['Game number', g => g.game_number],
  ['Game result', g => g.outcome],
  ['Match result', g => g.best_of === 3 ? matchOutcome(g, null) : g.outcome],
  ['Play or draw', g => playOrDraw(g.went_first)],
  ['Mulligans', g => g.mulligans],
  ['Turns', g => g.total_turns],
  ['Duration (seconds)', g => g.duration_seconds],
  ['Cards seen', g => g.cards_seen],
  ['Lands seen', g => g.lands_seen],
  ['Lands seen (%)', g => g.land_seen_pct],
  ['Draw status', g => g.cards_seen ? DRAW_WORDS[drawStatusOf(g)] : null],
  ['Commanders', g => g.commanders?.join(' & ') || g.player_commander],
  ['Opponent commanders', g => g.opponent_commanders?.join(' & ') || g.opponent_commander],
  ['Match ID', g => g.match_id],
  ['Game ID', g => g.game_id],
];

function cell(value: Value): string {
  if (value == null) return '';
  if (typeof value === 'number') return String(value);
  // CSV quotes alone don't stop a spreadsheet from evaluating a deck or player name.
  const text = /^\s*[=+@-]|^[\t\r\n]/u.test(value) ? "'" + value : value;
  return /[",\r\n]/u.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function gamesReportCsv(rows: AllGamesRow[], hideNames: boolean): string {
  const columns = [...COLUMNS];
  if (!hideNames) columns.push(['Opponent name', g => g.opponent_name]);
  const lines = [columns.map(([label]) => cell(label)).join(',')];
  for (const game of gamePagesOrder(rows)) {
    lines.push(columns.map(([, read]) => cell(read(game))).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

export function downloadGamesCsv(rows: AllGamesRow[], hideNames: boolean, fileBase: string) {
  // The UTF-8 signature lets Excel recognize non-ASCII names on open.
  const blob = new Blob(['\uFEFF', gamesReportCsv(rows, hideNames)], { type: 'text/csv;charset=utf-8' });
  startDownload(blob, fileBase + '.csv');
}

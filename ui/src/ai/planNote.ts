import type { PlanLine, SideboardPlan } from '../sideboardApi';
import { countLine } from '../sideboardGuide';
import { SUGGESTED_PREFIX, trimTo } from './sideboardSuggestion';

type Order = 'Play' | 'Draw';
type Variant = { orders: Order[]; added: string[]; removed: string[]; matches: boolean };

// suggestedNote writes comma-separated counts. A comma in a legendary
// creature's name is part of that name, not the start of another swap.
function cards(text: string) {
  return text ? text.split(/, (?=\d+ )/u) : [];
}

function same(a: string[], b: string[]) {
  const sorted = [...b].sort();
  return a.length === b.length && [...a].sort().every((line, i) => line === sorted[i]);
}

function saved(lines: PlanLine[]) {
  return lines.map(line => `${line.quantity} ${line.name}`);
}

/** Read only the leading swap lists produced by suggestedNote. A user may
 * have edited the cards since accepting the suggestion. */
function swapLists(text: string, plan: SideboardPlan) {
  const variants: Variant[] = [];
  for (const order of ['Play and draw', 'Play', 'Draw'] as const) {
    const match = /^(Play and draw|Play|Draw) — in (.*?)\. Out (.*?)\.(?=\s|$)/u.exec(text);
    if (!match || match[1] !== order) continue;
    const added = cards(match[2]);
    const removed = cards(match[3]);
    text = text.slice(match[0].length).trimStart();
    const orders: Order[] = order === 'Play and draw' ? ['Play', 'Draw'] : [order];
    const first = variants[0];
    if (first && same(first.added, added) && same(first.removed, removed)) {
      first.orders.push(...orders);
    } else {
      const matches = same(added, saved(plan.cards_in)) && same(removed, saved(plan.cards_out));
      variants.push({ orders, added, removed, matches });
    }
    if (order === 'Play and draw') break;
  }
  return { variants, text };
}

const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
const action = /^(?:keep|use|hold|save|avoid|cut|bring|prioritize|protect|target|remove|on the (?:play|draw)|if|when)\b/iu;

// The matchup and post-swap size already appear above the notes. Keep
// conditions and conflicting sizes, even when the suggestion is old.
function concise(line: string, total: number) {
  let text = line.replace(/^Next time against (?:this|the) [^,]+ (?:group|deck|archetype), /iu, '');
  const size = /^use a (\d+)-card (?:configuration|deck|list) and (.+)$/iu.exec(text);
  if (size && Number(size[1]) === total && action.test(size[2])) text = size[2];
  return trimTo(text.charAt(0).toUpperCase() + text.slice(1), 140);
}

/** Summarize the saved text only. Editing, sharing with the Coach and the
 * overlay still receive the original note, including the player's writing. */
export function planNote(plan: SideboardPlan) {
  const note = plan.note;
  if (!note?.startsWith(SUGGESTED_PREFIX + ', ')) return null;
  const dated = note.slice(SUGGESTED_PREFIX.length + 2).match(/^([^\n]{1,40}?)\.(?=\s|$)(?!\s*\d+\.)/u);
  if (!dated) return null;
  const rest = note.slice(SUGGESTED_PREFIX.length + 2 + dated[0].length).trimStart();
  const [body, personal] = rest.split(/\r?\n\r?\nYour earlier note: ([\s\S]*)/u);
  const { variants, text } = swapLists(body, plan);
  const [advice, watch] = text.split(/\bWatch for: ([\s\S]*)/u);
  const watchFor = watch?.trim().replace(/\.$/u, '').split('; ').filter(Boolean) ?? [];
  const points = Array.from(sentences.segment(advice), ({ segment }) => segment.trim()).filter(Boolean);
  // Prefer actionable lines over sample-size caveats. Keep the original
  // wording and the complete reasoning available behind the disclosure.
  const total = countLine(plan.base_main_count ?? 0, plan.cards_in, plan.cards_out).total;
  const brief = points.map(line => concise(line, total))
    .sort((a, b) => Number(action.test(b)) - Number(action.test(a)))
    .slice(0, 2);
  const more = points.length > brief.length || brief.some(line => !points.includes(line));
  return { date: dated[1], variants, brief, points, watchFor, personal, more };
}

// Both Coach entry points save the same format (ui/src/ai/sideboardSuggestion.ts).
// Pick excerpts locally, including for plans saved before the popup existed.
type Point = { label?: 'Play' | 'Draw' | 'Watch'; text: string };

const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
const sharedSwaps = /^Play and draw — in /i;
const action = /^(?:keep|hold|save|use|avoid|don't|do not|prioritize|protect|target|kill|remove|answer|trade|wait|leave|play around|if|when)\b/i;
const heading = /^(?:on (?:the )?)?(play|draw)(?:\s*[:—–]\s*|,\s+|\s+-\s+)(.+)$/i;

function pointsOf(text: string): Point[] {
  const points: Point[] = [];
  const [body, watch] = text.split(/\bWatch for:\s*([\s\S]*)/i);
  const lines = body.replace(/(?:;|,(?=\s+on the (?:play|draw)[:,]))\s+/gi, '.\n');
  for (const { segment } of sentences.segment(lines)) {
    const line = segment.trim().replace(/^[-•*]\s+/, '');
    if (!line) continue;
    const previous = points.at(-1);
    // The shared list keeps its heading in the text. Keep its cuts with it too.
    if (previous && /^Out /.test(line) && (previous.label
      ? /^in /i.test(previous.text)
      : sharedSwaps.test(previous.text))) {
      previous.text += ' ' + line;
      continue;
    }
    const side = heading.exec(line);
    const label = side ? (/^play$/i.test(side[1]) ? 'Play' : 'Draw') : undefined;
    const advice = side?.[2] ?? line;
    points.push({ label, text: advice[0].toUpperCase() + advice.slice(1) });
  }
  if (watch?.trim()) points.push({ label: 'Watch', text: watch.trim().replace(/;\s+/g, ' · ') });
  return points;
}

export function sideboardNotes(note: string | null) {
  // Dates are localized and may themselves contain periods.
  const prefix = note?.match(/^Suggested by AI, [^\n]{1,40}?\.(?=\s|$)(?!\s*\d+\.)/);
  if (!note || !prefix) return null;
  const [body, personal] = note.slice(prefix[0].length).split(/\r?\n\r?\nYour earlier note: ([\s\S]*)/);
  const all = pointsOf(body);
  const general = all.filter(p => !p.label && (all.length === 1 || !sharedSwaps.test(p.text)));
  const tactics = general.filter(p => action.test(p.text));
  // Prefer decisions over matchup background or a repeat of the swap list.
  const play = all.find(p => p.label === 'Play');
  const draw = all.find(p => p.label === 'Draw');
  const watch = all.find(p => p.label === 'Watch');
  const labeled = [play, draw, watch].filter((p): p is Point => !!p);
  const picks = tactics.length ? tactics : general;
  const brief = [...picks.slice(0, Math.min(2, 4 - labeled.length)), ...labeled];
  const more = brief.length < all.length || brief.some(p => p.text.length > 100);
  return { brief, all, personal, more };
}

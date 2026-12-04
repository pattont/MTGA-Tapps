/**
 * The game page's AI Coach & Notes: the pure rules that tie the note to the
 * AI Coach. The note is the only free-text box; when the player asks, its
 * text goes as the question when it fits the question cap, and a takeaway can
 * be added to it as a line of its own.
 */

/** The note's cap, as the textarea and the tracker keep it. */
export const NOTE_MAX = 4000;

/** The longest question the tracker sends (`ai_prompts.QUESTION_MAX`). */
export const QUESTION_MAX = 600;

/**
 * What a click on Ask sends as the question: the note's text (trimmed) when
 * it is at most the question cap; nothing when the note is empty or longer
 * (the model still reads the saved note as the player's note).
 */
export function questionFromNote(note: string): string {
  const text = note.trim();
  return text.length > 0 && text.length <= QUESTION_MAX ? text : '';
}

/** The Tags box as the tracker stores it: comma-separated, each trimmed, empties dropped. */
export function parseTags(text: string): string[] {
  return text
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

/** The note and tags as a save would store them, to tell whether anything changed. */
export function storedForm(note: string, tags: string): { note: string; tags: string } {
  return { note: note.trim(), tags: parseTags(tags).join(', ') };
}

export function annotationChanged(
  draft: { note: string; tags: string },
  saved: { note: string; tags: string },
): boolean {
  const now = storedForm(draft.note, draft.tags);
  const before = storedForm(saved.note, saved.tags);
  return now.note !== before.note || now.tags !== before.tags;
}

/** Whether the note already holds this exact text. */
export function noteHolds(note: string, text: string): boolean {
  const line = text.trim();
  return line.length > 0 && note.includes(line);
}

export type AppendResult =
  | { kind: 'added'; note: string }
  | { kind: 'already' }
  | { kind: 'too-long' }
  | { kind: 'empty' };

/**
 * A takeaway added to the note: on a line of its own after what the player
 * wrote, never twice, and never past the note's cap (then nothing is added).
 */
export function appendToNote(note: string, text: string, max: number = NOTE_MAX): AppendResult {
  const line = text.trim();
  if (!line) return { kind: 'empty' };
  if (noteHolds(note, line)) return { kind: 'already' };
  const before = note.trimEnd();
  const next = before ? `${before}\n${line}` : line;
  if (next.length > max) return { kind: 'too-long' };
  return { kind: 'added', note: next };
}

/** Whether the full answer (key moments, what it could not see, earlier answers) is open. */
export const FULL_ANSWER_STORAGE_KEY = 'tapps.aiCoach.fullAnswer';

export function readFullAnswer(): boolean {
  try {
    return window.localStorage.getItem(FULL_ANSWER_STORAGE_KEY) === 'open';
  } catch {
    return false;
  }
}

export function writeFullAnswer(open: boolean): void {
  try {
    window.localStorage.setItem(FULL_ANSWER_STORAGE_KEY, open ? 'open' : 'closed');
  } catch {
    // A private window: the choice lasts this page only.
  }
}

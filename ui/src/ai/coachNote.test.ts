import { beforeEach, describe, expect, it } from 'vitest';
import {
  FULL_ANSWER_STORAGE_KEY,
  NOTE_MAX,
  QUESTION_MAX,
  appendToNote,
  noteHolds,
  noteChanged,
  questionFromNote,
  storedNote,
  readFullAnswer,
  writeFullAnswer,
} from './coachNote';

describe('questionFromNote', () => {
  it('sends the note, trimmed, as the question when it fits the cap', () => {
    expect(questionFromNote('  Should I have kept this hand?\n')).toBe('Should I have kept this hand?');
    expect(questionFromNote('x'.repeat(QUESTION_MAX))).toHaveLength(QUESTION_MAX);
  });

  it('sends no question for an empty note or one past the cap', () => {
    expect(questionFromNote('')).toBe('');
    expect(questionFromNote('   \n ')).toBe('');
    expect(questionFromNote('x'.repeat(QUESTION_MAX + 1))).toBe('');
  });
});

describe('the note as saved', () => {
  it('tells a change from the same text with other spacing around it', () => {
    expect(storedNote('  Kept a two-lander. \n')).toBe('Kept a two-lander.');
    expect(noteChanged('Kept a two-lander.  ', 'Kept a two-lander.')).toBe(false);
    expect(noteChanged('Kept a two-lander!', 'Kept a two-lander.')).toBe(true);
  });
});

describe('appendToNote', () => {
  it('adds a takeaway on a new line after what was written', () => {
    expect(appendToNote('Kept a two-lander.\n\n', '  Mulligan two-landers on the draw. ')).toEqual({
      kind: 'added',
      note: 'Kept a two-lander.\nMulligan two-landers on the draw.',
    });
    expect(appendToNote('', 'Keep the curve.')).toEqual({ kind: 'added', note: 'Keep the curve.' });
  });

  it('never adds the same text twice', () => {
    expect(appendToNote('Kept.\nKeep the curve.', 'Keep the curve.')).toEqual({ kind: 'already' });
    expect(noteHolds('Kept.\nKeep the curve.', ' Keep the curve. ')).toBe(true);
    expect(noteHolds('Kept.', '')).toBe(false);
  });

  it('adds nothing when the note would pass its cap', () => {
    const full = 'x'.repeat(NOTE_MAX - 5);
    expect(appendToNote(full, 'Too long')).toEqual({ kind: 'too-long' });
    expect(appendToNote('x'.repeat(NOTE_MAX - 5), 'four')).toEqual({ kind: 'added', note: `${'x'.repeat(NOTE_MAX - 5)}\nfour` });
    expect(appendToNote('Kept.', '  ')).toEqual({ kind: 'empty' });
  });
});

describe('the full answer', () => {
  beforeEach(() => window.localStorage.clear());

  it('is closed until opened, and remembered', () => {
    expect(readFullAnswer()).toBe(false);
    writeFullAnswer(true);
    expect(window.localStorage.getItem(FULL_ANSWER_STORAGE_KEY)).toBe('open');
    expect(readFullAnswer()).toBe(true);
    writeFullAnswer(false);
    expect(readFullAnswer()).toBe(false);
  });
});

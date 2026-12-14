/**
 * Game Detail's note, saved on its own: when the box loses focus with a
 * change, before the AI Coach is asked, when a takeaway is added, and (best
 * effort) when the page is left with unsaved text. Never on every keystroke.
 * Saves go one at a time; a save asked for while one is on its way waits for
 * it and then sends only what is still unsaved.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { saveGameAnnotation, saveGameAnnotationOnLeave } from './api';
import { appendToNote, noteChanged, storedNote } from './ai/coachNote';

export type NoteSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

/** What adding a takeaway did: added (and saved), already in the note, too long, or a failed save. */
export type NoteAppendOutcome = 'added' | 'already' | 'too-long' | 'error';

export interface GameNote {
  note: string;
  setNote: (value: string) => void;
  /** Saving, saved here, or the last save failed; "saved" only while nothing has changed since. */
  status: NoteSaveStatus;
  error: string | null;
  /** The note as last saved here (null until a save): the Share dialog reads it. */
  savedNote: string | null;
  /** Bumped by every save, so what depends on the stored note (the AI Coach's estimate) reads again. */
  version: number;
  /** The game's stored note, once, as the page first loads the game. */
  load: (note: string) => void;
  /** Saves when anything changed; true when nothing is left unsaved. */
  save: () => Promise<boolean>;
  /** Adds a line to the note and saves at once. */
  append: (text: string) => Promise<NoteAppendOutcome>;
}

export function useGameNote(gameId: string): GameNote {
  const [note, setNoteState] = useState('');
  const [stored, setStored] = useState<string | null>(null);
  const [status, setStatus] = useState<NoteSaveStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  // The latest values for the save, the page-leave send and the cleanup.
  const draft = useRef('');
  const storedRef = useRef<string | null>(null);
  const inflight = useRef<Promise<boolean> | null>(null);

  const setNote = useCallback((value: string) => {
    draft.current = value;
    setNoteState(value);
  }, []);

  const load = useCallback((loadedNote: string) => {
    if (storedRef.current !== null) return;
    storedRef.current = storedNote(loadedNote);
    setStored(storedRef.current);
    draft.current = loadedNote;
    setNoteState(loadedNote);
  }, []);

  const dirty = () => storedRef.current !== null && noteChanged(draft.current, storedRef.current);

  const save = useCallback(async (): Promise<boolean> => {
    while (inflight.current) await inflight.current;
    if (storedRef.current === null) return true;
    if (!dirty()) return true;
    const sending = draft.current;
    const run = (async () => {
      setStatus('saving');
      try {
        const answer = await saveGameAnnotation(gameId, sending.trim());
        storedRef.current = storedNote(answer.note);
        setStored(storedRef.current);
        setSavedNote(answer.note);
        setVersion((value) => value + 1);
        // The box takes the stored form unless the player typed on meanwhile.
        if (draft.current === sending) setNote(answer.note);
        setStatus('saved');
        setError(null);
        return true;
      } catch (reason: unknown) {
        setError(reason instanceof Error ? reason.message : null);
        setStatus('error');
        return false;
      }
    })();
    inflight.current = run;
    try {
      return await run;
    } finally {
      inflight.current = null;
    }
  }, [gameId, setNote]);

  const append = useCallback(
    async (text: string): Promise<NoteAppendOutcome> => {
      const result = appendToNote(draft.current, text);
      if (result.kind === 'already' || result.kind === 'empty') return 'already';
      if (result.kind === 'too-long') return 'too-long';
      setNote(result.note);
      return (await save()) ? 'added' : 'error';
    },
    [save, setNote],
  );

  // Leaving with unsaved text: the tab closing or reloading, or another page of the dashboard.
  useEffect(() => {
    const sendOnLeave = () => {
      if (storedRef.current === null || !noteChanged(draft.current, storedRef.current)) return;
      const sending = storedNote(draft.current);
      saveGameAnnotationOnLeave(gameId, sending);
      storedRef.current = sending;
    };
    window.addEventListener('pagehide', sendOnLeave);
    return () => {
      window.removeEventListener('pagehide', sendOnLeave);
      sendOnLeave();
    };
  }, [gameId]);

  const changed = stored !== null && noteChanged(note, stored);
  const shownStatus: NoteSaveStatus = status === 'saved' && changed ? 'idle' : status;

  return useMemo(
    () => ({ note, setNote, status: shownStatus, error, savedNote, version, load, save, append }),
    [note, setNote, shownStatus, error, savedNote, version, load, save, append],
  );
}

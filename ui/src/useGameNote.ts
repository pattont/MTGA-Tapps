/**
 * Game Detail's note and tags, saved on their own: when a field loses focus
 * with a change, before the AI Coach is asked, when a takeaway is added, and
 * (best effort) when the page is left with unsaved text. Never on every
 * keystroke. Saves go one at a time; a save asked for while one is on its way
 * waits for it and then sends only what is still unsaved.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { saveGameAnnotation, saveGameAnnotationOnLeave } from './api';
import { annotationChanged, appendToNote, parseTags, storedForm } from './ai/coachNote';

export type NoteSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

/** What adding a takeaway did: added (and saved), already in the note, too long, or a failed save. */
export type NoteAppendOutcome = 'added' | 'already' | 'too-long' | 'error';

export interface GameNote {
  note: string;
  tags: string;
  setNote: (value: string) => void;
  setTags: (value: string) => void;
  /** Saving, saved here, or the last save failed; "saved" only while nothing has changed since. */
  status: NoteSaveStatus;
  error: string | null;
  /** The note as last saved here (null until a save): the Share dialog reads it. */
  savedNote: string | null;
  /** Bumped by every save, so what depends on the stored note (the AI Coach's estimate) reads again. */
  version: number;
  /** The game's stored note and tags, once, as the page first loads the game. */
  load: (note: string, tags: string[]) => void;
  /** Saves when anything changed; true when nothing is left unsaved. */
  save: () => Promise<boolean>;
  /** Adds a line to the note and saves at once. */
  append: (text: string) => Promise<NoteAppendOutcome>;
}

export function useGameNote(gameId: string): GameNote {
  const [note, setNoteState] = useState('');
  const [tags, setTagsState] = useState('');
  const [stored, setStored] = useState<{ note: string; tags: string } | null>(null);
  const [status, setStatus] = useState<NoteSaveStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  // The latest values for the save, the page-leave send and the cleanup.
  const draft = useRef({ note: '', tags: '' });
  const storedRef = useRef<{ note: string; tags: string } | null>(null);
  const inflight = useRef<Promise<boolean> | null>(null);

  const setNote = useCallback((value: string) => {
    draft.current = { ...draft.current, note: value };
    setNoteState(value);
  }, []);
  const setTags = useCallback((value: string) => {
    draft.current = { ...draft.current, tags: value };
    setTagsState(value);
  }, []);

  const load = useCallback((loadedNote: string, loadedTags: string[]) => {
    if (storedRef.current) return;
    const tagText = loadedTags.join(', ');
    storedRef.current = storedForm(loadedNote, tagText);
    setStored(storedRef.current);
    draft.current = { note: loadedNote, tags: tagText };
    setNoteState(loadedNote);
    setTagsState(tagText);
  }, []);

  const dirty = () => storedRef.current !== null && annotationChanged(draft.current, storedRef.current);

  const save = useCallback(async (): Promise<boolean> => {
    while (inflight.current) await inflight.current;
    if (!storedRef.current) return true;
    if (!dirty()) return true;
    const sending = { ...draft.current };
    const run = (async () => {
      setStatus('saving');
      try {
        const answer = await saveGameAnnotation(gameId, sending.note.trim(), parseTags(sending.tags));
        storedRef.current = storedForm(answer.note, answer.tags.join(', '));
        setStored(storedRef.current);
        setSavedNote(answer.note);
        setVersion((value) => value + 1);
        // The fields take the stored form unless the player typed on meanwhile.
        if (draft.current.note === sending.note) setNote(answer.note);
        if (draft.current.tags === sending.tags) setTags(answer.tags.join(', '));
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
  }, [gameId, setNote, setTags]);

  const append = useCallback(
    async (text: string): Promise<NoteAppendOutcome> => {
      const result = appendToNote(draft.current.note, text);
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
      if (!storedRef.current || !annotationChanged(draft.current, storedRef.current)) return;
      const sending = storedForm(draft.current.note, draft.current.tags);
      saveGameAnnotationOnLeave(gameId, sending.note, parseTags(sending.tags));
      storedRef.current = sending;
    };
    window.addEventListener('pagehide', sendOnLeave);
    return () => {
      window.removeEventListener('pagehide', sendOnLeave);
      sendOnLeave();
    };
  }, [gameId]);

  const changed = stored !== null && annotationChanged({ note, tags }, stored);
  const shownStatus: NoteSaveStatus = status === 'saved' && changed ? 'idle' : status;

  return useMemo(
    () => ({ note, tags, setNote, setTags, status: shownStatus, error, savedNote, version, load, save, append }),
    [note, tags, setNote, setTags, shownStatus, error, savedNote, version, load, save, append],
  );
}

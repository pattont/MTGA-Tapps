import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_SELECTED,
  SELECTION_STORAGE_KEY,
  clearSelection,
  parseSelection,
  pruneSelection,
  pruned,
  readSelection,
  selectionText,
  toggleSelected,
  toggled,
  unselect,
  useReviewSelection,
  writeSelection,
} from './reviewSelection';

afterEach(() => {
  clearSelection();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('parseSelection', () => {
  it('reads a stored list of ids in order, without repeats or blanks', () => {
    expect(parseSelection('["b","a","b","",3,null,"c"]')).toEqual(['b', 'a', 'c']);
  });

  it('reads anything else as nothing ticked', () => {
    for (const raw of [null, '', 'not json', '{"a":1}', '"a"', '42', 'null']) {
      expect(parseSelection(raw)).toEqual([]);
    }
  });

  it('keeps at most the cap', () => {
    const many = Array.from({ length: MAX_SELECTED + 20 }, (_, index) => `g${index}`);
    expect(parseSelection(JSON.stringify(many))).toHaveLength(MAX_SELECTED);
  });
});

describe('toggled and pruned', () => {
  it('adds a game at the end, once, and takes it off', () => {
    expect(toggled(['a'], 'b', true)).toEqual(['a', 'b']);
    expect(toggled(['a', 'b'], 'b', true)).toEqual(['a', 'b']);
    expect(toggled(['a', 'b'], 'a', false)).toEqual(['b']);
    expect(toggled(['a'], 'z', false)).toEqual(['a']);
  });

  it('does nothing for a tick past the cap', () => {
    const full = Array.from({ length: MAX_SELECTED }, (_, index) => `g${index}`);
    expect(toggled(full, 'one-more', true)).toEqual(full);
    expect(toggled(full, 'g0', false)).toHaveLength(MAX_SELECTED - 1);
  });

  it('keeps only the games still there, in their order', () => {
    expect(pruned(['c', 'a', 'b'], ['a', 'c'])).toEqual(['c', 'a']);
  });

  it('words the count', () => {
    expect(selectionText(1)).toBe('1 selected');
    expect(selectionText(3)).toBe('3 selected');
  });
});

describe('the stored selection', () => {
  it('lives in sessionStorage, and an empty one leaves no key', () => {
    expect(toggleSelected('a', true)).toBe(true);
    toggleSelected('b', true);
    expect(window.sessionStorage.getItem(SELECTION_STORAGE_KEY)).toBe('["a","b"]');
    expect(readSelection()).toEqual(['a', 'b']);
    toggleSelected('a', false);
    toggleSelected('b', false);
    expect(window.sessionStorage.getItem(SELECTION_STORAGE_KEY)).toBeNull();
  });

  it('survives bad stored text', () => {
    window.sessionStorage.setItem(SELECTION_STORAGE_KEY, '{oops');
    expect(readSelection()).toEqual([]);
    toggleSelected('a', true);
    expect(readSelection()).toEqual(['a']);
  });

  it('refuses a tick past the cap', () => {
    writeSelection(Array.from({ length: MAX_SELECTED }, (_, index) => `g${index}`));
    expect(toggleSelected('one-more', true)).toBe(false);
    expect(readSelection()).toHaveLength(MAX_SELECTED);
    expect(readSelection()).not.toContain('one-more');
  });

  it('drops games no longer in the history', () => {
    writeSelection(['a', 'b', 'c']);
    expect(pruneSelection(['c', 'a', 'x'])).toEqual(['a', 'c']);
    unselect(['c']);
    expect(readSelection()).toEqual(['a']);
  });

  it('works for the page when the browser will not store it', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    toggleSelected('a', true);
    expect(readSelection()).toEqual(['a']);
    vi.restoreAllMocks();
    clearSelection();
    expect(readSelection()).toEqual([]);
  });
});

describe('useReviewSelection', () => {
  it('keeps every reader current at once', () => {
    const one = renderHook(() => useReviewSelection());
    const two = renderHook(() => useReviewSelection());
    expect(one.result.current.count).toBe(0);
    act(() => {
      one.result.current.toggle('a', true);
    });
    expect(two.result.current.ids).toEqual(['a']);
    expect(two.result.current.has('a')).toBe(true);
    act(() => two.result.current.clear());
    expect(one.result.current.count).toBe(0);
  });

  it('reads what an earlier page left', () => {
    writeSelection(['x', 'y']);
    const { result } = renderHook(() => useReviewSelection());
    expect(result.current.ids).toEqual(['x', 'y']);
    expect(result.current.atCap).toBe(false);
  });
});

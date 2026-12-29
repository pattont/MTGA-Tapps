import { expect, it } from 'vitest';
import { reviewResults } from './deckDuplicateGroups';

const deck = (id: string, name = 'Control') => ({ id, name, version: id });

it('keeps all renamed copies together across page boundaries and labels repeated names only once', () => {
  const left = deck('first', 'Another name');
  const pairs = Array.from({ length: 35 }, (_, i) => ({
    left, right: deck(String(i)), kind: 'exact' as const, percent: 100,
  }));
  const result = reviewResults({ checked: 36, pairs }, new Map());
  expect(result.groups).toHaveLength(1);
  const copies = result.groups[0].decks;
  expect(copies).toHaveLength(36);
  expect(copies[0].name).toBe('Another name');
  expect(new Set(copies.map(d => d.name)).size).toBe(36);
  expect(result.copies.get('34')).toHaveLength(36);
});

it('shows every version with a shared name once, including a copy with identical cards', () => {
  const left = deck('a');
  const result = reviewResults({ checked: 4, pairs: [
    { kind: 'exact', left, right: deck('b'), percent: 100 },
    { kind: 'similar', left, right: deck('c'), percent: 95 },
    { kind: 'name', left, right: deck('d'), percent: 20 },
  ] }, new Map());
  expect(result.groups.map(g => g.kind)).toEqual(['exact', 'similar', 'name']);
  expect(result.groups[2].decks.map(d => d.id)).toEqual(['a', 'b', 'c', 'd']);
  expect(result.groups[2].percent).toBeUndefined();
  expect(result.copies.get('c')).toBeUndefined();
});

it('does not infer similarity between decks that share a close match', () => {
  const left = deck('a', 'First');
  const result = reviewResults({ checked: 3, pairs: [
    { kind: 'similar', left, right: deck('b', 'Second'), percent: 97 },
    { kind: 'similar', left, right: deck('c', 'Third'), percent: 90 },
  ] }, new Map());
  expect(result.groups.map(g => g.decks.map(d => d.id))).toEqual([['a', 'b'], ['a', 'c']]);
});

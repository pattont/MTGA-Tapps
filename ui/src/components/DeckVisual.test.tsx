import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { DeckVisual as DeckVisualData } from '../api';
import { ART_LOAD_TIMEOUT_MS, ART_RETRY_MS, DeckVisual } from './DeckVisual';

const visualWithFallback: DeckVisualData = {
  card_id: 123,
  card_name: 'Mouse Mentor',
  type_category: 'Creature',
  image_url: '/arena',
  image_fallback_url: '/by-name',
  source: 'local_metadata',
};

describe('DeckVisual', () => {
  it('keeps lazy images eligible until scrolled into view and pauses timeouts in hidden tabs', () => {
    vi.useFakeTimers();
    let intersect!: (near: boolean) => void;
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (near) => callback([{ isIntersecting: near }]);
      }
      observe() {}
      disconnect() {}
    });
    try {
      render(<DeckVisual deckName="Boros Mouse" visual={visualWithFallback} />);
      const first = screen.getByRole('img');
      act(() => vi.advanceTimersByTime(3 * ART_LOAD_TIMEOUT_MS));
      expect(first).toBeInTheDocument();
      act(() => intersect(true));
      visibility.mockReturnValue('hidden');
      fireEvent(document, new Event('visibilitychange'));
      act(() => vi.advanceTimersByTime(3 * ART_LOAD_TIMEOUT_MS));
      expect(first).toBeInTheDocument();
      visibility.mockReturnValue('visible');
      fireEvent(document, new Event('visibilitychange'));
      act(() => vi.advanceTimersByTime(ART_LOAD_TIMEOUT_MS));
      const fallback = screen.getByRole('img');
      expect(fallback).toHaveAttribute('src', '/by-name');
      act(() => intersect(false));
      act(() => vi.advanceTimersByTime(ART_LOAD_TIMEOUT_MS));
      fireEvent.load(fallback);
      act(() => vi.advanceTimersByTime(ART_RETRY_MS));
      expect(fallback).toHaveClass('deck-visual-art-loaded');
    } finally {
      visibility.mockRestore();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('retries a failed pair once and starts fresh for changed artwork', () => {
    vi.useFakeTimers();
    try {
      const view = render(<DeckVisual deckName="Boros Mouse" visual={visualWithFallback} />);
      for (const retry of [true, false]) {
        expect(screen.getByRole('img')).toHaveAttribute('src', '/arena');
        fireEvent.error(screen.getByRole('img'));
        fireEvent.error(screen.getByRole('img'));
        act(() => vi.advanceTimersByTime(ART_RETRY_MS - 1));
        expect(screen.queryByRole('img')).toBeNull();
        act(() => vi.advanceTimersByTime(1));
        expect(Boolean(screen.queryByRole('img'))).toBe(retry);
      }
      view.rerender(<DeckVisual deckName="Boros Mouse" visual={{ ...visualWithFallback, image_url: '/new' }} />);
      expect(screen.getByRole('img')).toHaveAttribute('src', '/new');
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders card art when an image url is available', () => {
    render(
      <DeckVisual
        deckName="Boros Mouse"
        visual={{
          card_id: 123,
          card_name: 'Mouse Mentor',
          type_category: 'Creature',
          image_url: 'https://api.scryfall.com/cards/named?fuzzy=Mouse%20Mentor&format=image&version=art_crop',
          source: 'local_metadata',
        }}
      />,
    );

    const art = screen.getByRole('img', { name: 'Mouse Mentor' });
    expect(art).toBeInTheDocument();
    // The frame is the base layer; the art is only shown once it has loaded.
    expect(art.className).not.toContain('deck-visual-art-loaded');
    expect(screen.getByText('Creature')).toBeInTheDocument();
    fireEvent.load(art);
    expect(art.className).toContain('deck-visual-art-loaded');
  });

  it('falls back to the type frame when the image fails to load', () => {
    render(
      <DeckVisual
        deckName="Boros Mouse"
        visual={{
          card_id: 123,
          card_name: 'Mouse Mentor',
          type_category: 'Creature',
          image_url: 'https://api.scryfall.com/cards/named?fuzzy=Mouse%20Mentor&format=image&version=art_crop',
          source: 'local_metadata',
        }}
      />,
    );

    fireEvent.error(screen.getByRole('img', { name: 'Mouse Mentor' }));

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('Mouse Mentor')).toBeInTheDocument();
    expect(screen.getByText('Creature')).toBeInTheDocument();
  });

  it('gives up on a request that neither loads nor errors and tries the next source', () => {
    vi.useFakeTimers();
    try {
      render(
        <DeckVisual
          deckName="Boros Mouse"
          visual={{
            card_id: 123,
            card_name: 'Mouse Mentor',
            type_category: 'Creature',
            image_url: 'https://api.scryfall.com/cards/arena/97593?format=image&version=art_crop',
            image_fallback_url:
              'https://api.scryfall.com/cards/named?fuzzy=Mouse%20Mentor&format=image&version=art_crop',
            source: 'local_metadata',
          }}
        />,
      );
      const first = screen.getByRole('img', { name: 'Mouse Mentor' });
      expect(first.getAttribute('src')).toContain('/cards/arena/');
      act(() => {
        vi.advanceTimersByTime(ART_LOAD_TIMEOUT_MS + 1);
      });
      const second = screen.getByRole('img', { name: 'Mouse Mentor' });
      expect(second.getAttribute('src')).toContain('/cards/named');
      act(() => {
        vi.advanceTimersByTime(ART_LOAD_TIMEOUT_MS + 1);
      });
      // Both sources gave up: only the frame remains.
      expect(screen.queryByRole('img')).not.toBeInTheDocument();
      expect(screen.getByText('Mouse Mentor')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders local metadata without an image tag', () => {
    render(
      <DeckVisual
        deckName="Boros Mouse"
        visual={{
          card_id: 123,
          card_name: 'Mouse Mentor',
          type_category: 'Creature',
          image_url: null,
          source: 'local_metadata',
        }}
      />,
    );

    expect(screen.getByText('Mouse Mentor')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('falls back when runtime metadata is blank or nullish', () => {
    const visual = {
      card_id: null,
      card_name: '',
      type_category: null,
      image_url: null,
      source: 'deck_name',
    } as unknown as DeckVisualData;

    render(<DeckVisual deckName="Boros Mouse" visual={visual} />);

    expect(screen.getByText('Boros Mouse')).toBeInTheDocument();
    expect(screen.getByText('Other')).toBeInTheDocument();
  });
});

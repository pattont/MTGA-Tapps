import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArtLayer } from './ArtLayer';
import { ART_LOAD_TIMEOUT_MS } from './DeckVisual';

const BY_ID = 'https://api.scryfall.com/cards/arena/1234?format=image&version=art_crop';
const BY_NAME = 'https://api.scryfall.com/cards/named?fuzzy=Shock&format=image&version=art_crop';

/** The images the layer tested, newest last: a test fires their load or error. */
let probes: { src: string; onload: (() => void) | null; onerror: (() => void) | null }[] = [];

beforeEach(() => {
  probes = [];
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        probes.push(this);
      }
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const background = (container: HTMLElement) => (container.querySelector('.art') as HTMLElement | null)?.style.backgroundImage;

describe('ArtLayer', () => {
  it('draws the first address at once and keeps it when it loads', () => {
    const { container } = render(<ArtLayer className="art" fallback={BY_NAME} primary={BY_ID} />);
    expect(background(container)).toContain('cards/arena/1234');
    expect(probes.map((probe) => probe.src)).toEqual([BY_ID]);
    act(() => probes[0].onload?.());
    expect(background(container)).toContain('cards/arena/1234');
  });

  it('draws the by-name address when the first one fails', () => {
    const { container } = render(<ArtLayer className="art" fallback={BY_NAME} primary={BY_ID} />);
    act(() => probes[0].onerror?.());
    expect(background(container)).toContain('cards/named');
    // The second address is not tested: there is nothing after it.
    expect(probes).toHaveLength(1);
  });

  it('gives up on a first address that never answers', () => {
    vi.useFakeTimers();
    const { container } = render(<ArtLayer className="art" fallback={BY_NAME} primary={BY_ID} />);
    act(() => {
      vi.advanceTimersByTime(ART_LOAD_TIMEOUT_MS);
    });
    expect(background(container)).toContain('cards/named');
  });

  it('tests nothing without a second address, and draws nothing without any', () => {
    const { container, rerender } = render(<ArtLayer className="art" primary={BY_ID} />);
    expect(background(container)).toContain('cards/arena/1234');
    expect(probes).toHaveLength(0);
    rerender(<ArtLayer className="art" primary={null} />);
    expect(container.querySelector('.art')).toBeNull();
  });

  it('is hidden from assistive technology unless it is named', () => {
    const { container, rerender } = render(<ArtLayer className="art" primary={BY_ID} />);
    expect(container.querySelector('.art')).toHaveAttribute('aria-hidden', 'true');
    rerender(<ArtLayer className="art" label="Art of Shock" primary={BY_ID} role="img" />);
    expect(container.querySelector('.art')).toHaveAccessibleName('Art of Shock');
    expect(container.querySelector('.art')).not.toHaveAttribute('aria-hidden');
  });
});

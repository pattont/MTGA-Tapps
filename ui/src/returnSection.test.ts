import { afterEach, describe, expect, it, vi } from 'vitest';
import { markReturnSection, scrollToReturnPlace, takeReturnPlace, takeReturnSection } from './returnSection';

function section(id: string, top: () => number): HTMLElement {
  const node = document.createElement('section');
  node.id = id;
  node.getBoundingClientRect = () => ({ top: top() }) as DOMRect;
  document.body.appendChild(node);
  return node;
}

describe('returnSection', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    window.history.replaceState(null, '', window.location.href);
    vi.restoreAllMocks();
  });

  it('remembers how far the section was scrolled, and reads it once', () => {
    // The section's top is 640 px above the window's top: the reader is well into it.
    section('opponents', () => -640);
    markReturnSection('opponents');
    expect(takeReturnPlace()).toEqual({ sectionId: 'opponents', offset: 640 });
    expect(takeReturnPlace()).toBeNull();
    expect(window.history.state).toBeNull();
  });

  it('keeps the other state on the entry, and still answers the section alone', () => {
    window.history.replaceState({ kept: 1 }, '', window.location.href);
    markReturnSection('missing-section');
    expect(takeReturnSection()).toBe('missing-section');
    expect(window.history.state).toEqual({ kept: 1 });
  });

  it('a mark from before offsets were saved lands on the top of the section', () => {
    window.history.replaceState({ tappsReturnSection: 'opponents' }, '', window.location.href);
    expect(takeReturnPlace()).toEqual({ sectionId: 'opponents', offset: 0 });
  });

  it('scrolls the section back to where it was, measured from the section', () => {
    // After scrollIntoView the section sits 72 px down (under the sticky header).
    const node = section('opponents', () => 72);
    node.scrollIntoView = vi.fn();
    const scrollBy = vi.fn();
    vi.stubGlobal('scrollBy', scrollBy);
    scrollToReturnPlace('opponents', 640);
    expect(node.scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
    expect(scrollBy).toHaveBeenCalledWith(0, 712);
    vi.unstubAllGlobals();
  });

  it('does nothing for a section that is not on the page', () => {
    const scrollBy = vi.fn();
    vi.stubGlobal('scrollBy', scrollBy);
    scrollToReturnPlace('gone', 100);
    expect(scrollBy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

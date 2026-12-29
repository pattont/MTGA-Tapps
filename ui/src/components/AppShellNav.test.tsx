import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { decksNavItems, deckFinderNavItems, deckManagerNavItems, deckNavItems, gamesNavItems, liveNavItems, replayNavItems, reviewNavItems } from '../nav';
import { AppShell } from './AppShell';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ tracker: { state: 'idle' } }) }));
});

afterEach(() => {
  window.location.hash = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderShell(navItems: typeof decksNavItems, sectionId: string) {
  render(
    <AppShell heading="Page" navItems={navItems} theme="dark" onToggleTheme={() => {}}>
      <section id={sectionId}>Content</section>
    </AppShell>,
  );
  return within(screen.getByRole('navigation', { name: 'Dashboard sections' }));
}

it.each([
  ['#/decks?days=30', decksNavItems, 'All Decks', 'all-decks-list'],
  ['#/games?q=standard', gamesNavItems, 'All Games', 'all-games-list'],
])('keeps %s as the address when the page’s own entry is clicked', async (hash, items, label, sectionId) => {
  window.location.hash = hash;
  const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const scrollIntoView = vi.fn();
  const nav = renderShell(items, sectionId);
  document.getElementById(sectionId)!.scrollIntoView = scrollIntoView;

  const entry = nav.getByRole('link', { name: label });
  // The entry is the page: lit from the start, whatever the scroll position.
  expect(entry).toHaveAttribute('aria-current', 'page');
  expect(entry).toHaveClass('active');

  await userEvent.setup().click(entry);
  expect(window.location.hash).toBe(hash);
  expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0 });
  // It goes to the top of the page, never down to the list.
  expect(scrollIntoView).not.toHaveBeenCalled();
});

it.each([
  ['Live Scoreboard', liveNavItems],
  ['Review', reviewNavItems],
  ['Replay', replayNavItems],
  ['Deck Finder', deckFinderNavItems],
  ['Deck Manager', deckManagerNavItems],
])('lists only the way back on %s, a page its own sidebar tile opens', (_page, items) => {
  const nav = renderShell(items, 'content');
  expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual(['Back to dashboard']);
});

it('highlights the first deck link when the deck finishes loading inside the shell', async () => {
  function DelayedDeck() {
    const [ready, setReady] = useState(false);
    return ready ? <section id="deck-combat" /> : <button onClick={() => setReady(true)}>Load deck</button>;
  }
  render(
    <AppShell heading="Page" navItems={deckNavItems} theme="dark" onToggleTheme={() => {}}>
      <DelayedDeck />
    </AppShell>,
  );
  const nav = within(screen.getByRole('navigation', { name: 'Dashboard sections' }));
  expect(nav.queryByRole('heading')).toBeNull();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Load deck' }));
  expect(nav.getByRole('link', { name: 'Deck Overview' })).toHaveAttribute('aria-current', 'true');
});

it('scrolls to a section of a page without replacing the page’s address', async () => {
  window.location.hash = '#/deck/Test%20Deck';
  const scrollIntoView = vi.fn();
  const nav = renderShell(deckNavItems, 'deck-combat');
  document.getElementById('deck-combat')!.scrollIntoView = scrollIntoView;

  await userEvent.setup().click(nav.getByRole('link', { name: 'Deck Overview' }));
  expect(scrollIntoView).toHaveBeenCalled();
  expect(window.location.hash).toBe('#/deck/Test%20Deck');
});

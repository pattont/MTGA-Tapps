import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { fetchDashboardSnapshot } from './api';
import { parseDeckManagerRoute } from './routes';

vi.mock('./api', () => ({ fetchDashboardSnapshot: vi.fn() }));
vi.mock('./components/DeckManagerPage', () => ({ DeckManagerPage: () => <p>Saved deck library</p> }));

afterEach(() => { window.location.hash = ''; vi.unstubAllGlobals(); });

it('opens Deck Manager as a separate page without fetching overview history', async () => {
  window.location.hash = '#/deck-manager';
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ tracker: { state: 'idle' } }) }));
  render(<App />);
  expect(await screen.findByText('Saved deck library')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Deck Manager Beta' })).toBeInTheDocument();
  await waitFor(() => expect(document.title).toContain('Deck Manager (Beta)'));
  expect(fetchDashboardSnapshot).not.toHaveBeenCalled();
  expect(screen.queryByRole('link', { name: 'Add a Deck' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Deck Collection' })).not.toBeInTheDocument();
  const tile = screen.getByRole('link', { name: 'Deck Manager Beta' });
  // Like Replay and Deck Finder, the open page's launcher tile is highlighted.
  expect(tile).toHaveClass('sidebar-deck-manager', 'sidebar-deck-manager-active');
  expect(tile).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: 'Deck Finder' })).not.toHaveAttribute('aria-current');
  expect(screen.getByRole('link', { name: 'Replay Beta' })).not.toHaveClass('sidebar-replay-active');
});


it('recognizes collection section URLs after a reload', () => {
  expect(parseDeckManagerRoute('#deck-manager-import')).toBe(true);
  expect(parseDeckManagerRoute('#deck-manager-library')).toBe(true);
  expect(parseDeckManagerRoute('#overview')).toBe(false);
});

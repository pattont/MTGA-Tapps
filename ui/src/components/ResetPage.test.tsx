import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResetPage } from './ResetPage';

function stubReset(response: Response) {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function openAndConfirm() {
  fireEvent.click(screen.getByRole('button', { name: 'Reset tracker data…' }));
  const dialog = screen.getByRole('dialog', { name: 'Reset tracker data?' });
  const confirm = within(dialog).getByRole('button', { name: 'Reset tracker data' });
  expect(confirm).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText(/to confirm/), { target: { value: 'reset' } });
  expect(confirm).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText(/to confirm/), { target: { value: 'RESET' } });
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
}

describe('ResetPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('says what is deleted and what stays before anything happens', () => {
    const fetchMock = stubReset(new Response('{}'));
    render(<ResetPage />);
    const deleted = screen.getByRole('heading', { name: 'What gets deleted' }).parentElement!;
    expect(within(deleted).getByText(/Turn timings and game replays/)).toBeInTheDocument();
    expect(within(deleted).getByText(/The moments you bookmarked in replays/)).toBeInTheDocument();
    expect(
      within(deleted).getByText(/Opponent deck names you set and your renames/),
    ).toBeInTheDocument();
    const kept = screen.getByRole('heading', { name: 'What stays' }).parentElement!;
    expect(within(kept).getByText(/Deck Manager's saved decks/)).toBeInTheDocument();
    expect(within(kept).getByText(/A reset never touches Arena/)).toBeInTheDocument();
    // The AI answers describe deleted games; the usage log is money already spent.
    expect(within(deleted).getByText(/Second opinions \(AI answers about your games\)/)).toBeInTheDocument();
    expect(within(kept).getByText(/AI usage log/)).toBeInTheDocument();
    // The Review page: picks belong to the games, your own reasons are your words.
    expect(within(deleted).getByText(/The reasons you picked on your losses and the Nothing to learn marks/)).toBeInTheDocument();
    expect(within(kept).getByText(/Your own reasons on the Review page's list/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings → Backup & restore' })).toHaveAttribute(
      'href',
      '#/settings',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('resets only after RESET is typed, then shows where the copy went', async () => {
    const fetchMock = stubReset(
      new Response(JSON.stringify({ ok: true, backup: '/data/tracker.sqlite3.backup.1.pre-reset' })),
    );
    render(<ResetPage />);
    openAndConfirm();
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Reset done. Your stats start from zero.',
    );
    expect(screen.getByText('/data/tracker.sqlite3.backup.1.pre-reset')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/db/reset', expect.objectContaining({ method: 'POST' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('explains a refusal during a game without the HTTP code', async () => {
    stubReset(new Response('A game is in progress. Reset after it ends.', { status: 409 }));
    render(<ResetPage />);
    openAndConfirm();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^A game is in progress\. Reset after it ends\.$/,
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('asks for Arena to be closed first', async () => {
    stubReset(new Response('Close MTG Arena before you reset.', { status: 409 }));
    render(<ResetPage />);
    expect(screen.getByText(/Close MTG Arena first/)).toBeInTheDocument();
    openAndConfirm();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Close MTG Arena before you reset\.$/,
    );
  });
});

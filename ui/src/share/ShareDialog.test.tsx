import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameDetail } from '../api';
import { makeSampleStream } from '../replay/fixtures/sampleStream';
import { PDF_NOT_AVAILABLE } from './pdfLoader';
import ShareDialog from './ShareDialog';
import { SHARE_PREF_KEYS } from './sharePrefs';

// Invented players: never real names.
const OPPONENT = 'Quillfeather';
const ME = 'Brightmoor';

function makeDetail(changes: { replay?: GameDetail['game']['replay']; note?: string } = {}): GameDetail {
  return {
    game: {
      game_id: 'game-7',
      match_id: 'm7',
      game_number: 1,
      started_at: '2026-10-27T23:52:40',
      ended_at: null,
      duration_seconds: 275,
      total_turns: 14,
      player_turns: 7,
      opponent_turns: 7,
      outcome: 'win',
      outcome_reason: 'Opponent conceded',
      raw_format: 'Ladder',
      format_label: 'Standard Best-of-1 (Ranked)',
      best_of: 1,
      replay: changes.replay ?? { state: 'recorded', reason: null },
    },
    player: { role: 'player', display_name: ME, deck_name: 'Kanister Artifacts (X)', went_first: 0, mulligans: 1, ending_life: 1 },
    opponent: { role: 'opponent', display_name: OPPONENT, deck_label: 'Temur Battlecrier', colors: 'URG', color_label: 'Temur', ending_life: 9 },
    annotation: changes.note ? { game_id: 'game-7', note: changes.note, tags: [] } : undefined,
    participant_stats: [],
    opening_hand: [
      { display_name: 'Island', type_category: 'Land', hand_position: 1, copy_number: 1 },
      { display_name: 'Ornithopter', type_category: 'Creature', hand_position: 2, copy_number: 1 },
    ],
    drawn: [],
    life_curve: [
      { turn_number: 1, player_life: 20, opponent_life: 20 },
      { turn_number: 14, player_life: 1, opponent_life: 9 },
    ],
  } as unknown as GameDetail;
}

function stubFetch(replay: () => Response = () => new Response(JSON.stringify(makeSampleStream()), { status: 200 })) {
  const fetchMock = vi.fn(async (url: string) => (String(url).startsWith('/api/replay') ? replay() : new Response('', { status: 404 })));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function open(detail = makeDetail()) {
  const onClose = vi.fn();
  render(<ShareDialog detail={detail} returnHash="#/game/game-7" returnFocus={null} onClose={onClose} />);
  return { onClose, dialog: screen.getByRole('dialog', { name: 'Share this game' }) };
}

const postBox = () => screen.getByRole('textbox', { name: 'Post' }) as HTMLTextAreaElement;
const openX = () => screen.getByRole('link', { name: 'Open X' });
const decoded = (href: string | null) => new URL(href ?? '').searchParams.get('text');

describe('ShareDialog', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } },
      close: { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open'); } },
    });
    stubFetch();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('opens on X with the name hidden, the game on one line and the first suggestion in the box', async () => {
    const { dialog } = open();
    expect(dialog.querySelector('.share-result')).toHaveTextContent('Win');
    expect(dialog).toHaveTextContent('Kanister Artifacts vs Temur Battlecrier·Standard Bo1 · Ranked·14 turns');
    expect(screen.getByRole('switch', { name: "Hide opponent's name" })).toHaveAttribute('aria-checked', 'true');
    const x = screen.getByRole('tab', { name: 'X' });
    expect(x).toHaveAttribute('aria-selected', 'true');
    expect(x).toHaveTextContent('');
    expect(postBox().value).toBe(
      "Won at 1 life. It doesn't get closer than that: Kanister Artifacts vs Temur Battlecrier, 14 turns, on the draw, after a mulligan.\n\nTracked with @tappstracker · tappstracker.com\n#MTGArena",
    );
    expect(decoded(openX().getAttribute('href'))).toBe(postBox().value);
    expect(openX()).toHaveAttribute('target', '_blank');
    expect(dialog).not.toHaveTextContent(OPPONENT);
    expect(dialog).not.toHaveTextContent(ME);
    await screen.findByText('suggested');
  });

  it('moves between tabs with the arrow keys, Home and End', () => {
    open();
    const x = screen.getByRole('tab', { name: 'X' });
    x.focus();
    fireEvent.keyDown(x, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'YouTube' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'YouTube' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(screen.getByRole('tab', { name: 'PDF' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(x).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'PDF' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(x).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'X' })).toBeVisible();
  });

  it('measures the video from the replay and links Export video at the suggested speed', async () => {
    const fetchMock = stubFetch(() => new Response(JSON.stringify(makeSampleStream()), { status: 200 }));
    open();
    expect(screen.getByRole('status')).toHaveTextContent('Measuring the video');
    await screen.findByText('suggested');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/replay?id=game-7', expect.anything());
    // The sample game fits at 1×, so 1× is suggested and the export opens at 1×.
    expect(screen.getByRole('tabpanel', { name: 'X' })).toHaveTextContent("Fits X's 2:20 limit at 1×.");
    const exportLink = within(screen.getByRole('tabpanel', { name: 'X' })).getByRole('link', { name: /Export video/ });
    expect(exportLink).toHaveAttribute('href', '#/replay/game-7?return=%23%2Fgame%2Fgame-7&export=1');
    expect(exportLink).toHaveAttribute('target', '_blank');
    // The file is named after the decks, never a player.
    expect(screen.getByRole('tabpanel', { name: 'X' })).toHaveTextContent(/test-deck-vs-opponent-2026-10-06\.mp4/);
  });

  it('never fetches the replay of a game without one, and the rest still works', () => {
    const fetchMock = stubFetch();
    open(makeDetail({ replay: { state: 'unavailable', reason: 'no events' } }));
    expect(within(screen.getByRole('tabpanel', { name: 'X' })).getByText('No video for this game')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Export video/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'YouTube' }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Kanister Artifacts vs Temur Battlecrier: won at 1 life | MTG Arena Standard Ranked');
    // No "Watch it": the post can't offer a video.
    fireEvent.click(screen.getByRole('tab', { name: 'X' }));
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).not.toContain(expect.stringContaining('whole game'));
  });

  it('remembers the product line and hashtag switches, and adds a YouTube link line', () => {
    const { dialog } = open();
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Product line' }));
    expect(postBox().value).not.toContain('@tappstracker');
    expect(postBox().value).toMatch(/\n\n#MTGArena$/);
    expect(localStorage.getItem(SHARE_PREF_KEYS.brandLine)).toBe('off');
    fireEvent.change(screen.getByLabelText('YouTube link'), { target: { value: 'https://www.youtube.com/watch?v=abc&t=42s' } });
    expect(postBox().value).toMatch(/\n\nFull game: https:\/\/www\.youtube\.com\/watch\?v=abc&t=42s\n\n#MTGArena$/);
    expect(decoded(openX().getAttribute('href'))).toBe(postBox().value);
    // Picking another suggestion keeps the link and the switches.
    fireEvent.click(screen.getAllByRole('radio')[2]);
    expect(postBox().value).toMatch(/^Won with Kanister Artifacts.*\n\nFull game: .*\n\n#MTGArena$/s);
  });

  it('starts from the remembered switches, but always with the name hidden', () => {
    localStorage.setItem(SHARE_PREF_KEYS.hashtag, 'off');
    open();
    expect(screen.getByRole('switch', { name: '#MTGArena hashtag' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: 'Product line' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: "Hide opponent's name" })).toHaveAttribute('aria-checked', 'true');
    expect(postBox().value).not.toContain('#MTGArena');
  });

  it('shows the name only while you allow it, and never leaves it behind when you hide it again', () => {
    open();
    const hide = screen.getByRole('switch', { name: "Hide opponent's name" });
    fireEvent.click(hide);
    expect(postBox().value).toContain(`${OPPONENT} (Temur Battlecrier)`);
    fireEvent.click(screen.getByRole('tab', { name: 'YouTube' }));
    expect((screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement).value).toContain(`${OPPONENT}'s Temur Battlecrier`);
    // Edit both, keeping the name, then hide it again.
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: `GG ${OPPONENT}` } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), { target: { value: `Thanks ${OPPONENT.toLowerCase()}!` } });
    fireEvent.click(screen.getByRole('tab', { name: 'X' }));
    fireEvent.change(postBox(), { target: { value: `Great game, ${OPPONENT}.` } });
    expect(screen.getAllByRole('radio').every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
    fireEvent.click(hide);
    expect(postBox().value).not.toContain(OPPONENT);
    expect(decoded(openX().getAttribute('href'))).not.toContain(OPPONENT);
    fireEvent.click(screen.getByRole('tab', { name: 'YouTube' }));
    expect((screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement).value).not.toMatch(/quillfeather/i);
    expect((screen.getByRole('textbox', { name: 'Description' }) as HTMLTextAreaElement).value).not.toMatch(/quillfeather/i);
  });

  it('keeps your own edits when they never named anyone', () => {
    open();
    fireEvent.change(postBox(), { target: { value: 'My own words.' } });
    fireEvent.click(screen.getByRole('switch', { name: "Hide opponent's name" }));
    fireEvent.click(screen.getByRole('switch', { name: "Hide opponent's name" }));
    expect(postBox().value).toBe('My own words.');
  });

  it('counts characters and warns about angle brackets and long posts', () => {
    open();
    fireEvent.change(postBox(), { target: { value: 'x'.repeat(281) } });
    expect(screen.getByRole('alert')).toHaveTextContent("1 characters over X's limit");
    fireEvent.click(screen.getByRole('tab', { name: 'YouTube' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'A <b> title' } });
    expect(screen.getByRole('alert')).toHaveTextContent("YouTube doesn't allow < or > in a title.");
    expect(screen.getByRole('link', { name: 'Open YouTube' })).toHaveAttribute('href', 'https://www.youtube.com/upload');
  });

  it('puts your note first', () => {
    open(makeDetail({ note: `${OPPONENT} topdecked the out. ${ME} misclicked.` }));
    const first = screen.getAllByRole('radio')[0];
    expect(first).toHaveTextContent('Your note');
    expect(postBox().value).toMatch(/^my opponent topdecked the out\. me misclicked\./i);
  });

  it('downloads the PDF in the chosen theme, busy while it works, with a plain error line', async () => {
    open();
    fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
    const preview = screen.getByRole('img', { name: /Preview of the dark report/ });
    expect(preview).toHaveTextContent('Kanister Artifacts');
    expect(preview).toHaveTextContent('vs Temur Battlecrier');
    expect(preview).not.toHaveTextContent(OPPONENT);
    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('img', { name: /Preview of the light report/ })).toBeInTheDocument();
    const download = screen.getByRole('button', { name: 'Download PDF' });
    act(() => {
      fireEvent.click(download);
    });
    expect(screen.getByRole('button', { name: /Preparing PDF/ })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(PDF_NOT_AVAILABLE));
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
  });

  it('closes with its close button', () => {
    const { onClose } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(onClose).toHaveBeenCalled();
  });
});

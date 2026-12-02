import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiSavedReview, GameDetail, GameShare } from '../api';
import { makeSampleStream } from '../replay/fixtures/sampleStream';
import { downloadGameReport } from './pdfLoader';
import ShareDialog from './ShareDialog';

// The report itself is never made here: the loader is a mock (share/pdf has its own tests).
vi.mock('./pdfLoader', () => ({ downloadGameReport: vi.fn() }));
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
    player: { role: 'player', display_name: ME, deck_name: 'Gearwright Artifacts (X)', went_first: 0, mulligans: 1, ending_life: 1 },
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

/** A saved second opinion for game-7 (invented words). */
function savedReview(changes: Partial<AiSavedReview> = {}): AiSavedReview {
  return {
    id: 3,
    kind: 'game',
    game_id: 'game-7',
    question: null,
    provider: 'openai',
    provider_label: 'OpenAI',
    local: false,
    model: 'gpt-6-luna',
    cut_level: 0,
    status: 'structured',
    reply: {
      verdict: 'A close race won on turn 14.',
      answer: null,
      moments: [{ turn: 6, title: 'The block', card: null, what_happened: 'You blocked.', assessment: 'good', advice: null }],
      takeaways: ['Block early.'],
      confidence: 'low',
      limits: null,
    },
    text: '{}',
    scope: null,
    created_at: '2026-12-01T21:04:05',
    usage: null,
    ...changes,
  };
}

/** The replay as stubFetch gives it, and the game's saved second opinions from `reviews`. */
function stubWithReviews(reviews: () => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (url: string) => {
    const path = String(url);
    if (path.startsWith('/api/replay')) return new Response(JSON.stringify(makeSampleStream()), { status: 200 });
    if (path.startsWith('/api/ai-review?')) return reviews();
    return new Response('', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const reviewSwitch = () => screen.queryByRole('switch', { name: /^Second opinion/ });
const pdfPreview = () => screen.getByRole('img', { name: /Preview of the/ });

function replayCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/replay'));
}

async function open(detail = makeDetail(), share: GameShare | null = null) {
  const onClose = vi.fn();
  // The dialog waits for its share extras with use(): render inside an async act so it settles.
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <ShareDialog detail={detail} share={Promise.resolve(share)} returnHash="#/game/game-7" returnFocus={null} onClose={onClose} />
      </Suspense>,
    );
  });
  return { onClose, dialog: await screen.findByRole('dialog', { name: 'Share this game' }) };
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
    const { dialog } = await open();
    expect(dialog.querySelector('.share-result')).toHaveTextContent('Win');
    expect(dialog).toHaveTextContent('Gearwright Artifacts vs Temur Battlecrier·Standard BO1 · Ranked·14 turns');
    expect(screen.getByRole('switch', { name: /^Hide opponent's name/ })).toHaveAttribute('aria-checked', 'true');
    const x = screen.getByRole('tab', { name: 'X' });
    expect(x).toHaveAttribute('aria-selected', 'true');
    expect(x).toHaveTextContent('');
    expect(postBox().value).toBe(
      "Won at 1 life. It doesn't get closer than that: Gearwright Artifacts vs Temur Battlecrier, 14 turns, on the draw, after a mulligan.\n\nTracked with @tappstracker · tappstracker.com\n#MTGArena",
    );
    expect(decoded(openX().getAttribute('href'))).toBe(postBox().value);
    expect(openX()).toHaveAttribute('target', '_blank');
    expect(dialog).not.toHaveTextContent(OPPONENT);
    expect(dialog).not.toHaveTextContent(ME);
    await screen.findByText('suggested');
  });

  it('moves between tabs with the arrow keys, Home and End', async () => {
    await open();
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
    await open();
    await screen.findByText('suggested');
    // The replay once (the other read is the game's saved second opinion, for the PDF).
    expect(replayCalls(fetchMock)).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/replay?id=game-7', expect.anything());
    // The sample game fits at 1×, so 1× is suggested and the export opens at 1×.
    expect(screen.getByRole('tabpanel', { name: 'X' })).toHaveTextContent("Fits X's 2:20 limit at 1×.");
    const exportLink = within(screen.getByRole('tabpanel', { name: 'X' })).getByRole('link', { name: /Export video/ });
    // The link carries the switch and the one file name the dialog shows.
    expect(exportLink).toHaveAttribute(
      'href',
      '#/replay/game-7?return=%23%2Fgame%2Fgame-7&export=1&anon=1&name=gearwright-artifacts-vs-temur-battlecrier-2026-10-27',
    );
    expect(exportLink).toHaveAttribute('target', '_blank');
    // The file is named after the decks, never a player.
    expect(screen.getByRole('tabpanel', { name: 'X' })).toHaveTextContent(/gearwright-artifacts-vs-temur-battlecrier-2026-10-27\.mp4/);
  });

  it('never fetches the replay of a game without one, and the rest still works', async () => {
    const fetchMock = stubFetch();
    await open(makeDetail({ replay: { state: 'unavailable', reason: 'no events' } }));
    expect(within(screen.getByRole('tabpanel', { name: 'X' })).getByText('No video for this game')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Export video/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'YouTube' }));
    expect(replayCalls(fetchMock)).toEqual([]);
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Gearwright Artifacts vs Temur Battlecrier: won at 1 life | MTG Arena Standard Ranked');
    // No "Watch it": the post can't offer a video.
    fireEvent.click(screen.getByRole('tab', { name: 'X' }));
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).not.toContain(expect.stringContaining('whole game'));
  });

  it('remembers the product line and hashtag switches, and adds a YouTube link line', async () => {
    const { dialog } = await open();
    fireEvent.click(within(dialog).getByRole('switch', { name: '@tappstracker line' }));
    expect(postBox().value).not.toContain('@tappstracker');
    expect(postBox().value).toMatch(/\n\n#MTGArena$/);
    expect(localStorage.getItem(SHARE_PREF_KEYS.brandLine)).toBe('off');
    fireEvent.change(screen.getByLabelText('YouTube link'), { target: { value: 'https://www.youtube.com/watch?v=abc&t=42s' } });
    expect(postBox().value).toMatch(/\n\nFull game: https:\/\/www\.youtube\.com\/watch\?v=abc&t=42s\n\n#MTGArena$/);
    expect(decoded(openX().getAttribute('href'))).toBe(postBox().value);
    // Picking another suggestion keeps the link and the switches.
    fireEvent.click(screen.getAllByRole('radio')[1]);
    expect(postBox().value).toMatch(/^Won with Gearwright Artifacts.*\n\nFull game: .*\n\n#MTGArena$/s);
  });

  it('starts from the remembered switches, but always with the name hidden', async () => {
    localStorage.setItem(SHARE_PREF_KEYS.hashtag, 'off');
    await open();
    expect(screen.getByRole('switch', { name: '#MTGArena' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: '@tappstracker line' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: /^Hide opponent's name/ })).toHaveAttribute('aria-checked', 'true');
    expect(postBox().value).not.toContain('#MTGArena');
  });

  it('shows the name only while you allow it, and never leaves it behind when you hide it again', async () => {
    await open();
    const hide = screen.getByRole('switch', { name: /^Hide opponent's name/ });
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

  it('keeps your own edits when they never named anyone', async () => {
    await open();
    fireEvent.change(postBox(), { target: { value: 'My own words.' } });
    fireEvent.click(screen.getByRole('switch', { name: /^Hide opponent's name/ }));
    fireEvent.click(screen.getByRole('switch', { name: /^Hide opponent's name/ }));
    expect(postBox().value).toBe('My own words.');
  });

  it('counts characters and warns about angle brackets and long posts', async () => {
    await open();
    fireEvent.change(postBox(), { target: { value: 'x'.repeat(281) } });
    // The same words while over, so a screen reader hears it once, not on every key.
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Over X's 280-character limit");
    fireEvent.change(postBox(), { target: { value: 'x'.repeat(290) } });
    expect(screen.getByRole('alert')).toBe(alert);
    expect(alert).toHaveTextContent("Over X's 280-character limit");
    // The counter is not a live region.
    expect(alert.closest('[aria-live]')).toBeNull();
    expect(screen.getByText('290 / 280').closest('[aria-live]')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'YouTube' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'A <b> title' } });
    expect(screen.getByRole('alert')).toHaveTextContent("YouTube doesn't allow < or > in a title.");
    expect(screen.getByRole('link', { name: 'Open YouTube' })).toHaveAttribute('href', 'https://www.youtube.com/upload');
  });

  it('puts your note first', async () => {
    await open(makeDetail({ note: `${OPPONENT} topdecked the out. ${ME} misclicked.` }));
    const first = screen.getAllByRole('radio')[0];
    expect(first).toHaveTextContent('Your note');
    expect(postBox().value).toMatch(/^my opponent topdecked the out\. me misclicked\./i);
  });

  it('downloads the PDF in the chosen theme with the name switch, busy while it works, with a plain error line', async () => {
    let finish: (error?: Error) => void = () => {};
    vi.mocked(downloadGameReport).mockImplementation(
      () => new Promise<void>((resolve, reject) => (finish = (error) => (error ? reject(error) : resolve()))),
    );
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
    const preview = screen.getByRole('img', { name: /Preview of the dark report/ });
    expect(preview).toHaveTextContent('Gearwright Artifacts');
    expect(preview).toHaveTextContent('Opponent · Temur Battlecrier');
    expect(preview).not.toHaveTextContent(OPPONENT);
    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('img', { name: /Preview of the light report/ })).toBeInTheDocument();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    });
    expect(downloadGameReport).toHaveBeenLastCalledWith('game-7', { theme: 'light', hideOpponentName: true });
    expect(screen.getByRole('button', { name: /Preparing PDF/ })).toBeDisabled();
    // Nothing that changes the report can change while it is made.
    expect(screen.getByRole('switch', { name: /^Hide opponent's name/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Light' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Dark' })).toBeDisabled();
    await act(async () => finish());
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // With the name shown, and a failure.
    fireEvent.click(screen.getByRole('switch', { name: /^Hide opponent's name/ }));
    expect(screen.getByRole('img', { name: /Preview of the light report/ })).toHaveTextContent(`${OPPONENT} · Temur Battlecrier`);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    });
    expect(downloadGameReport).toHaveBeenLastCalledWith('game-7', { theme: 'light', hideOpponentName: false });
    await act(async () => finish(new Error('Could not make the PDF. Please try again.')));
    expect(screen.getByRole('alert')).toHaveTextContent('Could not make the PDF. Please try again.');
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
  });

  it('draws only the pages and sections the report will have', async () => {
    await open(makeDetail({ note: 'A note.' }));
    fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
    // No timeline in this game: one page, the ending on it, no turn pages.
    const preview = screen.getByRole('img', { name: /Preview of the dark report/ });
    expect(preview.querySelectorAll('figure')).toHaveLength(1);
    expect(preview).not.toHaveTextContent('Turn by Turn');
    expect(preview).toHaveTextContent('Victory');
    expect(preview).toHaveTextContent('Notes');
    expect(screen.getByRole('tabpanel', { name: 'PDF' })).not.toHaveTextContent('every turn');
  });

  it('says the reason as stored, the way the report does', async () => {
    const detail = makeDetail();
    await open(detail, { game_id: 'game-7', player_deck_colors: 'WU', ended_turn: 14, outcome_reason: 'Opponent conceded/disconnected', cards: {}, art: { player: null, opponent: null }, facts: {} });
    expect(screen.getAllByRole('radio')[1]).toHaveTextContent('They conceded or disconnected at 9 life; I was on 1.');
    fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
    expect(screen.getByRole('img', { name: /Preview/ })).toHaveTextContent('Opponent conceded or disconnected');
  });

  it('puts the three tabs first, with Hide opponent\'s name under them', async () => {
    await open();
    const tabs = screen.getByRole('tablist', { name: 'Share to' });
    const hide = screen.getByRole('switch', { name: /^Hide opponent's name/ });
    expect(tabs.compareDocumentPosition(hide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Still above every tab's content, since it applies to all three.
    const panel = screen.getByRole('tabpanel', { name: 'X' });
    expect(hide.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('names each switch with the words it shows', async () => {
    await open();
    expect(screen.getByRole('switch', { name: "Hide opponent's name On" })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '@tappstracker line' })).toHaveTextContent('@tappstracker line');
    expect(screen.getByRole('switch', { name: '#MTGArena' })).toHaveTextContent('#MTGArena');
  });

  it('counts the YouTube description in UTF-8 bytes', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'YouTube' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), { target: { value: 'é'.repeat(2600) } });
    expect(screen.getByText('5,200 / 5,000')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('YouTube descriptions stop at 5,000 bytes');
  });

  it('hides their name in their deck name too, in the summary, the file name and the drawing', async () => {
    const detail = makeDetail();
    detail.opponent.deck_label = `${OPPONENT}'s Temur`;
    await open(detail);
    const dialog = screen.getByRole('dialog', { name: 'Share this game' });
    expect(dialog.querySelector('.share-summary')).toHaveTextContent('Gearwright Artifacts vs Temur');
    expect(screen.getByRole('tabpanel', { name: 'X' })).toHaveTextContent('gearwright-artifacts-vs-temur-2026-10-27.mp4');
    expect(postBox().value).not.toMatch(/quillfeather/i);
    fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
    expect(screen.getByRole('img', { name: /Preview/ })).not.toHaveTextContent(OPPONENT);
    // Shown when allowed.
    fireEvent.click(screen.getByRole('switch', { name: /^Hide opponent's name/ }));
    expect(dialog.querySelector('.share-summary')).toHaveTextContent(`vs ${OPPONENT}'s Temur`);
  });

  it('closes with its close button', async () => {
    const { onClose } = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(onClose).toHaveBeenCalled();
  });

  describe('the saved second opinion in the PDF', () => {
    it('is offered, ticked, when the game has one, and the report prints it', async () => {
      const review = savedReview();
      const fetchMock = stubWithReviews(() => Response.json({ ready: true, reviews: [review, savedReview({ id: 2 })] }));
      vi.mocked(downloadGameReport).mockResolvedValue(undefined);
      await open();
      fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
      expect(reviewSwitch()).toHaveAttribute('aria-checked', 'true');
      expect(reviewSwitch()).toHaveAccessibleName('Second opinion On');
      const panel = screen.getByRole('tabpanel', { name: 'PDF' });
      expect(panel).toHaveTextContent('The answer saved for this game (gpt-6-luna, 1 Dec 2026), on its own page after page 1');
      expect(panel).toHaveTextContent('the second opinion saved for this game');
      expect([...pdfPreview().querySelectorAll('figcaption')].map((c) => c.textContent)).toEqual(['Page 1', 'Second opinion']);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
      });
      // The newest one.
      expect(downloadGameReport).toHaveBeenLastCalledWith('game-7', { theme: 'dark', hideOpponentName: true, review });
      // One local read of the saved answers; nothing is asked of an AI provider.
      const reads = fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => !url.startsWith('/api/replay'));
      expect(reads).toEqual(['/api/ai-review?kind=game&game_id=game-7']);
    });

    it('unticked, the report and its drawing are what they were without one', async () => {
      stubWithReviews(() => Response.json({ ready: true, reviews: [savedReview()] }));
      vi.mocked(downloadGameReport).mockResolvedValue(undefined);
      await open();
      fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
      fireEvent.click(reviewSwitch()!);
      expect(reviewSwitch()).toHaveAttribute('aria-checked', 'false');
      expect(screen.getByRole('tabpanel', { name: 'PDF' })).toHaveTextContent('Left out of the PDF');
      expect(screen.getByRole('tabpanel', { name: 'PDF' })).not.toHaveTextContent('the second opinion saved for this game');
      expect([...pdfPreview().querySelectorAll('figcaption')].map((c) => c.textContent)).toEqual(['Page 1']);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
      });
      expect(downloadGameReport).toHaveBeenLastCalledWith('game-7', { theme: 'dark', hideOpponentName: true });
    });

    it('is ticked again every time the dialog opens', async () => {
      stubWithReviews(() => Response.json({ ready: true, reviews: [savedReview()] }));
      await open();
      fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
      fireEvent.click(reviewSwitch()!);
      expect(reviewSwitch()).toHaveAttribute('aria-checked', 'false');
      cleanup();
      await open();
      fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
      expect(reviewSwitch()).toHaveAttribute('aria-checked', 'true');
    });

    it.each([
      ['AI or Game review is off (403)', () => Response.json({ error: 'Game review is off.', error_code: 'disabled' }, { status: 403 })],
      ['a tracker without second opinions (404)', () => new Response('', { status: 404 })],
      ['no saved answer', () => Response.json({ ready: true, reviews: [] })],
      ['no AI tables yet', () => Response.json({ ready: false, reviews: [] })],
      ['a broken answer', () => new Response('not json', { status: 200 })],
      [
        'the dashboard gone',
        () => {
          throw new TypeError('Failed to fetch');
        },
      ],
    ])('is not offered with %s, and the report is made as before', async (_case, answer) => {
      stubWithReviews(answer);
      vi.mocked(downloadGameReport).mockResolvedValue(undefined);
      await open();
      fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
      expect(reviewSwitch()).toBeNull();
      expect([...pdfPreview().querySelectorAll('figcaption')].map((c) => c.textContent)).toEqual(['Page 1']);
      act(() => {
        fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
      });
      expect(downloadGameReport).toHaveBeenLastCalledWith('game-7', { theme: 'dark', hideOpponentName: true });
    });

    it('opens at once while the read is slow, and a Download clicked meanwhile waits for it', async () => {
      let answer: (response: Response) => void = () => {};
      stubWithReviews(() => new Promise<Response>((resolve) => (answer = resolve)));
      vi.mocked(downloadGameReport).mockResolvedValue(undefined);
      vi.mocked(downloadGameReport).mockClear();
      await open();
      fireEvent.click(screen.getByRole('tab', { name: 'PDF' }));
      expect(reviewSwitch()).toBeNull();
      act(() => {
        fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
      });
      expect(screen.getByRole('button', { name: /Preparing PDF/ })).toBeDisabled();
      expect(downloadGameReport).not.toHaveBeenCalled();
      const review = savedReview({ status: 'plain', reply: null, text: 'Plain words.' });
      await act(async () => answer(Response.json({ ready: true, reviews: [review] })));
      expect(downloadGameReport).toHaveBeenLastCalledWith('game-7', { theme: 'dark', hideOpponentName: true, review });
      expect(reviewSwitch()).toHaveAttribute('aria-checked', 'true');
    });
  });
});

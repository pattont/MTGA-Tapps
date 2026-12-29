import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSampleStream } from '../fixtures/sampleStream';
import { formatClock } from '../logText';
import { PlaybackClock } from '../player';
import { PREFS_STORAGE_KEY } from '../prefs';
import ReplayPage from './ReplayPage';
import { STACK_EXIT_MS } from './StackPreview';

// No WebGL under jsdom: the canvas becomes a plain div and R3F hooks are inert.
vi.mock('@react-three/fiber', () => ({
  Canvas: ({ className }: { className?: string; children?: ReactNode }) => (
    <div className={className} data-testid="replay-canvas" />
  ),
  useFrame: () => undefined,
  useThree: () => undefined,
}));

const stream = makeSampleStream();
const total = stream.events.length;
// Playback opens at the first turn header, the opening hands already dealt; the
// opening deal before it is not navigable, so the counter counts from there.
const START = stream.events.findIndex((e) => e.kind === 'turn');
const nav = total - START;
const rel = (index: number) => `Event ${index - START + 1} / ${nav}`;
const at = (offset: number) => rel(START + offset);
const last = `Event ${nav} / ${nav}`;

function stubFetch(response: () => Response) {
  const fetchMock = vi.fn(async (url: string) =>
    String(url).startsWith('/api/replay') ? response() : new Response('', { status: 404 }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function counter() {
  return screen.getByText(/^Event \d+ \/ \d+$/).textContent;
}

async function renderPage(props: { at?: number | null; row?: number | null; returnHash?: string | null } = {}) {
  render(<ReplayPage gameId="game-1" at={props.at ?? null} row={props.row ?? null} returnHash={props.returnHash ?? null} />);
  await screen.findByRole('slider', { name: 'Replay position' });
}

describe('ReplayPage', () => {
  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '#/replay/game-1';
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    // No real contexts under jsdom: a stub for WebGL (the probe passes), none for 2D.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((type: string) =>
      type === 'webgl2' || type === 'webgl' ? ({} as unknown as RenderingContext) : null) as typeof HTMLCanvasElement.prototype.getContext);
    stubFetch(() => new Response(JSON.stringify(stream), { status: 200 }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('shows loading, then the HUD, table, log and controls', async () => {
    render(<ReplayPage gameId="game-1" at={null} returnHash={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading replay');
    await screen.findByRole('slider', { name: 'Replay position' });
    expect(fetch).toHaveBeenCalledWith('/api/replay?id=game-1', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(screen.getByTestId('replay-canvas')).toBeInTheDocument();
    expect(screen.getByLabelText('Game state')).toHaveTextContent('Turn 1');
    expect(screen.getByRole('list', { name: 'Actions' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Play/ })).toBeInTheDocument();
    expect(counter()).toBe(at(0));
    expect(screen.getByText('Recorded')).toHaveAttribute('title', expect.stringContaining('full detail'));
    expect(document.title).toBe('Tapps Tracker – Replay');
  });

  it('pauses for whole-game notes, keeps drafts off the timeline and saves only the reviewed changes', async () => {
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } },
      close: { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open'); } },
    });
    const writes: unknown[] = [];
    let reads = 0;
    let note = 'First thought';
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        writes.push([url, body]);
        if (url === '/api/game/annotation') note = body.note;
        return Response.json({ ...body, reasons: ['Flood', 'Misplay'], nothing_to_learn: false });
      }
      if (url.startsWith('/api/replay?id=')) return Response.json(stream);
      if (url === '/api/game?id=game-1') {
        reads++;
        return Response.json({
          game: { outcome: 'loss', best_of: 1 },
          annotation: { note }, reasons: ['Flood'],
          reason_options: [{ label: 'Flood' }, { label: 'Misplay' }, { label: 'Sideboarding', bo3_only: true }],
        });
      }
      return new Response('', { status: 404 });
    });
    await renderPage();
    const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'n' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(reads).toBe(0);
    click('Play');
    fireEvent.keyDown(window, { key: 'N' });
    const dialog = screen.getByRole('dialog', { name: 'Game notes' });
    const field = await within(dialog).findByRole('textbox');
    expect(field).toHaveValue('First thought');
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Flood' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Sideboarding')).toBeNull();
    const position = counter();
    click('Add loss reason');
    const picker = within(dialog).getByRole('combobox', { name: /Add loss reason/ });
    // The dialog normally gives text inputs vertical margins. In this row
    // that would stretch Cancel beyond the field in both directions.
    const moduleName = 'node:fs';
    const fs = await import(/* @vite-ignore */ moduleName) as { readFileSync(path: string, encoding: 'utf8'): string };
    const sheet = render(<style>{fs.readFileSync('src/styles.css', 'utf8')}</style>);
    const style = getComputedStyle(picker);
    expect([style.marginTop, style.marginBottom]).toEqual(['0px', '0px']);
    expect(style.paddingLeft).toBe('10px');
    sheet.unmount();
    fireEvent.change(picker, { target: { value: 'Slow start' } });
    fireEvent.keyDown(picker, { key: 'Enter' });
    expect(await within(dialog).findByRole('button', { name: 'Slow start' })).toHaveAttribute('aria-pressed', 'true');
    click('Misplay');
    fireEvent.change(field, { target: { value: 'Draft' } });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(writes).toEqual([]);
    expect(counter()).toBe(position);
    click('Clip');
    click('Notes');
    expect(await screen.findByLabelText('Your note')).toHaveValue('First thought');
    expect(screen.getByRole('button', { name: 'Misplay' })).toHaveAttribute('aria-pressed', 'false');
    click('Misplay');
    fireEvent.change(screen.getByLabelText('Your note'), { target: { value: 'Held removal too long.' } });
    click('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes).toEqual([
      ['/api/game/reasons', { game_id: 'game-1', reason: 'Misplay', on: true }],
      ['/api/game/annotation', { game_id: 'game-1', note: 'Held removal too long.' }],
    ]);
    expect(screen.getByRole('slider', { name: 'Clip start' })).toBeInTheDocument();
    expect(counter()).toBe(position);
    click('Notes');
    expect(await screen.findByLabelText('Your note')).toHaveValue('Held removal too long.');
    expect(reads).toBe(3);
    click('Cancel');
    expect(writes).toHaveLength(2);
  });

  it('jumps to the next attack from Actions or C, pauses and stops at the last combat', async () => {
    await renderPage();
    const button = screen.getByRole('button', { name: 'Next combat' });
    const attack = rel(stream.events.findIndex(event => event.kind === 'attack'));
    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Search actions' }), { key: 'c' });
    expect(counter()).toBe(at(0));
    fireEvent.click(screen.getByRole('button', { name: /Play/ }));
    fireEvent.click(button);
    expect(counter()).toBe(attack);
    expect(screen.getByRole('button', { name: /Play/ })).toHaveAttribute('aria-pressed', 'false');
    expect(button).toBeDisabled();
    fireEvent.keyDown(window, { key: 'c' });
    expect(counter()).toBe(attack);
    fireEvent.keyDown(window, { key: 'Home' });
    fireEvent.click(screen.getByRole('button', { name: 'Hide actions' }));
    fireEvent.keyDown(window, { key: 'C' });
    expect(counter()).toBe(attack);
  });

  it('shows the newest saved Coach moments by turn and allows hiding just the markers', async () => {
    const moments = [{ turn: 4, title: 'First choice' }, { turn: 4, title: 'Second choice' }, { turn: 100, title: 'Outside' }];
    const reviews = [{ reply: { moments } }, { reply: { moments: [{ turn: 1, title: 'Old advice' }] } }];
    const requests = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') throw new Error('Replay must never request a review');
      if (url === '/api/ai-review/status') return Response.json({ enabled: true, features: { game: true } });
      if (url === '/api/ai-review?kind=game&game_id=game-1') return Response.json({ ready: true, reviews });
      if (url.startsWith('/api/replay?id=')) return Response.json(stream);
      return new Response('', { status: 404 });
    });
    vi.stubGlobal('fetch', requests);
    await renderPage();
    const marker = await screen.findByRole('button', { name: /AI Coach, turn 4, First choice · Second choice/ });
    expect(screen.getAllByRole('button', { name: /AI Coach, turn/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Play/ }));
    fireEvent.click(marker);
    expect(counter()).toBe(rel(stream.events.findIndex(e => e.kind === 'turn' && e.turn === 4)));
    expect(screen.getByRole('button', { name: /Play/ })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Replay Options' }));
    const toggle = screen.getByRole('checkbox', { name: /Show AI Coach/ });
    fireEvent.click(toggle);
    expect(marker).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY)!)).toMatchObject({ coachMarkers: false });
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: /AI Coach, turn 4/ })).toBeInTheDocument();
    expect(requests.mock.calls.filter(([url]) => url.startsWith('/api/ai-review')).map(([url]) => url)).toEqual([
      '/api/ai-review/status', '/api/ai-review?kind=game&game_id=game-1',
    ]);
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('skips the saved review read and controls when Game review is off', async () => {
    const requests = vi.fn(async (url: string) => {
      if (url === '/api/ai-review/status') return Response.json({ enabled: true, features: { game: false } });
      return Response.json(stream);
    });
    vi.stubGlobal('fetch', requests);
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Replay Options' }));
    expect(screen.queryByText(/Show AI Coach/)).not.toBeInTheDocument();
    expect(requests.mock.calls.filter(([url]) => url.startsWith('/api/ai-review')).map(([url]) => url)).toEqual(['/api/ai-review/status']);
  });

  it('finds spells by name and silent combat steps, pausing and wrapping in either direction', async () => {
    await renderPage();
    const search = screen.getByRole('searchbox', { name: 'Search actions' });
    const change = (value: string) => fireEvent.change(search, { target: { value } });
    change('  llanowar ELVES ');
    expect(counter()).toBe(at(0));
    fireEvent.click(screen.getByRole('button', { name: /Play/ }));
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(counter()).toBe(rel(stream.events.findIndex(e => e.kind === 'stack_push' && e.card === 'a1002')));
    expect(screen.getByRole('button', { name: /Play/ })).toBeInTheDocument();
    change('combat');
    expect(screen.getByText(/Combat · Declare attack/)).toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Enter', shiftKey: true });
    expect(screen.getByText('3/3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next match' }));
    expect(screen.getByText('1/3')).toBeInTheDocument();
    expect(counter()).toBe(rel(stream.events.findIndex(e => e.kind === 'phase' && e.phase === 'Phase_Combat')));
    change('no matches here');
    expect(screen.getByText('No matching actions.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next match' })).toBeDisabled();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveValue('');
    expect(screen.getByText('Opponent passes')).toBeInTheDocument();
  });

  it('pauses on open, resumes unchanged playback and keeps a draft through cancel and retry', async () => {
    vi.stubGlobal('VideoEncoder', class {});
    vi.stubGlobal('VideoFrame', class {});
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    await renderPage();
    const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
    click('Play');
    click('Export video');
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    click('Cancel');
    click('Pause');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'i' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'o' });
    click(/^Export clip/);
    expect(screen.getByLabelText('Range')).toHaveValue('clip');
    expect(screen.getByLabelText('Start')).toHaveValue(String(START + 1));
    expect(screen.getByLabelText('End')).toHaveValue(String(START + 2));
    fireEvent.change(screen.getByLabelText('End'), { target: { value: String(START + 3) } });
    click('Cancel');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('slider', { name: 'Clip end' })).toBeNull();
    click('Export video');
    expect(screen.getByLabelText('End')).toHaveValue(String(START + 3));
    click('Export');
    click('Try again');
    expect(screen.getByLabelText('Start')).toHaveValue(String(START + 1));
    expect(screen.getByLabelText('End')).toHaveValue(String(START + 3));
    click('Cancel');
    click('Clip');
    click('Clear');
    click('Export video');
    expect(screen.getByLabelText('Range')).toHaveValue('game');
  });

  it('selects in either direction, trims by event and leaves a click as a seek', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clip' }));
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    const track = screen.getByRole('slider', { name: 'Replay position' });
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 10, (nav - 1) * 10, 20));
    const drag = (from: number, to: number) => {
      fireEvent.pointerDown(track, { button: 0, clientX: from * 10, pointerId: 1 });
      fireEvent.pointerUp(track, { clientX: to * 10, pointerId: 1 });
    };
    const start = screen.getByRole('slider', { name: 'Clip start' });
    const end = screen.getByRole('slider', { name: 'Clip end' });
    const bounds = () => [start, end].map(el => Number(el.getAttribute('aria-valuenow')));
    expect(bounds()).toEqual([1, stream.events.findIndex(e => e.kind === 'turn' && e.turn === 2) - START]);
    drag(9, 3);
    expect(bounds()).toEqual([4, 10]);
    drag(4, 8);
    expect(bounds()).toEqual([5, 9]);
    drag(0, 0);
    expect(bounds()).toEqual([5, 9]);
    expect(counter()).toBe(at(0));
    fireEvent.keyDown(start, { key: 'ArrowRight' });
    expect(counter()).toBe(at(5));
    expect(bounds()).toEqual([6, 9]);
    fireEvent.keyDown(end, { key: 'Home' });
    expect(bounds()).toEqual([6, 6]);
    expect(screen.getByRole('button', { name: /Export clip 0:03/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(counter()).toBe(at(5));
  });

  it('lets the player set clip bounds from the timeline, then locks playback until Cancel', async () => {
    vi.stubGlobal('VideoEncoder', class {});
    vi.stubGlobal('VideoFrame', class {});
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Export video' }));
    fireEvent.change(screen.getByLabelText('Range'), { target: { value: 'clip' } });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: 'Set clip end here' }));
    expect(screen.getByLabelText('End')).toHaveValue(String(START + 1));
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(screen.getByRole('progressbar')).toHaveFocus();
    for (const area of ['.replay-header', '.replay-controls', '.replay-log-panel', '.replay-canvas-wrap']) {
      expect(document.querySelector(area)).toHaveAttribute('inert');
    }
    fireEvent.keyDown(window, { key: 'End' });
    fireEvent.keyDown(window, { key: ' ' });
    // Only the canvas follows the export clock. The locked viewer stays put.
    expect(counter()).toBe(at(1));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(counter()).toBe(at(1));
    expect(document.querySelector('.replay-controls')).not.toHaveAttribute('inert');
    fireEvent.keyDown(window, { key: 'End' });
    expect(counter()).toBe(last);
  });

  it('releases playback when a browser can encode video but cannot draw the table', async () => {
    vi.stubGlobal('VideoEncoder', class {});
    vi.stubGlobal('VideoFrame', class {});
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Export video' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(screen.getByText(/Video export needs a working WebGL table/)).toBeInTheDocument();
    expect(document.querySelector('.replay-controls')).not.toHaveAttribute('inert');
  });

  it('restores the document title on unmount', async () => {
    document.title = 'Before';
    const { unmount } = render(<ReplayPage gameId="game-1" at={null} returnHash={null} />);
    expect(document.title).toBe('Tapps Tracker – Replay');
    unmount();
    expect(document.title).toBe('Before');
  });

  it('seeks to the ?at= deep link on load', async () => {
    const turn3 = stream.turns.find((t) => t.turn === 3)!;
    await renderPage({ at: turn3.first_seq });
    const index = stream.events.findIndex((e) => e.seq === turn3.first_seq);
    expect(counter()).toBe(rel(index));
    expect(screen.getByLabelText('Game state')).toHaveTextContent('Turn 3');
  });

  it('opens a ?row= deep link at the first event derived from that game_events row', async () => {
    // Several events can share one row; the viewer opens at the first of them.
    const tagged = { ...stream, events: stream.events.map((event, i) => ({ ...event, row_id: 500 + Math.floor(i / 3) })) };
    stubFetch(() => new Response(JSON.stringify(tagged), { status: 200 }));
    const rowIndex = Math.floor((START + 4) / 3);
    await renderPage({ row: 500 + rowIndex });
    expect(counter()).toBe(rel(rowIndex * 3));
  });

  it('prefers ?at= over ?row= and falls back to the start for an unknown row', async () => {
    const tagged = { ...stream, events: stream.events.map((event, i) => ({ ...event, row_id: 500 + i })) };
    stubFetch(() => new Response(JSON.stringify(tagged), { status: 200 }));
    const { unmount } = render(<ReplayPage gameId="game-1" at={stream.events[START + 2].seq} row={507} returnHash={null} />);
    await screen.findByRole('slider', { name: 'Replay position' });
    expect(counter()).toBe(at(2));
    unmount();
    await renderPage({ row: 99999 });
    expect(counter()).toBe(at(0));
  });

  it('renders the unavailable reason with a back link', async () => {
    stubFetch(() => new Response(JSON.stringify({ error: 'replay_unavailable', reason: 'no events' }), { status: 404 }));
    render(<ReplayPage gameId="game-1" at={null} returnHash="#/game?id=game-1" />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This game has no replay.');
    expect(alert).toHaveTextContent('Reason: no events.');
    expect(within(alert).getByRole('link', { name: /Back/ })).toHaveAttribute('href', '#/game?id=game-1');
  });

  it('labels reconstructed streams with their limitations and disables hindsight', async () => {
    const reconstructed = { ...stream, fidelity: 'reconstructed', limitations: ['Blocks are inferred.'] };
    stubFetch(() => new Response(JSON.stringify(reconstructed), { status: 200 }));
    await renderPage();
    expect(screen.getByText('Reconstructed')).toHaveAttribute('title', expect.stringContaining('Blocks are inferred.'));
    fireEvent.click(screen.getByRole('button', { name: 'Replay Options' }));
    expect(screen.getByRole('checkbox', { name: /Hindsight/ })).toBeDisabled();
  });

  it('renders an error for an unknown game', async () => {
    stubFetch(() => new Response(JSON.stringify({ error: 'not_found' }), { status: 404 }));
    render(<ReplayPage gameId="nope" at={null} returnHash={null} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load the replay.');
    expect(within(alert).getByRole('link', { name: /Back/ })).toHaveAttribute('href', '#/replay');
  });

  it('moves the clock with keyboard shortcuts and ignores them while typing', async () => {
    await renderPage();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(counter()).toBe(at(2));
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(counter()).toBe(at(1));
    fireEvent.keyDown(window, { key: 'k' });
    expect(screen.getByLabelText('Game state')).toHaveTextContent('Turn 2');
    fireEvent.keyDown(window, { key: 'K' });
    expect(screen.getByLabelText('Game state')).toHaveTextContent('Turn 3');
    fireEvent.keyDown(window, { key: 'End' });
    expect(counter()).toBe(last);
    // Home is turn 1: nothing before it is navigable.
    fireEvent.keyDown(window, { key: 'Home' });
    expect(counter()).toBe(at(0));
    expect(screen.getByLabelText('Game state')).toHaveTextContent('Turn 1');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(counter()).toBe(at(0));

    fireEvent.keyDown(window, { key: ']' });
    expect(screen.getByRole('combobox')).toHaveValue('2');
    fireEvent.keyDown(window, { key: '[' });
    expect(screen.getByRole('combobox')).toHaveValue('1');

    fireEvent.keyDown(window, { key: 'g' });
    const goTo = screen.getByPlaceholderText('Go to turn…');
    expect(goTo).toHaveFocus();
    fireEvent.keyDown(goTo, { key: 'ArrowRight' });
    expect(counter()).toBe(at(0));
    fireEvent.change(goTo, { target: { value: '4' } });
    fireEvent.submit(goTo.closest('form')!);
    expect(screen.getByLabelText('Game state')).toHaveTextContent('Turn 4');

    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByRole('button', { name: /Pause/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByRole('button', { name: /Play/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('uses the final timestamp even with an opening deal', async () => {
    await renderPage();
    fireEvent.keyDown(window, { key: 'End' });
    const end = formatClock(stream.events[total - 1].t);
    expect(screen.getByText(`${end} / ${end}`)).toBeInTheDocument();
  });

  it('keeps the current position when Go to turn is blank', async () => {
    await renderPage();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.submit(screen.getByPlaceholderText('Go to turn…').closest('form')!);
    expect(counter()).toBe(at(1));
  });

  it('lets Space toggle a focused option without starting playback', async () => {
    await renderPage();
    fireEvent.keyDown(window, { key: 't' });
    const mirror = screen.getByRole('checkbox', { name: /Mirror opponent/ });
    const checked = (mirror as HTMLInputElement).checked;
    mirror.focus();
    await userEvent.keyboard(' ');
    expect((mirror as HTMLInputElement).checked).toBe(!checked);
    expect(screen.getByRole('button', { name: /Play/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows the ending screen at the last event and clears it when scrubbing back', async () => {
    await renderPage();
    expect(screen.queryByRole('dialog', { name: 'Game result' })).toBeNull();
    fireEvent.keyDown(window, { key: 'End' });
    const result = screen.getByRole('dialog', { name: 'Game result' });
    expect(result).toHaveClass('replay-end-win');
    expect(within(result).getByRole('heading')).toHaveTextContent('Victory');
    expect(result).toHaveTextContent('Opponent conceded');
    expect(within(result).getByLabelText('Final life totals')).toHaveTextContent('18');
    expect(screen.getByLabelText('Game state')).toHaveTextContent('Victory');

    fireEvent.click(within(result).getByRole('button', { name: 'Show table' }));
    expect(screen.queryByRole('dialog', { name: 'Game result' })).toBeNull();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.keyDown(window, { key: 'End' });
    expect(screen.getByRole('dialog', { name: 'Game result' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Watch again' }));
    expect(screen.queryByRole('dialog', { name: 'Game result' })).toBeNull();
    expect(counter()).toBe(at(0));
    expect(screen.getByRole('button', { name: /Pause/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(window, { key: ' ' });
  });

  it('seeks when a log row is clicked and highlights it', async () => {
    await renderPage();
    const log = screen.getByRole('list', { name: 'Actions' });
    const row = within(log).getByText('Opponent passes').closest('li')!;
    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-current', 'step');
    const note = stream.events.find((e) => e.kind === 'note' && e.log?.text === 'Opponent passes')!;
    expect(counter()).toBe(rel(stream.events.indexOf(note)));
  });

  it('writes the position into the hash while paused, without new history entries', async () => {
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');
    await renderPage({ returnHash: '#/games' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(replace).toHaveBeenCalled(), { timeout: 1500 });
    const url = String(replace.mock.calls.at(-1)?.[2]);
    expect(url).toContain(`at=${stream.events[START + 1].seq}`);
    expect(url).toContain('return=%23%2Fgames');
    expect(push).not.toHaveBeenCalled();
  });

  it('never rewrites the hash during playback, and debounces it once paused', async () => {
    const replace = vi.spyOn(window.history, 'replaceState');
    await renderPage();
    vi.useFakeTimers();
    fireEvent.keyDown(window, { key: ' ' });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(counter()).not.toBe(at(0));
    expect(replace).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: ' ' });
    // Rapid steps while paused collapse into one write after the debounce.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(replace).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('restores only the original colors and leaves the border and table style alone', async () => {
    const colors = { felt: 'blue', playerSleeve: 'gold', opponentSleeve: 'forest' };
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ ...colors, speed: 2 }));
    await renderPage();
    fireEvent.keyDown(window, { key: 't' });
    const options = within(screen.getByRole('dialog', { name: 'Replay Options' }));
    const button = (name: string) => options.getByRole('button', { name });
    expect(button('Textured')).toHaveAttribute('aria-pressed', 'true');
    for (const name of ['Felt: Deep Teal', 'Your sleeves: Ivory', 'Opponent sleeves: Copper', 'Top-down', 'None']) {
      fireEvent.click(button(name));
    }
    expect(button('Felt: Deep Teal')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Smooth'));
    expect(button('Smooth')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Restore original colors'));
    expect(button('None')).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}')).toMatchObject({
      ...colors, tableStyle: 'smooth', tableBorder: 'none', camera: 'topdown', speed: 2,
    });
  });

  it('falls back from retired styles and remembers a borderless table', async () => {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ tableStyle: 'classic', tableBorder: 'wide', felt: 'sage' }));
    await renderPage();
    fireEvent.keyDown(window, { key: 't' });
    const options = within(screen.getByRole('dialog', { name: 'Replay Options' }));
    const button = (name: string) => options.getByRole('button', { name });
    expect(button('Wood')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Carbon fiber'));
    expect(JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}').tableBorder).toBe('carbon');
    expect(options.queryByRole('button', { name: /Classic|Wide wood/ })).not.toBeInTheDocument();
    expect(button('Textured')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('None'));
    fireEvent.click(button('Smooth'));
    expect(button('None')).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}')).toMatchObject({
      tableStyle: 'smooth', tableBorder: 'none', felt: 'sage',
    });
  });

  it('persists Replay Options choices', async () => {
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Table' })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 't' });
    const dialog = screen.getByRole('dialog', { name: 'Replay Options' });
    expect(within(dialog).getByRole('heading', { name: 'Replay Options' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Felt: Blue' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Opponent sleeves: Gold' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Top-down' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Mirror opponent/ }));
    const saved = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}');
    expect(saved).toMatchObject({ felt: 'blue', opponentSleeve: 'gold', camera: 'topdown', mirrorOpponent: true });
    expect(within(dialog).getByRole('button', { name: 'Felt: Blue' })).toHaveAttribute('aria-pressed', 'true');
    // Recorded streams support hindsight (on by default).
    const hindsight = within(dialog).getByRole('checkbox', { name: /Hindsight/ });
    expect(hindsight).toBeChecked();
    fireEvent.click(hindsight);
    expect(JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}').hindsight).toBe(false);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('collapses the Actions panel to a rail and remembers it', async () => {
    const { unmount } = render(<ReplayPage gameId="game-1" at={null} returnHash={null} />);
    await screen.findByRole('slider', { name: 'Replay position' });
    const panel = screen.getByRole('complementary', { name: 'Action log' });
    const hide = within(panel).getByRole('button', { name: 'Hide actions' });
    // Same control as the sidebar's: the « » glyph pair, mirrored for a right-hand panel.
    expect(hide).toHaveTextContent('\u00bb');
    expect(hide).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(hide);
    expect(screen.queryByRole('list', { name: 'Actions' })).not.toBeInTheDocument();
    expect(panel).toHaveClass('replay-log-collapsed');
    expect(panel.closest('.replay-body')).toHaveClass('replay-body-log-collapsed');
    const show = within(panel).getByRole('button', { name: 'Show actions' });
    expect(show).toHaveTextContent('\u00ab');
    expect(JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}').logCollapsed).toBe(true);
    unmount();

    // A new visit opens collapsed; expanding brings the log back.
    await renderPage();
    const again = screen.getByRole('complementary', { name: 'Action log' });
    expect(again).toHaveClass('replay-log-collapsed');
    fireEvent.click(within(again).getByRole('button', { name: 'Show actions' }));
    expect(screen.getByRole('list', { name: 'Actions' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}').logCollapsed).toBe(false);
  });

  it('previews the stack as large cards, top first, with targeting arrows', async () => {
    const push = stream.events.find((e) => e.kind === 'stack_push' && e.stack_id === 's2')!;
    await renderPage({ at: push.seq });
    const list = screen.getByRole('list', { name: 'Stack' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((item) => item.getAttribute('data-stack-id'))).toEqual(['s2', 's1']);
    expect(items[0]).toHaveClass('replay-stack-full', 'replay-stack-opp', 'replay-stack-top');
    expect(items[0]).toHaveTextContent('Negate');
    expect(items[0]).toHaveTextContent('Opponent · Spell · resolves next');
    expect(items[1]).toHaveTextContent('Llanowar Elves');
    expect(items[1]).toHaveClass('replay-stack-you', 'replay-stack-targeted');
    // Negate counters the Elves: one arrow from its card to the Elves' card.
    const arrows = document.querySelectorAll('.replay-arrows [data-arrow]');
    expect([...arrows].map((a) => a.getAttribute('data-arrow'))).toEqual(['target:s2:212']);
    expect(arrows[0]).toHaveClass('replay-arrow-target');
    expect((arrows[0] as SVGGElement).style.getPropertyValue('--arrow-glow')).toMatch(/^hsl\(/);
    // Only the cards take pointer events: the layer itself is click-through (CSS), cards open the card page.
    fireEvent.click(items[0]);
    expect(window.location.hash).toMatch(/^#\/card\//);
  });

  it('holds a resolved item with its stamp while paused, until the next step', async () => {
    const trigger = stream.events.find((e) => e.kind === 'stack_push' && e.stack_id === 's5')!;
    await renderPage({ at: trigger.seq });
    expect(within(screen.getByRole('list', { name: 'Stack' })).getAllByRole('listitem')).toHaveLength(1);
    vi.useFakeTimers();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.queryByRole('list', { name: 'Stack' })).toBeInTheDocument();
    const leaving = () => document.querySelector('.replay-stack-exits .replay-stack-leaving[data-stack-id="s5"]');
    expect(leaving()).toHaveClass('replay-stack-resolved');
    expect(leaving()).toHaveTextContent('Resolved');
    expect(document.querySelector('.replay-stack-preview')).toHaveClass('replay-stack-held');
    expect(within(screen.getByRole('list', { name: 'Stack' })).queryAllByRole('listitem')).toHaveLength(0);
    // Paused: the stamped card outlasts the exit animation.
    act(() => {
      vi.advanceTimersByTime(STACK_EXIT_MS * 3);
    });
    expect(leaving()).toHaveTextContent('Resolved');
    // The next step changes the board: the held item goes.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(leaving()).toBeNull();
    // Seeking never animates: jumping onto a stack shows it at once, with no exits.
    fireEvent.keyDown(window, { key: 'Home' });
    expect(document.querySelector('.replay-stack-exits')).toBeNull();
  });

  it('drops a held item once play resumes, after the exit animation', async () => {
    const trigger = stream.events.find((e) => e.kind === 'stack_push' && e.stack_id === 's5')!;
    await renderPage({ at: trigger.seq });
    vi.useFakeTimers();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    const leaving = () => document.querySelector('.replay-stack-exits .replay-stack-leaving[data-stack-id="s5"]');
    expect(leaving()).toHaveTextContent('Resolved');
    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByRole('button', { name: /Pause/ })).toBeInTheDocument();
    // Playing again: the exit animation runs and the item is dropped after it.
    expect(document.querySelector('.replay-stack-held')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(STACK_EXIT_MS);
    });
    expect(leaving()).toBeNull();
  });

  it('flashes a resolving item on its way out during playback and drops it after the animation', async () => {
    const trigger = stream.events.find((e) => e.kind === 'stack_push' && e.stack_id === 's5')!;
    await renderPage({ at: trigger.seq });
    vi.useFakeTimers();
    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByRole('button', { name: /Pause/ })).toBeInTheDocument();
    const leaving = () => document.querySelector('.replay-stack-exits .replay-stack-leaving[data-stack-id="s5"]');
    // The clock holds each event for at least 600 ms, longer than the exit animation.
    for (let waited = 0; !leaving() && waited < 5000; waited += 50) {
      act(() => {
        vi.advanceTimersByTime(50);
      });
    }
    expect(leaving()).toHaveClass('replay-stack-resolved');
    expect(document.querySelector('.replay-stack-held')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(STACK_EXIT_MS);
    });
    expect(leaving()).toBeNull();
  });

  it('shows a notice instead of the canvas below 900 px but keeps the log', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
    await renderPage();
    expect(screen.queryByTestId('replay-canvas')).not.toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('at least 900 px wide');
    expect(screen.getByRole('list', { name: 'Actions' })).toBeInTheDocument();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByTestId('replay-canvas')).toBeInTheDocument();
  });

  it('explains when the browser has no WebGL instead of leaving the table blank', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    await renderPage();
    expect(screen.queryByTestId('replay-canvas')).not.toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('needs WebGL');
    expect(screen.getByRole('list', { name: 'Actions' })).toBeInTheDocument();
  });

  it('opens the video export dialog, which says when the browser cannot encode video', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Export video' }));
    const dialog = screen.getByRole('dialog', { name: 'Export video' });
    // jsdom has no WebCodecs: the dialog explains instead of offering options.
    expect(dialog).toHaveTextContent(/cannot encode video/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Export video' })).not.toBeInTheDocument();
  });

  it('opens with the export dialog at the speed a Share link asked for, then drops ?export= from the address', async () => {
    vi.stubGlobal('VideoEncoder', class {});
    vi.stubGlobal('VideoFrame', class {});
    window.location.hash = '#/replay/game-1?return=%23%2Fgame%2Fgame-1&export=2';
    render(<ReplayPage gameId="game-1" at={null} returnHash="#/game/game-1" exportSpeed={2} exportHide exportName="gearwright-vs-boros-2026-10-27" />);
    const dialog = await screen.findByRole('dialog', { name: 'Export video' });
    expect(within(dialog).getByRole('combobox', { name: 'Speed' })).toHaveValue('2');
    // The Share dialog's switch arrives ticked.
    expect(within(dialog).getByRole('checkbox', { name: /Hide opponent's name/ })).toBeChecked();
    expect(within(dialog).getByRole('combobox', { name: 'Range' })).toHaveValue('game');
    expect(window.location.hash).toBe('#/replay/game-1?return=%23%2Fgame%2Fgame-1');
  });

  it('opens the clip picker from Share without starting an export', async () => {
    vi.stubGlobal('VideoEncoder', class {});
    vi.stubGlobal('VideoFrame', class {});
    window.location.hash = '#/replay/game-1?export=1&clip=1&anon=1';
    render(<ReplayPage gameId="game-1" at={null} returnHash={null} exportSpeed={1} exportClip exportHide />);
    const dialog = within(await screen.findByRole('dialog', { name: 'Export video' }));
    expect(dialog.getByRole('combobox', { name: 'Range' })).toHaveValue('clip');
    expect(dialog.getByRole('combobox', { name: 'Start' })).toBeEnabled();
    expect(dialog.getByRole('combobox', { name: 'End' })).toBeEnabled();
    expect(dialog.getByRole('checkbox', { name: /Hide opponent's name/ })).toBeChecked();
    expect(window.location.hash).toBe('#/replay/game-1');
  });

  it('opens without the export dialog when no speed is asked for', async () => {
    vi.stubGlobal('VideoEncoder', class {});
    vi.stubGlobal('VideoFrame', class {});
    await renderPage();
    expect(screen.queryByRole('dialog', { name: 'Export video' })).not.toBeInTheDocument();
    // Opened from the replay page, Hide opponent's name starts off, as before.
    fireEvent.click(screen.getByRole('button', { name: 'Export video' }));
    expect(within(screen.getByRole('dialog', { name: 'Export video' })).getByRole('checkbox', { name: /Hide opponent's name/ })).not.toBeChecked();
  });

  it('cleans up the clock, timers and listeners when navigating replay -> overview -> replay', async () => {
    const dispose = vi.spyOn(PlaybackClock.prototype, 'dispose');
    const added: Array<[string, unknown]> = [];
    const removed: Array<[string, unknown]> = [];
    const realAdd = window.addEventListener.bind(window);
    const realRemove = window.removeEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      added.push([type, listener]);
      realAdd(type, listener, options);
    });
    vi.spyOn(window, 'removeEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
      removed.push([type, listener]);
      realRemove(type, listener, options);
    });

    function Harness({ page }: { page: 'replay' | 'overview' }) {
      return page === 'replay' ? <ReplayPage gameId="game-1" at={null} returnHash={null} /> : <p>Overview</p>;
    }
    const { rerender } = render(<Harness page="replay" />);
    await screen.findByRole('slider', { name: 'Replay position' });
    // Leave while playing: the pending playback timer must not survive.
    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByRole('button', { name: /Pause/ })).toBeInTheDocument();

    rerender(<Harness page="overview" />);
    await waitFor(() => expect(dispose).toHaveBeenCalledTimes(1));
    const first = dispose.mock.contexts[0] as PlaybackClock;
    expect(first.isPlaying).toBe(false);
    expect(first.isDisposed).toBe(true);
    expect(first.listenerCount).toBe(0);
    // Every window listener the page added is gone (keyboard, resize, storage).
    for (const [type, listener] of added) {
      expect(removed.some(([t, l]) => t === type && l === listener)).toBe(true);
    }
    // A disposed clock ignores further commands instead of scheduling timers.
    first.play();
    expect(first.isPlaying).toBe(false);

    added.length = 0;
    removed.length = 0;
    rerender(<Harness page="replay" />);
    await screen.findByRole('slider', { name: 'Replay position' });
    expect(counter()).toBe(at(0));
    // The new page's shortcuts drive only the new clock.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(counter()).toBe(at(1));
    expect(added.filter(([type]) => type === 'keydown')).toHaveLength(1);
  });
});

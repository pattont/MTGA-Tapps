import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../App';
import { SideboardApp } from '../SideboardApp';
import { INTERVALS, intervalFor } from '../poll';
import { sideboardNotes } from '../sideboardNotes';
import { defaultSettings, tauri } from '../tauri';
import { inGamePayload, planPayload, sideboardPlan } from './fixtures';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('shows tactical bullets, preserves the player’s lines and resizes for the remaining advice', async () => {
  const note = 'Suggested by AI, 12/7/26. Only two matches recorded. Bring in cheap removal; keep a blocker. '
    + 'On the play, race them; on the draw, hold removal. Watch for: Shock; Sheoldred, the Apocalypse.'
    + '\n\nYour earlier note: My reminder.\nKeep two lands.';
  const view = { ...defaultSettings(), id: 'one', plan: sideboardPlan({ note }) };
  const invoke = vi.spyOn(tauri, 'invoke').mockResolvedValueOnce(view);
  const { container } = render(<SideboardApp />);
  const toggle = await screen.findByRole('button', { name: 'Show all' });
  const bullets = () => screen.getAllByRole('listitem').map(item => item.textContent);
  expect(bullets()).toEqual([
    'Keep a blocker.', 'Play Race them.', 'Draw Hold removal.', 'Watch Shock · Sheoldred, the Apocalypse.',
  ]);
  expect(container.querySelector('.plan-note')?.textContent).toEqual('My reminder.\nKeep two lands.');
  expect(screen.queryByText(/Suggested by AI/)).toBeNull();
  invoke.mockClear();
  fireEvent.click(toggle);
  expect(bullets()).toHaveLength(6);
  expect(screen.getByText('Only two matches recorded.')).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith('size_sideboard', expect.objectContaining({ id: 'one' }));
  fireEvent.click(screen.getByRole('button', { name: 'Key points' }));
  expect(bullets()).toHaveLength(4);
});

it('keeps each saved play/draw variant together, including its cuts', () => {
  const notes = sideboardNotes('Suggested by AI, 7. 12. 26. Play — in 1 Negate. Out 1 Cut Down. '
    + 'Draw — in 1 Duress. Out 1 Opt. Keep mana open.');
  expect(notes?.brief).toEqual([
    { text: 'Keep mana open.' },
    { label: 'Play', text: 'In 1 Negate. Out 1 Cut Down.' },
    { label: 'Draw', text: 'In 1 Duress. Out 1 Opt.' },
  ]);
  expect(notes?.more).toBe(false);
});

it('keeps a shared list together while showing distinct play and draw advice', () => {
  const swaps = 'Play and draw — in 1 Negate. Out 1 Cut Down.';
  const notes = sideboardNotes('Suggested by AI, 12/7/26. ' + swaps
    + ' Play — Apply pressure. Draw — Hold up mana.');
  expect(notes?.all[0]).toEqual({ text: swaps });
  expect(notes?.brief).toEqual([
    { label: 'Play', text: 'Apply pressure.' },
    { label: 'Draw', text: 'Hold up mana.' },
  ]);
  expect(notes?.more).toBe(true);
  expect(sideboardNotes('Suggested by AI, 12/7/26. ' + swaps)?.brief).toEqual([{ text: swaps }]);
});

it('allows expanding a long single point and leaves ordinary notes alone', () => {
  const text = 'Keep ' + 'a very long list of cards '.repeat(10) + 'in mind.';
  expect(sideboardNotes('Suggested by AI, 12/7/26. ' + text)).toMatchObject({ more: true, all: [{ text }] });
  expect(sideboardNotes('Play around Shock. Watch for: Pierce.')).toBeNull();
  expect(sideboardNotes(null)).toBeNull();
});

it('opens over a folded deck only for the confirmed editor and hides with the next game', async () => {
  const data = planPayload();
  data.state!.sideboarding = 'finished-game';
  data.state!.review_left = 111;
  data.state!.review_right = 675;
  expect(intervalFor('online', data)).toBe(INTERVALS.inGame);
  let current = data;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(current))));
  const invoke = vi.spyOn(tauri, 'invoke');
  const { container } = render(<App />);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('set_sideboard', {
    view: expect.objectContaining({ id: 'finished-game', plan: data.sideboard_plan, reviewLeft: 111, reviewRight: 675 }),
  }));
  expect(container.querySelector('.panel')).toBeNull();
  const settings = (sideboardPopup: boolean) => window.dispatchEvent(new CustomEvent('tapps:overlay-settings', {
    detail: { ...defaultSettings(), sideboardPopup },
  }));
  settings(false);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('set_sideboard', { view: null }));
  invoke.mockClear();
  settings(true);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('set_sideboard', { view: expect.anything() }));
  current = inGamePayload();
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('set_sideboard', { view: null }));
});

it('drags from the header, minimizes independently and opens fresh after the next game', async () => {
  const view = { ...defaultSettings(), id: 'one', plan: sideboardPlan() };
  const update = (detail: unknown) => window.dispatchEvent(new CustomEvent('tapps:sideboard-view', { detail }));
  const invoke = vi.spyOn(tauri, 'invoke').mockResolvedValueOnce(view);
  const drag = vi.spyOn(tauri, 'startDragging');
  render(<SideboardApp />);
  await screen.findByText('Discard first.');
  fireEvent.mouseDown(screen.getByTitle('Drag to move'), { button: 0 });
  expect(drag).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByLabelText('Minimize sideboard'));
  expect(screen.queryByText('Discard first.')).toBeNull();
  expect(invoke).toHaveBeenCalledWith('size_sideboard', expect.objectContaining({ id: 'one', minimized: true }));
  fireEvent.click(screen.getByLabelText('Restore sideboard'));
  expect(screen.getByText('Discard first.')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Minimize sideboard'));
  update(null);
  await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  update({ ...view, id: 'two', plan: sideboardPlan({ next_game: 3, source: 'last_match', note: null }) });
  await screen.findByText('Game 3 next');
  expect(screen.getByText('Last match')).toBeTruthy();
});

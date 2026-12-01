import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { Panel } from '../components/Panel';
import { chooserText, gameChips, planFooter, showsPlan } from '../sideboardPlan';
import { defaultSettings } from '../tauri';
import { inGamePayload, offlinePayload, planPayload, sideboardPlan } from './fixtures';

afterEach(cleanup);

const noop = () => undefined;

function renderPanel(payload: ReturnType<typeof planPayload>) {
  return render(
    <Panel
      payload={payload}
      link="online"
      settings={defaultSettings()}
      pinned
      dock="right"
      sort="odds"
      onSort={noop}
      onCollapse={noop}
      onTogglePin={noop}
      onOpenSettings={noop}
      onDragStart={noop}
      onHover={noop}
      cursor={null}
      sideboardOpen={false}
      onToggleSideboard={noop}
    />,
  );
}

describe('the sideboard plan helpers', () => {
  it('shows only between games with the tracker on', () => {
    expect(showsPlan(planPayload())).toBe(true);
    expect(showsPlan({ ...planPayload(), state: { ...inGamePayload().state!, game_active: true } })).toBe(false);
    expect(showsPlan({ ...planPayload(), tracker: offlinePayload().tracker })).toBe(false);
    expect(showsPlan(inGamePayload())).toBe(false);
    expect(showsPlan(null)).toBe(false);
  });

  it('names the chooser, the game chips and the foot', () => {
    expect(chooserText(sideboardPlan())).toBe('They choose play');
    expect(chooserText(sideboardPlan({ chooser: 'you' }))).toBe('You choose play');
    expect(gameChips(sideboardPlan())).toEqual([
      { label: 'W', tone: 'w' },
      { label: '2', tone: 'next' },
      { label: '3', tone: 'later' },
    ]);
    expect(
      gameChips(sideboardPlan({ next_game: 3, games: [{ number: 1, outcome: 'win' }, { number: 2, outcome: 'loss' }] })).map((chip) => chip.label),
    ).toEqual(['W', 'L', '3']);
    expect(planFooter(sideboardPlan())).toEqual(['61 cards after swaps', 'Your plan']);
    expect(planFooter(sideboardPlan({ total: null }))).toEqual(['+3 −2', 'Your plan']);
    expect(planFooter(sideboardPlan({ source: 'last_match', match_date: null, match_record: { wins: 0, losses: 2 } }))[0]).toBe(' · games 2–3 0–2');
  });
});

describe('the panel between games', () => {
  it('shows the plan in place of the library', () => {
    renderPanel(planPayload());
    expect(screen.getByRole('group', { name: 'Sideboard plan' })).toBeTruthy();
    expect(screen.getByText('Game 2 next')).toBeTruthy();
    expect(screen.getByText('They choose play')).toBeTruthy();
    expect(screen.getByText('vs Azorius Lifegain')).toBeTruthy();
    expect(screen.getByText('Qarsi Revenant')).toBeTruthy();
    expect(screen.getByText('Discard first.')).toBeTruthy();
    expect(screen.getByText('61 cards after swaps')).toBeTruthy();
    expect(screen.queryByText('Land drops')).toBeNull();
    expect(screen.queryByText(/TURN/)).toBeNull();
  });

  it('shows the last match with no plan saved', () => {
    renderPanel(planPayload({ source: 'last_match', note: null, total: null, match_record: { wins: 1, losses: 1 } }));
    expect(screen.getByText('No plan saved. Last time you boarded:')).toBeTruthy();
    expect(screen.getByText('Last match')).toBeTruthy();
    expect(screen.queryByText('In')).toBeNull();
  });

  it('goes back to the library when the next game starts', () => {
    renderPanel({ ...planPayload(), state: inGamePayload().state, sideboard_plan: null });
    expect(screen.queryByRole('group', { name: 'Sideboard plan' })).toBeNull();
    expect(screen.getByText('Land drops')).toBeTruthy();
  });
});

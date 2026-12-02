import { afterEach, describe, expect, it } from 'vitest';
import type { AiReviewEstimate, GameTimelineRow } from '../api';
import {
  VIEW_STORAGE_KEY,
  actualCostText,
  costMoney,
  formatClock,
  isOpenerQuestion,
  lifeSeries,
  linkTurns,
  momentLogLines,
  readView,
  turnHeaderRowId,
  turnOwnerLabel,
  writeView,
  writtenParagraphs,
} from './secondOpinion';

function row(id: number, turn: number, type: string, text: string, life: [number, number] = [20, 20]): GameTimelineRow {
  return {
    id,
    turn_number: turn,
    phase: null,
    step: null,
    event_type: type,
    actor_role: null,
    text,
    text_segments: [],
    player_life: life[0],
    opponent_life: life[1],
  };
}

const TIMELINE: GameTimelineRow[] = [
  row(10, 1, 'turn', 'Turn 1 - YOUR TURN'),
  row(11, 1, 'land', '[0:10] You: played [Forest (Land)]'),
  row(20, 2, 'turn', "Turn 2 - OPPONENT'S TURN"),
  row(21, 2, 'cast', '[0:30] Opponent: cast [Shock (Instant)] -> [you]', [18, 20]),
  row(30, 3, 'turn', 'Turn 3 - YOUR TURN', [18, 20]),
  row(31, 3, 'draw', '[0:40] You: drew [Llanowar Elves]', [18, 20]),
  row(32, 3, 'cast', '[0:41] You: cast [Llanowar Elves (Creature 1/1)]', [18, 20]),
  row(33, 3, 'land', '[0:42] You: played [Forest (Land)]', [18, 20]),
  row(34, 3, 'attack', '[0:50] You attacking [opponent] with [Grizzly Bears (2/2)]', [18, 18]),
  row(35, 3, 'life_loss', '[0:51] Opponent: lost 2 life (now 18)', [18, 18]),
];

const ESTIMATE: AiReviewEstimate = {
  input_tokens: 3674,
  input_chars: 13961,
  cut_level: 0,
  cut_text: null,
  fits: true,
  budget_tokens: 12000,
  max_tokens: 1500,
  folded_turns: [],
  provider: 'openai',
  provider_label: 'OpenAI',
  model: 'gpt-6-luna',
  local: false,
  provider_ready: true,
  provider_missing: null,
  context_tokens: 4096,
  cost: {
    about_usd: 0.0011,
    at_most_usd: 0.0029,
    priced: true,
    local: false,
    free_tier: false,
    pricing_url: null,
    source: 'models.dev',
  },
};

afterEach(() => {
  window.localStorage.clear();
});

describe('second opinion helpers', () => {
  it('links "turn 13" and "T4" and leaves other words alone', () => {
    const segments = linkTurns('On turn 13 and T4 you Tapped out, but not at Tower 5.');
    expect(segments.filter((segment) => segment.kind === 'turn')).toEqual([
      { kind: 'turn', text: 'turn 13', turn: 13 },
      { kind: 'turn', text: 'T4', turn: 4 },
    ]);
    expect(segments.map((segment) => segment.text).join('')).toBe(
      'On turn 13 and T4 you Tapped out, but not at Tower 5.',
    );
  });

  it("finds a turn's header row for the replay link", () => {
    expect(turnHeaderRowId(TIMELINE, 3)).toBe(30);
    expect(turnHeaderRowId(TIMELINE, 9)).toBeNull();
  });

  it("names whose turn it was by the seat's own count", () => {
    expect(turnOwnerLabel(TIMELINE, 3)).toBe('your 2nd turn');
    expect(turnOwnerLabel(TIMELINE, 2)).toBe("opponent's 1st turn");
  });

  it("shows the turn's rows naming the moment's card, else its first rows", () => {
    expect(momentLogLines(TIMELINE, { turn: 3, card: 'Llanowar Elves' }).map((line) => line.id)).toEqual([31, 32]);
    expect(momentLogLines(TIMELINE, { turn: 3, card: 'Not In The Log' }).map((line) => line.id)).toEqual([
      31, 32, 33, 34,
    ]);
    expect(momentLogLines(TIMELINE, { turn: 3, card: null }, 2).map((line) => line.id)).toEqual([31, 32]);
  });

  it('reads life at the end of each turn', () => {
    expect(lifeSeries(TIMELINE)).toEqual([
      { turn: 1, you: 20, opp: 20 },
      { turn: 2, you: 18, opp: 20 },
      { turn: 3, you: 18, opp: 18 },
    ]);
  });

  it('words the cost before the click', () => {
    expect(costMoney(ESTIMATE)).toBe('About 0.1¢, at most 0.3¢.');
    expect(costMoney({ ...ESTIMATE, local: true, cost: { ...ESTIMATE.cost, local: true, about_usd: 0 } })).toBe(
      'Free, runs on this computer.',
    );
    expect(costMoney({ ...ESTIMATE, cost: { ...ESTIMATE.cost, priced: false, about_usd: null } })).toBe(
      'About 3,674 tokens in and up to 1,500 out.',
    );
  });

  it('words the cost after the answer', () => {
    const usage = { input_tokens: 3512, output_tokens: 1684, reasoning_tokens: 900, reported: true, cost_usd: 0.0012 };
    expect(actualCostText({ usage, local: false, provider_label: 'OpenAI' })).toBe(
      'cost about 0.1¢ (OpenAI counted 3,512 tokens in, 1,684 out)',
    );
    expect(actualCostText({ usage: { ...usage, reported: false }, local: false, provider_label: 'OpenAI' })).toBe(
      'cost about 0.1¢ (estimated)',
    );
    expect(actualCostText({ usage: null, local: true, provider_label: 'LM Studio' })).toBe('free, ran on this computer');
  });

  it('remembers the view, and survives storage that throws', () => {
    expect(readView()).toBe('moments');
    writeView('written');
    expect(window.localStorage.getItem(VIEW_STORAGE_KEY)).toBe('written');
    expect(readView()).toBe('written');
  });

  it('spots a question about the opening hand', () => {
    expect(isOpenerQuestion('Should I have kept my first seven?')).toBe(true);
    expect(isOpenerQuestion('Was my mulligan right?')).toBe(true);
    expect(isOpenerQuestion('Was Repurposing Bay right on turn 11?')).toBe(false);
  });

  it('writes the answer as prose, the question first', () => {
    const paragraphs = writtenParagraphs(
      {
        verdict: 'Lost the race.',
        answer: 'Keep.',
        moments: [{ turn: 4, title: 'Bad attack', card: null, what_happened: 'You attacked.', assessment: 'mistake', advice: 'Wait.' }],
        takeaways: ['Block more.'],
        confidence: 'low',
        limits: null,
      },
      'Keep?',
    );
    // The verdict sits above the view: not repeated.
    expect(paragraphs.map((paragraph) => paragraph.title)).toEqual([
      'Your question first.',
      'Turn 4: Bad attack.',
      'For next time.',
    ]);
    expect(paragraphs[1].text).toBe('You attacked. Wait.');
  });

  it('formats the wait', () => {
    expect(formatClock(134.6)).toBe('2:14');
  });
});

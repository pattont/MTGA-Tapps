import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { GameTimelineRow } from '../api';
import { TimelineList } from './TimelineList';
import { timelineEnding } from '../timelineActions';

it('uses the same plain language as shared games for endings', () => {
  expect(timelineEnding('You lost to DrawFromEmptyLib', 'loss')).toBe('You drew from an empty library');
  expect(timelineEnding('Winning seat: 2', 'win')).toBeNull();
  expect(timelineEnding('Opponent conceded/disconnected', 'win')).toBe('Opponent conceded or disconnected');
});

const timelineRows: GameTimelineRow[] = [
  {
    turn_number: 1,
    phase: 'main',
    step: null,
    event_type: 'land',
    actor_role: 'opponent',
    text: '[1:14] Opponent: played [Island (Land)]',
    text_segments: [
      { kind: 'text', text: '[1:14] Opponent: played [' },
      { kind: 'card', text: 'Island', card_name: 'Island', card_type: 'Land' },
      { kind: 'text', text: ' (Land)]' },
    ],
    player_life: 20,
    opponent_life: 20,
  },
  {
    turn_number: 2,
    phase: 'main',
    step: null,
    event_type: 'cast',
    actor_role: 'player',
    text: '[0:25] You: cast [Case of the Stashed Skeleton (Enchantment)]',
    text_segments: [
      { kind: 'text', text: '[0:25] You: cast [' },
      {
        kind: 'card',
        text: 'Case of the Stashed Skeleton',
        card_name: 'Case of the Stashed Skeleton',
      },
      { kind: 'text', text: ' (Enchantment)]' },
    ],
    player_life: 20,
    opponent_life: 20,
  },
  {
    turn_number: 2,
    phase: 'combat',
    step: 'attack',
    event_type: 'attack',
    actor_role: 'player',
    text: '[0:30] [Forsaken Miner (Creature 2/2)] attacked [Sheltered by Ghosts (Enchantment)]',
    text_segments: [
      { kind: 'text', text: '[0:30] [' },
      {
        kind: 'card',
        text: 'Forsaken Miner',
        card_name: 'Forsaken Miner',
        card_type: 'Creature',
      },
      { kind: 'text', text: ' (Creature 2/2)] attacked [' },
      {
        kind: 'card',
        text: 'Sheltered by Ghosts',
        card_name: 'Sheltered by Ghosts',
        card_type: 'Enchantment',
      },
      { kind: 'text', text: ' (Enchantment)]' },
    ],
    player_life: 20,
    opponent_life: 20,
  },
];

describe('TimelineList card references', () => {
  it('links yellow brackets with the card and renders compact type chips inline', () => {
    render(
      <TimelineList
        rows={timelineRows}
        cardReturnHash="#/game/game-1?focus=game-timeline"
      />,
    );

    const caseLink = screen.getByRole('link', { name: '[Case of the Stashed Skeleton]' });
    expect(caseLink).toHaveClass('timeline-card-reference');
    expect(caseLink).toHaveAttribute(
      'href',
      '#/card/Case%20of%20the%20Stashed%20Skeleton?return=%23%2Fgame%2Fgame-1%3Ffocus%3Dgame-timeline',
    );
    const brackets = caseLink.querySelectorAll('.timeline-card-bracket');
    expect(brackets).toHaveLength(2);
    expect(Array.from(brackets).map((bracket) => bracket.textContent)).toEqual(['[', ']']);

    const timeline = caseLink.closest('ol');
    expect(timeline).not.toBeNull();
    expect(within(timeline as HTMLElement).getAllByText('Enchantment')).toHaveLength(2);
    within(timeline as HTMLElement).getAllByText('Enchantment').forEach((chip) => {
      expect(chip).toHaveClass('type-chip', 'type-chip-enchantment', 'type-chip-compact');
    });
    expect(within(timeline as HTMLElement).getByText('Creature')).toHaveClass(
      'type-chip',
      'type-chip-creature',
      'type-chip-compact',
    );
    expect(within(timeline as HTMLElement).getByText('2/2')).toHaveClass('timeline-card-metadata');
    const islandLink = within(timeline as HTMLElement).getByRole('link', { name: '[Island]' });
    const islandEvent = islandLink.closest('.timeline-event');
    expect(islandEvent).not.toBeNull();
    const islandChip = (islandEvent as HTMLElement).querySelector('.timeline-chip');
    expect(islandChip).toHaveTextContent('Land');
    expect(islandChip).toHaveClass('timeline-chip-land');
    // The compact TypeChip stays suppressed for land cards on land events.
    expect((islandEvent as HTMLElement).querySelector('.type-chip')).toBeNull();
    expect(within(timeline as HTMLElement).queryByText('(Enchantment)')).not.toBeInTheDocument();
    expect(within(timeline as HTMLElement).queryByText('(Creature 2/2)')).not.toBeInTheDocument();
    expect(caseLink.closest('li')?.querySelector('.timeline-time')).toHaveTextContent('0:25');
    expect(caseLink.closest('li')?.querySelector('.timeline-actor')).toHaveTextContent('You');
    expect(caseLink.closest('li')?.querySelector('.timeline-text')).toHaveTextContent(/^cast /);
  });

  it('searches the lines by card name or any other words, and with the other filters', () => {
    const { container } = render(<TimelineList rows={timelineRows} />);
    const lines = () => Array.from(container.querySelectorAll('.timeline-event .timeline-text')).map((el) => el.textContent);
    const total = lines().length;
    const search = screen.getByRole('searchbox', { name: 'Search Card or Text' });
    expect(search).toHaveAttribute('placeholder', 'Search Card or Text');
    fireEvent.change(search, { target: { value: 'stashed SKELETON' } });
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('Case of the Stashed Skeleton');
    expect(screen.getByRole('status').textContent).toBe(`1 of ${total} events`);
    // Words that are not a card name match too.
    fireEvent.change(search, { target: { value: 'played' } });
    expect(lines()[0]).toContain('Island');
    // Narrowed by the actor filter as well.
    fireEvent.click(screen.getByRole('button', { name: 'You' }));
    expect(screen.getByText('No events match the current filters.')).toBeTruthy();
    fireEvent.change(search, { target: { value: '   ' } });
    expect(lines()).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Event Type'), { target: { value: 'cast' } });
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('Case of the Stashed Skeleton');
  });

  it('selects one actor at a time and returns to Everyone for a highlighted turn', () => {
    const rows = [...timelineRows, { ...timelineRows[0], actor_role: null, text: 'Game ended', text_segments: [] }];
    const { rerender } = render(<TimelineList rows={rows} />);
    const actors = within(screen.getByRole('group', { name: 'Actor' }));
    const selected = () => actors.getByRole('button', { pressed: true }).textContent;
    expect(selected()).toBe('Everyone');
    for (const [label, count] of [['You', 2], ['Opponent', 1], ['Game', 1], ['Everyone', 4]] as const) {
      fireEvent.click(actors.getByRole('button', { name: label }));
      expect(selected()).toBe(label);
      expect(screen.getByRole('status')).toHaveTextContent(`${count} of 4 events`);
      if (label === 'Game') expect(screen.getByText('Game ended')).toBeInTheDocument();
    }
    fireEvent.click(actors.getByRole('button', { name: 'Opponent' }));
    rerender(<TimelineList rows={rows} highlightTurn={{ turn: 2, token: 1 }} />);
    expect(selected()).toBe('Everyone');
    expect(screen.getByRole('status')).toHaveTextContent('4 of 4 events');
  });

  it('keeps the compact actor dropdown in the live feed', () => {
    render(<TimelineList rows={timelineRows} compactFilters />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Actor' }), { target: { value: 'opponent' } });
    expect(screen.getByRole('status')).toHaveTextContent('1 of 3 events');
  });

  it('displays a single slash while retaining the canonical card route', () => {
    render(
      <TimelineList
        rows={[
          {
            turn_number: 3,
            phase: 'main',
            step: null,
            event_type: 'cast',
            actor_role: 'player',
            text: '[0:42] You: cast [Unholy Annex // Ritual Chamber (Enchantment)]',
            text_segments: [
              { kind: 'text', text: '[0:42] You: cast [' },
              {
                kind: 'card',
                text: 'Unholy Annex // Ritual Chamber',
                card_name: 'Unholy Annex // Ritual Chamber',
                card_type: 'Enchantment',
              },
              { kind: 'text', text: ' (Enchantment)]' },
            ],
            player_life: 20,
            opponent_life: 20,
          },
        ]}
      />,
    );

    const link = screen.getByRole('link', { name: '[Unholy Annex / Ritual Chamber]' });
    expect(link).toHaveAttribute(
      'href',
      '#/card/Unholy%20Annex%20%2F%2F%20Ritual%20Chamber',
    );
    expect(screen.queryByText('Unholy Annex // Ritual Chamber')).not.toBeInTheDocument();
  });
});

describe('scry lines', () => {
  it('badge scry events as Scry rather than a generic ability', () => {
    const rows: GameTimelineRow[] = [
      {
        turn_number: 2,
        phase: 'main',
        step: null,
        event_type: 'scry',
        actor_role: 'player',
        text: '[2:00] You: scried 2 — kept [Opt] on top, bottomed [Plains]',
        text_segments: [
          { kind: 'text', text: '[2:00] You: scried 2 — kept [' },
          { kind: 'card', text: 'Opt', card_name: 'Opt' },
          { kind: 'text', text: '] on top, bottomed [' },
          { kind: 'card', text: 'Plains', card_name: 'Plains', card_type: 'Land' },
          { kind: 'text', text: ']' },
        ],
        player_life: 20,
        opponent_life: 20,
      },
    ];
    render(<TimelineList rows={rows} showFilters={false} />);
    const badge = screen.getByText('Scry');
    expect(badge.className).toContain('timeline-chip-scry');
    expect(screen.getByText(/scried 2/)).toBeTruthy();
  });
});

describe('TimelineList replay deep links', () => {
  const rows: GameTimelineRow[] = timelineRows.map((row, index) => ({ ...row, id: 700 + index }));

  it('turns each row elapsed time into a replay link when given an href builder', () => {
    render(<TimelineList rows={rows} replayHref={(row) => (row.id ? `#/replay/g?row=${row.id}` : null)} />);
    const link = screen.getByRole('link', { name: 'Watch the replay from 1:14' });
    expect(link).toHaveAttribute('href', '#/replay/g?row=700');
    expect(link).toHaveClass('timeline-replay-link', 'replay-wide-only');
    expect(link.querySelector('svg')).not.toBeNull();
    expect(link).toHaveTextContent('1:14');
    // The time is not repeated in the text; narrow screens get a plain fallback.
    const item = link.closest('li') as HTMLElement;
    expect(within(item).getByText('[1:14]', { exact: false })).toHaveClass('replay-narrow-only');
    expect(item.querySelector('.timeline-text')?.textContent).toBe('played [Island]');
    expect(screen.getByRole('link', { name: 'Watch the replay from 0:25' })).toHaveAttribute('href', '#/replay/g?row=701');
  });

  it('renders no replay links without an href builder or for rows without an id', () => {
    const { unmount } = render(<TimelineList rows={rows} />);
    expect(screen.queryByRole('link', { name: /Watch the replay/ })).not.toBeInTheDocument();
    unmount();
    render(<TimelineList rows={timelineRows} replayHref={(row) => (row.id ? `#/replay/g?row=${row.id}` : null)} />);
    expect(screen.queryByRole('link', { name: /Watch the replay/ })).not.toBeInTheDocument();
    expect(screen.getByText('1:14')).toBeInTheDocument();
  });

  it('links the time of indented stack lines too', () => {
    const stackRow: GameTimelineRow = {
      ...rows[0],
      id: 12,
      event_type: 'stack_resolve',
      text: '\t[0:37] Stack: [Opt (Instant)] [resolved]',
      text_segments: [
        { kind: 'text', text: '\t[0:37] Stack: [' },
        { kind: 'card', text: 'Opt', card_name: 'Opt', card_type: 'Instant' },
        { kind: 'text', text: ' (Instant)] [resolved]' },
      ],
    };
    render(<TimelineList rows={[stackRow]} replayHref={() => '#/replay/g?row=12'} />);
    const link = screen.getByRole('link', { name: 'Watch the replay from 0:37' });
    expect(link.closest('li')?.querySelector('.timeline-text')?.textContent).toBe('Stack: [Opt]Instant');
  });

  it('puts an icon link at the end of rows that have no elapsed time', () => {
    const untimed: GameTimelineRow = { ...rows[0], id: 9, text: 'Opponent conceded', text_segments: [{ kind: 'text', text: 'Opponent conceded' }] };
    render(<TimelineList rows={[untimed]} replayHref={() => '#/replay/g?row=9'} />);
    expect(screen.getByRole('link', { name: 'Watch the replay from this event' })).toHaveClass('timeline-replay-link-icon');
  });
});

it('retains turn ownership, duration and final life while filtering', () => {
  const late = {...timelineRows[2],player_life:16,opponent_life:6};
  render(<TimelineList rows={[timelineRows[1],late]} timings={[{turn_number:2, role:'player',seat_id:1, duration_seconds:41, started_at:null, ended_at:null,timing_source:'live'}]} />);
  const header = document.querySelector('.timeline-turn-header');
  const original = header?.textContent;
  expect(original).toContain('16 – 6');
  expect(original).toContain('41');
  fireEvent.change(screen.getByLabelText('Event Type'),{target:{value:'cast'}});
  expect(document.querySelector('.timeline-turn-header')?.textContent).toBe(original);
  expect(document.querySelectorAll('.timeline-event')).toHaveLength(1);
});

it('keeps uncertain resolutions distinct in labels, search and filtering', () => {
  const row = {...timelineRows[1],text_segments:[],event_type:'stack_fail',text:'[1:02] Stack: [Opt] [left stack without resolving - inferred]'};
  render(<TimelineList rows={[row]} />);
  fireEvent.change(screen.getByLabelText('Event Type'),{target:{value:'stack_unknown'}});
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'resolution unknown'}});
  expect(document.querySelector('.timeline-chip')).toHaveTextContent('Resolution unknown');
  expect(screen.queryByText(/Stack Resolve/)).toBeNull();
});

it('preserves every grouped row and exposes additional facts through search and density', () => {
  const draw = {...timelineRows[1],event_type:'draw',text:'[0:32] You: drew a card',text_segments:[]};
  const detail = {...draw,id:3,detail:true,event_type:'shuffle',text:'[0:34] Shuffled library'};
  render(<TimelineList rows={[{...draw,id:1},{...draw,id:2}]} details={[detail]} capture={{summarized:1}}/>);
  expect(screen.getByText(/Arena omitted details/)).toBeInTheDocument();
  const group = document.querySelector('.timeline-group details')!;
  expect(group.querySelectorAll('[data-event-id]')).toHaveLength(2);
  expect(screen.queryByText('Shuffled library')).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'library'}});
  expect(screen.getByText('Shuffled library')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:''}});
  fireEvent.change(screen.getByLabelText('Timeline detail'),{target:{value:'detailed'}});
  expect(document.querySelectorAll('.timeline-event')).toHaveLength(3);
  fireEvent.change(screen.getByLabelText('Timeline detail'),{target:{value:'highlights'}});
  expect(document.querySelectorAll('.timeline-event')).toHaveLength(0);
});

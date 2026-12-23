import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameDetail, GameParticipant } from '../api';
import { GameDetailPage, OpponentDeckTypeCard } from './GameDetailPage';

const SOURCE_LINES = [
  'Matches current meta decks',
  'From its signature cards',
  'Named by Deck AI',
  'By its colors and cards',
];

function opponent(fields: Partial<GameParticipant>): GameParticipant {
  return { role: 'opponent', colors: 'UR', color_label: 'Izzet', ...fields };
}

function shownLines(): string[] {
  return SOURCE_LINES.filter((line) => screen.queryByText(line) !== null);
}

describe('OpponentDeckTypeCard', () => {
  it('shows the deck label with the line saying where it came from', () => {
    const cases: Array<[GameParticipant['deck_label_source'], string]> = [
      ['list', 'Matches current meta decks'],
      ['rule', 'From its signature cards'],
      ['ai', 'Named by Deck AI'],
      ['role', 'By its colors and cards'],
      ['makeup', 'By its colors and cards'],
    ];
    for (const [source, line] of cases) {
      const { unmount } = render(
        <OpponentDeckTypeCard
          opponent={opponent({ deck_label: 'Izzet Prowess', deck_label_source: source })}
        />,
      );
      expect(screen.getByText('Opponent Deck')).toBeInTheDocument();
      expect(screen.getByText('Izzet Prowess')).toBeInTheDocument();
      expect(shownLines()).toEqual([line]);
      unmount();
    }
  });

  it('keeps where the name came from off the card face: a hover note, still read out', () => {
    const { container } = render(
      <OpponentDeckTypeCard
        opponent={opponent({
          deck_label: 'Izzet Prowess',
          deck_label_source: 'rule',
          deck_archetype: 'Izzet Tempo',
          matchup_name: 'Izzet Prowess',
        })}
      />,
    );
    // No detail line under the name: the card is its label and its name.
    expect(container.querySelector('.metric-card-detail')).toBeNull();
    expect(screen.getByText('From its signature cards')).toHaveClass('visually-hidden');
    expect(screen.getByText('Deck AI: Izzet Tempo')).toHaveClass('visually-hidden');
    expect(container.querySelector('.color-combo')).toHaveAttribute(
      'title',
      'Izzet · From its signature cards · Deck AI: Izzet Tempo',
    );
    expect(screen.getByRole('link', { name: 'Izzet Prowess' })).toHaveAttribute(
      'title',
      'From its signature cards · Deck AI: Izzet Tempo. Your record against Izzet Prowess',
    );
  });

  it('adds the Deck AI name only when it differs from the label', () => {
    const { unmount } = render(
      <OpponentDeckTypeCard
        opponent={opponent({
          deck_label: 'Izzet Prowess',
          deck_label_source: 'list',
          deck_archetype: 'Izzet Tempo',
        })}
      />,
    );
    expect(screen.getByText('Deck AI: Izzet Tempo')).toBeInTheDocument();
    unmount();

    render(
      <OpponentDeckTypeCard
        opponent={opponent({
          deck_label: 'Izzet Tempo',
          deck_label_source: 'ai',
          deck_archetype: 'Izzet Tempo',
        })}
      />,
    );
    expect(screen.queryByText(/Deck AI:/)).toBeNull();
    expect(screen.getByText('Named by Deck AI')).toBeInTheDocument();
  });

  it('shows the colour label with no source line', () => {
    render(
      <OpponentDeckTypeCard opponent={opponent({ deck_label: 'Izzet', deck_label_source: 'colors' })} />,
    );
    expect(screen.getByText('Izzet')).toBeInTheDocument();
    expect(shownLines()).toEqual([]);
    expect(screen.queryByText(/Deck AI:/)).toBeNull();
  });

  it('says Unknown with no name and no colours', () => {
    render(
      <OpponentDeckTypeCard
        opponent={opponent({ colors: '', color_label: null, deck_label: null, deck_label_source: 'colors' })}
      />,
    );
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    expect(shownLines()).toEqual([]);
  });

  it('falls back to the AI name or colour label from an older server', () => {
    const { unmount } = render(<OpponentDeckTypeCard opponent={opponent({ deck_archetype: 'Izzet Tempo' })} />);
    expect(screen.getByText('Izzet Tempo')).toBeInTheDocument();
    expect(shownLines()).toEqual([]);
    expect(screen.queryByText(/Deck AI:/)).toBeNull();
    unmount();

    render(<OpponentDeckTypeCard opponent={opponent({})} />);
    expect(screen.getByText('Izzet')).toBeInTheDocument();
  });

  it('shows no Deck AI line for a blank Deck AI name', () => {
    const { unmount } = render(
      <OpponentDeckTypeCard
        opponent={opponent({ deck_label: 'Izzet Prowess', deck_label_source: 'list', deck_archetype: '   ' })}
      />,
    );
    expect(screen.queryByText(/Deck AI:/)).toBeNull();
    unmount();

    // An older server (no deck_label): a blank AI name falls back to the colour label.
    render(<OpponentDeckTypeCard opponent={opponent({ deck_archetype: '  ' })} />);
    expect(screen.getByText('Izzet')).toBeInTheDocument();
    expect(screen.queryByText(/Deck AI:/)).toBeNull();
  });
});

describe('OpponentDeckTypeCard: the matchup link', () => {
  it('links a name the matchup page counts to it, by the exact name', () => {
    render(
      <OpponentDeckTypeCard
        opponent={opponent({
          deck_label: "Rakdos / Kiki's Combo",
          deck_label_source: 'rule',
          matchup_name: "Rakdos / Kiki's Combo",
        })}
      />,
    );
    const link = screen.getByRole('link', { name: "Rakdos / Kiki's Combo" });
    expect(link).toHaveAttribute('href', "#/matchup/Rakdos%20%2F%20Kiki's%20Combo");
    expect(link).toHaveClass('deck-link');
  });

  it('leaves a name with no matchup behind it as plain text', () => {
    // A colour label, a Brawl or limited game, an older tracker: no matchup_name.
    for (const fields of [
      { deck_label: 'Izzet', deck_label_source: 'colors' as const, matchup_name: null },
      { deck_label: 'Mono-Red Aggro', deck_label_source: 'list' as const, matchup_name: null },
      { deck_label: 'Mono-Red Aggro', deck_label_source: 'list' as const },
    ]) {
      const { unmount } = render(<OpponentDeckTypeCard opponent={opponent(fields)} />);
      expect(screen.getByText(fields.deck_label)).toBeInTheDocument();
      expect(screen.queryByRole('link')).toBeNull();
      unmount();
    }
  });
});

describe('OpponentDeckTypeCard: Change', () => {
  function json(body: unknown, init: ResponseInit = {}) {
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status: 200, ...init });
  }

  function stubApi({ post = () => json({ game_id: 'g1', name: 'Selesnya Landfall', source: 'user' }) }: {
    post?: (body: Record<string, unknown>) => Response;
  } = {}) {
    const posts: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (init?.method === 'POST' && path === '/api/game/deck-name') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        posts.push(body);
        return post(body);
      }
      if (path.startsWith('/api/deck-types?')) {
        return json({ types: ['Lifegain', 'Landfall', 'Enchantments', 'Aggro'] });
      }
      if (path === '/api/deck-renames') {
        return json({ renames: [], used_types: ['Discard'], ready: true });
      }
      return json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    return { fetchMock, posts };
  }

  const editable = (fields: Partial<GameParticipant> = {}) =>
    opponent({
      colors: 'WG',
      color_label: 'Selesnya',
      deck_label: 'Selesnya Enchantments',
      deck_label_source: 'ai',
      deck_label_type: 'Enchantments',
      deck_name_editable: true,
      ...fields,
    });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('offers Change only for a game that can be edited', () => {
    const onChanged = vi.fn();
    const { unmount } = render(
      <OpponentDeckTypeCard opponent={editable({ deck_name_editable: false })} gameId="g1" onChanged={onChanged} />,
    );
    expect(screen.queryByRole('button', { name: /Change/ })).toBeNull();
    unmount();

    // An older server sends no deck_name_editable.
    const older = render(<OpponentDeckTypeCard opponent={opponent({ deck_label: 'Izzet Prowess' })} gameId="g1" onChanged={onChanged} />);
    expect(screen.queryByRole('button', { name: /Change/ })).toBeNull();
    older.unmount();

    render(<OpponentDeckTypeCard opponent={editable()} gameId="g1" onChanged={onChanged} />);
    expect(screen.getByRole('button', { name: 'Change the opponent deck name' })).toBeInTheDocument();
    // The pencil sits on the label's line, so it adds no row to the card.
    expect(screen.getByRole('button', { name: 'Change the opponent deck name' }).parentElement).toHaveClass(
      'metric-card-label-with-action',
    );
  });

  it('opens the editor from the name shown, with the format’s types, and saves the match', async () => {
    const { fetchMock, posts } = stubApi();
    const onChanged = vi.fn();
    const user = userEvent.setup();
    render(<OpponentDeckTypeCard opponent={editable()} gameId="g1" rawFormat="Traditional_Ladder" onChanged={onChanged} />);
    await user.click(screen.getByRole('button', { name: 'Change the opponent deck name' }));

    const box = screen.getByRole('textbox', { name: 'Type' });
    expect(box).toHaveValue('Enchantments');
    expect(screen.getByRole('button', { name: 'White' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Green' })).toHaveAttribute('aria-pressed', 'true');
    expect(fetchMock).toHaveBeenCalledWith('/api/deck-types?format=Traditional_Ladder', expect.anything());
    // The automatic name is not the player's: nothing to go back to.
    expect(screen.queryByRole('button', { name: 'Use the automatic name again' })).toBeNull();

    await user.clear(box);
    await user.type(box, 'Land');
    expect(await screen.findByRole('button', { name: 'Landfall' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Landfall' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(posts).toEqual([{ game_id: 'g1', colors: 'WG', type: 'Landfall' }]);
    expect(screen.queryByRole('textbox', { name: 'Type' })).toBeNull();
  });

  it('suggests the types the player has used after the format’s', async () => {
    stubApi();
    const user = userEvent.setup();
    render(<OpponentDeckTypeCard opponent={editable()} gameId="g1" rawFormat="Ladder" onChanged={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Change the opponent deck name' }));
    await user.clear(screen.getByRole('textbox', { name: 'Type' }));
    expect(await screen.findByRole('button', { name: 'Discard' })).toBeInTheDocument();
  });

  it('cancels without a call', async () => {
    const { posts } = stubApi();
    const onChanged = vi.fn();
    const user = userEvent.setup();
    render(<OpponentDeckTypeCard opponent={editable()} gameId="g1" onChanged={onChanged} />);
    await user.click(screen.getByRole('button', { name: 'Change the opponent deck name' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Type' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Change the opponent deck name' })).toBeInTheDocument();
    expect(posts).toEqual([]);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('says a name is the player’s and goes back to the automatic one', async () => {
    const { posts } = stubApi({ post: () => json({ game_id: 'g1', name: 'Selesnya Enchantments', source: 'ai' }) });
    const onChanged = vi.fn();
    const user = userEvent.setup();
    render(
      <OpponentDeckTypeCard
        opponent={editable({ deck_label: 'Selesnya Landfall', deck_label_source: 'user', deck_label_type: 'Landfall' })}
        gameId="g1"
        onChanged={onChanged}
      />,
    );
    expect(screen.getByText('Named by you')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change the opponent deck name' }));
    await user.click(screen.getByRole('button', { name: 'Use the automatic name again' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(posts).toEqual([{ game_id: 'g1', reset: true }]);
  });

  it('says a renamed name came from its automatic one', () => {
    render(
      <OpponentDeckTypeCard
        opponent={editable({
          deck_label: 'Selesnya Landfall',
          deck_label_source: 'renamed',
          deck_label_renamed_from: 'Selesnya Enchantments',
        })}
      />,
    );
    expect(screen.getByText('Renamed from Selesnya Enchantments')).toBeInTheDocument();
  });

  it('shows the server’s message for a 409 and keeps the editor open', async () => {
    stubApi({
      post: () =>
        json(
          { error: 'This database has not been updated for deck names yet. Open the tracker once, then try again.' },
          { status: 409 },
        ),
    });
    const onChanged = vi.fn();
    const user = userEvent.setup();
    render(<OpponentDeckTypeCard opponent={editable()} gameId="g1" onChanged={onChanged} />);
    await user.click(screen.getByRole('button', { name: 'Change the opponent deck name' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This database has not been updated for deck names yet. Open the tracker once, then try again.',
    );
    expect(screen.getByRole('textbox', { name: 'Type' })).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('still takes typed text from a tracker without the deck-types endpoint', async () => {
    const { posts } = stubApi();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          posts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
          return json({ game_id: 'g1', name: 'Selesnya Auras', source: 'user' });
        }
        return new Response('Not found', { status: 404 });
      }),
    );
    const onChanged = vi.fn();
    const user = userEvent.setup();
    render(<OpponentDeckTypeCard opponent={editable()} gameId="g1" rawFormat="Ladder" onChanged={onChanged} />);
    await user.click(screen.getByRole('button', { name: 'Change the opponent deck name' }));
    const box = screen.getByRole('textbox', { name: 'Type' });
    await user.clear(box);
    await user.type(box, 'Auras');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(posts).toEqual([{ game_id: 'g1', colors: 'WG', type: 'Auras' }]);
  });
});

describe('GameDetailPage: Change', () => {
  function json(body: unknown, init: ResponseInit = {}) {
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status: 200, ...init });
  }

  function gameDetail(opponentFields: Partial<GameParticipant>): GameDetail {
    const timing = { total_seconds: null, turns_timed: 0, avg_seconds: null };
    return {
      game: {
        game_id: 'g1',
        match_id: 'm1',
        game_number: 1,
        started_at: '2026-11-20T20:00:00',
        ended_at: null,
        duration_seconds: 600,
        total_turns: 9,
        player_turns: 5,
        opponent_turns: 4,
        outcome: 'loss',
        outcome_reason: null,
        raw_format: 'Ladder',
        format_label: 'Standard (Ranked)',
        best_of: 1,
      },
      player: { role: 'player', deck_name: 'My Deck' },
      opponent: {
        role: 'opponent',
        colors: 'WG',
        color_label: 'Selesnya',
        deck_label: 'Selesnya Enchantments',
        deck_label_source: 'ai',
        deck_label_type: 'Enchantments',
        deck_name_editable: true,
        ...opponentFields,
      },
      participant_stats: [],
      opening_hand: [],
      drawn: [],
      draw_quality: { total_draws: 0, identified_draws: 0, land_draws: 0, land_draw_pct: null, is_flood: false },
      turn_timing: { player: timing, opponent: timing },
      turns: [],
      cards_played: [],
      opponent_cards: [],
      timeline: [],
      life_curve: [],
    } as GameDetail;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps Blue off after a color-only save even if a running tracker still sends the observed pips', async () => {
    const posts: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/game/deck-name' && init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return json({ game_id: 'g1', name: 'Mono-White Auras', source: 'user' });
      }
      if (url.startsWith('/api/game?')) {
        return json(gameDetail({
          colors: 'WU', color_label: 'Azorius', deck_label_type: 'Auras',
          deck_label: posts.length ? 'Mono-White Auras' : 'Azorius Auras',
          deck_label_source: posts.length ? 'user' : 'list',
        }));
      }
      return json({ types: [], used_types: [] });
    }));
    const user = userEvent.setup();
    render(<GameDetailPage gameId="g1" />);
    const pencil = () => screen.findByRole('button', { name: 'Change the opponent deck name' });
    await user.click(await pencil());
    await user.click(screen.getByRole('button', { name: 'Blue' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Mono-White Auras')).toBeInTheDocument();
    expect(posts).toEqual([{ game_id: 'g1', colors: 'W', type: 'Auras' }]);
    expect(screen.getByTitle('Mono-White · Named by you')).toContainElement(screen.getByRole('img', { name: 'Colors: W' }));
    await user.click(await pencil());
    expect(screen.getByRole('button', { name: 'White' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('fetches the game again after a save and shows the new name', async () => {
    let saved = false;
    const gets: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const path = String(url);
        if (init?.method === 'POST' && path === '/api/game/deck-name') {
          saved = true;
          return json({ game_id: 'g1', name: 'Selesnya Landfall', source: 'user' });
        }
        if (path.startsWith('/api/game?')) {
          gets.push(path);
          return json(
            gameDetail(
              saved
                ? { deck_label: 'Selesnya Landfall', deck_label_source: 'user', deck_label_type: 'Landfall' }
                : {},
            ),
          );
        }
        if (path.startsWith('/api/deck-types?')) {
          return json({ types: ['Landfall'] });
        }
        return json({});
      }),
    );
    const user = userEvent.setup();
    render(<GameDetailPage gameId="g1" />);
    await user.click(await screen.findByRole('button', { name: 'Change the opponent deck name' }));
    const box = screen.getByRole('textbox', { name: 'Type' });
    await user.clear(box);
    await user.type(box, 'Landfall');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Named by you')).toBeInTheDocument();
    expect(screen.getByText('Selesnya Landfall')).toBeInTheDocument();
    expect(gets).toEqual(['/api/game?id=g1', '/api/game?id=g1']);
  });
});

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeckAiProviderSettings } from '../api';
import type { ReasonEntry } from '../review/reviewApi';
import { updateStatus } from '../test/updateFixtures';
import type { UpdateStatus } from '../updateStatus';
import { SettingsPage } from './SettingsPage';
import { PostGamePreview } from './settings/PostGamePreview';

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status: 200, ...init });
}

function stubSettings({
  games = 1284,
  collectionExport = true,
  updates = {},
  status = 'up_to_date',
  deckNames = { enabled: true, built: '2026-11-26', source: 'bundled', checked_at: null },
  renames = [],
  removeStatus = 200,
  localProvider = false,
  ai = {},
}: {
  games?: number | null;
  collectionExport?: boolean;
  updates?: Record<string, unknown>;
  status?: 'up_to_date' | 'idle';
  /** null: a tracker older than the Deck naming card sends no `deck_names`. */
  deckNames?: { enabled: boolean; built: string | null; source: string | null; checked_at: string | null } | null;
  /** Settings → Deck naming's rename rules (`GET /api/deck-renames`). */
  renames?: { from: string; to: string; games: number }[];
  /** The status `POST /api/deck-renames/remove` answers. */
  removeStatus?: number;
  /** Also offer Ollama, as the tracker does. */
  localProvider?: boolean;
  /** Settings → AI's section, over the defaults (AI on, nothing used this month). */
  ai?: Record<string, unknown>;
} = {}) {
  const state = {
    buyOnPaper: { enabled: true, cache_bytes: 0 },
    deckNames,
    deckNamesSaves: [] as unknown[],
    renames: [...renames],
    renameRemovals: [] as unknown[],
    tracking: {
      direct_challenge: true,
      jump_in: false,
      midweek_magic: false,
      momir: false,
      welcome_deck: false,
      practice: false,
    } as Record<string, boolean>,
    trackingSaves: [] as unknown[],
    postGameReview: true,
    reasons: [] as ReasonEntry[],
    restores: [] as unknown[],
    restoreErrors: [] as string[],
    deckAi: {
      enabled: true,
      provider: 'anthropic',
      providers: [
        { key: 'anthropic', label: 'Anthropic (Claude)', api_key: 'sk-test', model: '', default_model: 'claude-haiku' },
        ...(localProvider
          ? [
              {
                key: 'ollama',
                label: 'Ollama (local)',
                api_key: '',
                model: '',
                default_model: '',
                models_url: 'https://ollama.com/search',
                local: true,
                base_url: '',
                default_base_url: 'http://localhost:11434/v1',
              },
            ]
          : []),
      ] as DeckAiProviderSettings[],
    },
    deckAiSaves: [] as unknown[],
    ai: {
      enabled: true,
      game_review: true,
      sideboard_plan: true,
      losses_review: true,
      local_context_tokens: 4096,
      local_timeout_seconds: 600,
      provider_ready: true,
      provider_missing: null,
      provider: 'anthropic',
      model: 'claude-haiku',
      local: false,
      usage_month: { ready: true, month: '2026-11', requests: 0, by_kind: {}, cost_by_kind: {}, cost_usd: null, unpriced: 0, local: 0, estimated: 0 },
      prices: { looked_up: null, source: null, error: null, running: false, models: {} },
      ...ai,
    } as Record<string, unknown>,
    aiSaves: [] as unknown[],
    priceRequests: [] as unknown[],
    modelRequests: [] as Record<string, string>[],
    localModels: [
      { id: 'qwen3:8b', label: 'qwen3:8b' },
      { id: 'llama3.1:8b', label: 'llama3.1:8b' },
    ],
    overlay: { enabled: false, available: true, running: false, binary: '/tmp/overlay', log: '/tmp/overlay.log', error: null } as Record<string, unknown>,
    liveGame: false,
  };
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path === '/api/overlay') return json({ tracker: { state: state.liveGame ? 'live' : 'idle' }, state: null });
    if (init?.method === 'POST' && path === '/api/settings/buy-on-paper') {
      state.buyOnPaper = { ...state.buyOnPaper, ...JSON.parse(String(init.body)) };
      return json({ buy_on_paper: state.buyOnPaper });
    }
    if (init?.method === 'POST' && path === '/api/settings/deck-names') {
      const body = JSON.parse(String(init.body));
      state.deckNamesSaves.push(body);
      state.deckNames = { ...(state.deckNames ?? { built: null, source: null, checked_at: null }), ...body };
      return json({ deck_names: state.deckNames });
    }
    if (init?.method === 'POST' && path === '/api/deck-renames/remove') {
      const body = JSON.parse(String(init.body)) as { from: string };
      state.renameRemovals.push(body);
      if (removeStatus !== 200) {
        return json({ error: 'The database is busy. Try again in a moment.' }, { status: removeStatus });
      }
      state.renames = state.renames.filter((rule) => rule.from !== body.from);
      return json({ renames: state.renames, used_types: [], ready: true });
    }
    if (init?.method === 'POST' && path === '/api/settings/ai') {
      const body = JSON.parse(String(init.body));
      state.aiSaves.push(body);
      state.ai = { ...state.ai, ...body, usage_month: null };
      return json({ ai: state.ai });
    }
    if (init?.method === 'POST' && path === '/api/settings/ai/prices') {
      state.priceRequests.push(JSON.parse(String(init.body)));
      return json({ prices: state.ai.prices });
    }
    if (path === '/api/deck-renames') {
      return json({ renames: state.renames, used_types: [], ready: true });
    }
    if (init?.method === 'POST' && path === '/api/settings/deck-ai') {
      const body = JSON.parse(String(init.body));
      state.deckAiSaves.push(body);
      state.deckAi = {
        ...state.deckAi,
        enabled: body.enabled,
        providers: state.deckAi.providers.map((entry) => ({ ...entry, api_key: body.keys[entry.key] ?? '' })),
      };
      return json({ deck_ai: state.deckAi });
    }
    if (init?.method === 'POST' && path === '/api/settings/deck-ai/models') {
      const body = JSON.parse(String(init.body));
      state.modelRequests.push(body);
      return json({ provider: body.provider, models: body.provider === 'ollama' ? state.localModels : [] });
    }
    if (init?.method === 'POST' && path === '/api/settings/post-game-review') {
      const body = JSON.parse(String(init.body));
      state.postGameReview = body.enabled;
      return json({ post_game_review: state.postGameReview });
    }
    if (init?.method === 'POST' && path === '/api/settings/tracking') {
      const body = JSON.parse(String(init.body));
      state.trackingSaves.push(body);
      state.tracking = { ...state.tracking, ...body };
      return json({ tracking: state.tracking });
    }
    if (init?.method === 'POST' && path === '/api/settings/restore-defaults') {
      state.restores.push(JSON.parse(String(init.body)));
      state.tracking = { ...state.tracking, direct_challenge: true, midweek_magic: false };
      return json({ restored: true, errors: state.restoreErrors });
    }
    if (init?.method === 'POST' && path === '/api/settings/overlay') {
      state.overlay = { ...state.overlay, ...JSON.parse(String(init.body)) };
      return json({ overlay: state.overlay });
    }
    if (path === '/api/review/reasons') {
      const list = { ready: true, editable: true, reasons: state.reasons, own: 0, max_own: 50, max_label: 30 };
      return json(init?.method === 'POST' ? { list } : list);
    }
    if (path === '/api/settings') {
      return json({
        tracker: {
          monitoring: '~/Library/Logs/Wizards Of The Coast/MTGA/Player.log',
          card_db: null,
          log_db: '~/data/mtga_tracker.sqlite3',
          deck_ai: 'disabled',
          version: '0.7.5',
          games,
          first_game_at: games ? '2026-03-02T10:00:00' : null,
          last_game_at: games ? '2026-10-30T21:15:00' : null,
        },
        deck_ai: state.deckAi,
        ai: state.ai,
        deck_finder: {
          path: '/tmp/deckfinder_config.json',
          moxfield: [{ name: 'CovertGoBlue', short_name: 'CGB' }],
          aetherhub: [],
          tcgplayer: [],
          youtube: [{ name: '@SlothMtg', short_name: 'Sloth' }],
        },
        platform: { system: 'macos', collection_export: collectionExport },
        startup: { start_at_login: true, open_dashboard_on_launch: true, available: true, registered: true, error: null },
        overlay: state.overlay,
        buy_on_paper: state.buyOnPaper,
        ...(state.deckNames ? { deck_names: state.deckNames } : {}),
        tracking: state.tracking,
        post_game_review: state.postGameReview,
        updates: {
          check: true,
          auto_download: true,
          auto_install: false,
          channel: 'stable',
          skipped_version: null,
          supported: true,
          install_kind: 'macos-app',
          ...updates,
        },
      });
    }
    if (path === '/api/update') {
      // The status reports the same install kind as the settings.
      const kind = updates.install_kind as UpdateStatus['install_kind'] | undefined;
      return json(updateStatus({ state: status, ...(kind ? { install_kind: kind, can_install: false } : {}) }));
    }
    if (path === '/api/backup') {
      return json({
        folder: null,
        detected_folders: [],
        default_folder: '/tmp/backups',
        machine: 'Mac',
        install_id: 'abc',
        last_backup: null,
        last_restore: null,
        backups: [],
        local: { schema_version: 35, games: games ?? 0, newest_game_at: null, oldest_game_at: null, sessions: 1 },
        tracker_active: false,
      });
    }
    return json({});
  });
  vi.stubGlobal('fetch', fetchMock);
  return { state, fetchMock };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function sectionOf(heading: HTMLElement): HTMLElement {
  return heading.closest('section') as HTMLElement;
}

describe('Settings search', () => {
  async function setup(options: Parameters<typeof stubSettings>[0] = {}) {
    const api = stubSettings(options);
    const { rerender } = render(<header />);
    const host = screen.getByRole('banner');
    rerender(<><header /><SettingsPage searchHost={host} /></>);
    const input = within(host).getByRole('combobox', { name: 'Search settings' });
    await waitFor(() => expect(input).toBeEnabled());
    return { ...api, input, search: within(host) };
  }

  it('opens a collapsed card at the matching control and preserves unsaved edits', async () => {
    const { input, search, fetchMock } = await setup();
    const user = userEvent.setup();
    const draft = screen.getByLabelText('YouTube');
    fireEvent.change(draft, { target: { value: 'Unfinished edit' } });
    const target = draft.closest<HTMLElement>('[data-setting]')!;
    target.scrollIntoView = vi.fn();
    await user.click(screen.getByRole('button', { name: 'Collapse Deck Finder Creators' }));
    await user.type(input, 'YouTube');
    await user.click(search.getByRole('option', { name: /YouTube.*Deck Finder Creators/ }));
    await waitFor(() => expect(target).toHaveFocus());
    expect(target.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    expect(draft).toBeVisible();
    expect(draft).toHaveValue('Unfinished edit');
    expect(input).toHaveValue('');
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/search'))).toBe(false);
  });

  it('combines group and control words and prioritizes the main overlay card', async () => {
    const { input, search } = await setup({ ai: { monthly_limit_cents: null } });
    for (const [value, label] of [
      ['overlay', 'In-game overlay'],
      ['overlay minimal', 'Minimized appearance'],
      ['review example', 'Preview post-game review'],
      ['dark mode', 'Theme'],
      ['AI budget', 'Monthly spending limit'],
      ['API key', 'API key'],
      ['obs', 'Stream Kit'],
    ]) {
      fireEvent.change(input, { target: { value } });
      expect(search.getByRole('option', { selected: true })).toHaveTextContent(label);
    }
  });

  it('ranks labels first, steps through matches and jumps without toggling a switch', async () => {
    const { input, search, state } = await setup();
    const user = userEvent.setup();
    await user.type(input, 'review');
    expect(search.getByRole('option', { selected: true })).toHaveTextContent('Review reasons');
    await user.keyboard('{ArrowDown}');
    const second = search.getAllByRole('option')[1];
    expect(input).toHaveAttribute('aria-activedescendant', second.id);
    await user.keyboard('{ArrowUp}{Escape}');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    await user.type(input, 'sparky{Enter}');
    await waitFor(() => expect(screen.getByText('Practice vs Sparky').closest('li')).toHaveFocus());
    expect(state.trackingSaves).toEqual([]);
  });

  it('excludes absent controls and form values, and dismisses on blur', async () => {
    const { input, search } = await setup({ collectionExport: false });
    const user = userEvent.setup();
    await user.click(input);
    for (const value of ['archidekt', 'sk-test', 'CovertGoBlue', 'wildcard calculator']) {
      fireEvent.change(input, { target: { value } });
      expect(search.getByText(/No matching settings/)).toBeVisible();
      expect(search.getByRole('button')).toBeDisabled();
    }
    fireEvent.change(input, { target: { value: 'post GAME' } });
    expect(search.getByRole('option', { name: /^Post-game review/ })).toBeVisible();
    fireEvent.change(input, { target: { value: 'minimize' } });
    expect(search.getByRole('option', { name: /^Post-game review/ })).toBeVisible();
    fireEvent.change(input, { target: { value: 'post GAME' } });
    await user.click(screen.getByRole('heading', { name: 'Startup' }));
    expect(search.queryByRole('listbox')).toBeNull();
    await user.click(input);
    await user.click(search.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(sectionOf(screen.getByRole('heading', { name: 'Post-game review' }))).toHaveFocus());
  });
});

describe('Settings page layout', () => {
  it('groups the cards under General, Tracking, Features, AI, Review, Sharing, Streaming, Your data and Defaults after the Tracker card', async () => {
    stubSettings();
    render(<SettingsPage />);
    await screen.findByText('Games captured');

    const groups = screen.getAllByRole('heading', { level: 2 }).map((node) => node.textContent);
    expect(groups).toEqual(['General', 'Tracking', 'Features', 'AI', 'Review', 'Sharing', 'Streaming', 'Your data', 'Defaults']);
    const cards = screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent);
    expect(cards).toEqual([
      'Tracker',
      'Startup',
      'Appearance',
      'Updates',
      'Saved game modes',
      'In-game overlay',
      'Post-game review',
      'Buy on Paper',
      'Deck Finder Creators',
      'Deck naming',
      'AI in Tapps Tracker',
      'AI provider',
      'Deck AI',
      'Game review',
      'Match review',
      'Sideboard plan',
      'Losses review',
      'Review reasons',
      'Share options',
      'Stream Kit',
      'Backup & restore',
      'Export MTGA Collection',
      'Restore defaults',
    ]);
    // The Stream Kit card only points to the Stream Kit page.
    expect(screen.getByRole('link', { name: 'Open Stream Kit' })).toHaveAttribute('href', '#/stream-kit');
    expect(screen.queryByRole('article', { name: 'Full overlay' })).not.toBeInTheDocument();
  });

  it('remembers social destinations in this browser and always offers PDF', async () => {
    stubSettings();
    const view = render(<SettingsPage />);
    const options = within(sectionOf(await screen.findByRole('heading', { name: 'Share options' })));
    expect(options.getAllByRole('switch').map((item) => item.getAttribute('aria-checked')))
      .toEqual(['true', 'true', 'false', 'true', 'true']);
    expect(options.getByRole('switch', { name: 'Show Threads in Share' })).not.toBeChecked();
    expect(options.getByText('Always on')).toBeVisible();
    expect(options.queryByRole('switch', { name: /PDF/ })).toBeNull();
    fireEvent.click(options.getByRole('switch', { name: 'Show X in Share' }));
    fireEvent.click(options.getByRole('switch', { name: 'Show Threads in Share' }));
    view.unmount();
    render(<SettingsPage />);
    expect(await screen.findByRole('switch', { name: 'Show X in Share' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Show Threads in Share' })).toBeChecked();
    localStorage.clear();
  });

  it('puts Appearance under Startup in General, its two switches following the theme it is given', async () => {
    stubSettings();
    const onThemeChange = vi.fn();
    const { rerender } = render(<SettingsPage theme="dark" onThemeChange={onThemeChange} />);
    await screen.findByText('Games captured');

    const general = screen.getByRole('heading', { level: 2, name: 'General' }).parentElement as HTMLElement;
    const startup = sectionOf(within(general).getByRole('heading', { name: 'Startup' }));
    const appearance = sectionOf(within(general).getByRole('heading', { name: 'Appearance' }));
    const updates = sectionOf(within(general).getByRole('heading', { name: 'Updates' }));
    expect(appearance).toHaveAttribute('id', 'settings-appearance');
    // One column on the left: Startup, then Appearance; Updates beside them.
    expect(appearance.parentElement).toBe(startup.parentElement);
    expect(startup.nextElementSibling).toBe(appearance);
    expect(updates.parentElement).not.toBe(startup.parentElement);
    expect(within(appearance).getByText('How the dashboard looks in this browser.')).toBeInTheDocument();

    const theme = within(appearance).getByRole('radiogroup', { name: 'Theme' });
    const colors = within(appearance).getByRole('radiogroup', { name: 'Colors' });
    expect(within(theme).getByRole('radio', { name: 'Dark' })).toBeChecked();
    fireEvent.click(within(theme).getByRole('radio', { name: 'Light' }));
    expect(onThemeChange).toHaveBeenCalledWith('light');
    rerender(<SettingsPage theme="light" onThemeChange={onThemeChange} />);
    expect(within(theme).getByRole('radio', { name: 'Light' })).toBeChecked();
    expect(within(theme).getByRole('radio', { name: 'Dark' })).not.toBeChecked();

    fireEvent.click(within(colors).getByRole('radio', { name: 'Colorblind' }));
    expect(within(colors).getByRole('radio', { name: 'Colorblind' })).toBeChecked();
    expect(localStorage.getItem('tapps.palette')).toBe('colorblind');
    localStorage.removeItem('tapps.palette');
    document.documentElement.removeAttribute('data-palette');
  });

  it('shows games captured before the version, and keeps Database Health as a small link', async () => {
    stubSettings();
    render(<SettingsPage />);
    const tracker = sectionOf(await screen.findByRole('heading', { name: 'Tracker' }));
    await within(tracker).findByText('1,284');

    const labels = within(tracker)
      .getAllByText(/^(Games captured|Last game|Tracker version|Deck AI)$/)
      .map((node) => node.textContent);
    expect(labels).toEqual(['Games captured', 'Last game', 'Tracker version', 'Deck AI']);
    expect(within(tracker).getByText('v0.7.5')).toBeInTheDocument();
    expect(await within(tracker).findByText('Up to date')).toBeInTheDocument();
    expect(within(tracker).getByText('Anthropic (Claude) · claude-haiku')).toBeInTheDocument();

    expect(within(tracker).getByRole('link', { name: 'Database health' })).toHaveAttribute('href', '#/audit');
    expect(within(tracker).getByRole('link', { name: 'Reset tracker data' })).toHaveAttribute(
      'href',
      '#/reset',
    );
    expect(screen.queryByRole('heading', { name: 'Database Health' })).not.toBeInTheDocument();
  });

  it('tags each card with its state beside the title', async () => {
    stubSettings();
    render(<SettingsPage />);
    await screen.findByText('Games captured');

    const tag = (title: string) => sectionOf(screen.getByRole('heading', { name: title })).querySelector('.settings-badge')?.textContent;
    expect(tag('Startup')).toBe('Starts at sign-in');
    // Records count calendar days: there is no Sessions card.
    expect(screen.queryByRole('heading', { name: 'Sessions' })).toBeNull();
    // Feature cards carry an on/off switch instead of a tag.
    expect(screen.getByRole('switch', { name: 'In-game overlay' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: 'Buy on Paper' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Deck naming' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Deck AI' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByLabelText(/Enable AI deck identification/)).toBeNull();
    expect(tag('Deck Finder Creators')).toBe('2 creators');
    expect(await screen.findByText('Up to date', { selector: '.settings-badge' })).toBeInTheDocument();
  });

  it('keeps other settings usable when the overlay status check fails', async () => {
    const { state } = stubSettings();
    state.overlay = {
      enabled: null, available: null, running: null, binary: null, log: null,
      error: 'Could not check the overlay. Reload Settings to try again.',
    };
    const user = userEvent.setup();
    render(<SettingsPage />);
    const card = sectionOf(await screen.findByRole('heading', { name: 'In-game overlay' }));
    expect(await within(card).findByText('Status unavailable')).toBeInTheDocument();
    expect(within(card).getByRole('status')).toHaveTextContent(/Reload Settings/);
    expect(within(card).queryByRole('switch')).toBeNull();
    expect(within(card).queryByRole('radio')).toBeNull();
    expect(within(card).queryByRole('button', { name: /Start now|Preview overlay/ })).toBeNull();
    await user.click(screen.getByRole('switch', { name: 'Post-game review' }));
    await waitFor(() => expect(state.postGameReview).toBe(false));
  });

  it('keeps a normal overlay quit distinct from an unavailable status', async () => {
    const { state } = stubSettings();
    state.overlay.error = 'The overlay exited with code 23.';
    render(<SettingsPage />);
    const toggle = await screen.findByRole('switch', { name: 'In-game overlay' });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByText(/exited with code|Status unavailable/)).toBeNull();
  });

  it('starts and stops a sample preview without changing panel settings', async () => {
    const api = stubSettings();
    Object.assign(api.state.overlay, { enabled: true, running: true, panels: 'both' });
    const user = userEvent.setup();
    render(<SettingsPage />);
    const card = sectionOf(await screen.findByRole('heading', { name: 'In-game overlay' }));
    expect(card.querySelectorAll('.overlay-panel-diagram')).toHaveLength(3);
    const preview = within(card).getByRole('button', { name: 'Preview overlay' });
    expect(preview).toHaveAccessibleDescription(/sample game without opening Arena/);
    await user.click(preview);
    await waitFor(() => expect(api.state.overlay.request).toBe('preview'));
    await user.click(within(card).getByRole('radio', { name: /^My deck only/ }));
    await waitFor(() => expect(api.state.overlay.panels).toBe('deck'));
    expect(preview).toHaveAccessibleDescription(/Edits save automatically.*game start/);
    await user.click(within(card).getByRole('button', { name: 'Customize' }));
    await waitFor(() => expect(api.state.overlay.request).toBe('open-settings'));
    expect(preview).toHaveAttribute('data-active', 'true');
    await user.click(within(card).getByRole('button', { name: 'Stop preview' }));
    await waitFor(() => expect(api.state.overlay.request).toBe('end-preview'));
    expect(preview).toHaveAttribute('data-active', 'false');
    expect(api.state.overlay.panels).toBe('deck');
  });

  it('clears the stop button when a game is detected before the deck is available', async () => {
    const api = stubSettings();
    Object.assign(api.state.overlay, { enabled: true, running: true });
    api.state.liveGame = true;
    render(<SettingsPage />);
    const preview = await screen.findByRole('button', { name: 'Preview overlay' });
    await userEvent.setup().click(preview);
    await waitFor(() => expect(api.fetchMock).toHaveBeenCalledWith('/api/overlay', expect.anything()));
    await waitFor(() => expect(preview).toHaveAccessibleName('Preview overlay'));
    expect(preview).toHaveAttribute('data-active', 'false');
  });

  it('chooses which overlay panels show: both, my deck, or the opponent alone', async () => {
    const api = stubSettings();
    const user = userEvent.setup();
    render(<SettingsPage />);
    const card = sectionOf(await screen.findByRole('heading', { name: 'In-game overlay' }));
    const panels = within(card).getByRole('group', { name: 'Which panels do you want?' });
    // A tracker from before the choice reports none: both panels.
    expect(within(panels).getByRole('radio', { name: /^Both/ })).toBeChecked();
    expect(within(card).getByText('Deck panel')).toBeInTheDocument();
    expect(within(card).getByText('Opponent panel')).toBeInTheDocument();

    await user.click(within(panels).getByRole('radio', { name: /^Opponent/ }));

    await waitFor(() => expect(api.state.overlay.panels).toBe('opponent'));
    expect(within(panels).getByRole('radio', { name: /^Opponent/ })).toBeChecked();
    // Only the hotkeys that still do something are listed.
    expect(within(card).queryByText('Deck panel')).toBeNull();
    expect(within(card).getByText('Opponent panel')).toBeInTheDocument();
    // The overlay itself stays as it was: this is not the on/off switch.
    expect(api.state.overlay.enabled).toBe(false);
  });

  it('chooses how the overlay looks minimized: the rail or the bar, each with its picture', async () => {
    const api = stubSettings();
    const user = userEvent.setup();
    render(<SettingsPage />);
    const card = sectionOf(await screen.findByRole('heading', { name: 'In-game overlay' }));
    const chooser = within(card).getByRole('group', { name: 'Minimized appearance' });
    const rail = within(chooser).getByRole('radio', { name: /^Rail/ });
    const bar = within(chooser).getByRole('radio', { name: /^Bar/ });
    // A tracker from before the choice reports none: the rail.
    expect(rail).toBeChecked();
    expect(bar).not.toBeChecked();
    expect(within(chooser).getByText('A slim strip on the left or right edge for each panel. Open Customize rails in overlay settings to choose and reorder stats for each side.')).toBeInTheDocument();
    const pictures = Array.from(chooser.querySelectorAll('img')).map((image) => image.getAttribute('src'));
    expect(pictures).toEqual(['/overlay/minimized-rail.png', '/overlay/minimized-bar.png', '/overlay/minimized-minimal.png']);
    // It comes after Panels in the card.
    const panels = within(card).getByRole('group', { name: 'Which panels do you want?' });
    expect(panels.compareDocumentPosition(chooser) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(bar);

    await waitFor(() => expect(api.state.overlay.minimized).toBe('bar'));
    expect(within(chooser).getByRole('radio', { name: /^Bar/ })).toBeChecked();
    expect(within(chooser).getByRole('radio', { name: /^Rail/ })).not.toBeChecked();
    // Neither the panels nor the on/off switch moved.
    expect(api.state.overlay.panels).toBeUndefined();
    expect(api.state.overlay.enabled).toBe(false);

    // The arrow keys move between the two, as in any radio group.
    await user.keyboard('{ArrowLeft}');
    await waitFor(() => expect(api.state.overlay.minimized).toBe('rail'));
    expect(within(chooser).getByRole('radio', { name: /^Rail/ })).toBeChecked();

    // The third style, the plain-text bar, saves as "minimal".
    await user.click(within(chooser).getByRole('radio', { name: /^Minimal/ }));
    await waitFor(() => expect(api.state.overlay.minimized).toBe('minimal'));
    expect(within(chooser).getByRole('radio', { name: /^Minimal/ })).toBeChecked();
  });

  it('shows the saved minimized style, and no chooser in a build without the overlay', async () => {
    const api = stubSettings();
    api.state.overlay.minimized = 'bar';
    const first = render(<SettingsPage />);
    const card = sectionOf(await screen.findByRole('heading', { name: 'In-game overlay' }));
    const chooser = within(card).getByRole('group', { name: 'Minimized appearance' });
    expect(within(chooser).getByRole('radio', { name: /^Bar/ })).toBeChecked();
    // With choices to show, the card is two halves: Panels and the hotkeys, then the pictures.
    expect(card.querySelector('.feature-body')).toHaveClass('overlay-body-split');
    first.unmount();

    api.state.overlay.available = false;
    render(<SettingsPage />);
    const bare = sectionOf(await screen.findByRole('heading', { name: 'In-game overlay' }));
    await within(bare).findByText(/Release builds ship the overlay/);
    expect(within(bare).queryByRole('group', { name: 'Minimized appearance' })).toBeNull();
    expect(bare.querySelector('.feature-body')).not.toHaveClass('overlay-body-split');
  });

  it('turns a feature off from the switch beside its title', async () => {
    const api = stubSettings();
    const user = userEvent.setup();
    render(<SettingsPage />);
    const buyOnPaper = sectionOf(await screen.findByRole('heading', { name: 'Buy on Paper' }));
    const toggle = within(buyOnPaper).getByRole('switch', { name: 'Buy on Paper' });

    await user.click(toggle);

    expect(await within(buyOnPaper).findByText(/No button and no price downloads/)).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(toggle).toHaveTextContent('Off');
    expect(api.state.buyOnPaper.enabled).toBe(false);
  });

  it('says where each store prices from, and what each creator box takes', async () => {
    stubSettings();
    render(<SettingsPage />);
    const buyOnPaper = sectionOf(await screen.findByRole('heading', { name: 'Buy on Paper' }));
    const stores = within(within(buyOnPaper).getByRole('heading', { name: 'Where the prices come from' }).parentElement as HTMLElement);
    // The stores the dialog can price, as it lists them; never one that is only coming soon.
    expect(stores.getAllByRole('listitem').map((row) => row.querySelector('.feature-row-name')?.textContent)).toEqual([
      'Card Kingdom',
      'Mana Pool',
      'TCGplayer',
    ]);
    expect(stores.getByText(/Market prices from Scryfall/)).toBeInTheDocument();
    expect(stores.getByText(/about 120 MB together/)).toBeInTheDocument();

    const creators = sectionOf(screen.getByRole('heading', { name: 'Deck Finder Creators' }));
    const help = within(within(creators).getByRole('heading', { name: 'What to enter' }).parentElement as HTMLElement);
    expect(help.getAllByRole('listitem').map((row) => row.querySelector('.feature-row-name')?.textContent)).toEqual([
      'Moxfield',
      'Aetherhub',
      'TCGplayer',
      'YouTube',
    ]);
    expect(help.getByText(/moxfield\.com\/users\/<name>/)).toBeInTheDocument();
  });

  it('explains deck naming, names its sources and the deck data date, and saves its switch', async () => {
    const api = stubSettings();
    const user = userEvent.setup();
    render(<SettingsPage />);
    const card = sectionOf(await screen.findByRole('heading', { name: 'Deck naming' }));
    expect(card).toHaveAttribute('id', 'settings-deck-naming');
    expect(
      within(card).getByText(
        'Deck naming rules, updated daily. Tapps downloads the current meta decks and compares the cards your opponent plays with them to name the deck you are facing, so you can see which decks beat the ones you play. Nothing about your games is sent.',
      ),
    ).toBeInTheDocument();
    expect(
      within(card).getByText('Deck data from 2026-11-26 · Sources: untapped.gg ladder data, MTGOFormatData (MIT)'),
    ).toBeInTheDocument();
    // How a deck gets its name: the steps in the order they are tried, each under its Matchups tag.
    expect(within(card).getByRole('heading', { name: 'How a deck gets its name' })).toBeInTheDocument();
    const steps = within(within(card).getByRole('list')).getAllByRole('listitem');
    expect(steps.map((step) => step.querySelector('.opponent-grid-source')?.textContent)).toEqual([
      'Meta list',
      'Archetype',
      'Deck AI',
      'Deck type',
      'Colors',
    ]);
    const toggle = within(card).getByRole('switch', { name: 'Deck naming' });

    await user.click(toggle);

    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    expect(api.state.deckNamesSaves).toEqual([{ enabled: false }]);
    await user.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
    expect(api.state.deckNamesSaves).toEqual([{ enabled: false }, { enabled: true }]);
  });

  it('says there is no deck data yet when no deck-names file is in use', async () => {
    stubSettings({ deckNames: { enabled: true, built: null, source: null, checked_at: null } });
    render(<SettingsPage />);
    const card = sectionOf(await screen.findByRole('heading', { name: 'Deck naming' }));
    expect(within(card).getByText('No deck data yet.')).toBeInTheDocument();
    expect(within(card).queryByText(/Deck data from/)).toBeNull();
  });

  it('treats a tracker without deck naming settings as on with no deck data', async () => {
    stubSettings({ deckNames: null });
    render(<SettingsPage />);
    const card = sectionOf(await screen.findByRole('heading', { name: 'Deck naming' }));
    expect(within(card).getByRole('switch', { name: 'Deck naming' })).toHaveAttribute('aria-checked', 'true');
    expect(within(card).getByText('No deck data yet.')).toBeInTheDocument();
  });

  it('lists no renamed decks when there are no rules', async () => {
    stubSettings();
    render(<SettingsPage />);
    const card = sectionOf(await screen.findByRole('heading', { name: 'Deck naming' }));
    await screen.findByText('Games captured');
    expect(within(card).queryByText('Renamed decks')).toBeNull();
    expect(within(card).queryByRole('button', { name: /^Remove/ })).toBeNull();
  });

  it('lists each rename rule with its games, and Remove takes it away', async () => {
    const api = stubSettings({
      renames: [
        { from: 'Selesnya Enchantments', to: 'Selesnya Auras', games: 14 },
        { from: 'Mono-White Lifegain', to: 'Orzhov Lifegain', games: 1 },
      ],
    });
    const user = userEvent.setup();
    render(<SettingsPage />);
    const card = sectionOf(await screen.findByRole('heading', { name: 'Deck naming' }));
    const list = await within(card).findByRole('list', { name: 'Renamed decks' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Selesnya Enchantments → Selesnya Auras14 gamesRemove',
      'Mono-White Lifegain → Orzhov Lifegain1 gameRemove',
    ]);

    await user.click(within(card).getByRole('button', { name: 'Remove the rename of Selesnya Enchantments' }));
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    expect(api.state.renameRemovals).toEqual([{ from: 'Selesnya Enchantments' }]);
    expect(within(list).getByRole('listitem')).toHaveTextContent('Mono-White Lifegain → Orzhov Lifegain');

    await user.click(within(card).getByRole('button', { name: 'Remove the rename of Mono-White Lifegain' }));
    await waitFor(() => expect(within(card).queryByText('Renamed decks')).toBeNull());
  });

  it('shows why a rule could not be removed and keeps it', async () => {
    stubSettings({ renames: [{ from: 'Selesnya Enchantments', to: 'Selesnya Auras', games: 14 }], removeStatus: 503 });
    const user = userEvent.setup();
    render(<SettingsPage />);
    const card = sectionOf(await screen.findByRole('heading', { name: 'Deck naming' }));
    await user.click(await within(card).findByRole('button', { name: 'Remove the rename of Selesnya Enchantments' }));
    expect(await within(card).findByRole('alert')).toHaveTextContent('The database is busy. Try again in a moment.');
    expect(within(card).getByRole('list', { name: 'Renamed decks' })).toHaveTextContent('Selesnya Enchantments → Selesnya Auras');
  });

  it('turns Deck AI on and off from its switch, keeping the saved key', async () => {
    const api = stubSettings();
    const user = userEvent.setup();
    render(<SettingsPage />);
    const deckAi = sectionOf(await screen.findByRole('heading', { name: 'Deck AI' }));
    const providerCard = sectionOf(screen.getByRole('heading', { name: 'AI provider' }));
    const toggle = within(deckAi).getByRole('switch', { name: 'Deck AI' });

    // An unsaved key edit stays in the provider form; the switch saves only on/off.
    await user.clear(within(providerCard).getByPlaceholderText('API key'));
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(toggle).toHaveTextContent('Off');
    expect(api.state.deckAiSaves).toEqual([{ enabled: false, provider: 'anthropic', keys: { anthropic: 'sk-test' }, models: { anthropic: '' } }]);

    // Save in the provider form keeps the switch's choice.
    await user.type(within(providerCard).getByPlaceholderText('API key'), 'sk-new');
    await user.click(within(providerCard).getByRole('button', { name: /Save AI Provider/ }));
    expect(api.state.deckAiSaves.at(-1)).toMatchObject({ enabled: false, keys: { anthropic: 'sk-new' } });

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(within(deckAi).queryByText('No API key')).toBeNull();
  });

  it('warns beside the Deck AI switch when it is on without a key', async () => {
    const api = stubSettings();
    api.state.deckAi.providers[0].api_key = '';
    render(<SettingsPage />);
    const deckAi = sectionOf(await screen.findByRole('heading', { name: 'Deck AI' }));
    expect(within(deckAi).getByRole('switch', { name: 'Deck AI' })).toHaveAttribute('aria-checked', 'true');
    expect(within(deckAi).getByText('No API key', { selector: '.settings-badge' })).toBeInTheDocument();
  });

  it('asks before switching to a local model, then loads its models without a key', async () => {
    const api = stubSettings({ localProvider: true });
    const user = userEvent.setup();
    render(<SettingsPage />);
    const deckAi = sectionOf(await screen.findByRole('heading', { name: 'AI provider' }));
    const picker = within(deckAi).getByRole('combobox', { name: 'Provider' });

    await user.selectOptions(picker, 'ollama');
    const notice = screen.getByRole('dialog', { name: 'Using Ollama on this computer' });
    expect(within(notice).getByText(/Rougher labels/)).toBeInTheDocument();
    expect(within(notice).getByText(/Speed\./)).toBeInTheDocument();
    await user.click(within(notice).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(picker).toHaveValue('anthropic');
    expect(within(deckAi).queryByText('Server address')).toBeNull();

    await user.selectOptions(picker, 'ollama');
    await user.click(screen.getByRole('button', { name: 'Use Ollama' }));
    expect(picker).toHaveValue('ollama');
    expect(within(deckAi).getByPlaceholderText('http://localhost:11434/v1')).toBeInTheDocument();
    expect(within(deckAi).getByText('API key (optional)')).toBeInTheDocument();

    // No key needed: the list loads at once, from the default address, and
    // the first model the server lists is chosen.
    const modelPicker = await within(deckAi).findByRole('combobox', { name: /^Model/ });
    expect(api.state.modelRequests.at(-1)).toEqual({ provider: 'ollama', api_key: '', base_url: 'http://localhost:11434/v1' });
    expect(modelPicker).toHaveValue('qwen3:8b');
    expect(within(deckAi).getByText(/Models downloaded in Ollama/)).toBeInTheDocument();

    await user.type(within(deckAi).getByPlaceholderText('http://localhost:11434/v1'), 'localhost:11500');
    await user.tab();
    await waitFor(() => expect(api.state.modelRequests.at(-1)?.base_url).toBe('localhost:11500'));

    await user.click(within(deckAi).getByRole('button', { name: /Save AI Provider/ }));
    expect(api.state.deckAiSaves.at(-1)).toMatchObject({
      provider: 'ollama',
      models: { ollama: 'qwen3:8b' },
      urls: { ollama: 'localhost:11500' },
    });
  });

  it('reopens the local-model notice from the form, and flags a local provider with no model', async () => {
    const api = stubSettings({ localProvider: true });
    api.state.deckAi.provider = 'ollama';
    api.state.localModels = [];
    const user = userEvent.setup();
    render(<SettingsPage />);
    const deckAi = sectionOf(await screen.findByRole('heading', { name: 'Deck AI' }));
    const providerCard = sectionOf(screen.getByRole('heading', { name: 'AI provider' }));
    expect(within(deckAi).getByText('No model', { selector: '.settings-badge' })).toBeInTheDocument();
    expect(within(providerCard).getByText('No model', { selector: '.settings-badge' })).toBeInTheDocument();
    expect(await within(providerCard).findByText(/Ollama has no models yet/)).toBeInTheDocument();

    await user.click(within(providerCard).getByRole('button', { name: 'What to expect from a local model' }));
    const notice = screen.getByRole('dialog', { name: 'Using Ollama on this computer' });
    expect(within(notice).queryByRole('button', { name: 'Use Ollama' })).toBeNull();
    await user.click(within(notice).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('previews both desktop examples without making requests', async () => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    // Isolate the preview from background requests made by other Settings cards.
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    const loss: ReasonEntry = {
      label: 'Missed land drops', builtin: 'Mana screw', own: false, sides: ['loss'], suggested: true,
      hidden_win: false, hidden_loss: false, deleted: false, origin: null, bo3_only: false, wins: 0, losses: 0,
    };
    const win: ReasonEntry = { ...loss, sides: ['win'], label: 'My sequencing', builtin: 'Play sequencing', suggested: false };
    const custom: ReasonEntry = { ...win, label: 'My win tag', own: true, builtin: null };
    render(<PostGamePreview reasons={[
      win, { ...win, label: 'Boarded well', builtin: 'Sideboarding', bo3_only: true },
      custom, { ...custom, label: 'Hidden win', hidden_win: true },
      { ...loss, label: 'Flood', builtin: 'Flood' }, loss,
      { ...loss, label: 'Sideboarding', builtin: 'Sideboarding', bo3_only: true },
      { ...loss, label: 'Deleted', deleted: true }, { ...loss, label: 'Hidden loss', hidden_loss: true },
      { ...custom, sides: ['loss'], label: 'My loss tag' },
    ]} />);
    const preview = screen.getByRole('button', { name: 'Preview post-game review' });
    await user.click(preview);
    const sample = within(screen.getByRole('dialog', { name: 'Post-game review' }));
    expect(sample.getByRole('button', { name: 'Bo3 win', pressed: true })).toBeVisible();
    expect(sample.getByRole('img', { name: /Flood detected/ })).toHaveAttribute('src', '/review/post-game-win.png');
    expect(sample.getAllByRole('listitem').map(item => item.textContent)).toEqual([
      'My sequencing (selected)', 'Boarded well', 'My win tag',
    ]);
    await user.click(sample.getByRole('button', { name: 'Bo1 loss' }));
    expect(sample.getByRole('img', { name: /Mana screw detected/ })).toHaveAttribute('src', '/review/post-game-loss.png');
    expect(sample.getAllByRole('listitem').map(item => item.textContent)).toEqual([
      'Missed land drops Detected by Tracker', 'Flood', 'My loss tag',
    ]);
    await user.click(sample.getByRole('button', { name: 'Close dialog' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(preview).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('updates the preview after a saved reason edit without another read or a fallback tag', async () => {
    const { state, fetchMock } = stubSettings();
    const reason: ReasonEntry = {
      label: 'Mana screw', builtin: 'Mana screw', own: false, sides: ['loss'], suggested: true,
      hidden_win: false, hidden_loss: false, deleted: false, origin: null, bo3_only: false, wins: 0, losses: 0,
    };
    state.reasons = [reason];
    const user = userEvent.setup();
    render(<SettingsPage />);
    const preview = await screen.findByRole('button', { name: 'Preview post-game review' });
    await user.click(preview);
    await user.click(screen.getByRole('button', { name: 'Bo1 loss' }));
    expect(screen.getByRole('list', { name: 'Loss reasons' })).toHaveTextContent('Mana Screw Detected by Tracker');
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    state.reasons = [{ ...reason, hidden_loss: true }];
    await user.click(screen.getByRole('switch', { name: 'Show Mana screw on losses' }));
    await user.click(preview);
    await user.click(screen.getByRole('button', { name: 'Bo1 loss' }));
    const sample = within(screen.getByRole('dialog', { name: 'Post-game review' }));
    expect(sample.queryByRole('list')).toBeNull();
    expect(sample.getByRole('img', { name: /Mana screw detected/ })).toBeVisible();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/review/reasons')).toHaveLength(2);
  });

  it('keeps the preview and reason editor available with both features off', async () => {
    const { state } = stubSettings({ games: 0 });
    state.postGameReview = false;
    const user = userEvent.setup();
    render(<SettingsPage />);
    const preview = await screen.findByRole('button', { name: 'Preview post-game review' });
    expect(preview.querySelector('img')).toHaveAttribute('src', '/review/post-game-thumbnail.png');
    const card = sectionOf(preview);
    expect(card.previousElementSibling).toHaveAttribute('id', 'settings-overlay');
    expect(within(card).getByRole('switch', { name: 'Post-game review' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'In-game overlay' })).not.toBeChecked();
    expect(preview).toBeEnabled();
    const reasons = sectionOf(screen.getByRole('heading', { name: 'Review reasons' }));
    await user.click(within(reasons).getByRole('button', { name: 'Collapse Review reasons' }));
    await user.click(within(card).getByRole('button', { name: 'Edit review reasons' }));
    await waitFor(() => expect(reasons).toHaveFocus());
    expect(within(reasons).getByRole('button', { name: 'Collapse Review reasons' })).toBeVisible();
  });

  it('saves post-game review independently of the overlay and saved modes', async () => {
    const { state } = stubSettings();
    const user = userEvent.setup();
    const page = render(<SettingsPage />);
    const toggle = await screen.findByRole('switch', { name: 'Post-game review' });
    expect(toggle).toBeChecked();
    expect(screen.getByText(/Drag the header to move the review/)).toBeVisible();
    expect(screen.queryByRole('switch', { name: /Start minimized while sideboarding/ })).toBeNull();
    const overlay = state.overlay.enabled;
    await user.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(state.postGameReview).toBe(false);
    expect(state.overlay.enabled).toBe(overlay);
    expect(state.trackingSaves).toEqual([]);
    page.unmount();
    render(<SettingsPage />);
    expect(await screen.findByRole('switch', { name: 'Post-game review' })).not.toBeChecked();
  });

  it('lists every saved game mode with Direct Challenge on, and saves one switch at a time', async () => {
    const { state } = stubSettings();
    const user = userEvent.setup();
    render(<SettingsPage />);
    const modes = sectionOf(await screen.findByRole('heading', { name: 'Saved game modes' }));
    const switches = within(modes).getAllByRole('switch');
    expect(switches.map((node) => node.getAttribute('aria-label'))).toEqual([
      'Save Direct Challenge games',
      'Save Jump In! games',
      'Save Midweek Magic games',
      'Save Momir games',
      'Save Welcome Deck Duels games',
      'Save Practice vs Sparky games',
    ]);
    expect(switches.map((node) => node.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false', 'false', 'false']);
    expect(modes.querySelector('.settings-badge')?.textContent).toBe('1 saved');

    await user.click(within(modes).getByRole('switch', { name: 'Save Midweek Magic games' }));

    expect(await within(modes).findByText('Saved. It applies from the next game.')).toBeInTheDocument();
    expect(state.trackingSaves).toEqual([{ midweek_magic: true }]);
    expect(within(modes).getByRole('switch', { name: 'Save Midweek Magic games' })).toHaveAttribute('aria-checked', 'true');
    expect(modes.querySelector('.settings-badge')?.textContent).toBe('2 saved');
  });

  it('restores defaults after confirming, and every card shows the restored settings', async () => {
    const { state } = stubSettings();
    const user = userEvent.setup();
    render(<SettingsPage />);
    const modes = sectionOf(await screen.findByRole('heading', { name: 'Saved game modes' }));
    await user.click(within(modes).getByRole('switch', { name: 'Save Midweek Magic games' }));
    await within(modes).findByText('Saved. It applies from the next game.');

    await user.click(screen.getByRole('button', { name: 'Restore defaults…' }));
    const dialog = screen.getByRole('dialog', { name: 'Restore default settings?' });
    expect(within(dialog).getByText('AI provider, API keys and models')).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        'Restore Game review, Match review, Sideboard plan and Losses review. Reset local context to 4,096 tokens and wait to 10 minutes. Keep the AI switch and your key.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Deck naming updates/)).toBeInTheDocument();
    // The overlay's own choices go back too, and the list says so.
    expect(within(dialog).getByText('In-game overlay on: both panels, the Rail style')).toBeInTheDocument();
    expect(within(dialog).getByText('Buy on Paper and Deck naming updates on')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(state.restores).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Restore defaults…' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore defaults' }));

    expect(await screen.findByText('Defaults restored.')).toBeInTheDocument();
    expect(state.restores).toEqual([{ confirm: true }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    // The cards are built again from the restored settings.
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Save Midweek Magic games' })).toHaveAttribute('aria-checked', 'false'),
    );
  });

  it('names the settings a restore could not change', async () => {
    const { state } = stubSettings();
    state.restoreErrors = ['In-game overlay: The overlay could not be started.'];
    const user = userEvent.setup();
    render(<SettingsPage />);
    await user.click(await screen.findByRole('button', { name: 'Restore defaults…' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore defaults' }));
    expect(await screen.findByText('In-game overlay: The overlay could not be started.')).toBeInTheDocument();
    expect(screen.getByText('Defaults restored, except:')).toBeInTheDocument();
  });

  it('names why this copy cannot update itself instead of saying Manual', async () => {
    stubSettings({ updates: { supported: false, install_kind: 'source' }, status: 'idle' });
    render(<SettingsPage />);
    const updates = sectionOf(await screen.findByRole('heading', { name: 'Updates' }));

    expect(await within(updates).findByText('Update with git', { selector: '.settings-badge' })).toBeInTheDocument();
  });
});

describe('Settings → Export MTGA Collection', () => {
  it('stays disabled until the tracker has recorded a game', async () => {
    stubSettings({ games: 0 });
    render(<SettingsPage />);
    const exportCard = sectionOf(await screen.findByRole('heading', { name: 'Export MTGA Collection' }));

    expect(await within(exportCard).findByText(/Play a game with the tracker running first/)).toBeInTheDocument();
    const formats = within(exportCard).getAllByRole('radio');
    expect(formats).toHaveLength(4);
    for (const radio of formats) {
      expect(radio).toBeDisabled();
    }
    expect(within(exportCard).getByRole('button', { name: 'Export collection' })).toBeDisabled();
  });

  it('offers each format as a choice and one Export button that turns on once one is picked', async () => {
    const user = userEvent.setup();
    const { fetchMock } = stubSettings();
    render(<SettingsPage />);
    const exportCard = sectionOf(await screen.findByRole('heading', { name: 'Export MTGA Collection' }));
    await screen.findByText('Games captured');

    const group = within(exportCard).getByRole('group', { name: 'File format' });
    expect(within(group).getAllByRole('radio').map((radio) => (radio as HTMLInputElement).value)).toEqual([
      'csv',
      'archidekt',
      'txt',
      'json',
    ]);
    const run = within(exportCard).getByRole('button', { name: 'Export collection' });
    expect(run).toBeDisabled();
    expect(within(exportCard).getByText('Choose a format to export.')).toBeInTheDocument();

    await user.click(within(group).getByRole('radio', { name: /Archidekt \(\.csv\)/ }));
    expect(run).toBeEnabled();
    expect(within(exportCard).queryByText('Choose a format to export.')).not.toBeInTheDocument();

    await user.click(run);
    const call = fetchMock.mock.calls.find(([url]) => String(url) === '/api/collection/export');
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ format: 'archidekt', refresh: false });
  });

  it('is available once a game is recorded', async () => {
    stubSettings({ games: 3 });
    render(<SettingsPage />);
    const exportCard = sectionOf(await screen.findByRole('heading', { name: 'Export MTGA Collection' }));
    await screen.findByText('Games captured');

    expect(within(exportCard).queryByText(/Play a game with the tracker running first/)).not.toBeInTheDocument();
    expect(within(exportCard).getByRole('radio', { name: /JSON \(\.json\)/ })).toBeEnabled();
  });

  it('stays usable when an older tracker does not report a game count', async () => {
    stubSettings({ games: null });
    render(<SettingsPage />);
    const exportCard = sectionOf(await screen.findByRole('heading', { name: 'Export MTGA Collection' }));
    await screen.findByText('Games captured');

    expect(within(exportCard).getByRole('radio', { name: /JSON \(\.json\)/ })).toBeEnabled();
  });
});

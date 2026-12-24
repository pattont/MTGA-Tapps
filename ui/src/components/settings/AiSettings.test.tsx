import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiModelPrice, AiSettings, DeckAiSettings } from '../../api';
import { AiSettingsGroup } from './AiSettings';

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status: 200, ...init });
}

function price(input: number, output: number, extra: Partial<AiModelPrice> = {}): AiModelPrice {
  return {
    input,
    output,
    cached_input: null,
    reasoning: null,
    long_from: null,
    long_input: null,
    long_output: null,
    source: 'models.dev',
    looked_up: '2026-12-01T21:40:00+00:00',
    ...extra,
  };
}

function aiSettings(overrides: Partial<AiSettings> = {}): AiSettings {
  return {
    enabled: true,
    game_review: true,
    sideboard_plan: true,
    losses_review: true,
    monthly_limit_cents: null,
    local_context_tokens: 4096,
    local_timeout_seconds: 600,
    provider_ready: true,
    provider_missing: null,
    provider: 'openai',
    model: 'gpt-6-luna',
    local: false,
    usage_month: {
      ready: true,
      month: '2026-12',
      requests: 38,
      by_kind: { deck_name: 31, game: 7 },
      cost_by_kind: { deck_name: 0.009, game: 0.012 },
      cost_usd: 0.021,
      unpriced: 0,
      local: 0,
      estimated: 0,
    },
    prices: {
      looked_up: '2026-12-01T21:40:00+00:00',
      source: 'models.dev',
      error: null,
      running: false,
      typical: { input_tokens: 3000, expected_output: 800, reasoning_allowance: 600, max_tokens: 16000 },
      models: {
        openai: {
          'gpt-6-luna': price(0.1, 0.5, {
            reasoning: true,
            typical_usd: 0.001,
            deck_name_usd: 0.000366,
            typical_at_most_usd: 0.0034,
            counts_reasoning: true,
          }),
          'gpt-5-mini': price(0.25, 2, { typical_usd: 0.0035, typical_at_most_usd: null, deck_name_usd: 0.0012, deck_name_calibrated: true }),
        },
      },
    },
    ...overrides,
  };
}

const DECK_AI: DeckAiSettings = {
  enabled: true,
  provider: 'openai',
  providers: [
    {
      key: 'openai',
      label: 'OpenAI (ChatGPT)',
      api_key: 'test-key-not-real',
      model: '',
      default_model: 'gpt-6-luna',
      models_url: 'https://example.test/openai-models',
    },
    {
      key: 'ollama',
      label: 'Ollama (local)',
      api_key: '',
      model: 'llama3.1:8b',
      default_model: '',
      models_url: 'https://example.test/ollama-library',
      local: true,
      base_url: '',
      default_base_url: 'http://localhost:11434/v1',
    },
  ],
};

function stub({ models = ['gpt-6-luna', 'gpt-5-mini', 'gpt-6-luna-preview'] } = {}) {
  const calls = {
    ai: [] as unknown[],
    deckAi: [] as unknown[],
    prices: [] as unknown[],
    modelLists: [] as unknown[],
    usage: [] as string[],
    remove: [] as unknown[],
  };
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (path === '/api/settings/ai') {
      calls.ai.push(body);
      return json({ ai: aiSettings({ ...body, usage_month: null }) });
    }
    if (path === '/api/ai-review/remove') {
      calls.remove.push(body);
      return json({ removed: 3, counts: {} });
    }
    if (path === '/api/settings/deck-ai') {
      calls.deckAi.push(body);
      return json({ deck_ai: { ...DECK_AI, enabled: body.enabled } });
    }
    if (path === '/api/settings/ai/prices') {
      calls.prices.push(body);
      return json({ prices: aiSettings().prices });
    }
    if (path === '/api/settings/deck-ai/models') {
      calls.modelLists.push(body);
      return json({ provider: body.provider, models: models.map((id) => ({ id, label: id })) });
    }
    if (path.startsWith('/api/ai-usage')) {
      calls.usage.push(path);
      return json({
        ...aiSettings().usage_month,
        rows: [
          {
            id: 2,
            kind: 'game',
            provider: 'openai',
            model: 'gpt-6-luna',
            local: false,
            input_tokens: 3512,
            output_tokens: 1684,
            reasoning_tokens: 900,
            reported: true,
            cost_usd: 0.0012,
            ok: true,
            created_at: '2026-12-01T20:00:00',
          },
          {
            id: 1,
            kind: 'deck_name',
            provider: 'openai',
            model: 'gpt-6-luna',
            local: false,
            input_tokens: 105,
            output_tokens: 6,
            reasoning_tokens: null,
            reported: false,
            cost_usd: null,
            ok: true,
            created_at: '2026-12-01T19:00:00',
          },
        ],
      });
    }
    return json({});
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

/** The group as the Settings page holds it: its state reported upward. */
function Harness({ ai, deckAi = DECK_AI }: { ai: AiSettings; deckAi?: DeckAiSettings }) {
  const [aiState, setAi] = useState<AiSettings>(ai);
  const [deckAiState, setDeckAi] = useState<DeckAiSettings>(deckAi);
  return (
    <AiSettingsGroup ai={aiState} deckAi={deckAiState} loadError={null} onAiChange={setAi} onDeckAiChange={setDeckAi} />
  );
}

function card(name: string): HTMLElement {
  return screen.getByRole('group', { name });
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Settings → AI', () => {
  it('turns a limit on only after Save and allows removing it', async () => {
    const calls = stub();
    const user = userEvent.setup();
    render(<Harness ai={aiSettings()} />);
    const open = () => user.click(screen.getByRole('button', { name: 'Set a monthly limit' }));
    await open();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await open();
    expect(calls.ai).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Save limit' }));
    expect(await screen.findByText(/left this month/u)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove limit' }));
    expect(await screen.findByText(/No spending limit is set/u)).toBeInTheDocument();
    expect(calls.ai).toEqual([{ monthly_limit_cents: 1000 }, { monthly_limit_cents: null }]);
  });

  it('previews automatic costs for the draft key and model without enabling Deck AI', async () => {
    const calls = stub();
    const user = userEvent.setup();
    const fresh = { ...DECK_AI, enabled: false, providers: DECK_AI.providers.map(p => ({ ...p, api_key: '' })) };
    render(<Harness ai={aiSettings({ provider_ready: false })} deckAi={fresh} />);
    const form = within(card('AI provider'));
    expect(form.queryByText(/for 100 games/u)).toBeNull();
    const field = form.getByPlaceholderText('API key');
    await user.click(field);
    await user.paste('fake-key');
    expect(form.getByText(/Saving this key leaves Deck AI off/u)).toBeInTheDocument();
    expect(form.getByText(/gpt-6-luna costs under 0.1¢ per game or about 4¢ for 100 games/u)).toBeInTheDocument();
    expect(calls.modelLists).toEqual([]);
    expect(calls.prices).toEqual([{ provider: 'openai', model: 'gpt-6-luna' }]);
    await user.tab();
    const select = await form.findByRole('combobox', { name: /^Model/ });
    await user.selectOptions(select, 'gpt-6-luna-preview');
    expect(form.getByText(/Price unavailable for gpt-6-luna-preview/u)).toBeInTheDocument();
    await user.selectOptions(select, 'gpt-5-mini');
    expect(form.getByText(/about 12¢ for 100 games, based on your recent Deck AI usage/u)).toBeInTheDocument();
    expect(calls.deckAi).toEqual([]);
    await user.click(form.getByRole('button', { name: 'Save AI Provider' }));
    expect(calls.deckAi).toEqual([expect.objectContaining({ enabled: false })]);
    expect(calls.ai).toEqual([]);
    expect(within(card('Deck AI')).getByText(/about 12¢ for 100 games/u)).toBeInTheDocument();
  });

  it('saves whole cents, keeps an invalid draft local and lets a user raise a reached limit', async () => {
    const calls = stub();
    const user = userEvent.setup();
    render(<Harness ai={aiSettings()} />);
    await user.click(screen.getByRole('button', { name: 'Set a monthly limit' }));
    const input = screen.getByLabelText('Monthly AI spending limit (USD)');
    expect(input).toHaveValue('10.00');
    await user.clear(input);
    await user.type(input, '0.001');
    expect(screen.getByRole('button', { name: 'Save limit' })).toBeDisabled();
    await user.clear(input);
    await user.type(input, '0.02');
    await user.click(screen.getByRole('button', { name: 'Save limit' }));
    expect(await screen.findByText(/Hosted AI paused/u)).toBeInTheDocument();
    const next = screen.getByLabelText('Monthly AI spending limit (USD)');
    await user.clear(next);
    await user.type(next, '3.25');
    await user.click(screen.getByRole('button', { name: 'Save limit' }));
    expect(await screen.findByText(/left this month/u)).toBeInTheDocument();
    expect(calls.ai).toEqual([{ monthly_limit_cents: 2 }, { monthly_limit_cents: 325 }]);
    expect(calls.deckAi).toEqual([]);
  });

  it("shows this month's total from the usage log, and its requests on demand", async () => {
    const calls = stub();
    const user = userEvent.setup();
    render(<Harness ai={aiSettings()} />);
    const month = screen.getByRole('group', { name: 'This month' });
    expect(within(month).getByText('about 2¢')).toBeInTheDocument();
    expect(within(month).getByText('38 requests: 31 deck names, 7 AI Coach answers')).toBeInTheDocument();
    expect(within(card('Deck AI')).getByText('This month: 31 deck names, about 0.9¢.')).toBeInTheDocument();

    await user.click(within(month).getByRole('button', { name: 'See requests' }));
    const dialog = await screen.findByRole('dialog', { name: 'AI requests' });
    expect(await within(dialog).findByText('Game review')).toBeInTheDocument();
    expect(within(dialog).getByText('3,512 / 1,684')).toBeInTheDocument();
    expect(within(dialog).getByText('105 / 6 (estimated)')).toBeInTheDocument();
    expect(within(dialog).getByText('no price found')).toBeInTheDocument();
    // The provider's own page, to check the month against the real bill.
    expect(within(dialog).getByRole('link', { name: /OpenAI's usage dashboard/u })).toHaveAttribute(
      'href',
      'https://platform.openai.com/usage',
    );
    expect(calls.usage[0]).toMatch(/^\/api\/ai-usage\?month=\d{4}-\d{2}$/u);
  });

  it('turns all AI off from the master switch, greying every card under it', async () => {
    const calls = stub();
    const user = userEvent.setup();
    render(<Harness ai={aiSettings()} />);
    const master = screen.getByRole('switch', { name: 'AI in Tapps Tracker' });
    expect(master).toHaveAttribute('aria-checked', 'true');
    expect(card('AI provider')).not.toHaveAttribute('aria-disabled');

    await user.click(master);
    expect(calls.ai).toEqual([{ enabled: false }]);
    await waitFor(() => expect(master).toHaveAttribute('aria-checked', 'false'));
    for (const name of ['AI provider', 'Deck AI', 'Game review', 'Sideboard plan', 'Losses review']) {
      expect(card(name)).toHaveAttribute('aria-disabled', 'true');
      expect(within(card(name)).getByText('AI is off. Nothing is sent to any AI provider.')).toBeInTheDocument();
    }
    // Deck AI's own switch keeps its state but cannot be changed.
    const deckAi = within(card('Deck AI')).getByRole('switch', { name: 'Deck AI' });
    expect(deckAi).toHaveAttribute('aria-checked', 'true');
    expect(deckAi).toBeDisabled();
    // A save does not read the usage log: the month's figures stay.
    expect(screen.getByText('about 2¢')).toBeInTheDocument();
  });

  it('asks the provider for nothing while AI is off, not even its model list', async () => {
    const calls = stub();
    render(<Harness ai={aiSettings({ enabled: false })} />);
    expect(card('AI provider')).toHaveAttribute('aria-disabled', 'true');
    expect(within(card('AI provider')).getByRole('button', { name: 'Load models' })).toBeDisabled();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls.modelLists).toEqual([]);
    expect(calls.prices).toEqual([]);
  });

  it('keeps the Deck AI switch on /api/settings/deck-ai, with the saved key', async () => {
    const calls = stub();
    const user = userEvent.setup();
    render(<Harness ai={aiSettings()} />);
    await user.click(within(card('Deck AI')).getByRole('switch', { name: 'Deck AI' }));
    expect(calls.deckAi).toEqual([
      {
        enabled: false,
        provider: 'openai',
        keys: { openai: 'test-key-not-real', ollama: '' },
        models: { openai: '', ollama: 'llama3.1:8b' },
      },
    ]);
    expect(calls.ai).toEqual([]);
  });

  it("lists each model's price and a typical review, and looks a picked model's price up", async () => {
    const calls = stub();
    const user = userEvent.setup();
    render(<Harness ai={aiSettings()} />);
    const provider = card('AI provider');
    expect(within(provider).getByText(/Saving applies this key to automatic deck naming/u)).toBeInTheDocument();
    expect(within(provider).getByText('OpenAI · gpt-6-luna', { selector: '.settings-badge' })).toBeInTheDocument();
    const table = await within(provider).findByRole('table');
    await within(table).findByText('gpt-5-mini');
    const row = (model: string) => within(table).getByText(model).closest('tr') as HTMLElement;
    // The model in use, then the cheapest review up, a model without a price last.
    expect(within(table).getAllByRole('rowheader').map((cell) => cell.querySelector('.settings-ai-model-id')?.textContent)).toEqual([
      'gpt-6-luna',
      'gpt-5-mini',
      'gpt-6-luna-preview',
    ]);
    expect(within(row('gpt-6-luna')).getByText('default')).toBeInTheDocument();
    expect(within(row('gpt-6-luna')).getByText('$0.10 / $0.50')).toBeInTheDocument();
    expect(within(row('gpt-6-luna')).getByText('about 0.1¢, at most 0.4¢')).toBeInTheDocument();
    expect(within(row('gpt-5-mini')).getByText('about 0.4¢')).toBeInTheDocument();
    // No price found: tokens only, and the provider's own pricing page.
    expect(within(row('gpt-6-luna-preview')).getByText('no price found')).toBeInTheDocument();
    expect(within(row('gpt-6-luna-preview')).getByText(/about 3,800 tokens/)).toBeInTheDocument();
    expect(within(row('gpt-6-luna-preview')).getByRole('link', { name: "OpenAI's prices ↗" })).toHaveAttribute(
      'href',
      'https://example.test/openai-models',
    );
    expect(within(provider).getByText(/Prices from models\.dev's public list/)).toBeInTheDocument();

    await user.selectOptions(within(provider).getByRole('combobox', { name: /^Model/ }), 'gpt-5-mini');
    expect(calls.prices).toContainEqual({ provider: 'openai', model: 'gpt-5-mini' });
    expect(within(provider).getByText(/gpt-5-mini costs/u)).toBeInTheDocument();
    expect(within(card('Deck AI')).getByText(/gpt-6-luna costs/u)).toBeInTheDocument();
  });

  it('says a price was not looked up yet before any lookup has run', async () => {
    const calls = stub();
    const never = { ...aiSettings().prices!, looked_up: null, source: null, models: {} };
    // No key yet: no model list is loaded, so nothing has asked for a price.
    const noKey = { ...DECK_AI, providers: DECK_AI.providers.map((entry) => ({ ...entry, api_key: '' })) };
    render(<Harness ai={aiSettings({ prices: never, provider_ready: false })} deckAi={noKey} />);
    const table = await within(card('AI provider')).findByRole('table');
    const row = within(table).getByText('gpt-6-luna').closest('tr') as HTMLElement;
    expect(within(row).getByText('not looked up yet')).toBeInTheDocument();
    expect(within(table).queryByText('no price found')).toBeNull();
    expect(calls.prices).toEqual([]);
  });

  it('explains how to get a key and how it is billed, from the pill beside the provider', async () => {
    stub();
    const user = userEvent.setup();
    render(<Harness ai={aiSettings()} />);
    const provider = card('AI provider');
    // A saved key is marked in the list: each provider keeps its own.
    expect(within(provider).getByRole('option', { name: 'OpenAI (ChatGPT) · key saved' })).toBeInTheDocument();
    expect(within(provider).getByRole('option', { name: 'Ollama (local)' })).toBeInTheDocument();

    // A rule between the providers with a key and the models on this computer.
    const list = within(provider).getByLabelText('Provider');
    expect([...list.children].map((child) => child.tagName)).toEqual(['OPTION', 'HR', 'OPTION']);

    const pill = within(provider).getByRole('button', { name: 'How to get a key' });
    await user.click(pill);
    const dialog = screen.getByRole('dialog', { name: 'How to get an API key' });
    // One tab a hosted provider, opened on the one picked in the form.
    expect(within(dialog).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['OpenAI (ChatGPT)']);
    expect(within(dialog).getByRole('tab', { name: 'OpenAI (ChatGPT)' })).toHaveAttribute('aria-selected', 'true');
    const panel = within(dialog).getByRole('tabpanel', { name: 'OpenAI (ChatGPT)' });
    expect(within(panel).getByRole('link', { name: /API keys/u })).toHaveAttribute(
      'href',
      'https://platform.openai.com/api-keys',
    );
    expect(within(panel).getByText(/apart from a ChatGPT subscription/u)).toBeInTheDocument();
    expect(within(panel).getByText('Free API credit every month')).toBeInTheDocument();
    expect(within(panel).getByText('ChatGPT Pro and Business.')).toBeInTheDocument();
    expect(within(panel).getByText('ChatGPT Free, Go and Plus.')).toBeInTheDocument();
    for (const link of within(panel).getAllByRole('link')) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link.getAttribute('href')).toMatch(/^https:\/\//u);
    }
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'How to get an API key' })).toBeNull();
    expect(pill).toHaveFocus();
  });

  it('has a tab for every hosted provider, each in the same cell so the dialog keeps its size', async () => {
    stub();
    const user = userEvent.setup();
    const providers = [
      DECK_AI.providers[0],
      { key: 'claude', label: 'Anthropic (Claude)', api_key: '', model: '', default_model: 'claude-haiku-5-5' },
      { key: 'gemini', label: 'Google (Gemini)', api_key: '', model: '', default_model: 'gemini-3.5-flash-lite' },
      { key: 'grok', label: 'xAI (Grok)', api_key: '', model: '', default_model: 'grok-4.20-0309-non-reasoning' },
      DECK_AI.providers[1],
    ];
    render(<Harness ai={aiSettings({ provider: 'claude' })} deckAi={{ ...DECK_AI, provider: 'claude', providers }} />);
    await user.click(within(card('AI provider')).getByRole('button', { name: 'How to get a key' }));
    const dialog = screen.getByRole('dialog', { name: 'How to get an API key' });
    expect(screen.getByText(/You don’t need a flagship model/u)).toBeInTheDocument();
    expect(screen.getByText('Anthropic API key')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'OpenAI (ChatGPT)',
      'Anthropic (Claude)',
      'Google (Gemini)',
      'xAI (Grok)',
    ]);
    // The provider picked in the form opens; the others are laid out but hidden and out of reach.
    const claude = within(dialog).getByRole('tabpanel', { name: 'Anthropic (Claude)' });
    expect(within(claude).getByText('Claude Max, Ultra and Team.')).toBeInTheDocument();
    expect(dialog.querySelectorAll('.provider-help-panel')).toHaveLength(4);
    expect(dialog.querySelectorAll('.provider-help-panel-off[inert]')).toHaveLength(3);

    within(dialog).getByRole('tab', { name: 'Anthropic (Claude)' }).focus();
    await user.keyboard('{ArrowRight}');
    const google = within(dialog).getByRole('tab', { name: 'Google (Gemini)' });
    expect(google).toHaveAttribute('aria-selected', 'true');
    expect(google).toHaveFocus();
    expect(within(within(dialog).getByRole('tabpanel', { name: 'Google (Gemini)' })).getByText('Yes.')).toBeInTheDocument();
    await user.keyboard('{End}');
    expect(within(dialog).getByRole('tab', { name: 'xAI (Grok)' })).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).getByText(/Even with a paid Grok plan/u)).toBeInTheDocument();
  });

  it('gives the Delete confirmation two buttons of one shape', async () => {
    stub();
    const user = userEvent.setup();
    render(<Harness ai={aiSettings({ review_counts: { game: 3 } })} />);
    const game = card('Game review');
    await user.click(within(game).getByRole('button', { name: 'Delete saved game reviews' }));
    const confirm = within(game).getByRole('group', { name: 'Delete saved game reviews' });
    const [remove, keep] = within(confirm).getAllByRole('button');
    expect(remove).toHaveClass('settings-ai-confirm-button', 'settings-ai-confirm-delete');
    expect(keep).toHaveClass('settings-ai-confirm-button');
    await user.click(keep);
    expect(within(game).getByRole('button', { name: 'Delete saved game reviews' })).toBeInTheDocument();
  });

  it('shows a local model as free, with no price table', async () => {
    stub();
    render(<Harness ai={aiSettings({ provider: 'ollama', local: true })} deckAi={{ ...DECK_AI, provider: 'ollama' }} />);
    const provider = card('AI provider');
    expect(within(provider).getByText(/Local provider · no hosted fee tracked/)).toBeInTheDocument();
    expect(within(provider).queryByRole('table')).toBeNull();
    expect(within(card('Deck AI')).getByText(/to your configured Ollama server/)).toBeInTheDocument();
  });

  it('switches Game review on its own, and deletes its saved answers', async () => {
    const calls = stub();
    const user = userEvent.setup();
    render(<Harness ai={aiSettings({ review_counts: { game: 3 } })} />);
    const game = card('Game review');
    expect(within(game).getByText('3 saved game reviews. This month: 7 requests, about 1¢.')).toBeInTheDocument();
    await user.click(within(game).getByRole('switch', { name: 'Game review' }));
    expect(calls.ai).toEqual([{ game_review: false }]);
    await waitFor(() =>
      expect(within(game).getByRole('switch', { name: 'Game review' })).toHaveAttribute('aria-checked', 'false'),
    );

    await user.click(within(game).getByRole('button', { name: 'Delete saved game reviews' }));
    await user.click(within(game).getByRole('button', { name: 'Delete' }));
    expect(calls.remove).toEqual([{ kind: 'game' }]);
    expect(await within(game).findByText(/No saved game reviews\./u)).toBeInTheDocument();
  });

  it('switches Sideboard plan on its own, and deletes only its saved suggestions', async () => {
    const calls = stub();
    const user = userEvent.setup();
    render(<Harness ai={aiSettings({ review_counts: { game: 3, sideboard: 1 } })} />);
    const plan = card('Sideboard plan');
    expect(within(plan).getByText(/Suggests cards in and out on a matchup's Sideboard guide tab/u)).toBeInTheDocument();
    expect(within(plan).getByText('1 saved suggested plan.')).toBeInTheDocument();
    await user.click(within(plan).getByRole('switch', { name: 'Sideboard plan' }));
    expect(calls.ai).toEqual([{ sideboard_plan: false }]);
    await waitFor(() =>
      expect(within(plan).getByRole('switch', { name: 'Sideboard plan' })).toHaveAttribute('aria-checked', 'false'),
    );
    await user.click(within(plan).getByRole('button', { name: 'Delete saved suggested plans' }));
    await user.click(within(plan).getByRole('button', { name: 'Delete' }));
    expect(calls.remove).toEqual([{ kind: 'sideboard' }]);
    // The game card keeps its own count and switch.
    expect(within(card('Game review')).getByRole('switch', { name: 'Game review' })).toHaveAttribute('aria-checked', 'true');
  });

  it('switches Losses review on its own, and deletes only its saved reviews', async () => {
    const calls = stub();
    const user = userEvent.setup();
    render(<Harness ai={aiSettings({ review_counts: { game: 3, losses: 2 } })} />);
    const losses = card('Losses review');
    expect(within(losses).getByText(/Looks at your last losses with a deck together/u)).toBeInTheDocument();
    expect(within(losses).getByText('2 saved losses reviews.')).toBeInTheDocument();
    await user.click(within(losses).getByRole('switch', { name: 'Losses review' }));
    expect(calls.ai).toEqual([{ losses_review: false }]);
    await waitFor(() =>
      expect(within(losses).getByRole('switch', { name: 'Losses review' })).toHaveAttribute('aria-checked', 'false'),
    );
    await user.click(within(losses).getByRole('button', { name: 'Delete saved losses reviews' }));
    await user.click(within(losses).getByRole('button', { name: 'Delete' }));
    expect(calls.remove).toEqual([{ kind: 'losses' }]);
    expect(within(card('Game review')).getByRole('switch', { name: 'Game review' })).toHaveAttribute('aria-checked', 'true');
  });

  it("sets a local model's context and wait, and only for a local provider", async () => {
    const calls = stub();
    const user = userEvent.setup();
    const { unmount } = render(<Harness ai={aiSettings()} />);
    expect(within(card('AI provider')).queryByRole('combobox', { name: 'Local model context' })).toBeNull();
    unmount();
    render(<Harness ai={aiSettings({ provider: 'ollama', local: true })} deckAi={{ ...DECK_AI, provider: 'ollama' }} />);
    const provider = card('AI provider');
    await user.selectOptions(within(provider).getByRole('combobox', { name: 'Local model context' }), '8192');
    await user.selectOptions(within(provider).getByRole('combobox', { name: 'Wait for a local model' }), '1200');
    expect(calls.ai).toEqual([{ local_context_tokens: 8192 }, { local_timeout_seconds: 1200 }]);
    expect(within(provider).getByRole('option', { name: '20 minutes' })).toBeInTheDocument();
  });
});

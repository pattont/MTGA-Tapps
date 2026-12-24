import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  fetchDeckAiModels,
  saveDeckAiSettings,
  type AiPrices,
  type AiSettings,
  type AiUsageMonth,
  type DeckAiModel,
  type DeckAiProviderSettings,
  type DeckAiSettings,
} from '../../api';
import { lookupModelPrice, removeReviews, saveAiSettings, type AiSettingsChange } from '../../ai/aiApi';
import { FREE_TIER_TEXT, LOCAL_COST_TEXT, formatCost, formatPerMillion, usageSummary, usageTotal } from '../../ai/aiCost';
import { localServerName } from '../../deckAiLocal';
import { formatDateTime } from '../../format';
import { FeatureSwitch } from '../FeatureSwitch';
import { LocalModelNotice } from '../LocalModelNotice';
import { Section } from '../Section';
import { AiSpendingLimit } from './AiSpendingLimit';
import { AiUsageDialog } from './AiUsageDialog';
import { AI_OFF_TEXT, modelsByCost, priceOf } from '../../ai/aiModel';
import { providerHelp } from '../../ai/providerHelp';
import { ProviderKeyHelp } from './ProviderKeyHelp';
import { deckAiMissing, deckAiProvider, saveLabel, type SaveStatus } from './settingsShared';
import { StatusBadge } from './StatusBadge';
import { useFillRows } from './useFillRows';

/** Providers whose answers Google may give away (a note, never a price). */
const FREE_TIER_PROVIDERS = new Set(['gemini']);
/** The fewest rows the price table shows before "Show all"; beside the feature cards it shows as many as fill its card. */
const PRICE_ROWS = 6;
const PRICE_POLL_MS = 2000;
const PRICE_POLL_TRIES = 15;

/** "OpenAI" from "OpenAI (ChatGPT)", for short labels. */
function shortLabel(label: string): string {
  return label.replace(/\s*\(.*\)\s*$/u, '');
}

/**
 * Settings → AI: one switch for all AI, the provider every AI feature uses
 * (with what each model costs), and each AI feature's own card. While the
 * switch is off the cards under it are greyed and cannot be changed.
 */
export function AiSettingsGroup({
  ai,
  deckAi,
  loadError,
  onAiChange,
  onDeckAiChange,
}: {
  /** null while loading, or from a tracker older than Settings → AI. */
  ai: AiSettings | null;
  deckAi: DeckAiSettings | null;
  loadError: string | null;
  onAiChange: (next: AiSettings) => void;
  onDeckAiChange: (next: DeckAiSettings) => void;
}) {
  const [masterBusy, setMasterBusy] = useState(false);
  const [masterError, setMasterError] = useState<string | null>(null);
  const [deckAiBusy, setDeckAiBusy] = useState(false);
  const [deckAiError, setDeckAiError] = useState<string | null>(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const [matchBusy,setMatchBusy]=useState(false);
  const [matchError,setMatchError]=useState<string|null>(null);
  const [gameBusy, setGameBusy] = useState(false);
  const [gameError, setGameError] = useState<string | null>(null);
  const [sideboardBusy, setSideboardBusy] = useState(false);
  const [sideboardError, setSideboardError] = useState<string | null>(null);
  const [lossesBusy, setLossesBusy] = useState(false);
  const [lossesError, setLossesError] = useState<string | null>(null);
  const aiOn = ai?.enabled ?? true;
  const off = !aiOn;

  // A review feature's own switch (and the local limits): saved at once.
  async function changeAi(change: AiSettingsChange, setBusy: (busy: boolean) => void, setError: (error: string | null) => void) {
    if (!ai) return;
    setBusy(true);
    setError(null);
    try {
      const next = await saveAiSettings(change);
      onAiChange({
        ...next,
        usage_month: next.usage_month ?? ai.usage_month,
        prices: next.prices ?? ai.prices,
        review_counts: next.review_counts ?? ai.review_counts,
      });
    } catch (exc: unknown) {
      setError(exc instanceof Error ? exc.message : 'The setting could not be changed');
    } finally {
      setBusy(false);
    }
  }

  async function deleteReviews(
    kind: 'match' | 'game' | 'sideboard' | 'losses',
    setBusy: (busy: boolean) => void,
    setError: (error: string | null) => void,
  ) {
    if (!ai) return;
    setBusy(true);
    setError(null);
    try {
      const counts = await removeReviews({ kind });
      onAiChange({ ...ai, review_counts: counts });
    } catch (exc: unknown) {
      setError(exc instanceof Error ? exc.message : 'The saved answers could not be deleted');
    } finally {
      setBusy(false);
    }
  }

  async function changeMaster(enabled: boolean) {
    if (!ai) return;
    setMasterBusy(true);
    setMasterError(null);
    try {
      const next = await saveAiSettings({ enabled });
      onAiChange({
        ...next,
        usage_month: next.usage_month ?? ai.usage_month,
        prices: next.prices ?? ai.prices,
        review_counts: next.review_counts ?? ai.review_counts,
      });
    } catch (exc: unknown) {
      setMasterError(exc instanceof Error ? exc.message : 'AI could not be changed');
    } finally {
      setMasterBusy(false);
    }
  }

  // The switch saves only on/off, with the provider, keys and models as last
  // saved; unsaved edits in the provider form stay there for its Save button.
  async function changeDeckAi(enabled: boolean) {
    if (!deckAi) return;
    setDeckAiBusy(true);
    setDeckAiError(null);
    try {
      onDeckAiChange(
        await saveDeckAiSettings({
          enabled,
          provider: deckAi.provider,
          keys: Object.fromEntries(deckAi.providers.map((entry) => [entry.key, entry.api_key])),
          models: Object.fromEntries(deckAi.providers.map((entry) => [entry.key, entry.model])),
        }),
      );
    } catch (exc: unknown) {
      setDeckAiError(exc instanceof Error ? exc.message : 'Deck AI could not be changed');
    } finally {
      setDeckAiBusy(false);
    }
  }

  // Prices arrive from a background lookup: ask again while one runs.
  const pollToken = useRef(0);
  useEffect(
    () => () => {
      pollToken.current += 1;
    },
    [],
  );
  async function lookUpPrices(provider: string, model = '') {
    if (!ai || off) return;
    const token = ++pollToken.current;
    try {
      let next = await lookupModelPrice(provider, model);
      for (let tries = 0; ; tries += 1) {
        if (token !== pollToken.current || !next?.models) return;
        const current = aiRef.current;
        if (current) onAiChangeRef.current({ ...current, prices: next });
        if (!next.running || tries >= PRICE_POLL_TRIES) return;
        await new Promise((resolve) => window.setTimeout(resolve, PRICE_POLL_MS));
        if (token !== pollToken.current) return;
        next = await lookupModelPrice(provider);
      }
    } catch {
      // A price that cannot be looked up is "no price found", never an error.
    }
  }
  // The latest props for the polling loop above.
  const aiRef = useRef(ai);
  const onAiChangeRef = useRef(onAiChange);
  useEffect(() => {
    aiRef.current = ai;
    onAiChangeRef.current = onAiChange;
  });

  function body(render: () => ReactNode, loaded: boolean): ReactNode {
    if (loadError) return <p className="empty-state deckfinder-state">{loadError}</p>;
    if (!loaded) {
      return (
        <p className="state-panel deckfinder-state" role="status" aria-busy="true">
          Loading...
        </p>
      );
    }
    return render();
  }

  const provider = deckAi ? deckAiProvider(deckAi) : undefined;
  const missing = deckAi ? deckAiMissing(deckAi) : null;
  const providerTag = !deckAi ? undefined : missing ? (
    <StatusBadge tone="warn">{missing}</StatusBadge>
  ) : provider ? (
    <StatusBadge tone="off">
      {`${shortLabel(provider.label)} · ${provider.model || provider.default_model || 'no model'}`}
    </StatusBadge>
  ) : undefined;
  const deckAiWarning = deckAi?.enabled && aiOn ? missing : null;

  return (
    <div className="settings-group settings-ai-group" id="settings-ai-group">
      <h2 className="settings-group-heading">AI</h2>
      <div className="settings-ai-layout">
        {/* A tracker older than Settings → AI sends no "ai": no master card. */}
        {ai || deckAi === null ? (
          <Section
            id="settings-ai"
            title="AI in Tapps Tracker"
            badge={
              ai ? (
                <FeatureSwitch
                  busy={masterBusy}
                  checked={aiOn}
                  label="AI in Tapps Tracker"
                  onChange={(next) => void changeMaster(next)}
                />
              ) : undefined
            }
          >
            {body(
              () => (
                <>
                  <AiMasterBody ai={ai!} error={masterError} onSeeRequests={() => setUsageOpen(true)} />
                  {aiOn && ai?.monthly_limit_cents !== undefined ? (
                    <AiSpendingLimit
                      key={ai.monthly_limit_cents ?? 'off'}
                      cents={ai.monthly_limit_cents}
                      month={ai.usage_month}
                      onSave={(cents, busy, error) => void changeAi({ monthly_limit_cents: cents }, busy, error)}
                    />
                  ) : null}
                </>
              ),
              ai !== null,
            )}
          </Section>
        ) : null}

        <div className="settings-ai-columns">
          <AiCard off={off} label="AI provider">
            <Section
              id="settings-ai-provider"
              title="AI provider"
              badge={providerTag}
              description="Used by every AI feature: your own key, or a model on this computer. Tapps has no server: each request goes from this computer straight to the provider you pick."
            >
              {off ? <AiOffNote /> : null}
              <div className="settings-ai-card-body" inert={off}>
                {body(
                  () => (
                    <DeckAiForm
                      aiOn={aiOn}
                      enabled={deckAi!.enabled}
                      initial={deckAi!}
                      limits={ai}
                      onLimitsChange={(change, setBusy, setError) => void changeAi(change, setBusy, setError)}
                      prices={ai?.prices ?? null}
                      onPriceLookup={(target, model) => void lookUpPrices(target, model)}
                      onSaved={onDeckAiChange}
                    />
                  ),
                  deckAi !== null,
                )}
              </div>
            </Section>
          </AiCard>

          <div className="settings-ai-features">
            <AiCard off={off} label="Deck AI">
              <Section
                id="settings-deck-ai"
                title="Deck AI"
                badge={
                  deckAi ? (
                    <>
                      <FeatureSwitch
                        busy={deckAiBusy}
                        checked={deckAi.enabled}
                        disabled={off}
                        label="Deck AI"
                        onChange={(next) => void changeDeckAi(next)}
                      />
                      {deckAiWarning ? <StatusBadge tone="warn">{deckAiWarning}</StatusBadge> : null}
                    </>
                  ) : undefined
                }
                description="Automatically identifies your opponent’s deck after a tracked game."
              >
                {off ? <AiOffNote /> : null}
                <div className="settings-ai-card-body" inert={off}>
                  {body(
                    () => (
                      <DeckAiDetails error={deckAiError} month={ai?.usage_month ?? null} provider={provider} prices={ai?.prices} />
                    ),
                    deckAi !== null,
                  )}
                </div>
              </Section>
            </AiCard>
            {ai ? (
              <AiCard off={off} label="Game review">
                <Section
                  id="settings-game-review"
                  title="Game review"
                  badge={
                    <FeatureSwitch
                      busy={gameBusy}
                      checked={ai.game_review}
                      disabled={off}
                      label="Game review"
                      onChange={(next) => void changeAi({ game_review: next }, setGameBusy, setGameError)}
                    />
                  }
                  description="The AI Coach on one finished game, from its page: what turned it, and what to try next time."
                >
                  {off ? <AiOffNote /> : null}
                  <div className="settings-ai-card-body" inert={off}>
                    <ReviewDetails
                      ai={ai}
                      busy={gameBusy}
                      error={gameError}
                      kind="game"
                      provider={provider}
                      onDelete={() => void deleteReviews('game', setGameBusy, setGameError)}
                    />
                  </div>
                </Section>
              </AiCard>
            ) : null}
            {ai ? (
              <AiCard off={off} label="Match review">
                <Section
                  id="settings-match-review"
                  title="Match review"
                  badge={
                    <FeatureSwitch
                      busy={matchBusy}
                      checked={ai.match_review ?? true}
                      disabled={off}
                      label="Match review"
                      onChange={(next) => void changeAi({ match_review: next }, setMatchBusy, setMatchError)}
                    />
                  }
                  description="Review a finished Best-of-3 together, including your sideboard decisions."
                >
                  {off ? <AiOffNote /> : null}
                  <div className="settings-ai-card-body" inert={off}>
                    <ReviewDetails
                      ai={ai}
                      busy={matchBusy}
                      error={matchError}
                      kind="match"
                      provider={provider}
                      onDelete={() => void deleteReviews('match', setMatchBusy, setMatchError)}
                    />
                  </div>
                </Section>
              </AiCard>
            ) : null}
            {ai ? (
              <AiCard off={off} label="Sideboard plan">
                <Section
                  id="settings-sideboard-plan"
                  title="Sideboard plan"
                  badge={
                    <FeatureSwitch
                      busy={sideboardBusy}
                      checked={ai.sideboard_plan}
                      disabled={off}
                      label="Sideboard plan"
                      onChange={(next) => void changeAi({ sideboard_plan: next }, setSideboardBusy, setSideboardError)}
                    />
                  }
                  description="Suggests cards in and out on a matchup's Sideboard guide tab. Only when you click."
                >
                  {off ? <AiOffNote /> : null}
                  <div className="settings-ai-card-body" inert={off}>
                    <ReviewDetails
                      ai={ai}
                      busy={sideboardBusy}
                      error={sideboardError}
                      kind="sideboard"
                      provider={provider}
                      onDelete={() => void deleteReviews('sideboard', setSideboardBusy, setSideboardError)}
                    />
                  </div>
                </Section>
              </AiCard>
            ) : null}
            {ai ? (
              <AiCard off={off} label="Losses review">
                <Section
                  id="settings-losses-review"
                  title="Losses review"
                  badge={
                    <FeatureSwitch
                      busy={lossesBusy}
                      checked={ai.losses_review}
                      disabled={off}
                      label="Losses review"
                      onChange={(next) => void changeAi({ losses_review: next }, setLossesBusy, setLossesError)}
                    />
                  }
                  description="Looks at your last losses with a deck together, on the deck and matchup pages. Only when you click."
                >
                  {off ? <AiOffNote /> : null}
                  <div className="settings-ai-card-body" inert={off}>
                    <ReviewDetails
                      ai={ai}
                      busy={lossesBusy}
                      error={lossesError}
                      kind="losses"
                      provider={provider}
                      onDelete={() => void deleteReviews('losses', setLossesBusy, setLossesError)}
                    />
                  </div>
                </Section>
              </AiCard>
            ) : null}
          </div>
        </div>
      </div>
      {usageOpen ? (
        // Focus goes back to whatever opened it (See requests).
        <AiUsageDialog provider={deckAi?.provider} returnFocus={null} onClose={() => setUsageOpen(false)} />
      ) : null}
    </div>
  );
}

/** A card under the master switch: greyed and out of reach while AI is off. */
function AiCard({ off, label, children }: { off: boolean; label: string; children: ReactNode }) {
  return (
    <div
      aria-disabled={off || undefined}
      aria-label={label}
      className={off ? 'settings-ai-card settings-ai-card-off' : 'settings-ai-card'}
      role="group"
    >
      {children}
    </div>
  );
}

function AiOffNote() {
  return (
    <p className="settings-ai-off-note" role="note">
      {AI_OFF_TEXT}
    </p>
  );
}

function AiMasterBody({
  ai,
  error,
  onSeeRequests,
}: {
  ai: AiSettings;
  error: string | null;
  onSeeRequests: () => void;
}) {
  const month: AiUsageMonth | null = ai.usage_month;
  return (
    <div className="settings-ai-master">
      <div className="settings-ai-master-text">
        <p className="feature-text" role="status">
          {ai.enabled
            ? 'One switch for every AI feature. Off stops them all: no automatic deck naming, and nothing is sent to any AI provider. Your key, provider and settings are kept.'
            : 'Off: no automatic deck naming, and nothing is sent to any AI provider. Your key, provider and settings are kept for when you turn it back on.'}
        </p>
        {error ? (
          <p className="collection-export-status collection-export-fail" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <div aria-labelledby="settings-ai-month-label" className="settings-ai-month" role="group">
        <span className="settings-ai-month-head">
          <span className="settings-ai-month-label" id="settings-ai-month-label">
            This month
          </span>
          <strong className="settings-ai-month-total">{month && month.ready ? usageTotal(month) : '—'}</strong>
        </span>
        {month && month.ready ? (
          <span className="settings-ai-month-detail">
            <span>{usageSummary(month)}</span>
            {month.requests > 0 ? (
              <>
                {' · '}
                <button className="settings-inline-link" type="button" onClick={onSeeRequests}>
                  See requests
                </button>
              </>
            ) : null}
          </span>
        ) : (
          <span className="settings-ai-month-detail">
            The request log starts once the tracker has opened this database.
          </span>
        )}
      </div>
    </div>
  );
}

/** What each review card says about its saved answers. */
const REVIEW_WORDS = {
  match: {one:'match review',many:'match reviews'},
  game: { one: 'game review', many: 'game reviews' },
  sideboard: { one: 'suggested plan', many: 'suggested plans' },
  losses: { one: 'losses review', many: 'losses reviews' },
} as const;

function ReviewDetails({
  ai,
  kind,
  provider,
  busy,
  error,
  onDelete,
}: {
  ai: AiSettings;
  kind: 'match' | 'game' | 'sideboard' | 'losses';
  provider: DeckAiProviderSettings | undefined;
  busy: boolean;
  error: string | null;
  onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const words = REVIEW_WORDS[kind];
  const saved = ai.review_counts ? (ai.review_counts[kind] ?? 0) : null;
  const month = ai.usage_month?.ready ? (ai.usage_month.by_kind[kind] ?? 0) : null;
  const cost = ai.usage_month?.cost_by_kind?.[kind];
  const where = provider?.local ? `to your configured ${localServerName(provider.label)} server` : 'to your AI provider';
  return (
    <div className="feature-body">
      <p className="feature-text">
        {kind === 'game' ? (
          <>
            Only when you click Ask the AI Coach on a game&apos;s page: one request {where}, with the game&apos;s log,
            replay evidence when available and any text you choose to include. Preview the request and cost first.
          </>
        ) : kind === 'match' ? (
          <>One request {where} per click. Check the estimate and preview first. With Sideboard plan on, Coach can compare your saved swaps and suggest a plan using matchup history.</>
        ) : kind === 'losses' ? (
          <>
            Only when you click Ask the AI Coach under a deck&apos;s Matchups, or on a matchup page with your deck:
            one request {where}, with a short summary of each of your last 5, 10 or 20 losses with it, its size and cost
            shown first. The comparison uses aggregate figures from wins.
          </>
        ) : (
          <>
            Only when you click Suggest a plan on a matchup&apos;s Sideboard guide: one request {where}, with your list,
            the cards they showed and your earlier swaps, its size and cost shown first. It never saves a plan for you:
            Use as my plan does. Check personal details before sending.
          </>
        )}
      </p>
      <p className="feature-keys">
        {saved === null
          ? 'Saved answers appear once the tracker has opened this database.'
          : saved === 0
            ? `No saved ${words.many}.`
            : `${saved.toLocaleString()} saved ${saved === 1 ? words.one : words.many}.`}
        {month
          ? ` This month: ${month.toLocaleString()} ${month === 1 ? 'request' : 'requests'}${cost != null && cost > 0 ? `, ${formatCost(cost)}` : ''}.`
          : ''}
      </p>
      {saved ? (
        confirming ? (
          <div className="settings-ai-confirm" role="group" aria-label={`Delete saved ${words.many}`}>
            <span>Delete all {saved.toLocaleString()}? The usage log keeps what they cost.</span>
            <button
              className="settings-ai-confirm-button settings-ai-confirm-delete"
              disabled={busy}
              type="button"
              onClick={() => {
                setConfirming(false);
                onDelete();
              }}
            >
              Delete
            </button>
            <button className="settings-ai-confirm-button" type="button" onClick={() => setConfirming(false)}>
              Keep them
            </button>
          </div>
        ) : (
          <p className="feature-keys">
            <button className="settings-inline-link" disabled={busy} type="button" onClick={() => setConfirming(true)}>
              Delete saved {words.many}
            </button>
          </p>
        )
      ) : null}
      {error ? (
        <p className="collection-export-status collection-export-fail" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The provider form previews the pending choice. The switch always uses the saved one. */
function deckAiEstimate(provider: DeckAiProviderSettings, model: string, prices?: AiPrices | null) {
  const id = model.trim() || provider.default_model;
  const price = priceOf(prices, provider.key, id);
  const usd = price?.deck_name_usd;
  if (usd == null) {
    return prices?.running
      ? `Checking the price for ${id}…`
      : `Price unavailable for ${id}. Check your provider’s rates before enabling automatic requests.`;
  }
  const basis = price?.deck_name_calibrated ? 'your recent Deck AI usage' : 'a sample request';
  return `Deck AI with ${id} costs ${formatCost(usd)} per game or ${formatCost(usd * 100)} for 100 games, based on ${basis}.`;
}

function DeckAiDetails({
  month,
  provider,
  prices,
  error,
}: {
  month: AiUsageMonth | null;
  provider: DeckAiProviderSettings | undefined;
  prices?: AiPrices | null;
  error: string | null;
}) {
  const names = month?.ready ? (month.by_kind.deck_name ?? 0) : null;
  const cost = month?.cost_by_kind?.deck_name;
  const where = provider?.local ? `to your configured ${localServerName(provider.label)} server` : 'to your AI provider';
  return (
    <div className="feature-body">
      <p className="feature-text">
        When enabled, Deck AI sends card names, colors and deck types {where} after a game
        if you saw at least three distinct opponent cards. Your deck, account and log stay private.
      </p>
      {provider?.local ? <p className="feature-text">{LOCAL_COST_TEXT}.</p> : provider?.api_key.trim() ? (
        <p className="feature-text">
          {deckAiEstimate(provider, provider.model, prices)} Usually one request per qualifying game.
          Retries and longer responses can cost more.
        </p>
      ) : null}
      {names !== null ? (
        <p className="feature-keys">
          {names === 0
            ? 'No decks named this month.'
            : `This month: ${names.toLocaleString()} deck ${names === 1 ? 'name' : 'names'}${
                cost != null && cost > 0 ? `, ${formatCost(cost)}` : ''
              }.`}
        </p>
      ) : null}
      {error ? (
        <p className="collection-export-status collection-export-fail" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface ModelList {
  status: 'loading' | 'ready' | 'error';
  /** What the list was loaded with: the key, and a local server's address. */
  source: string;
  models: DeckAiModel[];
  error?: string;
}

/** The provider form: which provider, its key or local address, and the model. */
const CONTEXT_CHOICES = [4096, 8192, 16384, 32768];
const TIMEOUT_CHOICES = [120, 300, 600, 1200];

export function DeckAiForm({
  aiOn,
  enabled,
  initial,
  prices,
  limits = null,
  onLimitsChange,
  onPriceLookup,
  onSaved,
}: {
  /** While AI is off nothing is asked of the provider, not even its model list. */
  aiOn: boolean;
  /** Settings → AI's local-model limits (context and wait), saved as they change. */
  limits?: AiSettings | null;
  onLimitsChange?: (
    change: AiSettingsChange,
    setBusy: (busy: boolean) => void,
    setError: (error: string | null) => void,
  ) => void;
  /** Deck AI's own switch: it sits on the Deck AI card, and Save keeps it as it is. */
  enabled: boolean;
  initial: DeckAiSettings;
  prices: AiPrices | null;
  /** A model was picked, or a hosted provider's list loaded: look prices up. */
  onPriceLookup?: (provider: string, model?: string) => void;
  onSaved?: (next: DeckAiSettings) => void;
}) {
  const [provider, setProvider] = useState(initial.provider);
  const [keys, setKeys] = useState<Record<string, string>>(() =>
    Object.fromEntries(initial.providers.map((entry) => [entry.key, entry.api_key])),
  );
  const [models, setModels] = useState<Record<string, string>>(() =>
    Object.fromEntries(initial.providers.map((entry) => [entry.key, entry.model])),
  );
  // Local servers' addresses; "" is the provider's default address.
  const [urls, setUrls] = useState<Record<string, string>>(() =>
    Object.fromEntries(initial.providers.filter((entry) => entry.local).map((entry) => [entry.key, entry.base_url ?? ''])),
  );
  const [showKey, setShowKey] = useState(false);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [limitsBusy, setLimitsBusy] = useState(false);
  const [limitsError, setLimitsError] = useState<string | null>(null);
  // The local-model notice: when picking a local provider (confirm), or read again.
  const [notice, setNotice] = useState<{ provider: string; confirm: boolean } | null>(null);
  // "How to get a key" for the provider picked; the pill gets the focus back.
  const [helpOpen, setHelpOpen] = useState(false);
  const helpPill = useRef<HTMLButtonElement>(null);
  const providerInfo = (target: string) => initial.providers.find((entry) => entry.key === target);
  /** A local server's address as typed, or its default. */
  const addressOf = (target: string) => {
    const info = providerInfo(target);
    return info?.local ? (urls[target] ?? '').trim() || (info.default_base_url ?? '') : '';
  };
  /** A hosted provider lists models for a key; a local one needs none. */
  const canList = (target: string) => Boolean(providerInfo(target)?.local || (keys[target] ?? '').trim());
  const sourceOf = (target: string) => `${addressOf(target)}|${(keys[target] ?? '').trim()}`;
  // The saved provider's list starts loading as the form opens (while AI is on).
  const [modelLists, setModelLists] = useState<Record<string, ModelList>>(() =>
    aiOn && canList(initial.provider)
      ? { [initial.provider]: { status: 'loading', source: sourceOf(initial.provider), models: [] } }
      : {},
  );
  const latestRequest = useRef<Record<string, number>>({});

  const active = providerInfo(provider) ?? initial.providers[0];
  const isLocal = Boolean(active?.local);
  const serverName = active ? localServerName(active.label) : '';
  const list = modelLists[provider];
  const key = (keys[provider] ?? '').trim();
  const model = models[provider] ?? '';

  function requestModels(target: string, apiKey: string, baseUrl: string) {
    const request = (latestRequest.current[target] ?? 0) + 1;
    latestRequest.current[target] = request;
    const source = `${baseUrl}|${apiKey}`;
    fetchDeckAiModels(target, apiKey, baseUrl)
      .then((loaded) => {
        if (latestRequest.current[target] !== request) return;
        setModelLists((current) => ({
          ...current,
          [target]: { status: 'ready', source, models: loaded },
        }));
        // A local server has no default model: start from its first one.
        if (providerInfo(target)?.local && loaded.length > 0) {
          setModels((current) => ((current[target] ?? '').trim() ? current : { ...current, [target]: loaded[0].id }));
        }
        // The tracker looks the listed models' prices up: fill the table in.
        if (!providerInfo(target)?.local && loaded.length > 0) onPriceLookup?.(target);
      })
      .catch((reason: unknown) => {
        if (latestRequest.current[target] !== request) return;
        setModelLists((current) => ({
          ...current,
          [target]: {
            status: 'error',
            source,
            models: [],
            error: reason instanceof Error ? reason.message : String(reason),
          },
        }));
      });
  }

  function loadModels(target: string) {
    const apiKey = (keys[target] ?? '').trim();
    const baseUrl = addressOf(target);
    setModelLists((current) => ({
      ...current,
      [target]: { status: 'loading', source: `${baseUrl}|${apiKey}`, models: current[target]?.models ?? [] },
    }));
    requestModels(target, apiKey, baseUrl);
  }

  useEffect(() => {
    if (aiOn && canList(initial.provider)) {
      requestModels(initial.provider, (keys[initial.provider] ?? '').trim(), addressOf(initial.provider));
    }
    // Once, for the saved provider; the state above already says loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // AI turned back on: the list the form skipped while it was off.
  const wasOn = useRef(aiOn);
  useEffect(() => {
    if (aiOn && !wasOn.current && canList(provider) && !modelLists[provider]) loadModels(provider);
    wasOn.current = aiOn;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiOn]);

  // A provider loads its list the first time it is picked (a hosted one only
  // with a key); a key or address typed in later loads it when the field
  // loses focus. A local provider asks first, with what to expect.
  function changeProvider(next: string) {
    if (providerInfo(next)?.local) {
      setNotice({ provider: next, confirm: true });
      return;
    }
    switchTo(next);
  }

  function switchTo(next: string) {
    setProvider(next);
    if (canList(next) && !modelLists[next]) {
      loadModels(next);
    } else if (!providerInfo(next)?.local) {
      onPriceLookup?.(next, models[next] || providerInfo(next)?.default_model || '');
    }
  }

  function fieldCommitted() {
    if (canList(provider) && list?.source !== sourceOf(provider)) {
      loadModels(provider);
    }
  }

  async function save() {
    setStatus('saving');
    try {
      await saveDeckAiSettings({ enabled, provider, keys, models, urls });
      // A previously saved local provider keeps public price lookups off until this save.
      if (savedProvider?.local && !isLocal && key) onPriceLookup?.(provider, model.trim() || active?.default_model || '');
      onSaved?.({
        enabled,
        provider,
        providers: initial.providers.map((entry) => ({
          ...entry,
          api_key: keys[entry.key] ?? '',
          model: models[entry.key] ?? '',
          ...(entry.local ? { base_url: urls[entry.key] ?? '' } : {}),
        })),
      });
      setStatus('saved');
      window.setTimeout(() => setStatus('idle'), 1800);
    } catch {
      setStatus('error');
    }
  }

  const setModel = (value: string) => {
    setModels((current) => ({ ...current, [provider]: value }));
    if (!isLocal) onPriceLookup?.(provider, value || active?.default_model || '');
  };
  const showList = list !== undefined && list.models.length > 0 && list.status !== 'error';
  const listed = new Set(list?.models.map((entry) => entry.id) ?? []);
  const modelPage = active?.models_url ? (
    <a href={active.models_url} rel="noreferrer" target="_blank">
      {isLocal ? `${serverName}'s model library` : `${active.label}'s model page`}
    </a>
  ) : (
    "the provider's model page"
  );
  const noticeProvider = notice ? providerInfo(notice.provider) : undefined;
  const help = providerHelp(provider);
  const savedProvider = providerInfo(initial.provider);
  /** A hosted provider whose key is saved: the list says so, since one stays saved per provider. */
  const keySaved = (entry: DeckAiProviderSettings) => !entry.local && Boolean((entry.api_key ?? '').trim());
  const hosted = initial.providers.filter((entry) => !entry.local);
  const onComputer = initial.providers.filter((entry) => entry.local);
  const providerOption = (entry: DeckAiProviderSettings) => (
    <option key={entry.key} value={entry.key}>
      {keySaved(entry) ? `${entry.label} · key saved` : entry.label}
    </option>
  );

  return (
    <div className="settings-form settings-ai-form">
      {!isLocal ? (
        <p className="settings-hint">
          Start with a low-cost model. You don’t need a flagship model for game reviews.
          {active?.key === 'grok' ? ' Grok needs an xAI API key and separate API billing, even with a chat subscription.' : null}
        </p>
      ) : null}
      <label className="settings-field">
        <span>Provider</span>
        <div className="settings-key-row">
          <select value={provider} onChange={(event) => changeProvider(event.target.value)}>
            {hosted.map(providerOption)}
            {/* A rule between the providers with a key and the models on this computer. */}
            {hosted.length && onComputer.length ? <hr /> : null}
            {onComputer.map(providerOption)}
          </select>
          {help || isLocal ? (
            <button
              ref={helpPill}
              aria-haspopup="dialog"
              className="quick-filter settings-ai-help-pill"
              type="button"
              onClick={() => (help ? setHelpOpen(true) : setNotice({ provider, confirm: false }))}
            >
              <span aria-hidden="true" className="settings-ai-help-mark">
                ?
              </span>
              {help ? 'How to get a key' : 'What to expect'}
            </button>
          ) : null}
        </div>
      </label>
      {provider !== initial.provider && savedProvider ? (
        <p className="settings-hint" role="status">
          In use now: {savedProvider.label}. Save AI Provider to switch to {active?.label}; each provider keeps its own
          key and model, so you can switch back at any time.
        </p>
      ) : null}

      {isLocal ? (
        <label className="settings-field">
          <span>Server address</span>
          <input
            autoComplete="off"
            inputMode="url"
            placeholder={active?.default_base_url ?? ''}
            spellCheck={false}
            type="text"
            value={urls[provider] ?? ''}
            onBlur={fieldCommitted}
            onChange={(event) => setUrls((current) => ({ ...current, [provider]: event.target.value }))}
          />
        </label>
      ) : null}

      <label className="settings-field" data-setting="API key" data-keywords="keys how to get a key">
        <span>{isLocal ? 'API key (optional)' : `${shortLabel(active?.label ?? '')} API key`}</span>
        <div className="settings-key-row">
          <input
            autoComplete="off"
            placeholder={isLocal ? 'Only if the server asks for one' : 'API key'}
            spellCheck={false}
            type={showKey ? 'text' : 'password'}
            value={keys[provider] ?? ''}
            onBlur={fieldCommitted}
            onChange={(event) => {
              const value = event.target.value;
              setKeys((current) => ({ ...current, [provider]: value }));
              if (aiOn && !isLocal && !key && value.trim()) {
                onPriceLookup?.(provider, model.trim() || active?.default_model || '');
              }
            }}
          />
          <button className="quick-filter" type="button" onClick={() => setShowKey((current) => !current)}>
            {showKey ? 'Hide' : 'Show'}
          </button>
        </div>
      </label>

      <label className="settings-field" data-setting="Model" data-keywords="models">
        <span>Model</span>
        <div className="settings-key-row">
          {showList ? (
            <select value={model} onChange={(event) => setModel(event.target.value)}>
              {isLocal ? (
                model ? null : <option value="">Choose a model…</option>
              ) : (
                <option value="">Default ({active?.default_model})</option>
              )}
              {model && !listed.has(model) ? <option value={model}>{model} (not in your list)</option> : null}
              {list.models.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label === entry.id ? entry.id : `${entry.label} (${entry.id})`}
                </option>
              ))}
            </select>
          ) : (
            <input
              placeholder={isLocal ? `A model downloaded in ${serverName}` : (active?.default_model ?? '')}
              spellCheck={false}
              type="text"
              value={model}
              onBlur={() => {
                if (!isLocal) onPriceLookup?.(provider, model.trim() || active?.default_model || '');
              }}
              onChange={(event) => setModels((current) => ({ ...current, [provider]: event.target.value }))}
            />
          )}
          <button
            className="quick-filter"
            disabled={!aiOn || !canList(provider) || list?.status === 'loading'}
            type="button"
            onClick={() => loadModels(provider)}
          >
            {list?.status === 'loading' ? 'Loading…' : showList ? 'Refresh' : 'Load models'}
          </button>
        </div>
      </label>
      {isLocal ? (
        <p className="settings-hint" role="status">
          {list?.status === 'error'
            ? `${list.error} Or type the name of a model you downloaded. Find models in `
            : list?.status === 'ready' && list.models.length === 0
              ? `${serverName} has no models yet. Download one from `
              : showList
                ? `Models downloaded in ${serverName}. Get more from `
                : `Start ${serverName}, then load its models. Find models in `}
          {modelPage}.
        </p>
      ) : (
        <p className="settings-hint" role="status">
          {list?.status === 'error'
            ? `${list.error} Type a model name instead, or `
            : list?.status === 'ready' && list.models.length === 0
              ? `${active?.label} listed no models for this key. Type a model name, or `
              : showList
                ? `Models your key can use, from ${active?.label}. Compare them on `
                : key
                  ? 'Leave blank for the default. Compare models on '
                  : 'Enter an API key to choose from your models, or compare them on '}
          {modelPage}.
        </p>
      )}

      {aiOn && !isLocal && key && active ? (
        <div className="ai-deck-preview" role="status">
          <strong>{enabled ? 'Deck AI is on' : 'Deck AI is off'}</strong>
          <p>
            {enabled ? 'Saving applies this key to automatic deck naming.' : 'Saving this key leaves Deck AI off.'}
            {' '}When enabled, it automatically asks for a deck name after each tracked game where you saw at least three distinct opponent cards.
          </p>
          <p>{deckAiEstimate(active, model, prices)} AI Coach runs only when you ask and has its own estimate.</p>
        </div>
      ) : null}

      {isLocal && limits && onLimitsChange ? (
        <div className="settings-ai-local-limits" data-setting="Local model limits" data-keywords="context tokens timeout wait">
          <label className="settings-field">
            <span>Local model context</span>
            <select
              disabled={limitsBusy}
              value={limits.local_context_tokens}
              onChange={(event) =>
                onLimitsChange({ local_context_tokens: Number(event.target.value) }, setLimitsBusy, setLimitsError)
              }
            >
              {CONTEXT_CHOICES.map((value) => (
                <option key={value} value={value}>
                  {value.toLocaleString()} tokens
                </option>
              ))}
            </select>
          </label>
          <label className="settings-field">
            <span>Wait for a local model</span>
            <select
              disabled={limitsBusy}
              value={limits.local_timeout_seconds}
              onChange={(event) =>
                onLimitsChange({ local_timeout_seconds: Number(event.target.value) }, setLimitsBusy, setLimitsError)
              }
            >
              {TIMEOUT_CHOICES.map((value) => (
                <option key={value} value={value}>
                  {value / 60} minutes
                </option>
              ))}
            </select>
          </label>
          <p className="settings-hint settings-ai-local-hint">
            Set the context to what {serverName} loads the model with: a game is cut down to fit it. The AI Coach waits
            this long for an answer.
            {limitsError ? ` ${limitsError}` : ''}
          </p>
        </div>
      ) : null}

      {isLocal ? (
        <p className="settings-hint">
          {LOCAL_COST_TEXT}: requests go to {serverName} at {addressOf(provider)}, so nothing leaves this computer unless
          that address is another one.{' '}
          <button className="settings-inline-link" type="button" onClick={() => setNotice({ provider, confirm: false })}>
            What to expect from a local model
          </button>
        </p>
      ) : (
        <ModelPriceTable
          defaultModel={active?.default_model ?? ''}
          listed={showList ? list.models.map((entry) => entry.id) : []}
          prices={prices}
          provider={active}
          selected={model}
        />
      )}
      {!isLocal ? (
        <p className="settings-hint">The key is kept in settings.json on this computer and goes only to {active?.label}.</p>
      ) : null}

      <div>
        <button className="deck-export-button" disabled={status === 'saving'} type="button" onClick={() => void save()}>
          {saveLabel(status, 'Save AI Provider')}
        </button>
      </div>
      {helpOpen && help ? (
        <ProviderKeyHelp
          initial={provider}
          tabs={initial.providers.filter((entry) => !entry.local)}
          onClose={() => {
            setHelpOpen(false);
            helpPill.current?.focus();
          }}
        />
      ) : null}
      {notice && noticeProvider ? (
        <LocalModelNotice
          confirmLabel={notice.confirm ? `Use ${localServerName(noticeProvider.label)}` : undefined}
          label={noticeProvider.label}
          onCancel={() => setNotice(null)}
          onConfirm={() => {
            setNotice(null);
            switchTo(notice.provider);
          }}
        />
      ) : null}
    </div>
  );
}

function lookedUpText(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return formatDateTime(date.toISOString());
}

/** Each model's price per million tokens and what a typical game review would cost. */
function ModelPriceTable({
  provider,
  selected,
  defaultModel,
  listed,
  prices,
}: {
  provider: DeckAiProviderSettings | undefined;
  selected: string;
  defaultModel: string;
  listed: string[];
  prices: AiPrices | null;
}) {
  const [showAll, setShowAll] = useState(false);
  const table = useRef<HTMLTableElement>(null);
  const chosen = selected || defaultModel;
  const ids = provider ? modelsByCost([chosen, defaultModel, ...listed], prices, provider.key, chosen) : [];
  // As many rows as end the card where the feature cards beside it end.
  const fit = useFillRows(table, { min: PRICE_ROWS, max: ids.length, off: showAll || !provider });
  if (!provider) return null;
  const shown = showAll ? ids : ids.slice(0, fit.rows);
  const stretch = showAll ? 0 : fit.stretch;
  const rest = showAll ? 0 : fit.rest;
  const typical = prices?.typical;
  const typicalTokens = typical ? typical.input_tokens + typical.expected_output : null;
  const chosenPrice = priceOf(prices, provider.key, chosen);
  const freeTier = FREE_TIER_PROVIDERS.has(provider.key);
  const name = shortLabel(provider.label);
  const pricingLink = provider.models_url ? (
    <a href={provider.models_url} rel="noreferrer" target="_blank">
      {name}&apos;s prices ↗
    </a>
  ) : null;
  const when = lookedUpText(prices?.looked_up);
  const fromXai = ids.some((id) => priceOf(prices, provider.key, id)?.source === 'xai');

  return (
    <div className="settings-ai-prices" data-setting="Model prices" data-keywords="cost estimates">
      <div className="settings-ai-price-scroll" style={rest ? { marginBottom: rest } : undefined}>
        <table
          ref={table}
          className="settings-ai-price-table"
          data-rest={rest}
          data-stretch={stretch}
          style={
            stretch
              ? ({ '--price-row-above': `${Math.floor(stretch / 2)}px`, '--price-row-below': `${Math.ceil(stretch / 2)}px` } as CSSProperties)
              : undefined
          }
        >
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Price per million tokens (in / out)</th>
              <th scope="col">A typical game review</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((id) => {
              const price = priceOf(prices, provider.key, id);
              return (
                <tr key={id} className={id === chosen ? 'settings-ai-price-chosen' : undefined}>
                  <th scope="row">
                    <span className="settings-ai-model-id">{id}</span>
                    {id === defaultModel ? <span className="settings-ai-model-tag">default</span> : null}
                  </th>
                  <td>
                    {price ? (
                      `${formatPerMillion(price.input)} / ${formatPerMillion(price.output)}`
                    ) : (
                      <span className="settings-ai-no-price">
                        {prices?.running ? 'looking up…' : when ? 'no price found' : 'not looked up yet'}
                      </span>
                    )}
                  </td>
                  <td>
                    {price && price.typical_usd != null ? (
                      formatCost(price.typical_usd, { atMost: price.typical_at_most_usd })
                    ) : (
                      <span className="settings-ai-no-price">
                        {typicalTokens ? `about ${typicalTokens.toLocaleString()} tokens` : 'tokens only'}
                        {pricingLink ? <> · {pricingLink}</> : null}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {ids.length > shown.length || showAll ? (
        <button className="settings-inline-link" type="button" onClick={() => setShowAll((current) => !current)}>
          {showAll ? 'Show fewer models' : `Show all ${ids.length} models`}
        </button>
      ) : null}
      <p className="settings-hint settings-ai-price-note">
        Prices from models.dev&apos;s public list (LiteLLM&apos;s list when a model is missing there
        {fromXai ? `; xAI's own model list for Grok` : ''}), looked up when you pick a model
        {when ? `; last looked up ${when}` : ''}.
        {typical
          ? ` A typical review uses about ${typical.input_tokens.toLocaleString()} input tokens and ${typical.expected_output.toLocaleString()} visible answer tokens.`
          : ''}
        {chosenPrice?.calibrated ? ` For ${chosen} it is measured from your own game reviews.` : ''}
        {chosenPrice?.counts_reasoning
          ? ` The estimate for ${chosen} includes thinking tokens, which ${name} bills as output.`
          : ''}
        {freeTier ? ` ${FREE_TIER_TEXT}.` : ''} Your provider&apos;s bill is what counts.
      </p>
    </div>
  );
}

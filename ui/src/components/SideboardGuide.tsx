import type { CSSProperties, ReactNode } from 'react';
import { useEffect, useEffectEvent, useId, useMemo, useState } from 'react';
import { MatchupNotFoundError, snapshotQueryString, type AiSideboardReply, type AiSideboardReview, type SnapshotFilters } from '../api';
import { SuggestButton, SuggestCostLine, SuggestedPlan, WhatIsSent } from '../ai/SuggestedPlan';
import { draftFromSuggestion, planFromSuggestion } from '../ai/sideboardSuggestion';
import { useSideboardSuggestion, type SideboardSuggestion } from '../ai/useSideboardSuggestion';
import { formatDate } from '../format';
import type { CardManaInfo } from '../manaCosts';
import { rateOf } from '../matchups';
import { cellTint } from '../opponentGrid';
import {
  fetchSideboardEvidence,
  fetchSideboardPlans,
  removeSideboardPlan,
  saveSideboardPlan,
  SideboardUnavailableError,
  type DecklistLine,
  type PlanLine,
  type PlanSave,
  type SideboardEvidence,
  type SideboardPlan,
  type SwapRow,
  type WinLossCount,
} from '../sideboardApi';
import {
  addLine,
  countLine,
  inferredNote,
  countText,
  defaultDeck,
  draftOf,
  evidenceHint,
  frontFace,
  lastMatchDraft,
  lastMatchSentence,
  ledgerSubtitle,
  listChanged,
  madeText,
  mainDeckChips,
  maxCopies,
  misfits,
  pickerDecks,
  planFor,
  removeLine,
  stepLine,
  type Direction,
  type PlanDraft,
} from '../sideboardGuide';
import { CardLink } from './CardLink';
import { ColorPips } from './ColorPips';
import { ManaCost } from './ManaCost';
import { RateCell } from './RateCell';
import { SavedPlanNote } from './SavedPlanNote';
import { SortableTable, type Column } from './SortableTable';

export interface SideboardGuideProps {
  /** The exact name, or the group's name with `group`. */
  opponentDeck: string;
  group: boolean;
  /** The page's filters; `deck` is the deck the tab shows. */
  filters: SnapshotFilters;
  /** The picker: writes the page's `deck=` filter. */
  onDeckChange: (deck: string) => void;
}

interface Loaded {
  evidence: SideboardEvidence;
  /** False without the plan table (or plan endpoints). */
  ready: boolean;
  plans: SideboardPlan[];
  deck: string | null;
}

type State =
  | { status: 'loading' }
  | { status: 'loaded'; data: Loaded }
  | { status: 'missing' }
  | { status: 'unavailable' }
  | { status: 'error'; message: string };

const NOT_READY_TEXT = 'Open the tracker once to save plans here.';

/** Deck colours from the list's casting costs, as the overlay's header reads them. */
function deckColors(lines: readonly DecklistLine[]): string {
  const letters = new Set<string>();
  for (const line of lines) {
    for (const symbol of line.mana_cost?.matchAll(/\{([WUBRG])(?:\/([WUBRG]))?\}/g) ?? []) {
      letters.add(symbol[1]);
      if (symbol[2]) letters.add(symbol[2]);
    }
  }
  return ['W', 'U', 'B', 'R', 'G'].filter((letter) => letters.has(letter)).join('');
}

function tintStyle(record: WinLossCount): { className: string; style?: CSSProperties } {
  const tint = cellTint({ ...record, games: record.wins + record.losses });
  if (tint.tone === 'none') return { className: '' };
  return { className: ` tint-${tint.tone}`, style: { '--tint-strength': String(tint.strength) } as CSSProperties };
}

/** A card's printed cost in the dashboard's mana symbols; nothing for a land or an unknown cost. */
function Cost({ cost }: { cost: string | null | undefined }) {
  if (!cost) return null;
  const info: CardManaInfo = { mana_cost: cost, cmc: 0 };
  return <ManaCost info={info} />;
}

function costOf(name: string, evidence: SideboardEvidence): string | null {
  const line =
    evidence.decklist.main.find((card) => card.name === name) ??
    evidence.decklist.sideboard.find((card) => card.name === name) ??
    evidence.swaps.find((card) => card.name === name);
  return line?.mana_cost ?? null;
}

// --- record split ------------------------------------------------------------

function SplitCell({ record, total }: { record: WinLossCount; total?: boolean }) {
  if (record.wins + record.losses === 0) {
    return (
      <div className={`sbg-cell sbg-cell-empty${total ? ' sbg-cell-total' : ''}`}>
        <span aria-hidden="true">—</span>
        <span className="visually-hidden">No games</span>
      </div>
    );
  }
  const tint = tintStyle(record);
  return (
    <div className={`sbg-cell${tint.className}${total ? ' sbg-cell-total' : ''}`} style={tint.style}>
      <span className="sbg-cell-rate">
        <RateCell rate={rateOf(record.wins, record.losses)} />
      </span>
      <span className="sbg-cell-record">
        {record.wins}–{record.losses}
      </span>
    </div>
  );
}

function StripCell({ label, record }: { label: string; record: WinLossCount }) {
  const decided = record.wins + record.losses;
  const tint = decided ? tintStyle(record) : { className: ' sbg-strip-empty' };
  return (
    <div className={`sbg-strip-cell${tint.className}`} style={tint.style}>
      <span className="sbg-strip-label">{label}</span>
      <span className="sbg-strip-value">{decided ? `${record.wins}–${record.losses}` : '—'}</span>
    </div>
  );
}

function RecordSplit({ evidence }: { evidence: SideboardEvidence }) {
  const headingId = useId();
  const { record } = evidence;
  const matches = evidence.bo3_matches;
  return (
    <section className="sbg-box sbg-record" aria-labelledby={headingId}>
      <h3 id={headingId} className="sbg-box-title">
        Best-of-3 record
        <span className="sbg-box-sub">
          {matches} finished {matches === 1 ? 'match' : 'matches'}
        </span>
      </h3>
      <div className="sbg-split" role="table" aria-label="Best-of-3 record before and after boarding">
        <span role="columnheader" />
        <span role="columnheader" className="sbg-split-head sbg-play">
          On the play
        </span>
        <span role="columnheader" className="sbg-split-head sbg-draw">
          On the draw
        </span>
        <span role="columnheader" className="sbg-split-head">
          All
        </span>
        <span role="rowheader" className="sbg-split-row">
          Game 1<small>before boarding</small>
        </span>
        <SplitCell record={record.game1.play} />
        <SplitCell record={record.game1.draw} />
        <SplitCell record={record.game1.all} total />
        <span role="rowheader" className="sbg-split-row">
          Games 2–3<small>after boarding</small>
        </span>
        <SplitCell record={record.post.play} />
        <SplitCell record={record.post.draw} />
        <SplitCell record={record.post.all} total />
      </div>
      <div className="sbg-strip">
        <StripCell label="Game 2" record={record.game2} />
        <StripCell label="Game 3" record={record.game3} />
        <StripCell label="Matches" record={record.matches} />
      </div>
      <p className="sbg-hint">
        Brackets: fewer than 5 games.
        {evidence.left_out > 0
          ? ` ${evidence.left_out} unfinished ${evidence.left_out === 1 ? 'match' : 'matches'} left out.`
          : ''}
        {inferredNote(evidence.inferred_matches ?? 0)}
      </p>
    </section>
  );
}

// --- what you boarded --------------------------------------------------------

interface LedgerRow {
  key: string;
  name: string;
  direction: Direction;
  type: string | null;
  mana_cost: string | null;
  signed: number;
  copies: number;
  games: number;
  wins: number;
  losses: number;
  inPlan: boolean;
}

function SwapBar({ row, most }: { row: LedgerRow; most: number }) {
  const width = `${(100 * row.copies) / Math.max(1, most)}%`;
  return (
    <span className="sbg-swap">
      <span className="sbg-swap-bar" aria-hidden="true">
        <span className="sbg-swap-out">{row.direction === 'out' ? <span style={{ width }} /> : null}</span>
        <span className="sbg-swap-in">{row.direction === 'in' ? <span style={{ width }} /> : null}</span>
      </span>
      <span className={`sbg-swap-count sbg-${row.direction}`}>
        {row.direction === 'in' ? '+' : '−'}
        {row.copies}
      </span>
    </span>
  );
}

function Ledger({
  evidence,
  plan,
  canAdd,
  onAdd,
}: {
  evidence: SideboardEvidence;
  plan: SideboardPlan | null;
  canAdd: boolean;
  onAdd: (row: LedgerRow) => void;
}) {
  const headingId = useId();
  const planned = useMemo(
    () =>
      new Set([
        ...(plan?.cards_in ?? []).map((line) => `in|${line.name.toLowerCase()}`),
        ...(plan?.cards_out ?? []).map((line) => `out|${line.name.toLowerCase()}`),
      ]),
    [plan],
  );
  const rows = useMemo(
    () =>
      evidence.swaps.map(
        (swap: SwapRow): LedgerRow => ({
          key: `${swap.direction}|${swap.name}`,
          name: swap.name,
          direction: swap.direction,
          type: swap.type,
          mana_cost: swap.mana_cost ?? null,
          signed: swap.direction === 'in' ? swap.copies : -swap.copies,
          copies: swap.copies,
          games: swap.games,
          wins: swap.wins,
          losses: swap.losses,
          inPlan: planned.has(`${swap.direction}|${swap.name.toLowerCase()}`),
        }),
      ),
    [evidence.swaps, planned],
  );
  const most = Math.max(1, ...rows.map((row) => row.copies));
  const post = evidence.post_games;
  const columns: Column<LedgerRow>[] = [
    {
      key: 'name',
      header: 'Card',
      render: (row) => (
        <span className="sbg-card">
          <CardLink cardName={row.name} />
          <Cost cost={row.mana_cost} />
          {row.type ? <span className="sbg-card-type">{row.type}</span> : null}
        </span>
      ),
    },
    { key: 'signed', header: 'Swap', render: (row) => <SwapBar row={row} most={most} /> },
    {
      key: 'games',
      header: 'Made in',
      numeric: true,
      render: (row) => `${row.games} of ${post} ${post === 1 ? 'game' : 'games'}`,
    },
    {
      key: 'wins',
      header: 'Record with it',
      numeric: true,
      sortValue: (row) => (row.wins + row.losses ? row.wins / (row.wins + row.losses) : -1),
      render: (row) => {
        const tint = tintStyle(row);
        return (
          <span className={`sbg-rec-chip${tint.className}`} style={tint.style}>
            {row.wins}–{row.losses}
          </span>
        );
      },
    },
    {
      key: 'inPlan',
      header: 'Plan',
      sortValue: (row) => (row.inPlan ? 1 : 0),
      render: (row) =>
        row.inPlan ? (
          <span className="sbg-in-plan">✓ In plan</span>
        ) : (
          <button type="button" className="btn-small sbg-add" disabled={!canAdd} onClick={() => onAdd(row)}>
            + Add
          </button>
        ),
    },
  ];
  return (
    <section className="sbg-box sbg-ledger" aria-labelledby={headingId}>
      <h3 id={headingId} className="sbg-box-title">
        What you boarded
        {post > 0 ? <span className="sbg-box-sub">{ledgerSubtitle(post)}</span> : null}
      </h3>
      {post === 0 ? (
        <p className="sbg-empty">No games after sideboarding yet. Your swaps show here after your next game 2.</p>
      ) : rows.length === 0 ? (
        <p className="sbg-empty">You played the same 60 after sideboarding: nothing changed between games.</p>
      ) : (
        <SortableTable
          caption="What you boarded against this opponent deck"
          columns={columns}
          getRowKey={(row) => row.key}
          initialSort={{ key: 'games', direction: 'desc' }}
          pageSize={12}
          rows={rows}
        />
      )}
    </section>
  );
}

// --- the plan card -----------------------------------------------------------

function PlanRows({
  direction,
  lines,
  evidence,
  marks,
}: {
  direction: Direction;
  lines: readonly PlanLine[];
  evidence: SideboardEvidence;
  marks: Map<string, string>;
}) {
  if (lines.length === 0) {
    return <p className="sbg-plan-none">{direction === 'in' ? 'Nothing in' : 'Nothing out'}</p>;
  }
  return (
    <ul className="sbg-plan-lines">
      {lines.map((line) => {
        const made = madeText(evidence.swaps, direction, line.name, evidence.post_games);
        const mark = marks.get(`${direction}|${line.name}`);
        return (
          <li key={line.name} className={`sbg-plan-row${mark ? ' sbg-misfit' : ''}`}>
            <span className="sbg-plan-q">
              {direction === 'in' ? '+' : '−'}
              {line.quantity}
            </span>
            <span className="sbg-plan-name">
              <CardLink cardName={line.name} />
              <Cost cost={costOf(line.name, evidence)} />
              {mark ? <span className="sbg-misfit-note">{mark}</span> : null}
            </span>
            {made ? <span className="sbg-plan-made">{made}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

function PlanColumns({
  draft,
  evidence,
  renderRows,
}: {
  draft: Pick<PlanDraft, 'in' | 'out'>;
  evidence: SideboardEvidence;
  renderRows: (direction: Direction) => ReactNode;
}) {
  const added = draft.in.reduce((sum, line) => sum + line.quantity, 0);
  const removed = draft.out.reduce((sum, line) => sum + line.quantity, 0);
  const made = evidence.post_games > 0;
  return (
    <div className="sbg-plan-cols">
      <div className="sbg-plan-col sbg-plan-in">
        <h4>
          In <span className="sbg-plan-n">+{added}</span>
          {made ? <span className="sbg-plan-gh">games done</span> : null}
        </h4>
        {renderRows('in')}
      </div>
      <div className="sbg-plan-col sbg-plan-out">
        <h4>
          Out <span className="sbg-plan-n">−{removed}</span>
          {made ? <span className="sbg-plan-gh">games done</span> : null}
        </h4>
        {renderRows('out')}
      </div>
    </div>
  );
}

function Chip({ line, used, onAdd }: { line: DecklistLine; used: boolean; onAdd: () => void }) {
  return (
    <button type="button" className={`sbg-chip${used ? ' sbg-chip-used' : ''}`} onClick={onAdd} aria-pressed={used}>
      <span className="sbg-chip-q">{line.quantity}×</span>
      {frontFace(line.name)}
      <Cost cost={line.mana_cost} />
    </button>
  );
}

function PlanEditor({
  evidence,
  deck,
  plan,
  draft,
  setDraft,
  saving,
  error,
  onSave,
  onCancel,
  onRemove,
}: {
  evidence: SideboardEvidence;
  deck: string;
  plan: SideboardPlan | null;
  draft: PlanDraft;
  setDraft: (draft: PlanDraft) => void;
  saving: boolean;
  error: string | null;
  onSave: () => void;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const noteId = useId();
  const list = evidence.decklist;
  const hasList = list.main.length > 0;
  const count = countLine(list.main_count, draft.in, draft.out);
  const usedIn = new Set(draft.in.map((line) => line.name));
  const usedOut = new Set(draft.out.map((line) => line.name));
  return (
    <>
      <div className="sbg-plan-head">
        <h3>Your plan</h3>
        <span className="badge badge-small badge-accent">editing</span>
        <span className="sbg-spacer" />
        {hasList ? <span className={`sbg-count${count.short ? ' sbg-count-short' : ''}`}>{countText(count)}</span> : null}
      </div>
      <PlanColumns
        draft={draft}
        evidence={evidence}
        renderRows={(direction) =>
          draft[direction].length === 0 ? (
            <p className="sbg-plan-none">{direction === 'in' ? 'Nothing in' : 'Nothing out'}</p>
          ) : (
            <ul className="sbg-plan-lines">
              {draft[direction].map((line) => (
                <li key={line.name} className="sbg-plan-row sbg-plan-edit">
                  <span className="sbg-stepper">
                    <button
                      type="button"
                      aria-label={`One fewer ${line.name}`}
                      onClick={() => setDraft(stepLine(draft, direction, line.name, -1, maxCopies(list, direction, line)))}
                    >
                      −
                    </button>
                    <b>{line.quantity}</b>
                    <button
                      type="button"
                      aria-label={`One more ${line.name}`}
                      onClick={() => setDraft(stepLine(draft, direction, line.name, 1, maxCopies(list, direction, line)))}
                    >
                      +
                    </button>
                  </span>
                  <span className="sbg-plan-name">
                    <CardLink cardName={line.name} />
                    <Cost cost={costOf(line.name, evidence)} />
                  </span>
                  <button
                    type="button"
                    className="sbg-remove-line"
                    aria-label={`Remove ${line.name}`}
                    onClick={() => setDraft(removeLine(draft, direction, line.name))}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )
        }
      />
      {hasList ? (
        <div className="sbg-pickers">
          <div className="sbg-picker">
            <div className="sbg-picker-head">Your sideboard</div>
            <div className="sbg-chips">
              {list.sideboard.length === 0 ? <span className="sbg-hint">No sideboard in your newest list.</span> : null}
              {list.sideboard.map((line) => (
                <Chip
                  key={line.name}
                  line={line}
                  used={usedIn.has(line.name)}
                  onAdd={() => setDraft(addLine(draft, 'in', line.name, 1, line.arena_id))}
                />
              ))}
            </div>
          </div>
          <div className="sbg-picker">
            <div className="sbg-picker-head">Main deck</div>
            <div className="sbg-chips">
              {mainDeckChips(list).map((line) => (
                <Chip
                  key={line.name}
                  line={line}
                  used={usedOut.has(line.name)}
                  onAdd={() => setDraft(addLine(draft, 'out', line.name, 1, line.arena_id))}
                />
              ))}
            </div>
          </div>
        </div>
      ) : (
        <p className="sbg-hint sbg-no-list">
          No decklist recorded for {deck} yet. Play a game with it and the tracker saves the list.
        </p>
      )}
      <label className="visually-hidden" htmlFor={noteId}>
        A note for between games
      </label>
      <textarea
        id={noteId}
        className="sbg-note-edit"
        maxLength={2000}
        placeholder="A note for between games (play/draw differences, what to watch for)"
        value={draft.note}
        onChange={(event) => setDraft({ ...draft, note: event.target.value })}
      />
      {error ? (
        <p className="sbg-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="sbg-plan-foot">
        <button type="button" className="sbg-btn sbg-btn-primary" disabled={saving} onClick={onSave}>
          {saving ? 'Saving…' : 'Save plan'}
        </button>
        <button type="button" className="sbg-btn sbg-btn-ghost" disabled={saving} onClick={onCancel}>
          Cancel
        </button>
        <span className="sbg-spacer" />
        {plan ? (
          confirming ? (
            <span className="sbg-confirm" role="group" aria-label="Remove this plan?">
              Remove this plan?
              <button type="button" className="sbg-btn sbg-btn-danger" disabled={saving} onClick={onRemove}>
                Remove
              </button>
              <button type="button" className="sbg-btn sbg-btn-ghost" onClick={() => setConfirming(false)}>
                Keep
              </button>
            </span>
          ) : (
            <button type="button" className="sbg-btn sbg-btn-ghost sbg-btn-remove" onClick={() => setConfirming(true)}>
              Remove plan
            </button>
          )
        ) : null}
      </div>
    </>
  );
}

function PlanCard({
  data,
  plan,
  ownerLine,
  ai,
  editing,
  draft,
  setDraft,
  saving,
  error,
  onStart,
  onSave,
  onCancel,
  onRemove,
}: {
  data: Loaded;
  plan: SideboardPlan | null;
  ownerLine: string | null;
  /** The AI suggestion's button and cost line, while Settings → AI and Sideboard plan are on. */
  ai: SideboardSuggestion | null;
  editing: boolean;
  draft: PlanDraft;
  setDraft: (draft: PlanDraft) => void;
  saving: boolean;
  error: string | null;
  onStart: (draft: PlanDraft) => void;
  onSave: () => void;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const { evidence, deck } = data;
  const opponent = evidence.opponent_deck;
  const marks = useMemo(
    () => (plan ? misfits(plan.cards_in, plan.cards_out, evidence.decklist) : new Map<string, string>()),
    [plan, evidence.decklist],
  );
  let body;
  if (editing && deck) {
    body = (
      <PlanEditor
        evidence={evidence}
        deck={deck}
        plan={plan}
        draft={draft}
        setDraft={setDraft}
        saving={saving}
        error={error}
        onSave={onSave}
        onCancel={onCancel}
        onRemove={onRemove}
      />
    );
  } else if (!plan) {
    const fromLast = lastMatchDraft(evidence);
    const sentence = lastMatchSentence(evidence);
    body = (
      <>
        <div className="sbg-plan-head">
          <h3>Your plan</h3>
          <span className="badge badge-small">not saved</span>
        </div>
        <div className="sbg-plan-empty">
          <p>
            No plan for {deck} against {opponent} yet.
          </p>
          {data.ready ? (
            <div className="sbg-plan-actions">
              {fromLast ? (
                <button type="button" className="sbg-btn sbg-btn-primary" onClick={() => onStart(fromLast)}>
                  Start from your last match
                </button>
              ) : null}
              <button
                type="button"
                className={`sbg-btn${fromLast ? '' : ' sbg-btn-primary'}`}
                onClick={() => onStart({ in: [], out: [], note: '' })}
              >
                Start empty
              </button>
              {ai ? <SuggestButton ai={ai} label="Suggest a plan" /> : null}
            </div>
          ) : (
            <p className="sbg-hint">{NOT_READY_TEXT}</p>
          )}
          {sentence ? <p className="sbg-hint">{sentence}</p> : null}
          {ai && data.ready ? <SuggestCostLine ai={ai} /> : null}
        </div>
      </>
    );
  } else {
    const count = countLine(plan.base_main_count ?? evidence.decklist.main_count, plan.cards_in, plan.cards_out);
    body = (
      <>
        <div className="sbg-plan-head">
          <h3>Your plan</h3>
          {plan.updated_at ? <span className="badge badge-small badge-win">saved {formatDate(plan.updated_at)}</span> : null}
          <span className="sbg-spacer" />
          {count.base > 0 ? (
            <span className={`sbg-count${count.short ? ' sbg-count-short' : ''}`} title={countText(count)}>
              <b>{count.total} cards</b> after swaps
            </span>
          ) : null}
          {ai && data.ready ? <SuggestButton ai={ai} label="Suggest changes" small /> : null}
          <button
            type="button"
            className="sbg-btn sbg-btn-small"
            disabled={!data.ready}
            title={data.ready ? undefined : NOT_READY_TEXT}
            onClick={() => onStart(draftOf(plan))}
          >
            Edit plan
          </button>
        </div>
        <PlanColumns
          draft={{ in: plan.cards_in, out: plan.cards_out }}
          evidence={evidence}
          renderRows={(direction) => (
            <PlanRows
              direction={direction}
              lines={direction === 'in' ? plan.cards_in : plan.cards_out}
              evidence={evidence}
              marks={marks}
            />
          )}
        />
        {plan.note ? <SavedPlanNote key={plan.note} plan={plan} /> : null}
        {listChanged(plan, evidence.decklist) ? (
          <p className="sbg-hint sbg-changed">Your list changed after you saved this plan.</p>
        ) : null}
        {!data.ready ? <p className="sbg-hint">{NOT_READY_TEXT}</p> : null}
        {ai && data.ready ? <SuggestCostLine ai={ai} /> : null}
      </>
    );
  }
  return (
    <section className="sbg-box sbg-plan" aria-label="Your plan">
      {body}
      {ownerLine ? <p className="sbg-owner">{ownerLine}</p> : null}
    </section>
  );
}

// --- the tab -----------------------------------------------------------------

/**
 * The matchup page's Sideboard guide: your saved plan for one of your decks
 * against this opponent deck's group, the Best-of-3 record split before and
 * after boarding, and what you actually boarded in finished matches.
 */
export function SideboardGuide({ opponentDeck, group, filters, onDeckChange }: SideboardGuideProps) {
  const filtersKey = snapshotQueryString(filters);
  const requestKey = `${group ? 'group' : 'name'}\u0000${opponentDeck}\u0000${filtersKey}`;
  // Answers are kept with the request they answer: a newer request reads as loading.
  const [answer, setAnswer] = useState<{ key: string; state: State } | null>(null);
  const state: State = answer && answer.key === requestKey ? answer.state : { status: 'loading' };
  const setState = (next: State) => setAnswer({ key: requestKey, state: next });
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const editing = editingKey === requestKey;
  const setEditing = (on: boolean) => setEditingKey(on ? requestKey : null);
  const [draft, setDraft] = useState<PlanDraft>({ in: [], out: [], note: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pickerId = useId();
  const load = useEffectEvent(async (signal: AbortSignal): Promise<Loaded> => {
    const target = group ? { group: opponentDeck } : opponentDeck;
    let evidence = await fetchSideboardEvidence(target, filters, filters.deck ?? null, signal);
    const plansRead = await fetchSideboardPlans(evidence.plan_group, signal).catch((reason: unknown) => {
      if (signal.aborted) throw reason;
      return { ready: false, plans: [] as SideboardPlan[] };
    });
    const deck = filters.deck ?? defaultDeck(evidence.decks, plansRead.plans);
    if (deck && deck !== evidence.deck) {
      evidence = await fetchSideboardEvidence(target, filters, deck, signal);
    }
    return { evidence, ready: plansRead.ready, plans: plansRead.plans, deck };
  });

  const loaded = state.status === 'loaded' ? state.data : null;
  const aiDeck = loaded?.deck ?? null;
  const plan = loaded && aiDeck ? planFor(loaded.plans, aiDeck, loaded.evidence.deck_id) : null;
  const ai = useSideboardSuggestion(
    aiDeck ? (group ? { deck: aiDeck, group: opponentDeck } : { deck: aiDeck, opponent_deck: opponentDeck }) : null,
    loaded?.evidence.plan_group ?? null,
    plan,
  );
  const [using, setUsing] = useState(false);
  const [useError, setUseError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const settle = (next: State) => setAnswer({ key: requestKey, state: next });
    load(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) settle({ status: 'loaded', data });
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof MatchupNotFoundError) settle({ status: 'missing' });
        else if (reason instanceof SideboardUnavailableError) settle({ status: 'unavailable' });
        else settle({ status: 'error', message: reason instanceof Error ? reason.message : 'Dashboard API failed' });
      },
    );
    return () => controller.abort();
  }, [requestKey]);

  if (state.status === 'loading') {
    return (
      <p className="matchup-focus-status" role="status">
        Loading…
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <p className="matchup-focus-status matchup-focus-error" role="alert">
        {state.message}
      </p>
    );
  }
  if (state.status === 'unavailable') {
    return <p className="empty-state">This tracker has no Sideboard guide yet. Update it to plan your sideboarding here.</p>;
  }
  if (state.status === 'missing') {
    return <p className="empty-state">No constructed games against {opponentDeck} in view.</p>;
  }
  const data = state.data;
  const { evidence, deck } = data;
  const decks = pickerDecks(evidence.decks, data.plans);
  if (!deck || decks.length === 0) {
    return <p className="empty-state">Play a constructed game against {opponentDeck} and your decks show here.</p>;
  }
  const several = evidence.names.length > 1;
  // Plans are keyed by group: say so wherever the page is not just that group's one name.
  const sameName = !several && evidence.names[0]?.toLowerCase() === evidence.plan_group.toLowerCase();
  const ownerLine = (!group || several) && !sameName ? `Plan for every ${evidence.plan_group} deck` : null;
  const noBo3 = evidence.bo3_matches === 0 && evidence.left_out === 0;
  // Settings → AI and Sideboard plan on, and a list with a sideboard to suggest from.
  const aiOn = ai.enabled && evidence.decklist.sideboard.length > 0;
  // The Suggested plan card sits beside the evidence while it has something to show.
  const aiCard = aiOn && Boolean(ai.job || ai.shown || ai.failure);

  function start(next: PlanDraft) {
    setDraft(next);
    setError(null);
    setEditing(true);
  }

  function keepSaved(saved: SideboardPlan) {
    // Saved swaps affect the estimate even when the note stays private.
    ai.refresh?.();
    setState({
      status: 'loaded',
      data: { ...data, plans: [saved, ...data.plans.filter((entry) => entry !== plan && entry.own_deck !== saved.own_deck)] },
    });
  }

  async function save() {
    if (!deck) return;
    setSaving(true);
    setError(null);
    try {
      const body: PlanSave = {
        deck,
        deck_id: evidence.deck_id,
        opponent: evidence.plan_group,
        kind: 'group',
        side: 'any',
        note: draft.note,
        base_main_count: evidence.decklist.main_count || null,
        decklist_digest: evidence.decklist.digest,
        cards_in: draft.in,
        cards_out: draft.out,
      };
      keepSaved(await saveSideboardPlan(body));
      setEditing(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Saving failed');
    } finally {
      setSaving(false);
    }
  }

  // "Use as my plan": the suggestion saved through the plans route, on this click only.
  async function applySuggestion(review: AiSideboardReview, reply: AiSideboardReply) {
    if (!deck) return;
    setUsing(true);
    setUseError(null);
    try {
      const body = planFromSuggestion(reply, evidence.decklist, {
        deck,
        deckId: evidence.deck_id,
        opponent: evidence.plan_group,
        createdAt: review.created_at,
        earlierNote: plan?.note ?? null,
      });
      keepSaved(await saveSideboardPlan({...body,check_suggestion:true}));
      setEditing(false);
    } catch (reason) {
      setUseError(reason instanceof Error ? reason.message : 'Saving failed');
    } finally {
      setUsing(false);
    }
  }

  function editSuggestion(review: AiSideboardReview, reply: AiSideboardReply) {
    start(draftFromSuggestion(reply, evidence.decklist, review.created_at, plan?.note ?? null));
  }

  async function remove() {
    if (!plan) return;
    setSaving(true);
    setError(null);
    try {
      await removeSideboardPlan(plan.own_deck, plan.opponent);
      ai.refresh?.();
      setState({ status: 'loaded', data: { ...data, plans: data.plans.filter((entry) => entry !== plan) } });
      setEditing(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Removing failed');
    } finally {
      setSaving(false);
    }
  }

  function addFromLedger(row: { name: string; direction: Direction; copies: number }) {
    const base = editing ? draft : draftOf(plan);
    start(addLine(base, row.direction, row.name, row.copies));
  }

  return (
    <div className="sideboard-guide">
      <div className="sbg-deckbar">
        <label className="sbg-deck-label" htmlFor={pickerId}>
          Your deck
        </label>
        <span className="sbg-deck-pick">
          <ColorPips colors={deckColors(evidence.decklist.main)} size={16} />
          <select id={pickerId} value={deck} onChange={(event) => onDeckChange(event.target.value)}>
            {decks.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </span>
        <span className="sbg-hint">{evidenceHint(evidence)}</span>
      </div>
      <div className={aiCard ? 'sbg-with-ai' : 'sbg-top'}>
        <PlanCard
          data={data}
          plan={plan}
          ownerLine={ownerLine}
          ai={aiOn ? ai : null}
          editing={editing}
          draft={draft}
          setDraft={setDraft}
          saving={saving}
          error={error}
          onStart={start}
          onSave={() => void save()}
          onCancel={() => {
            setEditing(false);
            setError(null);
          }}
          onRemove={() => void remove()}
        />
        {aiCard ? (
          <SuggestedPlan
            ai={ai}
            evidence={evidence}
            plan={plan}
            saving={using}
            useError={useError}
            onEdit={editSuggestion}
            onUse={(review, reply) => void applySuggestion(review, reply)}
          />
        ) : null}
        {noBo3 ? (
          <section className="sbg-box sbg-record sbg-record-empty">
            <p className="sbg-empty">
              No Best-of-3 games with {deck} against this deck in view.
            </p>
          </section>
        ) : (
          <RecordSplit evidence={evidence} />
        )}
        {aiCard && !noBo3 ? <Ledger evidence={evidence} plan={plan} canAdd={data.ready} onAdd={addFromLedger} /> : null}
      </div>
      {noBo3 || aiCard ? null : <Ledger evidence={evidence} plan={plan} canAdd={data.ready} onAdd={addFromLedger} />}
      {aiOn ? <WhatIsSent ai={ai} /> : null}
    </div>
  );
}

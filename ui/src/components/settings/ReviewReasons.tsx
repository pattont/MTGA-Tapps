import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Merge, Pencil, Plus, Trash2 } from 'lucide-react';
import { FeatureSwitch } from '../FeatureSwitch';
import {
  addReason,
  deleteReason,
  fetchReasonDetail,
  fetchReasonList,
  renameReason,
  ReviewWriteError,
  setReasonShown,
  undoDeleteReason,
  type ReasonDetail,
  type ReasonEntry,
  type ReasonList,
  type ReviewSide,
} from '../../review/reviewApi';
import { cleanOwnLabel } from '../../review/reviewModel';
import {
  deletedOn,
  deleteLines,
  filterCounts,
  filteredReasons,
  gamesOn,
  gamesText,
  hiddenOn,
  inColumns,
  listedOn,
  mergeQuestion,
  mergeTargets,
  sideFromHash,
  similarTo,
  type ReasonFilter,
} from '../../review/reasonSettings';

/** How long Undo stays on screen after a delete (the tracker keeps it a minute). */
export const UNDO_VISIBLE_MS = 10_000;

const SIDES: Array<{ value: ReviewSide; label: string }> = [
  { value: 'loss', label: 'Losses' },
  { value: 'win', label: 'Wins' },
];

const FILTERS: Array<{ value: ReasonFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'hidden', label: 'Hidden' },
  { value: 'tags', label: 'From your tags' },
  { value: 'similar', label: 'Look alike' },
];

/**
 * What a row has open under it: its rename box, the list to pick a reason to
 * merge into, a merge to confirm (`back`: where Cancel returns to), or a delete
 * to confirm.
 */
type Open =
  | { kind: 'rename'; label: string; text: string }
  | { kind: 'pick'; label: string; target: string }
  | { kind: 'merge'; label: string; text: string; target: string; losses: number; wins: number; back: 'rename' | 'pick' | 'row' }
  | { kind: 'delete'; label: string; side: ReviewSide; detail: ReasonDetail | null };

function message(reason: unknown, fallback: string): string {
  return reason instanceof Error && reason.message ? reason.message : fallback;
}

/**
 * Settings → Review reasons: every reason a loss or a win can be given, with
 * its games, a Shown switch for the side on screen, Rename and Delete, and a
 * box to add one. Each change is saved as it is made; the answer carries the
 * whole list, so the card never guesses.
 */
export function ReviewReasons({ onReasons }: {
  onReasons?: (reasons: ReasonEntry[] | null | undefined) => void;
}) {
  const id = useId().replace(/:/gu, '');
  const [list, setList] = useState<ReasonList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [side, setSide] = useState<ReviewSide>(() => sideFromHash(window.location.hash));
  const [filter, setFilter] = useState<ReasonFilter>('all');
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ token: string; label: string; games: number; side: ReviewSide } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [drafts, setDrafts] = useState({ loss: '', win: '' });
  const adding = drafts[side];
  const setAdding = (text: string) => setDrafts((current) => ({ ...current, [side]: text }));
  const undoTimer = useRef<number | null>(null);

  // The preview follows the same confirmed list after every edit, including Undo.
  useEffect(() => {
    onReasons?.(loadError || (list && !list.ready) ? null : list?.reasons);
  }, [list, loadError, onReasons]);

  useEffect(() => {
    const controller = new AbortController();
    fetchReasonList(controller.signal)
      .then(setList)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setLoadError(message(reason, 'The reasons could not be read.'));
      });
    return () => controller.abort();
  }, []);

  const clearUndo = useCallback(() => {
    if (undoTimer.current !== null) window.clearTimeout(undoTimer.current);
    undoTimer.current = null;
    setUndo(null);
  }, []);
  useEffect(() => clearUndo, [clearUndo]);

  /** One write at a time: its answer's list replaces the card's. */
  async function run<T extends { list: ReasonList }>(label: string, write: () => Promise<T>, failed: string): Promise<T | null> {
    setBusy(label);
    setError(null);
    setStatus(null);
    try {
      const answer = await write();
      setList(answer.list);
      return answer;
    } catch (reason: unknown) {
      setError(`${failed} ${message(reason, '')}`.trim());
      return null;
    } finally {
      setBusy(null);
    }
  }

  function changeSide(next: ReviewSide) {
    if (busy !== null || next === side) return;
    setSide(next);
    setStatus(null);
    setFilter('all');
    setOpen(null);
    setError(null);
  }

  async function saveRename(reason: ReasonEntry, text: string, merge: boolean) {
    const clean = cleanOwnLabel(text);
    if ('error' in clean) {
      setError(clean.error);
      return;
    }
    if (clean.label === reason.label) {
      setOpen(null);
      return;
    }
    setBusy(reason.label);
    setError(null);
    setStatus(null);
    try {
      const answer = await renameReason(reason.label, clean.label, side, merge);
      setList(answer.list);
      setOpen(null);
      setStatus(answer.merged ? `${reason.label} is now part of ${answer.renamed}.` : `Renamed to ${answer.renamed}.`);
    } catch (failure: unknown) {
      if (failure instanceof ReviewWriteError && failure.body.error_code === 'exists') {
        // Another reason has that name: ask before the two become one.
        setOpen({
          kind: 'merge',
          label: reason.label,
          text: clean.label,
          target: String(failure.body.target ?? clean.label),
          losses: Number(failure.body.losses ?? 0),
          wins: Number(failure.body.wins ?? 0),
          back: 'rename',
        });
      } else {
        setError(`${reason.label} was not renamed. ${message(failure, '')}`.trim());
      }
    } finally {
      setBusy(null);
    }
  }

  async function askDelete(reason: ReasonEntry) {
    setOpen({ kind: 'delete', label: reason.label, side, detail: null });
    setError(null);
    try {
      const detail = await fetchReasonDetail(reason.label, side);
      setOpen((current) => (current?.kind === 'delete' && current.side === side && current.label === reason.label ? { ...current, detail } : current));
    } catch (failure: unknown) {
      setOpen(null);
      setError(message(failure, `${reason.label} could not be read.`));
    }
  }

  async function confirmDelete(reason: ReasonEntry) {
    const answer = await run(reason.label, () => deleteReason(reason.label, side), `${reason.label} was not deleted.`);
    if (!answer) return;
    setOpen(null);
    clearUndo();
    setUndo({ side, token: answer.removed.undo, label: answer.removed.label, games: answer.removed.games });
    undoTimer.current = window.setTimeout(clearUndo, UNDO_VISIBLE_MS);
  }

  async function undoDelete() {
    if (!undo) return;
    const { token, label, side: deletedSide } = undo;
    clearUndo();
    const answer = await run(label, () => undoDeleteReason(token), `${label} was not put back.`);
    if (answer) setStatus(`${answer.restored.label} restored to ${deletedSide === 'win' ? 'wins' : 'losses'}.`);
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    const clean = cleanOwnLabel(adding);
    if ('error' in clean) {
      setError(clean.error);
      return;
    }
    const answer = await run(clean.label, () => addReason(clean.label, side), `${clean.label} was not added.`);
    if (!answer) return;
    setAdding('');
    setFilter('all');
    setStatus(
      answer.created
        ? `${answer.reason.label} added to ${many}.`
        : `${answer.reason.label} is on the list, shown on ${side === 'loss' ? 'losses' : 'wins'}.`,
    );
  }

  if (loadError) {
    return (
      <div className="reasons-settings">
        <p className="collection-export-status collection-export-fail" role="alert">
          {loadError}
        </p>
      </div>
    );
  }
  if (!list) {
    return (
      <div className="reasons-settings">
        <p className="settings-hint">Reading your reasons…</p>
      </div>
    );
  }
  if (!list.ready) {
    return (
      <div className="reasons-settings">
        <p className="settings-hint">
          Review reasons arrive after one tracker restart: it adds what the Review page stores to your database.
        </p>
      </div>
    );
  }

  const many = side === 'loss' ? 'losses' : 'wins';
  const one = side === 'loss' ? 'loss' : 'win';
  const counts = filterCounts(list.reasons, side);
  const shownFilter: ReasonFilter = counts[filter] === 0 ? 'all' : filter;
  const rows = filteredReasons(list.reasons, side, shownFilter);
  const top = Math.max(1, ...listedOn(list.reasons, side).map((reason) => gamesOn(reason, side)));
  const deleted = deletedOn(list.reasons, side);
  const locked = !list.editable;
  const ownCount = listedOn(list.reasons, side).filter((reason) => reason.own).length;
  const full = ownCount >= list.max_own;

  const groups = [
    { key: 'builtin', title: 'Built-in', note: '', rows: rows.filter((reason) => !reason.own) },
    {
      key: 'own',
      title: 'Yours',
      note: `Changes here affect only ${many}.`,
      rows: rows.filter((reason) => reason.own),
    },
  ].filter((group) => group.rows.length);

  const renderRow = (reason: ReasonEntry) => {
    const hidden = hiddenOn(reason, side);
    const games = gamesOn(reason, side);
    const mine = open?.label === reason.label ? open : null;
    const rowBusy = busy === reason.label;
    // A reason of yours whose name looks like another's: offered as a merge, never done for you.
    const alike = locked ? null : similarTo(reason, list.reasons, side);
    const askMerge = (target: string, back: 'pick' | 'row') => {
      setError(null);
      setOpen({ kind: 'merge', label: reason.label, text: target, target, losses: reason.losses, wins: reason.wins, back });
    };
    const classes = ['reason-row'];
    if (hidden) classes.push('reason-row-off');
    if (mine) classes.push('reason-row-open');
    if (mine?.kind === 'delete') classes.push('reason-row-deleting');
    return (
      <li key={reason.label} className={classes.join(' ')}>
        <div className="reason-row-line">
          <div className="reason-row-name">
            <span className={reason.own ? 'reason-name reason-name-own' : 'reason-name'}>{reason.label}</span>
            {reason.origin === 'tags' || reason.bo3_only || reason.suggested ? (
              <span className="reason-tags">
                {reason.origin === 'tags' ? <span className="reason-tag reason-tag-own">From your tags</span> : null}
                {reason.bo3_only ? <span className="reason-tag">Best-of-3 games</span> : null}
                {reason.suggested ? <span className="reason-tag">Tracker suggests it</span> : null}
              </span>
            ) : null}
          </div>
          <div className="reason-row-games" title={`On ${gamesText(games, side)}`}>
            <b>{games}</b>
            <span>{games === 1 ? one : many}</span>
            <i aria-hidden="true" className="reason-bar">
              <i style={{ width: `${Math.round((games / top) * 100)}%` }} />
            </i>
          </div>
          <FeatureSwitch
            busy={rowBusy}
            checked={!hidden}
            disabled={locked || busy !== null}
            label={`Show ${reason.label} on ${many}`}
            text={hidden ? 'Hidden' : 'Shown'}
            onChange={(next) =>
              void run(reason.label, () => setReasonShown(reason.label, side, next), `${reason.label} was not changed.`)
            }
          />
          <div className="reason-row-actions">
            <button
              aria-expanded={mine?.kind === 'rename' || mine?.kind === 'merge'}
              aria-label={`Rename ${reason.label}`}
              className="reason-icon-button"
              disabled={locked || busy !== null}
              title="Rename"
              type="button"
              onClick={() => {
                setError(null);
                setOpen(mine?.kind === 'rename' ? null : { kind: 'rename', label: reason.label, text: reason.label });
              }}
            >
              <Pencil aria-hidden="true" />
            </button>
            <button
              aria-expanded={mine?.kind === 'pick'}
              aria-label={`Merge ${reason.label} into another reason`}
              className="reason-icon-button"
              disabled={locked || busy !== null}
              title="Merge into another reason"
              type="button"
              onClick={() => {
                setError(null);
                setOpen(mine?.kind === 'pick' ? null : { kind: 'pick', label: reason.label, target: alike?.label ?? '' });
              }}
            >
              <Merge aria-hidden="true" />
            </button>
            <button
              aria-expanded={mine?.kind === 'delete'}
              aria-label={`Delete ${reason.label}`}
              className="reason-icon-button reason-icon-delete"
              disabled={locked || busy !== null}
              title="Delete"
              type="button"
              onClick={() => (mine?.kind === 'delete' ? setOpen(null) : void askDelete(reason))}
            >
              <Trash2 aria-hidden="true" />
            </button>
          </div>
        </div>

        {alike && !mine ? (
          <p className="reason-alike">
            <span>
              Similar to <b>{alike.label}</b>
            </span>
            <button
              className="review-link-button"
              disabled={busy !== null}
              type="button"
              onClick={() => askMerge(alike.label, 'row')}
            >
              Merge into {alike.label}
            </button>
          </p>
        ) : null}

        {mine?.kind === 'rename' ? (
          <form
            className="reason-panel"
            onSubmit={(event) => {
              event.preventDefault();
              void saveRename(reason, mine.text, false);
            }}
          >
            <label className="visually-hidden" htmlFor={`rename-${id}`}>
              New name for {reason.label}
            </label>
            <input
              // The box opens on a click of Rename: typing starts at once.
              autoFocus
              className="reason-input"
              disabled={rowBusy}
              id={`rename-${id}`}
              maxLength={list.max_label}
              value={mine.text}
              onChange={(event) => setOpen({ ...mine, text: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setOpen(null);
              }}
            />
            <button className="review-button review-button-primary" disabled={rowBusy} type="submit">
              {rowBusy ? 'Saving…' : 'Save'}
            </button>
            <button className="review-button review-button-ghost" type="button" onClick={() => setOpen(null)}>
              Cancel
            </button>
          </form>
        ) : null}

        {mine?.kind === 'pick' ? (
          <form
            className="reason-panel"
            onSubmit={(event) => {
              event.preventDefault();
              if (mine.target) askMerge(mine.target, 'pick');
            }}
          >
            <label className="reason-panel-label" htmlFor={`merge-${id}`}>
              Move its games to
            </label>
            <select
              // The list opens on a click of Merge: picking starts at once.
              autoFocus
              className="reason-select"
              id={`merge-${id}`}
              value={mine.target}
              onChange={(event) => setOpen({ ...mine, target: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setOpen(null);
              }}
            >
              <option value="">Pick a reason…</option>
              {alike ? (
                <optgroup label="Looks similar">
                  <option value={alike.label}>{alike.label}</option>
                </optgroup>
              ) : null}
              {(['Built-in', 'Yours'] as const).map((title) => {
                const options = mergeTargets(reason, list.reasons, side).filter(
                  (other) => other.own === (title === 'Yours') && other !== alike,
                );
                return options.length ? (
                  <optgroup key={title} label={title}>
                    {options.map((other) => (
                      <option key={other.label} value={other.label}>
                        {other.label}
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
            <button className="review-button review-button-primary" disabled={!mine.target} type="submit">
              Merge…
            </button>
            <button className="review-button review-button-ghost" type="button" onClick={() => setOpen(null)}>
              Cancel
            </button>
          </form>
        ) : null}

        {mine?.kind === 'merge' ? (
          <div className="reason-panel reason-panel-ask" role="group" aria-label={`Merge ${reason.label} into ${mine.target}`}>
            <p>{mergeQuestion(reason.label, mine.target, mine.losses, mine.wins)}</p>
            <button
              className="review-button review-button-primary"
              disabled={rowBusy}
              type="button"
              onClick={() => void saveRename(reason, mine.text, true)}
            >
              {rowBusy ? 'Merging…' : `Merge into ${mine.target}`}
            </button>
            <button
              className="review-button review-button-ghost"
              type="button"
              onClick={() =>
                setOpen(
                  mine.back === 'rename'
                    ? { kind: 'rename', label: reason.label, text: mine.text }
                    : mine.back === 'pick'
                      ? { kind: 'pick', label: reason.label, target: mine.target }
                      : null,
                )
              }
            >
              Cancel
            </button>
          </div>
        ) : null}

        {mine?.kind === 'delete' ? (
          <div className="reason-panel reason-panel-ask" role="group" aria-label={`Delete ${reason.label}`}>
            {mine.detail ? (
              <p>{deleteLines(mine.detail).join(' ')}</p>
            ) : (
              <p className="reason-panel-wait">Counting its games…</p>
            )}
            <button
              className="review-button reason-delete-button"
              disabled={rowBusy || !mine.detail}
              type="button"
              onClick={() => void confirmDelete(reason)}
            >
              {rowBusy ? 'Deleting…' : `Delete ${reason.label}`}
            </button>
            <button className="review-button review-button-ghost" type="button" onClick={() => setOpen(null)}>
              Cancel
            </button>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <div className="reasons-settings">
      <div className="reasons-settings-head">
        {/* The Review page's own Losses | Wins switch: loss red, win green. */}
        <div aria-label="Reasons for" className="opponents-section-switch review-period-switch review-result-switch" role="group">
          {SIDES.map((choice) => (
            <button
              key={choice.value}
              aria-pressed={side === choice.value}
              disabled={busy !== null}
              className={choice.value === 'win' ? 'review-result-wins' : 'review-result-losses'}
              type="button"
              onClick={() => changeSide(choice.value)}
            >
              {choice.label}
            </button>
          ))}
        </div>
        {counts.hidden || counts.tags || counts.similar ? (
          <div aria-label="Which reasons" className="review-tabs reasons-filter" role="group">
            {FILTERS.filter((item) => item.value === 'all' || counts[item.value] > 0).map((item) => (
              <button
                key={item.value}
                aria-pressed={shownFilter === item.value}
                className="review-tab"
                type="button"
                onClick={() => setFilter(item.value)}
              >
                {item.label} <b>{counts[item.value]}</b>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {locked ? (
        <p className="reasons-settings-note" role="note">
          Restart the tracker to edit your reasons: it updates your database.
        </p>
      ) : null}

      {groups.map((group) => (
        <section key={group.key} aria-labelledby={`${group.key}-${id}`} className="reasons-group">
          <div className="reasons-group-head">
            <h4 id={`${group.key}-${id}`}>
              {group.title} <b>{group.rows.length}</b>
            </h4>
            {group.note ? <span>{group.note}</span> : null}
          </div>
          {/* Two lists side by side, each read downwards: a row that opens moves only its own column. */}
          <div className="reasons-grid">
            {inColumns(group.rows, 2).map((column, index) => (
              <ul key={index} aria-label={`${group.title} reasons for ${many}${index ? ', continued' : ''}`}>
                {column.map(renderRow)}
              </ul>
            ))}
          </div>
        </section>
      ))}

      {deleted.length ? (
        <p className="reasons-deleted">
          <span>Deleted built-in {deleted.length === 1 ? 'reason' : 'reasons'}:</span>
          {deleted.map((reason) => (
            <span key={reason.label} className="reasons-deleted-item">
              {reason.label}
              <button
                aria-label={`Add ${reason.label} back`}
                className="review-link-button"
                disabled={locked || busy !== null}
                type="button"
                onClick={() =>
                  void run(reason.label, () => addReason(reason.label, side), `${reason.label} was not added back.`).then((answer) => {
                    if (answer) setStatus(`${reason.label} is back on the list, without the games it was removed from.`);
                  })
                }
              >
                Add back
              </button>
            </span>
          ))}
        </p>
      ) : null}

      <form className="reasons-add" onSubmit={(event) => void add(event)}>
        <label htmlFor={`add-${id}`}>Add a reason for {many}</label>
        <div className="reasons-add-row">
          <input
            className="reason-input"
            disabled={locked || busy !== null}
            id={`add-${id}`}
            maxLength={list.max_label}
            placeholder={side === 'loss' ? 'Such as: Kept a bad hand' : 'Such as: Clutch topdeck'}
            value={adding}
            onChange={(event) => {
              setAdding(event.target.value);
              setError(null);
            }}
          />
          <button className="review-button review-button-primary" disabled={locked || busy !== null || !adding.trim()} type="submit">
            <Plus aria-hidden="true" />
            Add
          </button>
          <span className="reasons-add-count">
            {full ? `You have ${list.max_own} reasons of your own, the most the list holds.` : `${ownCount} of ${list.max_own} reasons of your own`}
          </span>
        </div>
      </form>

      <p className="settings-hint reasons-settings-foot">
        A hidden reason stays on the games that have it and is still counted on the Review page. Deleting one takes it
        off its games.
      </p>

      {/* The card is tall: what a change did stays in view, at the foot of the window. */}
      <div className="reasons-said">
        <div aria-live="polite" className="reasons-status" role="status">
          {undo ? (
            <span className="reasons-undo">
              Deleted {undo.label} from {undo.games ? gamesText(undo.games, undo.side) : undo.side === 'win' ? 'wins' : 'losses'}.
              <button className="review-button" type="button" onClick={() => void undoDelete()}>
                Undo
              </button>
            </span>
          ) : status ? (
            <span className="reasons-status-done">{status}</span>
          ) : null}
        </div>
        {error ? (
          <p className="reasons-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

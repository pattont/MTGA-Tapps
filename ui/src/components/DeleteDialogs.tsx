import { useEffect, useState, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import {
  deleteDecks,
  deleteGames,
  previewDeckDelete,
  previewGameDelete,
  type DecksDeletePreview,
  type DeleteGameRow,
  type DeletePreview,
  type DeleteResult,
} from '../deleteApi';
import { attachedText, plural } from '../editSelection';
import { formatDateTime, outcomeLabel, outcomeTone, shortFormatLabel } from '../format';
import { Badge } from './Badge';
import { DeckModal } from './DeckModal';

type PreviewState<P> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'loaded'; preview: P };

function usePreview<P>(load: (signal: AbortSignal) => Promise<P>, key: string): PreviewState<P> {
  const [state, setState] = useState<PreviewState<P>>({ status: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((preview) => setState({ status: 'loaded', preview }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: 'error', message: error instanceof Error ? error.message : 'The tracker did not answer.' });
      });
    return () => controller.abort();
    // The key stands for what is asked; `load` is a new function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

function GameLine({ game }: { game: DeleteGameRow }) {
  const bo3 = game.best_of === 3 && game.game_number ? `Game ${game.game_number} of a Best-of-3` : null;
  return (
    <li>
      <div className="delete-game-line">
        <strong>{game.deck_name}</strong>
        <span className="delete-game-vs">vs {game.opponent_deck || 'an unnamed deck'}</span>
        <Badge tone={outcomeTone(game.outcome)}>{outcomeLabel(game.outcome)}</Badge>
      </div>
      <small>
        {[game.started_at ? formatDateTime(game.started_at) : null, shortFormatLabel(game.format_label), bo3]
          .filter(Boolean)
          .join(' · ')}
        {game.selected === false ? <span className="delete-game-added"> · added with its match</span> : null}
      </small>
    </li>
  );
}

function BackupNote() {
  return (
    <p className="delete-dialog-note">
      A backup of the tracker&rsquo;s database is saved first. Restoring it in Settings → Backup &amp; restore brings
      everything back.
    </p>
  );
}

function DialogBody<P extends DeletePreview>({
  state,
  busy,
  error,
  confirmText,
  onCancel,
  onConfirm,
  children,
}: {
  state: PreviewState<P>;
  busy: boolean;
  error: string;
  confirmText: string;
  onCancel: () => void;
  onConfirm: () => void;
  children: (preview: P) => ReactNode;
}) {
  const preview = state.status === 'loaded' ? state.preview : null;
  const blocked = preview?.blocked ?? null;
  const notReady = preview ? !preview.ready : false;
  return (
    <div className="deck-manager-delete-confirmation delete-dialog">
      {state.status === 'loading' ? (
        <p className="delete-dialog-note" role="status">Checking what goes…</p>
      ) : state.status === 'error' ? (
        <p className="deck-manager-error" role="alert">{state.message}</p>
      ) : (
        children(state.preview)
      )}
      {blocked ? <p className="deck-manager-error" role="alert">{blocked}</p> : null}
      {notReady ? (
        <p className="deck-manager-error" role="alert">
          This database has not been opened by this version of the tracker yet. Open the tracker once, then try again.
        </p>
      ) : null}
      {error ? <p className="deck-manager-error" role="alert">{error}</p> : null}
      <div className="delete-dialog-actions">
        <button type="button" className="deck-neutral-button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="danger-button"
          disabled={busy || !preview || Boolean(blocked) || notReady || !preview.game_count}
          onClick={onConfirm}
        >
          <Trash2 size={16} aria-hidden="true" />
          {busy ? 'Deleting…' : confirmText}
        </button>
      </div>
    </div>
  );
}

function useDelete(run: () => Promise<DeleteResult>, onDeleted: (result: DeleteResult) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirm = () => {
    setBusy(true);
    setError('');
    run()
      .then((result) => {
        setBusy(false);
        onDeleted(result);
      })
      .catch((reason: unknown) => {
        setBusy(false);
        setError(reason instanceof Error ? reason.message : 'The delete failed. Nothing was deleted.');
      });
  };
  return { busy, error, confirm };
}

/** All Games: the confirmation, listing every game that goes (whole Best-of-3 matches). */
export function DeleteGamesDialog({
  gameIds,
  expectedCount,
  returnFocus,
  onClose,
  onDeleted,
}: {
  /** The games ticked (All Games sends every loaded game of a ticked match): the tracker adds the rest of each match. */
  gameIds: string[];
  /** How many games go, whole matches included: the title before the tracker answers. */
  expectedCount?: number;
  returnFocus: HTMLElement | null;
  onClose: () => void;
  onDeleted: (result: DeleteResult) => void;
}) {
  const state = usePreview((signal) => previewGameDelete(gameIds, signal), gameIds.join('\u0000'));
  const { busy, error, confirm } = useDelete(() => deleteGames(gameIds), onDeleted);
  const count = state.status === 'loaded' ? state.preview.game_count : (expectedCount ?? gameIds.length);
  return (
    <DeckModal title={`Delete ${plural(count, 'game')}?`} busy={busy} onClose={onClose} returnFocus={returnFocus}>
      <DialogBody
        state={state}
        busy={busy}
        error={error}
        confirmText={`Delete ${plural(count, 'game')}`}
        onCancel={onClose}
        onConfirm={confirm}
      >
        {(preview) => {
          const attached = attachedText(preview);
          return (
            <>
              <p>
                {preview.game_count === 1 ? 'This game is' : 'These games are'} deleted from the tracker: their stats,
                timeline and replay, and they leave every record and page.
              </p>
              {preview.bo3_matches ? (
                <p>
                  A Best-of-3 match is deleted whole
                  {preview.added
                    ? `, so ${plural(preview.added, 'more game')} of ${preview.bo3_matches === 1 ? 'that match is' : 'those matches are'} included.`
                    : '.'}
                </p>
              ) : null}
              {attached ? <p>Also deleted: {attached}.</p> : null}
              <ul className="deck-manager-confirmation-list" aria-label="Games to delete">
                {preview.games.map((game) => (
                  <GameLine key={game.game_id} game={game} />
                ))}
              </ul>
              <BackupNote />
            </>
          );
        }}
      </DialogBody>
    </DeckModal>
  );
}

/** All Decks: the confirmation, each deck with what goes with it. */
export function DeleteDecksDialog({
  deckNames,
  returnFocus,
  onClose,
  onDeleted,
}: {
  deckNames: string[];
  returnFocus: HTMLElement | null;
  onClose: () => void;
  onDeleted: (result: DeleteResult) => void;
}) {
  const state = usePreview<DecksDeletePreview>(
    (signal) => previewDeckDelete(deckNames, signal),
    deckNames.join('\u0000'),
  );
  const { busy, error, confirm } = useDelete(() => deleteDecks(deckNames), onDeleted);
  const deckWord = plural(deckNames.length, 'deck');
  return (
    <DeckModal title={`Delete ${deckWord}?`} busy={busy} onClose={onClose} returnFocus={returnFocus}>
      <DialogBody
        state={state}
        busy={busy}
        error={error}
        confirmText={`Delete ${deckWord}`}
        onCancel={onClose}
        onConfirm={confirm}
      >
        {(preview) => {
          const attached = attachedText(preview);
          return (
            <>
              <p>
                Every game played with {deckNames.length === 1 ? 'this deck' : 'these decks'} is deleted from the
                tracker: {plural(preview.game_count, 'game')} in {plural(preview.matches, 'match', 'matches')}, with
                their stats, timelines and replays.
              </p>
              {preview.other_deck_games ? (
                <p>
                  {plural(preview.other_deck_games, 'game')} of other decks{' '}
                  {preview.other_deck_games === 1 ? 'is' : 'are'} in the same Best-of-3 matches and{' '}
                  {preview.other_deck_games === 1 ? 'goes' : 'go'} too: a match is deleted whole.
                </p>
              ) : null}
              {attached ? <p>Also deleted: {attached}.</p> : null}
              <ul className="deck-manager-confirmation-list" aria-label="Decks to delete">
                {preview.decks.map((deck) => (
                  <li key={deck.deck_name}>
                    <strong>{deck.deck_name}</strong>
                    <small>
                      {[
                        plural(deck.games, 'game'),
                        plural(deck.matches, 'match', 'matches'),
                        deck.sideboard_plans ? plural(deck.sideboard_plans, 'sideboard plan') : null,
                        deck.ai_answers ? plural(deck.ai_answers, 'AI Coach answer') : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </li>
                ))}
              </ul>
              <p className="delete-dialog-note">
                This deletes the tracker&rsquo;s record only. The {deckNames.length === 1 ? 'deck stays' : 'decks stay'}{' '}
                in Arena and in Deck Manager, and playing {deckNames.length === 1 ? 'it' : 'one'} again starts a new
                record.
              </p>
              <BackupNote />
            </>
          );
        }}
      </DialogBody>
    </DeckModal>
  );
}

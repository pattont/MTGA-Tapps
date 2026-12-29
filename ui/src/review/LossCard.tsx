import { useId, useState } from 'react';
import { Bookmark, Check, Eye, FileText, Pencil, Share2 } from 'lucide-react';
import { bookmarkCountText } from '../bookmarks';
import { commanderMatchup } from '../commanderNames';
import { MatchResult } from './MatchContext';
import { Badge } from '../components/Badge';
import { ColorPips } from '../components/ColorPips';
import { ReplayLink } from '../components/ReplayLink';
import { CommanderMatchup } from './CommanderMatchup';
import { AddReasonButton, OwnReasonPicker, ReasonChips } from './ReasonChips';
import type { ReasonOption, ReviewLoss } from './reviewApi';
import { useReviewSelection } from './reviewSelection';
import {
  endingText,
  landBar,
  landVerdict,
  mulliganText,
  offeredChips,
  shortFormat,
  whenText,
  worthTexts,
  type ReasonSuggestion,
} from './reviewModel';

/** The card's (and the recap's) Game details, Share and Replay pills. */
export interface LossCardLinks {
  /** Open the game recap over the page; `opener` gets focus back. */
  onDetails: (loss: ReviewLoss, opener: HTMLElement) => void;
  onShare: (loss: ReviewLoss, opener: HTMLElement) => void;
  /** The Share dialog for this game is on its way. */
  shareBusy: (gameId: string) => boolean;
  /** Why Share could not open for this game, or null. */
  shareError: (gameId: string) => string | null;
}

export interface LossCardActions {
  onToggleReason: (loss: ReviewLoss, label: string, on: boolean) => Promise<void>;
  onNothing: (loss: ReviewLoss, value: boolean) => Promise<void>;
  onSaveNote: (loss: ReviewLoss, note: string) => Promise<void>;
  onOwnReason: (loss: ReviewLoss, choice: ReasonSuggestion) => Promise<void>;
}

/** The plain line a failed write leaves on its card: what happened, then the server's words. */
function failText(reason: unknown, what: string): string {
  const message = reason instanceof Error ? reason.message.trim() : '';
  return message ? `${what} ${message}` : what;
}

/**
 * One loss: the facts the tracker knows, then "What decided it?" with the
 * reason chips (one click saves), a note, your own reason or Nothing to
 * learn, and the way to the game page and the replay.
 */
export function LossCard({
  loss,
  options,
  ready,
  returnHash,
  justSaved,
  onUndo,
  actions,
  links,
  wins = false,
}: {
  loss: ReviewLoss;
  options: readonly ReasonOption[];
  /** The database has the review tables: reasons can be picked. */
  ready: boolean;
  returnHash: string;
  /** Reviewed since the To review tab opened: it stays, saying so, until the tab changes. */
  justSaved?: boolean;
  onUndo?: () => void;
  actions: LossCardActions;
  links: LossCardLinks;
  /** A win's card: "Won with", the win reasons, own reasons added on wins. */
  wins?: boolean;
}) {
  const id = useId().replace(/:/gu, '');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(loss.note);
  const [noteBusy, setNoteBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chips = offeredChips(options, loss);
  const titleId = `loss-${id}`;
  const questionId = `loss-q-${id}`;
  const gameNumber = loss.best_of === 3 && loss.game_number ? ` · Game ${loss.game_number}` : '';
  // A Brawl game: the commanders take the opponent deck's place at the top.
  const commanders = commanderMatchup(loss);
  const selection = useReviewSelection();
  const selected = selection.has(loss.game_id);

  function run(task: Promise<void>, what: string) {
    setError(null);
    task.catch((reason: unknown) => setError(failText(reason, what)));
  }

  async function saveNote() {
    setNoteBusy(true);
    setError(null);
    try {
      await actions.onSaveNote(loss, draft);
      setEditing(false);
    } catch (reason: unknown) {
      setError(failText(reason, 'The note was not saved.'));
    } finally {
      setNoteBusy(false);
    }
  }

  const classes = ['review-card'];
  if (loss.reviewed) classes.push('review-card-reviewed');
  if (selected) classes.push('review-card-selected');

  return (
    <article aria-labelledby={titleId} className={classes.join(' ')}>
      <div className="review-card-head">
        <label className="review-card-select" title="Select this game for a report">
          <input
            aria-label={`Select this game for a report: ${commanders ? commanders.title : (loss.opponent_deck ?? 'Deck not named')}, ${whenText(loss.started_at)}`}
            checked={selected}
            className="review-card-check"
            type="checkbox"
            onChange={(event) => selection.toggle(loss.game_id, event.currentTarget.checked)}
          />
        </label>
        <div className="review-card-title">
          {commanders ? (
            <h4 className="visually-hidden">
              <span id={titleId}>{commanders.title}</span>
            </h4>
          ) : (
            <h4>
              <span className={loss.opponent_deck ? undefined : 'review-muted'} id={titleId}>
                {loss.opponent_deck ?? 'Deck not named'}
              </span>
              <ColorPips colors={loss.colors} size={16} />
            </h4>
          )}
          <p className="review-card-with">
            {wins ? 'Won' : 'Lost'} with <b>{loss.deck}</b> · {shortFormat(loss.format_label)}
            {gameNumber}
          </p>
          {loss.match && <MatchResult match={loss.match} current={loss.game_number} />}
        </div>
        <div className="review-card-when">
          <time dateTime={loss.started_at}>{whenText(loss.started_at)}</time>
          {loss.match?.review ? <span className="review-ai-badge">Match review</span> : null}
          {loss.has_second_opinion ? <span className="review-ai-badge">AI Coach</span> : null}
          {loss.bookmarks ? <BookmarkPill count={loss.bookmarks} pending={loss.pending_bookmarks} /> : null}
        </div>
      </div>

      {commanders ? (
        <CommanderMatchup colors={loss.colors} opponentDeck={loss.opponent_deck} returnHash={returnHash} row={loss} />
      ) : null}

      <LossFacts loss={loss} wins={wins} />

      <div className="review-card-review">
        {ready && loss.nothing_to_learn ? (
          <p className="review-saved-line">
            <Check aria-hidden="true" />
            Marked nothing to learn
          </p>
        ) : null}
        {ready && !loss.nothing_to_learn ? (
          <>
            <p className="review-question" id={questionId}>
              What decided it?
            </p>
            <ReasonChips
              chips={chips}
              labelledBy={questionId}
              onToggle={(label, on) => run(actions.onToggleReason(loss, label, on), `${label} was not saved and was put back.`)}
            />
          </>
        ) : null}
        {loss.note && !editing ? <p className="review-quote">{loss.note}</p> : null}
        {editing ? (
          <div className="review-note">
            <label className="visually-hidden" htmlFor={`note-${id}`}>
              Note for this loss
            </label>
            <textarea
              // Opened by Add a note: typing starts at once.
              autoFocus
              disabled={noteBusy}
              id={`note-${id}`}
              maxLength={4000}
              rows={3}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            <div className="review-note-row">
              <button className="review-button review-button-primary" disabled={noteBusy} type="button" onClick={() => void saveNote()}>
                {noteBusy ? 'Saving…' : 'Save note'}
              </button>
              <button
                className="review-button review-button-ghost"
                disabled={noteBusy}
                type="button"
                onClick={() => {
                  setEditing(false);
                  setDraft(loss.note);
                }}
              >
                Cancel
              </button>
              <span>Also shown on the game page.</span>
            </div>
          </div>
        ) : null}
        {picking ? (
          <OwnReasonPicker
            options={options}
            picked={loss.reasons}
            wins={wins}
            onClose={() => setPicking(false)}
            onPick={(choice) => actions.onOwnReason(loss, choice)}
          />
        ) : null}
        {error ? (
          <p className="review-error" role="alert">
            {error}
          </p>
        ) : null}
        {links.shareError(loss.game_id) ? (
          <p className="review-error" role="alert">
            {links.shareError(loss.game_id)}
          </p>
        ) : null}
        <div className="review-actions">
          {justSaved && loss.reviewed ? (
            <span className="review-saved-line" role="status">
              <Check aria-hidden="true" />
              Saved. Moves to Reviewed.
            </span>
          ) : null}
          {justSaved && loss.reviewed && onUndo ? (
            <button className="review-link-button" type="button" onClick={onUndo}>
              Undo
            </button>
          ) : null}
          {ready && loss.nothing_to_learn && !justSaved ? (
            <button
              className="review-link-button"
              type="button"
              onClick={() => run(actions.onNothing(loss, false), 'Nothing to learn was not taken off.')}
            >
              Take it back
            </button>
          ) : null}
          {!editing ? (
            <button
              className="review-button review-button-ghost"
              type="button"
              onClick={() => {
                setDraft(loss.note);
                setEditing(true);
              }}
            >
              <Pencil aria-hidden="true" />
              {loss.note ? 'Edit note' : 'Add a note'}
            </button>
          ) : null}
          {ready && !picking && !loss.nothing_to_learn ? (
            <AddReasonButton wins={wins} onClick={() => setPicking(true)} />
          ) : null}
          {ready && !loss.nothing_to_learn && loss.reasons.length === 0 ? (
            <button
              className="review-chip review-chip-nothing"
              type="button"
              onClick={() => run(actions.onNothing(loss, true), 'Nothing to learn was not saved.')}
            >
              Nothing to learn
            </button>
          ) : null}
          <span className="review-card-links">
            <button
              aria-describedby={titleId}
              aria-haspopup="dialog"
              className="review-pill review-pill-details"
              data-recap-pill={loss.game_id}
              type="button"
              onClick={(event) => links.onDetails(loss, event.currentTarget)}
            >
              <FileText aria-hidden="true" />
              Game details
            </button>
            <SharePill busy={links.shareBusy(loss.game_id)} describedBy={titleId} onOpen={(opener) => links.onShare(loss, opener)} />
            <ReplayLink availability={loss.replay} className="review-pill-replay" gameId={loss.game_id} newTab returnHash={returnHash} variant="button" />
          </span>
        </div>
      </div>
    </article>
  );
}

/** "2 bookmarks", gold: the replay moments the player marked in this game. */
export function BookmarkPill({ count, pending }: { count: number; pending?: number }) {
  return (
    <span className="review-bookmark-pill" title="Open Game details to see your bookmarked moments">
      <Bookmark aria-hidden="true" />
      {bookmarkCountText(count)}{pending ? ` · ${pending} to review` : ''}
    </span>
  );
}

/** The game page's Share look, sized as a card pill: a spinner until the dialog is up. */
export function SharePill({
  busy,
  describedBy,
  onOpen,
}: {
  busy: boolean;
  describedBy?: string;
  onOpen: (opener: HTMLElement) => void;
}) {
  return (
    <button
      aria-busy={busy}
      aria-describedby={describedBy}
      aria-haspopup="dialog"
      className="review-pill review-pill-share"
      type="button"
      onClick={(event) => onOpen(event.currentTarget)}
    >
      {busy ? <span aria-hidden="true" className="game-share-spinner" /> : <Share2 aria-hidden="true" />}
      Share
    </button>
  );
}

/**
 * What the tracker knows about a loss, as pills: play or draw, how and when
 * it ended, final life, lands seen against expected, and the Draw Status,
 * mulligan and two-losses-in-a-row marks. The card and the recap show the same.
 */
export function LossFacts({ loss, wins = false }: { loss: ReviewLoss; wins?: boolean }) {
  const lands = landBar(loss);
  const verdict = landVerdict(loss.flags);
  const flags = worthTexts(loss);
  // A win flagged for its mulligan says so once, in the flag.
  const mulligan = flags.some((flag) => flag.key === 'mulligan') ? null : mulliganText(loss.mulligans);
  return (
    <div className="review-facts">
      {loss.went_first === null ? null : loss.went_first ? (
        <Badge tone="play">On the play</Badge>
      ) : (
        <Badge tone="drawside">On the draw</Badge>
      )}
      <span className="review-fact">{endingText(loss, wins)}</span>
      {loss.player_life !== null || loss.opponent_life !== null ? (
        <span className="review-fact" title="Your life / opponent's life when it ended">
          Final life{' '}
          <b>
            {loss.player_life ?? '–'} / {loss.opponent_life ?? '–'}
          </b>
        </span>
      ) : null}
      {lands ? (
        <span
          className="review-fact review-lands"
          title={`${lands.seen} lands in ${lands.total} cards seen; about ${lands.expected.toFixed(1)} expected`}
        >
          Lands{' '}
          <b>
            {lands.seen} of {lands.total}
          </b>
          <LandBarMeter lands={lands} />
          expected {lands.expected.toFixed(1)}
        </span>
      ) : null}
      {verdict === 'flood' ? <Badge tone="flood">Flood</Badge> : null}
      {verdict === 'screw' ? <Badge tone="screw">Mana screw</Badge> : null}
      {verdict === 'land_streak' ? <Badge tone="streak">Land streak</Badge> : null}
      {mulligan ? <Badge tone="mull">{mulligan}</Badge> : null}
      <ReviewFlags loss={loss} />
    </div>
  );
}

export function LandBarMeter({ lands }: { lands: { seenPct: number; expectedPct: number } }) {
  return (
    <span aria-hidden="true" className="review-landbar">
      <i style={{ width: `${lands.seenPct}%` }} />
      <u style={{ left: `${lands.expectedPct}%` }} />
    </span>
  );
}

export function ReviewFlags({ loss }: { loss: ReviewLoss }) {
  return (
    <>
      {loss.after_two_losses ? <span className="review-fact">After two losses in a row</span> : null}
      {worthTexts(loss).map((flag) => (
        <span key={flag.key} className="review-fact review-worth" title="Why the tracker hands this win over for a look">
          <Eye aria-hidden="true" />
          {flag.text}
        </span>
      ))}
    </>
  );
}

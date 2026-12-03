import { useId, useState } from 'react';
import { ColorPips } from '../components/ColorPips';
import { FeatureSwitch } from '../components/FeatureSwitch';
import { ReasonChips } from './ReasonChips';
import type { OlderTagGroup, ReviewCount, ReviewData, SideRate } from './reviewApi';
import {
  beforeText,
  deltaOf,
  nothingPicked,
  offeredChips,
  shortDate,
  sideText,
  shownWeeks,
  sidesBeforeText,
  tagGroupLabel,
  trackerRows,
  weekTitles,
  type LossFilter,
} from './reviewModel';

export interface WhatRepeatsActions {
  /** Pick a reason on a loss with a note and none yet. */
  onNoteReason: (gameId: string, label: string) => Promise<void>;
  onAddFromTags: (group: OlderTagGroup) => Promise<void>;
  onSetHidden: (label: string, hidden: boolean) => Promise<void>;
}

function lossesWord(count: number): string {
  return `${count} ${count === 1 ? 'loss' : 'losses'}`;
}

function DeltaText({ count, before }: { count: number; before: number | null }) {
  const delta = deltaOf(count, before);
  return <span className={`review-delta review-delta-${delta.tone}`}>{delta.text}</span>;
}

/** One small bar per week, oldest on the left. */
function WeekBars({ data, counts: all }: { data: Pick<ReviewData, 'weeks'>; counts: readonly number[] }) {
  const { weeks, counts } = shownWeeks(data.weeks, all);
  const top = Math.max(1, ...counts);
  const titles = weekTitles(weeks, counts);
  return (
    <span aria-label={`By week: ${titles.join('; ')}`} className="review-spark" role="img">
      {counts.map((count, index) => (
        <i
          // Weeks are positional: the index is the week.
          key={index}
          className={count ? undefined : 'review-spark-zero'}
          style={{ height: count ? `${Math.max(18, (count / top) * 100)}%` : undefined }}
          title={titles[index]}
        />
      ))}
    </span>
  );
}

/** A clickable row: label and bar, the count, the change against before, the weeks. */
function CountRow({
  label,
  sub,
  row,
  top,
  data,
  pressed,
  onClick,
}: {
  label: string;
  sub?: string;
  row: ReviewCount;
  top: number;
  data: Pick<ReviewData, 'weeks' | 'period'>;
  pressed: boolean;
  onClick: () => void;
}) {
  const delta = deltaOf(row.count, row.before);
  const before = beforeText(data.period);
  return (
    <button
      aria-label={`${label}: ${lossesWord(row.count)}${delta.text && before ? `, ${delta.text === 'same' ? 'the same as' : `${delta.text} than`} ${before}` : ''}. Show these losses.`}
      aria-pressed={pressed}
      className="review-row"
      type="button"
      onClick={onClick}
    >
      <span className="review-row-label">
        <span>
          {label}
          {sub ? <small>{sub}</small> : null}
        </span>
        <span aria-hidden="true" className="review-bar">
          <i style={{ width: `${(row.count / Math.max(1, top)) * 100}%` }} />
        </span>
      </span>
      <span className="review-row-count">{row.count}</span>
      <DeltaText before={row.before} count={row.count} />
      {data.weeks.length > 1 ? <WeekBars counts={row.by_week} data={data} /> : null}
    </button>
  );
}

function ColumnHeads({ first, hasBefore, weeks }: { first: string; hasBefore: boolean; weeks: boolean }) {
  return (
    <div aria-hidden="true" className="review-cols">
      <span>{first}</span>
      <span>Losses</span>
      <span>{hasBefore ? 'Before' : ''}</span>
      {weeks ? <span>By week</span> : null}
    </div>
  );
}

function OlderTags({
  groups,
  onAdd,
}: {
  groups: readonly OlderTagGroup[];
  onAdd: (group: OlderTagGroup) => Promise<void>;
}) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = all ? groups : groups.slice(0, 4);
  return (
    <div className="review-older">
      <h5>Your older tags, grouped</h5>
      {shown.map((group) => {
        const label = tagGroupLabel(group);
        return (
          <div key={group.label} className="review-suggest-row">
            <div>
              <b>{label}</b> · {lossesWord(group.games)}
              <small>{group.tags.map((tag) => tag.tag).join(', ')}</small>
            </div>
            <button
              aria-label={`Add ${label} as a reason to ${lossesWord(group.to_add)}`}
              className="review-button"
              disabled={busy !== null}
              type="button"
              onClick={() => {
                setBusy(group.label);
                setError(null);
                onAdd(group)
                  .catch((reason: unknown) =>
                    setError(`${label} was not added.${reason instanceof Error && reason.message ? ` ${reason.message}` : ''}`),
                  )
                  .finally(() => setBusy(null));
              }}
            >
              {busy === group.label ? 'Adding…' : 'Add as a reason'}
            </button>
          </div>
        );
      })}
      {groups.length > 4 ? (
        <button className="review-link-button" type="button" onClick={() => setAll((current) => !current)}>
          {all ? 'Show fewer' : `Show all ${groups.length}`}
        </button>
      ) : null}
      {error ? (
        <p className="review-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function EmptySaid({ data, actions }: { data: ReviewData; actions: WhatRepeatsActions }) {
  const id = useId().replace(/:/gu, '');
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(data.loss_games.map((loss) => [loss.game_id, loss]));
  return (
    <div className="review-empty-said">
      <p className="review-empty-message">
        <b>Nothing picked in {data.period.label} yet.</b> Pick a reason on a loss and it is counted here,
        next to what the tracker saw.
      </p>
      {data.notes_without_reason.length ? (
        <section aria-labelledby={`notes-wo-${id}`} className="review-said-block review-notes-wo">
          <h5 id={`notes-wo-${id}`}>A note without a reason</h5>
          {data.notes_without_reason.map((note, index) => {
            const loss = byId.get(note.game_id);
            const chips = offeredChips(data.reasons, { best_of: loss?.best_of ?? 1, reasons: [], suggested: loss?.suggested });
            return (
              <div key={note.game_id} className="review-suggest-note">
                <p className="review-quote" id={`note-wo-${id}-${index}`}>
                  {note.note}
                </p>
                <small>
                  {shortDate(note.started_at)} · {note.deck} vs {note.opponent_deck ?? 'deck not named'}
                </small>
                <ReasonChips
                  chips={chips}
                  labelledBy={`note-wo-${id}-${index}`}
                  small
                  onToggle={(label) => {
                    setError(null);
                    actions
                      .onNoteReason(note.game_id, label)
                      .catch((reason: unknown) =>
                        setError(`${label} was not saved.${reason instanceof Error && reason.message ? ` ${reason.message}` : ''}`),
                      );
                  }}
                />
              </div>
            );
          })}
        </section>
      ) : null}
      {data.older_tags.length ? (
        <div className="review-said-block">
          <OlderTags groups={data.older_tags} onAdd={actions.onAddFromTags} />
        </div>
      ) : null}
      {error ? (
        <p className="review-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ManageReasons({ data, actions }: { data: ReviewData; actions: WhatRepeatsActions }) {
  const own = data.reasons.filter((reason) => reason.own);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="review-manage">
      <h5>Your own reasons</h5>
      {own.length === 0 ? (
        <p className="review-plain">No reasons of your own yet. Add one with Your own reason on any loss.</p>
      ) : (
        <ul className="review-manage-list">
          {own.map((reason) => (
            <li key={reason.label}>
              <span>{reason.label}</span>
              <FeatureSwitch
                busy={busy === reason.label}
                checked={!reason.hidden}
                label={`Offer ${reason.label} on losses`}
                text={reason.hidden ? 'Hidden' : 'Offered'}
                onChange={(next) => {
                  setBusy(reason.label);
                  setError(null);
                  actions
                    .onSetHidden(reason.label, !next)
                    .catch((failure: unknown) =>
                      setError(`${reason.label} was not changed.${failure instanceof Error && failure.message ? ` ${failure.message}` : ''}`),
                    )
                    .finally(() => setBusy(null));
                }}
              />
            </li>
          ))}
        </ul>
      )}
      <p className="review-plain">A hidden reason stays on its losses and is still counted here.</p>
      {error ? (
        <p className="review-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function SideLine({ name, side, tone }: { name: string; side: SideRate; tone: 'play' | 'draw' }) {
  const text = sideText(side);
  return (
    <div className="review-side-line">
      <span className={`review-on-${tone}`}>{name}</span>
      <span aria-hidden="true" className="review-bar">
        <i className={`review-bar-${tone}`} style={{ width: `${text ? side.loss_rate : 0}%` }} />
      </span>
      <span className="review-side-value">
        {text ? (
          <>
            <b>{text.rate}</b> {text.detail}
          </>
        ) : (
          'No games'
        )}
      </span>
    </div>
  );
}

/**
 * What repeats: what you said (your reasons, against the period before and
 * by week) beside what the tracker saw on its own. A row shows its losses.
 */
export function WhatRepeats({
  data,
  filter,
  onFilter,
  matchupHref,
  actions,
}: {
  data: ReviewData;
  filter: LossFilter | null;
  onFilter: (filter: LossFilter | null) => void;
  matchupHref: (deck: string) => string;
  actions: WhatRepeatsActions;
}) {
  const [managing, setManaging] = useState(false);
  const manageId = `${useId().replace(/:/gu, '')}-manage`;
  const saw = data.tracker_saw;
  const rows = trackerRows(saw);
  const said = data.you_said;
  const hasBefore = data.period.before !== null;
  const before = beforeText(data.period);
  const empty = nothingPicked(data);
  const saidTop = Math.max(1, ...said.map((row) => row.count));
  const sawTop = Math.max(1, ...rows.map((row) => row.count));
  const top = saw.lost_to_most;
  const sidesBefore = sidesBeforeText(saw, data.period);
  const isPressed = (candidate: LossFilter) =>
    filter !== null &&
    filter.kind === candidate.kind &&
    (filter.kind === 'reason'
      ? candidate.kind === 'reason' && filter.label === candidate.label
      : candidate.kind === 'fact' && filter.key === candidate.key);
  const toggle = (candidate: LossFilter) => onFilter(isPressed(candidate) ? null : candidate);
  // One week has nothing to chart: the column goes.
  const weeks = data.weeks.length > 1;
  const rowsClass = weeks ? 'review-rows' : 'review-rows review-rows-one-week';

  return (
    <div className="review-repeats">
      <div className="review-source review-said">
        <div className="review-source-head">
          <h4>You said</h4>
          <span>{data.with_reason ? `${lossesWord(data.with_reason)} with a reason` : 'reasons you pick'}</span>
        </div>
        {!data.ready ? (
          <p className="review-plain">Reasons arrive after one tracker restart.</p>
        ) : empty ? (
          <EmptySaid actions={actions} data={data} />
        ) : (
          <div className={rowsClass}>
            <ColumnHeads first="Reason" hasBefore={hasBefore} weeks={weeks} />
            {said.map((row) => {
              const candidate: LossFilter = { kind: 'reason', label: row.label };
              return (
                <CountRow
                  key={row.label}
                  data={data}
                  label={row.label}
                  pressed={isPressed(candidate)}
                  row={row}
                  sub={row.hidden ? 'hidden' : row.own ? 'your own' : undefined}
                  top={saidTop}
                  onClick={() => toggle(candidate)}
                />
              );
            })}
          </div>
        )}
        {data.ready ? (
          <div className="review-said-foot">
            <span>
              Marked nothing to learn: <b>{data.nothing_to_learn}</b>
            </span>
            <span aria-hidden="true">·</span>
            <button
              aria-controls={manageId}
              aria-expanded={managing}
              className="review-link-button"
              type="button"
              onClick={() => setManaging((current) => !current)}
            >
              Manage reasons
            </button>
          </div>
        ) : null}
        {data.ready && managing ? (
          <div id={manageId}>
            <ManageReasons actions={actions} data={data} />
            {!empty && data.older_tags.length ? (
              <OlderTags groups={data.older_tags} onAdd={actions.onAddFromTags} />
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="review-source review-saw">
        <div className="review-source-head">
          <h4>The tracker saw</h4>
          <span>from the game logs, no tagging needed</span>
        </div>
        {top ? (
          <div className="review-top-opp">
            <span className="review-kicker">Lost to most</span>
            <button
              aria-pressed={isPressed({ kind: 'fact', key: 'lost_to_most', label: top.opponent_deck, deck: top.opponent_deck })}
              className="review-top-opp-name"
              title="Show these losses"
              type="button"
              onClick={() =>
                toggle({ kind: 'fact', key: 'lost_to_most', label: `Lost to ${top.opponent_deck}`, deck: top.opponent_deck })
              }
            >
              {top.opponent_deck}
              <ColorPips colors={top.colors} size={15} />
            </button>
            <span className="review-top-opp-sub">
              {lossesWord(top.count)}
              {top.before !== null && before ? `, ${top.before} in ${before}` : ''} ·{' '}
              <a className="review-link review-link-gold" href={matchupHref(top.opponent_deck)}>
                Open matchup
              </a>
            </span>
            <span className="review-top-opp-n">
              <strong>{top.count}</strong>
              <DeltaText before={top.before} count={top.count} />
            </span>
          </div>
        ) : null}
        {rows.length ? (
          <div className={rowsClass}>
            <ColumnHeads first={`Of ${lossesWord(data.losses)}`} hasBefore={hasBefore} weeks={weeks} />
            {rows.map((row) => {
              const candidate: LossFilter = { kind: 'fact', key: row.key, label: row.label };
              return (
                <CountRow
                  key={row.key}
                  data={data}
                  label={row.label}
                  pressed={isPressed(candidate)}
                  row={row}
                  sub={row.sub}
                  top={sawTop}
                  onClick={() => toggle(candidate)}
                />
              );
            })}
          </div>
        ) : (
          <p className="review-plain">Nothing the tracker counts came up in these losses.</p>
        )}
        <div className="review-sides">
          <SideLine name="On the play" side={saw.play} tone="play" />
          <SideLine name="On the draw" side={saw.draw} tone="draw" />
          {sidesBefore ? <p className="review-plain">{sidesBefore}</p> : null}
        </div>
      </div>
    </div>
  );
}

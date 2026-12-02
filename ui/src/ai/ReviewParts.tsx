import { Fragment } from 'react';
import type { AiCardImage, GameTimelineRow } from '../api';
import { useCardImage } from './cardImages';
import { linkTurns } from './secondOpinion';

/** Text with every "turn N" / "TN" a chip that shows that turn in the timeline. */
export function TurnText({ text, onShowTurn }: { text: string; onShowTurn: (turn: number) => void }) {
  return (
    <>
      {linkTurns(text).map((segment, index) =>
        segment.kind === 'turn' ? (
          <button
            key={index}
            className="so-tchip"
            title={`Show turn ${segment.turn} in the timeline`}
            type="button"
            onClick={() => onShowTurn(segment.turn)}
          >
            {segment.text}
          </button>
        ) : (
          <Fragment key={index}>{segment.text}</Fragment>
        ),
      )}
    </>
  );
}

const TIME = /^\s*\[(\d+:\d\d(?::\d\d)?)\]\s*/u;

const CHIP_LABELS: Record<string, string> = {
  stack_resolve: 'stack',
  stack_fail: 'stack',
  combat_damage: 'combat',
  life_gain: 'life',
  life_loss: 'life',
};

/** One printed log line: its time, its kind and the text with card names set off. */
export function LogLine({ row }: { row: GameTimelineRow }) {
  const raw = (row.text ?? '').replace(/^\t+/u, '');
  const time = TIME.exec(raw)?.[1] ?? '';
  const text = raw.replace(TIME, '');
  const type = row.event_type ?? 'other';
  const parts = text.split(/(\[[^\]]+\])/u);
  return (
    <div className="so-log-line">
      <span className="so-log-time">{time}</span>
      <span className={`timeline-chip timeline-chip-${type} so-log-chip`}>{CHIP_LABELS[type] ?? type.replace(/_/gu, ' ')}</span>
      <span className="so-log-text">
        {parts.map((part, index) =>
          part.startsWith('[') && part.endsWith(']') ? (
            <span key={index} className="so-cn">
              {part.slice(1, -1)}
            </span>
          ) : (
            <Fragment key={index}>{part}</Fragment>
          ),
        )}
      </span>
    </div>
  );
}

/** A card as a picture when a local image is known, else its name on a tile. */
export function CardPicture({
  name,
  image,
  mark,
  className = 'so-hand-card',
}: {
  name: string;
  image: AiCardImage | undefined;
  mark?: string | null;
  className?: string;
}) {
  const url = useCardImage(name, image?.image_url, 'normal');
  return (
    <figure className={className} title={name}>
      {url ? (
        <img alt={name} loading="lazy" src={url} />
      ) : (
        <span className="so-card-name">{name}</span>
      )}
      {mark ? <b>{mark}</b> : null}
    </figure>
  );
}

/** The art behind a moment (or the verdict), else a plain tile with the name. */
export function ArtThumb({ name, image }: { name: string | null; image: AiCardImage | undefined }) {
  const art = useCardImage(name, image?.art_url, 'art_crop');
  return (
    <div
      aria-hidden={name ? undefined : true}
      className={art ? 'so-thumb' : 'so-thumb so-thumb-empty'}
      role={name ? 'img' : undefined}
      aria-label={name ?? undefined}
      style={art ? { backgroundImage: `url(${art})` } : undefined}
      title={name ?? undefined}
    >
      {art || !name ? null : <span>{name}</span>}
    </div>
  );
}

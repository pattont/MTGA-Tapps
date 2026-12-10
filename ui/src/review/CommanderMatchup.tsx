import { Fragment } from 'react';
import { useCommanderArt } from '../commanderArt';
import {
  COMMANDER_JOIN,
  commanderMatchup,
  frontFace,
  type CommanderFields,
  type CommanderSide,
} from '../commanderNames';
import { CardLink } from '../components/CardLink';
import { ColorPips } from '../components/ColorPips';

/** One side: the first commander's art (a plain tile without one), "You" or "Opponent", the names. */
function Side({
  label,
  side,
  colors,
  returnHash,
}: {
  label: string;
  side: CommanderSide;
  colors?: string;
  returnHash?: string;
}) {
  const artUrl = useCommanderArt(side.art);
  return (
    <div className="review-cmdr-side">
      <span
        aria-hidden="true"
        className="review-cmdr-art"
        style={artUrl ? { backgroundImage: `url(${artUrl})` } : undefined}
      />
      <span className="review-cmdr-text">
        <span className="review-cmdr-label">
          {label}
          {colors ? <ColorPips colors={colors} size={13} /> : null}
        </span>
        <span className={side.known ? 'review-cmdr-name' : 'review-cmdr-name review-muted'} title={side.text}>
          {side.known
            ? side.names.map((name, index) => (
                <Fragment key={`${name}-${index}`}>
                  {index ? COMMANDER_JOIN : null}
                  <CardLink cardName={name} returnHash={returnHash}>
                    {frontFace(name)}
                  </CardLink>
                </Fragment>
              ))
            : side.text}
        </span>
      </span>
    </div>
  );
}

/**
 * A Brawl game's commanders, yours against theirs, each with its art and a
 * link to its card (a two-faced commander by its front face), the opponent's
 * colour pips (`colors`) beside their label; under it, the opponent deck's
 * name when the row has one. Nothing for a row without
 * commanders.
 */
export function CommanderMatchup({
  row,
  opponentDeck,
  colors,
  returnHash,
}: {
  row: CommanderFields;
  opponentDeck?: string | null;
  colors?: string;
  returnHash?: string;
}) {
  const words = commanderMatchup(row);
  if (!words) return null;
  return (
    <div className="review-cmdr">
      <div className="review-cmdr-strip">
        <Side label="You" returnHash={returnHash} side={words.you} />
        <span className="review-cmdr-vs">vs</span>
        <Side colors={colors} label="Opponent" returnHash={returnHash} side={words.opponent} />
      </div>
      {opponentDeck ? (
        <p className="review-cmdr-deck">
          <span className="review-cmdr-deck-name">Opponent's deck: {opponentDeck}</span>
        </p>
      ) : null}
    </div>
  );
}

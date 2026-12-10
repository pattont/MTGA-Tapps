import { Fragment } from 'react';
import { COMMANDER_JOIN, frontFace } from '../commanderNames';
import { CardLink } from './CardLink';
import { ColorPips } from './ColorPips';

function Side({ names, colors, returnHash }: { names: readonly string[]; colors?: string | null; returnHash?: string }) {
  return (
    <span className="color-combo">
      {colors ? <ColorPips colors={colors} /> : null}
      {names.length
        ? names.map((name, index) => (
            <Fragment key={`${name}-${index}`}>
              {index ? COMMANDER_JOIN : null}
              <CardLink cardName={name} returnHash={returnHash}>
                {frontFace(name)}
              </CardLink>
            </Fragment>
          ))
        : 'Unknown commander'}
    </span>
  );
}

/**
 * A Brawl game's commanders in a game table's flyout (Recent Games, All
 * Games): yours vs theirs, each a link to its card with the hover preview,
 * a two-faced commander by its front face, partners joined " / ".
 */
export function CommanderLine({
  you,
  opponent,
  yourColors,
  opponentColors,
  returnHash,
}: {
  you: readonly string[];
  opponent: readonly string[];
  yourColors?: string | null;
  opponentColors?: string | null;
  returnHash?: string;
}) {
  return (
    <div className="commander-matchup">
      <Side colors={yourColors} names={you} returnHash={returnHash} />
      <span className="commander-matchup-vs">vs</span>
      <Side colors={opponentColors} names={opponent} returnHash={returnHash} />
    </div>
  );
}

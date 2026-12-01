import { useEffect, useRef, useState } from 'react';
import type { MatchupName } from '../api';
import { matchupRouteHash, type MatchupRoute } from '../routes';
import { RenameDeckButton } from './DeckRenameDialog';
import { MatchupFocus } from './MatchupFocus';

/** Where the page's back link goes: the Overview's Matchups section. */
const BACK_HASH = '#opponents';

/** Replaces this page's history entry with another address: no extra entry, and
 * App routes on the hashchange it fires. */
function replaceAddress(hash: string): void {
  window.location.replace(hash);
}

/**
 * An opponent deck's own page (`#/matchup/<name>`): one exact name, or an
 * archetype group by its name (`?group=1`), over the filters in the address.
 * Rename sits beside each name. A rename moves an exact name's page to the new
 * name; a group's page reads its names again, and moves to the new name only
 * when the group then has no games left.
 */
export function MatchupPage({ route }: { route: MatchupRoute }) {
  const { name, group, filters } = route;
  const tab = route.tab ?? 'overview';
  const [reloadKey, setReloadKey] = useState(0);
  // A group renamed out of existence follows its last renamed name.
  const renamedTo = useRef<string | null>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [name, group]);

  function onRenamed(to: string) {
    const next = matchupRouteHash(to, { filters, tab });
    if (!group && next !== window.location.hash) {
      replaceAddress(next);
      return;
    }
    renamedTo.current = to;
    setReloadKey((count) => count + 1);
  }

  function onNotFound() {
    const to = renamedTo.current;
    renamedTo.current = null;
    if (group && to) {
      replaceAddress(matchupRouteHash(to, { filters, tab }));
    }
  }

  function renameAction(entry: MatchupName) {
    // An older tracker sends no type with its names, and has no rename endpoints.
    // A rule never renames a name the player set (source "user"): Change it on
    // the game page instead.
    if (typeof entry.type !== 'string' || entry.source === 'user') {
      return null;
    }
    return (
      <RenameDeckButton
        name={entry.name}
        games={entry.games}
        colors={entry.colors ?? ''}
        type={entry.type}
        format={filters.format}
        onRenamed={onRenamed}
      />
    );
  }

  return (
    <MatchupFocus
      opponentDeck={name}
      group={group}
      filters={filters}
      showOwnDecks={!filters.deck}
      renderNameAction={renameAction}
      reloadKey={reloadKey}
      onNotFound={onNotFound}
      backHref={BACK_HASH}
      selfHash={matchupRouteHash(name, { group, filters, tab })}
      tab={tab}
      tabHash={(next) => matchupRouteHash(name, { group, filters, tab: next })}
      onDeckChange={(deck) => replaceAddress(matchupRouteHash(name, { group, filters: { ...filters, deck }, tab: 'sideboard' }))}
    />
  );
}

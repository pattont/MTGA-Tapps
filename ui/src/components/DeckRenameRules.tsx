import { useEffect, useId, useState } from 'react';
import { fetchDeckRenames, removeDeckRename, type DeckRename } from '../api';

function gamesText(games: number): string {
  return `${games} ${games === 1 ? 'game' : 'games'}`;
}

/** Settings → Deck naming: the rename rules made from the Opponents section,
 * each with Remove. Nothing shows while there are none. */
export function DeckRenameRules() {
  const [rules, setRules] = useState<DeckRename[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();

  useEffect(() => {
    const controller = new AbortController();
    fetchDeckRenames(undefined, controller.signal).then(
      (body) => {
        if (!controller.signal.aborted) setRules(body.renames);
      },
      // An older tracker has no rules to list.
      () => undefined,
    );
    return () => controller.abort();
  }, []);

  async function remove(from: string) {
    setBusy(from);
    setError(null);
    try {
      setRules((await removeDeckRename(from)).renames);
    } catch (exc: unknown) {
      setError(exc instanceof Error && exc.message ? exc.message : 'The rename could not be removed.');
    } finally {
      setBusy(null);
    }
  }

  if (rules.length === 0 && !error) {
    return null;
  }
  return (
    <div className="deck-rename-rules">
      {rules.length > 0 ? (
        <>
          <h4 id={headingId} className="deck-rename-rules-title">
            Renamed decks
          </h4>
          <ul className="deck-rename-rules-list" aria-labelledby={headingId}>
            {rules.map((rule) => (
              <li key={rule.from} className="deck-rename-rule">
                <span className="deck-rename-rule-names">
                  {rule.from} → {rule.to}
                </span>
                <span className="deck-rename-rule-games">{gamesText(rule.games)}</span>
                <button
                  type="button"
                  className="deck-rename-rule-remove"
                  aria-label={`Remove the rename of ${rule.from}`}
                  disabled={busy !== null}
                  onClick={() => void remove(rule.from)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {error ? (
        <p className="collection-export-status collection-export-fail" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

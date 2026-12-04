import { Pencil } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createDeckRename, fetchDeckRenames, fetchDeckTypes } from '../api';
import { editorColors, typeOfName } from '../deckNames';
import { DeckModal } from './DeckModal';
import { DeckNameEditor } from './DeckNameEditor';

/** The suggestions' format when the page names none, or one with no deck types:
 * the Matchups section is mostly constructed ladder decks. */
const FALLBACK_FORMAT = 'Standard';

function gamesText(games: number): string {
  return `${games} ${games === 1 ? 'game' : 'games'}`;
}

export interface RenameDeckButtonProps {
  /** The exact name the rule renames. */
  name: string;
  /** Games in view with the name; the dialog shows the server's count once it answers. */
  games: number;
  /** The name's colours (WUBRG letters); the editor's toggles start from them. */
  colors: string;
  /** The name's type part, when the payload sends it. */
  type?: string;
  /** The page's raw format filter, for the editor's suggestions. */
  format?: string;
  /** After a rename: the name the games now carry. */
  onRenamed: (to: string) => void;
}

async function loadTypes(format: string | undefined, signal: AbortSignal): Promise<string[]> {
  const types = format ? await fetchDeckTypes(format, signal) : [];
  return types.length > 0 ? types : fetchDeckTypes(FALLBACK_FORMAT, signal);
}

function RenameDialog({
  name,
  games,
  colors,
  type,
  format,
  opener,
  onClose,
  onRenamed,
}: RenameDeckButtonProps & { opener: HTMLElement | null; onClose: () => void }) {
  const [count, setCount] = useState(games);
  const [types, setTypes] = useState<string[]>([]);
  const [usedTypes, setUsedTypes] = useState<string[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    fetchDeckRenames(name, controller.signal).then(
      (body) => {
        if (controller.signal.aborted) return;
        setUsedTypes(body.used_types);
        if (typeof body.games === 'number') setCount(body.games);
      },
      () => undefined,
    );
    loadTypes(format, controller.signal).then(
      (loaded) => {
        if (!controller.signal.aborted) setTypes(loaded);
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [name, format]);

  return (
    <DeckModal title={`Rename ${name}`} busy={false} onClose={onClose} returnFocus={opener} className="deck-rename-modal">
      <div className="deck-rename-body">
        <DeckNameEditor
          colors={editorColors(colors)}
          type={typeOfName(name, colors, type)}
          types={types}
          usedTypes={usedTypes}
          saveLabel="Rename"
          note={(newName) => (
            <p className="deck-rename-note">
              <b>{gamesText(count)}</b> called {name} will be called <b>{newName}</b>, and so will new ones. Games you
              fixed yourself are not changed. You can undo this in Settings.
            </p>
          )}
          onSave={async (nextColors, nextType) => {
            const body = await createDeckRename(name, nextColors, nextType);
            onClose();
            onRenamed(body.rename?.to ?? name);
          }}
          onCancel={onClose}
        />
      </div>
    </DeckModal>
  );
}

/** "Rename" beside an opponent deck name on its page: a dialog that makes
 * a standing rule renaming the name everywhere, new games too. */
export function RenameDeckButton(props: RenameDeckButtonProps) {
  // The button that opened the dialog, to give focus back when it closes.
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  return (
    <>
      <button
        type="button"
        className="deck-name-change"
        aria-label={`Rename ${props.name}`}
        title={`Rename ${props.name} in every game`}
        onClick={(event) => setOpener(event.currentTarget)}
      >
        <Pencil aria-hidden="true" /> Rename
      </button>
      {opener ? <RenameDialog {...props} opener={opener} onClose={() => setOpener(null)} /> : null}
    </>
  );
}

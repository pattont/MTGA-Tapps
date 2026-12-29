import { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import {
  fetchDeckRenames, fetchDeckTypeOptions, saveGameDeckName,
  type DeckTypeOptions, type MatchupDeckInfo,
} from '../api';
import { colorComboLabel } from '../colorCombos';
import { cardTypeToneClass, typeToneClass } from '../cardTypes';
import { foldName, typeSuggestions } from '../deckNames';
import { formatCardName, formatDateTime, outcomeLabel, outcomeTone } from '../format';
import { primaryType } from '../openingHand';
import { gameRouteHash } from '../routes';
import { Badge } from './Badge';
import { CardLink } from './CardLink';
import { ColorPips } from './ColorPips';
import { DeckModal } from './DeckModal';
import { DeckNameEditor } from './DeckNameEditor';
import 'mana-font/css/mana.min.css';
import './unnamedGames.css';

interface UnnamedGame {
  game_id: string;
  started_at: string;
  deck: string;
  format: string;
  format_label: string;
  outcome: string;
  colors: string;
  cards: string[];
  card_types?: Record<string, string>;
  editable: boolean;
}

interface UnnamedGamesProps {
  query: string;
  matchupDecks?: MatchupDeckInfo[];
  onClose: () => void;
  onChanged: () => void;
  returnFocus: HTMLElement | null;
}

const PAGE_SIZE = 8;
const DEFAULT_CUTOFF = 2;

function groupCards(game: UnnamedGame) {
  const spells: string[] = [];
  const lands: string[] = [];
  for (const name of game.cards) {
    if (primaryType(game.card_types?.[name]) === 'Land') lands.push(name);
    else spells.push(name);
  }
  return { ...game, spells, lands };
}

type GroupedGame = ReturnType<typeof groupCards>;

function SeenCards({ game }: { game: GroupedGame }) {
  if (!game.cards.length) return <div className="unnamed-game-cards">No cards recorded</div>;
  const { spells, lands } = game;
  return (
    <>
      {spells.length > 0 && (
        <div className="unnamed-game-cards">
          {spells.map((card) => {
            const type = primaryType(game.card_types?.[card]);
            return (
              <CardLink previewOnly key={card} cardName={card} className={`mulligan-card ${typeToneClass(type)}`}>
                {Object.hasOwn(cardTypeToneClass, type) && (
                  <i className={`ms ms-${type.toLowerCase()}`} role="img" aria-label={type} />
                )}
                <span>{formatCardName(card)}</span>
              </CardLink>
            );
          })}
        </div>
      )}
      {lands.length > 0 && (
        <div className="unnamed-game-cards unnamed-game-lands">
          <span>Lands</span>
          {lands.map((card) => <CardLink previewOnly key={card} cardName={card} className="mulligan-card type-chip-land" />)}
        </div>
      )}
    </>
  );
}

function NameGame({
  game, matchupDecks, onSave, onCancel,
}: {
  game: UnnamedGame;
  matchupDecks?: MatchupDeckInfo[];
  onSave: (colors: string, type: string) => Promise<void>;
  onCancel: () => void;
}) {
  const editor = useRef<HTMLDivElement>(null);
  const [options, setOptions] = useState<DeckTypeOptions>({ types: [] });
  const [usedTypes, setUsedTypes] = useState<string[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    fetchDeckTypeOptions(game.format, controller.signal, true).then(
      (loaded) => { if (!controller.signal.aborted) setOptions(loaded); },
      () => undefined,
    );
    fetchDeckRenames(undefined, controller.signal).then(
      (loaded) => { if (!controller.signal.aborted) setUsedTypes(loaded.used_types); },
      () => undefined,
    );
    return () => controller.abort();
  }, [game.format]);

  useEffect(() => {
    // Suggestions may add another line after the editor first opens.
    editor.current?.scrollIntoView?.({ block: 'nearest' });
  }, [options, usedTypes]);

  function suggestionsForColors(colors: string) {
    const key = colors || (game.colors === 'C' ? 'C' : '');
    if (!key) return [];
    let ranked = options.by_color?.[key];
    // Older trackers and formats without a ladder list can still use the
    // named opponents on this page, in the format's usual order.
    if (!ranked?.length && matchupDecks) {
      const seen = new Set(matchupDecks
        .filter((deck) => deck.colors === key)
        .map((deck) => foldName(deck.type ?? '')));
      ranked = typeSuggestions(options.types, usedTypes).filter((type) => seen.has(foldName(type)));
    }
    return ranked?.length ? typeSuggestions(ranked.slice(0, 7), ['Non-Meta']) : [];
  }

  return (
    <div className="unnamed-game-editor" ref={editor}>
      <DeckNameEditor
        colors={game.colors}
        type=""
        types={['Non-Meta', ...options.types]}
        suggestionsForColors={suggestionsForColors}
        usedTypes={usedTypes}
        saveLabel="Save name"
        note={<p className="unnamed-editor-note">This names the whole match. Use Non-Meta for an unusual deck.</p>}
        onSave={onSave}
        onCancel={onCancel}
      />
    </div>
  );
}

/** Name previously unidentified decks in the selected Matchups view. */
export function UnnamedGames({ query, matchupDecks, onClose, onChanged, returnFocus }: UnnamedGamesProps) {
  const [games, setGames] = useState<GroupedGame[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [cutoff, setCutoff] = useState(String(DEFAULT_CUTOFF));
  const [ignoreLands, setIgnoreLands] = useState(false);
  const [requestedPage, setPage] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const opener = useRef<HTMLButtonElement | null>(null);
  const count = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/personal-meta/unnamed?${query}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Could not read unnamed games (HTTP ${response.status}).`);
        return await response.json() as { games: UnnamedGame[] };
      })
      .then(({ games: next }) => {
        if (controller.signal.aborted) return;
        setGames(next.map(groupCards));
        setLoading(false);
        setError('');
      }, (reason: unknown) => {
        if (controller.signal.aborted) return;
        setLoading(false);
        setError(reason instanceof Error ? reason.message : 'Could not read unnamed games.');
      });
    return () => controller.abort();
  }, [query, reload]);

  function refresh() {
    setLoading(true);
    setError('');
    setReload((current) => current + 1);
  }

  async function save(game: UnnamedGame, colors: string, type: string) {
    setSaving(true);
    try {
      const answer = await saveGameDeckName(game.game_id, colors, type);
      setNotice(`Saved ${answer.name ?? type} for the match.`);
      setEditing(null);
      count.current?.focus();
      refresh();
      onChanged();
    } finally {
      setSaving(false);
    }
  }

  function changeFilter(value: string, excludeLands = ignoreLands) {
    setCutoff(value);
    setIgnoreLands(excludeLands);
    setPage(0);
    setNotice('');
  }

  function changePage(next: number) {
    setPage(next);
    count.current?.focus();
  }

  const countWithoutLands = ignoreLands && cutoff !== '';
  const cardCount = (game: GroupedGame) => countWithoutLands ? game.spells.length : game.cards.length;
  const filtered = cutoff === '' ? games : games.filter((game) => cardCount(game) > Number(cutoff));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(requestedPage, pages - 1);
  const first = page * PAGE_SIZE;

  return (
    <DeckModal title="Unnamed opponent decks" busy={saving} onClose={onClose} returnFocus={returnFocus} wide className="unnamed-games-modal">
      <div className="unnamed-games-body">
        <div className="unnamed-games-toolbar">
          <label className="unnamed-games-filter">
            More than
            <input type="number" min={0} step={1} placeholder="–" value={cutoff} disabled={Boolean(editing)}
              aria-label="More than this many distinct cards seen"
              onChange={(event) => {
                const input = event.currentTarget;
                if (input.value === '' || input.validity.valid) changeFilter(input.value);
              }} />
            distinct cards seen
          </label>
          {games.some((game) => game.card_types) && (
            <label className="unnamed-games-lands-toggle">
              <input type="checkbox" checked={ignoreLands} disabled={Boolean(editing) || cutoff === ''}
                onChange={(event) => changeFilter(cutoff, event.target.checked)} />
              Exclude lands from count
            </label>
          )}
          <button type="button" className="deck-name-change" disabled={Boolean(editing) || cutoff === ''}
            onClick={() => changeFilter('', false)}>Show all games</button>
          <p role="status" tabIndex={-1} ref={count} className="unnamed-games-count">
            {notice ? <span className="unnamed-games-saved">{notice} </span> : null}
            {loading ? 'Reading games…' : error ? '' : `${filtered.length} of ${games.length} unnamed ${games.length === 1 ? 'game' : 'games'}`}
          </p>
        </div>
        {error ? (
          <p role="alert" className="unnamed-games-error">{error} <button type="button" onClick={refresh}>Try again</button></p>
        ) : !loading && games.length === 0 ? (
          <p className="empty-state">There are no unnamed games in this period.</p>
        ) : !loading && filtered.length === 0 ? (
          <p className="empty-state">
            {games.every(game => game.cards.length <= DEFAULT_CUTOFF) ? (
              <>
                {games.length === 1 ? 'This game showed' : `All ${games.length} games showed`} two or fewer distinct opponent cards
                {games.length > 1 ? ' each' : ''}. That’s too little to reliably identify {games.length === 1 ? 'the deck' : 'the decks'}.
                {' '}Select <strong>Show all games</strong> to review what you saw.
              </>
            ) : 'No games match this filter. Lower the card count or show all games.'}
          </p>
        ) : !loading ? (
          <ol className="unnamed-games-list">
            {filtered.slice(first, first + PAGE_SIZE).map((game) => {
              const isEditing = editing === game.game_id;
              const n = cardCount(game);
              return (
                <li className="unnamed-game" key={game.game_id}>
                  <div className="unnamed-game-row">
                    <div className="unnamed-game-facts">
                      <div className="unnamed-game-title">
                        <Badge tone={outcomeTone(game.outcome)}>{outcomeLabel(game.outcome)}</Badge>
                        <strong>{game.deck}</strong>
                      </div>
                      <small>{formatDateTime(game.started_at)} · {game.format_label}</small>
                    </div>
                    <div className="unnamed-game-colors">
                      <ColorPips colors={game.colors} />
                      <strong>{colorComboLabel(game.colors) ?? 'Colors unknown'}</strong>
                      <span>· {n} {n === 1 ? 'card' : 'cards'}{countWithoutLands ? ' without lands' : ''}</span>
                    </div>
                    <div className="unnamed-game-actions">
                      <a href={gameRouteHash(game.game_id)} target="_blank" rel="noreferrer">Game details<span className="visually-hidden"> (opens a new tab)</span> ↗</a>
                      {game.editable ? (
                        <button type="button" className="deck-name-change" disabled={Boolean(editing)}
                          onClick={(event) => { opener.current = event.currentTarget; setEditing(game.game_id); setNotice(''); }}>
                          <Pencil aria-hidden="true" /> Name deck
                        </button>
                      ) : <small>Editing unavailable</small>}
                    </div>
                  </div>
                  <SeenCards game={game} />
                  {isEditing ? (
                    <NameGame game={game} matchupDecks={matchupDecks} onSave={(colors, type) => save(game, colors, type)} onCancel={() => {
                      setEditing(null);
                      requestAnimationFrame(() => opener.current?.focus());
                    }} />
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : null}
        {!loading && !error && pages > 1 ? (
          <nav className="unnamed-games-pagination" aria-label="Unnamed games pages">
            <button type="button" disabled={page === 0 || Boolean(editing)} onClick={() => changePage(page - 1)}>Previous</button>
            <span>Page {page + 1} of {pages}</span>
            <button type="button" disabled={page + 1 === pages || Boolean(editing)} onClick={() => changePage(page + 1)}>Next</button>
          </nav>
        ) : null}
      </div>
    </DeckModal>
  );
}

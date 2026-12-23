import { useId, useState } from 'react';
import { ArrowDownRight } from 'lucide-react';
import './settingsSearch.css';

const keywords: Record<string, string> = {
  'settings-tracker': 'version games captured last game monitoring player.log path local card db log database health audit reset tracker data',
  'settings-startup': 'launch login start up',
  'settings-updates': 'releases github version upgrade',
  'settings-saved-modes': 'history stats',
  'settings-overlay': 'ingame in game preview customize',
  'settings-buy-on-paper': 'prices stores vendors card kingdom mana pool tcgplayer',
  'settings-creators': 'channels profiles decklists',
  'settings-deck-naming': 'opponent archetypes rename rules renamed decks daily download',
  'settings-ai': 'coach usage requests costs billing spending',
  'settings-ai-provider': 'openai chatgpt anthropic claude gemini google grok xai local ollama lm studio server address',
  'settings-deck-ai': 'automatic opponent deck identification naming',
  'settings-game-review': 'coach second opinion saved answers',
  'settings-sideboard-plan': 'coach sideboarding guide suggestions',
  'settings-losses-review': 'coach loss patterns',
  'settings-post-game-review': 'postgame prompt popup dialog after game victory defeat notes',
  'settings-review-reasons': 'tags wins losses edit add hide rename merge delete custom',
  'settings-sharing': 'social media export destinations clips video PDF',
  'settings-streaming': 'obs streamlabs widgets',
  'settings-backup': 'backups back up move transfer computer',
  'settings-collection-export': 'scan moxfield archidekt csv json card list',
  'settings-restore-defaults': 'reset settings preferences',
};

interface Match {
  label: string;
  path: string;
  section: HTMLElement;
  target: HTMLElement;
}

function normalize(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Read only headings and explicit labels. A card can contain API keys, paths,
// and unsaved form values. Collapsed cards keep their controls in the DOM.
function findSettings(query: string): Match[] {
  const phrase = normalize(query);
  if (!phrase) return [];
  const terms = phrase.split(' ');
  const matches: (Match & { rank: number })[] = [];
  for (const section of document.querySelectorAll<HTMLElement>('section[id^="settings-"]')) {
    const title = section.querySelector('.section-title-row h3')?.textContent;
    if (!title) continue;
    const group = section.closest('.settings-group')?.querySelector('.settings-group-heading')?.textContent;
    function add(label: string, path: string, aliases: string, target: HTMLElement) {
      const name = normalize(label);
      const words = normalize([name, path, aliases].join(' ')).split(' ');
      if (!terms.every((term) => words.some((word) => word.startsWith(term)))) return;
      const rank = name === phrase ? 0 : name.startsWith(phrase) ? 1 : name.includes(phrase) ? 2 : 3;
      matches.push({ label, path, section, target, rank });
    }
    add(title, group ?? 'Settings', keywords[section.id] ?? '', section);
    for (const target of section.querySelectorAll<HTMLElement>('[data-setting]')) {
      const path = group ? `${group} › ${title}` : title;
      add(target.dataset.setting!, path, target.dataset.keywords ?? '', target);
    }
  }
  return matches.sort((a, b) => a.rank - b.rank);
}

function reveal({ section, target }: Match) {
  section.querySelector<HTMLButtonElement>('.section-collapse-button[aria-expanded="false"]')?.click();
  // Wait for Section to unhide the body before measuring or moving focus.
  requestAnimationFrame(() => {
    if (!section.isConnected) return;
    const destination = target.isConnected && !target.closest('[inert]') ? target : section;
    destination.tabIndex = -1;
    destination.addEventListener('blur', () => destination.removeAttribute('tabindex'), { once: true });
    destination.focus({ preventScroll: true });
    destination.scrollIntoView?.({ block: destination === section ? 'start' : 'center' });
  });
}

export function SettingsSearch({ loading }: { loading: boolean }) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<Match[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  function search(text: string) {
    setQuery(text);
    setMatches(findSettings(text));
    setActive(0);
    setOpen(Boolean(text.trim()));
  }

  function choose(match: Match) {
    search('');
    reveal(match);
  }

  return (
    <form
      role="search"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (matches[active]) choose(matches[active]);
      }}
    >
      <div className="card-search-control">
        <input
          type="search"
          role="combobox"
          placeholder="Search settings"
          aria-label="Search settings"
          aria-autocomplete="list"
          aria-controls={open ? listId : undefined}
          aria-expanded={open}
          aria-activedescendant={open && matches.length ? `${listId}-${active}` : undefined}
          autoComplete="off"
          disabled={loading}
          value={query}
          onFocus={() => search(query)}
          onChange={(event) => search(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              search('');
              return;
            }
            if (!matches.length || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
            event.preventDefault();
            const next = (active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
            setActive(next);
            document.getElementById(`${listId}-${next}`)?.scrollIntoView?.({ block: 'nearest' });
          }}
        />
        <button type="submit" disabled={!matches.length}>Search</button>
      </div>
      {open && (
        <div key={query} className="card-search-results settings-results" id={listId} role="listbox" aria-label="Matching settings">
          {!matches.length && <p role="status">No matching settings. Try “overlay” or “backup”.</p>}
          {matches.map((match, index) => (
            <div
              key={`${match.section.id}-${match.label}`}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(match)}
            >
              <span className="card-search-result-name">{match.label}</span>
              <span className="card-search-result-stats">{match.path}</span>
              <ArrowDownRight aria-hidden="true" size={16} />
            </div>
          ))}
        </div>
      )}
    </form>
  );
}

# Deck names: two parts, grouping, AI vocabulary, editing — Implementation Plan

**Goal:** Opponent deck names are always colours plus a type; the Opponents grid groups by archetype; Deck AI answers from a vocabulary; the player can change one match's name and rename a name everywhere.

**Spec:** `docs/plans/opponent_deck_research.md`, section 8b. It is binding: read it before your task. Section 8a describes the Opponents section these tasks extend.

**How to work a task:** read section 8b, the Global Constraints, your task, and `AGENTS.md`'s entries for the files you touch. Write the failing tests first, then the code, run the checks named in the task, commit with a message starting `deck names:`, and write a short report to the path you were given.

## Global Constraints

- Worktree `/Users/travispatton/Repo/MTGA-Tapps-deck-names`, branch `opponent-deck-names`. Never push. Stage files by path; never `git add -A` or `git commit -a`.
- Python: `PYTHONPATH=src /Users/travispatton/Repo/MTGA-Tapps/venv/bin/python ...` from the worktree. Never `pip install -e` there. Full suite: `... -m pytest tests -q --ignore=tests/test_menu_app.py --deselect "tests/test_log_parser.py::test_find_log_path_error_handling"`.
- Node: prefix with `unfunction node npm npx nvm 2>/dev/null; export PATH="$HOME/.nvm/versions/node/v22.13.0/bin:$PATH";` and run from `ui/`. UI checks: `npx vitest run`, `npx tsc -b`, `npm run lint`, `npm run build`. Never commit `ui/dist/`.
- Never start, stop or restart the tracker or the desktop app. Never open a live database for writing; tests build their own under `tmp_path`. A dashboard for looking at pages runs at http://127.0.0.1:8899 from a database copy: read-only use, never restart it.
- Nothing may block live tracking, game end or launch. Background work runs on daemon threads and holds the write lock the way `deck_names_games.py` already does.
- The dashboard never migrates: every reader answers the same on a database without the `deck_match*` columns, without `game_derived`, and without `deck_name_renames`.
- Never bind one SQL parameter per game, and never loop a query per game. A query filtered by `{where}` starts `FROM games g CROSS JOIN ...`.
- With no rename rules and no `user` names, every existing payload stays byte-identical, apart from keys this plan adds.
- Deck AI: at most one request per finished game; no new retry; never on the tracking thread.
- Python: black at line length 100, nothing newer than Python 3.9. TypeScript passes `tsc -b` and eslint.
- UI text: "Colors" (US), "Type", "Change", "Rename", "Not named". Colours in CSS come from the existing variables, never hex. Both themes. Win rates always printed as numbers.
- Never name or compare with other trackers or products in code, comments, tests, documents or commit messages. Never bump a version. Never add a `CLAUDE.md`.

## Review Focus

- A database the tracker has not opened since the update (no columns, no `deck_name_renames`): pages render, the editor's save answers 409 with a clear message, rename endpoints answer 409.
- A rename onto an existing name merges the two; a rule A→B then B→C leaves A→C and B→C; a rule X→X is refused; names differing only in case are one name.
- A `user` name survives the matcher at game end, the re-naming pass after a new file, the one-time colour-word pass and a rename rule on its automatic name.
- Awkward text in a type (`&`, quotes, `#`, leading and trailing spaces, 31 characters, only spaces): trimmed, refused past 30 or when empty, never breaks a URL or a page.
- An older tracker's payload (no `type`, no `group`, no deck-types endpoint): the grid shows exact names, the editor still accepts typed text.

---

### Task 1: Two-part names, types and groups (backend), and Deck AI's vocabulary

**Files:** `src/mtga_tracker/deck_names.py`, `deck_names_games.py`, `colors.py`, `dashboard.py` (`_matchup_deck_info`, `matchup_detail`, the `/api/matchup` route, a new `/api/deck-types` route), `deck_llm.py` and wherever its prompt is built from (the caller that passes seen cards), `tracker_analytics.py` only if the one-time pass needs a watermark constant; tests beside the existing ones (`tests/test_deck_names.py`, `test_deck_names_games.py`, `test_colors.py`, `test_dashboard.py`, the Deck AI tests).

**Produces (later tasks rely on these names):**
- `deck_names.ROLE_TYPES = ("Aggro", "Midrange", "Control", "Ramp", "Combo", "Tempo")`
- `deck_names.split_name(name: str, source: Optional[str] = None) -> Tuple[Optional[str], str]`
- `deck_names.group_of(name: str, source: Optional[str] = None) -> str` (the type alone, or the whole name when the type is one of `ROLE_TYPES`, compared without regard to case; a name with no type part is its own group)
- `deck_names.deck_types(deck_file, pool: str) -> List[str]`
- `deck_names.compose_name(colors: str, type_text: str) -> str` (colour word from WUBRG letters: `color_combo_label` for one to three, `4c`, `5c`, `Colorless` for none; one space; the type trimmed)
- `matchup_decks` entries: `{opponent_deck, colors, source, type, group}`.
- `GET /api/matchup` accepts `opponent_deck` repeated; the body's `opponent_deck` is the first name and it gains `names: [{name, games}]` (the names found, most games first). One name behaves exactly as today.
- `GET /api/deck-types?format=<raw match format>` → `{"types": [...]}` (the file's types for that format's pool; `[]` for a format with no pool).
- The matcher prefixes a colour word when a rule or list name has none; a background pass after launch (resumable, batched, under the same lock as the other naming passes) corrects stored names from sources other than `user` that have none.
- Deck AI: the prompt and reply handling of section 8b part 3. The types offered are `deck_types` for the game's pool, at most 40.

**Tests to write (at least):** `split_name` and `group_of` over: "Mono-Red Aggro", "Mono Red Aggro", "Azorius Flash", "Naya World War Hulk", "5c Legends", "4-Color Control", "Lifegain" (no colour word), "Dune Dinosaurs" with source `list` (colour word) and with source `ai` (none), "Dune Chanter Ramp" with source `ai`, "Azorius Control" (group keeps colours), "mono-white lifegain" (group "lifegain" equals "Lifegain" without regard to case), `""` and None. `deck_types` order and no repeats. The matcher returns "Mono-White Lifegain" for a colourless-named rule when W was seen. The one-time pass fixes a stored bare name, skips `user`, is resumable, and writes nothing on a second run. `matchup_decks` carries `type` and `group`. `/api/matchup` with two names sums both and lists `names`; with one name its body is unchanged apart from `names`. `/api/deck-types` for Standard, for a limited format, and with no file. Deck AI: the prompt lists types and roles and no more than 40; a reply "Jeskai Artifacts" is kept; a reply naming a colour no seen card had is dropped as today; exactly one request is made.

**Checks:** the full Python suite.

### Task 2: Names the player sets (backend)

**Files:** `src/mtga_tracker/analytics.py` (migration 41 and the schema baseline for `deck_name_renames`), `deck_names_games.py` (`shown_name`, `shown_name_sql`, `shown_source_sql`, source ranks, the passes that must skip `user`), `dashboard.py` (routes, `RESET_TABLES`, every reader of the shown name), `backup.py` / the merge code, `live_api.py` and the overlay payload where an in-progress game's name is produced; tests.

**Produces:**
- Sources `user` and `renamed`. `shown_name(deck_match, deck_match_source, deck_archetype, renames=None)` returns `(name, source)` with `user` first and rules applied to every other name; `shown_name_sql(alias, has_columns, has_renames=False)` and `shown_source_sql(...)` are the same rule in SQL, unchanged text when `has_renames` is false. A helper reads the rules once per request (`deck_names_games.renames(conn) -> Dict[str, str]`, keys casefolded; `{}` without the table).
- `POST /api/game/deck-name`, `GET /api/deck-renames` (`{"renames": [{"from", "to", "games"}]}`), `POST /api/deck-renames`, `POST /api/deck-renames/remove`, as section 8b part 4 describes, with the same origin and content-type guard as the other dashboard POSTs, and the response cache made to notice each write.
- Game payload (`/api/game`): the opponent deck name's `source` (including `user` and `renamed`) and, for `renamed`, the automatic name; whether the game can be edited (constructed, columns present).
- `matchup_decks` and `/api/matchup` report sources `user` and `renamed`; a renamed name groups under its new name.

**Tests to write (at least):** every Review Focus line that is backend; `shown_name` against `shown_name_sql` over all combinations including `user` and a rule (extend the existing agreement test); a save writes every opponent row of a Bo3 match and nothing else; reset clears it and the next naming pass names it again; validation (colours outside WUBRG, empty type, 31 characters, a missing game, a Brawl game) answers 400 or 404; wrong origin answers 403; the rename lifecycle (create, list with game counts, repoint, refuse self, remove); payloads identical with an empty table; backup carries the table, merge keeps the local rule, reset empties it; the schema-table test that every table is in exactly one of the reset lists still passes; the live name follows a rule.

**Checks:** the full Python suite; `scripts/dashboard_payloads.py` dump twice on a test database and `diff` prints `0 differ`.

### Task 3: The grid groups by archetype (UI)

**Files:** `ui/src/api.ts`, `ui/src/opponentGrid.ts`, `ui/src/components/OpponentsSection.tsx`, `OpponentGrid.tsx`, `MatchupFocus.tsx`, `MatchupsTable.tsx`, `ui/src/styles.css`, their tests.

**Produces:**
- `MatchupDeckInfo` gains optional `type` and `group`; `fetchMatchupDetail(names: string | string[], ...)`; `MatchupDetail.names?: {name: string; games: number}[]`.
- `buildDeckGrid(rows, info, { grouping })` with `grouping: 'archetype' | 'exact'`; a `GridRow` gains `names: string[]` (the exact names it holds, most games first). Archetype rows use `info[].group`; without it they fall back to exact names. Pips are those of the row's most-faced name; the source tag shows when every name in the row shares one.
- The switch "Group: Archetype | Exact name" beside the search box, remembered in `localStorage` `tapps.overview.opponentsGrouping` (default Archetype), on the Overview and the deck page.
- The focus view takes the row's `names`, shows "Names in this group" (name and games) when there is more than one, and leaves a slot beside the name (one name) or beside each listed name (several) for Task 4's Rename button: a prop `renderNameAction?: (name: string, games: number) => ReactNode`.
- `SOURCE_LABELS` gains `user: 'Yours'` and `renamed: 'Renamed'`.

**Tests to write (at least):** grouping merges "Mono-White Lifegain" and "Orzhov Lifegain" into "Lifegain" and keeps "Azorius Control" apart from "Dimir Control"; totals and cells sum; the fallback without `group`; the switch, its storage and a throwing `localStorage`; search matches a group by its label or any name in it; the focus view requests every name and lists them; tiles use groups; the deck page list groups the same way.

**Checks:** the four UI checks. Then look at http://127.0.0.1:8899 after `npm run build` (Overview `#opponents` and one deck page) at 1440 px in both themes; say in the report what you saw.

### Task 4: The editor and the two buttons (UI)

**Files:** create `ui/src/components/DeckNameEditor.tsx` and its test; `ui/src/api.ts` (fetchers for `/api/deck-types`, `/api/game/deck-name`, `/api/deck-renames` and its remove); `ui/src/components/GameDetailPage.tsx` (the Opponent Deck Type box); `MatchupFocus.tsx` / `OpponentsSection.tsx` / `MatchupsTable.tsx` (Rename through `renderNameAction`); `ui/src/components/SettingsPage.tsx` or the Deck naming card's component (the list of rules with Remove); `ui/src/styles.css`; tests.

**The editor**, as in section 8b part 4 and in the approved sketch (open http://127.0.0.1:8898/buttons.html; its file is `/private/tmp/claude-501/-Users-travispatton-Repo-MTGA-Tapps/1de03d0c-c839-4714-b286-2b63f3c2b3f7/scratchpad/mockup/buttons.html` — take the behaviour and look, not the code): props `{ colors: string; type: string; types: string[]; usedTypes?: string[]; saveLabel: string; note?: ReactNode; onSave(colors, type): Promise<void> | void; onCancel(): void; onReset?(): void }`. Colour toggles are buttons with `aria-pressed`; the type box is a text input (30 characters) labelled "Type" with placeholder "Type anything: Auras, Flash, Discard…"; suggestions are buttons; "Will read: <name>" uses the same colour words as the backend (`colorComboLabel` in `ui/src/colorCombos.ts`, `4c`, `5c`, `Colorless`); Save is disabled while the type is empty; a failed save shows the server's message and keeps the editor open.

**Change** on the game page: a "Change" button in the Opponent Deck Type box when the payload says the game can be edited; saving refetches the game; the detail line reads "Named by you" or "Renamed from <name>"; "Use the automatic name again" only when the source is `user`.

**Rename** in the focus view: a dialog titled "Rename <name>" holding the editor and the sentence "<N> games called <name> will be called <new name>, and so will new ones. Games you fixed yourself are not changed. You can undo this in Settings." After a rename the Overview's data is fetched again and the focus view shows the new name's group.

**Settings → Deck naming:** "Renamed decks" lists each rule as "<from> → <to>" with its games and a Remove button; nothing is shown with no rules.

**Tests to write (at least):** the editor (toggles, typing narrows suggestions, the "Use" suggestion for a new type, Show all, the preview, the 30-character limit, empty type, a failed save); the game page (button present only when editable, save and reset calls, refetch, the detail lines); the rename dialog (the count sentence, the call, refresh, an error shown); the Settings list (shown only with rules, Remove calls and refreshes); a 409 from the server shows its message.

**Checks:** the four UI checks. Then look at http://127.0.0.1:8899 after `npm run build`: you cannot save there for real (it serves a copy and its Python may be older than yours), so check layout only, at 1440 and 1100 px in both themes, and say what you saw.

### Task 5: Documents

Update `AGENTS.md` (the opponent deck names and Opponents entries, the endpoint list, the tables list with `deck_name_renames` and migration 41, the reset lists), `CHANGELOG.md` (the release being prepared: what a player gets, plainly), `README.md`, `docs/DECK_NAMES.md`, `docs/plans/INDEX.md` (the row's built and left lists), and `docs/plans/opponent_deck_research.md` (8b's heading to built on 2026-11-29, and "As built" notes for anything that differs from 8b). Read the code and `git log --oneline 4b03813..HEAD` first; state only what the code does. Documents only: touch nothing under `src/`, `tests/`, `scripts/` or `ui/`.

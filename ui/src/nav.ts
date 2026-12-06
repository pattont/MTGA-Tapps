export interface AppNavItem {
  id: string;
  label: string;
  /** When set, the item navigates to this hash route instead of scrolling to a section. */
  route?: string;
  /** A route styled like a section link, without the gold `nav-route` emphasis. */
  plain?: boolean;
  /**
   * The entry is the page itself, not a section of it: it is always lit, and a
   * click goes to the top of the page and leaves the address as it is.
   */
  page?: boolean;
}

// Live Log is not in this list: it renders as its own highlighted entry
// above the nav in AppShell, colored by tracker state.
export const dashboardNavItems: AppNavItem[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'trend', label: 'Win Rate Trend' },
  { id: 'rank-progress', label: 'Ranked Progress' },
  { id: 'recent-games', label: 'Recent Games' },
  { id: 'decks', label: 'Decks' },
  { id: 'opponents', label: 'Matchups' },
  { id: 'land-drops', label: 'Land Statistics' },
  { id: 'habits', label: 'Habits & Schedule' },
  { id: 'brawl', label: 'Brawl' },
  { id: 'formats', label: 'Formats' },
  { id: 'challenges', label: 'Challenges', route: '#/challenges', plain: true },
  { id: 'days', label: 'Days' },
  { id: 'all-decks', label: 'All Decks', route: '#/decks' },
  { id: 'all-games', label: 'All Games', route: '#/games' },
];
// The Review page is not in this list: it is a launcher tile above Replay in AppShell.

// The Review page (#/review): the way back and the list. Your losses and What
// repeats sit on either side of it on the page, so they need no entry.
export const reviewNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
  { id: 'review-queue', label: 'To review', page: true },
];

// The Review page's wins (#/review?result=wins): nothing is owed, so the list is Wins.
export const reviewWinsNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
  { id: 'review-queue', label: 'Wins', page: true },
];

export const challengesNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
  { id: 'challenges-page', label: 'Challenges', page: true },
];

export const gamesNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
  { id: 'all-games-list', label: 'All Games', page: true },
];

export const decksNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#decks' },
  { id: 'all-decks-list', label: 'All Decks', page: true },
];

export const opponentsNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#opponents' },
  { id: 'opponents-all', label: 'Opponents', page: true },
];

// Database Health and Reset are short pages reached from Settings: the way back is all they need.
export const auditNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
];

export const resetNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
];

export const deckNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
  { id: 'deck-combat', label: 'Combat Profile' },
  { id: 'deck-turn-timing', label: 'Turn Timing' },
  { id: 'deck-draw-quality', label: 'Draw Quality' },
  { id: 'deck-interaction', label: 'Combat & Resources' },
  { id: 'deck-formats', label: 'Formats' },
  { id: 'deck-opponents', label: 'Matchups' },
  { id: 'deck-trend', label: 'Win Rate Trend' },
  { id: 'deck-cards', label: 'Deck List & Card Performance' },
  { id: 'deck-mulligans', label: 'Mulligans' },
  { id: 'deck-lands', label: 'Land Statistics' },
  { id: 'deck-versions', label: 'Decklist Changes' },
  { id: 'deck-games', label: 'Recent Games' },
];

export const gameNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
  { id: 'game-summary', label: 'Summary' },
  { id: 'game-turn-timing', label: 'Turn Timing' },
  { id: 'game-draw-quality', label: 'Draw Quality' },
  { id: 'game-combat', label: 'Combat & Resources' },
  { id: 'game-life', label: 'Life Totals' },
  { id: 'game-opening-hand', label: 'Opening Hand' },
  { id: 'game-deck', label: 'Your Deck' },
  { id: 'game-draws', label: 'Drawn Cards' },
  { id: 'game-played', label: 'Cards Played' },
  { id: 'game-opponent-cards', label: 'Opponent Deck' },
  // Your notes, reasons and bookmarks, with the AI Coach under them when it is on.
  { id: 'game-notes', label: 'Coaching' },
  { id: 'game-timeline', label: 'Timeline' },
];

export const cardNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
  { id: 'card-summary', label: 'Card Summary' },
  { id: 'card-opener-impact', label: 'Opening Hand Impact' },
  { id: 'card-usage-by-side', label: 'Opponent Impact' },
  { id: 'card-usage-comparison', label: 'Played by Side' },
  { id: 'card-multiplicity', label: 'Repeat Draws' },
  { id: 'card-opponent-multiplicity', label: 'Opponent Repeat Draws' },
  { id: 'card-decks', label: 'Your Decks' },
];

export const opponentNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#recent-games' },
  { id: 'opponent-games', label: 'Game History' },
];

// An opponent deck's page (#/matchup/<name>): one short page, so the way back and its name.
export const matchupNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#opponents' },
  { id: 'matchup-summary', label: 'Matchup', page: true },
];

export const deckFinderNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '\u2190 Back to dashboard', route: '#overview' },
  { id: 'deck-finder-browse', label: 'Browse Decks' },
];

export const deckManagerNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
];

export const liveNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
  { id: 'live-scoreboard', label: 'Scoreboard', page: true },
];

export const settingsNavItems: AppNavItem[] = [
  // The Settings page is short and fits on one screen, so the sidebar is just
  // the way back plus a single "Settings" label \u2014 no per-section anchors that
  // wouldn't scroll anywhere anyway.
  { id: 'back-to-dashboard', label: '\u2190 Back to dashboard', route: '#overview' },
  { id: 'settings-tracker', label: 'Settings', page: true },
];

// The Stream Kit page (#/stream-kit): one entry per group of widgets.
export const streamKitNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '\u2190 Back to dashboard', route: '#overview' },
  { id: 'stream-kit-start', label: 'Getting started' },
  { id: 'stream-kit-deck', label: 'Your deck' },
  { id: 'stream-kit-game', label: 'The game' },
  { id: 'stream-kit-record', label: 'Your record' },
  { id: 'stream-kit-breaks', label: 'Breaks' },
];

// The Replay list page (#/replay). The player page (#/replay/<id>) brings
// its own layout and no section nav.
export const replayNavItems: AppNavItem[] = [
  { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
  { id: 'replay-games', label: 'Recent games', page: true },
];

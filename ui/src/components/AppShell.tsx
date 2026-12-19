import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  Bot,
  CalendarClock,
  ChartColumn,
  Coffee,
  Circle,
  ClipboardCheck,
  Crown,
  Clock,
  FileText,
  GalleryVerticalEnd,
  GitBranch,
  Hand,
  Handshake,
  Heart,
  History,
  Info,
  Layers,
  LayoutDashboard,
  List,
  ListOrdered,
  NotebookPen,
  Moon,
  Mountain,
  Play,
  Radio,
  Repeat,
  Repeat2,
  Scale,
  Search,
  Settings,
  Shapes,
  Shield,
  ShieldAlert,
  Sparkles,
  Sun,
  Swords,
  Timer,
  TrendingUp,
  Trophy,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { TRACKER_NAME } from '../branding';
import { dashboardNavItems, type AppNavItem } from '../nav';
import { REPLAY_ROUTE_HASH, REVIEW_ROUTE_HASH, STREAM_KIT_ROUTE_HASH, parseDeckFinderRoute, parseDeckManagerRoute, parseReviewRoute } from '../routes';
import type { ThemeName } from '../theme';
import { buyMeACoffeeUrl } from '../supportLink';
import { CardSearch } from './CardSearch';
import { FeedbackButton } from './FeedbackButton';
import { CollapseToggle } from './CollapseToggle';
import { UpdateBanner, UpdateIndicator, UpdateNotices } from './UpdateIndicator';
import { UpdateStatusContext, useUpdateStatus } from './useUpdateStatus';
import { screenshotVersion as screenshotVersionParam } from '../screenshotVersion';
import { displayVersion } from '../updateStatus';

interface AppShellProps {
  theme: ThemeName;
  onToggleTheme: () => void;
  navItems?: AppNavItem[];
  heading: string;
  pageName?: string;
  search?: ReactNode;
  /** Small label shown after the heading, such as a Beta pill. */
  headingBadge?: ReactNode;
  /** Extra class for the main content area (e.g. the Live Log's
      viewport-filling layout wants less bottom padding). */
  mainClassName?: string;
  children: ReactNode;
}

/** One small icon per nav entry — shown left of the label, and standing in
    for it entirely when the sidebar is collapsed. */
const NAV_ICONS: Record<string, LucideIcon> = {
  'back-to-dashboard': ArrowLeft,
  overview: LayoutDashboard,
  trend: TrendingUp,
  'rank-progress': Trophy,
  'recent-games': History,
  decks: Layers,
  matchups: Scale,
  'land-drops': Mountain,
  habits: CalendarClock,
  brawl: Crown,
  opponents: Swords,
  'opponents-all': Swords,
  formats: Shapes,
  days: Clock,
  challenges: Handshake,
  'challenges-page': Handshake,
  'all-games': List,
  'all-games-list': List,
  'all-decks': Layers,
  'all-decks-list': Layers,
  review: ClipboardCheck,
  'review-losses': ClipboardCheck,
  'review-repeats': Repeat2,
  'audit-summary': FileText,
  'audit-findings': AlertTriangle,
  'audit-danger': ShieldAlert,
  'deck-combat': LayoutDashboard,
  'deck-turn-timing': Timer,
  'deck-draw-quality': Sparkles,
  'deck-interaction': Shield,
  'deck-formats': Shapes,
  'deck-opponents': Swords,
  'deck-trend': TrendingUp,
  'deck-cards': Layers,
  'deck-mana-curve': ChartColumn,
  'deck-mulligans': Repeat,
  'deck-lands': Mountain,
  'deck-versions': GitBranch,
  'deck-games': History,
  'game-summary': FileText,
  'game-turn-timing': Timer,
  'game-draw-quality': Sparkles,
  'game-combat': Swords,
  'game-life': Heart,
  'game-opening-hand': Hand,
  'game-deck': GalleryVerticalEnd,
  'game-draws': Repeat,
  'game-played': Play,
  'game-opponent-cards': Users,
  'game-notes': NotebookPen,
  'game-timeline': ListOrdered,
  'card-summary': FileText,
  'card-opener-impact': Hand,
  'card-usage-by-side': Users,
  'card-usage-comparison': ArrowLeftRight,
  'card-multiplicity': Repeat,
  'card-opponent-multiplicity': Repeat2,
  'card-decks': Layers,
  'opponent-summary': FileText,
  'matchup-summary': Scale,
  'opponent-games': History,
  'settings-tracker': Info,
  'settings-deck-ai': Bot,
  'settings-creators': Users,
  'stream-kit-start': Radio,
  'stream-kit-deck': Layers,
  'stream-kit-game': Swords,
  'stream-kit-record': Trophy,
  'stream-kit-breaks': Coffee,
};

function NavIcon({ id }: { id: string }) {
  const Icon = NAV_ICONS[id] ?? Circle;
  return <Icon aria-hidden="true" className="sidebar-nav-icon" />;
}

type Launcher = 'review' | 'replay' | 'deck-finder' | 'deck-manager';

/** The bottom-left launcher tile for the current page, highlighted while it is open. */
function activeLauncher(hash: string): Launcher | null {
  if (hash === REPLAY_ROUTE_HASH || hash.startsWith(`${REPLAY_ROUTE_HASH}/`) || hash.startsWith(`${REPLAY_ROUTE_HASH}?`)) return 'replay';
  if (parseReviewRoute(hash)) return 'review';
  if (parseDeckFinderRoute(hash)) return 'deck-finder';
  if (parseDeckManagerRoute(hash)) return 'deck-manager';
  return null;
}

function scrollToSection(id: string) {
  if (id === 'overview') {
    window.scrollTo({ top: 0, left: 0 });
    return;
  }
  document.getElementById(id)?.scrollIntoView?.({ block: 'start' });
}

export function AppShell({
  theme,
  onToggleTheme,
  navItems = dashboardNavItems,
  heading,
  pageName = 'Overview',
  search = <CardSearch />,
  headingBadge,
  mainClassName,
  children,
}: AppShellProps) {
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const [showBackToTop, setShowBackToTop] = useState(false);
  // After a nav click, the clicked section stays active briefly even though
  // scroll events fire — otherwise the scroll-spy can immediately override
  // the choice (e.g. for sections near the page bottom).
  const spySuppressedUntilRef = useRef(0);

  function navigateToSection(id: string) {
    spySuppressedUntilRef.current = Date.now() + 700;
    setActiveSection(id);
    scrollToSection(id);
  }
  // Highlight the launcher tile (Review, Replay, Deck Finder, Deck Manager) for the open page.
  const [launcher, setLauncher] = useState(() => activeLauncher(window.location.hash));
  const reviewActive = launcher === 'review';
  const replayActive = launcher === 'replay';
  const finderActive = launcher === 'deck-finder';
  const managerActive = launcher === 'deck-manager';
  const coffeeUrl = buyMeACoffeeUrl();
  useEffect(() => {
    function onHashChange() {
      setLauncher(activeLauncher(window.location.hash));
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const [build, setBuild] = useState<{ version: string; platform?: string } | null>(null);
  // Tracker-side update status, shared with Settings → Updates.
  const update = useUpdateStatus();
  const screenshotVersion = screenshotVersionParam();
  const footerVersion = screenshotVersion ?? build?.version;
  // A build between releases prints "v0.7.9.dev260"; the commit and date stay in the tooltip.
  const shortVersion = displayVersion(footerVersion);
  // Green when the tracker is running (live or idle), red when it is not.
  const [trackerState, setTrackerState] = useState<'live' | 'idle' | 'offline' | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function checkTracker() {
      try {
        const response = await fetch('/api/live?status=1');
        if (!response.ok) {
          return;
        }
        const payload = (await response.json()) as {
          tracker?: { state?: 'live' | 'idle' | 'offline' };
        };
        if (!cancelled && payload.tracker?.state) {
          setTrackerState(payload.tracker.state);
        }
      } catch {
        // The link just keeps its last color.
      }
    }

    void checkTracker();
    const id = window.setInterval(() => {
      if (!document.hidden) {
        void checkTracker();
      }
    }, 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/version')
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { version?: string; platform?: string } | null) => {
        if (!cancelled && payload?.version) {
          setBuild({ version: payload.version, platform: payload.platform });
        }
      })
      .catch(() => {
        // Version display is cosmetic.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function onScroll() {
      setShowBackToTop(window.scrollY > 600);
    }
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('mtga-sidebar-collapsed') === '1';
    } catch {
      return false;
    }
  });

  const toggleSidebar = () => {
    setCollapsed((previous) => {
      const next = !previous;
      try {
        window.localStorage.setItem('mtga-sidebar-collapsed', next ? '1' : '0');
      } catch {
        // Preference just won't persist.
      }
      return next;
    });
  };

  useEffect(() => {
    const sectionIds = navItems.filter((item) => !item.route && !item.page).map((item) => item.id);
    if (!sectionIds.length) return;
    const readSections = () => sectionIds
      .map((id) => document.getElementById(id))
      .filter((element): element is HTMLElement => Boolean(element));
    let sections = readSections();
    // A deck can finish loading without rendering AppShell again. Wait only
    // until the page replaces its loading message with the sections.
    const main = document.getElementById('main-content');
    let pending: MutationObserver | undefined;
    if (!sections.length && main) {
      pending = new MutationObserver(() => {
        sections = readSections();
        if (!sections.length) return;
        pending?.disconnect();
        updateActiveSection();
      });
      pending.observe(main, { childList: true });
    }

    function updateActiveSection() {
      if (!sections.length || Date.now() < spySuppressedUntilRef.current) {
        return;
      }
      if (window.scrollY <= 1) {
        setActiveSection(sections[0].id);
        return;
      }
      const marker = 120;
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 8) {
        // Scrolled to the very bottom: highlight the last section. A short
        // final section (Days) can never win a "closest to the marker"
        // contest, so distance-based picking left it permanently unlit.
        setActiveSection(sections[sections.length - 1].id);
        return;
      }

      let nextSection = sections[0].id;
      for (const section of sections) {
        if (section.getBoundingClientRect().top > marker) {
          break;
        }
        nextSection = section.id;
      }
      setActiveSection(nextSection);
    }

    updateActiveSection();
    window.addEventListener('scroll', updateActiveSection, { passive: true });
    window.addEventListener('resize', updateActiveSection);
    return () => {
      pending?.disconnect();
      window.removeEventListener('scroll', updateActiveSection);
      window.removeEventListener('resize', updateActiveSection);
    };
  }, [navItems, children]);

  return (
    <div className={collapsed ? 'app-layout app-layout-collapsed' : 'app-layout'}>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <aside className="sidebar">
        <CollapseToggle
          collapsed={collapsed}
          side="left"
          label="navigation"
          className="sidebar-toggle"
          onToggle={toggleSidebar}
        />
        {collapsed ? null : (
        <div className="brand-row">
          <a
            aria-label={`${TRACKER_NAME} – Go to overview`}
            className="brand-home"
            href="#overview"
            onClick={(event) => {
              if (
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
              ) {
                return;
              }
              event.preventDefault();
              if (window.location.hash !== '#overview') {
                window.location.hash = '#overview';
              }
              navigateToSection('overview');
            }}
          >
            <h1 className="brand-wordmark">{TRACKER_NAME}</h1>
            <p>Local analytics dashboard</p>
            <div className="mana-row" aria-hidden="true">
              {['W', 'U', 'B', 'R', 'G'].map((color) => (
                <img
                  key={color}
                  alt=""
                  className="mana-pip"
                  height={24}
                  src={`/icons/${color}.svg`}
                  width={24}
                />
              ))}
            </div>
          </a>
        </div>
        )}
        <div className="sidebar-live-block">
          <a
            className={
              trackerState === null
                ? 'sidebar-live-link'
                : trackerState === 'offline'
                  ? 'sidebar-live-link sidebar-live-offline'
                  : 'sidebar-live-link sidebar-live-running'
            }
            href="#/live"
            title={
              trackerState === 'offline'
                ? 'Live Scoreboard — tracker is not running'
                : trackerState
                  ? 'Live Scoreboard — tracker is running'
                  : 'Live Scoreboard'
            }
          >
            <span aria-hidden="true" className="sidebar-live-dot" />
            <span className="sidebar-nav-label">Live Scoreboard</span>
          </a>
          <hr className="sidebar-live-rule" />
        </div>
        <nav aria-label="Dashboard sections">
          {navItems.map((item) => {
            // Icons carry the arrow for back links; drop the text version.
            const label = item.label.replace(/^←\s*/u, '');
            return item.route ? (
              <a
                key={item.id}
                className={item.plain ? undefined : 'nav-route'}
                href={item.route}
                title={label}
              >
                <NavIcon id={item.id} />
                <span className="sidebar-nav-label">{label}</span>
              </a>
            ) : item.page ? (
              // The page itself: lit while the page is open. A click goes to its
              // top and leaves the address (the page and its filters) alone.
              <a
                key={item.id}
                aria-current="page"
                className="active"
                href={window.location.hash || '#'}
                title={label}
                onClick={(event) => {
                  event.preventDefault();
                  window.scrollTo({ top: 0, left: 0 });
                }}
              >
                <NavIcon id={item.id} />
                <span className="sidebar-nav-label">{label}</span>
              </a>
            ) : (
              <a
                key={item.id}
                aria-current={activeSection === item.id ? 'true' : undefined}
                className={activeSection === item.id ? 'active' : undefined}
                href={`#${item.id}`}
                title={label}
                onClick={(event) => {
                  // Pages without the section (the replay player keeps the
                  // dashboard nav) need a real hash change so App re-routes;
                  // replaceState alone fires no hashchange and the click
                  // would be silently ignored.
                  if (!document.getElementById(item.id)) {
                    return;
                  }
                  event.preventDefault();
                  navigateToSection(item.id);
                  // On the Overview, reflect the section in the URL without
                  // re-triggering routing (raw hash assignment would clobber
                  // scroll behavior). A page of its own (`#/deck/...`) keeps its
                  // address: a section id in its place would reload as the Overview.
                  if (window.location.hash.startsWith('#/')) {
                    return;
                  }
                  try {
                    window.history.replaceState(null, '', `#${item.id}`);
                  } catch {
                    // history API unavailable; scrolling still worked.
                  }
                }}
              >
                <NavIcon id={item.id} />
                <span className="sidebar-nav-label">{label}</span>
              </a>
            );
          })}
        </nav>
        {collapsed ? (
          <div className="sidebar-bottom sidebar-bottom-mini">
            <UpdateIndicator collapsed controller={update} />
            <a
              aria-current={reviewActive ? 'page' : undefined}
              aria-label="Review"
              className={`sidebar-deck-finder sidebar-review sidebar-deck-finder-mini${reviewActive ? ' sidebar-review-active' : ''}`}
              href={REVIEW_ROUTE_HASH}
              title="Review your games: losses and wins"
            >
              <ClipboardCheck aria-hidden="true" />
            </a>
            <a
              aria-current={replayActive ? 'page' : undefined}
              aria-label="Replay (Beta)"
              className={`sidebar-replay sidebar-replay-mini replay-wide-only${replayActive ? ' sidebar-replay-active' : ''}`}
              href={REPLAY_ROUTE_HASH}
              title="Watch replays of your games"
            >
              <Play aria-hidden="true" />
            </a>
            <a
              aria-current={finderActive ? 'page' : undefined}
              aria-label="Deck Finder"
              className={`sidebar-deck-finder sidebar-deck-finder-mini${finderActive ? ' sidebar-deck-finder-active' : ''}`}
              href="#/deck-finder"
              title="Deck Finder"
            >
              <Search aria-hidden="true" />
            </a>
            <a aria-current={managerActive ? 'page' : undefined} aria-label="Deck Manager (Beta)" className={`sidebar-deck-finder sidebar-deck-manager sidebar-deck-finder-mini${managerActive ? ' sidebar-deck-manager-active' : ''}`} href="#/deck-manager" title="Deck Manager (Beta)">
              <Layers aria-hidden="true" />
            </a>
            {coffeeUrl ? (
              <a aria-label="Buy me a coffee" className="sidebar-deck-finder sidebar-coffee sidebar-deck-finder-mini" href={coffeeUrl} rel="noreferrer" target="_blank" title="Buy me a coffee">
                <Coffee aria-hidden="true" />
              </a>
            ) : null}
          </div>
        ) : (
          <div className="sidebar-bottom">
            <UpdateIndicator controller={update} />
            <a
              aria-current={reviewActive ? 'page' : undefined}
              className={`sidebar-deck-finder sidebar-review${reviewActive ? ' sidebar-review-active' : ''}`}
              href={REVIEW_ROUTE_HASH}
              title="Review your games: losses and wins"
            >
              <ClipboardCheck aria-hidden="true" />
              <span className="sidebar-nav-label">Review</span>
            </a>
            <a
              aria-current={replayActive ? 'page' : undefined}
              className={`sidebar-replay replay-wide-only${replayActive ? ' sidebar-replay-active' : ''}`}
              href={REPLAY_ROUTE_HASH}
              title="Watch replays of your games"
            >
              <Play aria-hidden="true" />
              <span className="sidebar-nav-label">Replay <span className="sidebar-beta">Beta</span></span>
            </a>
            <a aria-current={finderActive ? 'page' : undefined} className={`sidebar-deck-finder${finderActive ? ' sidebar-deck-finder-active' : ''}`} href="#/deck-finder" title="Browse top decks inside the dashboard">
              <Search aria-hidden="true" />
              <span className="sidebar-nav-label">Deck Finder</span>
            </a>
            <a aria-current={managerActive ? 'page' : undefined} className={`sidebar-deck-finder sidebar-deck-manager${managerActive ? ' sidebar-deck-manager-active' : ''}`} href="#/deck-manager" title="Back up and restore your decks">
              <Layers aria-hidden="true" />
              <span className="sidebar-nav-label">Deck Manager <span className="sidebar-beta">Beta</span></span>
            </a>
            {coffeeUrl ? (
              <a className="sidebar-deck-finder sidebar-coffee" href={coffeeUrl} rel="noreferrer" target="_blank" title="Support Tapps Tracker on Buy Me a Coffee">
                <Coffee aria-hidden="true" />
                <span className="sidebar-nav-label">Buy me a coffee</span>
              </a>
            ) : null}
            <UpdateNotices controller={update} />
            {footerVersion ? (
              <span
                aria-label={`${screenshotVersion ? 'Screenshot' : 'Tracker'} version ${shortVersion.slice(1)}`}
                className="sidebar-version"
                title={shortVersion === `v${footerVersion}` ? undefined : `v${footerVersion}`}
              >
                {shortVersion}
              </span>
            ) : null}
          </div>
        )}
      </aside>
      <main
        className={mainClassName ? `dashboard-main ${mainClassName}` : 'dashboard-main'}
        id="main-content"
      >
        <header className="topbar">
          <h2>{heading}{headingBadge ? <> {headingBadge}</> : null}</h2>
          <div className="topbar-actions">
            {search}
            <button
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              className="topbar-icon-link"
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              type="button"
              onClick={onToggleTheme}
            >
              {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
            </button>
            <a aria-label="Stream Kit" className="topbar-icon-link" href={STREAM_KIT_ROUTE_HASH} title="Stream Kit">
              <Radio aria-hidden="true" />
            </a>
            <FeedbackButton pageName={pageName} build={build} />
            <a aria-label="Settings" className="topbar-icon-link" href="#/settings" title="Settings">
              <Settings aria-hidden="true" />
            </a>
          </div>
        </header>
        <UpdateBanner controller={update} />
        <UpdateStatusContext.Provider value={update}>{children}</UpdateStatusContext.Provider>
      </main>
      {showBackToTop ? (
        <button
          className="back-to-top"
          type="button"
          onClick={() => window.scrollTo({ top: 0, left: 0, behavior: 'auto' })}
        >
          ↑ Back to top
        </button>
      ) : null}
    </div>
  );
}

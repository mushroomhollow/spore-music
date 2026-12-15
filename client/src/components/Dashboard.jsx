import { useState, useEffect, lazy, Suspense } from 'react';
import { Music, LogOut } from 'lucide-react';
import { PlayerProvider } from '../modules/player/PlayerContext';
import PlayerBar from '../modules/player/PlayerBar';
import NowPlaying from '../modules/player/NowPlaying';
import NowPlayingBar from '../modules/player/NowPlayingBar';
import SettingsModal from '../modules/settings/SettingsModal';
import { reportView } from '../modules/metrics/beacon';
import { logout } from '../modules/auth/api';
import { fetchPlaylists } from '../api/playlists';
import api from '../api/client';

const DashboardPage = lazy(() => import('../pages/DashboardPage'));
const ArtistsPage = lazy(() => import('../pages/ArtistsPage'));
const AlbumDetailPage = lazy(() => import('../pages/AlbumDetailPage'));
const ArtistDetailPage = lazy(() => import('../pages/ArtistDetailPage'));
const TrackDetailPage = lazy(() => import('../pages/TrackDetailPage'));
const SearchResultsPage = lazy(() => import('../pages/SearchResultsPage'));
const PlaylistDetailPage = lazy(() => import('../pages/PlaylistDetailPage'));
const PlaylistsPage = lazy(() => import('../pages/PlaylistsPage'));
const PodcastsPage = lazy(() => import('../pages/PodcastsPage'));
const PodcastDetailPage = lazy(() => import('../pages/PodcastDetailPage'));
const AudiobooksPage = lazy(() => import('../pages/AudiobooksPage'));
const AuthorDetailPage = lazy(() => import('../pages/AuthorDetailPage'));
const BookDetailPage = lazy(() => import('../pages/BookDetailPage'));
const PlaceholderPage = lazy(() => import('../pages/PlaceholderPage'));

const TABS = [
  { id: 'music', label: 'Music' },
  { id: 'podcasts', label: 'Podcasts' },
  { id: 'audiobooks', label: 'Audiobooks' },
];

// Sub-tabs shown under the active primary tab. Empty = no sub-tab row.
const SUB_TABS = {
  music: [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'artists', label: 'All Artists' },
    { id: 'playlists', label: 'Playlists' },
  ],
  podcasts: [],
  audiobooks: [],
};

// The version this bundle was built from (vite.config.js defines it from
// VERSION). The header shows it only when it disagrees with what the server
// reports, so a partial upgrade is visible instead of unexplained.
const BUNDLE_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';

export default function Dashboard({ user, onLogout }) {
  const [activeTab, setActiveTab] = useState('music');
  const [activeSubTab, setActiveSubTab] = useState('dashboard');
  const [activePage, setActivePage] = useState('dashboard');
  const [pageParams, setPageParams] = useState({});
  const [showSettings, setShowSettings] = useState(false);
  const [playlists, setPlaylists] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [about, setAbout] = useState(null);

  // ── Server about (version / title / description handshake) ──
  useEffect(() => {
    api.get('/about')
      .then(res => setAbout(res.data))
      .catch(() => { /* about is cosmetic — never break the UI on failure */ });
  }, []);

  // ── Theme management ─────────────────────────────────────
  // Cache for fetched custom themes to avoid re-fetching on every tab switch
  const themeCache = {};

  const clearCustomVars = () => {
    const root = document.documentElement;
    ['accent2', 'dark', 'accent1', 'warn', 'surface1', 'light', 'danger', 'surface2'].forEach(k => {
      root.style.removeProperty(`--color-${k}`);
    });
  };

  const applyCustomTheme = (colors, darkMode) => {
    const root = document.documentElement;
    // Map theme color slots to CSS variables.
    // When darkMode is true, swap dark↔light and accent pairs.
    const map = darkMode
      ? { light: 'dark', dark: 'light', light_accent1: 'accent1', dark_accent1: 'surface1', light_accent2: 'accent2', dark_accent2: 'surface2', warn: 'warn', danger: 'danger' }
      : { dark: 'dark', light: 'light', dark_accent1: 'accent1', light_accent1: 'surface1', dark_accent2: 'accent2', light_accent2: 'surface2', warn: 'warn', danger: 'danger' };
    Object.entries(map).forEach(([slot, cssKey]) => {
      if (colors[slot]) {
        root.style.setProperty(`--color-${cssKey}`, colors[slot]);
      }
    });
  };

  const applyTheme = async (theme) => {
    document.documentElement.classList.remove('theme-dark');
    clearCustomVars();

    if (theme === 'dark') {
      document.documentElement.classList.add('theme-dark');
    } else if (theme && theme !== 'retro') {
      // Custom theme — always fetch fresh, use cache as fallback
      try {
        const mod = await import('../api/themes');
        const t = await mod.fetchTheme(theme);
        if (t?.colors) {
          themeCache[theme] = t;
          applyCustomTheme(t.colors, t.dark_mode);
          return;
        }
      } catch {}
      // Fallback to cache if fetch fails
      if (themeCache[theme]) {
        applyCustomTheme(themeCache[theme].colors, themeCache[theme].dark_mode);
      }
    }
  };

  useEffect(() => {
    import('../modules/settings/api').then(m => m.fetchPreferences())
      .then(p => { if (p?.theme) applyTheme(p.theme); })
      .catch(() => {});
    const handler = (e) => { if (e.detail?.theme) applyTheme(e.detail.theme); };
    window.addEventListener('preference-change', handler);
    return () => window.removeEventListener('preference-change', handler);
  }, []);

  const loadPlaylists = async () => {
    try {
      const data = await fetchPlaylists();
      setPlaylists(data.playlists || []);
    } catch {}
  };

  useEffect(() => { loadPlaylists(); }, []);

  // Which screen this is, for the usage report. The UI has no router, so this is
  // the only place that knows; the beacon never blocks, and with reporting off
  // the server discards it. Settings is a modal over a screen, so it is reported
  // when it opens rather than replacing the screen underneath.
  useEffect(() => { reportView(activePage); }, [activePage]);
  useEffect(() => { if (showSettings) reportView('settings'); }, [showSettings]);

  const navigate = (page, params = {}) => {
    setActivePage(page);
    setPageParams(params);
    // Navigating to a sub-tab home (e.g. delete artist -> 'dashboard') must
    // also switch the sub-tab, or the previous sub-tab's view keeps rendering.
    if (SUB_TABS[activeTab]?.some(s => s.id === page)) {
      setActiveSubTab(page);
    }
  };

  const handleTabClick = (tabId) => {
    const firstSub = SUB_TABS[tabId]?.[0]?.id || tabId;
    setActiveTab(tabId);
    setActiveSubTab(firstSub);
    setActivePage(firstSub);
    setPageParams({});
  };

  const handleSubTabClick = (subTabId) => {
    setActiveSubTab(subTabId);
    setActivePage(subTabId);
    setPageParams({});
  };

  const handleSearch = (e) => {
    e.preventDefault();
    if (searchInput.trim()) {
      setSearchQuery(searchInput.trim());
      navigate('search');
    }
  };

  const handleLogout = async () => {
    try { await logout(); } catch {}
    onLogout();
  };

  const renderPage = () => {
    const fallback = <div className="sm-loading">Loading...</div>;

    // Detail pages (drill-down; tabs + sub-tabs stay visible for back nav)
    switch (activePage) {
      case 'album':
        return <Suspense fallback={fallback}><AlbumDetailPage user={user} albumId={pageParams.albumId} onNavigate={navigate} playlists={playlists} refreshPlaylists={loadPlaylists} /></Suspense>;
      case 'artist':
        return <Suspense fallback={fallback}><ArtistDetailPage user={user} artistId={pageParams.artistId} onNavigate={navigate} /></Suspense>;
      case 'track':
        return <Suspense fallback={fallback}><TrackDetailPage user={user} trackId={pageParams.trackId} onNavigate={navigate} playlists={playlists} refreshPlaylists={loadPlaylists} /></Suspense>;
      case 'search':
        return <Suspense fallback={fallback}><SearchResultsPage user={user} query={searchQuery} onNavigate={navigate} /></Suspense>;
      case 'playlist':
        return <Suspense fallback={fallback}><PlaylistDetailPage user={user} playlistId={pageParams.playlistId} onNavigate={navigate} playlists={playlists} refreshPlaylists={loadPlaylists} /></Suspense>;
      case 'podcast':
        return <Suspense fallback={fallback}><PodcastDetailPage user={user} podcastId={pageParams.podcastId} onNavigate={navigate} /></Suspense>;
      case 'author':
        return <Suspense fallback={fallback}><AuthorDetailPage user={user} authorId={pageParams.authorId} onNavigate={navigate} /></Suspense>;
      case 'book':
        return <Suspense fallback={fallback}><BookDetailPage user={user} bookId={pageParams.bookId} onNavigate={navigate} /></Suspense>;
    }

    // Tab home views — sub-tab driven
    switch (activeTab) {
      case 'music':
        switch (activeSubTab) {
          case 'artists':
            return <Suspense fallback={fallback}><ArtistsPage user={user} onNavigate={navigate} /></Suspense>;
          case 'playlists':
            return <Suspense fallback={fallback}><PlaylistsPage user={user} playlists={playlists} onNavigate={navigate} refreshPlaylists={loadPlaylists} /></Suspense>;
          case 'dashboard':
          default:
            return <Suspense fallback={fallback}><DashboardPage user={user} onNavigate={navigate} playlists={playlists} refreshPlaylists={loadPlaylists} /></Suspense>;
        }
      case 'podcasts':
        return <Suspense fallback={fallback}><PodcastsPage user={user} onNavigate={navigate} /></Suspense>;
      case 'audiobooks':
        return <Suspense fallback={fallback}><AudiobooksPage user={user} onNavigate={navigate} /></Suspense>;
      default:
        return <Suspense fallback={fallback}><DashboardPage user={user} onNavigate={navigate} playlists={playlists} refreshPlaylists={loadPlaylists} /></Suspense>;
    }
  };

  return (
    <PlayerProvider>
      <div className="h-dvh bg-light flex flex-col">
        {/* ── Top bar ── */}
        <header className="shrink-0 bg-surface1/40 px-4 md:px-6 py-2.5 md:py-3 border-b border-accent2/30">
          <div className="flex items-center gap-2 md:gap-4">
            {/* Logo */}
            <span className="text-dark font-bold text-sm shrink-0 whitespace-nowrap">
              <Music size={18} className="inline mr-1" />
              Spore-Music
            </span>

            {/* Search */}
            <form onSubmit={handleSearch} className="flex-1 max-w-md">
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search artists, tracks, albums..."
                className="w-full px-3 py-1.5 rounded-lg bg-light border-2 border-accent2/50 focus:border-accent1 focus:outline-none text-sm text-dark placeholder-accent1/50 transition-colors"
              />
            </form>

            <div className="flex items-center gap-1.5 md:gap-3 shrink-0 ml-auto">
              <span className="hidden sm:inline text-accent1 text-sm">
                <strong className="text-dark">{user.display_name || user.username}</strong>
              </span>
              <button
                onClick={() => setShowSettings(true)}
                className="p-1.5 md:p-2 rounded-lg text-accent1 hover:text-dark hover:bg-accent2/20 transition-colors"
                title="Settings"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
              </button>
              <button
                onClick={handleLogout}
                className="flex items-center gap-1.5 px-3 py-1.5 md:px-4 md:py-2 rounded-lg bg-accent1/20 text-dark hover:bg-accent1/40 transition-colors text-xs md:text-sm font-semibold"
              >
                <LogOut size={14} />
                <span className="hidden sm:inline">Sign Out</span>
              </button>

              {/* Server about — version, plus title/description when set */}
              {about && (about.version || about.title || about.description) && (
                <div className="hidden md:flex flex-col items-end leading-tight text-right border-l border-accent2/30 pl-3 shrink-0 max-w-[420px]">
                  {about.version && about.version !== 'unknown' && (
                    <span className="text-[11px] text-accent1/70 font-mono">
                      server v{about.version}
                      {BUNDLE_VERSION && BUNDLE_VERSION !== about.version && (
                        <span className="text-warn"> · this build is v{BUNDLE_VERSION} — rebuild or restart it</span>
                      )}
                    </span>
                  )}
                  {about.title && (
                    <span className="text-xs font-semibold text-dark truncate w-full" title={about.title}>{about.title}</span>
                  )}
                  {about.description && (
                    <span className="text-[11px] text-accent1/60 truncate w-full" title={about.description}>{about.description}</span>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* ── Tab bar ── */}
        <nav className="shrink-0 bg-surface1/20 border-b border-accent2/30 px-4 md:px-6 overflow-x-auto">
          <div className="flex gap-2 py-3 min-w-0">
            {TABS.map(tab => (
              <button
                key={tab.id}
                onClick={() => handleTabClick(tab.id)}
                className={`px-5 py-1.5 text-base font-bold rounded-full transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-accent1 text-light shadow-sm'
                    : 'text-accent1/70 hover:bg-accent1/10 hover:text-accent1 border border-accent1/20'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </nav>

        {/* ── Sub-tab bar (per active tab) ── */}
        {SUB_TABS[activeTab]?.length > 0 && (
          <nav className="shrink-0 bg-surface1/10 border-b border-accent2/30 px-4 md:px-6 overflow-x-auto">
            <div className="flex gap-2 py-2 min-w-0">
              {SUB_TABS[activeTab].map(sub => (
                <button
                  key={sub.id}
                  onClick={() => handleSubTabClick(sub.id)}
                  className={`px-4 py-1 text-sm font-bold rounded-full transition-colors whitespace-nowrap shrink-0 ${
                    activeSubTab === sub.id
                      ? 'bg-accent2/30 text-dark'
                      : 'text-accent1/60 hover:bg-accent1/10 hover:text-accent1'
                  }`}
                >
                  {sub.label}
                </button>
              ))}
            </div>
          </nav>
        )}

        {/* ── Content (Now Playing overlays exactly this area) ── */}
        <div className="relative flex-1 min-h-0 overflow-hidden">
          <main className="h-full overflow-hidden p-4 md:p-6">
            {renderPage()}
          </main>
          <NowPlaying />
        </div>

        {/* ── Now Playing toggle bar + player bar ── */}
        <NowPlayingBar />
        <PlayerBar />
      </div>

      {/* ── Settings modal ── */}
      {showSettings && (
        <SettingsModal user={user} onClose={() => setShowSettings(false)} />
      )}
    </PlayerProvider>
  );
}

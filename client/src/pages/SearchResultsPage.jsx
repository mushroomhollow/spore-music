import { useState, useEffect } from 'react';
import { ArrowLeft, Music, User, Disc3 } from 'lucide-react';
import { searchMusic } from '../modules/library/api';

const TYPE_ICONS = {
  artist: User,
  track: Music,
  album: Disc3,
};

const TYPE_LABELS = {
  artist: 'Artists',
  track: 'Tracks',
  album: 'Albums',
};

import { formatDuration } from '../utils/formatDuration';

export default function SearchResultsPage({ query, onNavigate }) {
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!query) return;
    setLoading(true);
    setError(null);

    searchMusic(query, { limit: 999 })
      .then(data => {
        const list = data.results || data.artists || data.tracks || data.albums || data || [];
        setResults(Array.isArray(list) ? list : []);
      })
      .catch(err => {
        console.error('Search failed:', err);
        setError('Search failed. Please try again.');
      })
      .finally(() => setLoading(false));
  }, [query]);

  // Group results by type
  const grouped = { artist: [], track: [], album: [] };
  results.forEach(r => {
    const type = r.type || 'track';
    if (grouped[type]) {
      grouped[type].push(r);
    } else {
      grouped.track.push(r);
    }
  });

  const handleResultClick = (result) => {
    const type = result.type || 'track';
    if (type === 'artist') {
      onNavigate('artist', { artistId: result.id });
    } else if (type === 'album') {
      onNavigate('album', { albumId: result.id });
    } else {
      onNavigate('track', { trackId: result.id });
    }
  };

  if (!query) {
    return (
      <div className="flex items-center justify-center h-full text-accent1/50 text-sm">
        Enter a search term to find music.
      </div>
    );
  }

  if (loading) {
    return (
      <div className="sm-loading">
        Searching...
      </div>
    );
  }

  if (error) {
    return (
      <div className="sm-error-state">
        <p className="text-danger text-sm">{error}</p>
        <button
          onClick={() => onNavigate('dashboard')}
          className="sm-btn-primary"
        >
          <ArrowLeft size={16} /> Back
        </button>
      </div>
    );
  }

  const totalResults = results.length;
  const hasAnyResults = Object.values(grouped).some(g => g.length > 0);

  return (
    <div className="sm-page">
      {/* Back button */}
      <button
        onClick={() => onNavigate('dashboard')}
        className="flex items-center gap-1.5 text-accent1 hover:text-dark transition-colors text-sm font-semibold mb-4"
      >
        <ArrowLeft size={16} /> Back
      </button>

      <h1 className="text-lg font-bold text-dark mb-1">
        Results for "{query}"
      </h1>
      <p className="text-accent1 text-xs mb-5">{totalResults} result{totalResults !== 1 ? 's' : ''}</p>

      {!hasAnyResults ? (
        <div className="flex flex-col items-center justify-center py-12 text-accent1/50">
          <Music size={40} className="mb-3 opacity-40" />
          <p className="text-sm">No results found.</p>
        </div>
      ) : (
        // Artists first, then tracks, then albums
        <div className="space-y-6">
          {['artist', 'track', 'album'].map(type => {
            const items = grouped[type];
            if (items.length === 0) return null;
            const Icon = TYPE_ICONS[type];

            return (
              <section key={type}>
                <h2 className="text-sm font-bold text-dark uppercase tracking-wider mb-2 flex items-center gap-2">
                  <Icon size={14} className="text-accent1" />
                  {TYPE_LABELS[type]}
                  <span className="text-accent1/50 font-normal normal-case text-xs">({items.length})</span>
                </h2>
                <div className="space-y-1">
                  {items.map(result => (
                    <button
                      key={`${type}-${result.id}`}
                      onClick={() => handleResultClick(result)}
                      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-accent1/10 transition-colors text-left group"
                    >
                      <Icon size={18} className="text-accent2 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <span className="block text-sm font-semibold text-dark truncate">
                          {result.title || result.name}
                        </span>
                        {(result.artist_name || (type === 'track' && result.album_title)) && (
                          <span className="text-xs text-accent1 truncate block">
                            {result.artist_name}
                            {result.artist_name && result.album_title && ' · '}
                            {result.album_title && `from ${result.album_title}`}
                          </span>
                        )}
                      </div>
                      {type === 'track' && result.duration && (
                        <span className="sm-row-meta">
                          {formatDuration(result.duration, '--:--')}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

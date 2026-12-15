import { Play, Star } from 'lucide-react';
import { getTileColor } from '../../utils/theme';

/**
 * Shared grid tile used across dashboard sections and detail pages.
 * Content-controlled: pass onPlay / onUnstar / actions / badge to show
 * those overlays — visibility is decided by the calling page, not here.
 *
 * @param {Object} item - { id, name, type, artist_name, artist_id, has_cover_art, track_album_id }
 * @param {Function} [onNavigate] - tile click handler (opens details page)
 * @param {Function} [onPlay] - (item, e) => plays; renders the centered play button
 * @param {Function} [onUnstar] - (item, e) => unfavorites; renders the top-right unstar button
 * @param {Array} [actions] - desktop-only top-right action cluster buttons (admin tools, star, etc.)
 * @param {ReactNode} [badge] - optional overlay badge (e.g. missing-tracks indicator)
 * @param {ReactNode} [bottomSub] - optional subtitle under the title in the bottom bar
 * @param {boolean} [largeLabel] - single large top label (playlists, artists) instead of artist/title split
 */
export default function MediaTile({
  item,
  onNavigate,
  onPlay,
  onUnstar,
  actions = [],
  badge,
  bottomSub,
  largeLabel = false,
}) {
  // image_url override: caller-resolved fallback chain (e.g. book → series →
  // author cover). When unset, fall back to the type-based URL building.
  const backgroundImage = item.image_url
    ? `url(${item.image_url})`
    : item.type === 'album' && item.has_cover_art
      ? `url(/api/images/album/${item.id})`
      : item.type === 'track' && item.has_cover_art && item.track_album_id
        ? `url(/api/images/album/${item.track_album_id})`
        : item.type === 'podcast' && item.has_cover_art
          ? `url(/api/images/podcast/${item.id})`
          : item.type === 'author' && item.has_cover_art
            ? `url(/api/images/author/${item.id})`
            : item.type === 'book' && item.has_cover_art
              ? `url(/api/images/book/${item.id})`
              : item.type === 'book' && item.author_has_cover_art
                ? `url(/api/images/author/${item.author_id})`
                : item.artist_id ? `url(/api/images/artist/${item.artist_id})` : undefined;

  return (
    <div
      onClick={() => onNavigate?.(item)}
      className="sm-tile group cursor-pointer"
      style={{
        backgroundColor: getTileColor(item.id),
        backgroundImage,
      }}
      aria-label={item.name}
    >
      {onUnstar && (
        <button
          onClick={e => onUnstar(item, e)}
          className="absolute top-2 right-2 z-10 p-2 rounded-lg bg-black/60 text-warn hover:text-warn hover:bg-black/80 transition-colors leading-none"
          title="Remove from favorites"
        >
          <Star size={14} fill="currentColor" />
        </button>
      )}

      {actions.length > 0 && (
        <div className="absolute top-2 right-2 z-10 hidden md:flex items-center gap-1">
          {actions}
        </div>
      )}

      {onPlay && (
        <button
          onClick={e => onPlay(item, e)}
          className="hidden md:flex absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-10 w-24 h-24 items-center justify-center rounded-full bg-black/20 text-white hover:bg-accent1/90 hover:text-light backdrop-blur-sm transition-colors"
          title="Play"
        >
          <Play size={44} fill="currentColor" />
        </button>
      )}

      {badge}

      {largeLabel ? (
        <div className="sm-tile-bar-top-lg">
          <span className="text-lg font-bold text-white drop-shadow-sm leading-tight text-left break-words">
            {item.name}
          </span>
        </div>
      ) : (
        <>
          <div className="sm-tile-bar-top">
            <span className="sm-tile-label">
              {item.artist_name || 'Unknown'}
            </span>
          </div>
          <div className="sm-tile-bar-bottom">
            <div className="flex-1 min-w-0">
              <span className="sm-tile-label flex-1 min-w-0 block">
                {item.name}
              </span>
              {bottomSub}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

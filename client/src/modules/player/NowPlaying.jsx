import { useEffect, useRef } from 'react';
import { Music, Play, Pause } from 'lucide-react';
import { usePlayer } from './PlayerContext';
import NowPlayingBar from './NowPlayingBar';
import Visualizer from './Visualizer';
import useCoverFallback from './useCoverFallback';
import { formatDuration } from '../../utils/formatDuration';

// Full-height Now Playing view. It covers the content area only — between the
// top navigation tabs and the toggle bar above the player bar — so the nav and
// the transport controls stay available. Expanded/collapsed from the
// NowPlayingBar above the player bar (this panel has no close button of its
// own; Escape also collapses it).
//
// Layout: the track + queue live in a column capped at 800px; the space to
// its right is reserved for the music visualizer, so that column stays empty
// for now. On narrow screens the visualizer column is dropped and the queue
// takes the full width.
export default function NowPlaying() {
  const {
    currentTrack, queue, queueIndex, playing,
    nowPlayingOpen, closeNowPlaying, playIndex,
  } = usePlayer();
  const currentRowRef = useRef(null);
  // Album art → artist image → icon (shared with the visualizer's Off view).
  const cover = useCoverFallback(currentTrack);

  // Escape closes the view.
  useEffect(() => {
    if (!nowPlayingOpen) return;
    const onKey = (e) => { if (e.key === 'Escape') closeNowPlaying(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nowPlayingOpen, closeNowPlaying]);

  // Bring the current track into view whenever the view opens or the track changes.
  useEffect(() => {
    if (nowPlayingOpen && currentRowRef.current) {
      currentRowRef.current.scrollIntoView({ block: 'center' });
    }
  }, [nowPlayingOpen, queueIndex, currentTrack]);

  if (!currentTrack) return null;

  return (
    <div
      aria-hidden={!nowPlayingOpen}
      className={`absolute inset-0 z-40 bg-light flex flex-col transition-transform duration-300 ease-out
        ${nowPlayingOpen ? 'translate-y-0' : 'translate-y-full pointer-events-none'}`}
    >
      {/* Header bar travels up with the view — it is the same bar that sits
          above the player bar when collapsed. */}
      <NowPlayingBar variant="top" />

      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        {/* ── Left: current track + queue ── */}
        <div className="flex flex-col min-h-0 w-full md:max-w-[800px] md:flex-1">
          {/* Current track */}
          <div className="shrink-0 flex items-center gap-4 px-4 md:px-6 py-4 border-b border-accent2/20">
            <div className="w-20 h-20 md:w-24 md:h-24 rounded-xl overflow-hidden bg-accent1/10 shrink-0 flex items-center justify-center">
              {cover.src ? (
                <img
                  src={cover.src}
                  alt=""
                  className="w-full h-full object-cover"
                  onError={cover.onError}
                />
              ) : (
                <Music size={32} className="text-accent1/50" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-lg md:text-xl font-semibold text-dark truncate">{currentTrack.title}</p>
              <p className="text-sm md:text-base text-accent1/80 truncate">
                {currentTrack.artist_name || 'Unknown'}
              </p>
              {currentTrack.album_title && (
                <p className="text-xs md:text-sm text-accent1/60 truncate">{currentTrack.album_title}</p>
              )}
              <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-accent1/70">
                {playing ? <Play size={10} /> : <Pause size={10} />}
                {playing ? 'Playing' : 'Paused'}
              </span>
            </div>
          </div>

          {/* Queue: played + current + up next */}
          <div className="shrink-0 flex items-baseline gap-2 px-4 md:px-6 pt-2 pb-1">
            <h3 className="text-xs font-bold uppercase tracking-wider text-dark">Queue</h3>
            <span className="text-[11px] text-accent1/60">
              {queue.length} track{queue.length === 1 ? '' : 's'}
              {queue.length > 0 && ` · ${queueIndex + 1} of ${queue.length}`}
            </span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto pb-3">
            {queue.length === 0 ? (
              <p className="px-4 md:px-6 py-3 text-sm text-accent1/60">Nothing in the queue.</p>
            ) : (
              queue.map((t, i) => {
                const isCurrent = i === queueIndex;
                const isPlayed = i < queueIndex;
                return (
                  <button
                    key={`${t.id}-${i}`}
                    ref={isCurrent ? currentRowRef : null}
                    onClick={() => playIndex(i)}
                    className={`w-full flex items-center gap-3 px-4 md:px-6 py-2 text-left transition-colors
                      ${isCurrent
                        ? 'bg-accent1/15 border-l-2 border-accent1'
                        : isPlayed
                          ? 'border-l-2 border-transparent hover:bg-accent1/10 opacity-50'
                          : 'border-l-2 border-transparent hover:bg-accent1/10'}`}
                    title={isCurrent ? 'Currently playing' : 'Play this track'}
                  >
                    <span className={`w-6 text-xs tabular-nums shrink-0 ${isCurrent ? 'text-accent1 font-semibold' : 'text-accent1/50'}`}>
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm truncate ${isCurrent ? 'text-dark font-semibold' : 'text-dark'}`}>
                        {t.title}
                      </span>
                      <span className="block text-xs text-accent1/70 truncate">
                        {t.artist_name || 'Unknown'}
                      </span>
                    </span>
                    {isCurrent && (
                      <span className="shrink-0 flex items-center gap-1 text-[11px] text-accent1">
                        {playing ? <Play size={10} /> : <Pause size={10} />} Now playing
                      </span>
                    )}
                    {t.duration_seconds ? (
                      <span className="text-xs text-accent1/50 tabular-nums shrink-0">
                        {formatDuration(t.duration_seconds)}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* ── Right: music visualizer ── */}
        <div className="hidden md:flex flex-1 min-h-0 border-l border-accent2/20 p-4 md:p-6">
          <Visualizer />
        </div>
      </div>
    </div>
  );
}

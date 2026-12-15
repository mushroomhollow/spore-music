import { ChevronLeft, ChevronRight, Play, Pause, Volume2, Music } from 'lucide-react';
import { usePlayer } from './PlayerContext';
import { useState, useEffect, useRef, useCallback } from 'react';
import { formatDuration } from '../../utils/formatDuration';

export default function PlayerBar() {
  const {
    currentTrack, playing, currentTime, duration, volume,
    togglePlay, seek, next, prev, setVolume,
  } = usePlayer();
  const [dragging, setDragging] = useState(false);
  const [dragTime, setDragTime] = useState(0);
  const barRef = useRef(null);

  const displayTime = dragging ? dragTime : currentTime;
  const progress = duration > 0 ? (displayTime / duration) * 100 : 0;

  const getPercent = useCallback((clientX) => {
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }, []);

  const handleSeek = useCallback((e) => {
    const pct = getPercent(e.clientX);
    setDragTime(pct * duration);
  }, [duration, getPercent]);

  const handleSeekEnd = useCallback((e) => {
    if (!dragging) return;
    const pct = getPercent(e.clientX);
    seek(pct * duration);
    setDragging(false);
  }, [dragging, duration, getPercent, seek]);

  // Window-level mouseup — catches releases anywhere
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e) => {
      const pct = getPercent(e.clientX);
      setDragTime(pct * duration);
    };
    const onUp = (e) => {
      const pct = getPercent(e.clientX);
      seek(pct * duration);
      setDragging(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging, duration, getPercent, seek]);

  if (!currentTrack) {
    return (
      <div className="shrink-0 bg-surface1 border-t border-accent1/30 px-4 md:px-6 py-3">
        <div className="flex items-center justify-center text-dark/50 text-base py-2">
          <Music size={20} className="mr-2" />
          No track selected
        </div>
      </div>
    );
  }

  return (
    <div className="shrink-0 bg-surface1 border-t border-accent1/30 px-4 md:px-6 py-3">
      {/* Progress bar */}
      <div
        ref={barRef}
        className="relative h-10 bg-dark rounded-full mb-3 cursor-pointer group"
        onMouseDown={(e) => { setDragging(true); handleSeek(e); }}
        onMouseMove={(e) => dragging && handleSeek(e)}
      >
        <div
          className="absolute left-0 top-0 h-full bg-accent1 rounded-full transition-all"
          style={{ width: `${progress}%` }}
        />
        {/* Thumb dot */}
        <div
          className="absolute top-1/2 -translate-y-1/2 w-4 h-4 bg-light rounded-full shadow-md opacity-0 group-hover:opacity-100 transition-opacity"
          style={{ left: `calc(${progress}% - 8px)` }}
        />
      </div>

      <div className="flex items-center gap-4">
        {/* Now playing info */}
        <div className="flex-1 min-w-0">
          <p className="text-base font-semibold text-dark truncate">
            {currentTrack.title}
          </p>
          <p className="text-sm text-accent1/80 truncate">
            {currentTrack.artist_name || 'Unknown'}
          </p>
        </div>

        {/* Time */}
        <span className="text-sm text-accent1/50 hidden sm:block w-20 text-right tabular-nums">
          {formatDuration(displayTime, '0:00')} / {formatDuration(duration, '0:00')}
        </span>

        {/* Controls */}
        <div className="flex items-center gap-3">
          <button onClick={prev} className="p-1.5 text-accent1/70 hover:text-accent1 transition-colors" title="Previous">
            <ChevronLeft size={24} />
          </button>
          <button
            onClick={togglePlay}
            className="p-2.5 rounded-full bg-accent1 text-light hover:bg-accent1/80 transition-colors"
            title={playing ? 'Pause' : 'Play'}
          >
            {playing ? <Pause size={22} /> : <Play size={22} />}
          </button>
          <button onClick={next} className="p-1.5 text-accent1/70 hover:text-accent1 transition-colors" title="Next">
            <ChevronRight size={24} />
          </button>
        </div>

        {/* Volume */}
        <div className="hidden sm:flex items-center gap-2 w-28">
          <Volume2 size={16} className="text-accent1/70 shrink-0" />
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={volume}
            onChange={(e) => setVolume(parseFloat(e.target.value))}
            className="w-full h-1.5 bg-accent1/20 rounded-full appearance-none cursor-pointer
              [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4
              [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-accent1
              [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:rounded-full
              [&::-moz-range-thumb]:bg-accent1 [&::-moz-range-thumb]:border-none"
          />
        </div>
      </div>
    </div>
  );
}

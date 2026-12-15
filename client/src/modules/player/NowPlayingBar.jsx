import { ChevronDown, ChevronUp } from 'lucide-react';
import { usePlayer } from './PlayerContext';

// Full-width expand/collapse bar for the Now Playing view. It moves with the
// view: collapsed it sits directly above the player bar (variant="bottom"),
// expanded it is the header at the top of the Now Playing panel, just under
// the main navigation (variant="top"). The entire bar is one button.
export default function NowPlayingBar({ variant = 'bottom' }) {
  const { currentTrack, nowPlayingOpen, toggleNowPlaying } = usePlayer();

  if (!currentTrack) return null;
  // The top copy only exists while expanded. The bottom copy stays mounted
  // while expanded but invisible, so the player bar below it does not jump.
  if (variant === 'top' && !nowPlayingOpen) return null;
  const hidden = variant === 'bottom' && nowPlayingOpen;

  const Icon = nowPlayingOpen ? ChevronDown : ChevronUp;
  const edge = variant === 'top'
    ? 'border-b border-accent2/20'
    : 'border-t border-accent1/30';

  return (
    <button
      onClick={toggleNowPlaying}
      aria-expanded={nowPlayingOpen}
      aria-hidden={hidden}
      tabIndex={hidden ? -1 : 0}
      title={nowPlayingOpen ? 'Minimize now playing' : 'Expand now playing'}
      className={`shrink-0 w-full flex items-center justify-center gap-2 px-4 py-1.5
        bg-surface1 ${edge} text-xs font-semibold uppercase tracking-wider
        text-dark hover:bg-accent1/10 transition-colors ${hidden ? 'invisible' : ''}`}
    >
      <Icon size={14} />
      <span>Now Playing</span>
      <Icon size={14} />
    </button>
  );
}

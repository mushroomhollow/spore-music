import { useEffect, useState } from 'react';

// Album cover → artist image → none, with the fallback chain reset per track.
// Shared by the Now Playing panel and the visualizer's "Off" view so both
// resolve artwork the same way.
export default function useCoverFallback(track) {
  const [step, setStep] = useState(0);

  useEffect(() => { setStep(0); }, [track?.id]);

  const candidates = [
    track?.album_id ? `/api/images/album/${track.album_id}` : null,
    track?.artist_id ? `/api/images/artist/${track.artist_id}` : null,
  ].filter(Boolean);

  return {
    src: candidates[step] || null,
    onError: () => setStep((s) => s + 1),
  };
}

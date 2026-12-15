import { createContext, useContext, useState, useRef, useCallback, useEffect } from 'react';

const PlayerContext = createContext(null);

export function PlayerProvider({ children }) {
  const audioRef = useRef(null);
  const audioCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const [analyser, setAnalyser] = useState(null);
  const [currentTrack, setCurrentTrack] = useState(null);
  const [queue, setQueue] = useState([]);
  const [queueIndex, setQueueIndex] = useState(-1);
  const queueRef = useRef([]);
  const queueIndexRef = useRef(-1);
  const pendingSeekRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(() => {
    const saved = localStorage.getItem('spore_music_volume');
    return saved !== null ? parseFloat(saved) : 0.7;
  });

  // Load a track into the audio element and start playing.
  // Queue items may carry stream_url (custom endpoint, e.g. podcast
  // episodes) and resume_at (seek there once metadata loads).
  const loadTrack = useCallback((track) => {
    const audio = audioRef.current;
    if (!audio) return;
    pendingSeekRef.current = track.resume_at || null;
    audio.src = track.stream_url || `/api/stream/${track.id}`;
    audio.play().catch(() => {});
  }, []);

  // Apply a pending resume seek once the new source's metadata is ready.
  const applyPendingSeek = useCallback(() => {
    const audio = audioRef.current;
    if (pendingSeekRef.current !== null && audio) {
      audio.currentTime = pendingSeekRef.current;
      pendingSeekRef.current = null;
    }
  }, []);

  // Create audio element once on mount, wire ALL events
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';
    audioRef.current = audio;

    // Web Audio graph for the visualizer: element → analyser → speakers.
    // Created once per page load (a media element can only be wrapped once),
    // with a fixed-size analyser so the visualizer reads into a preallocated
    // buffer instead of allocating every frame.
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        const src = ctx.createMediaElementSource(audio);
        const an = ctx.createAnalyser();
        an.fftSize = 1024;
        an.smoothingTimeConstant = 0.75;
        src.connect(an);
        an.connect(ctx.destination);
        audioCtxRef.current = ctx;
        analyserRef.current = an;
        setAnalyser(an);
      }
    } catch (e) {
      console.warn('[Player] Web Audio unavailable — visualizer disabled', e);
    }

    const onTimeUpdate = () => setCurrentTime(audio.currentTime);
    const onDurationChange = () => setDuration(audio.duration || 0);
    const onPlay = () => {
      setPlaying(true);
      // Autoplay policy leaves the context suspended until a user gesture.
      const ctx = audioCtxRef.current;
      if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    };
    const onPause = () => setPlaying(false);
    const onLoadedMetadata = () => applyPendingSeek();
    const onEnded = () => {
      const idx = queueIndexRef.current;
      const q = queueRef.current;
      if (idx < q.length - 1) {
        const nextIdx = idx + 1;
        const track = q[nextIdx];
        if (track && audioRef.current) {
          queueIndexRef.current = nextIdx;
          setQueueIndex(nextIdx);
          setCurrentTrack(track);
          loadTrack(track);
        }
      }
    };
    const onError = () => {
      console.error('[Player] Audio error');
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('durationchange', onDurationChange);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('durationchange', onDurationChange);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      audio.pause();
      audio.src = '';
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
        analyserRef.current = null;
      }
    };
  }, [applyPendingSeek, loadTrack]);

  // Sync volume
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
    localStorage.setItem('spore_music_volume', volume);
  }, [volume]);

  // Auto-save listening progress for items that carry a progress_url
  // (podcast episodes). Music tracks have no progress_url → no-op.
  // Saves every 5s, on pause, and once more on track switch / unmount
  // (the ended handler swaps tracks, so this also flushes completion).
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack?.progress_url) return;

    const save = () => {
      const pos = Math.floor(audio.currentTime || 0);
      const dur = Math.floor(audio.duration || 0);
      if (pos <= 0) return;
      fetch(currentTrack.progress_url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ position_seconds: pos, duration_seconds: dur }),
      }).catch(() => {});
    };

    const timer = setInterval(save, 5000);
    audio.addEventListener('pause', save);
    return () => {
      clearInterval(timer);
      audio.removeEventListener('pause', save);
      save(); // flush final position
    };
  }, [currentTrack]);

  const playIndex = useCallback((idx) => {
    const track = queueRef.current[idx];
    if (!track || !audioRef.current) return;
    queueIndexRef.current = idx;
    setQueueIndex(idx);
    setCurrentTrack(track);
    loadTrack(track);
  }, [loadTrack]);

  const play = useCallback((trackOrList) => {
    if (Array.isArray(trackOrList)) {
      queueRef.current = trackOrList;
      queueIndexRef.current = 0;
      setQueue(trackOrList);
      setQueueIndex(0);
      if (trackOrList.length > 0) {
        setCurrentTrack(trackOrList[0]);
        loadTrack(trackOrList[0]);
      }
    } else {
      queueRef.current = [trackOrList];
      queueIndexRef.current = 0;
      setQueue([trackOrList]);
      setQueueIndex(0);
      setCurrentTrack(trackOrList);
      loadTrack(trackOrList);
    }
  }, [loadTrack]);

  const togglePlay = useCallback(() => {
    if (!audioRef.current || !currentTrack) return;
    if (audioRef.current.paused) {
      audioRef.current.play().catch(() => {});
    } else {
      audioRef.current.pause();
    }
  }, [currentTrack]);

  const seek = useCallback((time) => {
    if (audioRef.current) {
      audioRef.current.currentTime = time;
      setCurrentTime(time);
    }
  }, []);

  const next = useCallback(() => {
    const idx = queueIndexRef.current;
    const q = queueRef.current;
    if (idx < q.length - 1) playIndex(idx + 1);
  }, [playIndex]);

  const prev = useCallback(() => {
    const idx = queueIndexRef.current;
    if (currentTime > 3) {
      seek(0);
    } else if (idx > 0) {
      playIndex(idx - 1);
    }
  }, [currentTime, playIndex, seek]);

  const openNowPlaying = useCallback(() => setNowPlayingOpen(true), []);
  const closeNowPlaying = useCallback(() => setNowPlayingOpen(false), []);
  const toggleNowPlaying = useCallback(() => setNowPlayingOpen((v) => !v), []);

  const value = {
    currentTrack, queue, queueIndex, playing,
    currentTime, duration, volume,
    play, togglePlay, seek, next, prev, playIndex,
    setVolume,
    nowPlayingOpen, openNowPlaying, closeNowPlaying, toggleNowPlaying,
    analyser,
  };

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used within PlayerProvider');
  return ctx;
}

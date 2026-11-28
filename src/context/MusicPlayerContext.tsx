import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { MusicSearchResponse, MusicTrack, RepeatMode } from '../types/music.ts';

const FAVORITES_STORAGE_KEY = 'terranova_music_favorites_v1';
const RECENT_STORAGE_KEY = 'terranova_music_recent_v1';
const YT_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

function safeReadStorage<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined') return fallback;
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed as T;
  } catch {
    return fallback;
  }
}

function safeWriteStorage(key: string, value: unknown): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function parseYouTubeIdFromInput(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (YT_ID_REGEX.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.split('/').filter(Boolean)[0] || '';
      return YT_ID_REGEX.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const v = u.searchParams.get('v') || '';
      if (YT_ID_REGEX.test(v)) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if (
        (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') &&
        YT_ID_REGEX.test(parts[1] || '')
      ) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isSafeHttps(url: unknown): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

interface MusicPlayerContextValue {
  // UI panel state
  isDrawerOpen: boolean;
  openDrawer: () => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
  showMiniVideo: boolean;
  setShowMiniVideo: React.Dispatch<React.SetStateAction<boolean>>;
  hideMiniBar: boolean;
  setHideMiniBar: React.Dispatch<React.SetStateAction<boolean>>;

  // Playback state
  currentTrack: MusicTrack | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  repeatMode: RepeatMode;
  shuffle: boolean;
  resolvingFullTrackId: string | null;
  playbackError: string | null;

  // Library & queue
  queue: MusicTrack[];
  favorites: MusicTrack[];
  recent: MusicTrack[];

  // Search state
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  searchResults: MusicSearchResponse | null;
  searching: boolean;
  searchError: string | null;
  runSearch: (query: string, mode?: 'all' | 'youtube' | 'catalog') => Promise<MusicSearchResponse | null>;

  // Auth bridge from App.tsx
  setSessionBridge: (token: string | null, onlineMode: boolean) => void;
  onlineMode: boolean;

  // Controls
  playTrack: (track: MusicTrack, contextList?: MusicTrack[]) => void;
  playFullOnYouTube: (track: MusicTrack) => Promise<void>;
  togglePlayPause: () => void;
  stopPlayback: () => void;
  playNext: () => void;
  playPrevious: () => void;
  seekTo: (seconds: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  cycleRepeatMode: () => void;
  toggleShuffle: () => void;
  addToQueue: (track: MusicTrack) => void;
  removeFromQueue: (trackId: string) => void;
  clearQueue: () => void;
  toggleFavorite: (track: MusicTrack) => void;
  isFavorite: (trackId: string) => boolean;

  // Persistent YouTube iframe ref for single-mount uninterrupted playback
  ytIframeRef: React.RefObject<HTMLIFrameElement | null>;
  onYouTubeIframeLoad: () => void;
}

const MusicPlayerContext = createContext<MusicPlayerContextValue | null>(null);

export const MusicPlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [showMiniVideo, setShowMiniVideo] = useState(false);
  const [hideMiniBar, setHideMiniBar] = useState(false);

  const [authToken, setAuthToken] = useState<string | null>(null);
  const [onlineMode, setOnlineMode] = useState<boolean>(true);

  const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.82);
  const [muted, setMuted] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [shuffle, setShuffle] = useState(false);
  const [resolvingFullTrackId, setResolvingFullTrackId] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  const [queue, setQueue] = useState<MusicTrack[]>([]);
  const [favorites, setFavorites] = useState<MusicTrack[]>(() =>
    safeReadStorage<MusicTrack[]>(FAVORITES_STORAGE_KEY, [])
  );
  const [recent, setRecent] = useState<MusicTrack[]>(() =>
    safeReadStorage<MusicTrack[]>(RECENT_STORAGE_KEY, [])
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MusicSearchResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);
  const playNextRef = useRef<() => void>(() => {});
  const repeatModeRef = useRef<RepeatMode>(repeatMode);
  const currentTrackRef = useRef<MusicTrack | null>(currentTrack);

  useEffect(() => {
    repeatModeRef.current = repeatMode;
  }, [repeatMode]);

  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);

  useEffect(() => {
    safeWriteStorage(FAVORITES_STORAGE_KEY, favorites.slice(0, 120));
  }, [favorites]);

  useEffect(() => {
    safeWriteStorage(RECENT_STORAGE_KEY, recent.slice(0, 40));
  }, [recent]);

  const setSessionBridge = useCallback((token: string | null, online: boolean) => {
    setAuthToken(token);
    setOnlineMode(online);
  }, []);

  const sendYouTubeCommand = useCallback((func: string, args: unknown[] = []) => {
    const win = ytIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: 'command', func, args }), 'https://www.youtube.com');
    } catch {
      // Ignore postMessage race before iframe ready
    }
  }, []);

  const onYouTubeIframeLoad = useCallback(() => {
    const win = ytIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: 'listening', id: 1 }), 'https://www.youtube.com');
      sendYouTubeCommand('setVolume', [Math.round((muted ? 0 : volume) * 100)]);
      if (muted) {
        sendYouTubeCommand('mute');
      }
    } catch {
      // Ignore
    }
  }, [muted, sendYouTubeCommand, volume]);

  // Listen to YouTube IFrame state events for synced play/pause & auto-next
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== 'https://www.youtube.com' &&
        event.origin !== 'https://www.youtube-nocookie.com'
      ) {
        return;
      }
      if (typeof event.data !== 'string') return;
      try {
        const parsed = JSON.parse(event.data) as {
          event?: string;
          info?: { playerState?: number; currentTime?: number; duration?: number };
        };
        if (parsed.event === 'infoDelivery' && parsed.info) {
          const ps = parsed.info.playerState;
          if (typeof parsed.info.currentTime === 'number' && Number.isFinite(parsed.info.currentTime)) {
            setCurrentTime(parsed.info.currentTime);
          }
          if (typeof parsed.info.duration === 'number' && Number.isFinite(parsed.info.duration) && parsed.info.duration > 0) {
            setDuration(parsed.info.duration);
          }
          if (ps === 1) {
            setIsPlaying(true);
            setPlaybackError(null);
          } else if (ps === 2) {
            setIsPlaying(false);
          } else if (ps === 0) {
            // Ended
            if (repeatModeRef.current === 'one') {
              sendYouTubeCommand('seekTo', [0, true]);
              sendYouTubeCommand('playVideo');
            } else {
              playNextRef.current();
            }
          }
        }
      } catch {
        // Ignore non-JSON YouTube messages
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [sendYouTubeCommand]);

  // Initialize persistent hidden HTML5 <audio> element once
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.volume = volume;
    audioRef.current = audio;

    const handleTime = () => setCurrentTime(audio.currentTime || 0);
    const handleMeta = () => setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    const handlePlay = () => {
      setIsPlaying(true);
      setPlaybackError(null);
    };
    const handlePause = () => setIsPlaying(false);
    const handleError = () => {
      if (currentTrackRef.current && currentTrackRef.current.source !== 'youtube') {
        setPlaybackError('Audio preview stream unavailable — tap "Play Full (YouTube)" to stream the full song.');
        setIsPlaying(false);
      }
    };
    const handleEnded = () => {
      if (repeatModeRef.current === 'one') {
        audio.currentTime = 0;
        void audio.play().catch(() => {});
      } else {
        playNextRef.current();
      }
    };

    audio.addEventListener('timeupdate', handleTime);
    audio.addEventListener('loadedmetadata', handleMeta);
    audio.addEventListener('play', handlePlay);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('error', handleError);
    audio.addEventListener('ended', handleEnded);

    return () => {
      audio.pause();
      audio.src = '';
      audio.removeEventListener('timeupdate', handleTime);
      audio.removeEventListener('loadedmetadata', handleMeta);
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('error', handleError);
      audio.removeEventListener('ended', handleEnded);
    };
  }, []);

  const recordRecent = useCallback((track: MusicTrack) => {
    setRecent((prev) => [track, ...prev.filter((t) => t.id !== track.id)].slice(0, 40));
  }, []);

  const playTrack = useCallback(
    (track: MusicTrack, contextList?: MusicTrack[]) => {
      setPlaybackError(null);
      setHideMiniBar(false);
      setCurrentTime(0);
      setDuration(track.durationSec || 0);

      if (contextList && contextList.length > 0) {
        setQueue(contextList);
      } else {
        setQueue((prev) => (prev.some((t) => t.id === track.id) ? prev : [track, ...prev]));
      }

      const audio = audioRef.current;

      if (track.source === 'youtube' && track.videoId && YT_ID_REGEX.test(track.videoId)) {
        // Stop HTML5 audio engine cleanly
        if (audio) {
          audio.pause();
          audio.removeAttribute('src');
        }
        setCurrentTrack(track);
        setIsPlaying(true);
        recordRecent(track);
        return;
      }

      // Direct catalog audio preview stream
      if (track.previewUrl && isSafeHttps(track.previewUrl) && audio) {
        setCurrentTrack(track);
        audio.src = track.previewUrl;
        audio.volume = muted ? 0 : volume;
        void audio.play().catch(() => {
          setPlaybackError('Playback blocked by browser — click Play again or use Play Full (YouTube).');
          setIsPlaying(false);
        });
        recordRecent(track);
        return;
      }

      setPlaybackError('This track has no direct preview. Searching YouTube full stream...');
    },
    [muted, recordRecent, volume]
  );

  const runSearch = useCallback(
    async (
      rawQuery: string,
      mode: 'all' | 'youtube' | 'catalog' = 'all'
    ): Promise<MusicSearchResponse | null> => {
      const q = rawQuery.trim();
      if (q.length < 2) return null;
      setSearchQuery(q);
      setSearching(true);
      setSearchError(null);

      // Direct YouTube link shortcut (works even without server roundtrip)
      const directId = parseYouTubeIdFromInput(q);
      if (directId) {
        const directTrack: MusicTrack = {
          id: `yt-${directId}`,
          source: 'youtube',
          videoId: directId,
          title: `YouTube Track (${directId})`,
          artist: 'Direct YouTube Link',
          album: 'YouTube Full Stream',
          durationSec: 0,
          durationText: 'Full',
          thumbnail: `https://i.ytimg.com/vi/${directId}/hqdefault.jpg`,
          externalUrl: `https://www.youtube.com/watch?v=${directId}`,
        };
        const payload: MusicSearchResponse = {
          query: q,
          youtube: [directTrack],
          catalog: [],
          sources: ['YouTube Direct Link'],
        };
        setSearchResults(payload);
        setSearching(false);
        playTrack(directTrack, [directTrack]);
        return payload;
      }

      if (!onlineMode) {
        setSearching(false);
        setSearchError('App is in Offline mode. Switch to Online in the top bar to search artists & songs.');
        return null;
      }

      try {
        const headers: Record<string, string> = {};
        if (authToken) {
          headers.Authorization = `Bearer ${authToken}`;
        }
        const res = await fetch(
          `/api/music/search?q=${encodeURIComponent(q)}&mode=${encodeURIComponent(mode)}`,
          { headers }
        );
        if (res.ok) {
          const data = (await res.json()) as MusicSearchResponse;
          setSearchResults(data);
          if (data.message && data.youtube.length === 0 && data.catalog.length === 0) {
            setSearchError(data.message);
          }
          setSearching(false);
          return data;
        }
      } catch {
        // Fallback to direct public iTunes catalog search in browser if backend unreachable
      }

      try {
        const fallbackRes = await fetch(
          `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=14`
        );
        if (fallbackRes.ok) {
          const json = (await fallbackRes.json()) as {
            results?: Array<{
              trackId?: number;
              trackName?: string;
              artistName?: string;
              collectionName?: string;
              trackTimeMillis?: number;
              previewUrl?: string;
              artworkUrl100?: string;
              trackViewUrl?: string;
            }>;
          };
          const catalog: MusicTrack[] = (json.results || [])
            .filter((r) => r.trackName && r.artistName && isSafeHttps(r.previewUrl))
            .map((r) => {
              const sec = Math.round((Number(r.trackTimeMillis) || 30000) / 1000);
              const m = Math.floor(sec / 60);
              const s = sec % 60;
              return {
                id: `it-${r.trackId}`,
                source: 'itunes' as const,
                title: String(r.trackName),
                artist: String(r.artistName),
                album: String(r.collectionName || 'Single'),
                durationSec: sec,
                durationText: `${m}:${String(s).padStart(2, '0')}`,
                thumbnail: String(r.artworkUrl100 || '').replace(/100x100bb/i, '300x300bb'),
                previewUrl: String(r.previewUrl),
                externalUrl: isSafeHttps(r.trackViewUrl) ? String(r.trackViewUrl) : 'https://music.apple.com',
              };
            });
          const payload: MusicSearchResponse = {
            query: q,
            youtube: [],
            catalog,
            sources: catalog.length > 0 ? ['iTunes'] : [],
          };
          setSearchResults(payload);
          setSearching(false);
          return payload;
        }
      } catch {
        // Ignore fallback failure
      }

      setSearching(false);
      setSearchError('Unable to reach music search service right now. Please try again.');
      return null;
    },
    [authToken, onlineMode, playTrack]
  );

  const playFullOnYouTube = useCallback(
    async (track: MusicTrack) => {
      if (track.source === 'youtube' && track.videoId) {
        playTrack(track);
        return;
      }
      setResolvingFullTrackId(track.id);
      setPlaybackError(null);
      try {
        const headers: Record<string, string> = {};
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const query = `${track.artist} ${track.title} official audio`;
        const res = await fetch(
          `/api/music/search?q=${encodeURIComponent(query)}&mode=youtube`,
          { headers }
        );
        if (res.ok) {
          const data = (await res.json()) as MusicSearchResponse;
          if (data.youtube && data.youtube.length > 0) {
            const best = data.youtube[0];
            playTrack(
              {
                ...best,
                title: track.title || best.title,
                artist: track.artist || best.artist,
                thumbnail: track.thumbnail || best.thumbnail,
              },
              data.youtube
            );
            setResolvingFullTrackId(null);
            return;
          }
        }
        setPlaybackError('Could not resolve full YouTube stream for this track — playing catalog preview instead.');
        if (track.previewUrl) playTrack(track);
      } catch {
        setPlaybackError('Could not connect to YouTube search right now.');
      } finally {
        setResolvingFullTrackId(null);
      }
    },
    [authToken, playTrack]
  );

  const togglePlayPause = useCallback(() => {
    if (!currentTrack) return;
    if (currentTrack.source === 'youtube') {
      if (isPlaying) {
        sendYouTubeCommand('pauseVideo');
        setIsPlaying(false);
      } else {
        sendYouTubeCommand('playVideo');
        setIsPlaying(true);
      }
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [currentTrack, isPlaying, sendYouTubeCommand]);

  const stopPlayback = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
    }
    setCurrentTrack(null);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setPlaybackError(null);
    setShowMiniVideo(false);
  }, []);

  const playNext = useCallback(() => {
    if (queue.length === 0) return;
    if (!currentTrack) {
      playTrack(queue[0], queue);
      return;
    }
    const idx = queue.findIndex((t) => t.id === currentTrack.id);
    if (shuffle && queue.length > 1) {
      let randIdx = Math.floor(Math.random() * queue.length);
      if (randIdx === idx) randIdx = (idx + 1) % queue.length;
      playTrack(queue[randIdx], queue);
      return;
    }
    const nextIdx = idx + 1;
    if (nextIdx < queue.length) {
      playTrack(queue[nextIdx], queue);
    } else if (repeatMode === 'all') {
      playTrack(queue[0], queue);
    } else {
      setIsPlaying(false);
    }
  }, [currentTrack, playTrack, queue, repeatMode, shuffle]);

  useEffect(() => {
    playNextRef.current = playNext;
  }, [playNext]);

  const playPrevious = useCallback(() => {
    if (queue.length === 0 || !currentTrack) return;
    if (currentTime > 4 && currentTrack.source !== 'youtube' && audioRef.current) {
      audioRef.current.currentTime = 0;
      return;
    }
    const idx = queue.findIndex((t) => t.id === currentTrack.id);
    const prevIdx = idx > 0 ? idx - 1 : queue.length - 1;
    playTrack(queue[prevIdx], queue);
  }, [currentTime, currentTrack, playTrack, queue]);

  const seekTo = useCallback(
    (seconds: number) => {
      const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
      if (currentTrack?.source === 'youtube') {
        sendYouTubeCommand('seekTo', [clamped, true]);
        setCurrentTime(clamped);
        return;
      }
      if (audioRef.current) {
        audioRef.current.currentTime = clamped;
        setCurrentTime(clamped);
      }
    },
    [currentTrack, sendYouTubeCommand]
  );

  const setVolume = useCallback(
    (v: number) => {
      const clamped = Math.max(0, Math.min(1, v));
      setVolumeState(clamped);
      if (clamped > 0 && muted) setMuted(false);
      if (audioRef.current) audioRef.current.volume = clamped;
      sendYouTubeCommand('setVolume', [Math.round(clamped * 100)]);
      if (clamped > 0) sendYouTubeCommand('unMute');
    },
    [muted, sendYouTubeCommand]
  );

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (audioRef.current) audioRef.current.volume = next ? 0 : volume;
      sendYouTubeCommand(next ? 'mute' : 'unMute');
      return next;
    });
  }, [sendYouTubeCommand, volume]);

  const cycleRepeatMode = useCallback(() => {
    setRepeatMode((prev) => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  }, []);

  const toggleShuffle = useCallback(() => setShuffle((prev) => !prev), []);

  const addToQueue = useCallback((track: MusicTrack) => {
    setQueue((prev) => (prev.some((t) => t.id === track.id) ? prev : [...prev, track]));
  }, []);

  const removeFromQueue = useCallback((trackId: string) => {
    setQueue((prev) => prev.filter((t) => t.id !== trackId));
  }, []);

  const clearQueue = useCallback(() => {
    setQueue((prev) => (currentTrack ? prev.filter((t) => t.id === currentTrack.id) : []));
  }, [currentTrack]);

  const toggleFavorite = useCallback((track: MusicTrack) => {
    setFavorites((prev) =>
      prev.some((t) => t.id === track.id)
        ? prev.filter((t) => t.id !== track.id)
        : [track, ...prev]
    );
  }, []);

  const isFavorite = useCallback(
    (trackId: string) => favorites.some((t) => t.id === trackId),
    [favorites]
  );

  const openDrawer = useCallback(() => {
    setIsDrawerOpen(true);
    setHideMiniBar(false);
  }, []);

  const closeDrawer = useCallback(() => setIsDrawerOpen(false), []);
  const toggleDrawer = useCallback(() => {
    setIsDrawerOpen((prev) => {
      const next = !prev;
      if (next) setHideMiniBar(false);
      return next;
    });
  }, []);

  const value = useMemo<MusicPlayerContextValue>(
    () => ({
      isDrawerOpen,
      openDrawer,
      closeDrawer,
      toggleDrawer,
      showMiniVideo,
      setShowMiniVideo,
      hideMiniBar,
      setHideMiniBar,
      currentTrack,
      isPlaying,
      currentTime,
      duration,
      volume,
      muted,
      repeatMode,
      shuffle,
      resolvingFullTrackId,
      playbackError,
      queue,
      favorites,
      recent,
      searchQuery,
      setSearchQuery,
      searchResults,
      searching,
      searchError,
      runSearch,
      setSessionBridge,
      onlineMode,
      playTrack,
      playFullOnYouTube,
      togglePlayPause,
      stopPlayback,
      playNext,
      playPrevious,
      seekTo,
      setVolume,
      toggleMute,
      cycleRepeatMode,
      toggleShuffle,
      addToQueue,
      removeFromQueue,
      clearQueue,
      toggleFavorite,
      isFavorite,
      ytIframeRef,
      onYouTubeIframeLoad,
    }),
    [
      addToQueue,
      clearQueue,
      closeDrawer,
      currentTime,
      currentTrack,
      cycleRepeatMode,
      duration,
      favorites,
      hideMiniBar,
      isDrawerOpen,
      isFavorite,
      isPlaying,
      muted,
      onYouTubeIframeLoad,
      onlineMode,
      openDrawer,
      playFullOnYouTube,
      playNext,
      playPrevious,
      playTrack,
      playbackError,
      queue,
      recent,
      removeFromQueue,
      repeatMode,
      resolvingFullTrackId,
      runSearch,
      searchError,
      searchQuery,
      searchResults,
      searching,
      seekTo,
      setSessionBridge,
      setVolume,
      showMiniVideo,
      shuffle,
      stopPlayback,
      toggleDrawer,
      toggleFavorite,
      toggleMute,
      togglePlayPause,
      toggleShuffle,
      volume,
    ]
  );

  return <MusicPlayerContext.Provider value={value}>{children}</MusicPlayerContext.Provider>;
};

export function useMusicPlayer(): MusicPlayerContextValue {
  const ctx = useContext(MusicPlayerContext);
  if (!ctx) {
    throw new Error('useMusicPlayer must be used within a MusicPlayerProvider');
  }
  return ctx;
}

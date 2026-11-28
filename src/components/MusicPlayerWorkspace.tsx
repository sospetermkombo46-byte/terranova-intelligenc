import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Disc3,
  ExternalLink,
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  Minimize2,
  Music2,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
  Youtube,
} from 'lucide-react';
import { useMusicPlayer } from '../context/MusicPlayerContext.tsx';
import { MUSIC_QUICK_PRESETS, type MusicTab, type MusicTrack } from '../types/music.ts';

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const AlbumCover: React.FC<{ src?: string; title: string; size?: 'sm' | 'md' | 'lg' }> = ({
  src,
  title,
  size = 'md',
}) => {
  const [failed, setFailed] = useState(false);
  const dim =
    size === 'sm' ? 'w-10 h-10 rounded-md' : size === 'lg' ? 'w-14 h-14 rounded-lg' : 'w-11 h-11 rounded-md';

  if (!src || failed) {
    return (
      <div
        className={`${dim} shrink-0 bg-gradient-to-br from-emerald-900 via-slate-800 to-slate-900 border border-slate-700/60 flex items-center justify-center text-emerald-300`}
        aria-hidden="true"
      >
        <Disc3 className="w-5 h-5" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={title}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${dim} shrink-0 object-cover bg-slate-800 border border-slate-700/50`}
    />
  );
};

export const MusicPlayerWorkspace: React.FC = () => {
  const {
    isDrawerOpen,
    openDrawer,
    closeDrawer,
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
  } = useMusicPlayer();

  const [activeTab, setActiveTab] = useState<MusicTab>('youtube');
  const [inputValue, setInputValue] = useState(searchQuery);
  const [didInitialLoad, setDidInitialLoad] = useState(false);

  useEffect(() => {
    setInputValue(searchQuery);
  }, [searchQuery]);

  // Auto-load popular Bongo Flava / Tanzania hits the first time the user opens the player
  useEffect(() => {
    if (isDrawerOpen && !didInitialLoad && !searchResults && !searching) {
      setDidInitialLoad(true);
      void runSearch(MUSIC_QUICK_PRESETS[0].query, 'all');
    }
  }, [didInitialLoad, isDrawerOpen, runSearch, searchResults, searching]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (trimmed.length < 2) return;
    void runSearch(trimmed, 'all').then((res) => {
      if (res) {
        if (res.youtube.length > 0 && activeTab !== 'catalog') {
          setActiveTab('youtube');
        } else if (res.youtube.length === 0 && res.catalog.length > 0) {
          setActiveTab('catalog');
        }
      }
    });
  };

  const ytOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? `&origin=${encodeURIComponent(window.location.origin)}`
      : '';
  const youtubeEmbedSrc =
    currentTrack?.source === 'youtube' && currentTrack.videoId
      ? `https://www.youtube.com/embed/${currentTrack.videoId}?autoplay=1&enablejsapi=1&rel=0&modestbranding=1&playsinline=1${ytOrigin}`
      : null;

  const youtubeList = searchResults?.youtube ?? [];
  const catalogList = searchResults?.catalog ?? [];

  const renderTrackRow = (track: MusicTrack, list: MusicTrack[], allowRemoveFromQueue = false) => {
    const active = currentTrack?.id === track.id;
    const liked = isFavorite(track.id);
    const resolving = resolvingFullTrackId === track.id;

    return (
      <div
        key={track.id}
        className={`group flex items-center gap-3 px-3 py-2 rounded-lg border transition-colors ${
          active
            ? 'border-emerald-500/70 bg-emerald-50/90 dark:bg-emerald-950/50'
            : 'border-transparent hover:border-slate-200 dark:hover:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/70'
        }`}
      >
        <button
          type="button"
          onClick={() => (active ? togglePlayPause() : playTrack(track, list))}
          aria-label={active && isPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
          className="relative shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-emerald-500 rounded-md"
        >
          <AlbumCover src={track.thumbnail} title={track.title} size="md" />
          <span
            className={`absolute inset-0 rounded-md flex items-center justify-center transition-opacity ${
              active
                ? 'bg-slate-950/60 opacity-100'
                : 'bg-slate-950/55 opacity-0 group-hover:opacity-100'
            }`}
          >
            {active && isPlaying ? (
              <Pause className="w-4 h-4 text-emerald-400 fill-emerald-400" />
            ) : (
              <Play className="w-4 h-4 text-white fill-white ml-0.5" />
            )}
          </span>
        </button>

        <button
          type="button"
          onClick={() => (active ? togglePlayPause() : playTrack(track, list))}
          className="min-w-0 flex-1 text-left cursor-pointer"
        >
          <div
            className={`text-xs font-semibold truncate ${
              active
                ? 'text-emerald-800 dark:text-emerald-300'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {track.title}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5 mt-0.5">
            <span className="truncate">{track.artist}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums shrink-0">{track.durationText}</span>
            {track.viewsText && (
              <>
                <span aria-hidden="true">·</span>
                <span className="shrink-0 hidden sm:inline">{track.viewsText}</span>
              </>
            )}
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {track.source !== 'youtube' && (
            <button
              type="button"
              disabled={resolving}
              onClick={() => void playFullOnYouTube(track)}
              title="Play full-length song via YouTube stream"
              className="px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-red-50 dark:hover:bg-red-950/40 text-slate-700 dark:text-slate-200 hover:text-red-700 dark:hover:text-red-300 flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              {resolving ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Youtube className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
              )}
              <span>Full</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => toggleFavorite(track)}
            title={liked ? 'Remove from Saved Songs' : 'Save to Favorites'}
            aria-label={liked ? 'Remove from favorites' : 'Add to favorites'}
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
              liked
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
            }`}
          >
            <Heart className={`w-3.5 h-3.5 ${liked ? 'fill-current' : ''}`} />
          </button>

          {allowRemoveFromQueue ? (
            <button
              type="button"
              onClick={() => removeFromQueue(track.id)}
              title="Remove from Queue"
              aria-label="Remove from queue"
              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => addToQueue(track)}
              title="Add to Up Next Queue"
              aria-label="Add to queue"
              className="p-1.5 rounded-md text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  };

  // Keep a single mounted root shell so the YouTube iframe NEVER reloads or interrupts
  // when toggling between the full Boomplay/YouTube Drawer and minimized background playback.
  const shouldRenderShell = isDrawerOpen || Boolean(currentTrack);
  if (!shouldRenderShell) return null;

  const isMinimized = !isDrawerOpen && Boolean(currentTrack);
  const showYouTubeFrameVisibly =
    Boolean(youtubeEmbedSrc) && (isDrawerOpen || (isMinimized && showMiniVideo && !hideMiniBar));

  return (
    <div
      role="region"
      aria-label="Independent Music & YouTube Player"
      className={
        isDrawerOpen
          ? 'fixed top-14 right-0 bottom-0 z-40 w-full sm:w-[440px] max-w-full bg-white dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col no-print'
          : hideMiniBar
            ? 'fixed bottom-16 sm:bottom-4 right-4 z-40 no-print'
            : 'fixed bottom-16 sm:bottom-4 right-4 z-40 w-[332px] max-w-[calc(100vw-1.5rem)] rounded-xl bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden no-print'
      }
    >
      {/* Drawer Header (Full View Only) */}
      {isDrawerOpen && (
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/80 dark:bg-slate-900/70 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
              <Music2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                Music &amp; YouTube Player
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Plays independently while all GIS operations continue
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={closeDrawer}
              title="Minimize player (keeps music playing in background)"
              className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>Minimize</span>
            </button>
          </div>
        </div>
      )}

      {/* Search Bar & Quick Genre/Artist Channels (Full View Only) */}
      {isDrawerOpen && (
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="Search artist, song, or paste YouTube link..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <button
              type="submit"
              disabled={searching || inputValue.trim().length < 2}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
            >
              {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              <span>Search</span>
            </button>
          </form>

          {/* Quick Genre / Artist Filter Buttons */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {MUSIC_QUICK_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setInputValue(preset.query);
                  void runSearch(preset.query, 'all');
                }}
                className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300 text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* Segmented Source Tabs */}
          <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg text-[11px] font-medium">
            {(
              [
                { id: 'youtube', label: `YouTube (${youtubeList.length})` },
                { id: 'catalog', label: `Catalog (${catalogList.length})` },
                { id: 'queue', label: `Queue (${queue.length})` },
                { id: 'saved', label: `Saved (${favorites.length})` },
              ] as Array<{ id: MusicTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-1.5 px-1.5 rounded-md truncate whitespace-nowrap transition-colors cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* SINGLE PERSISTENT YOUTUBE IFRAME STAGE — NEVER UNMOUNTS ACROSS MINIMIZE / DRAWER TOGGLE */}
      {youtubeEmbedSrc && (
        <div
          className={
            showYouTubeFrameVisibly
              ? isDrawerOpen
                ? 'w-full aspect-video bg-black border-b border-slate-200 dark:border-slate-800 shrink-0 relative'
                : 'w-full aspect-video bg-black border-b border-slate-200 dark:border-slate-800 relative'
              : 'w-px h-px overflow-hidden opacity-0 pointer-events-none fixed bottom-0 right-0'
          }
        >
          <iframe
            ref={ytIframeRef}
            key={currentTrack?.videoId}
            src={youtubeEmbedSrc}
            title={currentTrack?.title || 'YouTube Music Stream'}
            onLoad={onYouTubeIframeLoad}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="w-full h-full border-0"
          />
        </div>
      )}

      {/* Track List Body (Full View Only) */}
      {isDrawerOpen && (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-1.5">
          {playbackError && (
            <div className="px-3 py-2 text-xs rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200">
              {playbackError}
            </div>
          )}

          {searchError && (
            <div className="px-3 py-2 text-xs rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200">
              {searchError}
            </div>
          )}

          {searching && (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-emerald-600" />
              <span>Searching YouTube &amp; music catalog...</span>
            </div>
          )}

          {!searching && activeTab === 'youtube' && (
            <>
              {youtubeList.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-2">
                  <Youtube className="w-7 h-7 mx-auto text-slate-400" />
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Search any artist or song to stream full YouTube tracks
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Try Diamond Platnumz, Harmonize, Alikiba, Zuchu, Burna Boy, or paste any YouTube URL.
                  </p>
                </div>
              ) : (
                youtubeList.map((track) => renderTrackRow(track, youtubeList))
              )}
            </>
          )}

          {!searching && activeTab === 'catalog' && (
            <>
              {catalogList.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-2">
                  <Disc3 className="w-7 h-7 mx-auto text-slate-400" />
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Search Boomplay-style catalog previews
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Play instant audio previews or tap &quot;Full&quot; on any song to stream the complete track on YouTube.
                  </p>
                </div>
              ) : (
                catalogList.map((track) => renderTrackRow(track, catalogList))
              )}
            </>
          )}

          {activeTab === 'queue' && (
            <>
              {queue.length > 0 && (
                <div className="flex items-center justify-between px-2 pb-1">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Up Next · {queue.length} track{queue.length === 1 ? '' : 's'}
                  </span>
                  <button
                    type="button"
                    onClick={clearQueue}
                    className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    Clear Queue
                  </button>
                </div>
              )}
              {queue.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-1.5">
                  <ListMusic className="w-7 h-7 mx-auto text-slate-400" />
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Your queue is empty
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Play any song or click + to queue tracks for continuous playback.
                  </p>
                </div>
              ) : (
                queue.map((track) => renderTrackRow(track, queue, true))
              )}
            </>
          )}

          {activeTab === 'saved' && (
            <div className="space-y-4">
              <div>
                <div className="px-2 pb-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Saved Favorites · {favorites.length}
                </div>
                {favorites.length === 0 ? (
                  <p className="px-2 py-4 text-xs text-slate-500 dark:text-slate-400">
                    Tap the heart icon on any song to save it for quick access across sessions.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {favorites.map((track) => renderTrackRow(track, favorites))}
                  </div>
                )}
              </div>

              {recent.length > 0 && (
                <div>
                  <div className="px-2 pb-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Recently Played · {recent.length}
                  </div>
                  <div className="space-y-1">
                    {recent.slice(0, 12).map((track) => renderTrackRow(track, recent))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Drawer Bottom Now-Playing Deck (Full View Only) */}
      {isDrawerOpen && currentTrack && (
        <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 space-y-2.5 shrink-0">
          <div className="flex items-center gap-3">
            <AlbumCover src={currentTrack.thumbnail} title={currentTrack.title} size="md" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                {currentTrack.title}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                <span className="truncate">{currentTrack.artist}</span>
                <span aria-hidden="true">·</span>
                <span>{currentTrack.source === 'youtube' ? 'YouTube' : 'Catalog'}</span>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => toggleFavorite(currentTrack)}
                aria-label="Toggle favorite"
                className={`p-1.5 rounded-md cursor-pointer ${
                  isFavorite(currentTrack.id)
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <Heart className={`w-4 h-4 ${isFavorite(currentTrack.id) ? 'fill-current' : ''}`} />
              </button>
              {currentTrack.externalUrl && (
                <a
                  href={currentTrack.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open original source"
                  className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={stopPlayback}
                title="Stop playback"
                aria-label="Stop playback"
                className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Seek Bar */}
          {duration > 0 && (
            <div className="flex items-center gap-2 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span className="w-8 text-right">{formatClock(currentTime)}</span>
              <input
                type="range"
                min={0}
                max={Math.max(1, duration)}
                step={0.5}
                value={Math.min(currentTime, duration)}
                onChange={(e) => seekTo(Number(e.target.value))}
                aria-label="Seek track position"
                className="flex-1 h-1.5 accent-emerald-600 cursor-pointer"
              />
              <span className="w-8">{formatClock(duration)}</span>
            </div>
          )}

          {/* Transport Controls + Volume */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={toggleShuffle}
                title={shuffle ? 'Shuffle On' : 'Shuffle Off'}
                aria-label="Toggle shuffle"
                className={`p-1.5 rounded-md cursor-pointer ${
                  shuffle
                    ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-100/80 dark:bg-emerald-950/60'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Shuffle className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={playPrevious}
                title="Previous track"
                aria-label="Previous track"
                className="p-1.5 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
              >
                <SkipBack className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={togglePlayPause}
                title={isPlaying ? 'Pause' : 'Play'}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="w-9 h-9 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white flex items-center justify-center cursor-pointer shadow-xs"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
              </button>
              <button
                type="button"
                onClick={playNext}
                title="Next track"
                aria-label="Next track"
                className="p-1.5 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
              >
                <SkipForward className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={cycleRepeatMode}
                title={`Repeat: ${repeatMode}`}
                aria-label={`Repeat mode: ${repeatMode}`}
                className={`p-1.5 rounded-md cursor-pointer ${
                  repeatMode !== 'off'
                    ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-100/80 dark:bg-emerald-950/60'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {repeatMode === 'one' ? <Repeat1 className="w-3.5 h-3.5" /> : <Repeat className="w-3.5 h-3.5" />}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Unmute' : 'Mute'}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                {muted || volume === 0 ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                aria-label="Volume"
                className="w-16 h-1.5 accent-emerald-600 cursor-pointer"
              />
            </div>
          </div>
        </div>
      )}

      {/* Minimized Floating Mini-Player Bar (when Drawer Closed & Song Active) */}
      {isMinimized && currentTrack && !hideMiniBar && (
        <div className="p-2.5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={openDrawer}
            title="Expand Music & YouTube Player"
            className="shrink-0 cursor-pointer"
          >
            <AlbumCover src={currentTrack.thumbnail} title={currentTrack.title} size="sm" />
          </button>

          <button
            type="button"
            onClick={openDrawer}
            className="min-w-0 flex-1 text-left cursor-pointer"
          >
            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {currentTrack.title}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {currentTrack.artist} · {isPlaying ? 'Playing' : 'Paused'}
            </div>
          </button>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={playPrevious}
              aria-label="Previous track"
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={togglePlayPause}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="w-8 h-8 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white flex items-center justify-center cursor-pointer"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={playNext}
              aria-label="Next track"
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>

            {currentTrack.source === 'youtube' && (
              <button
                type="button"
                onClick={() => setShowMiniVideo((v) => !v)}
                title={showMiniVideo ? 'Switch to audio-only background' : 'Show floating YouTube video'}
                aria-label={showMiniVideo ? 'Hide video' : 'Show video'}
                className={`p-1.5 rounded-md cursor-pointer ${
                  showMiniVideo
                    ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {showMiniVideo ? <VideoOff className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
              </button>
            )}

            <button
              type="button"
              onClick={openDrawer}
              title="Open full search & playlists"
              aria-label="Expand music player"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setHideMiniBar(true)}
              title="Hide mini bar (keep playing in background)"
              aria-label="Hide mini bar"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={stopPlayback}
              title="Stop music"
              aria-label="Stop music"
              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Ultra-Compact Re-show Button when user hides mini bar while song keeps playing */}
      {isMinimized && currentTrack && hideMiniBar && (
        <button
          type="button"
          onClick={() => setHideMiniBar(false)}
          title={`Playing: ${currentTrack.title} — Click to show mini player`}
          className="px-3 py-2 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white shadow-lg flex items-center gap-2 text-xs font-medium cursor-pointer"
        >
          <Music2 className="w-3.5 h-3.5 shrink-0" />
          <span className="max-w-[140px] truncate">{currentTrack.title}</span>
          <ChevronUp className="w-3.5 h-3.5 shrink-0" />
        </button>
      )}
    </div>
  );
};

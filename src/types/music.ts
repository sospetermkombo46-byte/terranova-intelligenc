export interface MusicTrack {
  id: string;
  source: 'youtube' | 'deezer' | 'itunes';
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  durationText: string;
  thumbnail: string;
  videoId?: string;
  previewUrl?: string;
  externalUrl: string;
  viewsText?: string;
}

export interface MusicSearchResponse {
  query: string;
  youtube: MusicTrack[];
  catalog: MusicTrack[];
  sources: string[];
  message?: string;
}

export type RepeatMode = 'off' | 'all' | 'one';

export type MusicTab = 'youtube' | 'catalog' | 'queue' | 'saved';

export interface MusicQuickPreset {
  id: string;
  label: string;
  query: string;
}

export const MUSIC_QUICK_PRESETS: MusicQuickPreset[] = [
  { id: 'bongo-flava', label: 'Bongo Flava', query: 'Diamond Platnumz Harmonize Alikiba Zuchu' },
  { id: 'tz-hits', label: 'Tanzania Hits', query: 'Rayvanny Marioo Mbosso Nandy Jux' },
  { id: 'afrobeats', label: 'Afrobeats', query: 'Burna Boy Wizkid Rema Tems Davido' },
  { id: 'gospel', label: 'East Africa Gospel', query: 'Christina Shusho Joel Lwaga Mercy Chinwo' },
  { id: 'lofi-gis', label: 'Focus & Lo-Fi', query: 'lofi hip hop instrumental study beats' },
  { id: 'global-top', label: 'Global Top', query: 'official music video top hits 2025' },
];

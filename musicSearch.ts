/**
 * TerraNova Intelligence™ — Shared Music & YouTube Search Engine
 * Zero API keys required. Uses strictly allowlisted public HTTPS endpoints:
 * - YouTube public search (full-length tracks & music videos via ytInitialData)
 * - Deezer public catalog search (artist/song metadata + high-res cover + audio preview)
 * - Apple iTunes public catalog search (artist/song metadata + high-res cover + audio preview)
 */

export interface MusicTrackItem {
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

export interface MusicSearchPayload {
  query: string;
  youtube: MusicTrackItem[];
  catalog: MusicTrackItem[];
  sources: string[];
  message?: string;
}

const YT_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (YT_ID_REGEX.test(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return YT_ID_REGEX.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const v = parsed.searchParams.get('v') || '';
      if (YT_ID_REGEX.test(v)) return v;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') && YT_ID_REGEX.test(parts[1] || '')) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isSafeHttpsUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function parseDurationTextToSec(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function extractBalancedJson(source: string, marker: string): unknown | null {
  const idx = source.indexOf(marker);
  if (idx === -1) return null;
  const braceStart = source.indexOf('{', idx + marker.length);
  if (braceStart === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  const maxScan = Math.min(source.length, braceStart + 1_600_000);

  for (let i = braceStart; i < maxScan; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const candidate = source.slice(braceStart, i + 1);
        try {
          return JSON.parse(candidate);
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function readYtText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const obj = node as { simpleText?: unknown; runs?: Array<{ text?: unknown }> };
  if (typeof obj.simpleText === 'string') return obj.simpleText.trim();
  if (Array.isArray(obj.runs)) {
    return obj.runs
      .map((r) => (typeof r?.text === 'string' ? r.text : ''))
      .join('')
      .trim();
  }
  return '';
}

function collectYouTubeRenderers(node: unknown, out: MusicTrackItem[], seen: Set<string>, limit: number): void {
  if (!node || typeof node !== 'object' || out.length >= limit) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (out.length >= limit) break;
      collectYouTubeRenderers(item, out, seen, limit);
    }
    return;
  }

  const obj = node as Record<string, unknown>;
  if (obj.videoRenderer && typeof obj.videoRenderer === 'object') {
    const vr = obj.videoRenderer as Record<string, unknown>;
    const videoId = typeof vr.videoId === 'string' ? vr.videoId.trim() : '';
    if (YT_ID_REGEX.test(videoId) && !seen.has(videoId)) {
      const title = readYtText(vr.title);
      const artist =
        readYtText(vr.ownerText) ||
        readYtText(vr.longBylineText) ||
        readYtText(vr.shortBylineText) ||
        'YouTube Artist';
      const durationText = readYtText(vr.lengthText) || 'LIVE';
      const durationSec = parseDurationTextToSec(durationText);
      const viewsText = readYtText(vr.shortViewCountText) || readYtText(vr.viewCountText) || '';

      if (title) {
        seen.add(videoId);
        out.push({
          id: `yt-${videoId}`,
          source: 'youtube',
          videoId,
          title: title.slice(0, 160),
          artist: artist.slice(0, 100),
          album: 'YouTube Full Stream',
          durationSec,
          durationText: durationSec > 0 ? formatSeconds(durationSec) : durationText,
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
          viewsText: viewsText.slice(0, 40),
        });
      }
    }
  }

  for (const key of Object.keys(obj)) {
    if (out.length >= limit) break;
    const val = obj[key];
    if (val && typeof val === 'object') {
      collectYouTubeRenderers(val, out, seen, limit);
    }
  }
}

async function searchYouTubePublic(query: string, limit = 14): Promise<MusicTrackItem[]> {
  try {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en&gl=US`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
        Accept: 'text/html,application/xhtml+xml',
        Cookie: 'SOCS=CAI',
      },
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(7500),
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    const initialData =
      extractBalancedJson(html, 'var ytInitialData =') ||
      extractBalancedJson(html, 'window["ytInitialData"] =') ||
      extractBalancedJson(html, 'ytInitialData =');

    const results: MusicTrackItem[] = [];
    const seen = new Set<string>();
    if (initialData) {
      collectYouTubeRenderers(initialData, results, seen, limit);
    }
    return results;
  } catch {
    return [];
  }
}

async function searchDeezerPublic(query: string, limit = 12): Promise<MusicTrackItem[]> {
  try {
    const url = `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=${limit}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(6500),
    });
    if (!resp.ok) return [];
    const json = (await resp.json()) as {
      data?: Array<{
        id?: number | string;
        title?: string;
        duration?: number;
        preview?: string;
        link?: string;
        artist?: { name?: string };
        album?: { title?: string; cover_medium?: string; cover_big?: string };
      }>;
    };
    const items = Array.isArray(json.data) ? json.data : [];
    const mapped: MusicTrackItem[] = [];
    for (const item of items) {
      const previewUrl = isSafeHttpsUrl(item.preview);
      const title = String(item.title || '').trim();
      const artist = String(item.artist?.name || '').trim();
      if (!title || !artist || !previewUrl) continue;
      const durationSec = Number.isFinite(Number(item.duration)) ? Number(item.duration) : 30;
      mapped.push({
        id: `dz-${String(item.id || `${title}-${artist}`).replace(/[^a-zA-Z0-9_-]/g, '')}`,
        source: 'deezer',
        title: title.slice(0, 140),
        artist: artist.slice(0, 100),
        album: String(item.album?.title || 'Single').slice(0, 120),
        durationSec,
        durationText: formatSeconds(durationSec),
        thumbnail: isSafeHttpsUrl(item.album?.cover_medium || item.album?.cover_big),
        previewUrl,
        externalUrl: isSafeHttpsUrl(item.link) || 'https://www.deezer.com',
      });
    }
    return mapped;
  } catch {
    return [];
  }
}

async function searchItunesPublic(query: string, limit = 12): Promise<MusicTrackItem[]> {
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=${limit}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(6500),
    });
    if (!resp.ok) return [];
    const json = (await resp.json()) as {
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
    const items = Array.isArray(json.results) ? json.results : [];
    const mapped: MusicTrackItem[] = [];
    for (const item of items) {
      const previewUrl = isSafeHttpsUrl(item.previewUrl);
      const title = String(item.trackName || '').trim();
      const artist = String(item.artistName || '').trim();
      if (!title || !artist || !previewUrl) continue;
      const durationSec = Number.isFinite(Number(item.trackTimeMillis))
        ? Math.round(Number(item.trackTimeMillis) / 1000)
        : 30;
      const rawArt = String(item.artworkUrl100 || '').replace(/100x100bb/i, '300x300bb');
      mapped.push({
        id: `it-${String(item.trackId || `${title}-${artist}`).replace(/[^a-zA-Z0-9_-]/g, '')}`,
        source: 'itunes',
        title: title.slice(0, 140),
        artist: artist.slice(0, 100),
        album: String(item.collectionName || 'Single').slice(0, 120),
        durationSec,
        durationText: formatSeconds(durationSec),
        thumbnail: isSafeHttpsUrl(rawArt),
        previewUrl,
        externalUrl: isSafeHttpsUrl(item.trackViewUrl) || 'https://music.apple.com',
      });
    }
    return mapped;
  } catch {
    return [];
  }
}

const searchCache = new Map<string, { expiresAt: number; payload: MusicSearchPayload }>();

export async function searchMusicAcrossProviders(
  rawQuery: string,
  mode: 'all' | 'youtube' | 'catalog' = 'all'
): Promise<MusicSearchPayload> {
  const query = rawQuery.trim().slice(0, 120);
  if (query.length < 2) {
    return { query, youtube: [], catalog: [], sources: [], message: 'Enter at least 2 characters to search.' };
  }

  // Handle direct pasted YouTube link immediately
  const directYtId = extractYouTubeVideoId(query);
  if (directYtId) {
    const directTrack: MusicTrackItem = {
      id: `yt-${directYtId}`,
      source: 'youtube',
      videoId: directYtId,
      title: `YouTube Track (${directYtId})`,
      artist: 'Direct YouTube Stream',
      album: 'YouTube Full Stream',
      durationSec: 0,
      durationText: 'Full',
      thumbnail: `https://i.ytimg.com/vi/${directYtId}/hqdefault.jpg`,
      externalUrl: `https://www.youtube.com/watch?v=${directYtId}`,
    };
    return {
      query,
      youtube: [directTrack],
      catalog: [],
      sources: ['YouTube Direct Link'],
    };
  }

  const cacheKey = `${mode}::${query.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.payload;
  }

  const [ytTracks, dzTracks, itTracks] = await Promise.all([
    mode === 'catalog' ? Promise.resolve([]) : searchYouTubePublic(query, 14),
    mode === 'youtube' ? Promise.resolve([]) : searchDeezerPublic(query, 12),
    mode === 'youtube' ? Promise.resolve([]) : searchItunesPublic(query, 12),
  ]);

  // Deduplicate catalog tracks by normalized artist + title
  const catalogSeen = new Set<string>();
  const catalog: MusicTrackItem[] = [];
  for (const track of [...dzTracks, ...itTracks]) {
    const key = `${track.artist.toLowerCase()}::${track.title.toLowerCase()}`;
    if (catalogSeen.has(key)) continue;
    catalogSeen.add(key);
    catalog.push(track);
  }

  const sources: string[] = [];
  if (ytTracks.length > 0) sources.push('YouTube');
  if (dzTracks.length > 0) sources.push('Deezer');
  if (itTracks.length > 0) sources.push('iTunes');

  const payload: MusicSearchPayload = {
    query,
    youtube: ytTracks,
    catalog,
    sources,
    ...(ytTracks.length === 0 && catalog.length === 0
      ? { message: 'No tracks matched that search. Try another artist name or song title.' }
      : {}),
  };

  if (searchCache.size >= 80) {
    const firstKey = searchCache.keys().next().value;
    if (firstKey) searchCache.delete(firstKey);
  }
  searchCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, payload });

  return payload;
}

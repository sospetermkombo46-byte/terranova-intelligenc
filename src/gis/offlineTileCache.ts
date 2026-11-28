import L from 'leaflet';

const DB_NAME = 'terranova_offline_tile_cache_v1';
const STORE_NAME = 'tiles';

export interface CachedTileRecord {
  key: string; // `${provider}/${z}/${x}/${y}`
  provider: string;
  z: number;
  x: number;
  y: number;
  regionName: string;
  sizeBytes: number;
  cachedAt: string;
  blob: Blob;
}

export interface OfflineCacheRegionStat {
  regionName: string;
  provider: string;
  tileCount: number;
  sizeBytes: number;
  lastCachedAt: string;
}

export interface OfflineCacheStats {
  totalTiles: number;
  totalBytes: number;
  regions: OfflineCacheRegionStat[];
}

export interface TileDownloadBounds {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

function openTileDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('regionName', 'regionName', { unique: false });
        store.createIndex('provider', 'provider', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open offline tile DB'));
  });
}

export async function getCachedTileBlob(key: string): Promise<Blob | null> {
  try {
    const db = await openTileDb();
    return await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const rec = req.result as CachedTileRecord | undefined;
        resolve(rec?.blob ?? null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function putCachedTileRecord(rec: CachedTileRecord): Promise<void> {
  try {
    const db = await openTileDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal if storage quota exceeded
  }
}

export async function getOfflineCacheStats(): Promise<OfflineCacheStats> {
  try {
    const db = await openTileDb();
    return await new Promise<OfflineCacheStats>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as CachedTileRecord[]) ?? [];
        const byRegion = new Map<string, OfflineCacheRegionStat>();
        let totalBytes = 0;
        for (const r of rows) {
          totalBytes += r.sizeBytes || r.blob?.size || 0;
          const groupKey = `${r.regionName}::${r.provider}`;
          const existing = byRegion.get(groupKey);
          if (!existing) {
            byRegion.set(groupKey, {
              regionName: r.regionName || 'Auto-Cached',
              provider: r.provider,
              tileCount: 1,
              sizeBytes: r.sizeBytes || r.blob?.size || 0,
              lastCachedAt: r.cachedAt,
            });
          } else {
            existing.tileCount += 1;
            existing.sizeBytes += r.sizeBytes || r.blob?.size || 0;
            if (r.cachedAt > existing.lastCachedAt) existing.lastCachedAt = r.cachedAt;
          }
        }
        resolve({
          totalTiles: rows.length,
          totalBytes,
          regions: Array.from(byRegion.values()).sort((a, b) => b.tileCount - a.tileCount),
        });
      };
      req.onerror = () => resolve({ totalTiles: 0, totalBytes: 0, regions: [] });
    });
  } catch {
    return { totalTiles: 0, totalBytes: 0, regions: [] };
  }
}

export async function clearOfflineTileCache(regionName?: string): Promise<void> {
  const db = await openTileDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    if (!regionName) {
      store.clear();
    } else {
      const idx = store.index('regionName');
      const cursorReq = idx.openCursor(IDBKeyRange.only(regionName));
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function lonLatToTileXY(lon: number, lat: number, zoom: number): { x: number; y: number } {
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (clampedLat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y)),
  };
}

export function enumerateTilesForBounds(
  bounds: TileDownloadBounds,
  minZoom: number,
  maxZoom: number,
  maxTilesCap = 450
): Array<{ z: number; x: number; y: number }> {
  const tiles: Array<{ z: number; x: number; y: number }> = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const nw = lonLatToTileXY(bounds.minLon, bounds.maxLat, z);
    const se = lonLatToTileXY(bounds.maxLon, bounds.minLat, z);
    const xMin = Math.min(nw.x, se.x);
    const xMax = Math.max(nw.x, se.x);
    const yMin = Math.min(nw.y, se.y);
    const yMax = Math.max(nw.y, se.y);
    for (let x = xMin; x <= xMax; x++) {
      for (let y = yMin; y <= yMax; y++) {
        tiles.push({ z, x, y });
        if (tiles.length >= maxTilesCap) return tiles;
      }
    }
  }
  return tiles;
}

export function resolveTileUrl(urlTemplate: string, z: number, x: number, y: number): string {
  const subdomains = ['a', 'b', 'c', 'd'];
  const s = subdomains[Math.abs(x + y) % subdomains.length];
  return urlTemplate
    .replace('{s}', s)
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
    .replace('{r}', '');
}

export async function downloadRegionTilePack(options: {
  provider: string;
  tileUrlTemplate: string;
  bounds: TileDownloadBounds;
  minZoom: number;
  maxZoom: number;
  regionName: string;
  maxTilesCap?: number;
  signal?: AbortSignal;
  onProgress?: (progress: { completed: number; total: number; cachedBytes: number; failed: number }) => void;
}): Promise<{ completed: number; total: number; cachedBytes: number; failed: number }> {
  const tiles = enumerateTilesForBounds(
    options.bounds,
    options.minZoom,
    options.maxZoom,
    options.maxTilesCap ?? 400
  );
  let completed = 0;
  let failed = 0;
  let cachedBytes = 0;
  const total = tiles.length;
  const concurrency = 6;

  let cursor = 0;
  const worker = async () => {
    while (cursor < total) {
      if (options.signal?.aborted) break;
      const idx = cursor++;
      const t = tiles[idx];
      const key = `${options.provider}/${t.z}/${t.x}/${t.y}`;
      const existing = await getCachedTileBlob(key);
      if (existing) {
        completed++;
        cachedBytes += existing.size;
        options.onProgress?.({ completed, total, cachedBytes, failed });
        continue;
      }
      const url = resolveTileUrl(options.tileUrlTemplate, t.z, t.x, t.y);
      const isSameOrigin = url.startsWith('/');
      try {
        const resp = await fetch(url, {
          method: 'GET',
          ...(isSameOrigin ? { credentials: 'same-origin' as const } : { mode: 'cors' as const }),
          referrerPolicy: 'no-referrer',
          signal: options.signal,
        });
        if (!resp.ok) {
          failed++;
        } else {
          const blob = await resp.blob();
          await putCachedTileRecord({
            key,
            provider: options.provider,
            z: t.z,
            x: t.x,
            y: t.y,
            regionName: options.regionName,
            sizeBytes: blob.size,
            cachedAt: new Date().toISOString(),
            blob,
          });
          cachedBytes += blob.size;
        }
      } catch {
        failed++;
      }
      completed++;
      options.onProgress?.({ completed, total, cachedBytes, failed });
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, total || 1) }, () => worker()));
  return { completed, total, cachedBytes, failed };
}

/**
 * Leaflet TileLayer backed by IndexedDB offline cache.
 * - Always checks IndexedDB first so cached field regions render with ZERO internet!
 * - When online, falls back to the inbound CDN tile URL and silently caches fetched tiles for offline reuse.
 */
export function createCachedTileLayer(
  provider: string,
  urlTemplate: string,
  options: L.TileLayerOptions & { onlineMode: boolean; autoCacheRegion?: string }
): L.TileLayer {
  const { onlineMode, autoCacheRegion = 'Auto-Cached Viewport', ...tileOpts } = options;

  const CachedLayer = L.TileLayer.extend({
    createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
      const img = document.createElement('img');
      img.alt = '';
      img.setAttribute('role', 'presentation');
      img.referrerPolicy = 'no-referrer';
      const key = `${provider}/${coords.z}/${coords.x}/${coords.y}`;
      const networkUrl = resolveTileUrl(urlTemplate, coords.z, coords.x, coords.y);

      const loadFromBlob = (blob: Blob) => {
        const objUrl = URL.createObjectURL(blob);
        img.onload = () => {
          URL.revokeObjectURL(objUrl);
          done(undefined, img);
        };
        img.onerror = () => {
          URL.revokeObjectURL(objUrl);
          done(undefined, img);
        };
        img.src = objUrl;
      };

      void getCachedTileBlob(key).then((cachedBlob) => {
        if (cachedBlob) {
          loadFromBlob(cachedBlob);
          return;
        }
        if (!onlineMode) {
          // Transparent blank tile in offline mode when uncached so local vector polygons remain crisp
          img.style.opacity = '0';
          done(undefined, img);
          return;
        }
        // Fetch inbound tile (via same-origin /api/tiles proxy or HTTPS URL) and cache in IndexedDB for offline reuse
        const isSameOrigin = networkUrl.startsWith('/');
        fetch(networkUrl, {
          method: 'GET',
          ...(isSameOrigin ? { credentials: 'same-origin' as const } : { mode: 'cors' as const }),
          referrerPolicy: 'no-referrer',
        })
          .then((resp) => (resp.ok ? resp.blob() : null))
          .then((blob) => {
            if (blob && blob.size > 0) {
              void putCachedTileRecord({
                key,
                provider,
                z: coords.z,
                x: coords.x,
                y: coords.y,
                regionName: autoCacheRegion,
                sizeBytes: blob.size,
                cachedAt: new Date().toISOString(),
                blob,
              });
              loadFromBlob(blob);
            } else {
              img.onload = () => done(undefined, img);
              img.onerror = () => done(undefined, img);
              img.src = networkUrl;
            }
          })
          .catch(() => {
            img.onload = () => done(undefined, img);
            img.onerror = () => done(undefined, img);
            img.src = networkUrl;
          });
      });

      return img;
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new (CachedLayer as any)(urlTemplate, tileOpts) as L.TileLayer;
}

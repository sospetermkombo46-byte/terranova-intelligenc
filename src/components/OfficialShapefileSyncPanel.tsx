import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  Lock,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import type {
  OfficialLayerKey,
  OfficialLayersStatusResponse,
} from '../types/grmas.ts';

interface OfficialShapefileSyncPanelProps {
  token: string;
  onlineMode: boolean;
  onOfficialLayersSynced: () => Promise<void>;
}

const LAYER_ORDER: OfficialLayerKey[] = [
  'tza-districts',
  'tza-forest-reserves',
  'tza-game-reserves',
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const OfficialShapefileSyncPanel: React.FC<OfficialShapefileSyncPanelProps> = ({
  token,
  onlineMode,
  onOfficialLayersSynced,
}) => {
  const [status, setStatus] = useState<OfficialLayersStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncingTarget, setSyncingTarget] = useState<'all' | OfficialLayerKey | null>(null);
  const [downloadingArchiveId, setDownloadingArchiveId] = useState<string | null>(null);
  const [showVault, setShowVault] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/official-layers/status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setStatus((await res.json()) as OfficialLayersStatusResponse);
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleSync = async (target: 'all' | OfficialLayerKey) => {
    if (!onlineMode) {
      setError('Switch to Online Mode in the top bar to fetch live updates from HDX & RCMRD portals.');
      return;
    }
    setSyncingTarget(target);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/official-layers/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ target }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Failed to synchronize official shapefile sources.');
        return;
      }
      if (data.status) {
        setStatus(data.status as OfficialLayersStatusResponse);
      } else {
        await loadStatus();
      }
      await onOfficialLayersSynced();
      const archivedCount = Array.isArray(data.archived) ? data.archived.length : 0;
      const syncedCount = Array.isArray(data.synced) ? data.synced.length : 0;
      const errorsList: string[] = Array.isArray(data.errors) ? data.errors : [];
      if (errorsList.length > 0) {
        setError(errorsList.join(' · '));
      }
      setNotice(
        archivedCount > 0
          ? `Synced ${syncedCount} official source(s) live. ${archivedCount} previous unmodified snapshot(s) were permanently locked into the Immutable Archive Vault.`
          : `Synced ${syncedCount} official Tanzania shapefile layer(s) live from HDX / RCMRD. Future updates will automatically lock previous unmodified versions into the vault.`
      );
      if (archivedCount > 0) setShowVault(true);
    } catch {
      setError('Network error while contacting official HDX / RCMRD shapefile services.');
    } finally {
      setSyncingTarget(null);
    }
  };

  const handleDownloadLockedArchive = async (archiveId: string, downloadName: string) => {
    setDownloadingArchiveId(archiveId);
    try {
      const res = await fetch(`/api/official-layers/vault/${encodeURIComponent(archiveId)}/download`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setError('Could not retrieve locked archive file.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setDownloadingArchiveId(null);
    }
  };

  const vaultRecords = status?.lockedVault ?? [];

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 overflow-hidden">
      {/* Header Bar */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Database className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span>Official Tanzania Shapefile Live-Sync &amp; Immutable Locked Archive Vault</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            One-click live fetch from HDX (UN OCHA Tanzania Districts COD-AB-TZA), RCMRD Open Data (Forest Reserves), and RCMRD GMES &amp; Africa Geoportal (Game Reserves). Every update locks the prior unmodified dataset inside a read-only SHA-256 vault.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowVault((v) => !v)}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>Locked Vault ({vaultRecords.length})</span>
          </button>

          <button
            type="button"
            disabled={!onlineMode || syncingTarget !== null}
            onClick={() => void handleSync('all')}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-55"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingTarget === 'all' ? 'animate-spin' : ''}`} />
            <span>
              {syncingTarget === 'all'
                ? 'Syncing HDX & RCMRD...'
                : 'One-Click Update All 3 Official Sources'}
            </span>
          </button>
        </div>
      </div>

      {/* Notices */}
      {!onlineMode && (
        <div className="mx-4 mt-3 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>Offline Sovereign Mode is active. Previously synced official layers and locked archives remain available offline.</span>
        </div>
      )}

      {error && (
        <div className="mx-4 mt-3 px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {notice && (
        <div className="mx-4 mt-3 px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {/* 3 Official Sources Grid */}
      <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
        {LAYER_ORDER.map((key) => {
          const rec = status?.layers?.find((l) => l.layerKey === key);
          const isBusy = syncingTarget === key || syncingTarget === 'all';
          const lockedCount = vaultRecords.filter((v) => v.layerKey === key).length;
          return (
            <div
              key={key}
              className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white leading-snug">
                    {rec?.label ?? key}
                  </div>
                  <span
                    className={`text-[10px] font-mono font-semibold whitespace-nowrap ${
                      rec?.isLiveSynced
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {rec?.isLiveSynced ? `LIVE v${rec.activeVersion}` : 'BUILT-IN'}
                  </span>
                </div>

                <div className="text-[11px] text-slate-600 dark:text-slate-400">
                  {rec?.sourceName ?? 'Official Geospatial Portal'}
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[11px] tabular-nums">
                  <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                    <div className="text-[10px] text-slate-500 font-sans">Features</div>
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {rec?.isLiveSynced ? rec.featureCount.toLocaleString() : 'Baseline'}
                    </div>
                  </div>
                  <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                    <div className="text-[10px] text-slate-500 font-sans">Locked Snapshots</div>
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {lockedCount} archived
                    </div>
                  </div>
                </div>

                {rec?.lastSyncedAt && (
                  <div className="text-[10px] font-mono text-slate-500 truncate">
                    Synced: {rec.lastSyncedAt.slice(0, 16).replace('T', ' ')} UTC
                    {rec.sha256 ? ` · SHA ${rec.sha256.slice(0, 10)}` : ''}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                {rec?.portalUrl ? (
                  <a
                    href={rec.portalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Official Portal</span>
                  </a>
                ) : (
                  <span />
                )}

                <button
                  type="button"
                  disabled={!onlineMode || syncingTarget !== null || loading}
                  onClick={() => void handleSync(key)}
                  className="px-2.5 py-1.5 text-[11px] font-semibold rounded-md bg-white dark:bg-slate-900 border border-emerald-600/50 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${isBusy ? 'animate-spin' : ''}`} />
                  <span>{isBusy ? 'Fetching...' : 'Update Layer'}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Immutable Locked Archive Vault Table */}
      {showVault && (
        <div className="border-t border-slate-200 dark:border-slate-800 p-4 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
              <Archive className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Immutable Locked Shapefile Archive Vault (Read-Only · Unmodified Previous Versions)</span>
            </div>
            <div className="text-[11px] font-mono text-slate-500 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>OS chmod 0444 · SHA-256 Verified · Zero Edit/Delete Paths</span>
            </div>
          </div>

          {vaultRecords.length === 0 ? (
            <div className="p-4 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
              No previous versions locked yet. The first live sync establishes v1 as active; every subsequent update automatically moves the prior unmodified snapshot into this permanent read-only vault before replacing the active layer.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <table className="w-full text-xs">
                <thead className="bg-slate-100/80 dark:bg-slate-800/70 text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Locked Dataset</th>
                    <th className="text-left px-3 py-2 font-medium">Version</th>
                    <th className="text-left px-3 py-2 font-medium">Features &amp; Size</th>
                    <th className="text-left px-3 py-2 font-medium">SHA-256 Digest</th>
                    <th className="text-left px-3 py-2 font-medium">Locked At</th>
                    <th className="text-right px-3 py-2 font-medium">Read-Only Export</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {vaultRecords.map((rec) => (
                    <tr key={rec.archiveId}>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                          <span>{rec.label}</span>
                        </div>
                        <div className="text-[10px] text-slate-500 truncate max-w-xs">{rec.note}</div>
                      </td>
                      <td className="px-3 py-2 font-mono font-semibold text-slate-800 dark:text-slate-200">
                        v{rec.version}
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {rec.featureCount.toLocaleString()} · {formatBytes(rec.byteSize)}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                        {rec.sha256.slice(0, 16)}…
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {rec.archivedAt.slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={downloadingArchiveId === rec.archiveId}
                          onClick={() =>
                            void handleDownloadLockedArchive(
                              rec.archiveId,
                              `${rec.layerKey}_v${rec.version}_locked_unmodified.geojson`
                            )
                          }
                          className="px-2.5 py-1 text-[11px] font-semibold rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Download className="w-3 h-3" />
                          <span>
                            {downloadingArchiveId === rec.archiveId
                              ? 'Reading...'
                              : 'Unmodified GeoJSON'}
                          </span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

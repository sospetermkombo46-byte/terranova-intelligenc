import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  KeyRound,
  Lock,
  ShieldCheck,
  Upload,
  X,
  AlertCircle,
} from 'lucide-react';
import {
  decryptWorkspaceBackup,
  encryptWorkspaceBackup,
  type EncryptedWorkspaceEnvelope,
} from '../gis/encryptedBackup.ts';
import { triggerDownload } from '../gis/importers.ts';

interface EncryptedBackupModalProps {
  token: string;
  onClose: () => void;
  onRestored: () => Promise<void>;
}

export const EncryptedBackupModal: React.FC<EncryptedBackupModalProps> = ({
  token,
  onClose,
  onRestored,
}) => {
  const [tab, setTab] = useState<'export' | 'import'>('export');
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [exportConfirm, setExportConfirm] = useState('');
  const [importPassphrase, setImportPassphrase] = useState('');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [importRawText, setImportRawText] = useState<string | null>(null);
  const [importFileName, setImportFileName] = useState<string>('');
  const [importPreviewMeta, setImportPreviewMeta] = useState<EncryptedWorkspaceEnvelope | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleExportEncrypted = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (exportPassphrase.length < 6) {
      setError('Use a passphrase of at least 6 characters.');
      return;
    }
    if (exportPassphrase !== exportConfirm) {
      setError('Passphrases do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/backup/portable-export', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed to export local workspace data.');
      const payload = (await res.json()) as Record<string, unknown>;
      const summary = {
        datasetsCount: Array.isArray(payload.datasets) ? payload.datasets.length : 0,
        waypointsCount: Array.isArray(payload.waypoints) ? payload.waypoints.length : 0,
        fieldOpsCount: Array.isArray(payload.fieldOperations) ? payload.fieldOperations.length : 0,
        projectsCount: Array.isArray(payload.projects) ? payload.projects.length : 0,
        savedRoutesCount: Array.isArray(payload.savedRoutes) ? payload.savedRoutes.length : 0,
        calendarCount: Array.isArray(payload.calendarEvents) ? payload.calendarEvents.length : 0,
      };
      const envelope = await encryptWorkspaceBackup(payload, exportPassphrase, summary);
      const stamp = new Date().toISOString().slice(0, 10);
      triggerDownload(
        new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' }),
        `TerraNova_Encrypted_Workspace_${stamp}.tnbackup`
      );
      setSuccess(
        `Encrypted backup downloaded (${summary.datasetsCount} layers, ${summary.waypointsCount} waypoints, ${summary.savedRoutesCount} routes, ${summary.projectsCount} projects). Keep your passphrase safe — it is never stored.`
      );
      setExportPassphrase('');
      setExportConfirm('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Encryption failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectBackupFile = async (file: File | null) => {
    setError(null);
    setSuccess(null);
    setImportPreviewMeta(null);
    if (!file) return;
    const text = await file.text();
    setImportRawText(text);
    setImportFileName(file.name);
    try {
      const parsed = JSON.parse(text) as EncryptedWorkspaceEnvelope;
      if (parsed.format === 'TERRANOVA_AES256_GCM_BACKUP') {
        setImportPreviewMeta(parsed);
      } else {
        setError('Selected file is not a TerraNova AES-256-GCM (.tnbackup) archive.');
      }
    } catch {
      setError('Could not read backup file.');
    }
  };

  const handleImportEncrypted = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!importRawText) {
      setError('Select a .tnbackup file first.');
      return;
    }
    if (!importPassphrase) {
      setError('Enter the passphrase used when encrypting this backup.');
      return;
    }
    setBusy(true);
    try {
      const { payload } = await decryptWorkspaceBackup(importRawText, importPassphrase);
      const res = await fetch('/api/backup/portable-import', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ payload, mode: importMode }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Import failed.');
      }
      const result = (await res.json()) as {
        counts?: {
          datasets: number;
          waypoints: number;
          fieldOperations: number;
          projects: number;
          savedRoutes: number;
        };
      };
      await onRestored();
      setSuccess(
        `Workspace synced (${importMode.toUpperCase()} mode): ${result.counts?.datasets ?? 0} datasets, ${result.counts?.waypoints ?? 0} waypoints, ${result.counts?.savedRoutes ?? 0} routes, ${result.counts?.projects ?? 0} projects active.`
      );
      setImportPassphrase('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decryption or restore failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-[#072620] to-[#0B2545] text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-300" />
            <div>
              <h2 className="text-sm font-bold">Encrypted Workspace Backup &amp; Device Sync</h2>
              <p className="text-[11px] text-emerald-200/90">
                AES-256-GCM local encryption · Move between laptop, tablet &amp; phone with zero cloud
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-5 pt-4 flex gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          <button
            type="button"
            onClick={() => {
              setTab('export');
              setError(null);
              setSuccess(null);
            }}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer ${
              tab === 'export'
                ? 'bg-emerald-800 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Encrypted (.tnbackup)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('import');
              setError(null);
              setSuccess(null);
            }}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer ${
              tab === 'import'
                ? 'bg-sky-700 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Restore / Sync to Device</span>
          </button>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {success && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{success}</span>
            </div>
          )}

          {tab === 'export' ? (
            <form onSubmit={handleExportEncrypted} className="space-y-3.5 text-xs">
              <p className="text-slate-600 dark:text-slate-400">
                Packages all uploaded GIS layers, waypoints, field operations, saved visit routes, projects, calendar schedules, and climate caches into a single AES-256-GCM encrypted file directly inside your browser.
              </p>

              <div className="space-y-1.5">
                <label className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Backup Encryption Passphrase</span>
                </label>
                <input
                  type="password"
                  value={exportPassphrase}
                  onChange={(e) => setExportPassphrase(e.target.value)}
                  placeholder="Minimum 6 characters..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-semibold text-slate-800 dark:text-slate-200">
                  Confirm Passphrase
                </label>
                <input
                  type="password"
                  value={exportConfirm}
                  onChange={(e) => setExportConfirm(e.target.value)}
                  placeholder="Re-enter passphrase..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 text-xs font-bold rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Lock className="w-4 h-4" />
                <span>{busy ? 'Encrypting Locally...' : 'Encrypt & Download Workspace (.tnbackup)'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleImportEncrypted} className="space-y-3.5 text-xs">
              <div className="space-y-1.5">
                <label className="font-semibold text-slate-800 dark:text-slate-200">
                  Select Encrypted Backup File (.tnbackup)
                </label>
                <label className="w-full px-3 py-3 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-sky-500 flex items-center justify-center gap-2 cursor-pointer text-slate-600 dark:text-slate-300">
                  <Upload className="w-4 h-4 text-sky-600" />
                  <span className="truncate">
                    {importFileName || 'Choose TerraNova_Encrypted_Workspace_*.tnbackup'}
                  </span>
                  <input
                    type="file"
                    accept=".tnbackup,.json"
                    className="hidden"
                    onChange={(e) => void handleSelectBackupFile(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>

              {importPreviewMeta && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] space-y-1 text-slate-700 dark:text-slate-300">
                  <div>Created: {new Date(importPreviewMeta.createdAt).toLocaleString()}</div>
                  <div>
                    Contents: {importPreviewMeta.summary.datasetsCount} Layers ·{' '}
                    {importPreviewMeta.summary.waypointsCount} Waypoints ·{' '}
                    {importPreviewMeta.summary.savedRoutesCount} Routes ·{' '}
                    {importPreviewMeta.summary.projectsCount} Projects
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="font-semibold text-slate-800 dark:text-slate-200">
                  Decryption Passphrase
                </label>
                <input
                  type="password"
                  value={importPassphrase}
                  onChange={(e) => setImportPassphrase(e.target.value)}
                  placeholder="Enter passphrase to unlock backup..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setImportMode('merge')}
                  className={`p-2 rounded-lg border text-left cursor-pointer ${
                    importMode === 'merge'
                      ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="font-semibold text-slate-900 dark:text-white">Merge (Safe)</div>
                  <div className="text-[10.5px] text-slate-500">Adds new records without removing existing data</div>
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('replace')}
                  className={`p-2 rounded-lg border text-left cursor-pointer ${
                    importMode === 'replace'
                      ? 'border-amber-600 bg-amber-50 dark:bg-amber-950/40'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="font-semibold text-slate-900 dark:text-white">Full Replace</div>
                  <div className="text-[10.5px] text-slate-500">Mirrors backup exactly (auto-snapshots first)</div>
                </button>
              </div>

              <button
                type="submit"
                disabled={busy || !importRawText}
                className="w-full py-2.5 text-xs font-bold rounded-xl bg-sky-700 hover:bg-sky-800 text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{busy ? 'Decrypting & Syncing...' : 'Decrypt & Sync to This Device'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

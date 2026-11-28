import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Copy,
  Download,
  Laptop,
  Lock,
  Monitor,
  MonitorDown,
  Package,
  QrCode,
  Share,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
  Unlock,
  UserCheck,
  UserCog,
  UserPlus,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import type { UserAccount } from '../types/grmas.ts';

interface DownloadAllowlistEntry {
  id: string;
  userId?: string;
  username: string;
  fullName: string;
  email?: string;
  addedAt: string;
  addedBy: string;
}

interface AppDownloadsModalProps {
  token: string;
  isAdmin: boolean;
  currentUser?: UserAccount | null;
  users?: UserAccount[];
  onClose: () => void;
  onOpenUserManagement?: () => void;
  onSessionExpired?: () => void;
}

type PlatformKey = 'windows' | 'macos' | 'android' | 'ios' | 'universal';

const PLATFORM_META: Record<PlatformKey, { filename: string; label: string }> = {
  windows: {
    filename: 'TerraNova_Intelligence_Windows_Desktop_App_v4.3.0.zip',
    label: 'Windows PC Complete App & 1-Click EXE Kit (v4.3.0 LTS)',
  },
  macos: {
    filename: 'TerraNova_Intelligence_macOS_Desktop_App_v4.3.0.zip',
    label: 'macOS Independent App Kit (v4.3.0)',
  },
  android: {
    filename: 'TerraNova_Intelligence_Android_APK_Kit_v4.3.0.zip',
    label: 'Android APK Builder Kit (v4.3.0)',
  },
  ios: {
    filename: 'TerraNova_Intelligence_iOS_Xcode_Kit_v4.3.0.zip',
    label: 'iOS Xcode Builder Kit (v4.3.0)',
  },
  universal: {
    filename: 'TerraNova_Intelligence_Universal_Apps_v4.3.0.zip',
    label: 'Universal Cross-Platform Bundle (v4.3.0 LTS)',
  },
};

export const AppDownloadsModal: React.FC<AppDownloadsModalProps> = ({
  token,
  isAdmin,
  currentUser,
  users = [],
  onClose,
  onOpenUserManagement,
  onSessionExpired,
}) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, isMac, isWindows, install } = usePWAInstall();
  const [downloading, setDownloading] = useState<PlatformKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(isIOS);
  const [showMacGuide, setShowMacGuide] = useState(false);
  const [showWinInnoGuide, setShowWinInnoGuide] = useState(isWindows);
  const [downloadingIss, setDownloadingIss] = useState(false);
  const [showDeployCommands, setShowDeployCommands] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  // Manage Downloads Allowlist State
  const [showManageDownloads, setShowManageDownloads] = useState(false);
  const [loadingAllowlist, setLoadingAllowlist] = useState(true);
  const [allowlist, setAllowlist] = useState<DownloadAllowlistEntry[]>([]);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [canManageDownloads, setCanManageDownloads] = useState(isAdmin);
  const [allowlistBusy, setAllowlistBusy] = useState(false);
  const [selectedAddUserId, setSelectedAddUserId] = useState('');
  const [customUsernameOrEmail, setCustomUsernameOrEmail] = useState('');

  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const loadDownloadAllowlist = async () => {
    setLoadingAllowlist(true);
    try {
      const res = await fetch('/api/app-downloads/allowlist', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        setError('Your session expired. Please sign in again to continue.');
        onSessionExpired?.();
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Could not load Manage Downloads settings.');
        return;
      }
      const data = await res.json();
      setAllowlist(Array.isArray(data.allowlist) ? (data.allowlist as DownloadAllowlistEntry[]) : []);
      setIsAuthorized(Boolean(data.isAuthorized));
      setCanManageDownloads(Boolean(data.canManage ?? isAdmin));
    } catch {
      setError('Unable to reach server to check download authorization.');
    } finally {
      setLoadingAllowlist(false);
    }
  };

  useEffect(() => {
    void loadDownloadAllowlist();
  }, [token]);

  useEffect(() => {
    if (!appUrl) return;
    QRCode.toDataURL(appUrl, {
      width: 164,
      margin: 1,
      color: { dark: '#072620', light: '#ffffff' },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(null));
  }, [appUrl]);

  const handleAddMyselfToDownloads = async () => {
    setAllowlistBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/app-downloads/allowlist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ self: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        setError('Your session expired. Please sign in again.');
        onSessionExpired?.();
        return;
      }
      if (!res.ok) {
        setError(data.error || 'Failed to add your account to Manage Downloads.');
        return;
      }
      setAllowlist(Array.isArray(data.allowlist) ? (data.allowlist as DownloadAllowlistEntry[]) : []);
      setIsAuthorized(Boolean(data.isAuthorized));
      setStatusMessage('Your account has been added in Manage Downloads — all app downloads are now unlocked!');
    } catch {
      setError('Network error while updating Manage Downloads.');
    } finally {
      setAllowlistBusy(false);
    }
  };

  const handleAddOtherUserToDownloads = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customUsernameOrEmail.trim();
    if (!selectedAddUserId && !cleaned) return;
    setAllowlistBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const body = selectedAddUserId
        ? { userId: selectedAddUserId }
        : cleaned.includes('@')
          ? { email: cleaned }
          : { username: cleaned };
      const res = await fetch('/api/app-downloads/allowlist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        setError('Your session expired. Please sign in again.');
        onSessionExpired?.();
        return;
      }
      if (!res.ok) {
        setError(data.error || 'Failed to authorize user for downloads.');
        return;
      }
      setAllowlist(Array.isArray(data.allowlist) ? (data.allowlist as DownloadAllowlistEntry[]) : []);
      setIsAuthorized(Boolean(data.isAuthorized));
      setSelectedAddUserId('');
      setCustomUsernameOrEmail('');
      setStatusMessage('Added user to Manage Downloads allowlist.');
    } catch {
      setError('Network error while authorizing user.');
    } finally {
      setAllowlistBusy(false);
    }
  };

  const handleRemoveFromDownloads = async (entryId: string) => {
    setAllowlistBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/app-downloads/allowlist/${encodeURIComponent(entryId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        setError('Your session expired. Please sign in again.');
        onSessionExpired?.();
        return;
      }
      if (!res.ok) {
        setError(data.error || 'Failed to remove user from Manage Downloads.');
        return;
      }
      setAllowlist(Array.isArray(data.allowlist) ? (data.allowlist as DownloadAllowlistEntry[]) : []);
      setIsAuthorized(Boolean(data.isAuthorized));
      setStatusMessage('Removed user from Manage Downloads allowlist.');
    } catch {
      setError('Network error while removing user.');
    } finally {
      setAllowlistBusy(false);
    }
  };

  const requireAuthorizedOrOpenManager = (): boolean => {
    if (isAuthorized) return true;
    setShowManageDownloads(true);
    setError('App downloads are locked. Click "Add Myself" inside Manage Downloads below to unlock downloads.');
    return false;
  };

  const handleDownloadPackage = async (platform: PlatformKey) => {
    if (!requireAuthorizedOrOpenManager()) return;
    setDownloading(platform);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/app-downloads/${platform}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        setError('Your session expired. Please sign in again to refresh your token.');
        onSessionExpired?.();
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.code === 'NOT_ON_DOWNLOAD_ALLOWLIST') {
          setIsAuthorized(false);
          setShowManageDownloads(true);
        }
        setError(
          data.error ||
            `Failed to bundle ${PLATFORM_META[platform].label} (HTTP ${res.status}).`
        );
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = PLATFORM_META[platform].filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusMessage(`${PLATFORM_META[platform].label} downloaded securely.`);
    } catch {
      setError('Network error while preparing the application package.');
    } finally {
      setDownloading(null);
    }
  };

  const handleDownloadInnoScript = async () => {
    if (!requireAuthorizedOrOpenManager()) return;
    setDownloadingIss(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/app-downloads/inno6-script', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        setError('Your session expired. Please sign in again to refresh your token.');
        onSessionExpired?.();
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.code === 'NOT_ON_DOWNLOAD_ALLOWLIST') {
          setIsAuthorized(false);
          setShowManageDownloads(true);
        }
        setError(data.error || 'Failed to download Inno Setup 6 script.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'TerraNova_Inno6_Installer.iss';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusMessage('TerraNova_Inno6_Installer.iss (Inno Setup 6 script) downloaded.');
    } catch {
      setError('Network error while downloading Inno Setup 6 script.');
    } finally {
      setDownloadingIss(false);
    }
  };

  const handleInstantInstall = async () => {
    if (!requireAuthorizedOrOpenManager()) return;
    setError(null);
    setStatusMessage(null);
    const ok = await install();
    if (ok) {
      setStatusMessage('TerraNova Intelligence™ installed as a standalone app on this device.');
    }
  };

  const handleCopyLink = async () => {
    if (!appUrl) return;
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore clipboard restriction
    }
  };

  const detectedDeviceLabel = isIOS
    ? 'iOS (iPhone / iPad)'
    : isAndroid
      ? 'Android Device'
      : isMac
        ? 'macOS Computer'
        : isWindows
          ? 'Windows PC'
          : 'Desktop / Mobile Browser';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-start justify-center p-2 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Desktop and Mobile App Downloads"
    >
      <div className="w-full max-w-5xl my-2 sm:my-4 rounded-2xl border border-emerald-900/20 dark:border-slate-700 bg-white dark:bg-slate-950 shadow-2xl overflow-hidden">
        {/* Top Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-[#072620] via-[#0B3A30] to-[#0B2545] text-white flex items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <MonitorDown className="w-5 h-5 text-emerald-200" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-semibold tracking-tight truncate">
                  Independent Desktop &amp; Mobile App Downloads
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-400/20 border border-emerald-300/35 text-[10px] font-semibold uppercase tracking-wider text-emerald-100">
                  <Lock className="w-2.5 h-2.5" />
                  {isAdmin ? 'Owner Exclusive' : 'Founder Authorized'}
                </span>
              </div>
              <p className="text-xs text-emerald-100/85 mt-0.5">
                Install or compile standalone offline-ready TerraNova Intelligence™ apps for Windows PC, macOS, Android, and iOS.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close App Downloads"
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-5">
          {/* Access Control Status + Current Device Bar */}
          <div
            className={`flex flex-col md:flex-row md:items-center justify-between gap-3 p-3.5 rounded-xl border ${
              isAuthorized
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30'
                : 'border-amber-300 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30'
            }`}
          >
            <div className="flex items-start gap-2.5 text-xs">
              {isAuthorized ? (
                <Unlock className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <Lock className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5">
                <div className="font-semibold text-slate-900 dark:text-white">
                  {loadingAllowlist
                    ? 'Checking Download Authorization...'
                    : isAuthorized
                      ? 'Downloads Unlocked for Your Account'
                      : 'Downloads Locked — Authorize Yourself in Manage Downloads'}
                  {' · '}
                  <span className="text-emerald-800 dark:text-emerald-300">{detectedDeviceLabel}</span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {isAuthorized
                    ? 'Your account is listed in Manage Downloads. You can now download any Windows, macOS, Android, iOS, or Universal package immediately.'
                    : 'For strict private distribution, packages remain locked until you click "Manage Downloads" and add yourself (or authorized team members).'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canManageDownloads && (
                <button
                  type="button"
                  onClick={() => setShowManageDownloads((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    !isAuthorized || showManageDownloads
                      ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-xs'
                      : 'border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-slate-800 text-emerald-900 dark:text-emerald-200'
                  }`}
                >
                  <UserCog className="w-3.5 h-3.5" />
                  <span>Manage Downloads ({allowlist.length})</span>
                </button>
              )}
              <button
                type="button"
                disabled={downloading !== null || loadingAllowlist}
                onClick={() => void handleDownloadPackage('universal')}
                className={`px-3.5 py-1.5 rounded-lg text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                  isAuthorized
                    ? 'bg-emerald-800 hover:bg-emerald-900'
                    : 'bg-slate-500 hover:bg-slate-600'
                }`}
              >
                {isAuthorized ? <Package className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                <span>
                  {downloading === 'universal'
                    ? 'Bundling All Platforms...'
                    : isAuthorized
                      ? 'All-in-One Bundle (.zip)'
                      : 'Unlock via Manage Downloads'}
                </span>
              </button>
            </div>
          </div>

          {/* Inline Manage Downloads Panel */}
          {canManageDownloads && showManageDownloads && (
            <div className="p-4 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 shadow-xs space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Manage Downloads — Authorized Downloaders
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Only users listed below can download TerraNova Intelligence™ desktop &amp; mobile installers.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {!isAuthorized ? (
                    <button
                      type="button"
                      disabled={allowlistBusy}
                      onClick={() => void handleAddMyselfToDownloads()}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shadow-xs"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>
                        {allowlistBusy
                          ? 'Adding...'
                          : `Add Myself (${currentUser?.fullName || currentUser?.username || 'Founder'})`}
                      </span>
                    </button>
                  ) : (
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>You Are Authorized</span>
                    </span>
                  )}
                  {onOpenUserManagement && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenUserManagement();
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      User Management
                    </button>
                  )}
                </div>
              </div>

              {/* Add Another User Form */}
              <form onSubmit={(e) => void handleAddOtherUserToDownloads(e)} className="flex flex-col sm:flex-row gap-2">
                {users.length > 0 && (
                  <select
                    value={selectedAddUserId}
                    onChange={(e) => {
                      setSelectedAddUserId(e.target.value);
                      if (e.target.value) setCustomUsernameOrEmail('');
                    }}
                    className="sm:w-56 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                  >
                    <option value="">Select workspace user...</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName} (@{u.username})
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  value={customUsernameOrEmail}
                  onChange={(e) => {
                    setCustomUsernameOrEmail(e.target.value);
                    if (e.target.value) setSelectedAddUserId('');
                  }}
                  placeholder="Or type username or email to authorize..."
                  className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={allowlistBusy || (!selectedAddUserId && !customUsernameOrEmail.trim())}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-emerald-800 hover:bg-slate-800 dark:hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Add User</span>
                </button>
              </form>

              {/* Current Authorized List */}
              {allowlist.length === 0 ? (
                <div className="p-3 rounded-lg border border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span>No users are authorized yet. Click <strong>Add Myself</strong> above to unlock app downloads right now.</span>
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                  {allowlist.map((entry) => (
                    <div
                      key={entry.id}
                      className="px-3 py-2 bg-slate-50/60 dark:bg-slate-950/60 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {entry.fullName}{' '}
                          <span className="font-mono text-[11px] font-normal text-slate-500">
                            @{entry.username}
                          </span>
                          {entry.email && (
                            <span className="text-[11px] font-normal text-slate-500"> · {entry.email}</span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Authorized by {entry.addedBy} · {entry.addedAt.slice(0, 16).replace('T', ' ')}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={allowlistBusy}
                        onClick={() => void handleRemoveFromDownloads(entry.id)}
                        title="Revoke download authorization"
                        className="px-2 py-1 rounded border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Remove</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Feedback Banners */}
          {isInstalled && (
            <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span>This device is currently running TerraNova Intelligence™ in standalone native app window mode.</span>
            </div>
          )}

          {statusMessage && (
            <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-xs text-rose-800 dark:text-rose-200">
              {error}
            </div>
          )}

          {/* 4-Platform Grid: Windows PC, macOS, Android, iOS */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 1. Windows PC Independent Desktop App */}
            <div
              className={`p-4 rounded-xl border ${
                isWindows
                  ? 'border-emerald-500 dark:border-emerald-600 ring-1 ring-emerald-500/20'
                  : 'border-slate-200 dark:border-slate-800'
              } bg-slate-50/70 dark:bg-slate-900/70 flex flex-col justify-between gap-4`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-lg bg-sky-900/10 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300 flex items-center justify-center">
                      <Monitor className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Windows PC Standalone GIS (QGIS-Style · Inno Setup 6)
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Zero Host · Windows 10/11 (x64) · Setup.exe · All Python Versions
                      </p>
                    </div>
                  </div>
                  {isWindows && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300">
                      This PC
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Complete <strong>v4.3.0 LTS</strong> private Windows package with <strong>pre-built frontend (<code className="font-mono">dist/</code>) + standalone local engine (<code className="font-mono">server.cjs</code>)</strong> already included. Works <strong>100% offline + online</strong> (free maps, Open-Meteo, NASA EONET, Firebase Sync, Music Player), stores encrypted data in <code className="font-mono">%LOCALAPPDATA%\TerraNova Intelligence</code>, and fixes common Electron/Windows signing &amp; path build errors.
                </p>

                {showWinInnoGuide && (
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-emerald-200 dark:border-emerald-900/60 text-[11px] text-slate-700 dark:text-slate-300 space-y-1">
                    <div className="font-semibold text-emerald-900 dark:text-emerald-300">
                      Run Instantly or Build Standalone .EXE (v4.3.0 LTS):
                    </div>
                    <p>1. Download &amp; unzip the complete Windows Kit <code className="font-mono">.zip</code> on your Windows PC.</p>
                    <p>2. <strong>Instant Run (2 sec):</strong> Double-click <code className="font-mono">1_CLICK_RUN_ON_PC.bat</code> to launch immediately in a native local window (online &amp; offline).</p>
                    <p>3. <strong>1-Click .EXE Build:</strong> Double-click <code className="font-mono">2_CLICK_BUILD_WINDOWS_EXE.bat</code> &rarr; creates <code className="font-mono">TerraNova_Intelligence_4.3.0_Portable_x64.exe</code> &amp; <code className="font-mono">TerraNova_Intelligence_4.3.0_Setup_x64.exe</code> (or trigger GitHub Actions <em>Build Windows Desktop Installer</em> to download cloud-compiled .EXEs).</p>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                {isInstallable && !isInstalled && !isIOS && !isAndroid && (
                  <button
                    type="button"
                    onClick={() => void handleInstantInstall()}
                    className="w-full py-2 px-3 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <MonitorDown className="w-3.5 h-3.5" />
                    <span>Install Instant Standalone Window Now</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={downloading !== null}
                  onClick={() => void handleDownloadPackage('windows')}
                  className="w-full py-2 px-3 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {downloading === 'windows'
                      ? 'Packaging Windows Inno Setup 6 Kit...'
                      : 'Download Windows PC + Inno Setup 6 Kit (.zip)'}
                  </span>
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={downloadingIss}
                    onClick={() => void handleDownloadInnoScript()}
                    className="flex-1 py-1.5 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {downloadingIss ? 'Downloading...' : 'Download Inno 6 Script (.iss)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowWinInnoGuide((v) => !v)}
                    className="py-1.5 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-medium cursor-pointer"
                  >
                    {showWinInnoGuide ? 'Hide Guide' : 'Inno 6 Steps'}
                  </button>
                </div>
              </div>
            </div>

            {/* 2. macOS Independent Desktop App */}
            <div
              className={`p-4 rounded-xl border ${
                isMac
                  ? 'border-emerald-500 dark:border-emerald-600 ring-1 ring-emerald-500/20'
                  : 'border-slate-200 dark:border-slate-800'
              } bg-slate-50/70 dark:bg-slate-900/70 flex flex-col justify-between gap-4`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-lg bg-slate-900/10 dark:bg-slate-200/10 text-slate-800 dark:text-slate-200 flex items-center justify-center">
                      <Laptop className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        macOS Independent Desktop App
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Apple Silicon (M1–M4 arm64) &amp; Intel (x64) · .app &amp; .dmg
                      </p>
                    </div>
                  </div>
                  {isMac && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300">
                      This Mac
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Standalone macOS Electron application with native Menu Bar &amp; Dock icon, local encrypted vault in <code className="font-mono">~/Library/Application Support</code>, and <code className="font-mono">desktop-macos/build_macos_app.sh</code> to compile drag-to-Applications <code className="font-mono">.dmg</code> installers.
                </p>

                {showMacGuide && (
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-white">Quick macOS Build / Dock Install:</div>
                    <p>1. Unzip kit on macOS and run <code className="font-mono">chmod +x desktop-macos/build_macos_app.sh && ./desktop-macos/build_macos_app.sh</code> to create <code className="font-mono">.dmg</code>.</p>
                    <p>2. Or in Safari on macOS Sonoma+, click <strong>File &rarr; Add to Dock</strong> for instant native macOS app mode.</p>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex gap-2">
                  {isInstallable && !isInstalled && isMac && (
                    <button
                      type="button"
                      onClick={() => void handleInstantInstall()}
                      className="flex-1 py-2 px-3 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <MonitorDown className="w-3.5 h-3.5" />
                      <span>Install Mac App</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowMacGuide((v) => !v)}
                    className="py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                  >
                    {showMacGuide ? 'Hide Mac Steps' : 'Mac Setup Steps'}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={downloading !== null}
                  onClick={() => void handleDownloadPackage('macos')}
                  className="w-full py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-emerald-800 dark:hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {downloading === 'macos'
                      ? 'Packaging macOS .dmg Kit...'
                      : 'Download macOS Desktop App Kit (.zip)'}
                  </span>
                </button>
              </div>
            </div>

            {/* 3. Android App (Phone & Tablet) */}
            <div
              className={`p-4 rounded-xl border ${
                isAndroid
                  ? 'border-emerald-500 dark:border-emerald-600 ring-1 ring-emerald-500/20'
                  : 'border-slate-200 dark:border-slate-800'
              } bg-slate-50/70 dark:bg-slate-900/70 flex flex-col justify-between gap-4`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-lg bg-emerald-900/10 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 flex items-center justify-center">
                      <Smartphone className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Android App (Phone &amp; Tablet)
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Instant Home Screen App + Native .APK / .AAB Capacitor Kit
                      </p>
                    </div>
                  </div>
                  {isAndroid && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300">
                      This Device
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Install directly onto Android Chrome/Edge with full offline GIS caching, GPS field validation, and bottom navigation — or download the Capacitor Android Studio kit (<code className="font-mono">build_android_apk.sh</code>) to compile a signed <code className="font-mono">.apk</code>.
                </p>
              </div>

              <div className="space-y-2">
                {isInstallable && !isInstalled && (
                  <button
                    type="button"
                    onClick={() => void handleInstantInstall()}
                    className="w-full py-2 px-3 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Install Android App Now</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={downloading !== null}
                  onClick={() => void handleDownloadPackage('android')}
                  className="w-full py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>
                    {downloading === 'android'
                      ? 'Packaging Android APK Kit...'
                      : 'Download Android APK Builder Kit (.zip)'}
                  </span>
                </button>
              </div>
            </div>

            {/* 4. iOS App (iPhone & iPad) */}
            <div
              className={`p-4 rounded-xl border ${
                isIOS
                  ? 'border-emerald-500 dark:border-emerald-600 ring-1 ring-emerald-500/20'
                  : 'border-slate-200 dark:border-slate-800'
              } bg-slate-50/70 dark:bg-slate-900/70 flex flex-col justify-between gap-4`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-lg bg-indigo-900/10 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 flex items-center justify-center">
                      <Tablet className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        iOS App (iPhone &amp; iPad)
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Safari Standalone App + Native Xcode / IPA Capacitor Kit
                      </p>
                    </div>
                  </div>
                  {isIOS && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300">
                      This Device
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Install full-screen on iPhone &amp; iPad via Safari with safe-area notch support and TerraNova app icon — or download the Capacitor Xcode kit (<code className="font-mono">build_ios_app.sh</code>) to sign and export a native <code className="font-mono">.ipa</code>.
                </p>

                {showIOSGuide && (
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-indigo-200 dark:border-indigo-900/60 text-[11px] text-slate-700 dark:text-slate-300 space-y-1">
                    <div className="font-semibold text-indigo-900 dark:text-indigo-300 flex items-center gap-1.5">
                      <Share className="w-3.5 h-3.5" />
                      <span>Install on iPhone / iPad (Safari):</span>
                    </div>
                    <p>1. Open this app URL in <strong>Safari</strong> on iPhone or iPad.</p>
                    <p>2. Tap the <strong>Share</strong> button at the bottom (or top on iPad).</p>
                    <p>3. Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</p>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setShowIOSGuide((v) => !v)}
                  className="w-full py-2 px-3 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Share className="w-3.5 h-3.5" />
                  <span>{showIOSGuide ? 'Hide iOS Home Screen Steps' : 'How to Install on iPhone / iPad'}</span>
                </button>
                <button
                  type="button"
                  disabled={downloading !== null}
                  onClick={() => void handleDownloadPackage('ios')}
                  className="w-full py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>
                    {downloading === 'ios'
                      ? 'Packaging iOS Xcode Kit...'
                      : 'Download iOS Xcode Builder Kit (.zip)'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Cloud, GitHub & Multi-Platform Deployment Suite */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Deploy Everywhere: Cloudflare Workers · Vercel · GitHub · Render · Railway · Fly.io · Docker · Netlify
                </h3>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  The All-in-One Bundle includes ready-to-deploy configs for every major cloud host (including <code className="font-mono">wrangler.jsonc</code> for Cloudflare Workers) plus a <strong>GitHub Actions</strong> workflow that automatically compiles your Windows Inno Setup 6 <code className="font-mono">Setup.exe</code> in the cloud.
                </p>
              </div>
              <button
                type="button"
                disabled={downloading !== null}
                onClick={() => void handleDownloadPackage('universal')}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-emerald-800 dark:hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
              >
                <Package className="w-3.5 h-3.5" />
                <span>
                  {downloading === 'universal' ? 'Bundling Suite...' : 'Download Full Deploy Repo (.zip)'}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
              <div className="p-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="font-semibold text-slate-900 dark:text-white">Cloudflare Workers</div>
                <div className="text-slate-500 dark:text-slate-400 font-mono text-[10px]">wrangler.jsonc</div>
              </div>
              <div className="p-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="font-semibold text-slate-900 dark:text-white">Vercel</div>
                <div className="text-slate-500 dark:text-slate-400 font-mono text-[10px]">vercel.json + api/</div>
              </div>
              <div className="p-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="font-semibold text-slate-900 dark:text-white">GitHub + Auto EXE</div>
                <div className="text-slate-500 dark:text-slate-400 font-mono text-[10px]">.github/workflows/</div>
              </div>
              <div className="p-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="font-semibold text-slate-900 dark:text-white">Render / Railway / Fly</div>
                <div className="text-slate-500 dark:text-slate-400 font-mono text-[10px]">render · railway · fly</div>
              </div>
              <div className="p-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="font-semibold text-slate-900 dark:text-white">Docker / Cloud Run</div>
                <div className="text-slate-500 dark:text-slate-400 font-mono text-[10px]">Dockerfile + compose</div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Includes <code className="font-mono">README.md</code>, <code className="font-mono">DEPLOYMENT_GUIDE.md</code>, and universal Python 2.7–3.14+ launcher.
              </span>
              <button
                type="button"
                onClick={() => setShowDeployCommands((v) => !v)}
                className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
              >
                {showDeployCommands ? 'Hide CLI Commands' : 'Quick Deploy Commands'}
              </button>
            </div>

            {showDeployCommands && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px]">
                {[
                  {
                    id: 'cloudflare',
                    label: 'Deploy on Cloudflare Workers',
                    cmd: 'npx wrangler deploy',
                  },
                  {
                    id: 'gh-exe',
                    label: 'GitHub Auto-Build Windows Inno 6 EXE',
                    cmd: 'git tag v4.2.0 && git push origin v4.2.0',
                  },
                  {
                    id: 'vercel',
                    label: 'Deploy Live on Vercel',
                    cmd: 'npx vercel --prod',
                  },
                  {
                    id: 'docker',
                    label: 'Docker / VPS Self-Host',
                    cmd: 'docker compose up -d --build',
                  },
                  {
                    id: 'fly',
                    label: 'Deploy on Fly.io',
                    cmd: 'fly launch --no-deploy && fly deploy',
                  },
                ].map((item) => (
                  <div
                    key={item.id}
                    className="p-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">{item.label}</div>
                      <code className="block font-mono text-[10px] text-slate-600 dark:text-slate-400 truncate">
                        {item.cmd}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(item.cmd);
                        setCopiedCmd(item.id);
                        setTimeout(() => setCopiedCmd(null), 1800);
                      }}
                      className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[10px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                    >
                      {copiedCmd === item.id ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Mobile QR Quick-Transfer Footer */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row items-center gap-4">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="QR code to open TerraNova Intelligence on Android or iOS"
                className="w-28 h-28 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1 shrink-0"
              />
            ) : (
              <div className="w-28 h-28 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                <QrCode className="w-8 h-8 text-slate-400" />
              </div>
            )}
            <div className="flex-1 min-w-0 space-y-1.5 text-center sm:text-left">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Instant Phone &amp; Tablet Install via QR Code (Android &amp; iOS)
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Scan this QR code with your iPhone or Android camera, sign in with your authorized credentials, and tap <strong>Install App</strong> (Android) or <strong>Share &rarr; Add to Home Screen</strong> (iOS).
              </p>
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                <code className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300 truncate max-w-full">
                  {appUrl}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedUrl ? 'Copied' : 'Copy Link'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

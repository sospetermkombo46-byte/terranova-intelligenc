import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Cloud,
  CloudOff,
  CloudUpload,
  Copy,
  Download,
  DownloadCloud,
  ExternalLink,
  Globe2,
  LogIn,
  LogOut,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import type {
  AoiContributionRecord,
  FieldOperation,
  ProjectAssessment,
  RiskThresholds,
  RiskWeights,
  Waypoint,
} from '../types/grmas.ts';
import { useFirebase } from '../firebase/FirebaseProvider.tsx';
import { pushFullWorkspaceToFirestore } from '../firebase/cloudSync.ts';
import { formatFriendlyFirebaseError } from '../firebase/errorHandling.ts';

interface FirebaseCloudSyncModalProps {
  open: boolean;
  onClose: () => void;
  token?: string | null;
  isAdmin?: boolean;
  onlineMode: boolean;
  riskWeights: RiskWeights;
  riskThresholds: RiskThresholds;
  waypoints: Waypoint[];
  projects: ProjectAssessment[];
  fieldOperations: FieldOperation[];
  aoiContributions: AoiContributionRecord[];
  onApplyCloudRiskConfig: (w: RiskWeights, t: RiskThresholds) => Promise<void>;
}

interface HostingStatusResponse {
  projectId: string;
  hostingUrl: string;
  altHostingUrl: string;
  consoleUrl: string;
  ready: boolean;
  hasDist: boolean;
  liveReachable: boolean;
  liveStatus: number;
  deployCommand: string;
}

export const FirebaseCloudSyncModal: React.FC<FirebaseCloudSyncModalProps> = ({
  open,
  onClose,
  token,
  isAdmin = false,
  onlineMode,
  riskWeights,
  riskThresholds,
  waypoints,
  projects,
  fieldOperations,
  aoiContributions,
  onApplyCloudRiskConfig,
}) => {
  const {
    firebaseUser,
    authReady,
    signingIn,
    syncError,
    cloudData,
    projectId,
    signInWithGoogle,
    signOutFirebase,
    clearSyncError,
    setSyncError,
  } = useFirebase();

  const [activeTab, setActiveTab] = useState<'sync' | 'deploy'>('sync');
  const [pushing, setPushing] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const [hostingStatus, setHostingStatus] = useState<HostingStatusResponse | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [downloadingKit, setDownloadingKit] = useState(false);
  const [deployMessage, setDeployMessage] = useState<string | null>(null);
  const [deploySuccessUrl, setDeploySuccessUrl] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const firebaseWebAppUrl = `https://${projectId}.web.app`;
  const firebaseAltUrl = `https://${projectId}.firebaseapp.com`;
  const firebaseConsoleUrl = `https://console.firebase.google.com/project/${projectId}/hosting/sites`;
  const cliCommand = `npx firebase-tools login && npm run deploy:firebase`;

  const hasBackendToken = Boolean(token && token !== 'firebase-session');

  const copyText = (key: string, value: string) => {
    if (!value) return;
    void navigator.clipboard?.writeText(value).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    });
  };

  const fetchHostingStatus = useCallback(async () => {
    if (!hasBackendToken) return;
    setCheckingStatus(true);
    try {
      const res = await fetch('/api/firebase/hosting-status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setHostingStatus((await res.json()) as HostingStatusResponse);
      }
    } catch {
      // Static mode or offline
    } finally {
      setCheckingStatus(false);
    }
  }, [hasBackendToken, token]);

  useEffect(() => {
    if (open && activeTab === 'deploy' && hasBackendToken && !hostingStatus && !checkingStatus) {
      void fetchHostingStatus();
    }
  }, [activeTab, checkingStatus, fetchHostingStatus, hasBackendToken, hostingStatus, open]);

  if (!open) return null;

  const handlePushWorkspace = async () => {
    if (!firebaseUser) return;
    setPushing(true);
    setStatusNote(null);
    clearSyncError();
    try {
      const counts = await pushFullWorkspaceToFirestore(firebaseUser, {
        onlineMode,
        riskWeights,
        riskThresholds,
        waypoints,
        projects,
        fieldOperations,
        aoiContributions,
      });
      setStatusNote(
        `Synced to Firestore: ${counts.waypoints} waypoints, ${counts.projects} projects, ${counts.fieldOps} field operations, and ${counts.aoiLinks} verified AOI links.`
      );
    } catch (err) {
      setSyncError(formatFriendlyFirebaseError(err));
    } finally {
      setPushing(false);
    }
  };

  const handlePullRiskConfig = async () => {
    if (!firebaseUser) return;
    setPulling(true);
    setStatusNote(null);
    clearSyncError();
    try {
      await onApplyCloudRiskConfig(cloudData.riskWeights, cloudData.riskThresholds);
      setStatusNote('Applied cloud risk weights and thresholds from your Firestore workspace.');
    } catch (err) {
      setSyncError(formatFriendlyFirebaseError(err));
    } finally {
      setPulling(false);
    }
  };

  const handleDirectFirebaseDeploy = async () => {
    if (!hasBackendToken) return;
    setDeploying(true);
    setDeployMessage(null);
    setDeploySuccessUrl(null);
    try {
      const res = await fetch('/api/firebase/deploy', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        hostingUrl?: string;
        message?: string;
        error?: string;
      };
      if (data.ok && data.hostingUrl) {
        setDeploySuccessUrl(data.hostingUrl);
        setDeployMessage(data.message || `Deployed live to ${data.hostingUrl}`);
        void fetchHostingStatus();
      } else {
        setDeployMessage(
          data.message ||
            data.error ||
            'Build verified. Download the 1-Click Firebase Hosting Kit below or run the CLI command to publish.'
        );
      }
    } catch {
      setDeployMessage('Unable to reach local deploy endpoint. Use the CLI command or GitHub Actions workflow.');
    } finally {
      setDeploying(false);
    }
  };

  const handleDownloadHostingKit = async () => {
    if (!hasBackendToken) return;
    setDownloadingKit(true);
    try {
      const res = await fetch('/api/firebase/hosting-kit', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setDeployMessage('Unable to assemble the Firebase Hosting Kit right now.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'TerraNova-Firebase-Hosting-Kit.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setDeployMessage(
        'Downloaded TerraNova-Firebase-Hosting-Kit.zip — unzip and double-click DEPLOY_TO_FIREBASE.bat (Windows) or run deploy-firebase.sh (macOS/Linux).'
      );
    } catch {
      setDeployMessage('Failed to download Firebase Hosting Kit.');
    } finally {
      setDownloadingKit(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-emerald-950 text-white shrink-0">
          <div className="flex items-center gap-2.5">
            <Cloud className="w-5 h-5 text-emerald-300" />
            <div>
              <h2 className="text-sm font-semibold">Firebase Cloud Sync &amp; Direct Hosting Deploy</h2>
              <p className="text-[11px] text-emerald-200/90 font-mono">{projectId}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Firebase Cloud Sync dialog"
            className="p-1.5 rounded-lg hover:bg-white/10 text-emerald-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switch Tabs */}
        <div className="px-5 pt-3.5 pb-0 shrink-0">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 text-xs font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('sync')}
              className={`py-2 px-3 rounded-md flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'sync'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>Firestore Cloud Sync</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('deploy')}
              className={`py-2 px-3 rounded-md flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'deploy'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Rocket className="w-3.5 h-3.5" />
              <span>Deploy &amp; Live Links</span>
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 text-sm overflow-y-auto">
          {activeTab === 'sync' ? (
            <>
              {!authReady ? (
                <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Initializing Firebase session...</span>
                </div>
              ) : !firebaseUser ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2">
                    <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-white">
                      <CloudOff className="w-4 h-4 text-slate-500" />
                      <span>Connect Your Google Account for Multi-Device Cloud Persistence</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      Sign in with Google via Firebase Authentication to sync your TerraNova GIS waypoints,
                      environmental risk projects, field operations, verified Areas of Interest links, and
                      risk model weights in real time across devices.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={signingIn}
                    onClick={() => void signInWithGoogle()}
                    className="w-full py-2.5 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>{signingIn ? 'Opening Google Sign-In...' : 'Sign in with Google (Firebase Auth)'}</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3 p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30">
                    <div className="flex items-center gap-3 min-w-0">
                      {firebaseUser.photoURL ? (
                        <img
                          src={firebaseUser.photoURL}
                          alt={firebaseUser.displayName || 'Google account avatar'}
                          referrerPolicy="no-referrer"
                          className="w-9 h-9 rounded-lg object-cover border border-emerald-300 dark:border-emerald-800"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-emerald-700 text-white flex items-center justify-center font-semibold">
                          {(firebaseUser.displayName || firebaseUser.email || 'U')[0].toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {firebaseUser.displayName || 'Authenticated Operator'}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                          {firebaseUser.email}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void signOutFirebase()}
                      className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Disconnect</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                    {[
                      { label: 'Cloud Waypoints', count: cloudData.waypoints.length },
                      { label: 'Cloud Projects', count: cloudData.projects.length },
                      { label: 'Field Ops', count: cloudData.fieldOps.length },
                      { label: 'AOI Links', count: cloudData.aoiLinks.length },
                    ].map((stat) => (
                      <div
                        key={stat.label}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60"
                      >
                        <div className="text-lg font-bold font-mono tabular-nums text-emerald-800 dark:text-emerald-400">
                          {stat.count}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-400">{stat.label}</div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <button
                      type="button"
                      disabled={pushing}
                      onClick={() => void handlePushWorkspace()}
                      className="flex-1 py-2.5 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <CloudUpload className="w-4 h-4" />
                      <span>{pushing ? 'Pushing to Firestore...' : 'Push Workspace to Firebase'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={pulling}
                      onClick={() => void handlePullRiskConfig()}
                      className="flex-1 py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <DownloadCloud className="w-4 h-4" />
                      <span>{pulling ? 'Applying...' : 'Pull Cloud Risk Settings'}</span>
                    </button>
                  </div>

                  <div className="flex items-start gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span>
                      Protected by owner-isolated Firestore security rules (email verification, strict schema
                      validation, and parent workspace gating).
                    </span>
                  </div>
                </div>
              )}

              {statusNote && (
                <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-900 dark:text-emerald-200">
                  {statusNote}
                </div>
              )}

              {syncError && (
                <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200 break-words">
                  {syncError}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-4">
              {/* Current Active Safe Access Link */}
              {currentOrigin && (
                <div className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-950 dark:text-emerald-200 flex items-center gap-1.5">
                      <Globe2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                      <span>Live Safe Access Link (Active Now)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText('origin', currentOrigin)}
                      className="px-2 py-1 rounded-md border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-[11px] font-medium text-emerald-900 dark:text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'origin' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedKey === 'origin' ? 'Copied' : 'Copy Link'}</span>
                    </button>
                  </div>
                  <div className="text-xs font-mono text-slate-800 dark:text-slate-200 break-all">
                    {currentOrigin}
                  </div>
                </div>
              )}

              {/* Firebase Hosting Target URLs */}
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Firebase Hosting URLs ({projectId})
                  </div>
                  {hasBackendToken && (
                    <button
                      type="button"
                      disabled={checkingStatus}
                      onClick={() => void fetchHostingStatus()}
                      className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${checkingStatus ? 'animate-spin' : ''}`} />
                      <span>Check Live Status</span>
                    </button>
                  )}
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <a
                      href={firebaseWebAppUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono text-emerald-800 dark:text-emerald-400 hover:underline truncate flex items-center gap-1"
                    >
                      <span className="truncate">{firebaseWebAppUrl}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                    <button
                      type="button"
                      onClick={() => copyText('webapp', firebaseWebAppUrl)}
                      className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer shrink-0"
                    >
                      {copiedKey === 'webapp' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <a
                      href={firebaseAltUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono text-slate-600 dark:text-slate-400 hover:underline truncate flex items-center gap-1"
                    >
                      <span className="truncate">{firebaseAltUrl}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                    <a
                      href={firebaseConsoleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:underline shrink-0"
                    >
                      Firebase Console
                    </a>
                  </div>
                </div>

                {hostingStatus && (
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 pt-1 border-t border-slate-200 dark:border-slate-800">
                    Config Ready: {hostingStatus.ready ? 'Yes (firebase.json + .firebaserc + firestore.rules)' : 'Pending'} ·{' '}
                    Live Site: {hostingStatus.liveReachable ? `Online (HTTP ${hostingStatus.liveStatus})` : 'Awaiting first deploy'}
                  </div>
                )}
              </div>

              {/* Direct Deploy Actions */}
              {isAdmin && hasBackendToken && (
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    disabled={deploying}
                    onClick={() => void handleDirectFirebaseDeploy()}
                    className="flex-1 py-2.5 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Rocket className="w-4 h-4" />
                    <span>{deploying ? 'Building & Deploying...' : 'Deploy to Firebase Hosting Now'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={downloadingKit}
                    onClick={() => void handleDownloadHostingKit()}
                    className="flex-1 py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>{downloadingKit ? 'Packaging...' : 'Download 1-Click Hosting Kit'}</span>
                  </button>
                </div>
              )}

              {/* One-Line CLI Command */}
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-900 text-slate-100 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5" />
                    <span>One-Command Firebase Hosting Deploy</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText('cli', cliCommand)}
                    className="text-emerald-400 hover:text-emerald-300 cursor-pointer"
                  >
                    {copiedKey === 'cli' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <code className="block text-[11px] font-mono text-emerald-300 break-all">{cliCommand}</code>
              </div>

              {deploySuccessUrl && (
                <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2">
                  <span>Live at {deploySuccessUrl}</span>
                  <a
                    href={deploySuccessUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold underline shrink-0"
                  >
                    Open Live App
                  </a>
                </div>
              )}

              {deployMessage && (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {deployMessage}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

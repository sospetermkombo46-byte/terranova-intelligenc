import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Compass,
  Globe2,
  KeyRound,
  Link2,
  LogIn,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  SecurityLockdownInfo,
  UserAccount,
} from '../types/grmas.ts';
import {
  ForestryThemeBackdrop,
  FORESTRY_THEMES,
  useForestryThemeCycle,
} from './ForestryThemeBackdrop.tsx';
import { dispatchSecurityVanish } from './SecurityShieldOverlay.tsx';
import { useFirebase } from '../firebase/FirebaseProvider.tsx';

interface AuthGateProps {
  initialLockdown?: SecurityLockdownInfo | null;
  needsBootstrap?: boolean;
  onAuthenticated: (token: string, user: UserAccount) => void;
}

interface InvitePreview {
  fullName: string;
  email?: string;
  suggestedUsername?: string;
  role: string;
  allowedModules: string[];
  expiresAt: string;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  initialLockdown,
  onAuthenticated,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Private Founder Access Link State (?admin=<key> — optional fast link sign-in)
  const [adminAccessKey, setAdminAccessKey] = useState<string | null>(null);
  const [adminGateChecking, setAdminGateChecking] = useState(false);

  // Invite-Link Onboarding State (?invite=<token>)
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [inviteChecking, setInviteChecking] = useState(false);
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(null);
  const [inviteAlreadyClaimed, setInviteAlreadyClaimed] = useState(false);
  const [inviteTab, setInviteTab] = useState<'signup' | 'login'>('signup');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteUsername, setInviteUsername] = useState('');
  const [inviteFullName, setInviteFullName] = useState('');
  const [invitePassword, setInvitePassword] = useState('');
  const [inviteConfirmPassword, setInviteConfirmPassword] = useState('');

  const { themeIndex, activeTheme, setThemeIndex } = useForestryThemeCycle(true);
  const { firebaseUser, signingIn: firebaseSigningIn, signInWithGoogle } = useFirebase();
  const [firebaseAuthPending, setFirebaseAuthPending] = useState(false);

  const completeFirebaseSignIn = async (userObj: {
    uid: string;
    email: string | null;
    displayName: string | null;
    emailVerified: boolean;
    getIdToken?: (forceRefresh?: boolean) => Promise<string>;
  }) => {
    setError(null);
    // Attempt to exchange the verified Google Firebase ID token for a real restart-proof backend session token
    if (typeof userObj.getIdToken === 'function') {
      try {
        const idToken = await userObj.getIdToken(false);
        const res = await fetch('/api/auth/firebase-exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          if (data.token && data.user) {
            onAuthenticated(String(data.token), data.user as UserAccount);
            return;
          }
        } else if (res.status !== 404 && res.status !== 501) {
          const data = await res.json().catch(() => ({}));
          if (res.status === 503 && data.lockdown?.locked) {
            setLockdown(data.lockdown as SecurityLockdownInfo);
            return;
          }
          setError(data.error || 'Unable to authorize this Google account on the workstation.');
          return;
        }
      } catch {
        // Backend unreachable (e.g. static Firebase Hosting) — fall back to offline/Firebase-only mode below
      }
    }

    const emailLower = (userObj.email || '').toLowerCase();
    const isOwnerAdmin = emailLower === 'sospetermkombo46@gmail.com' && userObj.emailVerified;
    const mappedUser: UserAccount = {
      id: userObj.uid,
      username: userObj.displayName || userObj.email?.split('@')[0] || 'FirebaseOperator',
      fullName: userObj.displayName || (isOwnerAdmin ? 'Sospeter Mkombo' : 'Firebase GIS Operator'),
      email: userObj.email || undefined,
      role: isOwnerAdmin ? 'Administrator' : 'GIS Analyst',
      isOwner: isOwnerAdmin,
      active: true,
      permissions: {
        canImportData: true,
        canExportReports: true,
        canEditProjects: true,
        canDeleteRecords: isOwnerAdmin,
        canManageTemplates: isOwnerAdmin,
        canUseAiStudio: true,
        canChangeSettings: isOwnerAdmin,
        canDownloadAppBuilds: isOwnerAdmin,
      },
      createdAt: new Date().toISOString(),
    };
    onAuthenticated('firebase-session', mappedUser);
  };

  useEffect(() => {
    if (firebaseAuthPending && firebaseUser) {
      setFirebaseAuthPending(false);
      void completeFirebaseSignIn(firebaseUser);
    }
  }, [firebaseAuthPending, firebaseUser]);

  const handleGoogleFirebaseLogin = async () => {
    setError(null);
    if (firebaseUser) {
      await completeFirebaseSignIn(firebaseUser);
      return;
    }
    setFirebaseAuthPending(true);
    await signInWithGoogle();
  };

  // Security Shutdown Lockdown State
  const [lockdown, setLockdown] = useState<SecurityLockdownInfo | null>(
    initialLockdown?.locked ? initialLockdown : null
  );
  const [recoverUser, setRecoverUser] = useState('');
  const [recoverPass, setRecoverPass] = useState('');
  const [recoverMsg, setRecoverMsg] = useState<string | null>(null);

  useEffect(() => {
    if (initialLockdown?.locked) setLockdown(initialLockdown);
    else if (initialLockdown && !initialLockdown.locked) setLockdown(null);
  }, [initialLockdown]);

  // Detect ?admin=<key> OR ?invite=<token> in URL and validate against server
  // For Admin: link signs in directly with ZERO login panel. When no link is present, zero login UI is rendered.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rawAdminKey = params.get('admin')?.trim();
    const rawToken = params.get('invite')?.trim();

    if (rawAdminKey) {
      setAdminAccessKey(rawAdminKey);
      setAdminGateChecking(true);
      const cleanUrl = `${window.location.origin}${window.location.pathname}`;
      window.history.replaceState({}, document.title, cleanUrl);

      fetch('/api/auth/admin-gate/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: rawAdminKey }),
      })
        .then(async (r) => {
          const d = await r.json().catch(() => ({}));
          if (r.ok && d.valid && d.token && d.user) {
            onAuthenticated(String(d.token), d.user as UserAccount);
            return;
          }
          if (r.ok && d.valid && d.lockdown?.locked) {
            setLockdown(d.lockdown as SecurityLockdownInfo);
            return;
          }
          if (r.status === 503 && d.lockdown?.locked) {
            setLockdown(d.lockdown as SecurityLockdownInfo);
          }
          setAdminAccessKey(null);
          dispatchSecurityVanish('Blocked unauthorized admin access link probe', undefined, r.status !== 503);
        })
        .catch(() => {
          setAdminAccessKey(null);
        })
        .finally(() => setAdminGateChecking(false));
      return;
    }

    if (!rawToken) return;

    setInviteToken(rawToken);
    setInviteChecking(true);
    setInviteError(null);
    fetch(`/api/invites/validate/${encodeURIComponent(rawToken)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.valid) {
          setInviteError(d.error || 'Invitation link is invalid or expired.');
          setInvitePreview(null);
          return;
        }
        const inv = d.invite as InvitePreview;
        setInvitePreview(inv);
        setInviteFullName(inv.fullName || '');
        setInviteUsername(inv.suggestedUsername || '');
        if (d.alreadyClaimed) {
          setInviteAlreadyClaimed(true);
          setInviteTab('login');
          if (d.claimedUsername) setUsername(String(d.claimedUsername));
        } else {
          setInviteAlreadyClaimed(false);
          setInviteTab('signup');
        }
      })
      .catch(() => {
        setInviteError('Unable to verify invitation link right now.');
      })
      .finally(() => setInviteChecking(false));
  }, []);

  const handleLockdownResponse = (status: number, data: Record<string, unknown>) => {
    const ld = data.lockdown as SecurityLockdownInfo | undefined;
    if (status === 503 && ld?.locked) {
      setLockdown(ld);
      return true;
    }
    return false;
  };

  const handleLoginSubmit = async (e: React.FormEvent, loginMode: 'operator' | 'member' = 'operator') => {
    e.preventDefault();
    setError(null);
    setRecoverMsg(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          password,
          loginMode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (handleLockdownResponse(res.status, data)) {
        dispatchSecurityVanish('Security lockdown triggered on unauthorized attack', undefined, false);
        return;
      }
      if (!res.ok) {
        setError(data.error || 'Invalid username or password.');
        setPassword('');
        return;
      }

      if (data.token && data.user) {
        // Strip ?invite= from URL bar once signed in
        const cleanUrl = `${window.location.origin}${window.location.pathname}`;
        window.history.replaceState({}, document.title, cleanUrl);
        onAuthenticated(data.token, data.user);
      } else {
        setError('Authentication response incomplete.');
      }
    } catch {
      setError('Unable to reach TerraNova Intelligence authentication service.');
    } finally {
      setLoading(false);
    }
  };

  const handleAcceptInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteToken) return;
    setError(null);
    if (invitePassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (invitePassword !== inviteConfirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/invites/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: inviteToken,
          username: inviteUsername.trim(),
          fullName: inviteFullName.trim(),
          password: invitePassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Unable to activate invitation account.');
        return;
      }
      // Clean ?invite= from browser address bar
      const cleanUrl = `${window.location.origin}${window.location.pathname}`;
      window.history.replaceState({}, document.title, cleanUrl);
      if (data.token && data.user) {
        onAuthenticated(data.token, data.user);
      }
    } catch {
      setError('Unable to reach invitation activation service.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverSystem = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/security/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: recoverUser.trim(), password: recoverPass }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Recovery failed.');
        return;
      }
      setLockdown(null);
      setRecoverUser('');
      setRecoverPass('');
      setRecoverMsg(`System restored from incident ${data.recoveredFrom}.`);
      // Re-verify the private admin link now that lockdown is lifted so Founder enters directly
      if (adminAccessKey) {
        const verifyRes = await fetch('/api/auth/admin-gate/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: adminAccessKey }),
        });
        const verifyData = await verifyRes.json().catch(() => ({}));
        if (verifyRes.ok && verifyData.valid && verifyData.token && verifyData.user) {
          onAuthenticated(String(verifyData.token), verifyData.user as UserAccount);
        }
      }
    } catch {
      setError('Unable to reach recovery service.');
    } finally {
      setLoading(false);
    }
  };

  const clearInviteParam = () => {
    setInviteToken(null);
    setInvitePreview(null);
    setInviteError(null);
    const cleanUrl = `${window.location.origin}${window.location.pathname}`;
    window.history.replaceState({}, document.title, cleanUrl);
  };

  const hasAccessPanel = true;

  return (
    <div className="relative min-h-screen text-slate-900 dark:text-slate-100 flex flex-col items-center justify-center p-6 overflow-hidden">
      {/* 5-Second Auto-Rotating Tanzania Forestry & Nature Theme Backdrop */}
      <ForestryThemeBackdrop themeIndex={themeIndex} variant="auth" />

      <div
        className={`relative z-10 w-full ${
          hasAccessPanel ? 'max-w-5xl grid grid-cols-1 lg:grid-cols-12' : 'max-w-3xl'
        } border border-white/20 dark:border-slate-700/60 bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl rounded-2xl shadow-2xl overflow-hidden transition-all`}
      >
        {/* Left / Main Prestigious Founder-Branded Enterprise Identity Panel */}
        <div
          className={`${
            hasAccessPanel ? 'lg:col-span-5' : 'w-full'
          } bg-gradient-to-br from-[#072620]/95 via-[#0B352D]/95 to-[#0A2540]/95 text-slate-100 p-8 lg:p-10 flex flex-col justify-between`}
        >
          <div>
            <div className="flex items-center gap-2 text-emerald-300 text-xs font-mono tracking-wide">
              <Compass className="w-4 h-4 shrink-0 text-sky-300" />
              <span>Environmental GIS &amp; Risk Intelligence</span>
            </div>

            <h1 className="mt-5 text-2xl lg:text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
              TerraNova Intelligence™
            </h1>
            <div className="mt-1.5 text-xs font-medium text-sky-200 tracking-wide">
              Founded by Sospeter Mkombo
            </div>

            <p className="mt-4 text-sm text-slate-200/90 leading-relaxed max-w-xl">
              Transforming geographic data into environmental intelligence, predictive risk insights, and strategic decisions across Tanzania&apos;s forests, watersheds, and protected landscapes.
            </p>

            <div className="mt-7 pt-6 border-t border-white/15 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-4 text-xs text-slate-300">
              <div className="flex items-start gap-3">
                <Globe2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">Geospatial Risk &amp; Forestry Intelligence</div>
                  <div className="mt-0.5 text-slate-300/85">
                    Interactive GIS mapping, Tanzania Areas of Interest GeoPackages, multi-season change detection, flexible digitized polygons, AI insights, and executive reporting.
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">Protected Private Infrastructure</div>
                  <div className="mt-0.5 text-slate-300/85">
                    Restricted invitation-only environmental intelligence workstation safeguarded by active intrusion &amp; anti-inspection shields.
                  </div>
                </div>
              </div>
            </div>

          </div>

          <div className="mt-8 pt-4 border-t border-white/15 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-emerald-200/90">
              <span className="font-medium truncate">Theme: {activeTheme.name}</span>
              <div className="flex items-center gap-1.5">
                {FORESTRY_THEMES.map((t, idx) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setThemeIndex(idx)}
                    title={t.name}
                    className={`w-2 h-2 rounded-full transition-all cursor-pointer ${
                      idx === themeIndex ? 'bg-emerald-300 scale-125' : 'bg-white/30 hover:bg-white/60'
                    }`}
                  />
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums">
              <span>© TerraNova Intelligence™</span>
              <span>EPSG:4326 · UTM 35S–37S</span>
            </div>
          </div>
        </div>

        {/* Right Panel: Lockdown Recovery, Invite Onboarding, First-Run Setup, or Operator Sign-In */}
        {hasAccessPanel && (
          <div className="lg:col-span-7 p-8 lg:p-10 flex flex-col justify-center bg-white/88 dark:bg-slate-900/88">
            {adminGateChecking ? (
              <div className="py-12 text-center text-xs font-mono text-slate-500">
                Verifying private Founder access link...
              </div>
            ) : lockdown?.locked ? (
              <div className="space-y-5">
                <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 space-y-2">
                  <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300 font-semibold text-sm">
                    <ShieldAlert className="w-5 h-5 shrink-0" />
                    <span>TerraNova Emergency Security Shutdown Active (5-Minute Shield)</span>
                  </div>
                  <p className="text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
                    The platform detected suspicious activity or an intrusion probe and immediately terminated active sessions to protect geospatial datasets and credentials.
                  </p>
                  <div className="pt-2 border-t border-rose-200 dark:border-rose-800/70 grid grid-cols-2 gap-2 text-[11px] font-mono text-rose-900 dark:text-rose-200">
                    <div>Incident: {lockdown.incidentId}</div>
                    <div>Source: {lockdown.sourceIp || 'local'}</div>
                    <div className="col-span-2">Trigger: {lockdown.reason}</div>
                    <div className="col-span-2">Time: {lockdown.triggeredAt}</div>
                  </div>
                </div>

                <form onSubmit={handleRecoverSystem} className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Founder Administrator Recovery Unlock
                  </h2>
                  <div>
                    <label className="block text-xs font-medium mb-1">Administrator Username</label>
                    <input
                      type="text"
                      required
                      value={recoverUser}
                      onChange={(e) => setRecoverUser(e.target.value)}
                      placeholder="Enter username"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Administrator Password</label>
                    <input
                      type="password"
                      required
                      value={recoverPass}
                      onChange={(e) => setRecoverPass(e.target.value)}
                      placeholder="Enter password"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  {error && (
                    <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 text-xs text-rose-700 dark:text-rose-300">
                      {error}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-sm font-medium cursor-pointer disabled:opacity-60"
                  >
                    {loading ? 'Verifying Administrator...' : 'Verify Administrator & Lift Shutdown'}
                  </button>
                </form>
              </div>
            ) : inviteToken ? (
              /* Official Invitation Link Acceptance Flow */
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="flex items-center gap-1.5 text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                      <Link2 className="w-3.5 h-3.5" />
                      <span>OFFICIAL INVITATION LINK</span>
                    </div>
                    <h2 className="text-lg font-semibold text-slate-900 dark:text-white mt-0.5">
                      Activate Your Invited Account
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={clearInviteParam}
                    className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                    title="Close invitation"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {inviteChecking ? (
                  <div className="py-10 text-center text-xs text-slate-500 font-mono">
                    Verifying invitation link with TerraNova Intelligence™...
                  </div>
                ) : inviteError ? (
                  <div className="space-y-4">
                    <div className="p-4 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                      {inviteError}
                    </div>
                    <button
                      type="button"
                      onClick={clearInviteParam}
                      className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-emerald-800 text-white text-xs font-medium cursor-pointer"
                    >
                      Return to Platform
                    </button>
                  </div>
                ) : invitePreview ? (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-lg bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 text-xs space-y-1">
                      <div className="font-semibold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>Welcome, {invitePreview.fullName}</span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-300">
                        Assigned Role: <strong>{invitePreview.role}</strong> · Permitted Options:{' '}
                        <strong>{invitePreview.allowedModules.length} module(s)</strong>
                      </div>
                    </div>

                    {/* Sign Up / Log In Tab Switcher */}
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium">
                      <button
                        type="button"
                        disabled={inviteAlreadyClaimed}
                        onClick={() => {
                          setInviteTab('signup');
                          setError(null);
                        }}
                        className={`py-2 rounded-md transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          inviteTab === 'signup'
                            ? 'bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {inviteAlreadyClaimed ? 'Account Already Created' : '1. Sign Up (New Account)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setInviteTab('login');
                          setError(null);
                        }}
                        className={`py-2 rounded-md transition-colors cursor-pointer ${
                          inviteTab === 'login'
                            ? 'bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        2. Log In (Returning User)
                      </button>
                    </div>

                    {inviteTab === 'signup' && !inviteAlreadyClaimed ? (
                      <form onSubmit={handleAcceptInviteSubmit} className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Full Name
                            </label>
                            <input
                              type="text"
                              required
                              value={inviteFullName}
                              onChange={(e) => setInviteFullName(e.target.value)}
                              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Choose Username
                            </label>
                            <input
                              type="text"
                              required
                              value={inviteUsername}
                              onChange={(e) => setInviteUsername(e.target.value)}
                              placeholder="e.g. juma.gis"
                              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Create Password (min 8 chars)
                            </label>
                            <input
                              type="password"
                              required
                              minLength={8}
                              value={invitePassword}
                              onChange={(e) => setInvitePassword(e.target.value)}
                              placeholder="At least 8 characters"
                              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Confirm Password
                            </label>
                            <input
                              type="password"
                              required
                              minLength={8}
                              value={inviteConfirmPassword}
                              onChange={(e) => setInviteConfirmPassword(e.target.value)}
                              placeholder="Repeat password"
                              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                        </div>

                        {error && (
                          <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 text-xs text-rose-700 dark:text-rose-300">
                            {error}
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={loading}
                          className="w-full py-2.5 px-4 rounded-lg bg-gradient-to-r from-emerald-800 to-sky-800 hover:from-emerald-900 hover:to-sky-900 text-white text-sm font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                        >
                          <KeyRound className="w-4 h-4" />
                          <span>{loading ? 'Creating Account...' : 'Sign Up & Log In Now'}</span>
                        </button>
                      </form>
                    ) : (
                      <form onSubmit={(e) => void handleLoginSubmit(e, 'member')} className="space-y-4">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Username
                          </label>
                          <input
                            type="text"
                            required
                            autoComplete="username"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            placeholder="Enter your username"
                            className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Password
                          </label>
                          <input
                            type="password"
                            required
                            autoComplete="current-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Enter your password"
                            className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        {error && (
                          <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 text-xs text-rose-700 dark:text-rose-300">
                            {error}
                          </div>
                        )}
                        <button
                          type="submit"
                          disabled={loading}
                          className="w-full py-2.5 px-4 rounded-lg bg-gradient-to-r from-emerald-800 to-sky-800 hover:from-emerald-900 hover:to-sky-900 text-white text-sm font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                        >
                          <LogIn className="w-4 h-4" />
                          <span>{loading ? 'Signing In...' : 'Log In to Assigned Workspace'}</span>
                        </button>
                      </form>
                    )}
                  </div>
                ) : null}
              </div>
            ) : (
              <form onSubmit={(e) => void handleLoginSubmit(e, 'operator')} className="space-y-4">
                <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>ADMINISTRATOR LOGIN ONLY · NO SIGN-UP</span>
                  </div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white mt-0.5">
                    Sign In to TerraNova Intelligence™
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Enter your Administrator username and password to access the standalone GIS workstation.
                  </p>
                </div>

                {recoverMsg && (
                  <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
                    {recoverMsg}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter your username (e.g. Sospeter)"
                    className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                {error && (
                  <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 text-xs text-rose-700 dark:text-rose-300">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-lg bg-gradient-to-r from-emerald-800 to-sky-800 hover:from-emerald-900 hover:to-sky-900 text-white text-sm font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <LogIn className="w-4 h-4" />
                  <span>{loading ? 'Authenticating...' : 'Sign In to Workstation'}</span>
                </button>

                <div className="relative flex items-center py-1">
                  <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                  <span className="px-2.5 text-[11px] text-slate-400">or Firebase Cloud Access</span>
                  <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                </div>

                <button
                  type="button"
                  disabled={firebaseSigningIn}
                  onClick={() => void handleGoogleFirebaseLogin()}
                  className="w-full py-2.5 px-4 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-900 dark:text-emerald-200 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Cloud className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>
                    {firebaseSigningIn
                      ? 'Opening Google Sign-In...'
                      : firebaseUser
                        ? `Continue as ${firebaseUser.email || firebaseUser.displayName}`
                        : 'Sign in with Google (Firebase Hosting Ready)'}
                  </span>
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      <footer className="relative z-10 mt-6 text-center text-[11px] text-white/85 drop-shadow">
        © TerraNova Intelligence™ · Founded by Sospeter Mkombo · &ldquo;Transforming Geographic Data into Environmental Intelligence.&rdquo;
      </footer>
    </div>
  );
};

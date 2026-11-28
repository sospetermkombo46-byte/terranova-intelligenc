import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Hash,
  KeyRound,
  Link2,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  ModuleId,
  TeamChannel,
  TeamChannelRole,
  UserAccount,
  UserInviteRecord,
  UserPermissions,
} from '../types/grmas.ts';

interface UserManagementPanelProps {
  token: string;
  currentUser: UserAccount;
  users: UserAccount[];
  invites?: UserInviteRecord[];
  teamChannels?: TeamChannel[];
  onUsersChanged: () => Promise<void>;
}

const ASSIGNABLE_MODULES: Array<{ id: ModuleId; label: string; group: string }> = [
  { id: 'national-intelligence', label: 'National Intelligence', group: 'Intelligence' },
  { id: 'gis-maps', label: 'GIS Maps', group: 'Intelligence' },
  { id: 'spatial-lab', label: 'Spatial Lab (3D · EUDR)', group: 'Intelligence' },
  { id: 'areas-of-interest', label: 'Tanzania Areas of Interest', group: 'Intelligence' },
  { id: 'change-detection', label: 'Change Detection', group: 'Intelligence' },
  { id: 'environmental-monitoring', label: 'Environmental Monitoring', group: 'Intelligence' },
  { id: 'risk-assessment', label: 'Risk Assessment', group: 'Intelligence' },
  { id: 'ai-studio', label: 'AI Insights & PPT Writer', group: 'Intelligence' },
  { id: 'data-import', label: 'Data Import', group: 'Data Management' },
  { id: 'dataset-manager', label: 'Dataset Manager', group: 'Data Management' },
  { id: 'polygon-boundary', label: 'Polygon Builder', group: 'Data Management' },
  { id: 'project-assessment', label: 'Project Assessment', group: 'Data Management' },
  { id: 'reports-exports', label: 'Reports & Exports', group: 'Data Management' },
  { id: 'gps-validation', label: 'GPS Validation', group: 'Field Operations' },
  { id: 'field-operations', label: 'Field Operations', group: 'Field Operations' },
  { id: 'waypoints', label: 'Waypoints', group: 'Field Operations' },
  { id: 'calendar', label: 'Calendar', group: 'Field Operations' },
];

const PERMISSION_LABELS: Array<{ key: keyof UserPermissions; label: string; hint: string }> = [
  { key: 'canExportReports', label: 'Export Maps, PDFs & ZIPs', hint: 'Download PNG maps, PDF Map Books, AOI GeoPackages & certificates' },
  { key: 'canImportData', label: 'Import Spatial Datasets', hint: 'Upload CSV, Excel, Shapefile, GeoJSON & KML layers' },
  { key: 'canEditProjects', label: 'Create & Restore Projects', hint: 'Add new project assessments and restore deleted ones' },
  { key: 'canUseAiStudio', label: 'Use AI Analysis & PPT Writer', hint: 'Run Gemini analysis and slide generation' },
  { key: 'canManageTemplates', label: 'Save Custom Templates', hint: 'Create or remove custom branding presets' },
  { key: 'canChangeSettings', label: 'Modify Risk Weights / Network', hint: 'Adjust risk thresholds and Online/Offline mode' },
  { key: 'canDeleteRecords', label: 'Delete Datasets & Projects', hint: 'Delete uploaded datasets or projects' },
  { key: 'canDownloadAppBuilds', label: 'Download Desktop & Mobile Apps', hint: 'Owner-controlled access to install or download Windows, macOS, Android & iOS apps' },
];

const ROLE_PRESETS: Record<
  'Viewer' | 'Field Officer' | 'GIS Analyst',
  { modules: ModuleId[]; permissions: UserPermissions; description: string }
> = {
  Viewer: {
    description: 'Read-only maps, Tanzania AOIs, and report downloads only',
    modules: ['national-intelligence', 'gis-maps', 'areas-of-interest', 'environmental-monitoring', 'reports-exports'],
    permissions: {
      canImportData: false,
      canExportReports: true,
      canEditProjects: false,
      canDeleteRecords: false,
      canManageTemplates: false,
      canUseAiStudio: false,
      canChangeSettings: false,
      canDownloadAppBuilds: false,
    },
  },
  'Field Officer': {
    description: 'Field GPS validation, waypoints, patrol operations, AOI navigation & maps',
    modules: ['gis-maps', 'areas-of-interest', 'gps-validation', 'field-operations', 'waypoints', 'calendar'],
    permissions: {
      canImportData: false,
      canExportReports: true,
      canEditProjects: false,
      canDeleteRecords: false,
      canManageTemplates: false,
      canUseAiStudio: false,
      canChangeSettings: false,
      canDownloadAppBuilds: false,
    },
  },
  'GIS Analyst': {
    description: 'Data import, polygon digitization, change detection, maps & exports (no delete/admin)',
    modules: [
      'national-intelligence',
      'gis-maps',
      'areas-of-interest',
      'change-detection',
      'environmental-monitoring',
      'risk-assessment',
      'data-import',
      'dataset-manager',
      'polygon-boundary',
      'project-assessment',
      'reports-exports',
    ],
    permissions: {
      canImportData: true,
      canExportReports: true,
      canEditProjects: true,
      canDeleteRecords: false,
      canManageTemplates: true,
      canUseAiStudio: false,
      canChangeSettings: false,
      canDownloadAppBuilds: false,
    },
  },
};

export const UserManagementPanel: React.FC<UserManagementPanelProps> = ({
  token,
  currentUser,
  users,
  invites = [],
  teamChannels = [],
  onUsersChanged,
}) => {
  const isAdmin = Boolean(currentUser.isOwner || currentUser.role === 'Administrator');

  const [mainTab, setMainTab] = useState<'channels' | 'users' | 'invites'>('channels');
  const [formMode, setFormMode] = useState<'none' | 'invite' | 'direct' | 'edit'>('none');
  const [editingUserId, setEditingUserId] = useState<string | null>(null);

  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [role, setRole] = useState<'Viewer' | 'Field Officer' | 'GIS Analyst'>('Viewer');
  const [selectedModules, setSelectedModules] = useState<ModuleId[]>(ROLE_PRESETS.Viewer.modules);
  const [permissions, setPermissions] = useState<UserPermissions>(ROLE_PRESETS.Viewer.permissions);
  const [selectedChannelIds, setSelectedChannelIds] = useState<string[]>([]);

  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [adminAccessKey, setAdminAccessKey] = useState<string>('');
  const [showAdminLink, setShowAdminLink] = useState(false);
  const [rotatingAdminLink, setRotatingAdminLink] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Microsoft Teams-Style Channels State
  const [activeChannelId, setActiveChannelId] = useState<string>(teamChannels[0]?.id ?? '');
  const [channelSubTab, setChannelSubTab] = useState<'members' | 'scope' | 'posts'>('members');
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [newChName, setNewChName] = useState('');
  const [newChDesc, setNewChDesc] = useState('');
  const [newChPrivacy, setNewChPrivacy] = useState<'standard' | 'private'>('standard');
  const [newChSector, setNewChSector] = useState('Forestry & Conservation');
  const [newChModules, setNewChModules] = useState<ModuleId[]>(ROLE_PRESETS['GIS Analyst'].modules);
  const [newChPerms, setNewChPerms] = useState<UserPermissions>(ROLE_PRESETS['GIS Analyst'].permissions);

  const [editChModules, setEditChModules] = useState<ModuleId[]>([]);
  const [editChPerms, setEditChPerms] = useState<UserPermissions>(ROLE_PRESETS.Viewer.permissions);
  const [addMemberUserId, setAddMemberUserId] = useState('');
  const [addMemberRole, setAddMemberRole] = useState<TeamChannelRole>('Member');
  const [channelPostInput, setChannelPostInput] = useState('');
  const [channelBusy, setChannelBusy] = useState(false);

  useEffect(() => {
    if (teamChannels.length > 0 && !teamChannels.some((c) => c.id === activeChannelId)) {
      setActiveChannelId(teamChannels[0].id);
    }
  }, [teamChannels, activeChannelId]);

  const activeChannel = teamChannels.find((c) => c.id === activeChannelId) ?? teamChannels[0] ?? null;

  useEffect(() => {
    if (!activeChannel) return;
    setEditChModules([...activeChannel.allowedModules]);
    setEditChPerms({ ...activeChannel.permissions });
  }, [activeChannel?.id, activeChannel?.allowedModules, activeChannel?.permissions]);

  useEffect(() => {
    if (!isAdmin) return;
    fetch('/api/auth/admin-link', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.adminAccessKey) setAdminAccessKey(String(d.adminAccessKey));
      })
      .catch(() => {});
  }, [token, isAdmin]);

  if (!isAdmin) {
    return null;
  }

  const adminLoginUrl = adminAccessKey
    ? `${window.location.origin}/?admin=${encodeURIComponent(adminAccessKey)}`
    : '';

  const handleRotateAdminLink = async () => {
    setRotatingAdminLink(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/auth/admin-link/rotate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.adminAccessKey) {
        setError(data.error || 'Failed to rotate private Founder access link.');
        return;
      }
      setAdminAccessKey(String(data.adminAccessKey));
      setShowAdminLink(true);
      setMessage('Generated a new Private Founder Access Link. Bookmark it now — your previous link is deactivated.');
    } catch {
      setError('Network error while rotating Founder access link.');
    } finally {
      setRotatingAdminLink(false);
    }
  };

  const buildInviteLink = (inviteToken: string) =>
    `${window.location.origin}${window.location.pathname}?invite=${encodeURIComponent(inviteToken)}`;

  const copyToClipboard = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2500);
    } catch {
      setMessage(`Copy this invite link: ${text}`);
    }
  };

  const applyPreset = (nextRole: 'Viewer' | 'Field Officer' | 'GIS Analyst') => {
    setRole(nextRole);
    setSelectedModules([...ROLE_PRESETS[nextRole].modules]);
    setPermissions({ ...ROLE_PRESETS[nextRole].permissions });
  };

  const resetForm = () => {
    setEditingUserId(null);
    setUsername('');
    setFullName('');
    setEmail('');
    setPassword('');
    setExpiresInDays(7);
    setSelectedChannelIds([]);
    applyPreset('Viewer');
    setError(null);
  };

  const startEdit = (u: UserAccount) => {
    setMainTab('users');
    setFormMode('edit');
    setEditingUserId(u.id);
    setUsername(u.username);
    setFullName(u.fullName);
    setEmail(u.email || '');
    setPassword('');
    const editRole =
      u.role === 'GIS Analyst' || u.role === 'Field Officer' ? u.role : 'Viewer';
    setRole(editRole);
    setSelectedModules(
      u.allowedModules && u.allowedModules.length > 0
        ? u.allowedModules.filter((m) => m !== 'system-health')
        : ROLE_PRESETS[editRole].modules
    );
    setPermissions(u.permissions ? { ...u.permissions } : { ...ROLE_PRESETS[editRole].permissions });
    setSelectedChannelIds(
      u.channelIds ?? teamChannels.filter((c) => c.members.some((m) => m.userId === u.id)).map((c) => c.id)
    );
    setError(null);
    setMessage(null);
  };

  const toggleModule = (modId: ModuleId) => {
    setSelectedModules((prev) =>
      prev.includes(modId) ? prev.filter((m) => m !== modId) : [...prev, modId]
    );
  };

  const togglePerm = (key: keyof UserPermissions) => {
    setPermissions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleUserChannelId = (channelId: string) => {
    setSelectedChannelIds((prev) =>
      prev.includes(channelId) ? prev.filter((id) => id !== channelId) : [...prev, channelId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    if (selectedModules.length === 0) {
      setError('Select at least one allowed module for this user.');
      return;
    }

    setBusy(true);
    try {
      if (formMode === 'invite') {
        const res = await fetch('/api/invites', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            fullName: fullName.trim(),
            email: email.trim() || undefined,
            suggestedUsername: username.trim() || undefined,
            role,
            allowedModules: selectedModules,
            permissions,
            channelIds: selectedChannelIds,
            expiresInDays,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.error || 'Failed to generate invitation link.');
          return;
        }
        const url = buildInviteLink(data.invite.token);
        setLatestInviteUrl(url);
        setMessage(
          `Invite link created for "${data.invite.fullName}" (${role}, ${selectedChannelIds.length} channel(s), ${selectedModules.length} modules).`
        );
        setFormMode('none');
        setMainTab('invites');
        resetForm();
        await onUsersChanged();
      } else if (formMode === 'edit' && editingUserId) {
        const res = await fetch(`/api/users/${editingUserId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            fullName: fullName.trim(),
            email: email.trim(),
            role,
            allowedModules: selectedModules,
            permissions,
            channelIds: selectedChannelIds,
            ...(password.trim() ? { newPassword: password } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.error || 'Failed to update user access.');
          return;
        }
        setMessage(`Updated access controls & channel memberships for "${username}".`);
        setFormMode('none');
        resetForm();
        await onUsersChanged();
      } else if (formMode === 'direct') {
        const res = await fetch('/api/users', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            username: username.trim(),
            fullName: fullName.trim(),
            email: email.trim() || undefined,
            password,
            role,
            allowedModules: selectedModules,
            permissions,
            channelIds: selectedChannelIds,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.error || 'Failed to create limited user.');
          return;
        }
        setMessage(
          `Created limited user "${data.user.username}" (${role}) in ${selectedChannelIds.length} channel(s).`
        );
        setFormMode('none');
        resetForm();
        await onUsersChanged();
      }
    } catch {
      setError('Unable to reach server user management service.');
    } finally {
      setBusy(false);
    }
  };

  // =========================================================================
  // TEAMS-STYLE CHANNEL OPERATIONS
  // =========================================================================
  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChName.trim()) return;
    setChannelBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/channels', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: newChName.trim(),
          description: newChDesc.trim() || `${newChSector} collaborative channel`,
          privacy: newChPrivacy,
          sectorTag: newChSector.trim() || 'General',
          allowedModules: newChModules,
          permissions: newChPerms,
          members: [],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Failed to create Teams channel.');
        return;
      }
      setCreatingChannel(false);
      setNewChName('');
      setNewChDesc('');
      if (data.channel?.id) setActiveChannelId(data.channel.id);
      setMessage(`Created ${newChPrivacy === 'private' ? 'Private' : 'Standard'} channel "#${data.channel?.name}".`);
      await onUsersChanged();
    } finally {
      setChannelBusy(false);
    }
  };

  const handlePatchChannel = async (
    channelId: string,
    patch: Record<string, unknown>,
    successMsg: string
  ) => {
    setChannelBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/channels/${encodeURIComponent(channelId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Failed to update channel.');
        return;
      }
      setMessage(successMsg);
      await onUsersChanged();
    } finally {
      setChannelBusy(false);
    }
  };

  const handleDeleteChannel = async (ch: TeamChannel) => {
    setChannelBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/channels/${encodeURIComponent(ch.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Failed to delete channel.');
        return;
      }
      setMessage(`Deleted channel "#${ch.name}".`);
      await onUsersChanged();
    } finally {
      setChannelBusy(false);
    }
  };

  const handleAddMemberToActiveChannel = async () => {
    if (!activeChannel || !addMemberUserId) return;
    const nextMembers = [
      ...activeChannel.members.filter((m) => m.userId !== addMemberUserId),
      {
        userId: addMemberUserId,
        role: addMemberRole,
        addedAt: new Date().toISOString(),
        addedBy: currentUser.username,
      },
    ];
    await handlePatchChannel(
      activeChannel.id,
      { members: nextMembers },
      `Added member to "#${activeChannel.name}" (${addMemberRole}) and synced channel access.`
    );
    setAddMemberUserId('');
  };

  const handleChangeMemberRole = async (userId: string, nextRole: TeamChannelRole) => {
    if (!activeChannel) return;
    const nextMembers = activeChannel.members.map((m) =>
      m.userId === userId ? { ...m, role: nextRole } : m
    );
    await handlePatchChannel(
      activeChannel.id,
      { members: nextMembers },
      `Updated member role to ${nextRole} in "#${activeChannel.name}".`
    );
  };

  const handleRemoveMemberFromChannel = async (userId: string) => {
    if (!activeChannel) return;
    const nextMembers = activeChannel.members.filter((m) => m.userId !== userId);
    await handlePatchChannel(
      activeChannel.id,
      { members: nextMembers },
      `Removed member from "#${activeChannel.name}" and updated access scope.`
    );
  };

  const handlePostChannelMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChannel || !channelPostInput.trim()) return;
    setChannelBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/channels/${encodeURIComponent(activeChannel.id)}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ body: channelPostInput.trim() }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error || 'Failed to post announcement.');
        return;
      }
      setChannelPostInput('');
      await onUsersChanged();
    } finally {
      setChannelBusy(false);
    }
  };

  const handleRevokeInvite = async (inv: UserInviteRecord) => {
    setError(null);
    const res = await fetch(`/api/invites/${inv.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setMessage(`Revoked invite link for "${inv.fullName}".`);
      await onUsersChanged();
    }
  };

  const handleToggleActive = async (u: UserAccount) => {
    setError(null);
    setMessage(null);
    const nextActive = u.active === false;
    const res = await fetch(`/api/users/${u.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ active: nextActive }),
    });
    if (res.ok) {
      setMessage(
        nextActive
          ? `Restored sign-in access for "${u.username}".`
          : `Suspended "${u.username}" and terminated any active sessions immediately.`
      );
      await onUsersChanged();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Failed to update user status.');
    }
  };

  const handleDeleteUser = async (u: UserAccount) => {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/users/${u.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setConfirmDeleteId(null);
      setMessage(`Permanently removed user "${u.username}" and revoked all sessions.`);
      await onUsersChanged();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Failed to remove user.');
    }
  };

  const nonMemberUsers = activeChannel
    ? users.filter((u) => !activeChannel.members.some((m) => m.userId === u.id))
    : [];

  return (
    <div className="p-5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Users className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>Teams Channels, User Invites &amp; Granular Access Manager</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Organize users into Standard (#) or Private (🔒) Teams-style Channels with automatic module &amp; permission inheritance, or send personal invite links.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (formMode === 'invite') {
                setFormMode('none');
                resetForm();
              } else {
                resetForm();
                setMainTab('users');
                setFormMode('invite');
              }
            }}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer"
          >
            {formMode === 'invite' ? <X className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
            <span>{formMode === 'invite' ? 'Close' : 'Create Invite Link'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (formMode === 'direct') {
                setFormMode('none');
                resetForm();
              } else {
                resetForm();
                setMainTab('users');
                setFormMode('direct');
              }
            }}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Add User Directly</span>
          </button>
        </div>
      </div>

      {/* Private Founder Administrator Access Link Box */}
      {adminLoginUrl && (
        <div className="p-3.5 rounded-xl bg-slate-900 text-slate-100 border border-emerald-700/50 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
              <KeyRound className="w-3.5 h-3.5" />
              <span>Your Direct Link-Only Founder Access URL (Bookmark &amp; Keep Secret)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowAdminLink((s) => !s)}
                className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
              >
                {showAdminLink ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                <span>{showAdminLink ? 'Hide' : 'Show'}</span>
              </button>
              <button
                type="button"
                onClick={() => void copyToClipboard(adminLoginUrl, 'founder-admin-link')}
                className="px-2.5 py-1 rounded-md bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'founder-admin-link' ? (
                  <>
                    <Check className="w-3 h-3" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy Link</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={rotatingAdminLink}
                onClick={() => void handleRotateAdminLink()}
                className="px-2.5 py-1 rounded-md bg-rose-900/80 hover:bg-rose-800 text-rose-100 text-[11px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${rotatingAdminLink ? 'animate-spin' : ''}`} />
                <span>Rotate Link</span>
              </button>
            </div>
          </div>
          <div className="px-2.5 py-1.5 rounded bg-black/50 border border-white/10 font-mono text-[11px] text-emerald-200 break-all select-all">
            {showAdminLink
              ? adminLoginUrl
              : `${window.location.origin}/?admin=••••••••••••••••••••••••`}
          </div>
        </div>
      )}

      {/* Main 3-Tab Switcher: Teams Channels | Users & Access | Invite Links */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
        {[
          { id: 'channels' as const, label: `Teams Channels (${teamChannels.length})`, icon: Hash },
          { id: 'users' as const, label: `Users & Access (${users.length})`, icon: Users },
          { id: 'invites' as const, label: `Invite Links (${invites.length})`, icon: Link2 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = mainTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMainTab(tab.id)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors ${
                active
                  ? 'bg-emerald-800 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {message && (
        <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{message}</span>
        </div>
      )}

      {/* Newly Generated Shareable Invite Link Banner */}
      {latestInviteUrl && (
        <div className="p-3.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-sky-600" />
              Shareable One-Time Invitation Link Ready
            </span>
            <button
              type="button"
              onClick={() => setLatestInviteUrl(null)}
              className="text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              readOnly
              value={latestInviteUrl}
              onFocus={(e) => e.target.select()}
              className="flex-1 px-3 py-1.5 font-mono text-[11px] rounded-lg border border-sky-300 dark:border-sky-800 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
            />
            <button
              type="button"
              onClick={() => void copyToClipboard(latestInviteUrl, 'latest')}
              className="px-3.5 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedId === 'latest' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === 'latest' ? 'Copied!' : 'Copy Invite Link'}</span>
            </button>
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 1: MICROSOFT TEAMS-STYLE CHANNELS WORKSPACE
         ===================================================================== */}
      {mainTab === 'channels' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Teams Channel Rail */}
          <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-800 dark:text-slate-200 uppercase text-[10px] tracking-wider">
                TerraNova Channels
              </span>
              <button
                type="button"
                onClick={() => setCreatingChannel((v) => !v)}
                className="px-2 py-1 rounded-md bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              >
                {creatingChannel ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                <span>{creatingChannel ? 'Cancel' : 'New Channel'}</span>
              </button>
            </div>

            {creatingChannel && (
              <form
                onSubmit={(e) => void handleCreateChannel(e)}
                className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 space-y-2"
              >
                <div className="font-semibold text-slate-900 dark:text-white">
                  Create Teams Channel
                </div>
                <input
                  type="text"
                  required
                  value={newChName}
                  onChange={(e) => setNewChName(e.target.value)}
                  placeholder="Channel name (e.g. Rufiji Forestry Patrol)"
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <input
                  type="text"
                  value={newChDesc}
                  onChange={(e) => setNewChDesc(e.target.value)}
                  placeholder="Purpose / workspace notes..."
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={newChPrivacy}
                    onChange={(e) => setNewChPrivacy(e.target.value as 'standard' | 'private')}
                    className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="standard"># Standard (Open)</option>
                    <option value="private">🔒 Private (Invite Only)</option>
                  </select>
                  <input
                    type="text"
                    value={newChSector}
                    onChange={(e) => setNewChSector(e.target.value)}
                    placeholder="Sector tag"
                    className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="text-[10px] text-slate-500">
                  Preset Scope ({newChModules.length} modules):
                  <div className="flex gap-1.5 mt-1">
                    {(['Viewer', 'Field Officer', 'GIS Analyst'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          setNewChModules([...ROLE_PRESETS[r].modules]);
                          setNewChPerms({ ...ROLE_PRESETS[r].permissions });
                        }}
                        className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={channelBusy}
                  className="w-full py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white font-semibold cursor-pointer disabled:opacity-60"
                >
                  {channelBusy ? 'Creating...' : 'Create Channel'}
                </button>
              </form>
            )}

            <div className="space-y-1">
              {teamChannels.map((ch) => {
                const isSelected = activeChannel?.id === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setActiveChannelId(ch.id)}
                    className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-emerald-800 text-white border-emerald-800 shadow-xs'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:border-emerald-500'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {ch.privacy === 'private' ? (
                        <Lock className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-amber-300' : 'text-amber-600'}`} />
                      ) : (
                        <Hash className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-emerald-200' : 'text-slate-400'}`} />
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{ch.name}</div>
                        <div className={`text-[10px] truncate ${isSelected ? 'text-emerald-100' : 'text-slate-500'}`}>
                          {ch.sectorTag} · {ch.allowedModules.length} modules
                        </div>
                      </div>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] shrink-0 ${
                        isSelected
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {ch.members.length}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Selected Channel Detail Workspace */}
          <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4 text-xs">
            {activeChannel ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                      {activeChannel.privacy === 'private' ? (
                        <Lock className="w-4 h-4 text-amber-600" />
                      ) : (
                        <Hash className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                      )}
                      <span>{activeChannel.name}</span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {activeChannel.privacy === 'private' ? 'Private Channel' : 'Standard Channel'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">{activeChannel.description}</p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={channelBusy}
                      onClick={() =>
                        void handlePatchChannel(
                          activeChannel.id,
                          { privacy: activeChannel.privacy === 'private' ? 'standard' : 'private' },
                          `Changed "#${activeChannel.name}" to ${activeChannel.privacy === 'private' ? 'Standard' : 'Private'}.`
                        )
                      }
                      className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] cursor-pointer"
                    >
                      Make {activeChannel.privacy === 'private' ? 'Standard' : 'Private'}
                    </button>
                    {!activeChannel.isDefault && (
                      <button
                        type="button"
                        disabled={channelBusy}
                        onClick={() => void handleDeleteChannel(activeChannel)}
                        className="px-2.5 py-1 rounded-md border border-rose-300 dark:border-rose-800 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-[11px] flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Channel Sub-Tabs */}
                <div className="flex items-center gap-1.5">
                  {[
                    { id: 'members' as const, label: `Members & Roles (${activeChannel.members.length})` },
                    { id: 'scope' as const, label: `Channel Access Scope (${activeChannel.allowedModules.length} tabs)` },
                    { id: 'posts' as const, label: `Posts & Briefings (${activeChannel.messages.length})` },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setChannelSubTab(st.id)}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                        channelSubTab === st.id
                          ? 'bg-sky-800 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                {/* Sub-Tab A: Channel Members & Owner/Member/Guest Roles */}
                {channelSubTab === 'members' && (
                  <div className="space-y-3">
                    {nonMemberUsers.length > 0 && (
                      <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
                        <select
                          value={addMemberUserId}
                          onChange={(e) => setAddMemberUserId(e.target.value)}
                          className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="">Select user to add to #{activeChannel.name}...</option>
                          {nonMemberUsers.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.fullName} (@{u.username} · {u.role})
                            </option>
                          ))}
                        </select>
                        <select
                          value={addMemberRole}
                          onChange={(e) => setAddMemberRole(e.target.value as TeamChannelRole)}
                          className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="Member">Member</option>
                          <option value="Owner">Channel Owner</option>
                          <option value="Guest">Guest</option>
                        </select>
                        <button
                          type="button"
                          disabled={!addMemberUserId || channelBusy}
                          onClick={() => void handleAddMemberToActiveChannel()}
                          className="px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white font-semibold cursor-pointer disabled:opacity-50"
                        >
                          Add Member
                        </button>
                      </div>
                    )}

                    <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                      {activeChannel.members.map((m) => {
                        const userObj = users.find((u) => u.id === m.userId);
                        const isFounder = userObj?.isOwner || m.userId === 'usr-sospeter-owner';
                        return (
                          <div key={m.userId} className="px-3 py-2.5 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                                {isFounder && <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />}
                                <span>{userObj?.fullName || m.userId}</span>
                                {userObj && (
                                  <span className="font-mono text-[10px] text-slate-500">
                                    @{userObj.username}
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                Account Role: {userObj?.role || 'Member'} · Added by {m.addedBy}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {isFounder ? (
                                <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-mono text-[10px]">
                                  Channel Owner
                                </span>
                              ) : (
                                <>
                                  <select
                                    value={m.role}
                                    disabled={channelBusy}
                                    onChange={(e) =>
                                      void handleChangeMemberRole(m.userId, e.target.value as TeamChannelRole)
                                    }
                                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                                  >
                                    <option value="Owner">Owner</option>
                                    <option value="Member">Member</option>
                                    <option value="Guest">Guest</option>
                                  </select>
                                  <button
                                    type="button"
                                    disabled={channelBusy}
                                    onClick={() => void handleRemoveMemberFromChannel(m.userId)}
                                    className="p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer"
                                    title="Remove from channel"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Sub-Tab B: Channel-Inherited Modules & Action Permissions */}
                {channelSubTab === 'scope' && (
                  <div className="space-y-3">
                    <div className="text-[11px] text-slate-500">
                      Every non-admin member added to <strong>#{activeChannel.name}</strong> automatically inherits these permitted modules and server-enforced action permissions.
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      {ASSIGNABLE_MODULES.map((mod) => {
                        const checked = editChModules.includes(mod.id);
                        return (
                          <label
                            key={mod.id}
                            className={`flex items-center gap-2 px-2 py-1.5 rounded-lg border cursor-pointer ${
                              checked
                                ? 'border-emerald-600/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-slate-900 dark:text-white'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-500'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setEditChModules((prev) =>
                                  prev.includes(mod.id)
                                    ? prev.filter((id) => id !== mod.id)
                                    : [...prev, mod.id]
                                )
                              }
                              className="rounded accent-emerald-700"
                            />
                            <span className="truncate text-[11px]">{mod.label}</span>
                          </label>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                      {PERMISSION_LABELS.map((p) => (
                        <label
                          key={p.key}
                          className="flex items-start gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={editChPerms[p.key]}
                            onChange={() =>
                              setEditChPerms((prev) => ({ ...prev, [p.key]: !prev[p.key] }))
                            }
                            className="mt-0.5 rounded accent-emerald-700"
                          />
                          <div>
                            <div className="font-medium text-slate-900 dark:text-white">{p.label}</div>
                            <div className="text-[10px] text-slate-500">{p.hint}</div>
                          </div>
                        </label>
                      ))}
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={channelBusy}
                        onClick={() =>
                          void handlePatchChannel(
                            activeChannel.id,
                            { allowedModules: editChModules, permissions: editChPerms },
                            `Saved access scope for "#${activeChannel.name}" and synced all ${activeChannel.members.length} members.`
                          )
                        }
                        className="px-4 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white font-semibold cursor-pointer disabled:opacity-60"
                      >
                        {channelBusy ? 'Syncing...' : 'Save & Sync Channel Scope to Members'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Sub-Tab C: Channel Posts & Announcements Feed */}
                {channelSubTab === 'posts' && (
                  <div className="space-y-3">
                    <div className="max-h-56 overflow-y-auto space-y-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      {activeChannel.messages.length === 0 ? (
                        <div className="text-center py-6 text-slate-400">
                          <MessageSquare className="w-5 h-5 mx-auto mb-1 opacity-60" />
                          No posts in #{activeChannel.name} yet.
                        </div>
                      ) : (
                        activeChannel.messages.map((msg) => (
                          <div
                            key={msg.id}
                            className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-[10px]">
                              <span className="font-semibold text-emerald-800 dark:text-emerald-400">
                                @{msg.authorName} · {msg.authorRole}
                              </span>
                              <span className="font-mono text-slate-400">
                                {msg.createdAt.slice(0, 16).replace('T', ' ')}
                              </span>
                            </div>
                            <p className="text-xs text-slate-800 dark:text-slate-200">{msg.body}</p>
                          </div>
                        ))
                      )}
                    </div>

                    <form onSubmit={(e) => void handlePostChannelMessage(e)} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={channelPostInput}
                        onChange={(e) => setChannelPostInput(e.target.value)}
                        placeholder={`Post announcement or mission briefing to #${activeChannel.name}...`}
                        className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <button
                        type="submit"
                        disabled={channelBusy || !channelPostInput.trim()}
                        className="px-3.5 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Post</span>
                      </button>
                    </form>
                  </div>
                )}
              </>
            ) : (
              <div className="p-6 text-center text-slate-500">
                Select or create a channel on the left to manage team access.
              </div>
            )}
          </div>
        </div>
      )}

      {/* User / Invite Create & Edit Form */}
      {formMode !== 'none' && (
        <form
          onSubmit={handleSubmit}
          className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
            <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              {formMode === 'invite' ? (
                <Link2 className="w-3.5 h-3.5 text-emerald-600" />
              ) : formMode === 'edit' ? (
                <Edit3 className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Plus className="w-3.5 h-3.5 text-emerald-600" />
              )}
              {formMode === 'invite'
                ? 'Generate Shareable Limited-Access Invite Link'
                : formMode === 'edit'
                  ? `Edit Limited User: ${username}`
                  : 'Create Limited-Access User Directly'}
            </span>
            <span className="text-[11px] text-slate-500">
              System Health, User Management &amp; Admin Controls stay Founder-only
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Juma Mwangi"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                {formMode === 'invite' ? 'Suggested Username (optional)' : 'Username *'}
              </label>
              <input
                type="text"
                required={formMode !== 'invite'}
                disabled={formMode === 'edit'}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. juma.field"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-60"
              />
            </div>

            {formMode === 'invite' ? (
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Link Expiration
                </label>
                <select
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value={1}>24 Hours (1 Day)</option>
                  <option value={3}>3 Days</option>
                  <option value={7}>7 Days (Recommended)</option>
                  <option value={14}>14 Days</option>
                  <option value={30}>30 Days</option>
                </select>
              </div>
            ) : (
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {formMode === 'edit' ? 'Reset Password (optional)' : 'Password (min 8 chars) *'}
                </label>
                <input
                  type="password"
                  required={formMode === 'direct'}
                  minLength={password ? 8 : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={formMode === 'edit' ? 'Leave blank to keep current' : 'Min 8 characters'}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            )}

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Email (Optional)
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="user@agency.go.tz"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          </div>

          {/* Assign Teams Channels */}
          {teamChannels.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-medium text-slate-700 dark:text-slate-300">
                Assign Teams Channels ({selectedChannelIds.length} selected — inherits channel modules &amp; permissions)
              </div>
              <div className="flex flex-wrap gap-2">
                {teamChannels.map((ch) => {
                  const checked = selectedChannelIds.includes(ch.id);
                  return (
                    <label
                      key={ch.id}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                        checked
                          ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200 font-semibold'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleUserChannelId(ch.id)}
                        className="rounded accent-sky-700"
                      />
                      {ch.privacy === 'private' ? <Lock className="w-3 h-3 text-amber-600" /> : <Hash className="w-3 h-3" />}
                      <span>{ch.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quick Role Presets */}
          <div className="space-y-1.5">
            <div className="font-medium text-slate-700 dark:text-slate-300">
              1. Access Preset (Customize any module or permission below)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(['Viewer', 'Field Officer', 'GIS Analyst'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => applyPreset(r)}
                  className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                    role === r
                      ? 'border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
                  }`}
                >
                  <div className="font-semibold">{r}</div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {ROLE_PRESETS[r].description}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Allowed Modules Checklist */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                2. Allowed Tabs &amp; Options ({selectedModules.length} of {ASSIGNABLE_MODULES.length} selected)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedModules(ASSIGNABLE_MODULES.map((m) => m.id))}
                  className="text-[11px] text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedModules(['national-intelligence', 'gis-maps'])}
                  className="text-[11px] text-slate-500 hover:underline cursor-pointer"
                >
                  Minimal (Maps Only)
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
              {ASSIGNABLE_MODULES.map((mod) => {
                const checked = selectedModules.includes(mod.id);
                return (
                  <label
                    key={mod.id}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'border-emerald-600/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleModule(mod.id)}
                      className="rounded accent-emerald-700"
                    />
                    <span className="truncate">{mod.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Granular Action Permissions */}
          <div className="space-y-1.5">
            <div className="font-medium text-slate-700 dark:text-slate-300">
              3. Server-Enforced Action Permissions
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {PERMISSION_LABELS.map((p) => (
                <label
                  key={p.key}
                  className="flex items-start gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={permissions[p.key]}
                    onChange={() => togglePerm(p.key)}
                    className="mt-0.5 rounded accent-emerald-700"
                  />
                  <div>
                    <div className="font-medium text-slate-900 dark:text-white">{p.label}</div>
                    <div className="text-[10px] text-slate-500">{p.hint}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setFormMode('none');
                resetForm();
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white font-semibold cursor-pointer disabled:opacity-60"
            >
              {busy
                ? 'Saving...'
                : formMode === 'invite'
                  ? 'Generate Shareable Invite Link'
                  : formMode === 'edit'
                    ? 'Save User Permissions'
                    : 'Create Limited User Account'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: Pending & Used Invite Links Registry */}
      {mainTab === 'invites' && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5 text-sky-600" />
            <span>Invitation Links ({invites.length})</span>
          </div>
          {invites.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              No invite links generated yet. Click &ldquo;Create Invite Link&rdquo; above to invite a team member.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Invitee</th>
                    <th className="text-left px-3 py-2 font-medium">Role &amp; Channels</th>
                    <th className="text-left px-3 py-2 font-medium">Status</th>
                    <th className="text-right px-3 py-2 font-medium">Link Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {invites.map((inv) => {
                    const expired = !inv.usedAt && Date.parse(inv.expiresAt) < Date.now();
                    const statusLabel = inv.usedAt
                      ? `CLAIMED (@${inv.usedByUsername || 'user'})`
                      : expired
                        ? 'EXPIRED'
                        : `ACTIVE · Expires ${new Date(inv.expiresAt).toLocaleDateString()}`;
                    const url = buildInviteLink(inv.token);
                    return (
                      <tr key={inv.id} className={inv.usedAt || expired ? 'opacity-65' : ''}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900 dark:text-white">{inv.fullName}</div>
                          {inv.email && <div className="text-[11px] text-slate-500">{inv.email}</div>}
                        </td>
                        <td className="px-3 py-2">
                          <span className="font-medium">{inv.role}</span> ·{' '}
                          <span className="font-mono text-[11px] text-slate-500">
                            {inv.allowedModules.length} tabs · {inv.channelIds?.length ?? 0} channel(s)
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px]">
                          <span
                            className={
                              inv.usedAt
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : expired
                                  ? 'text-rose-600'
                                  : 'text-sky-700 dark:text-sky-400'
                            }
                          >
                            {statusLabel}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap space-x-1.5">
                          {!inv.usedAt && !expired && (
                            <button
                              type="button"
                              onClick={() => void copyToClipboard(url, inv.id)}
                              className="px-2 py-1 rounded border border-sky-300 dark:border-sky-800 text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/30 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedId === inv.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedId === inv.id ? 'Copied' : 'Copy Link'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleRevokeInvite(inv)}
                            className="px-2 py-1 rounded border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Revoke</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Active & Suspended Users Table */}
      {mainTab === 'users' && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-900 dark:text-white">
            Registered User Accounts ({users.length})
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">User</th>
                  <th className="text-left px-3 py-2 font-medium">Role &amp; Status</th>
                  <th className="text-left px-3 py-2 font-medium">Teams Channels</th>
                  <th className="text-left px-3 py-2 font-medium">Allowed Modules</th>
                  <th className="text-right px-3 py-2 font-medium">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {users.map((u) => {
                  const ownerRow = Boolean(u.isOwner);
                  const isSuspended = !ownerRow && u.active === false;
                  const modCount = u.allowedModules?.length ?? 0;
                  const userChannels = teamChannels.filter((c) =>
                    c.members.some((m) => m.userId === u.id)
                  );
                  return (
                    <tr key={u.id} className={isSuspended ? 'opacity-60 bg-slate-50/50 dark:bg-slate-950/50' : ''}>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                          {ownerRow && <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                          <span>{u.fullName}</span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">@{u.username}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {ownerRow ? 'Founder Administrator' : u.role}
                        </div>
                        <div className={`text-[10px] font-mono ${isSuspended ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'}`}>
                          {ownerRow ? 'FULL ACCESS · PROTECTED' : isSuspended ? 'SUSPENDED' : 'ACTIVE'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {userChannels.length > 0 ? (
                            userChannels.map((c) => (
                              <span
                                key={c.id}
                                className="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-[10px] font-medium"
                              >
                                {c.privacy === 'private' ? '🔒' : '#'} {c.name}
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px] text-slate-400">No channels</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                        {ownerRow ? (
                          <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                            All Modules + Admin
                          </span>
                        ) : (
                          <span className="font-mono text-[11px]">
                            {modCount} tab(s) permitted
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        {ownerRow ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                            <Lock className="w-3 h-3" /> Protected Owner
                          </span>
                        ) : confirmDeleteId === u.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDeleteUser(u)}
                              className="px-2 py-1 rounded bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Confirm Remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => startEdit(u)}
                              title="Edit allowed options, channels & password"
                              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <KeyRound className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleActive(u)}
                              title={isSuspended ? 'Re-enable user' : 'Suspend user immediately'}
                              className={`px-2 py-1 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                                isSuspended
                                  ? 'border-emerald-300 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                                  : 'border-amber-300 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                              }`}
                            >
                              {isSuspended ? <UserCheck className="w-3 h-3" /> : <UserMinus className="w-3 h-3" />}
                              <span>{isSuspended ? 'Restore' : 'Suspend'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(u.id)}
                              title="Permanently delete user"
                              className="px-2 py-1 rounded border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Remove</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

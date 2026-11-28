import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  AoiContributionRecord,
  FieldOperation,
  ProjectAssessment,
  RiskThresholds,
  RiskWeights,
  Waypoint,
} from '../types/grmas.ts';
import { DEFAULT_RISK_THRESHOLDS, DEFAULT_RISK_WEIGHTS } from '../gis/riskEngine.ts';
import { db } from './config.ts';
import { handleFirestoreError, OperationType } from './errorHandling.ts';

// Verbatim blueprint constraints from firebase-blueprint.json
const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export function sanitizeFirestoreId(raw: string, fallbackPrefix: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  if (cleaned.length >= 1 && ID_PATTERN.test(cleaned)) {
    return cleaned;
  }
  return `${fallbackPrefix}_${Date.now()}`;
}

function clampString(val: unknown, fallback: string, maxLen: number): string {
  const str = String(val ?? '').trim();
  const out = str.length > 0 ? str : fallback;
  return out.slice(0, maxLen);
}

function clampNumber(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeRiskWeights(w?: Partial<RiskWeights>): RiskWeights {
  return {
    floodRisk: clampNumber(w?.floodRisk, DEFAULT_RISK_WEIGHTS.floodRisk, 0, 100),
    droughtRisk: clampNumber(w?.droughtRisk, DEFAULT_RISK_WEIGHTS.droughtRisk, 0, 100),
    forestDegradation: clampNumber(w?.forestDegradation, DEFAULT_RISK_WEIGHTS.forestDegradation, 0, 100),
    agriculturalVulnerability: clampNumber(
      w?.agriculturalVulnerability,
      DEFAULT_RISK_WEIGHTS.agriculturalVulnerability,
      0,
      100
    ),
    waterStress: clampNumber(w?.waterStress, DEFAULT_RISK_WEIGHTS.waterStress, 0, 100),
    protectedAreaPressure: clampNumber(
      w?.protectedAreaPressure,
      DEFAULT_RISK_WEIGHTS.protectedAreaPressure,
      0,
      100
    ),
  };
}

function sanitizeRiskThresholds(t?: Partial<RiskThresholds>): RiskThresholds {
  const moderateMin = clampNumber(t?.moderateMin, DEFAULT_RISK_THRESHOLDS.moderateMin, 0, 100);
  const highMin = clampNumber(t?.highMin, DEFAULT_RISK_THRESHOLDS.highMin, moderateMin, 100);
  const criticalMin = clampNumber(t?.criticalMin, DEFAULT_RISK_THRESHOLDS.criticalMin, highMin, 100);
  return { moderateMin, highMin, criticalMin };
}

export interface CloudWorkspaceSnapshot {
  workspaceName: string;
  onlineMode: boolean;
  riskWeights: RiskWeights;
  riskThresholds: RiskThresholds;
  waypoints: Array<{
    id: string;
    name: string;
    category: string;
    lat: number;
    lon: number;
    districtName: string;
    notes: string;
    status: string;
  }>;
  projects: Array<{
    id: string;
    name: string;
    sector: string;
    lat: number;
    lon: number;
    bufferKm: number;
    riskScore: number;
    riskLevel: 'Low' | 'Moderate' | 'High' | 'Critical';
    status: string;
  }>;
  fieldOps: Array<{
    id: string;
    title: string;
    operationType: string;
    districtName: string;
    lat: number;
    lon: number;
    notes: string;
    status: string;
  }>;
  aoiLinks: Array<{
    id: string;
    areaId: string;
    areaName: string;
    kind: 'photo' | 'video';
    title: string;
    url: string;
    embedUrl?: string;
    thumbnailUrl?: string;
    caption?: string;
  }>;
}

export async function ensureUserAndWorkspace(
  user: User,
  riskWeights: RiskWeights,
  riskThresholds: RiskThresholds,
  onlineMode: boolean
): Promise<void> {
  const uid = sanitizeFirestoreId(user.uid, 'user');
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  try {
    const existingUser = await getDoc(userRef);
    const displayName = clampString(user.displayName || user.email?.split('@')[0], 'Operator', 120);
    const email = clampString(user.email, 'operator@terranova.local', 180);
    const photoURL =
      user.photoURL && user.photoURL.startsWith('https://')
        ? user.photoURL.slice(0, 512)
        : undefined;

    if (!existingUser.exists()) {
      const profilePayload: Record<string, unknown> = {
        uid,
        displayName,
        email,
        role: 'analyst',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoURL) profilePayload.photoURL = photoURL;
      await setDoc(userRef, profilePayload);
    } else {
      const updatePayload: Record<string, unknown> = {
        displayName,
        updatedAt: serverTimestamp(),
      };
      if (photoURL) updatePayload.photoURL = photoURL;
      await updateDoc(userRef, updatePayload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  const wsPath = `workspaces/${uid}`;
  const wsRef = doc(db, 'workspaces', uid);
  try {
    const existingWs = await getDoc(wsRef);
    if (!existingWs.exists()) {
      await setDoc(wsRef, {
        ownerId: uid,
        name: clampString(`${user.displayName || 'TerraNova'} GIS Workspace`, 'TerraNova GIS Workspace', 120),
        onlineMode: Boolean(onlineMode),
        status: 'active',
        riskWeights: sanitizeRiskWeights(riskWeights),
        riskThresholds: sanitizeRiskThresholds(riskThresholds),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, wsPath);
  }
}

export async function syncRiskConfigToFirestore(
  uid: string,
  riskWeights: RiskWeights,
  riskThresholds: RiskThresholds,
  onlineMode: boolean
): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const wsPath = `workspaces/${safeUid}`;
  try {
    await updateDoc(doc(db, 'workspaces', safeUid), {
      onlineMode: Boolean(onlineMode),
      riskWeights: sanitizeRiskWeights(riskWeights),
      riskThresholds: sanitizeRiskThresholds(riskThresholds),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, wsPath);
  }
}

export async function syncWaypointToFirestore(uid: string, wp: Waypoint): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const docId = sanitizeFirestoreId(wp.id, 'wp');
  const path = `workspaces/${safeUid}/waypoints/${docId}`;
  const ref = doc(db, 'workspaces', safeUid, 'waypoints', docId);
  try {
    const snap = await getDoc(ref);
    const baseFields = {
      name: clampString(wp.name, 'Field Waypoint', 140),
      category: clampString(wp.category, 'Survey Point', 64),
      lat: clampNumber(wp.lat, -6.369, -90, 90),
      lon: clampNumber(wp.lon, 34.8888, -180, 180),
      districtName: clampString(wp.districtName, 'Tanzania', 120),
      notes: clampString(wp.notes ?? '', '', 1000),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: safeUid,
        workspaceId: safeUid,
        ...baseFields,
        status: 'active',
        createdAt: serverTimestamp(),
      });
    } else if (snap.data()?.status !== 'archived') {
      await updateDoc(ref, baseFields);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteWaypointFromFirestore(uid: string, id: string): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const docId = sanitizeFirestoreId(id, 'wp');
  const path = `workspaces/${safeUid}/waypoints/${docId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', safeUid, 'waypoints', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncProjectToFirestore(uid: string, project: ProjectAssessment): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const docId = sanitizeFirestoreId(project.id, 'proj');
  const path = `workspaces/${safeUid}/projects/${docId}`;
  const ref = doc(db, 'workspaces', safeUid, 'projects', docId);
  const validLevels = new Set(['Low', 'Moderate', 'High', 'Critical']);
  const riskLevel = validLevels.has(project.riskLevel) ? project.riskLevel : 'Moderate';

  try {
    const snap = await getDoc(ref);
    const baseFields = {
      name: clampString(project.name, 'GIS Assessment Project', 160),
      sector: clampString(project.sector, 'Forestry', 80),
      lat: clampNumber(project.lat, -6.369, -90, 90),
      lon: clampNumber(project.lon, 34.8888, -180, 180),
      bufferKm: clampNumber(project.bufferKm, 5, 0, 250),
      riskScore: clampNumber(project.computedRiskScore, 50, 0, 100),
      riskLevel,
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: safeUid,
        workspaceId: safeUid,
        ...baseFields,
        status: 'active',
        createdAt: serverTimestamp(),
      });
    } else if (snap.data()?.status !== 'completed') {
      await updateDoc(ref, baseFields);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncFieldOpToFirestore(uid: string, op: FieldOperation): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const docId = sanitizeFirestoreId(op.id, 'op');
  const path = `workspaces/${safeUid}/fieldOps/${docId}`;
  const ref = doc(db, 'workspaces', safeUid, 'fieldOps', docId);
  const statusMap: Record<string, 'planned' | 'in-progress' | 'completed'> = {
    Planned: 'planned',
    'In Progress': 'in-progress',
    Completed: 'completed',
    planned: 'planned',
    'in-progress': 'in-progress',
    completed: 'completed',
  };
  const status = statusMap[String(op.status || '')] || 'planned';

  try {
    const snap = await getDoc(ref);
    const baseFields = {
      title: clampString(op.title, 'Field Operation', 160),
      operationType: clampString(op.category, 'Inspection', 80),
      districtName: clampString(op.districtName, 'Tanzania', 120),
      lat: clampNumber(op.lat, -6.369, -90, 90),
      lon: clampNumber(op.lon, 34.8888, -180, 180),
      notes: clampString(op.observationSummary ?? '', '', 1000),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: safeUid,
        workspaceId: safeUid,
        ...baseFields,
        status,
        createdAt: serverTimestamp(),
      });
    } else if (snap.data()?.status !== 'completed') {
      await updateDoc(ref, baseFields);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncAoiLinkToFirestore(uid: string, rec: AoiContributionRecord): Promise<void> {
  const url = String(rec.externalUrl || rec.downloadUrl || '').trim();
  if (!url.startsWith('https://') || url.length < 10) return;

  const safeUid = sanitizeFirestoreId(uid, 'user');
  const docId = sanitizeFirestoreId(rec.id, 'aoi');
  const path = `workspaces/${safeUid}/aoiLinks/${docId}`;
  const ref = doc(db, 'workspaces', safeUid, 'aoiLinks', docId);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        ownerId: safeUid,
        workspaceId: safeUid,
        areaId: sanitizeFirestoreId(rec.areaId, 'area'),
        areaName: clampString(rec.areaName, 'Tanzania Protected Area', 160),
        kind: rec.kind === 'video' ? 'video' : 'photo',
        title: clampString(rec.title, 'Verified AOI Media', 160),
        url: url.slice(0, 1000),
        caption: clampString(rec.caption ?? '', '', 600),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (rec.embedUrl && rec.embedUrl.startsWith('https://') && rec.embedUrl.length >= 10) {
        payload.embedUrl = rec.embedUrl.slice(0, 1000);
      }
      if (rec.thumbnailUrl && rec.thumbnailUrl.startsWith('https://') && rec.thumbnailUrl.length >= 10) {
        payload.thumbnailUrl = rec.thumbnailUrl.slice(0, 1000);
      }
      await setDoc(ref, payload);
    } else {
      await updateDoc(ref, {
        title: clampString(rec.title, 'Verified AOI Media', 160),
        caption: clampString(rec.caption ?? '', '', 600),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function pushFullWorkspaceToFirestore(
  user: User,
  data: {
    onlineMode: boolean;
    riskWeights: RiskWeights;
    riskThresholds: RiskThresholds;
    waypoints: Waypoint[];
    projects: ProjectAssessment[];
    fieldOperations: FieldOperation[];
    aoiContributions: AoiContributionRecord[];
  }
): Promise<{ waypoints: number; projects: number; fieldOps: number; aoiLinks: number }> {
  await ensureUserAndWorkspace(user, data.riskWeights, data.riskThresholds, data.onlineMode);
  await syncRiskConfigToFirestore(user.uid, data.riskWeights, data.riskThresholds, data.onlineMode);

  const wpSlice = data.waypoints.slice(0, 100);
  const projSlice = data.projects.slice(0, 100);
  const opSlice = data.fieldOperations.slice(0, 100);
  const linkSlice = data.aoiContributions
    .filter((c) => String(c.externalUrl || c.downloadUrl || '').startsWith('https://'))
    .slice(0, 100);

  for (const wp of wpSlice) {
    await syncWaypointToFirestore(user.uid, wp);
  }
  for (const proj of projSlice) {
    await syncProjectToFirestore(user.uid, proj);
  }
  for (const op of opSlice) {
    await syncFieldOpToFirestore(user.uid, op);
  }
  for (const link of linkSlice) {
    await syncAoiLinkToFirestore(user.uid, link);
  }

  return {
    waypoints: wpSlice.length,
    projects: projSlice.length,
    fieldOps: opSlice.length,
    aoiLinks: linkSlice.length,
  };
}

export function subscribeWorkspaceCloudData(
  uid: string,
  onUpdate: (partial: Partial<CloudWorkspaceSnapshot>) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const unsubs: Unsubscribe[] = [];

  const wsPath = `workspaces/${safeUid}`;
  unsubs.push(
    onSnapshot(
      doc(db, 'workspaces', safeUid),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        onUpdate({
          workspaceName: String(d.name || 'TerraNova GIS Workspace'),
          onlineMode: Boolean(d.onlineMode),
          riskWeights: sanitizeRiskWeights(d.riskWeights as Partial<RiskWeights>),
          riskThresholds: sanitizeRiskThresholds(d.riskThresholds as Partial<RiskThresholds>),
        });
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, wsPath);
        } catch (wrapped) {
          onError(wrapped);
        }
      }
    )
  );

  const wpPath = `workspaces/${safeUid}/waypoints`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', safeUid, 'waypoints'), where('ownerId', '==', safeUid)),
      (snap) => {
        onUpdate({
          waypoints: snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              name: String(data.name || ''),
              category: String(data.category || 'Survey Point'),
              lat: Number(data.lat || 0),
              lon: Number(data.lon || 0),
              districtName: String(data.districtName || 'Tanzania'),
              notes: String(data.notes || ''),
              status: String(data.status || 'active'),
            };
          }),
        });
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, wpPath);
        } catch (wrapped) {
          onError(wrapped);
        }
      }
    )
  );

  const projPath = `workspaces/${safeUid}/projects`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', safeUid, 'projects'), where('ownerId', '==', safeUid)),
      (snap) => {
        onUpdate({
          projects: snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              name: String(data.name || ''),
              sector: String(data.sector || 'Forestry'),
              lat: Number(data.lat || 0),
              lon: Number(data.lon || 0),
              bufferKm: Number(data.bufferKm || 5),
              riskScore: Number(data.riskScore || 50),
              riskLevel: (data.riskLevel as 'Low' | 'Moderate' | 'High' | 'Critical') || 'Moderate',
              status: String(data.status || 'active'),
            };
          }),
        });
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, projPath);
        } catch (wrapped) {
          onError(wrapped);
        }
      }
    )
  );

  const opsPath = `workspaces/${safeUid}/fieldOps`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', safeUid, 'fieldOps'), where('ownerId', '==', safeUid)),
      (snap) => {
        onUpdate({
          fieldOps: snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              title: String(data.title || ''),
              operationType: String(data.operationType || 'Inspection'),
              districtName: String(data.districtName || 'Tanzania'),
              lat: Number(data.lat || 0),
              lon: Number(data.lon || 0),
              notes: String(data.notes || ''),
              status: String(data.status || 'planned'),
            };
          }),
        });
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, opsPath);
        } catch (wrapped) {
          onError(wrapped);
        }
      }
    )
  );

  const linksPath = `workspaces/${safeUid}/aoiLinks`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', safeUid, 'aoiLinks'), where('ownerId', '==', safeUid)),
      (snap) => {
        onUpdate({
          aoiLinks: snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              areaId: String(data.areaId || ''),
              areaName: String(data.areaName || ''),
              kind: data.kind === 'video' ? 'video' : 'photo',
              title: String(data.title || ''),
              url: String(data.url || ''),
              embedUrl: data.embedUrl ? String(data.embedUrl) : undefined,
              thumbnailUrl: data.thumbnailUrl ? String(data.thumbnailUrl) : undefined,
              caption: data.caption ? String(data.caption) : undefined,
            };
          }),
        });
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, linksPath);
        } catch (wrapped) {
          onError(wrapped);
        }
      }
    )
  );

  return () => {
    unsubs.forEach((fn) => fn());
  };
}

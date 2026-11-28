/**
 * TerraNova Intelligence™ — Firestore Rules Security Test Specification
 * Verifies all 12 "Dirty Dozen" adversarial payloads defined in security_spec.md
 * return PERMISSION_DENIED against firestore.rules.
 */

export interface DirtyDozenTestCase {
  id: number;
  name: string;
  actor: {
    uid: string | null;
    email?: string;
    email_verified?: boolean;
  };
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
  enforcedPillar: string;
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Read of Workspace',
    actor: { uid: null },
    operation: 'get',
    path: '/workspaces/ws_owner',
    expectedResult: 'PERMISSION_DENIED',
    enforcedPillar: 'Auth Gate (isSignedIn)',
  },
  {
    id: 2,
    name: 'Unverified Email Workspace Creation',
    actor: { uid: 'userB', email: 'b@example.com', email_verified: false },
    operation: 'create',
    path: '/workspaces/ws_b',
    payload: {
      ownerId: 'userB',
      name: 'Unverified Workspace',
      onlineMode: true,
      status: 'active',
      riskWeights: { floodRisk: 22, droughtRisk: 20, forestDegradation: 18, agriculturalVulnerability: 15, waterStress: 15, protectedAreaPressure: 10 },
      riskThresholds: { moderateMin: 40, highMin: 60, criticalMin: 75 },
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedPillar: 'Verified Email Gate (isVerifiedUser)',
  },
  {
    id: 3,
    name: 'Cross-User PII Leak (User B reads User A profile)',
    actor: { uid: 'userB', email: 'b@example.com', email_verified: true },
    operation: 'get',
    path: '/users/userA',
    expectedResult: 'PERMISSION_DENIED',
    enforcedPillar: 'Pillar 6: PII Isolation',
  },
  {
    id: 4,
    name: 'Self-Assigned Admin Role Escalation',
    actor: { uid: 'userB', email: 'b@example.com', email_verified: true },
    operation: 'create',
    path: '/users/userB',
    payload: {
      uid: 'userB',
      displayName: 'Attacker',
      email: 'b@example.com',
      role: 'admin',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedPillar: 'Pillar 4: RBAC Anti-Escalation',
  },
  {
    id: 5,
    name: 'Unauthorized Admin Registry Write',
    actor: { uid: 'userB', email: 'b@example.com', email_verified: true },
    operation: 'create',
    path: '/admins/userB',
    payload: { uid: 'userB', email: 'b@example.com' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedPillar: 'Pillar 4: Trusted Admin Gate',
  },
  {
    id: 6,
    name: 'Shadow Field Injection on Waypoint',
    actor: { uid: 'userA', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: '/workspaces/ws_a/waypoints/wp_1',
    payload: {
      ownerId: 'userA',
      workspaceId: 'ws_a',
      name: 'Serengeti Gate',
      category: 'Checkpoint',
      lat: -2.33,
      lon: 34.83,
      districtName: 'Serengeti',
      status: 'active',
      isVerified: true, // Shadow field
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedPillar: 'Pillar 2: Strict Keys (hasOnly)',
  },
  {
    id: 7,
    name: 'Identity Spoofing on Workspace Create',
    actor: { uid: 'userB', email: 'b@example.com', email_verified: true },
    operation: 'create',
    path: '/workspaces/ws_spoof',
    payload: {
      ownerId: 'userA',
      name: 'Spoofed',
      onlineMode: true,
      status: 'active',
      riskWeights: { floodRisk: 22, droughtRisk: 20, forestDegradation: 18, agriculturalVulnerability: 15, waterStress: 15, protectedAreaPressure: 10 },
      riskThresholds: { moderateMin: 40, highMin: 60, criticalMin: 75 },
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedPillar: 'Pillar 2: Identity Integrity',
  },
  {
    id: 8,
    name: 'Orphaned Subcollection Write Without Parent Workspace',
    actor: { uid: 'userA', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: '/workspaces/missing_ws/waypoints/wp_orphan',
    payload: {
      ownerId: 'userA',
      workspaceId: 'missing_ws',
      name: 'Orphan Point',
      category: 'Field',
      lat: -6.36,
      lon: 34.88,
      districtName: 'Dodoma',
      status: 'active',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedPillar: 'Pillar 1: Master Gate & Global Consistency',
  },
  {
    id: 9,
    name: 'Cross-Tenant Subcollection Hijack',
    actor: { uid: 'userB', email: 'b@example.com', email_verified: true },
    operation: 'create',
    path: '/workspaces/ws_a/waypoints/wp_hijack',
    payload: {
      ownerId: 'userB',
      workspaceId: 'ws_a',
      name: 'Hijack',
      category: 'Field',
      lat: -6.36,
      lon: 34.88,
      districtName: 'Dodoma',
      status: 'active',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedPillar: 'Pillar 1: Master Gate Parent Owner Verification',
  },
  {
    id: 10,
    name: 'Document ID Poisoning (>128 chars / invalid characters)',
    actor: { uid: 'userA', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: '/workspaces/ws_a/waypoints/' + 'x'.repeat(180),
    payload: {
      ownerId: 'userA',
      workspaceId: 'ws_a',
      name: 'Poison ID',
      category: 'Field',
      lat: -6.36,
      lon: 34.88,
      districtName: 'Dodoma',
      status: 'active',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedPillar: 'Pillar 3: Path Variable Hardening (isValidId)',
  },
  {
    id: 11,
    name: 'Terminal State Re-Opening on Completed Project',
    actor: { uid: 'userA', email: 'a@example.com', email_verified: true },
    operation: 'update',
    path: '/workspaces/ws_a/projects/proj_completed',
    payload: {
      status: 'active',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedPillar: 'Phase 4: Terminal State Locking',
  },
  {
    id: 12,
    name: 'Client Timestamp Forgery on Project Create',
    actor: { uid: 'userA', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: '/workspaces/ws_a/projects/proj_backdate',
    payload: {
      ownerId: 'userA',
      workspaceId: 'ws_a',
      name: 'Forged Time',
      sector: 'Forestry',
      lat: -6.36,
      lon: 34.88,
      bufferKm: 5,
      riskScore: 62,
      riskLevel: 'High',
      status: 'active',
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedPillar: 'Phase 4: Temporal Integrity (request.time)',
  },
];

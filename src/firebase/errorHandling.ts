import { auth, FIREBASE_PROJECT_INFO } from './config.ts';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFriendlyFirebaseError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (raw.includes("Free daily read units per project (free tier database)")) {
    const upgradeUrl = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_INFO.projectId}/firestore/databases/${FIREBASE_PROJECT_INFO.firestoreDatabaseId}/data?openUpgradeDialog=true`;
    return `Firestore free daily read quota exceeded. Your quota resets tomorrow, or you can review plan limits at ${upgradeUrl}`;
  }
  if (raw.toLowerCase().includes('quota exceeded')) {
    return 'Firestore quota exceeded. Your free-tier Spark quota resets the next day (see Firebase Cloud Firestore Enterprise pricing for limits).';
  }
  if (raw.includes('auth/popup-closed-by-user')) {
    return 'Google Sign-In popup was closed before completing authentication.';
  }
  if (raw.includes('auth/popup-blocked')) {
    return 'Browser blocked the Google Sign-In popup. Please allow popups for this site and try again.';
  }
  try {
    const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
    if (parsed.error && parsed.operationType) {
      return `Firestore ${parsed.operationType} on ${parsed.path ?? 'database'} failed: ${parsed.error}`;
    }
  } catch {
    // plain message
  }
  return raw;
}

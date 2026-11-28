import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { DEFAULT_RISK_THRESHOLDS, DEFAULT_RISK_WEIGHTS } from '../gis/riskEngine.ts';
import { auth, FIREBASE_PROJECT_INFO, googleProvider, testConnection } from './config.ts';
import {
  ensureUserAndWorkspace,
  subscribeWorkspaceCloudData,
  type CloudWorkspaceSnapshot,
} from './cloudSync.ts';
import { formatFriendlyFirebaseError } from './errorHandling.ts';

interface FirebaseContextValue {
  firebaseUser: User | null;
  authReady: boolean;
  signingIn: boolean;
  connectionState: 'checking' | 'connected' | 'offline' | 'permission-gated';
  syncError: string | null;
  cloudData: CloudWorkspaceSnapshot;
  projectId: string;
  firestoreDatabaseId: string;
  signInWithGoogle: () => Promise<boolean>;
  signOutFirebase: () => Promise<void>;
  clearSyncError: () => void;
  setSyncError: (msg: string | null) => void;
}

const EMPTY_CLOUD_DATA: CloudWorkspaceSnapshot = {
  workspaceName: 'TerraNova GIS Workspace',
  onlineMode: true,
  riskWeights: DEFAULT_RISK_WEIGHTS,
  riskThresholds: DEFAULT_RISK_THRESHOLDS,
  waypoints: [],
  projects: [],
  fieldOps: [],
  aoiLinks: [],
};

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [connectionState, setConnectionState] = useState<
    'checking' | 'connected' | 'offline' | 'permission-gated'
  >('checking');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [cloudData, setCloudData] = useState<CloudWorkspaceSnapshot>(EMPTY_CLOUD_DATA);

  useEffect(() => {
    let active = true;
    void testConnection().then((status) => {
      if (active) setConnectionState(status);
    });
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setCloudData(EMPTY_CLOUD_DATA);
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  // Attach real-time Firestore listeners ONLY once auth is ready and user is authenticated
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    let unsubCloud: (() => void) | null = null;
    let cancelled = false;

    void ensureUserAndWorkspace(
      firebaseUser,
      DEFAULT_RISK_WEIGHTS,
      DEFAULT_RISK_THRESHOLDS,
      true
    )
      .then(() => {
        if (cancelled) return;
        unsubCloud = subscribeWorkspaceCloudData(
          firebaseUser.uid,
          (partial) => {
            setCloudData((prev) => ({ ...prev, ...partial }));
          },
          (err) => {
            setSyncError(formatFriendlyFirebaseError(err));
          }
        );
      })
      .catch((err) => {
        if (!cancelled) {
          setSyncError(formatFriendlyFirebaseError(err));
        }
      });

    return () => {
      cancelled = true;
      unsubCloud?.();
    };
  }, [authReady, firebaseUser]);

  const signInWithGoogle = useCallback(async (): Promise<boolean> => {
    setSigningIn(true);
    setSyncError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      return true;
    } catch (error) {
      setSyncError(formatFriendlyFirebaseError(error));
      return false;
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOutFirebase = useCallback(async (): Promise<void> => {
    setSyncError(null);
    await signOut(auth);
  }, []);

  const clearSyncError = useCallback(() => setSyncError(null), []);

  return (
    <FirebaseContext.Provider
      value={{
        firebaseUser,
        authReady,
        signingIn,
        connectionState,
        syncError,
        cloudData,
        projectId: FIREBASE_PROJECT_INFO.projectId,
        firestoreDatabaseId: FIREBASE_PROJECT_INFO.firestoreDatabaseId,
        signInWithGoogle,
        signOutFirebase,
        clearSyncError,
        setSyncError,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
};

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used inside FirebaseProvider');
  }
  return ctx;
}

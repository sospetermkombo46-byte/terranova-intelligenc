/**
 * Local Zero-Cloud AES-256-GCM Workspace Backup Encryptor & Decryptor
 * Uses browser Web Crypto API (PBKDF2-SHA256 210,000 iterations + AES-256-GCM)
 * so entire workspaces can be exported/synced between laptop, tablet, and phone
 * as a single password-encrypted .tnbackup file with zero cloud servers.
 */

export interface EncryptedWorkspaceEnvelope {
  format: 'TERRANOVA_AES256_GCM_BACKUP';
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  createdAt: string;
  summary: {
    datasetsCount: number;
    waypointsCount: number;
    fieldOpsCount: number;
    projectsCount: number;
    savedRoutesCount: number;
    calendarCount: number;
  };
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
}

const PBKDF2_ITERATIONS = 210000;

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptWorkspaceBackup(
  workspacePayload: Record<string, unknown>,
  passphrase: string,
  summary: EncryptedWorkspaceEnvelope['summary']
): Promise<EncryptedWorkspaceEnvelope> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('Passphrase must be at least 6 characters.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(workspacePayload));
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    plaintext
  );
  return {
    format: 'TERRANOVA_AES256_GCM_BACKUP',
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    cipher: 'AES-256-GCM',
    createdAt: new Date().toISOString(),
    summary,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(encryptedBuf)),
  };
}

export async function decryptWorkspaceBackup(
  rawText: string,
  passphrase: string
): Promise<{ payload: Record<string, unknown>; envelope: EncryptedWorkspaceEnvelope }> {
  let envelope: EncryptedWorkspaceEnvelope;
  try {
    envelope = JSON.parse(rawText) as EncryptedWorkspaceEnvelope;
  } catch {
    throw new Error('Invalid backup file: expected a TerraNova .tnbackup JSON archive.');
  }
  if (
    envelope.format !== 'TERRANOVA_AES256_GCM_BACKUP' ||
    !envelope.saltB64 ||
    !envelope.ivB64 ||
    !envelope.ciphertextB64
  ) {
    throw new Error('Unrecognized backup format.');
  }
  if (!passphrase) {
    throw new Error('Enter your backup passphrase to decrypt this archive.');
  }
  const salt = base64ToBytes(envelope.saltB64);
  const iv = base64ToBytes(envelope.ivB64);
  const ciphertext = base64ToBytes(envelope.ciphertextB64);
  const key = await deriveAesKey(passphrase, salt);
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      ciphertext as unknown as BufferSource
    );
    const payload = JSON.parse(new TextDecoder().decode(plainBuf)) as Record<string, unknown>;
    return { payload, envelope };
  } catch {
    throw new Error('Decryption failed: wrong passphrase or corrupted backup file.');
  }
}

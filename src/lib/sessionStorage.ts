import type { SessionCredentials } from "@/types/protocol";
import { deriveDeviceToken } from "./deviceToken";

const DB_NAME = "wisp-active-session";
const DB_VERSION = 1;
const STORE_NAME = "sessions";
const ACTIVE_KEY = "active";

type StoredSessionRecord = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  /** Missing in sessions saved before device tokens existed. */
  deviceToken?: string;
  contentEncryptionKey: CryptoKey;
  savedAt: number;
};

export type SessionStoreAdapter = {
  get: () => Promise<StoredSessionRecord | null>;
  put: (record: StoredSessionRecord) => Promise<void>;
  del: () => Promise<void>;
};

function isValidStoredSession(value: unknown): value is StoredSessionRecord {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<StoredSessionRecord>;
  if (
    typeof v.roomLocator !== "string" ||
    !v.roomLocator ||
    typeof v.admissionVerifier !== "string" ||
    !v.admissionVerifier ||
    typeof v.participantId !== "string" ||
    !v.participantId
  ) {
    return false;
  }
  const key = v.contentEncryptionKey as CryptoKey | undefined;
  if (!key || typeof key !== "object" || key.type !== "secret") {
    return false;
  }
  return true;
}

function openSessionDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const indexedDbAdapter: SessionStoreAdapter = {
  async get(): Promise<StoredSessionRecord | null> {
    const db = await openSessionDb();
    if (!db) return null;
    try {
      return await new Promise<StoredSessionRecord | null>((resolve) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(ACTIVE_KEY);
        req.onsuccess = () => resolve((req.result as StoredSessionRecord | undefined) ?? null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    } finally {
      db.close();
    }
  },
  async put(record: StoredSessionRecord): Promise<void> {
    const db = await openSessionDb();
    if (!db) return;
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(record, ACTIVE_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    } catch {
      /* ignore storage failure */
    } finally {
      db.close();
    }
  },
  async del(): Promise<void> {
    const db = await openSessionDb();
    if (!db) return;
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(ACTIVE_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    } catch {
      /* ignore storage failure */
    } finally {
      db.close();
    }
  },
};

export async function saveActiveSession(
  creds: SessionCredentials,
  adapter: SessionStoreAdapter = indexedDbAdapter,
): Promise<void> {
  try {
    await adapter.put({
      roomLocator: creds.roomLocator,
      admissionVerifier: creds.admissionVerifier,
      participantId: creds.participantId,
      deviceToken: creds.deviceToken,
      contentEncryptionKey: creds.contentEncryptionKey,
      savedAt: Date.now(),
    });
  } catch {
    /* best-effort persistence */
  }
}

export async function loadActiveSession(
  adapter: SessionStoreAdapter = indexedDbAdapter,
): Promise<SessionCredentials | null> {
  try {
    const record = await adapter.get();
    if (!isValidStoredSession(record)) return null;
    return {
      roomLocator: record.roomLocator,
      admissionVerifier: record.admissionVerifier,
      participantId: record.participantId,
      deviceToken:
        record.deviceToken ??
        (await deriveDeviceToken(record.roomLocator, record.participantId)),
      contentEncryptionKey: record.contentEncryptionKey,
    };
  } catch {
    return null;
  }
}

export async function clearActiveSession(
  adapter: SessionStoreAdapter = indexedDbAdapter,
): Promise<void> {
  try {
    await adapter.del();
  } catch {
    /* best-effort clear */
  }
}

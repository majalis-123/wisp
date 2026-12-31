const PIN_HASH_KEY = "letterhouse-lock-pin-hash";
const DUMMY_PIN_HASH_KEY = "letterhouse-lock-alt-pin-hash";
const LOCK_ENABLED_KEY = "letterhouse-lock-enabled";
const LOCK_ATTEMPTS_KEY = "letterhouse-lock-attempts";

const PBKDF2_ITERATIONS = 100_000;
const MAX_FREE_ATTEMPTS = 5;
const BASE_LOCKOUT_MS = 30_000;
const MAX_LOCKOUT_MS = 5 * 60 * 1000;

type AttemptState = {
  failures: number;
  lockedUntil: number;
};

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str + "=".repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function constantTimeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

async function legacySha256Base64Url(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return toBase64Url(new Uint8Array(hash));
}

async function pbkdf2Hash(pin: string, salt: Uint8Array): Promise<string> {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    256,
  );
  return toBase64Url(new Uint8Array(bits));
}

function readAttemptState(): AttemptState {
  try {
    const raw = localStorage.getItem(LOCK_ATTEMPTS_KEY);
    if (!raw) return { failures: 0, lockedUntil: 0 };
    const parsed = JSON.parse(raw) as Partial<AttemptState>;
    return {
      failures: typeof parsed.failures === "number" ? parsed.failures : 0,
      lockedUntil: typeof parsed.lockedUntil === "number" ? parsed.lockedUntil : 0,
    };
  } catch {
    return { failures: 0, lockedUntil: 0 };
  }
}

function saveAttemptState(state: AttemptState): void {
  try {
    if (state.failures === 0 && state.lockedUntil === 0) {
      localStorage.removeItem(LOCK_ATTEMPTS_KEY);
    } else {
      localStorage.setItem(LOCK_ATTEMPTS_KEY, JSON.stringify(state));
    }
  } catch {
    /* ignore */
  }
}

export function getLockoutRemainingMs(): number {
  const { lockedUntil } = readAttemptState();
  return Math.max(0, lockedUntil - Date.now());
}

export function isLockConfigured(): boolean {
  return localStorage.getItem(LOCK_ENABLED_KEY) === "1" && !!localStorage.getItem(PIN_HASH_KEY);
}

export async function setAppPin(pin: string): Promise<void> {
  if (!/^\d{4,8}$/.test(pin)) {
    throw new Error("PINは4〜8桁の数字にしてください");
  }
  if (await matchesStoredPin(pin, localStorage.getItem(DUMMY_PIN_HASH_KEY))) {
    throw new Error("別の番号を使ってください");
  }
  localStorage.setItem(PIN_HASH_KEY, await hashPin(pin));
  localStorage.setItem(LOCK_ENABLED_KEY, "1");
  saveAttemptState({ failures: 0, lockedUntil: 0 });
}

export type VerifyPinResult = {
  ok: boolean;
  decoy?: boolean;
  lockoutSeconds?: number;
  remainingAttempts?: number;
};

async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2Hash(pin, salt);
  return `v2:${toBase64Url(salt)}:${hash}`;
}

async function matchesStoredPin(pin: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  if (stored.startsWith("v2:")) {
    const parts = stored.split(":");
    if (parts.length !== 3) return false;
    const salt = fromBase64Url(parts[1]);
    const expected = parts[2];
    const actual = await pbkdf2Hash(pin, salt);
    return constantTimeEqual(actual, expected);
  }
  const legacy = await legacySha256Base64Url(`letterhouse-pin:${pin}`);
  return constantTimeEqual(legacy, stored);
}

export function isDummyPinConfigured(): boolean {
  return !!localStorage.getItem(DUMMY_PIN_HASH_KEY);
}

export async function setDummyPin(pin: string): Promise<void> {
  if (!/^\d{4,8}$/.test(pin)) {
    throw new Error("PINは4〜8桁の数字にしてください");
  }
  if (await matchesStoredPin(pin, localStorage.getItem(PIN_HASH_KEY))) {
    throw new Error("いつものPINとは別の番号にしてください");
  }
  localStorage.setItem(DUMMY_PIN_HASH_KEY, await hashPin(pin));
}

export function clearDummyPin(): void {
  localStorage.removeItem(DUMMY_PIN_HASH_KEY);
}

export async function verifyAppPinDetailed(pin: string): Promise<VerifyPinResult> {
  const remaining = getLockoutRemainingMs();
  if (remaining > 0) {
    return { ok: false, lockoutSeconds: Math.ceil(remaining / 1000) };
  }

  const stored = localStorage.getItem(PIN_HASH_KEY);
  if (!stored) return { ok: false };

  const dummyStored = localStorage.getItem(DUMMY_PIN_HASH_KEY);
  const matched = await matchesStoredPin(pin, stored);
  const dummyMatched = dummyStored ? await matchesStoredPin(pin, dummyStored) : false;

  if (matched) {
    if (!stored.startsWith("v2:")) {
      await setAppPin(pin);
    }
    saveAttemptState({ failures: 0, lockedUntil: 0 });
    return { ok: true, decoy: false };
  }

  if (dummyMatched) {
    saveAttemptState({ failures: 0, lockedUntil: 0 });
    return { ok: true, decoy: true };
  }

  const prev = readAttemptState();
  const failures = prev.failures + 1;
  if (failures >= MAX_FREE_ATTEMPTS) {
    const exponent = Math.min(failures - MAX_FREE_ATTEMPTS, 4);
    const lockMs = Math.min(BASE_LOCKOUT_MS * 2 ** exponent, MAX_LOCKOUT_MS);
    saveAttemptState({ failures, lockedUntil: Date.now() + lockMs });
    return { ok: false, lockoutSeconds: Math.ceil(lockMs / 1000) };
  }

  saveAttemptState({ failures, lockedUntil: 0 });
  return { ok: false, remainingAttempts: MAX_FREE_ATTEMPTS - failures };
}

export async function verifyAppPin(pin: string): Promise<boolean> {
  const res = await verifyAppPinDetailed(pin);
  return res.ok;
}

export function clearAppLock(): void {
  localStorage.removeItem(PIN_HASH_KEY);
  localStorage.removeItem(DUMMY_PIN_HASH_KEY);
  localStorage.removeItem(LOCK_ENABLED_KEY);
  localStorage.removeItem(LOCK_ATTEMPTS_KEY);
}

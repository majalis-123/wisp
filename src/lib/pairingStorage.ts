const PAIRED_FINGERPRINTS_KEY = "letterhouse-paired-fingerprints";

export async function getRoomFingerprint(roomLocator: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(roomLocator),
  );
  const bytes = new Uint8Array(hash);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 22);
}

export async function isRoomPaired(roomLocator: string): Promise<boolean> {
  const fingerprint = await getRoomFingerprint(roomLocator);
  const raw = localStorage.getItem(PAIRED_FINGERPRINTS_KEY);
  if (!raw) return false;
  try {
    const list = JSON.parse(raw) as string[];
    return list.includes(fingerprint);
  } catch {
    return false;
  }
}

export async function markRoomPaired(roomLocator: string): Promise<void> {
  const fingerprint = await getRoomFingerprint(roomLocator);
  const raw = localStorage.getItem(PAIRED_FINGERPRINTS_KEY);
  let list: string[] = [];
  if (raw) {
    try {
      list = JSON.parse(raw) as string[];
    } catch {
      list = [];
    }
  }
  if (!list.includes(fingerprint)) {
    list.push(fingerprint);
  }
  localStorage.setItem(PAIRED_FINGERPRINTS_KEY, JSON.stringify(list));
}

export function clearPairedRooms(): void {
  localStorage.removeItem(PAIRED_FINGERPRINTS_KEY);
}

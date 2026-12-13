const PARTICIPANT_KEY = "secret-room-participant-id";

export function generateId(byteLength = 16): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function getOrCreateParticipantId(): string {
  const existing = localStorage.getItem(PARTICIPANT_KEY);
  if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) {
    return existing;
  }
  const id = generateId(24);
  localStorage.setItem(PARTICIPANT_KEY, id);
  return id;
}

export function clearParticipantId(): void {
  localStorage.removeItem(PARTICIPANT_KEY);
}

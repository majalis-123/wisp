import { ALT_ROOM_KEY } from "@/features/lock/lockStorage";

/** The part of the made-up room that has to survive a reload. */
export type DecoyRoomState = {
  /** False once the room was left, until another passphrase is entered. */
  inRoom: boolean;
  /** Set in a room that was opened in the decoy and that nobody has joined. */
  inviteCode: string | null;
};

const UNTOUCHED: DecoyRoomState = { inRoom: true, inviteCode: null };

export function loadDecoyRoom(): DecoyRoomState {
  try {
    const raw = localStorage.getItem(ALT_ROOM_KEY);
    if (!raw) return UNTOUCHED;
    const { inRoom, inviteCode } = JSON.parse(raw) as Partial<DecoyRoomState>;
    return {
      inRoom: inRoom !== false,
      inviteCode: typeof inviteCode === "string" ? inviteCode : null,
    };
  } catch {
    return UNTOUCHED;
  }
}

export function saveDecoyRoom(state: DecoyRoomState): void {
  try {
    localStorage.setItem(ALT_ROOM_KEY, JSON.stringify(state));
  } catch {
    /* still known until the next reload */
  }
}

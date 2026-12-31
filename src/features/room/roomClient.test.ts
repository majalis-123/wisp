import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { deriveKeys } from "@/features/crypto/deriveKeys";
import { encryptEvent } from "@/features/crypto/encrypt";
import { expectedResponse } from "@/features/crypto/handshake";
import { RoomClient } from "./roomClient";
import { PROTOCOL_VERSION, type ConnectionState, type RoomEvent } from "@/types/protocol";

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  syncClose = false;

  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }

  open() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
  }

  receive(frame: object) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
    if (this.syncClose) {
      this.onclose?.();
    }
  }
}

describe("RoomClient", () => {
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = MockWebSocket;
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = originalWebSocket;
  });

  it("never emits 'closed' on pause() even if socket.close fires onclose synchronously", async () => {
    const keys = await deriveKeys("quiet-cedar-morning-bell");
    const states: ConnectionState[] = [];
    const client = new RoomClient({
      roomLocator: keys.roomLocator,
      admissionVerifier: keys.admissionVerifier,
      participantId: "participant-android-host-1",
      deviceToken: "test-device-token",
      contentEncryptionKey: keys.contentEncryptionKey,
      wsUrl: "wss://example.test/ws",
      callbacks: {
        onStateChange: (s) => states.push(s),
        onRoomEvent: () => {},
        onError: () => {},
      },
    });

    client.connect();
    const ws = MockWebSocket.instances[0];
    ws.syncClose = true;
    ws.open();
    ws.receive({
      type: "join_accepted",
      version: PROTOCOL_VERSION,
      sessionId: "sess-1",
      role: "waiting",
      peerCount: 1,
    });

    client.pause();

    expect(states).not.toContain("closed");
    expect(client.isActive()).toBe(false);
  });

  it("falls back from 'verifying' to 'waiting' when peer socket is stale/offline", async () => {
    const keys = await deriveKeys("quiet-cedar-morning-bell");
    const states: ConnectionState[] = [];
    const client = new RoomClient({
      roomLocator: keys.roomLocator,
      admissionVerifier: keys.admissionVerifier,
      participantId: "participant-android-host-1",
      deviceToken: "test-device-token",
      contentEncryptionKey: keys.contentEncryptionKey,
      wsUrl: "wss://example.test/ws",
      handshakeTimeoutMs: 3000,
      callbacks: {
        onStateChange: (s) => states.push(s),
        onRoomEvent: () => {},
        onError: () => {},
      },
    });

    client.connect();
    const ws = MockWebSocket.instances[0];
    ws.open();
    ws.receive({
      type: "join_accepted",
      version: PROTOCOL_VERSION,
      sessionId: "sess-1",
      role: "active",
      peerCount: 2,
    });

    // Let async beginHandshake settle.
    await vi.advanceTimersByTimeAsync(10);
    expect(states[states.length - 1]).toBe("verifying");

    // Peer is offline and never answers handshake -> falls back to waiting.
    await vi.advanceTimersByTimeAsync(3000);
    expect(states[states.length - 1]).toBe("waiting");
    expect(client.isReady()).toBe(false);

    client.disconnect(true);
  });

  it("tracks pending reconnect timer in isActive() and cancels it on pause()", async () => {
    const keys = await deriveKeys("quiet-cedar-morning-bell");
    const client = new RoomClient({
      roomLocator: keys.roomLocator,
      admissionVerifier: keys.admissionVerifier,
      participantId: "participant-android-host-1",
      deviceToken: "test-device-token",
      contentEncryptionKey: keys.contentEncryptionKey,
      wsUrl: "wss://example.test/ws",
      callbacks: {
        onStateChange: () => {},
        onRoomEvent: () => {},
        onError: () => {},
      },
    });

    client.connect();
    const ws = MockWebSocket.instances[0];
    // Simulate transient drop that schedules reconnect.
    ws.onclose?.();

    expect(client.isActive()).toBe(true);

    client.pause();
    expect(client.isActive()).toBe(false);

    // Advance past reconnect backoff — no new WebSocket should open while paused.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it("rejects alternating cross-session replay frames across peer sessions", async () => {
    vi.useRealTimers();
    const keys = await deriveKeys("quiet-cedar-morning-bell");
    const receivedEvents: RoomEvent[] = [];
    const client = new RoomClient({
      roomLocator: keys.roomLocator,
      admissionVerifier: keys.admissionVerifier,
      participantId: "participant-android-host-1",
      deviceToken: "test-device-token",
      contentEncryptionKey: keys.contentEncryptionKey,
      wsUrl: "wss://example.test/ws",
      callbacks: {
        onStateChange: () => {},
        onRoomEvent: (ev) => receivedEvents.push(ev),
        onError: () => {},
      },
    });

    const flush = () => new Promise((resolve) => setTimeout(resolve, 25));

    client.connect();
    const ws = MockWebSocket.instances[0];
    ws.open();
    ws.receive({
      type: "join_accepted",
      version: PROTOCOL_VERSION,
      sessionId: "local-sess-1",
      role: "active",
      peerCount: 2,
    });
    await flush();

    const sentFrames = ws.sent.map((s) => JSON.parse(s) as Record<string, unknown>);
    const clientHandshakeFrame = sentFrames.find((f) => f.type === "encrypted") as {
      sessionId: string;
      sequence: number;
      iv: string;
      ciphertext: string;
    };
    expect(clientHandshakeFrame).toBeDefined();

    // Decrypt client's challenge using shared key.
    const { decryptEvent } = await import("@/features/crypto/encrypt");
    const clientHandshake = await decryptEvent(
      keys.contentEncryptionKey,
      { iv: clientHandshakeFrame.iv, ciphertext: clientHandshakeFrame.ciphertext },
      {
        roomLocator: keys.roomLocator,
        sessionId: clientHandshakeFrame.sessionId,
        sequence: clientHandshakeFrame.sequence,
      },
      "handshake",
    );
    expect(clientHandshake?.type).toBe("handshake");
    const challenge = (clientHandshake as { type: "handshake"; challenge: string }).challenge;

    const peerHsA = await encryptEvent(
      keys.contentEncryptionKey,
      { type: "handshake", challenge: "peer-challenge-A" },
      { roomLocator: keys.roomLocator, sessionId: "peer-session-A", sequence: 1 },
    );
    ws.receive({
      type: "encrypted",
      version: PROTOCOL_VERSION,
      sessionId: "peer-session-A",
      sequence: 1,
      ...peerHsA,
    });
    await flush();

    const peerRespA = await encryptEvent(
      keys.contentEncryptionKey,
      { type: "handshake-response", response: await expectedResponse(challenge) },
      { roomLocator: keys.roomLocator, sessionId: "peer-session-A", sequence: 2 },
    );
    ws.receive({
      type: "encrypted",
      version: PROTOCOL_VERSION,
      sessionId: "peer-session-A",
      sequence: 2,
      ...peerRespA,
    });
    await flush();
    expect(client.isReady()).toBe(true);

    // Deliver message on session-A seq 3.
    const msgA3 = await encryptEvent(
      keys.contentEncryptionKey,
      { type: "message", id: "m-a3", text: "hello A", x: 0, y: 0 },
      { roomLocator: keys.roomLocator, sessionId: "peer-session-A", sequence: 3 },
    );
    const frameA3 = {
      type: "encrypted",
      version: PROTOCOL_VERSION,
      sessionId: "peer-session-A",
      sequence: 3,
      ...msgA3,
    };
    ws.receive(frameA3);
    await flush();
    expect(receivedEvents).toHaveLength(1);

    // Deliver message on session-B seq 1.
    const msgB1 = await encryptEvent(
      keys.contentEncryptionKey,
      { type: "message", id: "m-b1", text: "hello B", x: 0, y: 0 },
      { roomLocator: keys.roomLocator, sessionId: "peer-session-B", sequence: 1 },
    );
    ws.receive({
      type: "encrypted",
      version: PROTOCOL_VERSION,
      sessionId: "peer-session-B",
      sequence: 1,
      ...msgB1,
    });
    await flush();
    expect(receivedEvents).toHaveLength(2);

    // Replaying session-A seq 3 after switching to session-B MUST be dropped!
    ws.receive(frameA3);
    await flush();
    expect(receivedEvents).toHaveLength(2);

    client.disconnect(true);
  });
});

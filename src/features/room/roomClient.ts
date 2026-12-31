import { PROTOCOL_VERSION, type ConnectionState, type RoomEvent } from "@/types/protocol";
import { encryptEvent, decryptEvent } from "@/features/crypto/encrypt";
import { createHandshakeChallenge, expectedResponse } from "@/features/crypto/handshake";
import { parseServerFrame } from "./roomProtocol";

export type RoomClientCallbacks = {
  onStateChange: (state: ConnectionState) => void;
  onRoomEvent: (event: RoomEvent, peerSessionId: string) => void;
  onError: (message: string, code?: string) => void;
};

export type RoomClientConfig = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken: string;
  contentEncryptionKey: CryptoKey;
  wsUrl: string;
  callbacks: RoomClientCallbacks;
  handshakeTimeoutMs?: number;
  pingIntervalMs?: number;
  pongTimeoutMs?: number;
};

const RECONNECT_INITIAL_MS = 1500;
const RECONNECT_MAX_MS = 8000;
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 5000;
const DEFAULT_PING_INTERVAL_MS = 20_000;
const DEFAULT_PONG_TIMEOUT_MS = 8000;
const MAX_TRACKED_PEER_SESSIONS = 32;

export class RoomClient {
  private ws: WebSocket | null = null;
  private sessionId = "";
  private sequence = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay = RECONNECT_INITIAL_MS;
  private manuallyClosed = false;
  private localChallenge: string | null = null;
  private localChallengeVerified = false;
  private peerChallengeVerified = false;
  private handshakeDone = false;
  private peerSequences = new Map<string, number>();

  constructor(private config: RoomClientConfig) {}

  connect(): void {
    this.manuallyClosed = false;
    this.clearReconnect();
    this.detachAndCloseSocket();
    this.openSocket(true);
  }

  private openSocket(notifyConnecting: boolean): void {
    if (this.manuallyClosed) return;
    this.resetHandshake();
    if (notifyConnecting) {
      this.config.callbacks.onStateChange("connecting");
    }

    const url = `${this.config.wsUrl}?room=${encodeURIComponent(this.config.roomLocator)}`;
    const socket = new WebSocket(url);
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.reconnectDelay = RECONNECT_INITIAL_MS;
      this.send({
        type: "join",
        version: PROTOCOL_VERSION,
        roomLocator: this.config.roomLocator,
        admissionVerifier: this.config.admissionVerifier,
        participantId: this.config.participantId,
        deviceToken: this.config.deviceToken,
      });
    };

    socket.onmessage = (ev) => {
      if (this.ws !== socket) return;
      this.clearPongTimeout();
      void this.handleMessage(String(ev.data));
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.stopPing();
      this.ws = null;
      this.resetHandshake();

      if (this.manuallyClosed) {
        this.config.callbacks.onStateChange("closed");
        return;
      }

      // Reconnect automatically after transient drops / server reloads.
      this.config.callbacks.onStateChange("waiting");
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      /* onclose will trigger reconnect */
    };
  }

  pause(): void {
    this.manuallyClosed = true;
    this.clearReconnect();
    if (this.ws && this.sessionId && this.ws.readyState === WebSocket.OPEN) {
      this.send({
        type: "leave",
        version: PROTOCOL_VERSION,
        sessionId: this.sessionId,
      });
    }
    this.stopPing();
    this.detachAndCloseSocket();
    this.resetHandshake();
  }

  isActive(): boolean {
    return !this.manuallyClosed && (this.ws !== null || this.reconnectTimer !== null);
  }

  disconnect(silent = false): void {
    this.manuallyClosed = true;
    this.clearReconnect();
    if (this.ws && this.sessionId && this.ws.readyState === WebSocket.OPEN) {
      this.send({
        type: "leave",
        version: PROTOCOL_VERSION,
        sessionId: this.sessionId,
      });
    }
    this.stopPing();
    this.detachAndCloseSocket();
    this.resetHandshake();
    if (!silent) {
      this.config.callbacks.onStateChange("closed");
    }
  }

  async sendEncryptedEvent(event: RoomEvent): Promise<boolean> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.sessionId || !this.handshakeDone) {
      return false;
    }

    try {
      this.sequence += 1;
      const encrypted = await encryptEvent(this.config.contentEncryptionKey, event, {
        roomLocator: this.config.roomLocator,
        sessionId: this.sessionId,
        sequence: this.sequence,
      });

      return this.send({
        type: "encrypted",
        version: PROTOCOL_VERSION,
        sessionId: this.sessionId,
        sequence: this.sequence,
        iv: encrypted.iv,
        ciphertext: encrypted.ciphertext,
      });
    } catch {
      return false;
    }
  }

  getSessionId(): string {
    return this.sessionId;
  }

  isReady(): boolean {
    return this.handshakeDone;
  }

  private detachAndCloseSocket(): void {
    const socket = this.ws;
    this.ws = null;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    try {
      socket.close();
    } catch {
      /* ignore close errors */
    }
  }

  private resetHandshake(): void {
    this.clearHandshakeTimeout();
    this.localChallenge = null;
    this.localChallengeVerified = false;
    this.peerChallengeVerified = false;
    this.handshakeDone = false;
  }

  private startHandshakeTimeout(): void {
    this.clearHandshakeTimeout();
    const timeoutMs = this.config.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
    this.handshakeTimer = setTimeout(() => {
      this.handshakeTimer = null;
      if (!this.manuallyClosed && !this.handshakeDone) {
        // Peer socket on the server is likely stale/half-open (e.g. Android sleep).
        // Fall back to "waiting" so status reflects offline and chat stays usable,
        // while still accepting a late handshake if the peer responds.
        this.config.callbacks.onStateChange("waiting");
      }
    }, timeoutMs);
  }

  private clearHandshakeTimeout(): void {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnect();
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, RECONNECT_MAX_MS);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket(false);
    }, delay);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private send(frame: object): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(frame));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  private async handleMessage(raw: string): Promise<void> {
    const frame = parseServerFrame(raw);
    if (!frame) return;

    switch (frame.type) {
      case "join_accepted":
        this.sessionId = frame.sessionId;
        this.sequence = 0;
        this.resetHandshake();
        if (frame.role === "waiting") {
          this.config.callbacks.onStateChange("waiting");
        } else {
          this.config.callbacks.onStateChange("verifying");
          await this.beginHandshake();
        }
        this.startPing();
        break;
      case "peer_joined":
        // Peer reconnected or replaced device — always start a fresh handshake.
        this.resetHandshake();
        this.config.callbacks.onStateChange("verifying");
        await this.beginHandshake();
        break;
      case "peer_left":
        this.resetHandshake();
        this.config.callbacks.onStateChange("waiting");
        break;
      case "encrypted":
        await this.handleEncrypted(frame);
        break;
      case "error":
        this.manuallyClosed = true;
        this.clearReconnect();
        this.stopPing();
        this.detachAndCloseSocket();
        this.resetHandshake();
        this.config.callbacks.onError(frame.message, frame.code);
        this.config.callbacks.onStateChange("closed");
        break;
      case "pong":
        this.clearPongTimeout();
        break;
    }
  }

  private async beginHandshake(): Promise<void> {
    if (this.localChallenge) return;
    this.localChallenge = await createHandshakeChallenge();
    this.startHandshakeTimeout();
    await this.sendHandshakeFrame({
      type: "handshake",
      challenge: this.localChallenge,
    });
  }

  private async sendHandshakeFrame(event: RoomEvent): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.sessionId) return;
    this.sequence += 1;
    const encrypted = await encryptEvent(this.config.contentEncryptionKey, event, {
      roomLocator: this.config.roomLocator,
      sessionId: this.sessionId,
      sequence: this.sequence,
    });
    this.send({
      type: "encrypted",
      version: PROTOCOL_VERSION,
      sessionId: this.sessionId,
      sequence: this.sequence,
      iv: encrypted.iv,
      ciphertext: encrypted.ciphertext,
    });
  }

  private async handleEncrypted(frame: {
    sessionId: string;
    sequence: number;
    iv: string;
    ciphertext: string;
  }): Promise<void> {
    const lastSequence = this.peerSequences.get(frame.sessionId) ?? 0;
    if (frame.sequence <= lastSequence) {
      // Drop replayed or out-of-order frames across all tracked peer sessions.
      return;
    }

    const markAccepted = () => {
      // Refresh LRU insertion order and keep map bounded.
      this.peerSequences.delete(frame.sessionId);
      this.peerSequences.set(frame.sessionId, frame.sequence);
      while (this.peerSequences.size > MAX_TRACKED_PEER_SESSIONS) {
        const oldestKey = this.peerSequences.keys().next().value;
        if (oldestKey === undefined) break;
        this.peerSequences.delete(oldestKey);
      }
    };

    const ctx = {
      roomLocator: this.config.roomLocator,
      sessionId: frame.sessionId,
      sequence: frame.sequence,
    };

    // Always allow peer-initiated re-handshake even if we thought we were done.
    const handshake = await decryptEvent(
      this.config.contentEncryptionKey,
      { iv: frame.iv, ciphertext: frame.ciphertext },
      ctx,
      "handshake",
    );

    if (handshake?.type === "handshake") {
      if (this.handshakeDone) {
        this.resetHandshake();
        await this.beginHandshake();
      } else if (!this.localChallenge) {
        await this.beginHandshake();
      }
      markAccepted();
      const response = await expectedResponse(handshake.challenge);
      await this.sendHandshakeFrame({
        type: "handshake-response",
        response,
      });
      this.peerChallengeVerified = true;
      this.checkHandshakeComplete();
      return;
    }

    if (!this.handshakeDone) {
      const handshakeResponse = await decryptEvent(
        this.config.contentEncryptionKey,
        { iv: frame.iv, ciphertext: frame.ciphertext },
        ctx,
        "handshake-response",
      );

      if (handshakeResponse?.type === "handshake-response" && this.localChallenge) {
        const expected = await expectedResponse(this.localChallenge);
        if (handshakeResponse.response === expected) {
          markAccepted();
          this.localChallengeVerified = true;
          this.checkHandshakeComplete();
        } else {
          this.failHandshake();
        }
        return;
      }

      return;
    }

    for (const eventType of [
      "message",
      "stroke-preview",
      "stroke",
      "undo",
      "canvas-photo",
      "canvas-photo-clear",
      "canvas-sync-request",
      "canvas-sync",
      "watch-open",
      "watch-control",
      "watch-close",
      "watch-sync-request",
      "watch-sync",
    ] as const) {
      const event = await decryptEvent(
        this.config.contentEncryptionKey,
        { iv: frame.iv, ciphertext: frame.ciphertext },
        ctx,
        eventType,
      );
      if (event) {
        markAccepted();
        this.config.callbacks.onRoomEvent(event, frame.sessionId);
        return;
      }
    }
  }

  private checkHandshakeComplete(): void {
    if (this.localChallengeVerified && this.peerChallengeVerified && !this.handshakeDone) {
      this.clearHandshakeTimeout();
      this.handshakeDone = true;
      this.config.callbacks.onStateChange("connected");
    }
  }

  private failHandshake(): void {
    this.config.callbacks.onError("秘密の言葉を確認してください", "handshake_failed");
    this.disconnect();
  }

  private startPing(): void {
    this.stopPing();
    const intervalMs = this.config.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
    const pongTimeoutMs = this.config.pongTimeoutMs ?? DEFAULT_PONG_TIMEOUT_MS;
    this.pingTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      this.send({ type: "ping", version: PROTOCOL_VERSION });
      this.clearPongTimeout();
      const socket = this.ws;
      this.pongTimer = setTimeout(() => {
        this.pongTimer = null;
        if (this.ws === socket) {
          try {
            socket.close();
          } catch {
            /* ignore */
          }
        }
      }, pongTimeoutMs);
    }, intervalMs);
  }

  private clearPongTimeout(): void {
    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  private stopPing(): void {
    this.clearPongTimeout();
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}

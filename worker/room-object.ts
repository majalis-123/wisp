import { DurableObject } from "cloudflare:workers";
import type { PairObject } from "./pair-object";
import { parseClientFrame, serializeServerFrame } from "./protocol";
import {
  isValidAdmissionVerifier,
  isValidEncryptedFrame,
  isValidFrameSize,
  isValidParticipantId,
  isValidRoomLocator,
} from "./validation";
import {
  MAX_EVENTS_PER_SECOND,
  PROTOCOL_VERSION,
  type EncryptedPayloadFrame,
  type JoinFrame,
  type ServerFrame,
  type WebSocketAttachment,
} from "./types";

type RoomEnv = {
  PAIR: DurableObjectNamespace<PairObject>;
};

function generateSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export class RoomObject extends DurableObject<RoomEnv> {
  private eventCounts = new Map<string, { count: number; resetAt: number }>();
  private rosterVersion = 0;

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }

    const expectedRoomLocator = new URL(request.url).searchParams.get("room") ?? "";
    if (!isValidRoomLocator(expectedRoomLocator)) {
      return new Response("Bad Request", { status: 400 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    this.setAttachment(server, {
      expectedRoomLocator,
      authenticated: false,
      participantId: null,
      sessionId: null,
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * RPC from PairObject after a device was replaced. Not reachable from outside:
   * the Worker only forwards /ws upgrades to this object.
   */
  async updateRoster(activeParticipantIds: string[]): Promise<void> {
    this.rosterVersion += 1;
    this.dropUnpairedSockets(activeParticipantIds);
  }

  private dropUnpairedSockets(activeParticipantIds: string[]): void {
    const dropped = new Set<string>();
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = this.getAttachment(socket);
      if (!attachment?.authenticated || !attachment.participantId) continue;
      if (activeParticipantIds.includes(attachment.participantId)) continue;
      this.setAttachment(socket, { ...attachment, authenticated: false });
      dropped.add(attachment.participantId);
      try {
        this.sendError(socket, "admission_failed", "この端末はペアリングから外されました。");
      } catch {
        /* already closing; it no longer receives relayed frames either way */
      }
    }
    for (const participantId of dropped) {
      this.broadcastPeerLeft(participantId);
    }
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    if (!isValidFrameSize(message)) {
      ws.close(1009, "frame too large");
      return;
    }

    const frame = parseClientFrame(message);
    if (!frame) {
      this.sendError(ws, "invalid_frame", "扉を開けることができませんでした。");
      return;
    }

    const attachment = this.getAttachment(ws);
    if (!attachment) {
      ws.close(1008, "invalid session");
      return;
    }

    switch (frame.type) {
      case "join":
        await this.handleJoin(ws, frame, attachment);
        break;
      case "encrypted":
        if (!attachment.authenticated || !attachment.participantId || !attachment.sessionId) {
          ws.close(1008, "not authenticated");
          return;
        }
        this.handleEncrypted(ws, frame, attachment);
        break;
      case "leave":
        if (attachment.authenticated && attachment.participantId) {
          this.handleLeave(ws, attachment);
        }
        break;
      case "ping":
        if (!attachment.authenticated) {
          ws.close(1008, "not authenticated");
          return;
        }
        this.send(ws, { type: "pong", version: PROTOCOL_VERSION });
        break;
    }
  }

  async webSocketClose(
    ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    const attachment = this.getAttachment(ws);
    if (!attachment?.authenticated || !attachment.participantId) return;

    const remainingIds = this.getAuthenticatedParticipantIds(ws);
    if (!remainingIds.has(attachment.participantId)) {
      this.broadcastPeerLeft(attachment.participantId);
    }
    if (remainingIds.size === 0) {
      this.eventCounts.clear();
    }
  }

  private getAuthenticatedParticipantIds(excludeWs?: WebSocket): Set<string> {
    const ids = new Set<string>();
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === excludeWs) continue;
      const att = this.getAttachment(socket);
      if (att?.authenticated && att.participantId) {
        ids.add(att.participantId);
      }
    }
    return ids;
  }

  private async handleJoin(
    ws: WebSocket,
    frame: JoinFrame,
    attachment: WebSocketAttachment,
  ): Promise<void> {
    if (
      !isValidRoomLocator(frame.roomLocator) ||
      !isValidAdmissionVerifier(frame.admissionVerifier) ||
      !isValidParticipantId(frame.participantId) ||
      !isValidRoomLocator(attachment.expectedRoomLocator) ||
      frame.roomLocator !== attachment.expectedRoomLocator
    ) {
      this.sendError(ws, "admission_failed", "扉を開けることができませんでした。");
      return;
    }

    // Always verify device and admission against PairObject bound to expectedRoomLocator.
    let activeParticipantIds: string[] | undefined;
    try {
      const pairStub = this.env.PAIR.get(
        this.env.PAIR.idFromName(attachment.expectedRoomLocator),
      );
      let verifiedVersion: number;
      do {
        // A replacement that lands while this request is in flight would make the
        // answer stale, so ask again instead of admitting the replaced device.
        verifiedVersion = this.rosterVersion;
        const verifyRes = await pairStub.fetch(
          new Request("https://pair/verify-device", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              roomLocator: attachment.expectedRoomLocator,
              admissionVerifier: frame.admissionVerifier,
              participantId: frame.participantId,
              deviceToken: frame.deviceToken,
            }),
          }),
        );
        if (!verifyRes.ok) {
          this.sendError(ws, "admission_failed", "この端末はペアリングされていません。");
          return;
        }
        ({ participantIds: activeParticipantIds } = await verifyRes.json<{
          participantIds?: string[];
        }>());
      } while (verifiedVersion !== this.rosterVersion);
    } catch {
      this.sendError(ws, "admission_failed", "扉を開けることができませんでした。");
      return;
    }

    // Also covers a replacement whose updateRoster call never arrived.
    // (undefined only while a deploy is rolling out and PairObject is still old)
    if (activeParticipantIds) this.dropUnpairedSockets(activeParticipantIds);

    // Reconstruct active participants from hibernation-safe WebSocket attachments.
    const otherParticipantIds = new Set<string>();
    const sameParticipantSockets: WebSocket[] = [];
    for (const peer of this.ctx.getWebSockets()) {
      if (peer === ws) continue;
      const peerAttachment = this.getAttachment(peer);
      if (!peerAttachment?.authenticated || !peerAttachment.participantId) continue;
      if (peerAttachment.participantId === frame.participantId) {
        sameParticipantSockets.push(peer);
      } else {
        otherParticipantIds.add(peerAttachment.participantId);
      }
    }

    if (otherParticipantIds.size >= 2) {
      this.sendError(ws, "room_full", "すでに2人が接続中です。");
      return;
    }

    for (const oldSocket of sameParticipantSockets) {
      const oldAttachment = this.getAttachment(oldSocket);
      if (oldAttachment) {
        this.setAttachment(oldSocket, {
          ...oldAttachment,
          authenticated: false,
        });
      }
      oldSocket.close(1000, "replaced");
    }

    const sessionId = generateSessionId();
    this.setAttachment(ws, {
      expectedRoomLocator: attachment.expectedRoomLocator,
      participantId: frame.participantId,
      sessionId,
      authenticated: true,
    });

    const hasPeer = otherParticipantIds.size >= 1;
    this.send(ws, {
      type: "join_accepted",
      version: PROTOCOL_VERSION,
      sessionId,
      role: hasPeer ? "active" : "waiting",
      peerCount: hasPeer ? 2 : 1,
    });

    if (hasPeer) {
      this.broadcastPeerJoined(frame.participantId);
    }
  }

  private handleEncrypted(
    ws: WebSocket,
    frame: EncryptedPayloadFrame,
    attachment: WebSocketAttachment,
  ): void {
    if (
      !attachment.participantId ||
      !attachment.sessionId ||
      frame.sessionId !== attachment.sessionId ||
      !isValidEncryptedFrame(frame.iv, frame.ciphertext, frame.sequence)
    ) {
      ws.close(1008, "invalid encrypted frame");
      return;
    }

    if (!this.checkEventRate(attachment.participantId)) {
      ws.close(1008, "rate limited");
      return;
    }

    const serialized = JSON.stringify(frame);
    for (const peer of this.ctx.getWebSockets()) {
      if (peer === ws) continue;
      const peerAttachment = this.getAttachment(peer);
      if (
        peerAttachment?.authenticated &&
        peerAttachment.participantId &&
        peerAttachment.participantId !== attachment.participantId
      ) {
        peer.send(serialized);
      }
    }
  }

  private handleLeave(ws: WebSocket, attachment: WebSocketAttachment): void {
    this.setAttachment(ws, {
      ...attachment,
      authenticated: false,
    });
    const remainingIds = this.getAuthenticatedParticipantIds(ws);
    if (attachment.participantId && !remainingIds.has(attachment.participantId)) {
      this.broadcastPeerLeft(attachment.participantId);
    }
    ws.close(1000, "left");
    if (remainingIds.size === 0) {
      this.eventCounts.clear();
    }
  }

  private broadcastPeerJoined(excludeParticipantId: string): void {
    const frame: ServerFrame = { type: "peer_joined", version: PROTOCOL_VERSION };
    this.broadcast(frame, excludeParticipantId);
  }

  private broadcastPeerLeft(excludeParticipantId: string): void {
    const frame: ServerFrame = { type: "peer_left", version: PROTOCOL_VERSION };
    this.broadcast(frame, excludeParticipantId);
  }

  private broadcast(frame: ServerFrame, excludeParticipantId?: string): void {
    const message = serializeServerFrame(frame);
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = this.getAttachment(ws);
      if (!attachment?.authenticated || !attachment.participantId) continue;
      if (excludeParticipantId && attachment.participantId === excludeParticipantId) {
        continue;
      }
      ws.send(message);
    }
  }

  private checkEventRate(participantId: string): boolean {
    const now = Date.now();
    const bucket = this.eventCounts.get(participantId);
    if (!bucket || now >= bucket.resetAt) {
      this.eventCounts.set(participantId, { count: 1, resetAt: now + 1000 });
      return true;
    }
    if (bucket.count >= MAX_EVENTS_PER_SECOND) return false;
    bucket.count += 1;
    return true;
  }

  private getAttachment(ws: WebSocket): WebSocketAttachment | null {
    const data = ws.deserializeAttachment();
    if (!data || typeof data !== "object") return null;
    return data as WebSocketAttachment;
  }

  private setAttachment(ws: WebSocket, attachment: WebSocketAttachment): void {
    ws.serializeAttachment(attachment);
  }

  private send(ws: WebSocket, frame: ServerFrame): void {
    ws.send(serializeServerFrame(frame));
  }

  private sendError(
    ws: WebSocket,
    code: "admission_failed" | "room_full" | "invalid_frame" | "rate_limited",
    message: string,
  ): void {
    this.send(ws, { type: "error", version: PROTOCOL_VERSION, code, message });
    ws.close(1008, code);
  }
}

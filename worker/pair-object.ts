import { DurableObject } from "cloudflare:workers";
import {
  isValidAdmissionVerifier,
  isValidCipherPair,
  isValidDeviceToken,
  isValidMediaId,
  isValidMessageId,
  isValidParticipantId,
  isValidPushSubscription,
  isValidRoomLocator,
  readBytesWithLimit,
  readTextWithLimit,
  timingSafeEqualStr,
} from "./validation";
import {
  ackPendingMessagesWithMedia,
  checkDeviceToken,
  hashDeviceToken,
  isKnockAllowed,
  listPendingMessagesForParticipant,
  upsertDevice,
} from "./pair-helpers";
import {
  QUOTA_OBJECT_NAME,
  endOfQuotaDay,
  fitsWithinLimits,
  mediaCharges,
  roomCreationCharges,
  type QuotaCharge,
} from "./quota";
import type { RoomObject } from "./room-object";
import { sendPushNotification } from "./web-push";
import {
  MAX_JSON_BODY_BYTES,
  MAX_MEDIA_BYTES,
  MAX_PAIR_DEVICES,
  MAX_PENDING_MESSAGES,
  MAX_STORED_MEDIA,
  MEDIA_TTL_MS,
  MESSAGE_TTL_MS,
  PAIR_SESSION_TTL_MS,
  type AckMessagesBody,
  type CreateReplaceBody,
  type CreateSessionBody,
  type DeviceRegistration,
  type DownloadMediaBody,
  type JoinReplaceBody,
  type JoinSessionBody,
  type KnockBody,
  type ListMessagesBody,
  type PairState,
  type PushSubscriptionJSON,
  type RegisterPushBody,
  type SendMessageBody,
} from "./pair-types";

const STORAGE_KEY = "pair-state";

function emptyState(): PairState {
  return {
    admissionVerifier: null,
    devices: [],
    pairingSession: null,
    knockLastAt: {},
    pendingMessages: [],
    failedJoinAttempts: 0,
    joinLockedUntil: 0,
  };
}

function normalizeState(raw: Partial<PairState> | undefined): PairState {
  const base = emptyState();
  if (!raw || typeof raw !== "object") return base;
  return {
    admissionVerifier:
      typeof raw.admissionVerifier === "string" ? raw.admissionVerifier : null,
    devices: Array.isArray(raw.devices) ? raw.devices : [],
    pairingSession: raw.pairingSession ?? null,
    knockLastAt:
      raw.knockLastAt && typeof raw.knockLastAt === "object" ? raw.knockLastAt : {},
    pendingMessages: Array.isArray(raw.pendingMessages) ? raw.pendingMessages : [],
    failedJoinAttempts:
      typeof raw.failedJoinAttempts === "number" ? raw.failedJoinAttempts : 0,
    joinLockedUntil: typeof raw.joinLockedUntil === "number" ? raw.joinLockedUntil : 0,
  };
}

function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ error: message }, status);
}

type PairEnv = {
  ROOM: DurableObjectNamespace<RoomObject>;
  PAIR: DurableObjectNamespace<PairObject>;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string;
};

export class PairObject extends DurableObject<PairEnv> {
  private state: PairState = emptyState();
  private dirty = false;

  constructor(ctx: DurableObjectState, env: PairEnv) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS media_blobs (
          id TEXT PRIMARY KEY,
          sender_id TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          size INTEGER NOT NULL,
          blob BLOB NOT NULL
        )
      `);
      this.ctx.storage.sql.exec(`
        CREATE INDEX IF NOT EXISTS idx_media_expires ON media_blobs(expires_at)
      `);
      // Only filled in the reserved QUOTA_OBJECT_NAME instance.
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS quota_usage (
          key TEXT PRIMARY KEY,
          amount INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        )
      `);
      const stored = await this.ctx.storage.get<PairState>(STORAGE_KEY);
      this.state = normalizeState(stored);
      this.purgeExpiredMessages();
      this.purgeExpiredMedia();
      this.purgeExpiredQuota();
      if (this.dirty) {
        await this.persist();
      }
      await this.scheduleNextAlarm();
    });
  }

  async alarm(): Promise<void> {
    this.purgeExpiredMessages();
    this.purgeExpiredMedia();
    this.purgeExpiredQuota();
    if (this.dirty) {
      await this.persist();
    }
    await this.scheduleNextAlarm();
  }

  /** RPC, called only on the reserved QUOTA_OBJECT_NAME instance. */
  async consumeQuota(charges: QuotaCharge[]): Promise<boolean> {
    const now = Date.now();
    this.purgeExpiredQuota();
    const used = (key: string): number =>
      this.ctx.storage.sql
        .exec<{ amount: number }>("SELECT amount FROM quota_usage WHERE key = ?", key)
        .toArray()[0]?.amount ?? 0;
    if (!fitsWithinLimits(charges, used)) return false;
    for (const { key, amount } of charges) {
      this.ctx.storage.sql.exec(
        `INSERT INTO quota_usage (key, amount, expires_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET amount = amount + excluded.amount`,
        key,
        amount,
        endOfQuotaDay(now),
      );
    }
    await this.scheduleNextAlarm();
    return true;
  }

  /** Null when the caller may continue, otherwise the response to return. */
  private async chargeQuota(charges: QuotaCharge[]): Promise<Response | null> {
    try {
      const quota = this.env.PAIR.get(this.env.PAIR.idFromName(QUOTA_OBJECT_NAME));
      if (await quota.consumeQuota(charges)) return null;
    } catch {
      return errorResponse("Temporarily unavailable", 503);
    }
    return errorResponse("Daily quota exceeded", 429);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const action = url.pathname.replace(/^\//, "");

    if (request.method !== "POST") {
      return errorResponse("Method not allowed", 405);
    }

    if (action === "media/upload") {
      this.purgeExpiredMessages();
      this.purgeExpiredMedia();
      const response = await this.handleUploadMedia(request);
      if (this.dirty) {
        await this.persist();
      }
      return response;
    }

    const bodyResult = await readTextWithLimit(request, MAX_JSON_BODY_BYTES);
    if (!bodyResult.ok) {
      return errorResponse(bodyResult.error, bodyResult.status);
    }

    let body: unknown;
    try {
      body = JSON.parse(bodyResult.data);
    } catch {
      return errorResponse("Invalid JSON");
    }

    if (!body || typeof body !== "object") {
      return errorResponse("Invalid JSON");
    }

    // Hash up front so every handler can check the device without yielding.
    const { deviceToken } = body as { deviceToken?: unknown };
    if (deviceToken !== undefined && !isValidDeviceToken(deviceToken)) {
      return errorResponse("Invalid device token");
    }
    const tokenHash = deviceToken === undefined ? null : await hashDeviceToken(deviceToken);
    const clientIp = request.headers.get("X-Client-Ip") ?? "unknown";

    this.purgeExpiredMessages();
    this.purgeExpiredMedia();

    let response: Response;
    switch (action) {
      case "create-session":
        response = await this.handleCreateSession(
          body as CreateSessionBody,
          tokenHash,
          clientIp,
        );
        break;
      case "join-session":
        response = this.handleJoinSession(body as JoinSessionBody, tokenHash);
        break;
      case "create-replace-session":
        response = this.handleCreateReplaceSession(body as CreateReplaceBody, tokenHash);
        break;
      case "join-replace":
        response = await this.handleJoinReplace(body as JoinReplaceBody, tokenHash);
        break;
      case "session-status":
        response = this.handleSessionStatus(body as {
          roomLocator: string;
          admissionVerifier: string;
        });
        break;
      case "register-push":
        response = this.handleRegisterPush(body as RegisterPushBody, tokenHash);
        break;
      case "push-status":
        response = this.handlePushStatus(body as KnockBody, tokenHash);
        break;
      case "push-test":
        response = await this.handlePushTest(body as KnockBody, tokenHash);
        break;
      case "knock":
        response = await this.handleKnock(body as KnockBody, tokenHash);
        break;
      case "messages/send":
        response = await this.handleSendMessage(body as SendMessageBody, tokenHash);
        break;
      case "messages/list":
        response = this.handleListMessages(body as ListMessagesBody, tokenHash);
        break;
      case "messages/ack":
        response = await this.handleAckMessages(body as AckMessagesBody, tokenHash);
        break;
      case "media/download":
        response = this.handleDownloadMedia(body as DownloadMediaBody, tokenHash);
        break;
      case "media/delete":
        response = this.handleDeleteMedia(body as DownloadMediaBody, tokenHash);
        break;
      case "verify-device":
        response = this.handleVerifyDevice(body as KnockBody, tokenHash);
        break;
      default:
        response = errorResponse("Not found", 404);
        break;
    }

    if (this.dirty) {
      await this.persist();
    }

    return response;
  }

  private markDirty(): void {
    this.dirty = true;
  }

  private async persist(): Promise<void> {
    await this.ctx.storage.put(STORAGE_KEY, this.state);
    this.dirty = false;
  }

  private isPairComplete(): boolean {
    return this.state.devices.length >= MAX_PAIR_DEVICES;
  }

  private purgeExpiredMessages(): void {
    const existing = this.state.pendingMessages ?? [];
    const before = existing.length;
    const now = Date.now();
    const expiredMediaIds: string[] = [];
    this.state.pendingMessages = existing.filter((m) => {
      if (m.expiresAt > now) return true;
      if (m.mediaId) expiredMediaIds.push(m.mediaId);
      return false;
    });
    if (this.state.pendingMessages.length !== before) {
      this.markDirty();
    }
    if (expiredMediaIds.length > 0) {
      this.deleteMediaBlobs(expiredMediaIds);
    }

    const session = this.state.pairingSession;
    if (session && session.expiresAt < now) {
      this.state.pairingSession = null;
      this.markDirty();
    }
  }

  private purgeExpiredMedia(): void {
    this.ctx.storage.sql.exec("DELETE FROM media_blobs WHERE expires_at <= ?", Date.now());
  }

  private purgeExpiredQuota(): void {
    this.ctx.storage.sql.exec("DELETE FROM quota_usage WHERE expires_at <= ?", Date.now());
  }

  private deleteMediaBlobs(mediaIds: string[]): void {
    for (const id of mediaIds) {
      this.ctx.storage.sql.exec("DELETE FROM media_blobs WHERE id = ?", id);
    }
  }

  private async scheduleNextAlarm(): Promise<void> {
    let nextAt: number | null = null;
    for (const msg of this.state.pendingMessages ?? []) {
      if (nextAt === null || msg.expiresAt < nextAt) {
        nextAt = msg.expiresAt;
      }
    }
    const row = this.ctx.storage.sql
      .exec<{ min_exp: number | null }>("SELECT MIN(expires_at) AS min_exp FROM media_blobs")
      .one();
    if (row && typeof row.min_exp === "number") {
      if (nextAt === null || row.min_exp < nextAt) {
        nextAt = row.min_exp;
      }
    }
    const quotaRow = this.ctx.storage.sql
      .exec<{ min_exp: number | null }>("SELECT MIN(expires_at) AS min_exp FROM quota_usage")
      .one();
    if (typeof quotaRow.min_exp === "number") {
      if (nextAt === null || quotaRow.min_exp < nextAt) {
        nextAt = quotaRow.min_exp;
      }
    }
    if (nextAt !== null) {
      await this.ctx.storage.setAlarm(Math.max(nextAt, Date.now() + 1000));
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  private verifyAdmission(
    roomLocator: string,
    admissionVerifier: string,
    allowInit = false,
  ): boolean {
    if (!isValidRoomLocator(roomLocator) || !isValidAdmissionVerifier(admissionVerifier)) {
      return false;
    }
    if (this.state.admissionVerifier === null) {
      if (!allowInit) return false;
      this.state.admissionVerifier = admissionVerifier;
      this.markDirty();
      return true;
    }
    return timingSafeEqualStr(this.state.admissionVerifier, admissionVerifier);
  }

  private recordJoinFailure(): void {
    const attempts = (this.state.failedJoinAttempts ?? 0) + 1;
    this.state.failedJoinAttempts = attempts;
    if (attempts >= 10) {
      this.state.joinLockedUntil = Date.now() + 5 * 60 * 1000;
    } else if (attempts >= 5) {
      this.state.joinLockedUntil = Date.now() + 60 * 1000;
    }
    this.markDirty();
  }

  private clearJoinFailures(): void {
    if ((this.state.failedJoinAttempts ?? 0) > 0 || (this.state.joinLockedUntil ?? 0) > 0) {
      this.state.failedJoinAttempts = 0;
      this.state.joinLockedUntil = 0;
      this.markDirty();
    }
  }

  private isJoinLocked(): boolean {
    return (this.state.joinLockedUntil ?? 0) > Date.now();
  }

  private validateOptionalPush(
    sub: unknown,
  ): { ok: true; value: PushSubscriptionJSON | null } | { ok: false } {
    if (sub === undefined || sub === null) return { ok: true, value: null };
    if (!isValidPushSubscription(sub)) return { ok: false };
    return { ok: true, value: sub };
  }

  private handleVerifyDevice(
    body: KnockBody,
    tokenHash: string | null,
  ): Response {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!isValidParticipantId(body.participantId)) {
      return errorResponse("Invalid participant", 400);
    }
    if (!this.authorizeDevice(body.participantId, tokenHash)) {
      return errorResponse("Device not paired", 403);
    }
    return jsonResponse({
      ok: true,
      participantIds: this.state.devices.map((d) => d.participantId),
    });
  }

  private authorizeDevice(
    participantId: string,
    tokenHash: string | null,
  ): DeviceRegistration | null {
    const device = this.state.devices.find((d) => d.participantId === participantId);
    if (!device) return null;
    const result = checkDeviceToken(device, tokenHash);
    if (result === "denied") return null;
    if (result === "bind" && tokenHash !== null) {
      device.tokenHash = tokenHash;
      this.markDirty();
    }
    return device;
  }

  private applyUpsert(
    participantId: string,
    pushSubscription: PushSubscriptionJSON | null,
    allowNew: boolean,
    tokenHash?: string,
  ): boolean {
    const result = upsertDevice(
      this.state.devices,
      participantId,
      pushSubscription,
      allowNew,
      tokenHash,
    );
    if (!result.ok) return false;
    this.state.devices = result.devices;
    this.markDirty();
    return true;
  }

  private async handleCreateSession(
    body: CreateSessionBody,
    tokenHash: string | null,
    clientIp: string,
  ): Promise<Response> {
    if (!isValidParticipantId(body.participantId)) {
      return errorResponse("Invalid participant");
    }
    const pushCheck = this.validateOptionalPush(body.pushSubscription);
    if (!pushCheck.ok) {
      return errorResponse("Invalid push subscription");
    }

    if (this.state.admissionVerifier === null) {
      if (tokenHash === null) {
        return errorResponse("Device token required");
      }
      const rejected = await this.chargeQuota(await roomCreationCharges(clientIp));
      if (rejected) return rejected;
    }

    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier, true)) {
      return errorResponse("Unauthorized", 403);
    }
    if (this.isPairComplete()) {
      return errorResponse("Pair already locked. Use device replace.", 403);
    }

    // Only the very first device can register via create-session.
    // Once a host exists, another device must join with the invite token.
    const isKnownHost = this.state.devices.some((d) => d.participantId === body.participantId);
    if (isKnownHost) {
      if (!this.authorizeDevice(body.participantId, tokenHash)) {
        return errorResponse("Device not paired", 403);
      }
    } else if (tokenHash === null) {
      return errorResponse("Device token required");
    }
    const allowNewHost = this.state.devices.length === 0;
    if (
      !this.applyUpsert(
        body.participantId,
        pushCheck.value,
        allowNewHost,
        tokenHash ?? undefined,
      )
    ) {
      return errorResponse("Host already registered. Use invite code to join.", 403);
    }

    // Reuse an active invite token for the same host (avoids React Strict Mode
    // double-mount rotating the code the UI just showed).
    const existing = this.state.pairingSession;
    if (
      existing &&
      existing.mode === "invite" &&
      existing.hostParticipantId === body.participantId &&
      existing.expiresAt > Date.now()
    ) {
      return jsonResponse({
        sessionToken: existing.token,
        expiresAt: existing.expiresAt,
        deviceCount: this.state.devices.length,
        complete: this.isPairComplete(),
      });
    }

    const token = generateToken();
    this.state.pairingSession = {
      token,
      hostParticipantId: body.participantId,
      expiresAt: Date.now() + PAIR_SESSION_TTL_MS,
      mode: "invite",
    };
    this.markDirty();

    return jsonResponse({
      sessionToken: token,
      expiresAt: this.state.pairingSession.expiresAt,
      deviceCount: this.state.devices.length,
      complete: this.isPairComplete(),
    });
  }

  private handleJoinSession(
    body: JoinSessionBody,
    tokenHash: string | null,
  ): Response {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!isValidParticipantId(body.participantId)) {
      return errorResponse("Invalid participant");
    }
    if (this.isJoinLocked()) {
      return errorResponse("Rate limited", 429);
    }
    const pushCheck = this.validateOptionalPush(body.pushSubscription);
    if (!pushCheck.ok) {
      return errorResponse("Invalid push subscription");
    }

    if (this.isPairComplete()) {
      return errorResponse("Pair already locked. Use device replace.", 403);
    }

    const session = this.state.pairingSession;
    if (!session || session.expiresAt < Date.now() || session.mode !== "invite") {
      return errorResponse("Session expired", 410);
    }
    if (typeof body.sessionToken !== "string" || !timingSafeEqualStr(session.token, body.sessionToken)) {
      this.recordJoinFailure();
      return errorResponse("Invalid session token", 403);
    }
    if (body.participantId === session.hostParticipantId) {
      return errorResponse("Cannot join as host", 400);
    }
    if (tokenHash === null) {
      return errorResponse("Device token required");
    }

    if (!this.applyUpsert(body.participantId, pushCheck.value, true, tokenHash)) {
      return errorResponse("Pair limit reached", 403);
    }

    this.clearJoinFailures();
    this.state.pairingSession = null;
    this.markDirty();

    return jsonResponse({
      complete: this.isPairComplete(),
      deviceCount: this.state.devices.length,
    });
  }

  private handleCreateReplaceSession(
    body: CreateReplaceBody,
    tokenHash: string | null,
  ): Response {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!isValidParticipantId(body.participantId)) {
      return errorResponse("Invalid participant");
    }
    if (!this.isPairComplete()) {
      return errorResponse("Pair not complete", 400);
    }
    if (!this.authorizeDevice(body.participantId, tokenHash)) {
      return errorResponse("Device not paired", 403);
    }

    const peer = this.state.devices.find((d) => d.participantId !== body.participantId);
    if (!peer) {
      return errorResponse("Peer not found", 400);
    }

    const replaceParticipantId =
      body.target === "self" ? body.participantId : peer.participantId;

    const token = generateToken();
    this.state.pairingSession = {
      token,
      hostParticipantId: body.participantId,
      expiresAt: Date.now() + PAIR_SESSION_TTL_MS,
      mode: "replace",
      replaceParticipantId,
    };
    this.markDirty();

    return jsonResponse({
      sessionToken: token,
      expiresAt: this.state.pairingSession.expiresAt,
      replaceParticipantId,
    });
  }

  private async handleJoinReplace(
    body: JoinReplaceBody,
    tokenHash: string | null,
  ): Promise<Response> {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!isValidParticipantId(body.participantId)) {
      return errorResponse("Invalid participant");
    }
    if (this.isJoinLocked()) {
      return errorResponse("Rate limited", 429);
    }
    const pushCheck = this.validateOptionalPush(body.pushSubscription);
    if (!pushCheck.ok) {
      return errorResponse("Invalid push subscription");
    }

    const session = this.state.pairingSession;
    if (!session || session.expiresAt < Date.now() || session.mode !== "replace") {
      return errorResponse("Session expired", 410);
    }
    if (typeof body.sessionToken !== "string" || !timingSafeEqualStr(session.token, body.sessionToken)) {
      this.recordJoinFailure();
      return errorResponse("Invalid session token", 403);
    }
    if (!session.replaceParticipantId) {
      return errorResponse("Invalid replace session", 400);
    }
    // Neither the slot being replaced nor the device that stays may be claimed.
    if (this.state.devices.some((d) => d.participantId === body.participantId)) {
      return errorResponse("Use a new device id", 400);
    }
    if (tokenHash === null) {
      return errorResponse("Device token required");
    }

    this.state.devices = this.state.devices.filter(
      (d) => d.participantId !== session.replaceParticipantId,
    );

    this.state.devices.push({
      participantId: body.participantId,
      pushSubscription: pushCheck.value,
      registeredAt: Date.now(),
      tokenHash,
    });

    this.state.pendingMessages = [];
    this.ctx.storage.sql.exec("DELETE FROM media_blobs");
    this.clearJoinFailures();
    this.state.pairingSession = null;
    this.markDirty();
    await this.scheduleNextAlarm();
    // Store the new roster first: a reconnect during the call below must already
    // be judged against it.
    await this.persist();
    await this.disconnectReplacedDevice(body.roomLocator);

    return jsonResponse({
      complete: true,
      deviceCount: this.state.devices.length,
    });
  }

  private async disconnectReplacedDevice(roomLocator: string): Promise<void> {
    const activeIds = this.state.devices.map((d) => d.participantId);
    const room = this.env.ROOM.get(this.env.ROOM.idFromName(roomLocator));
    try {
      await room.updateRoster(activeIds);
    } catch {
      // The replacement itself is already stored. RoomObject repeats this check
      // on every join, so the old socket is dropped when the new device connects.
      console.error("updateRoster failed after a device replacement");
    }
  }

  private handleSessionStatus(body: {
    roomLocator: string;
    admissionVerifier: string;
  }): Response {
    if (
      !isValidRoomLocator(body.roomLocator) ||
      !isValidAdmissionVerifier(body.admissionVerifier)
    ) {
      return errorResponse("Unauthorized", 403);
    }

    // Do not initialize or mutate state on read-only status checks.
    if (this.state.admissionVerifier === null) {
      return jsonResponse({
        complete: false,
        deviceCount: 0,
        sessionActive: false,
        sessionMode: null,
      });
    }

    if (!timingSafeEqualStr(this.state.admissionVerifier, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }

    const session = this.state.pairingSession;
    const sessionValid = session !== null && session.expiresAt >= Date.now();

    return jsonResponse({
      complete: this.isPairComplete(),
      deviceCount: this.state.devices.length,
      sessionActive: sessionValid,
      sessionMode: sessionValid ? session?.mode ?? null : null,
    });
  }

  private handleRegisterPush(
    body: RegisterPushBody,
    tokenHash: string | null,
  ): Response {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!isValidParticipantId(body.participantId)) {
      return errorResponse("Invalid participant");
    }

    const device = this.authorizeDevice(body.participantId, tokenHash);
    if (!device) {
      return errorResponse("Not registered", 403);
    }

    const pushCheck = this.validateOptionalPush(body.pushSubscription);
    if (!pushCheck.ok) {
      return errorResponse("Invalid push subscription");
    }

    device.pushSubscription = pushCheck.value;
    device.registeredAt = Date.now();
    this.markDirty();

    return jsonResponse({ ok: true, registered: device.pushSubscription !== null });
  }

  private handlePushStatus(
    body: KnockBody,
    tokenHash: string | null,
  ): Response {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!isValidParticipantId(body.participantId)) {
      return errorResponse("Invalid participant");
    }

    const self = this.authorizeDevice(body.participantId, tokenHash);
    if (!self) {
      return errorResponse("Device not paired", 403);
    }
    const peer = this.state.devices.find((d) => d.participantId !== body.participantId);

    return jsonResponse({
      selfRegistered: Boolean(self.pushSubscription),
      peerJoined: Boolean(peer),
      peerRegistered: Boolean(peer?.pushSubscription),
    });
  }

  private async handlePushTest(
    body: KnockBody,
    tokenHash: string | null,
  ): Promise<Response> {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    const self = this.authorizeDevice(body.participantId, tokenHash);
    if (!self) {
      return errorResponse("Device not paired", 403);
    }
    if (!self.pushSubscription) {
      return jsonResponse({ ok: false, reason: "not_subscribed" });
    }

    const result = await sendPushNotification(
      self.pushSubscription,
      {
        title: "wisp",
        body: "通知テストが届きました",
        url: "/",
      },
      {
        publicKey: this.env.VAPID_PUBLIC_KEY,
        privateKey: this.env.VAPID_PRIVATE_KEY,
        subject: this.env.VAPID_SUBJECT,
      },
    );

    if (!result.ok) {
      if (result.expired) {
        self.pushSubscription = null;
        this.markDirty();
      }
      return jsonResponse({
        ok: false,
        reason: result.expired ? "expired" : "send_failed",
      });
    }

    return jsonResponse({ ok: true });
  }

  private async pushToPeers(
    senderParticipantId: string,
    payload: { title: string; body: string; url?: string },
  ): Promise<{
    sent: number;
    reason?: "no_peer" | "peer_unsubscribed" | "send_failed";
  }> {
    const peers = this.state.devices.filter((d) => d.participantId !== senderParticipantId);
    if (peers.length === 0) {
      return { sent: 0, reason: "no_peer" };
    }

    const targets = peers.filter((d) => d.pushSubscription);
    if (targets.length === 0) {
      return { sent: 0, reason: "peer_unsubscribed" };
    }

    const vapid = {
      publicKey: this.env.VAPID_PUBLIC_KEY,
      privateKey: this.env.VAPID_PRIVATE_KEY,
      subject: this.env.VAPID_SUBJECT,
    };

    let sent = 0;
    for (const target of targets) {
      if (!target.pushSubscription) continue;
      const result = await sendPushNotification(target.pushSubscription, payload, vapid);
      if (result.ok) {
        sent += 1;
      } else if (result.expired) {
        target.pushSubscription = null;
        this.markDirty();
      }
    }
    if (sent === 0) {
      return { sent: 0, reason: "send_failed" };
    }
    return { sent };
  }

  private async handleKnock(
    body: KnockBody,
    tokenHash: string | null,
  ): Promise<Response> {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!this.authorizeDevice(body.participantId, tokenHash)) {
      return errorResponse("Device not paired", 403);
    }

    const now = Date.now();
    const lastKnock = this.state.knockLastAt[body.participantId];
    if (!isKnockAllowed(lastKnock, now)) {
      return errorResponse("Knock cooldown", 429);
    }

    const pushResult = await this.pushToPeers(body.participantId, {
      title: "wisp",
      body: "ノックが届きました",
      url: "/",
    });

    // Only enforce cooldown when at least one push notification was actually delivered.
    if (pushResult.sent > 0) {
      this.state.knockLastAt[body.participantId] = now;
      this.markDirty();
    }

    return jsonResponse(pushResult);
  }

  private async handleSendMessage(
    body: SendMessageBody,
    tokenHash: string | null,
  ): Promise<Response> {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!this.authorizeDevice(body.participantId, tokenHash)) {
      return errorResponse("Device not paired", 403);
    }
    if (!isValidMessageId(body.id) || !isValidCipherPair(body.iv, body.ciphertext)) {
      return errorResponse("Invalid message");
    }
    if (body.mediaId !== undefined && !isValidMediaId(body.mediaId)) {
      return errorResponse("Invalid mediaId");
    }

    if (!this.state.pendingMessages) this.state.pendingMessages = [];

    const now = Date.now();
    const existingMsg = this.state.pendingMessages.find((m) => m.id === body.id);
    if (existingMsg && existingMsg.senderParticipantId !== body.participantId) {
      return errorResponse("Message conflict", 409);
    }

    if (body.mediaId !== undefined) {
      const mediaRows = this.ctx.storage.sql
        .exec<{ sender_id: string }>(
          "SELECT sender_id FROM media_blobs WHERE id = ? AND expires_at > ?",
          body.mediaId,
          now,
        )
        .toArray();
      const mediaRow = mediaRows[0];
      if (!mediaRow) {
        return errorResponse("Invalid mediaId", 400);
      }
      if (mediaRow.sender_id !== body.participantId) {
        return errorResponse("Forbidden mediaId", 403);
      }
      const alreadyReferenced = this.state.pendingMessages.some(
        (m) => m.id !== body.id && m.mediaId === body.mediaId,
      );
      if (alreadyReferenced) {
        return errorResponse("Media already attached", 400);
      }
    }

    if (existingMsg) {
      if (existingMsg.mediaId && existingMsg.mediaId !== body.mediaId) {
        this.deleteMediaBlobs([existingMsg.mediaId]);
      }
      this.state.pendingMessages = this.state.pendingMessages.filter((m) => m.id !== body.id);
    }

    if (this.state.pendingMessages.length >= MAX_PENDING_MESSAGES) {
      return errorResponse("Inbox full", 429);
    }

    this.state.pendingMessages.push({
      id: body.id,
      senderParticipantId: body.participantId,
      iv: body.iv,
      ciphertext: body.ciphertext,
      createdAt: now,
      expiresAt: now + MESSAGE_TTL_MS,
      ...(body.mediaId ? { mediaId: body.mediaId } : {}),
    });
    this.markDirty();
    await this.scheduleNextAlarm();

    if (body.silent) {
      return jsonResponse({ ok: true, pushSent: 0 });
    }

    const pushResult = await this.pushToPeers(body.participantId, {
      title: "wisp",
      body: "メッセージが届きました",
      url: "/",
    });

    return jsonResponse({ ok: true, pushSent: pushResult.sent });
  }

  private handleListMessages(
    body: ListMessagesBody,
    tokenHash: string | null,
  ): Response {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!this.authorizeDevice(body.participantId, tokenHash)) {
      return errorResponse("Device not paired", 403);
    }

    const messages = listPendingMessagesForParticipant(this.state.pendingMessages);

    return jsonResponse({ messages });
  }

  private async handleAckMessages(
    body: AckMessagesBody,
    tokenHash: string | null,
  ): Promise<Response> {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!this.authorizeDevice(body.participantId, tokenHash)) {
      return errorResponse("Device not paired", 403);
    }
    if (
      !Array.isArray(body.messageIds) ||
      body.messageIds.length > MAX_PENDING_MESSAGES * 2 ||
      !body.messageIds.every((id) => isValidMessageId(id))
    ) {
      return errorResponse("Invalid messageIds");
    }

    const { remaining, deletedMediaIds } = ackPendingMessagesWithMedia(
      this.state.pendingMessages,
      body.participantId,
      body.messageIds,
    );
    this.state.pendingMessages = remaining;
    this.markDirty();
    if (deletedMediaIds.length > 0) {
      this.deleteMediaBlobs(deletedMediaIds);
    }
    await this.scheduleNextAlarm();

    return jsonResponse({ ok: true });
  }

  private async handleUploadMedia(request: Request): Promise<Response> {
    const roomLocator = request.headers.get("X-Room-Locator") ?? "";
    const admissionVerifier = request.headers.get("X-Admission-Verifier") ?? "";
    const participantId = request.headers.get("X-Participant-Id") ?? "";
    const deviceToken = request.headers.get("X-Device-Token");
    if (deviceToken !== null && !isValidDeviceToken(deviceToken)) {
      return errorResponse("Invalid device token");
    }
    const tokenHash = deviceToken === null ? null : await hashDeviceToken(deviceToken);

    if (!this.verifyAdmission(roomLocator, admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!isValidParticipantId(participantId) || !this.authorizeDevice(participantId, tokenHash)) {
      return errorResponse("Device not paired", 403);
    }
    if (!this.isPairComplete()) {
      return errorResponse("Pair not complete", 409);
    }

    const bodyResult = await readBytesWithLimit(request, MAX_MEDIA_BYTES);
    if (!bodyResult.ok) {
      return errorResponse(
        bodyResult.status === 413 ? "Media too large" : bodyResult.error,
        bodyResult.status,
      );
    }
    const bytes = bodyResult.data;
    if (bytes.byteLength === 0) {
      return errorResponse("Empty media", 400);
    }

    const countRow = this.ctx.storage.sql
      .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM media_blobs")
      .one();
    if ((countRow?.cnt ?? 0) >= MAX_STORED_MEDIA) {
      return errorResponse("Media storage full", 429);
    }
    const rejected = await this.chargeQuota(
      await mediaCharges(request.headers.get("X-Client-Ip") ?? "unknown", bytes.byteLength),
    );
    if (rejected) return rejected;
    // The device may have been replaced while the quota call was in flight.
    if (!this.authorizeDevice(participantId, tokenHash)) {
      return errorResponse("Device not paired", 403);
    }

    const mediaId = crypto.randomUUID();
    const now = Date.now();
    const expiresAt = now + MEDIA_TTL_MS;

    this.ctx.storage.sql.exec(
      "INSERT INTO media_blobs (id, sender_id, created_at, expires_at, size, blob) VALUES (?, ?, ?, ?, ?, ?)",
      mediaId,
      participantId,
      now,
      expiresAt,
      bytes.byteLength,
      bytes,
    );
    await this.scheduleNextAlarm();

    return jsonResponse({ mediaId, size: bytes.byteLength });
  }

  private handleDownloadMedia(
    body: DownloadMediaBody,
    tokenHash: string | null,
  ): Response {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!this.authorizeDevice(body.participantId, tokenHash)) {
      return errorResponse("Device not paired", 403);
    }
    if (!isValidMediaId(body.mediaId)) {
      return errorResponse("Invalid mediaId", 400);
    }

    const rows = this.ctx.storage.sql
      .exec<{ blob: ArrayBuffer; expires_at: number }>(
        "SELECT blob, expires_at FROM media_blobs WHERE id = ?",
        body.mediaId,
      )
      .toArray();
    const row = rows[0];
    if (!row || row.expires_at <= Date.now()) {
      return errorResponse("Not found", 404);
    }

    return new Response(row.blob, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "no-store",
      },
    });
  }

  private handleDeleteMedia(
    body: DownloadMediaBody,
    tokenHash: string | null,
  ): Response {
    if (!this.verifyAdmission(body.roomLocator, body.admissionVerifier)) {
      return errorResponse("Unauthorized", 403);
    }
    if (!this.authorizeDevice(body.participantId, tokenHash)) {
      return errorResponse("Device not paired", 403);
    }
    if (!isValidMediaId(body.mediaId)) {
      return errorResponse("Invalid mediaId", 400);
    }

    const rows = this.ctx.storage.sql
      .exec<{ sender_id: string }>(
        "SELECT sender_id FROM media_blobs WHERE id = ?",
        body.mediaId,
      )
      .toArray();
    const row = rows[0];
    if (!row) {
      return jsonResponse({ ok: true });
    }
    if (row.sender_id !== body.participantId) {
      return errorResponse("Forbidden", 403);
    }

    this.ctx.storage.sql.exec("DELETE FROM media_blobs WHERE id = ?", body.mediaId);
    return jsonResponse({ ok: true });
  }
}

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { unstable_dev, type Unstable_DevWorker } from "wrangler";
import { MAX_ROOMS_PER_IP_PER_DAY } from "./quota";

/**
 * Runs the real Worker and both Durable Objects in workerd, because the bugs
 * covered here (a replaced device that keeps reading) live between them.
 */
let worker: Unstable_DevWorker;
let configDir: string;

const id = (length = 32) =>
  Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => "abcdefghijklmnop"[b % 16]).join("");

type Device = { participantId: string; deviceToken?: string };
type Room = { roomLocator: string; admissionVerifier: string };

const newRoom = (): Room => ({ roomLocator: id(), admissionVerifier: id() });
const newDevice = (): Device => ({ participantId: id(), deviceToken: id(43) });

async function api(action: string, body: object, ip = "198.51.100.1") {
  const res = await worker.fetch(`/api/pair/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

async function upload(room: Room, device: Device) {
  const res = await worker.fetch("/api/pair/media/upload", {
    method: "POST",
    headers: {
      "X-Room-Locator": room.roomLocator,
      "X-Admission-Verifier": room.admissionVerifier,
      "X-Participant-Id": device.participantId,
      ...(device.deviceToken ? { "X-Device-Token": device.deviceToken } : {}),
    },
    body: new Uint8Array(64).fill(7),
  });
  return res.status;
}

async function pairedRoom() {
  const room = newRoom();
  const alice = newDevice();
  const bob = newDevice();
  const created = await api("create-session", { ...room, ...alice });
  expect(created.status).toBe(200);
  const joined = await api("join-session", {
    ...room,
    ...bob,
    sessionToken: created.data.sessionToken,
  });
  expect(joined.status).toBe(200);
  return { room, alice, bob };
}

async function replace(room: Room, issuer: Device, target: "self" | "peer") {
  const issued = await api("create-replace-session", { ...room, ...issuer, target });
  expect(issued.status).toBe(200);
  const device = newDevice();
  const joined = await api("join-replace", {
    ...room,
    ...device,
    sessionToken: issued.data.sessionToken,
  });
  expect(joined.status).toBe(200);
  return device;
}

type Frame = { type: string; code?: string; sessionId?: string; ciphertext?: string };

class Socket {
  readonly frames: Frame[] = [];
  closed = false;
  private ws: WebSocket;

  constructor(room: Room, device: Device) {
    this.ws = new WebSocket(`ws://${worker.address}:${worker.port}/ws?room=${room.roomLocator}`);
    this.ws.addEventListener("open", () =>
      this.send({ type: "join", version: 1, ...room, ...device }),
    );
    this.ws.addEventListener("message", (ev) =>
      this.frames.push(JSON.parse(String(ev.data)) as Frame),
    );
    this.ws.addEventListener("close", () => {
      this.closed = true;
    });
  }

  send(frame: object): void {
    this.ws.send(JSON.stringify(frame));
  }

  say(ciphertext: string): void {
    const sessionId = this.frames.find((f) => f.type === "join_accepted")?.sessionId;
    this.send({
      type: "encrypted",
      version: 1,
      sessionId,
      sequence: 1,
      iv: "aaaaaaaaaaaaaaaa",
      ciphertext,
    });
  }

  async waitFor(match: (f: Frame) => boolean): Promise<Frame> {
    return waitUntil(() => this.frames.find(match));
  }

  close(): void {
    this.ws.close();
  }
}

async function waitUntil<T>(check: () => T | undefined | false): Promise<T> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("Timed out waiting for the expected state");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const joined = (f: Frame) => f.type === "join_accepted";

beforeAll(async () => {
  process.env.WRANGLER_SEND_METRICS = "false";
  configDir = fs.mkdtempSync(path.join(os.tmpdir(), "wisp-worker-test-"));
  const config = path.join(configDir, "wrangler.toml");
  fs.writeFileSync(
    config,
    `name = "wisp-test"
main = ${JSON.stringify(path.resolve(process.cwd(), "worker/index.ts"))}
compatibility_date = "2025-06-01"
compatibility_flags = ["nodejs_compat"]
[[durable_objects.bindings]]
name = "ROOM"
class_name = "RoomObject"
[[durable_objects.bindings]]
name = "PAIR"
class_name = "PairObject"
[[migrations]]
tag = "v1"
new_sqlite_classes = ["RoomObject", "PairObject"]
[vars]
ALLOWED_ORIGINS = "https://wisp.test"
`,
  );
  worker = await unstable_dev(path.resolve(process.cwd(), "worker/index.ts"), {
    config,
    ip: "127.0.0.1",
    logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
}, 60_000);

afterAll(async () => {
  await worker?.stop();
  if (configDir) fs.rmSync(configDir, { recursive: true, force: true });
});

describe("device tokens", () => {
  it("rejects every call that only knows the peer's participant id", async () => {
    const { room, alice, bob } = await pairedRoom();
    const newBob = await replace(room, alice, "peer");
    await api("messages/send", {
      ...room,
      ...newBob,
      id: "m1",
      iv: "aaaaaaaaaaaaaaaa",
      ciphertext: "after-replacement",
    });

    // The removed device knows the room secrets, its own token and Alice's id.
    const attempts: Device[] = [
      bob,
      { participantId: alice.participantId },
      { participantId: alice.participantId, deviceToken: bob.deviceToken },
    ];
    const calls: [string, object][] = [
      ["messages/list", {}],
      ["messages/send", { id: "m2", iv: "aaaaaaaaaaaaaaaa", ciphertext: "forged" }],
      ["messages/ack", { messageIds: ["m1"] }],
      ["media/download", { mediaId: "media-id-1" }],
      ["media/delete", { mediaId: "media-id-1" }],
      ["register-push", { pushSubscription: null }],
      ["push-status", {}],
      ["push-test", {}],
      ["create-replace-session", { target: "peer" }],
    ];
    for (const device of attempts) {
      for (const [action, extra] of calls) {
        const res = await api(action, { ...room, ...device, ...extra });
        expect(res.status, `${action} as ${JSON.stringify(device)}`).toBe(403);
      }
      expect(await upload(room, device)).toBe(403);
      const socket = new Socket(room, device);
      expect((await socket.waitFor((f) => f.type === "error")).code).toBe("admission_failed");
    }

    // Nothing was read, acknowledged or forged, and both real devices still work.
    const list = await api("messages/list", { ...room, ...alice });
    expect((list.data.messages as { id: string }[]).map((m) => m.id)).toEqual(["m1"]);
    expect((await api("messages/list", { ...room, ...newBob })).status).toBe(200);
  });

  it("does not let a replacement take over the id of the device that stays", async () => {
    const { room, alice, bob } = await pairedRoom();
    const issued = await api("create-replace-session", { ...room, ...bob, target: "self" });
    const res = await api("join-replace", {
      ...room,
      participantId: alice.participantId,
      deviceToken: id(43),
      sessionToken: issued.data.sessionToken,
    });
    expect(res.status).toBe(400);
    expect((await api("messages/list", { ...room, ...alice })).status).toBe(200);
  });

  it("keeps push registration working for paired devices", async () => {
    const { room, alice, bob } = await pairedRoom();
    const pushSubscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/test",
      keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
    };
    expect(await api("register-push", { ...room, ...alice, pushSubscription })).toEqual({
      status: 200,
      data: { ok: true, registered: true },
    });
    expect((await api("push-status", { ...room, ...bob })).data).toEqual({
      selfRegistered: false,
      peerJoined: true,
      peerRegistered: true,
    });
  });

  it("refuses to register a device without a token", async () => {
    const { participantId } = newDevice();
    expect((await api("create-session", { ...newRoom(), participantId })).status).toBe(400);
  });
});

describe("device replacement", () => {
  it("disconnects the replaced device at once and frees its place", async () => {
    const { room, alice, bob } = await pairedRoom();
    const aliceWs = new Socket(room, alice);
    await aliceWs.waitFor(joined);
    const bobWs = new Socket(room, bob);
    await bobWs.waitFor(joined);
    aliceWs.say("before");
    await bobWs.waitFor((f) => f.ciphertext === "before");

    const newBob = await replace(room, alice, "peer");
    expect((await bobWs.waitFor((f) => f.type === "error")).code).toBe("admission_failed");
    await waitUntil(() => bobWs.closed);
    await aliceWs.waitFor((f) => f.type === "peer_left");

    const newBobWs = new Socket(room, newBob);
    await newBobWs.waitFor(joined);
    aliceWs.say("after");
    await newBobWs.waitFor((f) => f.ciphertext === "after");
    expect(bobWs.frames.some((f) => f.ciphertext === "after")).toBe(false);

    aliceWs.close();
    newBobWs.close();
  });
});

describe("anonymous storage", () => {
  it("stores photos only once both devices have joined", async () => {
    const room = newRoom();
    const alice = newDevice();
    const created = await api("create-session", { ...room, ...alice });
    expect(await upload(room, alice)).toBe(409);
    await api("join-session", { ...room, ...newDevice(), sessionToken: created.data.sessionToken });
    expect(await upload(room, alice)).toBe(200);
  });

  it("limits new rooms per address without affecting existing rooms", async () => {
    const ip = "203.0.113.50";
    const first = { ...newRoom(), ...newDevice() };
    expect((await api("create-session", first, ip)).status).toBe(200);
    for (let i = 1; i < MAX_ROOMS_PER_IP_PER_DAY; i++) {
      expect((await api("create-session", { ...newRoom(), ...newDevice() }, ip)).status).toBe(200);
    }
    const blocked = await api("create-session", { ...newRoom(), ...newDevice() }, ip);
    expect(blocked).toEqual({ status: 429, data: { error: "Daily quota exceeded" } });

    expect((await api("create-session", first, ip)).status).toBe(200);
    expect(
      (await api("create-session", { ...newRoom(), ...newDevice() }, "203.0.113.51")).status,
    ).toBe(200);
  });
});

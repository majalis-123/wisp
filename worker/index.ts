import { RoomObject } from "./room-object";
import { PairObject } from "./pair-object";
import { checkIpRateLimit, checkRoomRateLimit } from "./rate-limit";
import {
  isValidAdmissionVerifier,
  isValidParticipantId,
  isValidRoomLocator,
  readBytesWithLimit,
  readTextWithLimit,
} from "./validation";
import { isAllowedOrigin } from "./origin";
import { MAX_JSON_BODY_BYTES, MAX_MEDIA_BYTES } from "./pair-types";
import { securityHeaders } from "./security-headers";
import { fetchLinkPreview, isSafePublicUrl } from "./link-preview";

export { RoomObject, PairObject };

type Env = {
  ROOM: DurableObjectNamespace<RoomObject>;
  PAIR: DurableObjectNamespace<PairObject>;
  ASSETS: Fetcher;
  ALLOWED_ORIGINS: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string;
};

function getClientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

function corsHeaders(origin: string | null, allowed: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, X-Room-Locator, X-Participant-Id, X-Admission-Verifier, X-Device-Token",
  };
  if (origin && isAllowedOrigin(origin, allowed)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function apiHeaders(origin: string | null, allowed: string): Record<string, string> {
  return {
    ...corsHeaders(origin, allowed),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  };
}

function jsonApiResponse(
  data: unknown,
  status: number,
  origin: string | null,
  allowed: string,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...apiHeaders(origin, allowed),
    },
  });
}

function getPairStub(env: Env, roomLocator: string): DurableObjectStub<PairObject> {
  const id = env.PAIR.idFromName(roomLocator);
  return env.PAIR.get(id);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: apiHeaders(origin, env.ALLOWED_ORIGINS),
      });
    }

    if (!isAllowedOrigin(origin, env.ALLOWED_ORIGINS) && origin !== null) {
      return new Response("Forbidden", {
        status: 403,
        headers: apiHeaders(origin, env.ALLOWED_ORIGINS),
      });
    }

    if (url.pathname === "/api/vapid-public-key" && request.method === "GET") {
      return jsonApiResponse(
        { publicKey: env.VAPID_PUBLIC_KEY },
        200,
        origin,
        env.ALLOWED_ORIGINS,
      );
    }

    if (url.pathname === "/api/link-preview") {
      if (request.method !== "POST") {
        return jsonApiResponse(
          { error: "Method not allowed" },
          405,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const bodyResult = await readTextWithLimit(request, 8 * 1024);
      if (!bodyResult.ok) {
        return jsonApiResponse(
          { error: bodyResult.error },
          bodyResult.status,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      let parsed: Record<string, unknown>;
      try {
        const raw = JSON.parse(bodyResult.data) as unknown;
        if (!raw || typeof raw !== "object") {
          throw new Error("Invalid JSON");
        }
        parsed = raw as Record<string, unknown>;
      } catch {
        return jsonApiResponse(
          { error: "Invalid JSON" },
          400,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const roomLocator = typeof parsed.roomLocator === "string" ? parsed.roomLocator : "";
      const admissionVerifier =
        typeof parsed.admissionVerifier === "string" ? parsed.admissionVerifier : "";
      const participantId = typeof parsed.participantId === "string" ? parsed.participantId : "";
      const deviceToken =
        typeof parsed.deviceToken === "string" ? parsed.deviceToken : undefined;
      const targetUrl = typeof parsed.url === "string" ? parsed.url : "";

      if (
        !isValidRoomLocator(roomLocator) ||
        !isValidAdmissionVerifier(admissionVerifier) ||
        !isValidParticipantId(participantId)
      ) {
        return jsonApiResponse(
          { error: "Unauthorized" },
          403,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const ip = getClientIp(request);
      if (!checkIpRateLimit(ip) || !checkRoomRateLimit(roomLocator)) {
        return jsonApiResponse(
          { error: "Rate limited" },
          429,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const stub = getPairStub(env, roomLocator);
      const verifyRes = await stub.fetch(
        new Request("https://pair/verify-device", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ roomLocator, admissionVerifier, participantId, deviceToken }),
        }),
      );
      if (!verifyRes.ok) {
        return jsonApiResponse(
          { error: "Unauthorized" },
          403,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      if (!isSafePublicUrl(targetUrl)) {
        return jsonApiResponse({ preview: null }, 200, origin, env.ALLOWED_ORIGINS);
      }

      const preview = await fetchLinkPreview(targetUrl);
      return jsonApiResponse({ preview }, 200, origin, env.ALLOWED_ORIGINS);
    }

    if (url.pathname === "/api/pair/media/upload") {
      if (request.method !== "POST") {
        return jsonApiResponse(
          { error: "Method not allowed" },
          405,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const roomLocator = request.headers.get("X-Room-Locator") ?? "";
      const participantId = request.headers.get("X-Participant-Id") ?? "";
      const admissionVerifier = request.headers.get("X-Admission-Verifier") ?? "";
      const deviceToken = request.headers.get("X-Device-Token");

      if (!isValidRoomLocator(roomLocator)) {
        return jsonApiResponse(
          { error: "Invalid room" },
          400,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const ip = getClientIp(request);
      if (!checkIpRateLimit(ip) || !checkRoomRateLimit(roomLocator)) {
        return jsonApiResponse(
          { error: "Rate limited" },
          429,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const bodyResult = await readBytesWithLimit(request, MAX_MEDIA_BYTES);
      if (!bodyResult.ok) {
        return jsonApiResponse(
          { error: bodyResult.status === 413 ? "Media too large" : bodyResult.error },
          bodyResult.status,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }
      if (bodyResult.data.byteLength === 0) {
        return jsonApiResponse(
          { error: "Empty media" },
          400,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const stub = getPairStub(env, roomLocator);
      const pairRequest = new Request("https://pair/media/upload", {
        method: "POST",
        body: bodyResult.data,
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(bodyResult.data.byteLength),
          "X-Room-Locator": roomLocator,
          "X-Participant-Id": participantId,
          "X-Admission-Verifier": admissionVerifier,
          "X-Client-Ip": ip,
          ...(deviceToken === null ? {} : { "X-Device-Token": deviceToken }),
        },
      });
      const response = await stub.fetch(pairRequest);
      const headers = new Headers(response.headers);
      for (const [k, v] of Object.entries(apiHeaders(origin, env.ALLOWED_ORIGINS))) {
        headers.set(k, v);
      }
      return new Response(response.body, { status: response.status, headers });
    }

    if (url.pathname.startsWith("/api/pair/") || url.pathname === "/api/push/knock") {
      if (request.method !== "POST") {
        return jsonApiResponse(
          { error: "Method not allowed" },
          405,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const bodyResult = await readTextWithLimit(request, MAX_JSON_BODY_BYTES);
      if (!bodyResult.ok) {
        return jsonApiResponse(
          { error: bodyResult.error },
          bodyResult.status,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const bodyText = bodyResult.data;
      let parsed: unknown;
      try {
        parsed = JSON.parse(bodyText);
      } catch {
        return jsonApiResponse(
          { error: "Invalid JSON" },
          400,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const roomLocator =
        parsed && typeof parsed === "object"
          ? (parsed as { roomLocator?: unknown }).roomLocator
          : undefined;

      if (typeof roomLocator !== "string" || !isValidRoomLocator(roomLocator)) {
        return jsonApiResponse(
          { error: "Invalid room" },
          400,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const action =
        url.pathname === "/api/push/knock"
          ? "knock"
          : url.pathname.replace("/api/pair/", "");

      if (action === "verify-device" || action === "reset") {
        return jsonApiResponse(
          { error: "Not found" },
          404,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      // Polling session-status should not burn the write/join budget.
      const skipRoomLimit = action === "session-status";
      const ip = getClientIp(request);
      if (!checkIpRateLimit(ip) || (!skipRoomLimit && !checkRoomRateLimit(roomLocator))) {
        return jsonApiResponse(
          { error: "Rate limited" },
          429,
          origin,
          env.ALLOWED_ORIGINS,
        );
      }

      const stub = getPairStub(env, roomLocator);
      const pairRequest = new Request(`https://pair/${action}`, {
        method: "POST",
        body: bodyText,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(new TextEncoder().encode(bodyText).byteLength),
          "X-Client-Ip": ip,
        },
      });
      const response = await stub.fetch(pairRequest);
      const headers = new Headers(response.headers);
      for (const [k, v] of Object.entries(apiHeaders(origin, env.ALLOWED_ORIGINS))) {
        headers.set(k, v);
      }
      return new Response(response.body, { status: response.status, headers });
    }

    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected WebSocket", {
          status: 426,
          headers: apiHeaders(origin, env.ALLOWED_ORIGINS),
        });
      }

      const roomLocator = url.searchParams.get("room");
      if (!roomLocator || !isValidRoomLocator(roomLocator)) {
        return new Response("Bad Request", {
          status: 400,
          headers: apiHeaders(origin, env.ALLOWED_ORIGINS),
        });
      }

      const ip = getClientIp(request);
      if (!checkIpRateLimit(ip) || !checkRoomRateLimit(roomLocator)) {
        return new Response("Too Many Requests", {
          status: 429,
          headers: apiHeaders(origin, env.ALLOWED_ORIGINS),
        });
      }

      const id = env.ROOM.idFromName(roomLocator);
      const stub = env.ROOM.get(id);
      return stub.fetch(request);
    }

    const assetResponse = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResponse.headers);
    for (const [key, value] of Object.entries(securityHeaders())) {
      headers.set(key, value);
    }
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    });
  },
} satisfies ExportedHandler<Env>;

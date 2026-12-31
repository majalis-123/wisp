import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type {
  AllowedColor,
  CanvasPhoto,
  ChatMessage,
  ChatPhoto,
  ConnectionState,
  SessionCredentials,
  Stroke,
  WatchPlayback,
  WireLinkPreview,
  WirePhotoMeta,
} from "@/types/protocol";
import { RoomClient } from "@/features/room/roomClient";
import {
  canViewMessages,
  collectAckableMessageIds,
  mergeMessages,
  recordViewedPeerMessage,
} from "@/features/room/messageLifecycle";
import {
  buildWireReplyReference,
  resolveReplyReference,
} from "@/features/room/replyHelpers";
import { resolvePreviewUrl } from "@/features/room/linkHelpers";
import { fetchWireLinkPreview } from "@/features/room/linkPreviewClient";
import {
  ackEncryptedMessages,
  createPairingSession,
  createReplaceSession,
  deleteEncryptedMedia,
  downloadEncryptedMedia,
  getPairingStatus,
  getPushStatus as fetchPushStatus,
  knockPeer,
  listEncryptedMessages,
  registerPushSubscription,
  sendEncryptedMessage,
  sendTestPush as requestTestPush,
  uploadEncryptedMedia,
  type KnockResult,
  type PushStatusResult,
} from "@/features/pair/pairApi";
import {
  decryptAsyncMessagePayload,
  encryptAsyncMessagePayload,
} from "@/features/crypto/asyncMessage";
import {
  decryptPhotoBytes,
  encryptPhotoBytes,
  preparePhotoForUpload,
} from "@/features/media/photoCrypto";
import {
  ensurePushSubscription,
  getPushEnvironment,
  primePushPermission,
  unsubscribeFromPush,
} from "@/features/push/pushClient";
import { useAppLock } from "@/features/lock/AppLockContext";
import { markRoomPaired } from "@/lib/pairingStorage";
import {
  clearActiveSession,
  loadActiveSession,
  saveActiveSession,
} from "@/lib/sessionStorage";
import { generateId } from "@/lib/random";
import {
  isValidReceivedMessage,
  isValidReceivedStroke,
  isValidRevision,
  isValidWatchPlayback,
  isValidWireLinkPreview,
  isValidWirePhotoMeta,
  isValidWireReplyReference,
  isValidYoutubeVideoId,
} from "@/lib/validation";
import { ALLOWED_COLORS, MAX_STROKES, PEN_WIDTHS } from "@/types/protocol";

export type SendMessageOptions = {
  replyTo?: ChatMessage | null;
  photoFile?: File | null;
  /** The link whose preview the sender asked for. Omitted: no URL leaves E2EE. */
  previewUrl?: string | null;
};

type RoomContextValue = {
  connectionState: ConnectionState;
  restoringSession: boolean;
  error: string | null;
  messages: ChatMessage[];
  replyTarget: ChatMessage | null;
  setReplyTarget: (msg: ChatMessage | null) => void;
  clearReplyTarget: () => void;
  strokes: Stroke[];
  liveStrokes: Stroke[];
  canvasPhoto: CanvasPhoto | null;
  canvasPhotoBusy: boolean;
  watchPlayback: WatchPlayback | null;
  watchOpen: boolean;
  watchInvite: boolean;
  setWatchOpen: (open: boolean) => void;
  joinWatch: () => void;
  penColor: AllowedColor;
  penWidth: number;
  setPenColor: (color: AllowedColor) => void;
  setPenWidth: (width: number) => void;
  setChatVisible: (visible: boolean) => void;
  setSessionCredentials: (creds: SessionCredentials) => void;
  getSessionCredentials: () => SessionCredentials | null;
  enterRoom: () => Promise<void>;
  leaveRoom: () => void;
  sendMessage: (text: string, options?: SendMessageOptions) => Promise<boolean>;
  knockPeer: () => Promise<KnockResult>;
  getPushStatus: () => Promise<PushStatusResult>;
  enablePush: () => Promise<{ ok: boolean; message: string }>;
  disablePush: () => Promise<{ ok: boolean; message: string }>;
  sendTestPush: () => Promise<{ ok: boolean; message: string }>;
  addLocalStroke: (stroke: Stroke) => void;
  sendStroke: (stroke: Stroke) => Promise<void>;
  sendStrokePreview: (stroke: Stroke) => Promise<void>;
  undoLastStroke: () => Promise<void>;
  setCanvasPhoto: (file: File) => Promise<void>;
  clearCanvasPhoto: () => Promise<void>;
  openWatch: (videoId: string) => Promise<void>;
  controlWatch: (next: Omit<WatchPlayback, "updatedAt">) => Promise<void>;
  closeWatch: () => Promise<void>;
  clearError: () => void;
  sessionId: string;
  inviteCode: string | null;
  issueReplaceCode: (target: "self" | "peer") => Promise<string>;
};

const RoomContext = createContext<RoomContextValue | null>(null);

function getWsUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}

function getVisibilityState(): DocumentVisibilityState {
  if (typeof document === "undefined") return "visible";
  return document.visibilityState;
}

export function RoomProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { unlocked, decoyMode } = useAppLock();
  // The decoy PIN opens only the decoy page. The real room stays locked behind
  // it, so that nothing is fetched there and then deleted as if it were read.
  const roomUnlocked = unlocked && !decoyMode;
  const unlockedRef = useRef(roomUnlocked);
  unlockedRef.current = roomUnlocked;
  const decoyModeRef = useRef(decoyMode);
  decoyModeRef.current = decoyMode;

  const clientRef = useRef<RoomClient | null>(null);
  const sessionRef = useRef<SessionCredentials | null>(null);
  const ownStrokeIdsRef = useRef<string[]>([]);
  const seenAsyncIdsRef = useRef<Set<string>>(new Set());
  const viewedPeerMessagesRef = useRef<Map<string, number>>(new Map());
  const mediaUrlCacheRef = useRef<Map<string, string>>(new Map());
  const mediaInFlightRef = useRef<Set<string>>(new Set());
  const mediaEpochRef = useRef<number>(0);
  const canvasPhotoIdRef = useRef<string | null>(null);
  const chatVisibleRef = useRef(true);
  const messagesRef = useRef<ChatMessage[]>([]);
  const restoreAttemptedRef = useRef(false);
  const fatalAuthErrorRef = useRef(false);

  const [connectionState, setConnectionState] = useState<ConnectionState>("idle");
  const [restoringSession, setRestoringSession] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [liveStrokes, setLiveStrokes] = useState<Stroke[]>([]);
  const [canvasPhoto, setCanvasPhotoState] = useState<CanvasPhoto | null>(null);
  const [canvasPhotoBusy, setCanvasPhotoBusy] = useState(false);
  const [watchPlayback, setWatchPlayback] = useState<WatchPlayback | null>(null);
  const [watchOpen, setWatchOpen] = useState(false);
  const [watchInvite, setWatchInvite] = useState(false);
  const watchPlaybackRef = useRef<WatchPlayback | null>(null);
  watchPlaybackRef.current = watchPlayback;
  const watchOpenRef = useRef(false);
  watchOpenRef.current = watchOpen;
  const watchJoinedRef = useRef(false);
  const watchClosedRef = useRef(false);
  const watchEpochRef = useRef(0);
  const canvasPhotoWireRef = useRef<WirePhotoMeta | null>(null);
  const canvasRevisionRef = useRef(0);
  const canvasClearedRef = useRef(true);
  const uploadedCanvasMediaIdRef = useRef<string | null>(null);
  const [penColor, setPenColor] = useState<AllowedColor>(ALLOWED_COLORS[0]);
  const [penWidth, setPenWidth] = useState<number>(PEN_WIDTHS[1]);
  const [sessionId, setSessionId] = useState("");
  const [inviteCode, setInviteCode] = useState<string | null>(null);

  messagesRef.current = messages;

  const clearReplyTarget = useCallback(() => setReplyTarget(null), []);

  const revokeAllMediaUrls = useCallback(() => {
    mediaEpochRef.current += 1;
    for (const url of mediaUrlCacheRef.current.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* ignore */
      }
    }
    mediaUrlCacheRef.current.clear();
    mediaInFlightRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      revokeAllMediaUrls();
    };
  }, [revokeAllMediaUrls]);

  const setSessionCredentials = useCallback((creds: SessionCredentials) => {
    sessionRef.current = creds;
    restoreAttemptedRef.current = true;
    setRestoringSession(false);
  }, []);

  const getSessionCredentials = useCallback(() => sessionRef.current, []);

  const clearVisibleContent = useCallback(() => {
    revokeAllMediaUrls();
    setMessages([]);
    setReplyTarget(null);
    setStrokes([]);
    setLiveStrokes([]);
    canvasPhotoIdRef.current = null;
    setCanvasPhotoState(null);
    setCanvasPhotoBusy(false);
    setWatchPlayback(null);
    setWatchOpen(false);
    setWatchInvite(false);
    watchJoinedRef.current = false;
    seenAsyncIdsRef.current.clear();
    viewedPeerMessagesRef.current.clear();
  }, [revokeAllMediaUrls]);

  const ackViewedPeerMessages = useCallback(
    (options?: { force?: boolean; keepalive?: boolean }) => {
      const creds = sessionRef.current;
      if (!creds || viewedPeerMessagesRef.current.size === 0) return;

      const ids = collectAckableMessageIds(
        viewedPeerMessagesRef.current,
        Date.now(),
        { force: options?.force ?? false },
      );
      if (ids.length === 0) return;

      // Remove synchronously before awaiting so rapid hide/pagehide/lock events
      // never double-send the same ACK batch.
      for (const id of ids) {
        viewedPeerMessagesRef.current.delete(id);
      }

      void ackEncryptedMessages(
        {
          roomLocator: creds.roomLocator,
          admissionVerifier: creds.admissionVerifier,
          participantId: creds.participantId,
          deviceToken: creds.deviceToken,
        },
        ids,
        { keepalive: options?.keepalive ?? true },
      ).catch(() => undefined);
    },
    [],
  );

  const revokeEvictedMedia = useCallback(
    (prev: ChatMessage[], next: ChatMessage[]) => {
      if (prev === next) return;
      const retainedPhotoIds = new Set<string>();
      for (const m of next) {
        if (m.photo?.id) retainedPhotoIds.add(m.photo.id);
      }
      for (const m of prev) {
        const photoId = m.photo?.id;
        if (!photoId || retainedPhotoIds.has(photoId)) continue;
        const url = mediaUrlCacheRef.current.get(photoId);
        if (url) {
          mediaUrlCacheRef.current.delete(photoId);
          try {
            URL.revokeObjectURL(url);
          } catch {
            /* ignore */
          }
        }
      }
    },
    [],
  );

  const appendMessage = useCallback(
    (msg: ChatMessage) => {
      setMessages((prev) => {
        const next = mergeMessages(prev, [msg]);
        revokeEvictedMedia(prev, next);
        return next;
      });
    },
    [revokeEvictedMedia],
  );

  const buildInitialChatPhoto = useCallback((wire: WirePhotoMeta): ChatPhoto => {
    const cached = mediaUrlCacheRef.current.get(wire.id);
    return {
      id: wire.id,
      mime: wire.mime,
      width: wire.width,
      height: wire.height,
      size: wire.size,
      status: cached ? "ready" : "loading",
      ...(cached ? { objectUrl: cached } : {}),
    };
  }, []);

  const updatePhotoState = useCallback(
    (mediaId: string, patch: Partial<Pick<ChatPhoto, "status" | "objectUrl">>) => {
      setMessages((prev) => {
        let changed = false;
        const next = prev.map((m) => {
          if (m.photo?.id !== mediaId) return m;
          changed = true;
          return {
            ...m,
            photo: {
              ...m.photo,
              ...patch,
            },
          };
        });
        return changed ? next : prev;
      });
    },
    [],
  );

  const loadPhotoForMessage = useCallback(
    async (wire: WirePhotoMeta) => {
      const creds = sessionRef.current;
      if (!creds) return;

      const cached = mediaUrlCacheRef.current.get(wire.id);
      if (cached) {
        updatePhotoState(wire.id, { status: "ready", objectUrl: cached });
        return;
      }

      if (mediaInFlightRef.current.has(wire.id)) return;
      mediaInFlightRef.current.add(wire.id);
      const epoch = mediaEpochRef.current;

      try {
        const result = await downloadEncryptedMedia(
          {
            roomLocator: creds.roomLocator,
            admissionVerifier: creds.admissionVerifier,
            participantId: creds.participantId,
            deviceToken: creds.deviceToken,
          },
          wire.id,
        );

        if (mediaEpochRef.current !== epoch || !unlockedRef.current || !sessionRef.current) {
          return;
        }

        if (!result.ok) {
          updatePhotoState(wire.id, { status: result.notFound ? "expired" : "error" });
          return;
        }

        const blob = await decryptPhotoBytes(result.data, wire.key, wire.iv, wire.mime);
        const objectUrl = URL.createObjectURL(blob);

        if (mediaEpochRef.current !== epoch || !unlockedRef.current || !sessionRef.current) {
          URL.revokeObjectURL(objectUrl);
          return;
        }

        const existingUrl = mediaUrlCacheRef.current.get(wire.id);
        if (existingUrl) {
          URL.revokeObjectURL(objectUrl);
          updatePhotoState(wire.id, { status: "ready", objectUrl: existingUrl });
          return;
        }

        mediaUrlCacheRef.current.set(wire.id, objectUrl);
        updatePhotoState(wire.id, { status: "ready", objectUrl });
      } catch {
        if (mediaEpochRef.current === epoch) {
          updatePhotoState(wire.id, { status: "error" });
        }
      } finally {
        mediaInFlightRef.current.delete(wire.id);
      }
    },
    [updatePhotoState],
  );

  const loadCanvasPhoto = useCallback(async (wire: WirePhotoMeta) => {
    const creds = sessionRef.current;
    if (!creds) return;
    canvasPhotoIdRef.current = wire.id;

    const cached = mediaUrlCacheRef.current.get(wire.id);
    if (cached) {
      setCanvasPhotoState({
        id: wire.id,
        mime: wire.mime,
        width: wire.width,
        height: wire.height,
        size: wire.size,
        status: "ready",
        objectUrl: cached,
      });
      return;
    }

    setCanvasPhotoState({
      id: wire.id,
      mime: wire.mime,
      width: wire.width,
      height: wire.height,
      size: wire.size,
      status: "loading",
    });

    const epoch = mediaEpochRef.current;
    try {
      const result = await downloadEncryptedMedia(
        {
          roomLocator: creds.roomLocator,
          admissionVerifier: creds.admissionVerifier,
          participantId: creds.participantId,
          deviceToken: creds.deviceToken,
        },
        wire.id,
      );
      if (
        mediaEpochRef.current !== epoch ||
        !unlockedRef.current ||
        canvasPhotoIdRef.current !== wire.id
      ) {
        return;
      }
      if (!result.ok) {
        setCanvasPhotoState((prev) =>
          prev?.id === wire.id
            ? { ...prev, status: result.notFound ? "expired" : "error" }
            : prev,
        );
        return;
      }
      const blob = await decryptPhotoBytes(result.data, wire.key, wire.iv, wire.mime);
      const objectUrl = URL.createObjectURL(blob);
      if (
        mediaEpochRef.current !== epoch ||
        !unlockedRef.current ||
        canvasPhotoIdRef.current !== wire.id
      ) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      mediaUrlCacheRef.current.set(wire.id, objectUrl);
      setCanvasPhotoState({
        id: wire.id,
        mime: wire.mime,
        width: wire.width,
        height: wire.height,
        size: wire.size,
        status: "ready",
        objectUrl,
      });
    } catch {
      if (canvasPhotoIdRef.current === wire.id) {
        setCanvasPhotoState((prev) =>
          prev?.id === wire.id ? { ...prev, status: "error" } : prev,
        );
      }
    }
  }, []);

  const pullAsyncMessages = useCallback(async () => {
    const creds = sessionRef.current;
    if (!creds) return;
    if (
      !canViewMessages({
        unlocked: unlockedRef.current,
        visibilityState: getVisibilityState(),
        chatVisible: chatVisibleRef.current,
      })
    ) {
      return;
    }

    try {
      const { messages: pending } = await listEncryptedMessages({
        roomLocator: creds.roomLocator,
        admissionVerifier: creds.admissionVerifier,
        participantId: creds.participantId,
        deviceToken: creds.deviceToken,
      });

      // Re-verify lock & visibility after network round-trip so messages are
      // never marked viewed or rendered into a backgrounded/locked screen.
      if (
        !sessionRef.current ||
        sessionRef.current.roomLocator !== creds.roomLocator ||
        !canViewMessages({
          unlocked: unlockedRef.current,
          visibilityState: getVisibilityState(),
          chatVisible: chatVisibleRef.current,
        })
      ) {
        return;
      }

      const decoded: ChatMessage[] = [];
      const photosToLoad: WirePhotoMeta[] = [];

      for (const item of pending) {
        if (seenAsyncIdsRef.current.has(item.id)) continue;
        const payload = await decryptAsyncMessagePayload(
          creds.contentEncryptionKey,
          { iv: item.iv, ciphertext: item.ciphertext },
          creds.roomLocator,
          item.id,
          item.senderParticipantId,
        );
        if (!payload || !isValidReceivedMessage(payload.text, Boolean(payload.photo))) continue;

        if (
          !canViewMessages({
            unlocked: unlockedRef.current,
            visibilityState: getVisibilityState(),
            chatVisible: chatVisibleRef.current,
          })
        ) {
          return;
        }

        seenAsyncIdsRef.current.add(item.id);
        const isOwn = item.senderParticipantId === creds.participantId;
        const photo = payload.photo ? buildInitialChatPhoto(payload.photo) : undefined;
        if (payload.photo && photo?.status === "loading") {
          photosToLoad.push(payload.photo);
        }

        decoded.push({
          id: item.id,
          text: payload.text,
          isOwn,
          sentAt: item.createdAt,
          ...(payload.replyTo
            ? { replyTo: resolveReplyReference(payload.replyTo, isOwn) }
            : {}),
          ...(photo ? { photo } : {}),
          ...(payload.linkPreview ? { linkPreview: payload.linkPreview } : {}),
        });
        // Only record peer messages as viewed; ACK happens after genuine
        // viewing (on reply, leave, or lock/hide after dwell time), NEVER
        // immediately on fetch.
        if (!isOwn) {
          recordViewedPeerMessage(viewedPeerMessagesRef.current, item.id, Date.now());
        }
      }

      if (decoded.length > 0) {
        setMessages((prev) => {
          const next = mergeMessages(prev, decoded);
          revokeEvictedMedia(prev, next);
          return next;
        });
      }
      for (const meta of photosToLoad) {
        void loadPhotoForMessage(meta);
      }
    } catch {
      /* ignore transient pull errors while unlocked */
    }
  }, [buildInitialChatPhoto, loadPhotoForMessage, revokeEvictedMedia]);

  const setChatVisible = useCallback(
    (visible: boolean) => {
      chatVisibleRef.current = visible;
      if (
        visible &&
        canViewMessages({
          unlocked: unlockedRef.current,
          visibilityState: getVisibilityState(),
          chatVisible: true,
        })
      ) {
        const now = Date.now();
        for (const msg of messagesRef.current) {
          if (!msg.isOwn) {
            recordViewedPeerMessage(viewedPeerMessagesRef.current, msg.id, now);
          }
        }
        void pullAsyncMessages();
      }
    },
    [pullAsyncMessages],
  );

  // Synchronously flush keepalive ACKs on visibility hidden / pagehide before
  // mobile OS freezes or discards the tab, and refresh when returning online.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        ackViewedPeerMessages({ force: false, keepalive: true });
      } else if (
        document.visibilityState === "visible" &&
        unlockedRef.current &&
        sessionRef.current
      ) {
        if (clientRef.current && !clientRef.current.isActive()) {
          clientRef.current.connect();
        }
        void pullAsyncMessages();
      }
    };

    const handlePageHide = () => {
      ackViewedPeerMessages({ force: false, keepalive: true });
    };

    const handleOnline = () => {
      if (!unlockedRef.current || !sessionRef.current) return;
      if (clientRef.current && !clientRef.current.isActive()) {
        clientRef.current.connect();
      }
      void pullAsyncMessages();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("online", handleOnline);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("online", handleOnline);
    };
  }, [ackViewedPeerMessages, pullAsyncMessages]);

  useEffect(() => {
    if (!unlocked) {
      ackViewedPeerMessages({ force: false, keepalive: true });
      setInviteCode(null);
      clearVisibleContent();
      // Always pause WS (including any pending reconnect timer) on lock so the
      // peer sees us go offline and nothing reconnects in the background.
      if (clientRef.current) {
        const wasActive = clientRef.current.isActive();
        clientRef.current.pause();
        if (wasActive) {
          setConnectionState("waiting");
        }
      }
      return;
    }

    if (decoyMode) {
      setInviteCode(null);
      clearVisibleContent();
      if (clientRef.current) {
        clientRef.current.pause();
      }
      setRestoringSession(false);
      return;
    }

    const creds = sessionRef.current;
    if (creds) {
      try {
        if (!canvasPhotoWireRef.current) {
          const storedWire = sessionStorage.getItem(`wisp_canvas_wire_${creds.roomLocator}`);
          if (storedWire) {
            const parsed = JSON.parse(storedWire) as unknown;
            if (isValidWirePhotoMeta(parsed)) {
              canvasPhotoWireRef.current = parsed;
              canvasClearedRef.current = false;
            }
          }
        }
        if (canvasPhotoWireRef.current) {
          void loadCanvasPhoto(canvasPhotoWireRef.current);
        }
        if (!watchClosedRef.current && !watchPlaybackRef.current) {
          const storedWatch = sessionStorage.getItem(`wisp_watch_playback_${creds.roomLocator}`);
          if (storedWatch) {
            const parsed = JSON.parse(storedWatch) as WatchPlayback;
            if (isValidWatchPlayback(parsed)) {
              setWatchPlayback({ ...parsed, updatedAt: Date.now() });
              setWatchInvite(true);
            }
          }
        }
      } catch {
        /* ignore corrupt session cache */
      }
    }

    if (sessionRef.current && clientRef.current && !clientRef.current.isActive()) {
      clientRef.current.connect();
    }

    const inRoom =
      sessionRef.current !== null &&
      connectionState !== "idle" &&
      connectionState !== "closed";

    if (inRoom) {
      void pullAsyncMessages();
      const timer = setInterval(() => void pullAsyncMessages(), 4000);
      return () => clearInterval(timer);
    }
  }, [unlocked, decoyMode, connectionState, pullAsyncMessages, ackViewedPeerMessages, clearVisibleContent, loadCanvasPhoto]);

  useEffect(() => {
    const requestSessionSync = () => {
      if (!unlockedRef.current || decoyModeRef.current || getVisibilityState() !== "visible") return;
      if (!clientRef.current?.isActive()) return;
      void clientRef.current.sendEncryptedEvent({ type: "watch-sync-request" });
      void clientRef.current.sendEncryptedEvent({ type: "canvas-sync-request" });
    };
    document.addEventListener("visibilitychange", requestSessionSync);
    return () => document.removeEventListener("visibilitychange", requestSessionSync);
  }, []);

  const handleRoomEvent = useCallback(
    (event: import("@/types/protocol").RoomEvent, peerSessionId: string) => {
      if (!unlockedRef.current) return;
      const visible = getVisibilityState() === "visible";
      const sessionEvent =
        event.type === "canvas-photo" ||
        event.type === "canvas-photo-clear" ||
        event.type === "canvas-sync-request" ||
        event.type === "canvas-sync" ||
        event.type === "watch-open" ||
        event.type === "watch-control" ||
        event.type === "watch-close" ||
        event.type === "watch-sync-request" ||
        event.type === "watch-sync" ||
        event.type === "stroke" ||
        event.type === "stroke-preview" ||
        event.type === "undo";
      if (!visible && !sessionEvent) return;
      switch (event.type) {
        case "message": {
          if (event.replyTo !== undefined && !isValidWireReplyReference(event.replyTo)) return;
          if (event.photo !== undefined && !isValidWirePhotoMeta(event.photo)) return;
          if (event.linkPreview !== undefined && !isValidWireLinkPreview(event.linkPreview)) {
            return;
          }
          if (!isValidReceivedMessage(event.text, Boolean(event.photo))) return;

          seenAsyncIdsRef.current.add(event.id);
          const photo = event.photo ? buildInitialChatPhoto(event.photo) : undefined;
          appendMessage({
            id: event.id,
            text: event.text,
            isOwn: false,
            sentAt: Date.now(),
            ...(event.replyTo
              ? { replyTo: resolveReplyReference(event.replyTo, false) }
              : {}),
            ...(photo ? { photo } : {}),
            ...(event.linkPreview ? { linkPreview: event.linkPreview } : {}),
          });
          if (event.photo && photo?.status === "loading") {
            void loadPhotoForMessage(event.photo);
          }
          if (chatVisibleRef.current) {
            recordViewedPeerMessage(viewedPeerMessagesRef.current, event.id, Date.now());
          }
          break;
        }
        case "stroke-preview":
          if (!isValidReceivedStroke(event.stroke)) return;
          if (event.stroke.senderSessionId === peerSessionId) {
            setLiveStrokes((prev) => {
              const filtered = prev.filter((s) => s.id !== event.stroke.id);
              return [...filtered, event.stroke];
            });
          }
          break;
        case "stroke":
          if (!isValidReceivedStroke(event.stroke)) return;
          if (event.stroke.senderSessionId === peerSessionId) {
            setLiveStrokes((prev) => prev.filter((s) => s.id !== event.stroke.id));
            setStrokes((prev) => [...prev, event.stroke].slice(-MAX_STROKES));
          }
          break;
        case "undo":
          if (typeof event.strokeId !== "string" || !event.strokeId) return;
          setStrokes((prev) => prev.filter((s) => s.id !== event.strokeId));
          setLiveStrokes((prev) => prev.filter((s) => s.id !== event.strokeId));
          break;
        case "canvas-photo": {
          if (!isValidWirePhotoMeta(event.photo) || !isValidRevision(event.revision)) return;
          if (event.revision < canvasRevisionRef.current) return;
          canvasRevisionRef.current = event.revision;
          const credsForRev = sessionRef.current;
          if (credsForRev) {
            try {
              sessionStorage.setItem(
                `wisp_canvas_rev_${credsForRev.roomLocator}`,
                String(event.revision),
              );
              sessionStorage.setItem(`wisp_canvas_cleared_${credsForRev.roomLocator}`, "0");
              sessionStorage.setItem(
                `wisp_canvas_wire_${credsForRev.roomLocator}`,
                JSON.stringify(event.photo),
              );
            } catch {
              /* ignore */
            }
          }
          const uploadedId = uploadedCanvasMediaIdRef.current;
          const creds = sessionRef.current;
          if (creds && uploadedId && uploadedId !== event.photo.id) {
            uploadedCanvasMediaIdRef.current = null;
            void deleteEncryptedMedia(
              {
                roomLocator: creds.roomLocator,
                admissionVerifier: creds.admissionVerifier,
                participantId: creds.participantId,
                deviceToken: creds.deviceToken,
              },
              uploadedId,
            );
          }
          canvasPhotoWireRef.current = event.photo;
          canvasClearedRef.current = false;
          void loadCanvasPhoto(event.photo);
          break;
        }
        case "canvas-photo-clear": {
          if (!isValidRevision(event.revision)) return;
          if (event.revision < canvasRevisionRef.current) return;
          canvasRevisionRef.current = event.revision;
          const credsForRev = sessionRef.current;
          if (credsForRev) {
            try {
              sessionStorage.setItem(
                `wisp_canvas_rev_${credsForRev.roomLocator}`,
                String(event.revision),
              );
              sessionStorage.removeItem(`wisp_canvas_media_${credsForRev.roomLocator}`);
              sessionStorage.removeItem(`wisp_canvas_wire_${credsForRev.roomLocator}`);
              sessionStorage.setItem(`wisp_canvas_cleared_${credsForRev.roomLocator}`, "1");
            } catch {
              /* ignore */
            }
          }
          const uploadedId = uploadedCanvasMediaIdRef.current;
          const creds = sessionRef.current;
          canvasPhotoIdRef.current = null;
          canvasPhotoWireRef.current = null;
          canvasClearedRef.current = true;
          uploadedCanvasMediaIdRef.current = null;
          setCanvasPhotoState(null);
          if (creds && uploadedId) {
            void deleteEncryptedMedia(
              {
                roomLocator: creds.roomLocator,
                admissionVerifier: creds.admissionVerifier,
                participantId: creds.participantId,
                deviceToken: creds.deviceToken,
              },
              uploadedId,
            );
          }
          break;
        }
        case "canvas-sync-request":
          if (!canvasPhotoWireRef.current && !canvasClearedRef.current) break;
          void clientRef.current?.sendEncryptedEvent({
            type: "canvas-sync",
            photo: canvasPhotoWireRef.current,
            revision: canvasRevisionRef.current,
          });
          break;
        case "canvas-sync": {
          if (!isValidRevision(event.revision)) return;
          if (event.revision < canvasRevisionRef.current) {
            if (!canvasPhotoWireRef.current && !canvasClearedRef.current) break;
            void clientRef.current?.sendEncryptedEvent({
              type: "canvas-sync",
              photo: canvasPhotoWireRef.current,
              revision: canvasRevisionRef.current,
            });
            break;
          }
          canvasRevisionRef.current = event.revision;
          if (event.photo === null) {
            const uploadedId = uploadedCanvasMediaIdRef.current;
            const creds = sessionRef.current;
            canvasPhotoIdRef.current = null;
            canvasPhotoWireRef.current = null;
            canvasClearedRef.current = true;
            uploadedCanvasMediaIdRef.current = null;
            setCanvasPhotoState(null);
            if (creds) {
              try {
                sessionStorage.removeItem(`wisp_canvas_media_${creds.roomLocator}`);
                sessionStorage.removeItem(`wisp_canvas_wire_${creds.roomLocator}`);
                sessionStorage.setItem(`wisp_canvas_rev_${creds.roomLocator}`, String(event.revision));
                sessionStorage.setItem(`wisp_canvas_cleared_${creds.roomLocator}`, "1");
              } catch {
                /* ignore */
              }
            }
            if (creds && uploadedId) {
              void deleteEncryptedMedia(
                {
                  roomLocator: creds.roomLocator,
                  admissionVerifier: creds.admissionVerifier,
                  participantId: creds.participantId,
                  deviceToken: creds.deviceToken,
                },
                uploadedId,
              );
            }
            break;
          }
          if (!isValidWirePhotoMeta(event.photo)) return;
          const uploadedId = uploadedCanvasMediaIdRef.current;
          const creds = sessionRef.current;
          if (creds && uploadedId && uploadedId !== event.photo.id) {
            uploadedCanvasMediaIdRef.current = null;
            try {
              sessionStorage.removeItem(`wisp_canvas_media_${creds.roomLocator}`);
            } catch {
              /* ignore */
            }
            void deleteEncryptedMedia(
              {
                roomLocator: creds.roomLocator,
                admissionVerifier: creds.admissionVerifier,
                participantId: creds.participantId,
                deviceToken: creds.deviceToken,
              },
              uploadedId,
            );
          }
          canvasPhotoWireRef.current = event.photo;
          canvasClearedRef.current = false;
          if (creds) {
            try {
              sessionStorage.setItem(`wisp_canvas_wire_${creds.roomLocator}`, JSON.stringify(event.photo));
              sessionStorage.setItem(`wisp_canvas_cleared_${creds.roomLocator}`, "0");
              sessionStorage.setItem(`wisp_canvas_rev_${creds.roomLocator}`, String(event.revision));
            } catch {
              /* ignore */
            }
          }
          void loadCanvasPhoto(event.photo);
          break;
        }
        case "watch-open":
          if (!isValidYoutubeVideoId(event.videoId) || !isValidRevision(event.epoch)) return;
          if (event.epoch < watchEpochRef.current) return;
          watchEpochRef.current = event.epoch;
          const opened: WatchPlayback = {
            videoId: event.videoId,
            playing: false,
            currentTime: 0,
            updatedAt: Date.now(),
          };
          setWatchPlayback(opened);
          const creds = sessionRef.current;
          if (creds) {
            try {
              sessionStorage.setItem(`wisp_watch_playback_${creds.roomLocator}`, JSON.stringify(opened));
              sessionStorage.setItem(`wisp_watch_epoch_${creds.roomLocator}`, String(event.epoch));
              sessionStorage.setItem(`wisp_watch_closed_${creds.roomLocator}`, "0");
            } catch {
              /* ignore */
            }
          }
          if (!watchJoinedRef.current) setWatchInvite(true);
          watchClosedRef.current = false;
          break;
        case "watch-control":
          if (watchClosedRef.current) return;
          if (!isValidWatchPlayback(event)) return;
          const controlled: WatchPlayback = {
            videoId: event.videoId,
            playing: event.playing,
            currentTime: event.currentTime,
            updatedAt: Date.now(),
          };
          setWatchPlayback(controlled);
          const controlCreds = sessionRef.current;
          if (controlCreds) {
            try {
              sessionStorage.setItem(
                `wisp_watch_playback_${controlCreds.roomLocator}`,
                JSON.stringify(controlled),
              );
            } catch {
              /* ignore */
            }
          }
          if (!watchJoinedRef.current) setWatchInvite(true);
          watchClosedRef.current = false;
          break;
        case "watch-close":
          if (!isValidRevision(event.epoch)) return;
          if (event.epoch < watchEpochRef.current) return;
          watchEpochRef.current = event.epoch;
          setWatchPlayback(null);
          setWatchOpen(false);
          setWatchInvite(false);
          watchJoinedRef.current = false;
          watchClosedRef.current = true;
          const closeCreds = sessionRef.current;
          if (closeCreds) {
            try {
              sessionStorage.setItem(`wisp_watch_epoch_${closeCreds.roomLocator}`, String(event.epoch));
              sessionStorage.setItem(`wisp_watch_closed_${closeCreds.roomLocator}`, "1");
              sessionStorage.removeItem(`wisp_watch_playback_${closeCreds.roomLocator}`);
            } catch {
              /* ignore */
            }
          }
          break;
        case "watch-sync-request": {
          const current = watchPlaybackRef.current;
          const elapsed =
            current?.playing === true
              ? Math.max(0, (Date.now() - current.updatedAt) / 1000)
              : 0;
          void clientRef.current?.sendEncryptedEvent({
            type: "watch-sync",
            videoId: current?.videoId ?? null,
            playing: current?.playing ?? false,
            currentTime: (current?.currentTime ?? 0) + elapsed,
            updatedAt: Date.now(),
            closed: watchClosedRef.current && !current,
            epoch: watchEpochRef.current,
          });
          break;
        }
        case "watch-sync":
          if (!isValidRevision(event.epoch)) return;
          if (event.epoch < watchEpochRef.current) return;
          watchEpochRef.current = Math.max(watchEpochRef.current, event.epoch);
          if (event.closed === true) {
            setWatchPlayback(null);
            setWatchOpen(false);
            setWatchInvite(false);
            watchJoinedRef.current = false;
            watchClosedRef.current = true;
            const closedCreds = sessionRef.current;
            if (closedCreds) {
              try {
                sessionStorage.setItem(`wisp_watch_epoch_${closedCreds.roomLocator}`, String(event.epoch));
                sessionStorage.setItem(`wisp_watch_closed_${closedCreds.roomLocator}`, "1");
                sessionStorage.removeItem(`wisp_watch_playback_${closedCreds.roomLocator}`);
              } catch {
                /* ignore */
              }
            }
            break;
          }
          if (event.videoId === null) break;
          if (!isValidWatchPlayback(event)) return;
          watchClosedRef.current = false;
          const synced: WatchPlayback = {
            videoId: event.videoId,
            playing: event.playing,
            currentTime: event.currentTime,
            updatedAt: Date.now(),
          };
          setWatchPlayback(synced);
          const syncCreds = sessionRef.current;
          if (syncCreds) {
            try {
              sessionStorage.setItem(
                `wisp_watch_playback_${syncCreds.roomLocator}`,
                JSON.stringify(synced),
              );
              sessionStorage.setItem(`wisp_watch_closed_${syncCreds.roomLocator}`, "0");
              sessionStorage.setItem(`wisp_watch_epoch_${syncCreds.roomLocator}`, String(event.epoch));
            } catch {
              /* ignore */
            }
          }
          if (!watchJoinedRef.current) setWatchInvite(true);
          break;
      }
    },
    [appendMessage, buildInitialChatPhoto, loadCanvasPhoto, loadPhotoForMessage],
  );

  const enterRoom = useCallback(async () => {
    if (decoyModeRef.current) return;
    const creds = sessionRef.current;
    if (!creds) {
      setError("セッションがありません。もう一度入り直してください。");
      return;
    }

    if (clientRef.current) {
      clientRef.current.disconnect(true);
      clientRef.current = null;
    }

    fatalAuthErrorRef.current = false;
    setError(null);
    clearVisibleContent();
    canvasPhotoWireRef.current = null;
    canvasRevisionRef.current = 0;
    canvasClearedRef.current = true;
    watchEpochRef.current = 0;
    watchClosedRef.current = false;
    try {
      const storedMedia = sessionStorage.getItem(`wisp_canvas_media_${creds.roomLocator}`);
      uploadedCanvasMediaIdRef.current = storedMedia;
      const storedRev = Number(sessionStorage.getItem(`wisp_canvas_rev_${creds.roomLocator}`));
      canvasRevisionRef.current = Number.isInteger(storedRev) && storedRev >= 0 ? storedRev : 0;
      const storedCleared = sessionStorage.getItem(`wisp_canvas_cleared_${creds.roomLocator}`);
      canvasClearedRef.current =
        storedCleared === "1" || (storedCleared !== "0" && canvasRevisionRef.current === 0);
      const storedEpoch = Number(sessionStorage.getItem(`wisp_watch_epoch_${creds.roomLocator}`));
      watchEpochRef.current = Number.isInteger(storedEpoch) && storedEpoch >= 0 ? storedEpoch : 0;
      watchClosedRef.current = sessionStorage.getItem(`wisp_watch_closed_${creds.roomLocator}`) === "1";
      const storedWire = sessionStorage.getItem(`wisp_canvas_wire_${creds.roomLocator}`);
      if (storedWire) {
        const parsed = JSON.parse(storedWire) as unknown;
        if (isValidWirePhotoMeta(parsed)) {
          canvasPhotoWireRef.current = parsed;
          canvasClearedRef.current = false;
        }
      }
      if (!watchClosedRef.current) {
        const storedWatch = sessionStorage.getItem(`wisp_watch_playback_${creds.roomLocator}`);
        if (storedWatch) {
          const parsed = JSON.parse(storedWatch) as WatchPlayback;
          if (isValidWatchPlayback(parsed)) {
            setWatchPlayback({
              ...parsed,
              updatedAt: Date.now(),
            });
            setWatchInvite(true);
          }
        }
      }
    } catch {
      uploadedCanvasMediaIdRef.current = null;
    }
    if (canvasPhotoWireRef.current) {
      void loadCanvasPhoto(canvasPhotoWireRef.current);
    }
    ownStrokeIdsRef.current = [];
    setConnectionState("connecting");

    // Persist active room session (including non-extractable CryptoKey) in
    // IndexedDB so Android screen-off / process reloads resume without asking
    // for the passphrase again. Cleared explicitly in leaveRoom().
    void saveActiveSession(creds);

    try {
      const pairCreds = {
        roomLocator: creds.roomLocator,
        admissionVerifier: creds.admissionVerifier,
        participantId: creds.participantId,
        deviceToken: creds.deviceToken,
      };

      const pushSub = await ensurePushSubscription();
      if (pushSub) {
        await registerPushSubscription(pairCreds, pushSub).catch(() => undefined);
      }

      try {
        const status = await getPairingStatus(pairCreds);
        if (status.complete) {
          setInviteCode(null);
          await markRoomPaired(creds.roomLocator);
        } else {
          const session = await createPairingSession(pairCreds, pushSub ?? null);
          setInviteCode(session.complete ? null : session.sessionToken);
          if (session.complete) {
            await markRoomPaired(creds.roomLocator);
          }
        }
      } catch {
        setInviteCode(null);
      }

      const client = new RoomClient({
        roomLocator: creds.roomLocator,
        admissionVerifier: creds.admissionVerifier,
        participantId: creds.participantId,
        deviceToken: creds.deviceToken,
        contentEncryptionKey: creds.contentEncryptionKey,
        wsUrl: getWsUrl(),
        callbacks: {
          onStateChange: (state) => {
            if (state === "closed" && fatalAuthErrorRef.current) {
              fatalAuthErrorRef.current = false;
              setConnectionState("idle");
              navigate("/", { replace: true });
              return;
            }
            setConnectionState(state);
            setSessionId(client.getSessionId());
            if (state === "connected") {
              void client.sendEncryptedEvent({ type: "watch-sync-request" });
              void client.sendEncryptedEvent({ type: "canvas-sync-request" });
            }
            if (
              state === "connecting" ||
              state === "waiting" ||
              state === "verifying" ||
              state === "connected" ||
              state === "peer-disconnected" ||
              state === "reconnecting"
            ) {
              navigate("/room", { replace: true });
            } else if (state === "closed") {
              navigate("/closed", { replace: true });
            }
          },
          onRoomEvent: handleRoomEvent,
          onError: (msg, code) => {
            setError(msg);
            if (code === "admission_failed" || code === "handshake_failed") {
              fatalAuthErrorRef.current = true;
              sessionRef.current = null;
              void clearActiveSession();
            }
          },
        },
      });

      clientRef.current = client;
      client.connect();
    } catch {
      setError("接続できませんでした。もう一度お試しください。");
      setConnectionState("idle");
    }
  }, [handleRoomEvent, navigate, clearVisibleContent]);

  // Restore active room session from IndexedDB after unlock when Android /
  // browser reloaded or discarded the backgrounded tab.
  useEffect(() => {
    if (!unlocked || decoyMode) {
      if (decoyMode) setRestoringSession(false);
      return;
    }

    if (restoreAttemptedRef.current) {
      setRestoringSession(false);
      return;
    }

    if (
      location.pathname.startsWith("/pair") ||
      location.pathname === "/closed" ||
      sessionRef.current !== null
    ) {
      restoreAttemptedRef.current = true;
      setRestoringSession(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const saved = await loadActiveSession();
        if (cancelled) return;
        restoreAttemptedRef.current = true;
        if (saved && !sessionRef.current) {
          sessionRef.current = saved;
          await enterRoom();
        }
      } finally {
        if (!cancelled) {
          setRestoringSession(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [unlocked, decoyMode, location.pathname, enterRoom]);

  useEffect(() => {
    if (!inviteCode) return;
    const creds = sessionRef.current;
    if (!creds) return;

    let cancelled = false;
    const check = async () => {
      try {
        const status = await getPairingStatus({
          roomLocator: creds.roomLocator,
          admissionVerifier: creds.admissionVerifier,
          participantId: creds.participantId,
          deviceToken: creds.deviceToken,
        });
        if (!cancelled && status.complete) {
          setInviteCode(null);
          await markRoomPaired(creds.roomLocator);
        }
      } catch {
        /* ignore transient poll error */
      }
    };

    void check();
    const timer = setInterval(() => void check(), 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [inviteCode, connectionState]);

  const leaveRoom = useCallback(() => {
    const creds = sessionRef.current;
    const uploadedId = uploadedCanvasMediaIdRef.current;
    ackViewedPeerMessages({ force: true, keepalive: true });
    if (creds && uploadedId) {
      void deleteEncryptedMedia(
        {
          roomLocator: creds.roomLocator,
          admissionVerifier: creds.admissionVerifier,
          participantId: creds.participantId,
          deviceToken: creds.deviceToken,
        },
        uploadedId,
      );
    }
    uploadedCanvasMediaIdRef.current = null;
    canvasPhotoWireRef.current = null;
    canvasRevisionRef.current = 0;
    watchEpochRef.current = 0;
    watchClosedRef.current = false;
    if (creds) {
      try {
        sessionStorage.removeItem(`wisp_canvas_media_${creds.roomLocator}`);
        sessionStorage.removeItem(`wisp_canvas_rev_${creds.roomLocator}`);
        sessionStorage.removeItem(`wisp_canvas_cleared_${creds.roomLocator}`);
        sessionStorage.removeItem(`wisp_canvas_wire_${creds.roomLocator}`);
        sessionStorage.removeItem(`wisp_watch_playback_${creds.roomLocator}`);
        sessionStorage.removeItem(`wisp_watch_epoch_${creds.roomLocator}`);
        sessionStorage.removeItem(`wisp_watch_closed_${creds.roomLocator}`);
      } catch {
        /* ignore */
      }
    }
    void clearActiveSession();
    restoreAttemptedRef.current = true;
    setRestoringSession(false);
    clientRef.current?.disconnect(true);
    clientRef.current = null;
    sessionRef.current = null;
    setInviteCode(null);
    clearVisibleContent();
    ownStrokeIdsRef.current = [];
    setConnectionState("closed");
    navigate("/closed", { replace: true });
  }, [navigate, ackViewedPeerMessages, clearVisibleContent]);

  const sendMessage = useCallback(
    async (text: string, options?: SendMessageOptions): Promise<boolean> => {
      const creds = sessionRef.current;
      if (!creds || !unlockedRef.current) return false;

      const epoch = mediaEpochRef.current;
      const isSessionStillActive = () =>
        mediaEpochRef.current === epoch &&
        unlockedRef.current &&
        sessionRef.current?.roomLocator === creds.roomLocator;

      const pairCreds = {
        roomLocator: creds.roomLocator,
        admissionVerifier: creds.admissionVerifier,
        participantId: creds.participantId,
        deviceToken: creds.deviceToken,
      };

      const photoFile = options?.photoFile ?? null;
      const targetReply = options?.replyTo ?? null;
      const wireReply = targetReply ? buildWireReplyReference(targetReply) : undefined;

      let wirePhoto: WirePhotoMeta | undefined;
      let localPreviewUrl: string | undefined;

      if (photoFile) {
        try {
          const prepared = await preparePhotoForUpload(photoFile);
          localPreviewUrl = prepared.previewUrl;
          if (!isSessionStillActive()) {
            URL.revokeObjectURL(localPreviewUrl);
            return false;
          }
          const rawBytes = await prepared.blob.arrayBuffer();
          const encryptedPhoto = await encryptPhotoBytes(rawBytes);
          const upload = await uploadEncryptedMedia(pairCreds, encryptedPhoto.ciphertext);

          if (!upload.ok) {
            URL.revokeObjectURL(prepared.previewUrl);
            if (!isSessionStillActive()) {
              return false;
            }
            if (upload.status === 413 || upload.error.includes("too large")) {
              setError("写真のサイズが大きすぎます。別の写真をお試しください");
            } else if (upload.error.includes("Media storage full")) {
              setError("未読の写真が上限に達しました。相手が確認するまでお待ちください");
            } else if (upload.error.includes("Pair not complete")) {
              setError("相手が参加するまで写真は送れません");
            } else if (upload.error.includes("Daily quota exceeded")) {
              setError("写真の送信が今日の上限に達しました。明日以降にもう一度お試しください");
            } else if (upload.error.includes("Device not paired")) {
              setError("この端末のペアリングが確認できませんでした");
            } else if (upload.status === 429 || upload.error.includes("Rate limited")) {
              setError("送信が多すぎます。少し待ってからお試しください");
            } else {
              setError("写真を送信できませんでした。通信環境を確認してもう一度お試しください");
            }
            return false;
          }

          if (!isSessionStillActive()) {
            URL.revokeObjectURL(prepared.previewUrl);
            return false;
          }

          wirePhoto = {
            id: upload.mediaId,
            key: encryptedPhoto.keyB64,
            iv: encryptedPhoto.ivB64,
            mime: prepared.mime,
            width: prepared.width,
            height: prepared.height,
            size: upload.size,
          };
        } catch (err) {
          if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
          if (!isSessionStillActive()) return false;
          setError(
            err instanceof Error
              ? err.message
              : "写真の処理に失敗しました。別の写真をお試しください",
          );
          return false;
        }
      }

      // Fetch the OGP preview on the sender side, only when the sender opted in,
      // then bundle it inside the E2EE payload so the peer never contacts external hosts.
      let wireLinkPreview: WireLinkPreview | undefined;
      const previewUrl = !photoFile ? resolvePreviewUrl(text, options?.previewUrl) : null;
      if (previewUrl) {
        const fetchedPreview = await fetchWireLinkPreview(pairCreds, previewUrl);
        if (!isSessionStillActive()) {
          if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
          return false;
        }
        if (fetchedPreview) {
          wireLinkPreview = fetchedPreview;
        }
      }

      // Replying confirms the user has seen peer messages currently displayed.
      ackViewedPeerMessages({ force: true, keepalive: true });

      const id = generateId();
      const event = {
        type: "message" as const,
        id,
        text,
        x: 0,
        y: 0,
        ...(wireReply ? { replyTo: wireReply } : {}),
        ...(wirePhoto ? { photo: wirePhoto } : {}),
        ...(wireLinkPreview ? { linkPreview: wireLinkPreview } : {}),
      };

      let liveSent = false;
      try {
        liveSent = Boolean(await clientRef.current?.sendEncryptedEvent(event));
      } catch {
        liveSent = false;
      }

      // Always queue async copy for peers who are offline or backgrounded.
      // Live peers dedupe via message id after WS delivery, and ACK deletes media.
      try {
        const encrypted = await encryptAsyncMessagePayload(
          creds.contentEncryptionKey,
          {
            text,
            ...(wireReply ? { replyTo: wireReply } : {}),
            ...(wirePhoto ? { photo: wirePhoto } : {}),
            ...(wireLinkPreview ? { linkPreview: wireLinkPreview } : {}),
          },
          creds.roomLocator,
          id,
          creds.participantId,
        );
        await sendEncryptedMessage(pairCreds, {
          id,
          iv: encrypted.iv,
          ciphertext: encrypted.ciphertext,
          // Peer is live on WS — keep encrypted backup without buzzing their phone.
          silent: liveSent,
          ...(wirePhoto ? { mediaId: wirePhoto.id } : {}),
        });
      } catch (err) {
        if (!liveSent) {
          if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
          if (!isSessionStillActive()) return false;
          const msg = err instanceof Error ? err.message : "";
          if (msg.includes("Inbox full")) {
            setError("未読メッセージが上限に達しました。相手が読むまでお待ちください");
          } else if (msg.includes("Device not paired")) {
            setError("この端末のペアリングが確認できませんでした");
          } else if (msg.includes("Rate limited")) {
            setError("送信が多すぎます。少し待ってからお試しください");
          } else {
            setError("送信できませんでした。通信環境を確認してもう一度お試しください");
          }
          return false;
        }
      }

      // Re-verify lock & media epoch after async send before caching preview or mutating state.
      if (!isSessionStillActive()) {
        if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
        return false;
      }

      let localPhoto: ChatPhoto | undefined;
      if (wirePhoto && localPreviewUrl) {
        mediaUrlCacheRef.current.set(wirePhoto.id, localPreviewUrl);
        localPhoto = {
          id: wirePhoto.id,
          mime: wirePhoto.mime,
          width: wirePhoto.width,
          height: wirePhoto.height,
          size: wirePhoto.size,
          status: "ready",
          objectUrl: localPreviewUrl,
        };
      }

      seenAsyncIdsRef.current.add(id);
      appendMessage({
        id,
        text,
        isOwn: true,
        sentAt: Date.now(),
        ...(wireReply ? { replyTo: resolveReplyReference(wireReply, true) } : {}),
        ...(localPhoto ? { photo: localPhoto } : {}),
        ...(wireLinkPreview ? { linkPreview: wireLinkPreview } : {}),
      });
      setReplyTarget(null);
      return true;
    },
    [appendMessage, ackViewedPeerMessages],
  );

  const handleKnockPeer = useCallback(async () => {
    const creds = sessionRef.current;
    if (!creds) throw new Error("No session");
    return knockPeer({
      roomLocator: creds.roomLocator,
      admissionVerifier: creds.admissionVerifier,
      participantId: creds.participantId,
      deviceToken: creds.deviceToken,
    });
  }, []);

  const handleGetPushStatus = useCallback(async () => {
    const creds = sessionRef.current;
    if (!creds) throw new Error("No session");
    return fetchPushStatus({
      roomLocator: creds.roomLocator,
      admissionVerifier: creds.admissionVerifier,
      participantId: creds.participantId,
      deviceToken: creds.deviceToken,
    });
  }, []);

  const handleEnablePush = useCallback(async () => {
    const creds = sessionRef.current;
    if (!creds) return { ok: false, message: "セッションがありません" };

    const env = getPushEnvironment();
    if (env.isIosBrowser) {
      return {
        ok: false,
        message: "iPhone では共有メニュー →「ホーム画面に追加」から開くと通知を有効にできます",
      };
    }
    if (!env.supported) {
      return { ok: false, message: "このブラウザはプッシュ通知に対応していません" };
    }

    const permission = await primePushPermission();
    if (permission !== "granted") {
      return {
        ok: false,
        message:
          permission === "denied"
            ? "通知がブロックされています。端末の設定から wisp の通知を許可してください"
            : "通知の許可がキャンセルされました",
      };
    }

    const sub = await ensurePushSubscription();
    if (!sub) {
      return { ok: false, message: "通知の購読登録に失敗しました。もう一度お試しください" };
    }

    try {
      await registerPushSubscription(
        {
          roomLocator: creds.roomLocator,
          admissionVerifier: creds.admissionVerifier,
          participantId: creds.participantId,
          deviceToken: creds.deviceToken,
        },
        sub,
      );
      return { ok: true, message: "通知を有効にしました" };
    } catch {
      return { ok: false, message: "サーバーへの通知登録に失敗しました" };
    }
  }, []);

  const handleDisablePush = useCallback(async () => {
    const creds = sessionRef.current;
    if (!creds) return { ok: false, message: "セッションがありません" };
    await unsubscribeFromPush();
    try {
      await registerPushSubscription(
        {
          roomLocator: creds.roomLocator,
          admissionVerifier: creds.admissionVerifier,
          participantId: creds.participantId,
          deviceToken: creds.deviceToken,
        },
        null,
      );
      return { ok: true, message: "通知をオフにしました" };
    } catch {
      return { ok: false, message: "通知解除の同期に失敗しました" };
    }
  }, []);

  const handleSendTestPush = useCallback(async () => {
    const creds = sessionRef.current;
    if (!creds) return { ok: false, message: "セッションがありません" };
    try {
      const res = await requestTestPush({
        roomLocator: creds.roomLocator,
        admissionVerifier: creds.admissionVerifier,
        participantId: creds.participantId,
        deviceToken: creds.deviceToken,
      });
      if (res.ok) {
        return { ok: true, message: "テスト通知を送信しました" };
      }
      if (res.reason === "not_subscribed") {
        return { ok: false, message: "先に「通知を有効にする」を押してください" };
      }
      if (res.reason === "expired") {
        return { ok: false, message: "通知の登録が期限切れでした。「通知を有効にする」で再登録してください" };
      }
      return {
        ok: false,
        message: res.detail ? `送信失敗: ${res.detail}` : "テスト通知の送信に失敗しました",
      };
    } catch {
      return { ok: false, message: "テスト通知の送信に失敗しました" };
    }
  }, []);

  const issueReplaceCode = useCallback(async (target: "self" | "peer") => {
    const creds = sessionRef.current;
    if (!creds) throw new Error("No session");
    const result = await createReplaceSession(
      {
        roomLocator: creds.roomLocator,
        admissionVerifier: creds.admissionVerifier,
        participantId: creds.participantId,
        deviceToken: creds.deviceToken,
      },
      target,
    );
    return result.sessionToken;
  }, []);

  const addLocalStroke = useCallback((stroke: Stroke) => {
    ownStrokeIdsRef.current.push(stroke.id);
    setLiveStrokes((prev) => prev.filter((s) => s.id !== stroke.id));
    setStrokes((prev) => [...prev, stroke].slice(-MAX_STROKES));
  }, []);

  const sendStroke = useCallback(async (stroke: Stroke) => {
    await clientRef.current?.sendEncryptedEvent({ type: "stroke", stroke });
  }, []);

  const sendStrokePreview = useCallback(async (stroke: Stroke) => {
    await clientRef.current?.sendEncryptedEvent({ type: "stroke-preview", stroke });
  }, []);

  const undoLastStroke = useCallback(async () => {
    const lastId = ownStrokeIdsRef.current.pop();
    if (!lastId) return;
    setStrokes((prev) => prev.filter((s) => s.id !== lastId));
    setLiveStrokes((prev) => prev.filter((s) => s.id !== lastId));
    await clientRef.current?.sendEncryptedEvent({ type: "undo", strokeId: lastId });
  }, []);

  const setCanvasPhoto = useCallback(async (file: File) => {
    const creds = sessionRef.current;
    if (!creds || !unlockedRef.current) return;
    const epoch = mediaEpochRef.current;
    const pairCreds = {
      roomLocator: creds.roomLocator,
      admissionVerifier: creds.admissionVerifier,
      participantId: creds.participantId,
      deviceToken: creds.deviceToken,
    };
    setCanvasPhotoBusy(true);
    let previewUrl: string | undefined;
    try {
      const prepared = await preparePhotoForUpload(file);
      previewUrl = prepared.previewUrl;
      if (
        mediaEpochRef.current !== epoch ||
        !unlockedRef.current ||
        sessionRef.current?.roomLocator !== creds.roomLocator
      ) {
        URL.revokeObjectURL(prepared.previewUrl);
        return;
      }
      const rawBytes = await prepared.blob.arrayBuffer();
      const encryptedPhoto = await encryptPhotoBytes(rawBytes);
      const upload = await uploadEncryptedMedia(pairCreds, encryptedPhoto.ciphertext);
      if (!upload.ok) {
        URL.revokeObjectURL(prepared.previewUrl);
        setError("写真をキャンバスに貼れませんでした");
        return;
      }
      if (
        mediaEpochRef.current !== epoch ||
        !unlockedRef.current ||
        sessionRef.current?.roomLocator !== creds.roomLocator
      ) {
        URL.revokeObjectURL(prepared.previewUrl);
        void deleteEncryptedMedia(pairCreds, upload.mediaId);
        return;
      }
      const previousId = uploadedCanvasMediaIdRef.current;
      const wire: WirePhotoMeta = {
        id: upload.mediaId,
        key: encryptedPhoto.keyB64,
        iv: encryptedPhoto.ivB64,
        mime: prepared.mime,
        width: prepared.width,
        height: prepared.height,
        size: upload.size,
      };
      mediaUrlCacheRef.current.set(wire.id, prepared.previewUrl);
      canvasPhotoIdRef.current = wire.id;
      canvasPhotoWireRef.current = wire;
      canvasClearedRef.current = false;
      uploadedCanvasMediaIdRef.current = wire.id;
      try {
        sessionStorage.setItem(`wisp_canvas_media_${creds.roomLocator}`, wire.id);
        sessionStorage.setItem(`wisp_canvas_wire_${creds.roomLocator}`, JSON.stringify(wire));
        sessionStorage.setItem(`wisp_canvas_cleared_${creds.roomLocator}`, "0");
      } catch {
        /* ignore */
      }
      setCanvasPhotoState({
        id: wire.id,
        mime: wire.mime,
        width: wire.width,
        height: wire.height,
        size: wire.size,
        status: "ready",
        objectUrl: prepared.previewUrl,
      });
      canvasRevisionRef.current += 1;
      try {
        sessionStorage.setItem(
          `wisp_canvas_rev_${creds.roomLocator}`,
          String(canvasRevisionRef.current),
        );
      } catch {
        /* ignore */
      }
      await clientRef.current?.sendEncryptedEvent({
        type: "canvas-photo",
        photo: wire,
        revision: canvasRevisionRef.current,
      });
      if (previousId && previousId !== wire.id) {
        void deleteEncryptedMedia(pairCreds, previousId);
      }
    } catch (err) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setError(err instanceof Error ? err.message : "写真の処理に失敗しました");
    } finally {
      setCanvasPhotoBusy(false);
    }
  }, []);

  const clearCanvasPhoto = useCallback(async () => {
    const creds = sessionRef.current;
    const uploadedId = uploadedCanvasMediaIdRef.current;
    canvasPhotoIdRef.current = null;
    canvasPhotoWireRef.current = null;
    canvasClearedRef.current = true;
    uploadedCanvasMediaIdRef.current = null;
    setCanvasPhotoState(null);
    canvasRevisionRef.current += 1;
    if (creds) {
      try {
        sessionStorage.removeItem(`wisp_canvas_media_${creds.roomLocator}`);
        sessionStorage.removeItem(`wisp_canvas_wire_${creds.roomLocator}`);
        sessionStorage.setItem(
          `wisp_canvas_rev_${creds.roomLocator}`,
          String(canvasRevisionRef.current),
        );
        sessionStorage.setItem(`wisp_canvas_cleared_${creds.roomLocator}`, "1");
      } catch {
        /* ignore */
      }
    }
    await clientRef.current?.sendEncryptedEvent({
      type: "canvas-photo-clear",
      revision: canvasRevisionRef.current,
    });
    if (creds && uploadedId) {
      void deleteEncryptedMedia(
        {
          roomLocator: creds.roomLocator,
          admissionVerifier: creds.admissionVerifier,
          participantId: creds.participantId,
          deviceToken: creds.deviceToken,
        },
        uploadedId,
      );
    }
  }, []);

  const openWatch = useCallback(async (videoId: string) => {
    if (!isValidYoutubeVideoId(videoId)) return;
    const next: WatchPlayback = {
      videoId,
      playing: false,
      currentTime: 0,
      updatedAt: Date.now(),
    };
    setWatchPlayback(next);
    setWatchOpen(true);
    setWatchInvite(false);
    watchJoinedRef.current = true;
    watchClosedRef.current = false;
    watchEpochRef.current += 1;
    const creds = sessionRef.current;
    if (creds) {
      try {
        sessionStorage.setItem(`wisp_watch_epoch_${creds.roomLocator}`, String(watchEpochRef.current));
        sessionStorage.setItem(`wisp_watch_closed_${creds.roomLocator}`, "0");
        sessionStorage.setItem(
          `wisp_watch_playback_${creds.roomLocator}`,
          JSON.stringify(next),
        );
      } catch {
        /* ignore */
      }
    }
    await clientRef.current?.sendEncryptedEvent({
      type: "watch-open",
      videoId,
      epoch: watchEpochRef.current,
    });
  }, []);

  const joinWatch = useCallback(() => {
    if (!watchPlaybackRef.current) return;
    setWatchOpen(true);
    setWatchInvite(false);
    watchJoinedRef.current = true;
  }, []);

  const controlWatch = useCallback(async (next: Omit<WatchPlayback, "updatedAt">) => {
    if (!isValidWatchPlayback({ ...next, updatedAt: Date.now() })) return;
    const playback: WatchPlayback = { ...next, updatedAt: Date.now() };
    setWatchPlayback(playback);
    const creds = sessionRef.current;
    if (creds) {
      try {
        sessionStorage.setItem(`wisp_watch_playback_${creds.roomLocator}`, JSON.stringify(playback));
      } catch {
        /* ignore */
      }
    }
    await clientRef.current?.sendEncryptedEvent({
      type: "watch-control",
      ...playback,
    });
  }, []);

  const closeWatch = useCallback(async () => {
    setWatchPlayback(null);
    setWatchOpen(false);
    setWatchInvite(false);
    watchJoinedRef.current = false;
    watchClosedRef.current = true;
    watchEpochRef.current += 1;
    const creds = sessionRef.current;
    if (creds) {
      try {
        sessionStorage.setItem(`wisp_watch_epoch_${creds.roomLocator}`, String(watchEpochRef.current));
        sessionStorage.setItem(`wisp_watch_closed_${creds.roomLocator}`, "1");
        sessionStorage.removeItem(`wisp_watch_playback_${creds.roomLocator}`);
      } catch {
        /* ignore */
      }
    }
    await clientRef.current?.sendEncryptedEvent({
      type: "watch-close",
      epoch: watchEpochRef.current,
    });
  }, []);

  const clearError = useCallback(() => setError(null), []);

  const value = useMemo(
    () => ({
      connectionState,
      restoringSession,
      error,
      messages,
      replyTarget,
      setReplyTarget,
      clearReplyTarget,
      strokes,
      liveStrokes,
      canvasPhoto,
      canvasPhotoBusy,
      watchPlayback,
      watchOpen,
      watchInvite,
      setWatchOpen,
      joinWatch,
      penColor,
      penWidth,
      setPenColor,
      setPenWidth,
      setChatVisible,
      setSessionCredentials,
      getSessionCredentials,
      enterRoom,
      leaveRoom,
      sendMessage,
      knockPeer: handleKnockPeer,
      getPushStatus: handleGetPushStatus,
      enablePush: handleEnablePush,
      disablePush: handleDisablePush,
      sendTestPush: handleSendTestPush,
      addLocalStroke,
      sendStroke,
      sendStrokePreview,
      undoLastStroke,
      setCanvasPhoto,
      clearCanvasPhoto,
      openWatch,
      controlWatch,
      closeWatch,
      clearError,
      sessionId,
      inviteCode,
      issueReplaceCode,
    }),
    [
      connectionState,
      restoringSession,
      error,
      messages,
      replyTarget,
      clearReplyTarget,
      strokes,
      liveStrokes,
      canvasPhoto,
      canvasPhotoBusy,
      watchPlayback,
      watchOpen,
      watchInvite,
      joinWatch,
      penColor,
      penWidth,
      setChatVisible,
      setSessionCredentials,
      getSessionCredentials,
      enterRoom,
      leaveRoom,
      sendMessage,
      handleKnockPeer,
      handleGetPushStatus,
      handleEnablePush,
      handleDisablePush,
      handleSendTestPush,
      addLocalStroke,
      sendStroke,
      sendStrokePreview,
      undoLastStroke,
      setCanvasPhoto,
      clearCanvasPhoto,
      openWatch,
      controlWatch,
      closeWatch,
      clearError,
      sessionId,
      inviteCode,
      issueReplaceCode,
    ],
  );

  return <RoomContext.Provider value={value}>{children}</RoomContext.Provider>;
}

export function useRoom(): RoomContextValue {
  const ctx = useContext(RoomContext);
  if (!ctx) throw new Error("useRoom must be used within RoomProvider");
  return ctx;
}

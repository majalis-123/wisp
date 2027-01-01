import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { loadDecoyRoom, saveDecoyRoom } from "@/features/decoy/decoyStorage";
import { useAppLock } from "@/features/lock/AppLockContext";
import { preparePhotoForUpload } from "@/features/media/photoCrypto";
import { getPushEnvironment, requestPushPermission } from "@/features/push/pushClient";
import { buildWireReplyReference, resolveReplyReference } from "@/features/room/replyHelpers";
import type { RoomContextValue, SendMessageOptions } from "@/features/room/useRoom";
import { generateId } from "@/lib/random";
import {
  ALLOWED_COLORS,
  MAX_MESSAGES,
  PEN_WIDTHS,
  type AllowedColor,
  type ChatMessage,
  type ChatPhoto,
  type ConnectionState,
} from "@/types/protocol";

const REPLY_DELAY_MS = 250;
/** The server keeps this many unread photos. A peer who is never here reads none. */
const MAX_UNREAD_PHOTOS = 30;

const noop = () => undefined;
const noopAsync = async () => undefined;

/** Takes as long as a request would, and fails where one would fail. */
export async function pretendRequest(ms = REPLY_DELAY_MS): Promise<void> {
  if (navigator.onLine) await new Promise((resolve) => setTimeout(resolve, ms));
  if (!navigator.onLine) throw new TypeError("Failed to fetch");
}

// Entering the real PIN in between unmounts the decoy. In memory only, like the
// messages of the real room.
const kept: {
  messages: ChatMessage[];
  pushOn: boolean | null;
  /** Counts the rooms, so that a slow send cannot end up in the next one. */
  visit: number;
  /** The real app shows the code when it enters a room, not after a mere lock. */
  showInvite: boolean;
} = { messages: [], pushOn: null, visit: 0, showInvite: true };

function dropMessages(): void {
  for (const { photo } of kept.messages) {
    if (photo?.objectUrl) URL.revokeObjectURL(photo.objectUrl);
  }
  kept.messages = [];
  kept.visit += 1;
}

/**
 * A room whose peer is offline, played out on this device alone. The real pages
 * run on it unchanged, so nothing here may reach the server or the real session.
 */
export function useDecoyRoom(): RoomContextValue {
  const navigate = useNavigate();
  const { unlocked } = useAppLock();
  const [{ inRoom, inviteCode }, setRoom] = useState(loadDecoyRoom);
  const [connectionState, setConnectionState] = useState<ConnectionState>(
    inRoom ? "waiting" : "idle",
  );
  const [inviteShown, setInviteShown] = useState(kept.showInvite);
  const [messages, setMessages] = useState(kept.messages);
  const [error, setError] = useState<string | null>(null);
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [watchOpen, setWatchOpen] = useState(false);
  const [penColor, setPenColor] = useState<AllowedColor>(ALLOWED_COLORS[0]);
  const [penWidth, setPenWidth] = useState<number>(PEN_WIDTHS[1]);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    kept.showInvite = false;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (unlocked) return;
    setInviteShown(false);
    setReplyTarget(null);
    setWatchOpen(false);
  }, [unlocked]);

  const peerJoined = inviteCode === null;

  const enterRoom = useCallback(async () => {
    dropMessages();
    kept.pushOn = null;
    // Whoever typed the passphrase cannot tell a wrong one from a right one here,
    // so it must not look as if this device had known it.
    const room = { inRoom: true, inviteCode: generateId(24) };
    saveDecoyRoom(room);
    if (!mountedRef.current) {
      kept.showInvite = true;
      return;
    }
    setRoom(room);
    setInviteShown(true);
    setError(null);
    setMessages(kept.messages);
    setConnectionState("waiting");
    navigate("/room", { replace: true });
  }, [navigate]);

  const leaveRoom = useCallback(() => {
    dropMessages();
    const room = { inRoom: false, inviteCode: null };
    saveDecoyRoom(room);
    setRoom(room);
    setMessages(kept.messages);
    setReplyTarget(null);
    setWatchOpen(false);
    setConnectionState("closed");
    navigate("/closed", { replace: true });
  }, [navigate]);

  const sendMessage = useCallback(
    async (text: string, options?: SendMessageOptions): Promise<boolean> => {
      const visit = kept.visit;
      const replyTo = options?.replyTo ?? null;
      let photo: ChatPhoto | undefined;
      try {
        if (options?.photoFile) {
          const prepared = await preparePhotoForUpload(options.photoFile);
          photo = {
            id: generateId(),
            mime: prepared.mime,
            width: prepared.width,
            height: prepared.height,
            size: prepared.blob.size,
            status: "ready",
            objectUrl: prepared.previewUrl,
          };
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "写真の処理に失敗しました。別の写真をお試しください",
        );
        return false;
      }

      let refusal: string | null = null;
      try {
        await pretendRequest();
        if (photo && !peerJoined) {
          refusal = "相手が参加するまで写真は送れません";
        } else if (
          photo &&
          kept.messages.filter((m) => m.photo).length >= MAX_UNREAD_PHOTOS
        ) {
          refusal = "未読の写真が上限に達しました。相手が確認するまでお待ちください";
        } else if (kept.messages.length >= MAX_MESSAGES) {
          refusal = "未読メッセージが上限に達しました。相手が読むまでお待ちください";
        }
      } catch {
        refusal = `${photo ? "写真を" : ""}送信できませんでした。通信環境を確認してもう一度お試しください`;
      }
      const roomLeft = kept.visit !== visit;
      if (roomLeft || refusal !== null) {
        if (photo?.objectUrl) URL.revokeObjectURL(photo.objectUrl);
        if (!roomLeft) setError(refusal);
        return false;
      }

      const message: ChatMessage = {
        id: generateId(),
        text,
        isOwn: true,
        sentAt: Date.now(),
        ...(replyTo
          ? { replyTo: resolveReplyReference(buildWireReplyReference(replyTo), true) }
          : {}),
        ...(photo ? { photo } : {}),
      };
      kept.messages = [...kept.messages, message];
      setMessages(kept.messages);
      setReplyTarget(null);
      return true;
    },
    [peerJoined],
  );

  return useMemo<RoomContextValue>(
    () => ({
      connectionState,
      restoringSession: false,
      error,
      // Like the real room, empty behind the lock screen.
      messages: unlocked ? messages : [],
      replyTarget,
      setReplyTarget,
      clearReplyTarget: () => setReplyTarget(null),
      strokes: [],
      liveStrokes: [],
      canvasPhoto: null,
      canvasPhotoBusy: false,
      watchPlayback: null,
      watchOpen,
      watchInvite: false,
      setWatchOpen,
      joinWatch: noop,
      penColor,
      penWidth,
      setPenColor,
      setPenWidth,
      setChatVisible: noop,
      setVisiblePeerMessages: noop,
      setSessionCredentials: noop,
      getSessionCredentials: () => null,
      enterRoom,
      leaveRoom,
      sendMessage,
      knockPeer: async () => {
        await pretendRequest();
        return { sent: 0, reason: peerJoined ? "peer_unsubscribed" : "no_peer" };
      },
      getPushStatus: async () => {
        await pretendRequest();
        return {
          selfRegistered: kept.pushOn ?? getPushEnvironment().permission === "granted",
          peerJoined,
          peerRegistered: false,
        };
      },
      enablePush: async () => {
        const refusal = await requestPushPermission();
        if (refusal) return { ok: false, message: refusal };
        try {
          await pretendRequest();
        } catch {
          return { ok: false, message: "通知の購読登録に失敗しました。もう一度お試しください" };
        }
        kept.pushOn = true;
        return { ok: true, message: "通知を有効にしました" };
      },
      // The real subscription stays, or the owner would stop hearing from the peer.
      disablePush: async () => {
        try {
          await pretendRequest();
        } catch {
          return { ok: false, message: "通知解除の同期に失敗しました" };
        }
        kept.pushOn = false;
        return { ok: true, message: "通知をオフにしました" };
      },
      sendTestPush: async () => {
        await pretendRequest().catch(noop);
        return { ok: false, message: "テスト通知の送信に失敗しました" };
      },
      addLocalStroke: noop,
      sendStroke: noopAsync,
      sendStrokePreview: noopAsync,
      undoLastStroke: noopAsync,
      setCanvasPhoto: noopAsync,
      clearCanvasPhoto: noopAsync,
      openWatch: noopAsync,
      controlWatch: noopAsync,
      closeWatch: async () => setWatchOpen(false),
      clearError: () => setError(null),
      sessionId: "",
      inviteCode: inviteShown ? inviteCode : null,
      issueReplaceCode: async () => {
        await pretendRequest();
        if (!peerJoined) throw new Error("Pair not complete");
        // Shaped like a real code, but no server has ever heard of it.
        return generateId(24);
      },
    }),
    [
      connectionState,
      error,
      unlocked,
      messages,
      replyTarget,
      watchOpen,
      penColor,
      penWidth,
      enterRoom,
      leaveRoom,
      sendMessage,
      peerJoined,
      inviteShown,
      inviteCode,
    ],
  );
}

import { useEffect, useRef, useState } from "react";
import type { WatchPlayback } from "@/types/protocol";
import {
  isYoutubeEmbedOrigin,
  parseYoutubeVideoId,
  youtubeEmbedUrl,
} from "@/features/watch/youtube";
import styles from "./WatchPanel.module.css";

const YT_EMBED_ORIGIN = "https://www.youtube-nocookie.com";

type WatchPanelProps = {
  playback: WatchPlayback | null;
  disabled?: boolean;
  onOpen: (videoId: string) => void;
  onControl: (next: Omit<WatchPlayback, "updatedAt">) => void;
  onClose: () => void;
};

type YtMessage = {
  event?: string;
  info?: number | {
    playerState?: number;
    currentTime?: number;
  };
};

function postCommand(
  iframe: HTMLIFrameElement | null,
  func: string,
  args: unknown[] = [],
) {
  iframe?.contentWindow?.postMessage(
    JSON.stringify({ event: "command", func, args }),
    YT_EMBED_ORIGIN,
  );
}

function listenToPlayer(iframe: HTMLIFrameElement | null) {
  iframe?.contentWindow?.postMessage(
    JSON.stringify({ event: "listening", id: 1 }),
    YT_EMBED_ORIGIN,
  );
}

export function WatchPanel({
  playback,
  disabled,
  onOpen,
  onControl,
  onClose,
}: WatchPanelProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const applyingRemoteRef = useRef(false);
  const applyTimerRef = useRef<number | null>(null);
  const lastLocalTimeRef = useRef(0);
  const lastStateRef = useRef<number | null>(null);
  const reachedPlayingRef = useRef(false);
  const localControlAtRef = useRef(0);
  const anchorRef = useRef({ time: 0, playing: false, at: Date.now() });
  const playbackRef = useRef(playback);
  playbackRef.current = playback;
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [needsTap, setNeedsTap] = useState(false);
  const [ready, setReady] = useState(false);

  const videoId = playback?.videoId ?? null;

  const expectedTime = () => {
    const anchor = anchorRef.current;
    if (!anchor.playing) return anchor.time;
    return anchor.time + Math.max(0, (Date.now() - anchor.at) / 1000);
  };

  const markApplyingRemote = (ms: number) => {
    applyingRemoteRef.current = true;
    if (applyTimerRef.current !== null) {
      window.clearTimeout(applyTimerRef.current);
    }
    applyTimerRef.current = window.setTimeout(() => {
      applyingRemoteRef.current = false;
      applyTimerRef.current = null;
    }, ms);
  };

  useEffect(() => {
    setReady(false);
    setNeedsTap(false);
    lastLocalTimeRef.current = 0;
    lastStateRef.current = null;
    reachedPlayingRef.current = false;
  }, [videoId]);

  useEffect(() => {
    if (!playback) return;
    const elapsed = playback.playing
      ? Math.max(0, (Date.now() - playback.updatedAt) / 1000)
      : 0;
    anchorRef.current = {
      time: playback.currentTime + elapsed,
      playing: playback.playing,
      at: Date.now(),
    };
  }, [playback?.videoId, playback?.playing, playback?.currentTime, playback?.updatedAt]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isYoutubeEmbedOrigin(event.origin)) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      let data: YtMessage | null = null;
      try {
        data =
          typeof event.data === "string"
            ? (JSON.parse(event.data) as YtMessage)
            : (event.data as YtMessage);
      } catch {
        return;
      }
      if (!data || typeof data !== "object") return;
      if (data.event === "onReady") {
        setReady(true);
        listenToPlayer(iframeRef.current);
      }

      const info = typeof data.info === "object" && data.info ? data.info : null;
      const state =
        typeof data.info === "number" ? data.info : info?.playerState;
      const time = info?.currentTime;
      if (typeof time === "number") {
        lastLocalTimeRef.current = time;
      }
      if (typeof state === "number") {
        lastStateRef.current = state;
        if (state === 1) {
          reachedPlayingRef.current = true;
          setNeedsTap(false);
        }
      }

      if (applyingRemoteRef.current) return;
      const current = playbackRef.current;
      if (!current || disabled) return;

      const resolvedState = typeof state === "number" ? state : lastStateRef.current;
      const resolvedTime =
        typeof time === "number" ? time : lastLocalTimeRef.current;
      if (resolvedState === null) return;

      const playing = resolvedState === 1;
      const paused = resolvedState === 2 || resolvedState === 0;
      if (!playing && !paused) return;

      // Autoplay blocked: keep the shared session playing and ask for a tap.
      // A pause after playback has started is a real user action and must sync.
      if (current.playing && paused && !reachedPlayingRef.current) {
        setNeedsTap(true);
        return;
      }

      const jumped = Math.abs(resolvedTime - expectedTime()) > 1.4;
      if (playing === current.playing && !jumped) return;

      localControlAtRef.current = Date.now();
      onControl({
        videoId: current.videoId,
        playing,
        currentTime: resolvedTime,
      });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [disabled, onControl]);

  useEffect(() => {
    if (!playback || !ready) return;
    if (Date.now() - localControlAtRef.current < 900) return;
    markApplyingRemote(700);
    const iframe = iframeRef.current;
    const target = expectedTime();
    postCommand(iframe, "seekTo", [target, true]);
    if (playback.playing) {
      postCommand(iframe, "playVideo");
      window.setTimeout(() => {
        if (lastStateRef.current !== 1 && playbackRef.current?.playing) {
          setNeedsTap(true);
        }
      }, 700);
    } else {
      postCommand(iframe, "pauseVideo");
    }
  }, [playback?.videoId, playback?.playing, playback?.updatedAt, ready]);

  useEffect(() => {
    if (!playback?.playing || !ready) return;
    const timer = window.setInterval(() => {
      const current = playbackRef.current;
      if (!current?.playing || applyingRemoteRef.current || needsTap) return;
      const drift = Math.abs(lastLocalTimeRef.current - expectedTime());
      if (drift > 1.25) {
        markApplyingRemote(500);
        postCommand(iframeRef.current, "seekTo", [expectedTime(), true]);
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [playback?.playing, ready, needsTap]);

  useEffect(() => {
    return () => {
      if (applyTimerRef.current !== null) {
        window.clearTimeout(applyTimerRef.current);
      }
    };
  }, []);

  const handleStart = () => {
    const id = parseYoutubeVideoId(url);
    if (!id) {
      setError("YouTube のリンクを貼ってください");
      return;
    }
    setError(null);
    onOpen(id);
  };

  return (
    <div className={styles.panel}>
      <div className={styles.toolbar}>
        <p className={styles.title}>いっしょに見る</p>
        <button type="button" className={styles.closeBtn} onClick={onClose}>
          閉じる
        </button>
      </div>

      {!videoId ? (
        <div className={styles.empty}>
          <p className={styles.lead}>
            YouTube のリンクを貼ると、ふたりで同じ動画を再生できます。再生すると端末が YouTube に接続します。
          </p>
          <input
            className={styles.input}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://youtu.be/..."
            disabled={disabled}
          />
          {error && <p className={styles.error}>{error}</p>}
          <button
            type="button"
            className={styles.startBtn}
            onClick={handleStart}
            disabled={disabled}
          >
            再生をはじめる
          </button>
        </div>
      ) : (
        <div className={styles.stage}>
          <iframe
            ref={iframeRef}
            className={styles.frame}
            src={youtubeEmbedUrl(videoId, window.location.origin)}
            title="YouTube 同時視聴"
            allow="autoplay; encrypted-media; picture-in-picture"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
            onLoad={() => listenToPlayer(iframeRef.current)}
          />
          {needsTap && (
            <button
              type="button"
              className={styles.tapBtn}
              onClick={() => {
                setNeedsTap(false);
                postCommand(iframeRef.current, "playVideo");
              }}
            >
              タップして再生
            </button>
          )}
          <p className={styles.hint}>
            再生・停止・シークは相手にも届きます。動画の再生自体は YouTube 側で行われます。
          </p>
        </div>
      )}
    </div>
  );
}

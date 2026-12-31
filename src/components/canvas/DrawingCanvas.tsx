import { useCallback, useEffect, useRef, useState } from "react";
import type { AllowedColor, Stroke } from "@/types/protocol";
import { MIN_POINT_DISTANCE, MAX_STROKE_POINTS, STROKE_PREVIEW_INTERVAL_MS } from "@/types/protocol";
import { distance } from "@/lib/validation";
import { generateId } from "@/lib/random";
import {
  containStage,
  pointToStage,
  renderStrokes,
} from "@/features/drawing/canvasRenderer";
import styles from "./DrawingCanvas.module.css";

type DrawingCanvasProps = {
  strokes: Stroke[];
  liveStrokes: Stroke[];
  color: AllowedColor;
  width: number;
  sessionId: string;
  disabled?: boolean;
  backgroundUrl?: string | null;
  photoSize?: { width: number; height: number } | null;
  photoPending?: boolean;
  onStrokePreview: (stroke: Stroke) => void;
  onStrokeComplete: (stroke: Stroke) => void;
};

export function DrawingCanvas({
  strokes,
  liveStrokes,
  color,
  width: penWidth,
  sessionId,
  disabled,
  backgroundUrl,
  photoSize,
  photoPending,
  onStrokePreview,
  onStrokeComplete,
}: DrawingCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const drawingRef = useRef<{
    strokeId: string;
    points: { x: number; y: number }[];
    pointerId: number | null;
  }>({ strokeId: "", points: [], pointerId: null });
  const lastPreviewRef = useRef(0);
  const sizeRef = useRef({ width: 0, height: 0 });
  const backgroundRef = useRef<HTMLImageElement | null>(null);
  const [backgroundReady, setBackgroundReady] = useState(false);
  const [backgroundFailed, setBackgroundFailed] = useState(false);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = sizeRef.current;

    const activeStroke =
      drawingRef.current.points.length > 0
        ? {
            id: drawingRef.current.strokeId,
            senderSessionId: sessionId,
            color,
            width: penWidth,
            points: drawingRef.current.points,
          }
        : null;

    const allLive = activeStroke
      ? [...liveStrokes.filter((s) => s.id !== activeStroke.id), activeStroke]
      : liveStrokes;

    renderStrokes(
      ctx,
      strokes,
      width,
      height,
      allLive,
      backgroundReady ? backgroundRef.current : null,
      backgroundReady && !backgroundFailed ? photoSize : null,
    );
  }, [strokes, liveStrokes, color, penWidth, sessionId, photoSize, backgroundReady, backgroundFailed]);

  useEffect(() => {
    if (!backgroundUrl) {
      backgroundRef.current = null;
      setBackgroundReady(false);
      setBackgroundFailed(false);
      redraw();
      return;
    }
    setBackgroundReady(false);
    setBackgroundFailed(false);
    const img = new Image();
    img.onload = () => {
      backgroundRef.current = img;
      setBackgroundReady(true);
      redraw();
    };
    img.onerror = () => {
      backgroundRef.current = null;
      setBackgroundReady(false);
      setBackgroundFailed(true);
      redraw();
    };
    img.src = backgroundUrl;
    return () => {
      img.onload = null;
      img.onerror = null;
    };
  }, [backgroundUrl, redraw]);

  const resizeCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const rect = container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    sizeRef.current = { width: rect.width, height: rect.height };
    redraw();
  }, [redraw]);

  useEffect(() => {
    resizeCanvas();
    const observer = new ResizeObserver(resizeCanvas);
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [resizeCanvas]);

  useEffect(() => {
    redraw();
  }, [redraw]);

  const getNormalizedPoint = (e: React.PointerEvent): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const stage =
      backgroundReady &&
      !backgroundFailed &&
      photoSize &&
      photoSize.width > 0 &&
      photoSize.height > 0
        ? containStage(rect.width, rect.height, photoSize.width, photoSize.height)
        : { x: 0, y: 0, width: rect.width, height: rect.height };
    return pointToStage(e.clientX, e.clientY, rect, stage);
  };

  const buildStroke = (points: { x: number; y: number }[], strokeId: string): Stroke => ({
    id: strokeId,
    senderSessionId: sessionId,
    color,
    width: penWidth,
    points,
  });

  const maybeSendPreview = (strokeId: string, points: { x: number; y: number }[]) => {
    const now = Date.now();
    if (now - lastPreviewRef.current < STROKE_PREVIEW_INTERVAL_MS) return;
    lastPreviewRef.current = now;
    onStrokePreview(buildStroke(points, strokeId));
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (disabled || photoPending || (backgroundUrl && photoSize && !backgroundReady && !backgroundFailed)) return;
    const point = getNormalizedPoint(e);
    if (!point) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const strokeId = generateId();
    drawingRef.current = { strokeId, points: [point], pointerId: e.pointerId };
    lastPreviewRef.current = 0;
    redraw();
    onStrokePreview(buildStroke([point], strokeId));
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (disabled || drawingRef.current.pointerId !== e.pointerId) return;
    const point = getNormalizedPoint(e);
    if (!point) return;

    const points = drawingRef.current.points;
    const last = points[points.length - 1];
    if (last && distance(last, point) < MIN_POINT_DISTANCE) return;
    if (points.length >= MAX_STROKE_POINTS) return;

    points.push(point);
    drawingRef.current.points = points;

    redraw();
    maybeSendPreview(drawingRef.current.strokeId, points);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (drawingRef.current.pointerId !== e.pointerId) return;
    const { strokeId, points } = drawingRef.current;
    drawingRef.current = { strokeId: "", points: [], pointerId: null };

    if (points.length < 2) {
      redraw();
      return;
    }

    const stroke = buildStroke(points, strokeId);
    onStrokeComplete(stroke);
    redraw();
  };

  return (
    <div ref={containerRef} className={styles.container}>
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        aria-label="描画キャンバス"
      />
    </div>
  );
}

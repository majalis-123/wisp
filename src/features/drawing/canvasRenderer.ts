import type { Stroke } from "@/types/protocol";

export type CanvasStage = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export function containStage(
  canvasWidth: number,
  canvasHeight: number,
  photoWidth: number,
  photoHeight: number,
): CanvasStage {
  const scale = Math.min(canvasWidth / photoWidth, canvasHeight / photoHeight);
  const width = photoWidth * scale;
  const height = photoHeight * scale;
  return {
    x: (canvasWidth - width) / 2,
    y: (canvasHeight - height) / 2,
    width,
    height,
  };
}

export function pointToStage(
  clientX: number,
  clientY: number,
  canvasRect: DOMRect,
  stage: CanvasStage,
): { x: number; y: number } {
  const x = (clientX - canvasRect.left - stage.x) / stage.width;
  const y = (clientY - canvasRect.top - stage.y) / stage.height;
  return {
    x: Math.max(0, Math.min(1, x)),
    y: Math.max(0, Math.min(1, y)),
  };
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  stage: CanvasStage,
  opacity = 1,
): void {
  const toX = (x: number) => stage.x + x * stage.width;
  const toY = (y: number) => stage.y + y * stage.height;

  if (stroke.points.length < 2) {
    if (stroke.points.length === 1) {
      const p = stroke.points[0];
      ctx.globalAlpha = opacity;
      ctx.fillStyle = stroke.color;
      ctx.beginPath();
      ctx.arc(toX(p.x), toY(p.y), stroke.width / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    return;
  }

  ctx.globalAlpha = opacity;
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  const first = stroke.points[0];
  ctx.moveTo(toX(first.x), toY(first.y));
  for (let i = 1; i < stroke.points.length; i++) {
    const p = stroke.points[i];
    ctx.lineTo(toX(p.x), toY(p.y));
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

export function renderStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: Stroke[],
  width: number,
  height: number,
  liveStrokes: Stroke[] = [],
  background?: CanvasImageSource | null,
  photoSize?: { width: number; height: number } | null,
): void {
  ctx.clearRect(0, 0, width, height);

  ctx.fillStyle = "#1e2126";
  ctx.fillRect(0, 0, width, height);

  const stage =
    background && photoSize && photoSize.width > 0 && photoSize.height > 0
      ? containStage(width, height, photoSize.width, photoSize.height)
      : { x: 0, y: 0, width, height };

  if (background && photoSize) {
    ctx.drawImage(background, stage.x, stage.y, stage.width, stage.height);
  }

  for (const stroke of strokes) {
    drawStroke(ctx, stroke, stage);
  }

  for (const stroke of liveStrokes) {
    drawStroke(ctx, stroke, stage, 0.92);
  }
}

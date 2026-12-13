import type { Stroke } from "@/types/protocol";

function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  width: number,
  height: number,
  opacity = 1,
): void {
  if (stroke.points.length < 2) {
    if (stroke.points.length === 1) {
      const p = stroke.points[0];
      ctx.globalAlpha = opacity;
      ctx.fillStyle = stroke.color;
      ctx.beginPath();
      ctx.arc(p.x * width, p.y * height, stroke.width / 2, 0, Math.PI * 2);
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
  ctx.moveTo(first.x * width, first.y * height);
  for (let i = 1; i < stroke.points.length; i++) {
    const p = stroke.points[i];
    ctx.lineTo(p.x * width, p.y * height);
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
): void {
  ctx.clearRect(0, 0, width, height);

  ctx.fillStyle = "#1e2126";
  ctx.fillRect(0, 0, width, height);

  for (const stroke of strokes) {
    drawStroke(ctx, stroke, width, height);
  }

  for (const stroke of liveStrokes) {
    drawStroke(ctx, stroke, width, height, 0.92);
  }
}

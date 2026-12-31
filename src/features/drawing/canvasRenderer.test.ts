import { describe, expect, it } from "vitest";
import { containStage, pointToStage } from "./canvasRenderer";

describe("containStage", () => {
  it("letterboxes a wide photo inside a tall canvas", () => {
    const stage = containStage(300, 500, 1600, 900);
    expect(stage.width).toBeCloseTo(300);
    expect(stage.height).toBeCloseTo(168.75);
    expect(stage.x).toBeCloseTo(0);
    expect(stage.y).toBeCloseTo((500 - 168.75) / 2);
  });
});

describe("pointToStage", () => {
  it("normalizes a point against the photo stage", () => {
    const rect = { left: 10, top: 20 } as DOMRect;
    const point = pointToStage(10 + 50, 20 + 40, rect, {
      x: 25,
      y: 20,
      width: 100,
      height: 80,
    });
    expect(point.x).toBeCloseTo(0.25);
    expect(point.y).toBeCloseTo(0.25);
  });
});

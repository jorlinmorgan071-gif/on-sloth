import { describe, expect, it } from "vitest";
import { buildSparkline, ringGeometry } from "./sparkline";

describe("buildSparkline", () => {
  it("returns empty geometry for no data", () => {
    const { path, points } = buildSparkline([], 100, 30);
    expect(path).toBe("");
    expect(points).toHaveLength(0);
  });

  it("centers a single value", () => {
    const { path, points } = buildSparkline([42], 100, 30);
    expect(points).toHaveLength(1);
    expect(points[0].x).toBe(50);
    // span = 0 → clamped 0.5 → pad + 0.5 * usable height = 2 + 13 = 15.
    expect(path).toBe("M 50 15");
  });

  it("maps the maximum to the top and minimum to the bottom", () => {
    const { points } = buildSparkline([0, 50, 100], 120, 40, 2);
    expect(points[0].y).toBeCloseTo(38, 1); // 0 value → bottom (pad + usableHeight)
    expect(points[1].y).toBeCloseTo(20, 1); // middle
    expect(points[2].y).toBeCloseTo(2, 1); // 100 → top (pad)
  });

  it("spreads points across the width", () => {
    const { points } = buildSparkline([1, 2, 3, 4, 5], 102, 30, 2);
    expect(points[0].x).toBeCloseTo(2, 1);
    expect(points[4].x).toBeCloseTo(100, 1);
  });

  it("ignores non-finite values instead of throwing", () => {
    const { points } = buildSparkline([1, Number.NaN, 3], 100, 30);
    expect(points).toHaveLength(2);
  });

  it("builds a valid SVG path string", () => {
    const { path } = buildSparkline([1, 2, 3], 100, 30);
    expect(path).toMatch(/^M [\d.]+ [\d.]+ L [\d.]+ [\d.]+ L [\d.]+ [\d.]+$/);
  });
});

describe("ringGeometry", () => {
  it("computes circumference from radius", () => {
    const { circumference } = ringGeometry(1, 10);
    expect(circumference).toBeCloseTo(2 * Math.PI * 10, 5);
  });

  it("full progress has zero offset", () => {
    const { dashOffset } = ringGeometry(1, 10);
    expect(dashOffset).toBe(0);
  });

  it("half progress offsets half the ring", () => {
    const { circumference, dashOffset } = ringGeometry(0.5, 10);
    expect(dashOffset).toBeCloseTo(circumference / 2, 1);
  });

  it("clamps out-of-range fractions", () => {
    expect(ringGeometry(1.7, 10).dashOffset).toBe(0);
    expect(ringGeometry(-3, 10).dashOffset).toBeCloseTo(2 * Math.PI * 10, 1);
    expect(ringGeometry(Number.NaN, 10).dashOffset).toBeCloseTo(2 * Math.PI * 10, 1);
  });
});

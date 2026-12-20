/**
 * Tiny sparkline path builder: turns a sliding window of numbers into an SVG
 * polyline path that fits the given box, with padding for the stroke.
 */

export interface SparklineGeometry {
  /** The `d` attribute for an SVG path. */
  path: string;
  /** Normalized [0..1] y positions of the points (useful for dot markers). */
  points: Array<{ x: number; y: number }>;
}

/**
 * Build a sparkline path for `values` inside a `width` x `height` box.
 * An empty or single-value series still renders (flat line / dot).
 */
export function buildSparkline(
  values: readonly number[],
  width: number,
  height: number,
  pad = 2,
): SparklineGeometry {
  const safeValues = values.filter((v) => Number.isFinite(v));
  if (safeValues.length === 0) {
    return { path: "", points: [] };
  }
  const usableHeight = Math.max(1, height - pad * 2);
  const usableWidth = Math.max(1, width - pad * 2);
  const min = Math.min(...safeValues);
  const max = Math.max(...safeValues);
  const span = max - min;

  const scaleY = (value: number): number => {
    const clamped = span === 0 ? 0.5 : (value - min) / span;
    // Invert: higher values go up.
    return pad + (1 - clamped) * usableHeight;
  };

  const points = safeValues.map((value, index) => {
    const x =
      safeValues.length === 1
        ? width / 2
        : pad + (index / (safeValues.length - 1)) * usableWidth;
    return { x: Math.round(x * 100) / 100, y: Math.round(scaleY(value) * 100) / 100 };
  });

  const path = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`)
    .join(" ");

  return { path, points };
}

/** Progress ring geometry: dash length + offset for a [0..1] fraction. */
export function ringGeometry(
  fraction: number,
  radius: number,
): { circumference: number; dashOffset: number } {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped);
  return { circumference, dashOffset: Math.round(dashOffset * 100) / 100 };
}

/**
 * A minimal live WPM sparkline (SVG polyline) for the HUD.
 */
import { buildSparkline } from "../../lib/sparkline";
import { cn } from "../../lib/utils";

export interface WpmSparklineProps {
  values: readonly number[];
  width?: number;
  height?: number;
  className?: string;
}

export function WpmSparkline({
  values,
  width = 84,
  height = 24,
  className,
}: WpmSparklineProps) {
  const { path } = buildSparkline(values, width, height, 2);
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={cn("overflow-visible", className)}
      aria-hidden
    >
      {path ? (
        <path
          d={path}
          fill="none"
          stroke="url(#sparkline-gradient)"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <line
          x1={2}
          y1={height / 2}
          x2={width - 2}
          y2={height / 2}
          stroke="var(--muted)"
          strokeWidth={1.2}
          strokeDasharray="2 3"
          opacity={0.6}
        />
      )}
      <defs>
        <linearGradient id="sparkline-gradient" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.4} />
          <stop offset="100%" stopColor="var(--accent)" />
        </linearGradient>
      </defs>
    </svg>
  );
}

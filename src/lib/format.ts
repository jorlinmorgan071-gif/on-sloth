/** Small, dependency-free formatting helpers used across the UI. */

/** "12:34" clock for live timers (mm:ss, or h:mm:ss beyond an hour). */
export function formatClock(ms: number | null | undefined): string {
  if (ms == null) return "--:--";
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Human duration: "45s", "12m 30s", "1h 05m", "until finished". */
export function formatDuration(ms: number | null | undefined): string {
  if (ms == null) return "until finished";
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return minutes > 0 ? `${hours}h ${String(minutes).padStart(2, "0")}m` : `${hours}h`;
  if (minutes > 0) return seconds > 0 ? `${minutes}m ${String(seconds).padStart(2, "0")}s` : `${minutes}m`;
  return `${seconds}s`;
}

/** Reading time from seconds, e.g. "4 min read". */
export function formatReadingTime(seconds: number): string {
  if (seconds < 60) return "<1 min read";
  const minutes = Math.round(seconds / 60);
  return `${minutes} min read`;
}

/** "1,240" style thousands grouping. */
export function formatNumber(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "0";
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}

/** "62 wpm" for HUD readouts. */
export function formatWpm(wpm: number | null | undefined): string {
  if (wpm == null || !Number.isFinite(wpm)) return "0 wpm";
  return `${Math.round(wpm)} wpm`;
}

/** "14.2 KB" / "3.1 MB" for attachments. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const decimals = unit === 0 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[unit]}`;
}

/** Relative time for the sessions sidebar: "2h ago". */
export function formatRelativeTime(timestampMs: number, nowMs: number = Date.now()): string {
  const delta = Math.max(0, nowMs - timestampMs);
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/** First N words of a text, for titles. */
export function firstWords(text: string, count: number): string {
  const words = text.trim().split(/\s+/).slice(0, count);
  return words.join(" ");
}

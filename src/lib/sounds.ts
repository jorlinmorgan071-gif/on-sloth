/**
 * The notification-sound engine.
 *
 * Two selectable sound templates ship in `public/sounds/` (curated from the
 * user's uploaded pack): "Classic" (system-style chimes) and "Playful"
 * (game-style jingles). Every event maps to one short sound per pack;
 * buffers are fetched and decoded once, lazily, through a shared
 * AudioContext that is only created after a user gesture.
 *
 * Respects the workspace settings: pack selection, volume, and quiet
 * hours (no sounds between the configured window).
 */
import { useWorkspaceStore } from "../stores/workspace-store";

export type SoundEvent =
  | "task-complete"
  | "task-failed"
  | "session-start"
  | "session-complete"
  | "session-paused"
  | "toast-info";

export type SoundPackId = "off" | "classic" | "playful";

export interface SoundPack {
  id: SoundPackId;
  label: string;
  description: string;
}

export const SOUND_PACKS: SoundPack[] = [
  {
    id: "off",
    label: "Silent",
    description: "No sounds — toasts only.",
  },
  {
    id: "classic",
    label: "Classic chimes",
    description: "Calm system-style tones for every event.",
  },
  {
    id: "playful",
    label: "Playful jingles",
    description: "Brighter game-style cues from the same pack.",
  },
];

/** Quiet-hours window, e.g. 22:00–07:00 (crosses midnight). */
export function isQuietHours(
  from: string,
  to: string,
  now = new Date(),
): boolean {
  const minutes = now.getHours() * 60 + now.getMinutes();
  const parse = (value: string) => {
    const [h, m] = value.split(":").map((part) => Number.parseInt(part, 10));
    return (h || 0) * 60 + (m || 0);
  };
  const start = parse(from);
  const end = parse(to);
  if (start === end) return false;
  return start < end
    ? minutes >= start && minutes < end
    : minutes >= start || minutes < end; // overnight window
}

let audioContext: AudioContext | null = null;
const bufferCache = new Map<string, AudioBuffer>();

function getContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    audioContext ??= new AudioContext();
    if (audioContext.state === "suspended") {
      void audioContext.resume();
    }
    return audioContext;
  } catch {
    // Web Audio unavailable or blocked — stay silent.
    return null;
  }
}

async function loadBuffer(url: string): Promise<AudioBuffer | null> {
  const cached = bufferCache.get(url);
  if (cached) return cached;
  const context = getContext();
  if (!context) return null;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const data = await response.arrayBuffer();
    // Headless or muted environments may refuse to decode — audio is
    // always best-effort, never an error surface.
    const buffer = await context.decodeAudioData(data).catch(() => null);
    if (!buffer) return null;
    bufferCache.set(url, buffer);
    return buffer;
  } catch {
    return null;
  }
}

/**
 * Play the sound for an event under the current pack. Never throws:
 * missing files, blocked audio and quiet hours all degrade to silence.
 */
export function playSound(event: SoundEvent): void {
  try {
    const workspace = useWorkspaceStore.getState();
    if (workspace.soundPackId === "off") return;
    if (
      workspace.quietHours.enabled &&
      isQuietHours(workspace.quietHours.from, workspace.quietHours.to)
    ) {
      return;
    }
    const url = `/sounds/${workspace.soundPackId}-${event}.wav`;
    void loadBuffer(url)
      .then((buffer) => {
        if (!buffer) return;
        const context = getContext();
        if (!context || context.state !== "running") return;
        const source = context.createBufferSource();
        source.buffer = buffer;
        const gain = context.createGain();
        gain.gain.value = Math.min(1, Math.max(0, workspace.soundVolume));
        source.connect(gain).connect(context.destination);
        source.start();
      })
      .catch(() => undefined);
  } catch {
    /* audio must never break the app */
  }
}

/** Preview a specific pack regardless of the active selection. */
export function previewSound(pack: SoundPackId, event: SoundEvent = "toast-info"): void {
  if (pack === "off") return;
  try {
    const url = `/sounds/${pack}-${event}.wav`;
    void loadBuffer(url)
      .then((buffer) => {
        if (!buffer) return;
        const context = getContext();
        if (!context || context.state !== "running") return;
        const source = context.createBufferSource();
        source.buffer = buffer;
        const gain = context.createGain();
        gain.gain.value = Math.min(1, Math.max(0, useWorkspaceStore.getState().soundVolume));
        source.connect(gain).connect(context.destination);
        source.start();
      })
      .catch(() => undefined);
  } catch {
    /* preview is best-effort */
  }
}

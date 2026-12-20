/**
 * Workspace state + personalization defaults: which view is open, the
 * default humanizer preset, notification + sound settings, guardrail
 * budgets and quiet hours. Persisted locally so the app reopens exactly
 * where the user left it.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { RefinementPresetId } from "../lib/humanizer/presets";
import type { SoundPackId } from "../lib/sounds";

export type WorkspaceView = "chat" | "studio";

export interface QuietHours {
  enabled: boolean;
  /** 24h "HH:MM" strings; from may be later than to (overnight). */
  from: string;
  to: string;
}

interface WorkspaceState {
  view: WorkspaceView;
  /** Default refinement preset applied to new documents and actions. */
  defaultPresetId: RefinementPresetId;
  /** Toast notifications when tasks finish. */
  notificationsEnabled: boolean;
  /** The selected notification-sound template. */
  soundPackId: SoundPackId;
  /** Master volume for notification sounds, 0–1. */
  soundVolume: number;
  /** Mute sounds (toasts stay) during this window. */
  quietHours: QuietHours;
  /** User-tunable daily budgets (hard caps live in lib/usage.ts). */
  dailyWordBudget: number;
  dailyAiBudget: number;
  /** Whether the Actions drawer is open. */
  actionsOpen: boolean;

  setView: (view: WorkspaceView) => void;
  setDefaultPreset: (id: RefinementPresetId) => void;
  setNotificationsEnabled: (enabled: boolean) => void;
  setSoundPack: (id: SoundPackId) => void;
  setSoundVolume: (volume: number) => void;
  setQuietHours: (quiet: Partial<QuietHours>) => void;
  setDailyWordBudget: (budget: number) => void;
  setDailyAiBudget: (budget: number) => void;
  setActionsOpen: (open: boolean) => void;
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set) => ({
      view: "chat",
      defaultPresetId: "humanized",
      notificationsEnabled: true,
      soundPackId: "classic",
      soundVolume: 0.5,
      quietHours: { enabled: false, from: "22:00", to: "07:00" },
      dailyWordBudget: 40_000,
      dailyAiBudget: 250,
      actionsOpen: false,

      setView: (view) => set({ view }),
      setDefaultPreset: (defaultPresetId) => set({ defaultPresetId }),
      setNotificationsEnabled: (notificationsEnabled) => set({ notificationsEnabled }),
      setSoundPack: (soundPackId) => set({ soundPackId }),
      setSoundVolume: (soundVolume) => set({ soundVolume }),
      setQuietHours: (quiet) =>
        set((state) => ({ quietHours: { ...state.quietHours, ...quiet } })),
      setDailyWordBudget: (dailyWordBudget) => set({ dailyWordBudget }),
      setDailyAiBudget: (dailyAiBudget) => set({ dailyAiBudget }),
      setActionsOpen: (actionsOpen) => set({ actionsOpen }),
    }),
    { name: "gt.workspace" },
  ),
);

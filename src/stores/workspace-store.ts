/**
 * Workspace state + personalization defaults: which view is open, the
 * default humanizer preset, notification preference. Persisted locally so
 * the app reopens exactly where the user left it.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { RefinementPresetId } from "../lib/humanizer/presets";

export type WorkspaceView = "chat" | "studio";

interface WorkspaceState {
  view: WorkspaceView;
  /** Default refinement preset applied to new documents and actions. */
  defaultPresetId: RefinementPresetId;
  /** Toast notifications when tasks finish. */
  notificationsEnabled: boolean;
  /** Whether the Actions drawer is open. */
  actionsOpen: boolean;

  setView: (view: WorkspaceView) => void;
  setDefaultPreset: (id: RefinementPresetId) => void;
  setNotificationsEnabled: (enabled: boolean) => void;
  setActionsOpen: (open: boolean) => void;
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set) => ({
      view: "chat",
      defaultPresetId: "humanized",
      notificationsEnabled: true,
      actionsOpen: false,

      setView: (view) => set({ view }),
      setDefaultPreset: (defaultPresetId) => set({ defaultPresetId }),
      setNotificationsEnabled: (notificationsEnabled) => set({ notificationsEnabled }),
      setActionsOpen: (actionsOpen) => set({ actionsOpen }),
    }),
    { name: "gt.workspace" },
  ),
);

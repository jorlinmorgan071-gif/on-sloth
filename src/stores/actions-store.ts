/**
 * The user's saved actions, persisted locally. Ships with the two built-in
 * starter actions; everything the user creates lives alongside them.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  BUILT_IN_ACTIONS,
  uid,
  type ActionStep,
  type UserAction,
} from "../lib/actions/types";

interface ActionsState {
  actions: UserAction[];

  addAction: (name: string, steps: ActionStep[]) => UserAction | null;
  updateAction: (id: string, name: string, steps: ActionStep[]) => void;
  removeAction: (id: string) => void;
  noteRun: (id: string) => void;
}

export const useActionsStore = create<ActionsState>()(
  persist(
    (set, get) => ({
      actions: BUILT_IN_ACTIONS,

      addAction: (name, steps) => {
        const trimmed = name.trim();
        if (!trimmed || steps.length === 0) return null;
        const action: UserAction = {
          id: uid("action"),
          name: trimmed,
          steps,
          createdAtMs: Date.now(),
          runsCount: 0,
          lastRunMs: null,
        };
        set({ actions: [...get().actions, action] });
        return action;
      },

      updateAction: (id, name, steps) => {
        set({
          actions: get().actions.map((action) =>
            action.id === id
              ? { ...action, name: name.trim() || action.name, steps }
              : action,
          ),
        });
      },

      removeAction: (id) => {
        set({ actions: get().actions.filter((a) => a.id !== id || a.builtIn) });
      },

      noteRun: (id) => {
        set({
          actions: get().actions.map((action) =>
            action.id === id
              ? { ...action, runsCount: action.runsCount + 1, lastRunMs: Date.now() }
              : action,
          ),
        });
      },
    }),
    {
      name: "gt.actions",
      merge: (persisted, current) => {
        // Built-ins always exist (and stay in sync) even after upgrades.
        const saved = (persisted as Partial<ActionsState> | undefined)?.actions ?? [];
        const savedBuiltIns = new Set(
          saved.filter((a) => a.builtIn).map((a) => a.id),
        );
        const actions = [
          ...BUILT_IN_ACTIONS,
          ...saved.filter((a) => !savedBuiltIns.has(a.id)),
        ];
        return { ...current, actions };
      },
    },
  ),
);

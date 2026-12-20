/**
 * The background task runner: queued actions execute one at a time with
 * live status, progress, and a persistent log. Tasks can be paused
 * (between steps), cancelled, and retried, and they survive reloads —
 * anything still running when the app closed is marked failed so the user
 * can retry it.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ActionStep } from "../lib/actions/types";
import { stepSummary } from "../lib/actions/types";
import type { StudioThemeId } from "../lib/studio/themes";
import * as backend from "../lib/backend";
import { useActionsStore } from "./actions-store";
import { useSettingsStore } from "./settings-store";
import { useStudioStore } from "./studio-store";
import { useWorkspaceStore } from "./workspace-store";
import { useToastStore } from "./toast-store";
import { GUARDRAILS } from "../lib/usage";

export type TaskStatus =
  | "queued"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export interface TaskLogEntry {
  tsMs: number;
  level: "info" | "error";
  message: string;
}

export interface Task {
  id: string;
  actionId: string;
  actionName: string;
  status: TaskStatus;
  stepLabels: string[];
  /** Index of the next step to run (0 while queued). */
  currentStepIndex: number;
  /** Fraction completed, 0–1. */
  progress: number;
  logs: TaskLogEntry[];
  resultPreview: string | null;
  error: string | null;
  createdAtMs: number;
  startedAtMs: number | null;
  endedAtMs: number | null;
}

interface TasksState {
  tasks: Task[];
  enqueue: (actionId: string) => string | null;
  pauseTask: (taskId: string) => void;
  resumeTask: (taskId: string) => void;
  cancelTask: (taskId: string) => void;
  retryTask: (taskId: string) => void;
  clearFinished: () => void;
}

/** Out-of-band control flags — never persisted. */
const pauseRequests = new Set<string>();
const cancelRequests = new Set<string>();

const MAX_LOGS = 40;
const MAX_TASKS = 24;

function notify(
  message: string,
  tone: "success" | "error" | "info",
  sound?: "task-complete" | "task-failed",
) {
  const workspace = useWorkspaceStore.getState();
  if (workspace.notificationsEnabled) {
    useToastStore.getState().push(message, tone, sound);
  }
}

function patchTask(taskId: string, patch: Partial<Task>) {
  useTasksStore.setState((state) => ({
    tasks: state.tasks.map((task) =>
      task.id === taskId ? { ...task, ...patch } : task,
    ),
  }));
}

function appendLog(taskId: string, level: TaskLogEntry["level"], message: string) {
  useTasksStore.setState((state) => ({
    tasks: state.tasks.map((task) =>
      task.id === taskId
        ? {
            ...task,
            logs: [
              ...task.logs,
              { tsMs: Date.now(), level, message },
            ].slice(-MAX_LOGS),
          }
        : task,
    ),
  }));
}

// ------------------------------------------------------------ Step runners --

async function executeStep(step: ActionStep): Promise<string | null> {
  const studio = useStudioStore.getState();
  switch (step.kind) {
    case "apply_preset": {
      studio.setPreset(step.presetId ?? studio.presetId);
      return `Preset set to ${step.presetId ?? studio.presetId}.`;
    }
    case "polish_document": {
      if (step.presetId) studio.setPreset(step.presetId);
      if (step.themeId) studio.setTheme(step.themeId as StudioThemeId);
      const version = await useStudioStore.getState().runEnhance();
      if (!version) {
        throw new Error(
          useStudioStore.getState().lastError ??
            "Nothing to polish — add a draft in the Studio first.",
        );
      }
      return `Enhanced as version ${
        useStudioStore.getState().activeDocId?.slice(-4) ?? "new"
      } (${version.engine === "ai" ? "your provider" : "local rules"}).`;
    }
    case "prompt": {
      const provider = useSettingsStore.getState().settings.provider;
      if (!provider) {
        throw new Error(
          "No AI provider configured — add one in Settings to run prompt steps.",
        );
      }
      const activeDoc = studio.docs.find((d) => d.id === studio.activeDocId);
      const input = studio.draft.trim() || activeDoc?.original || "";
      const prompt = (step.prompt ?? "").replaceAll("{input}", input);
      const reply = await backend.completeText(
        provider,
        "You are GhostType's action runner. Execute the user's instruction precisely. Return only the requested output, no commentary.",
        prompt,
        "analysis",
        2048,
      );
      return reply.slice(0, 180);
    }
    case "navigate": {
      const view = step.view ?? "studio";
      useWorkspaceStore.getState().setView(view);
      return `Opened the ${view === "studio" ? "Document Studio" : "chat workspace"}.`;
    }
    case "compose": {
      const brief = (step.brief ?? "").trim() || studio.draft.trim();
      if (!brief) {
        throw new Error("Nothing to compose — add a brief in the action or a draft in the Studio.");
      }
      const version = await useStudioStore
        .getState()
        .runCompose(brief, step.composeType ?? "memo", step.composeLength ?? "standard");
      if (!version) {
        throw new Error(
          useStudioStore.getState().lastError ?? "The composition did not produce a document.",
        );
      }
      return `Composed a ${step.composeType ?? "memo"} (${version.engine === "ai" ? "AI" : "local scaffold"}).`;
    }
    case "skill": {
      const version = await useStudioStore.getState().runSkill(step.skillId ?? "summarize");
      if (!version) {
        throw new Error(
          useStudioStore.getState().lastError ?? "The skill had nothing to run on.",
        );
      }
      return `${step.skillId ?? "summarize"} applied (${version.engine === "ai" ? "AI" : "local rules"}).`;
    }
  }
}

// ------------------------------------------------------------------ Runner --

let pumping = false;

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      const next = useTasksStore
        .getState()
        .tasks.find((task) => task.status === "queued");
      if (!next) break;
      await runTask(next.id);
    }
  } finally {
    pumping = false;
  }
}

async function runTask(taskId: string) {
  const task = useTasksStore.getState().tasks.find((t) => t.id === taskId);
  if (!task) return;
  const action = useActionsStore
    .getState()
    .actions.find((a) => a.id === task.actionId);
  if (!action) {
    patchTask(taskId, {
      status: "failed",
      error: "The action was deleted before it could run.",
      endedAtMs: Date.now(),
    });
    return;
  }

  const steps: ActionStep[] = action.steps;
  patchTask(taskId, {
    status: "running",
    startedAtMs: task.startedAtMs ?? Date.now(),
    stepLabels: steps.map(stepSummary),
  });
  appendLog(taskId, "info", `Started “${action.name}”.`);
  useActionsStore.getState().noteRun(action.id);

  for (let index = task.currentStepIndex; index < steps.length; index += 1) {
    if (cancelRequests.has(taskId)) {
      cancelRequests.delete(taskId);
      patchTask(taskId, { status: "cancelled", endedAtMs: Date.now() });
      appendLog(taskId, "info", "Cancelled.");
      return;
    }
    if (pauseRequests.has(taskId)) {
      pauseRequests.delete(taskId);
      patchTask(taskId, { status: "paused", currentStepIndex: index });
      appendLog(taskId, "info", `Paused before step ${index + 1} — resume to continue.`);
      return;
    }

    patchTask(taskId, { status: "running", currentStepIndex: index });
    try {
      const result = await executeStep(steps[index]);
      patchTask(taskId, {
        progress: (index + 1) / steps.length,
        resultPreview: result ?? useTasksStore.getState().tasks.find((t) => t.id === taskId)?.resultPreview ?? null,
      });
      appendLog(taskId, "info", `Step ${index + 1} done — ${steps[index].kind}.`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "The step failed unexpectedly.";
      patchTask(taskId, { status: "failed", error: message, endedAtMs: Date.now() });
      appendLog(taskId, "error", message);
      notify(`“${action.name}” failed: ${message}`, "error", "task-failed");
      return;
    }
  }

  patchTask(taskId, { status: "completed", progress: 1, endedAtMs: Date.now() });
  appendLog(taskId, "info", "All steps completed.");
  notify(`“${action.name}” finished.`, "success", "task-complete");
}

// ------------------------------------------------------------------- Store --

export const useTasksStore = create<TasksState>()(
  persist(
    (set, get) => ({
      tasks: [],

      enqueue: (actionId) => {
        const action = useActionsStore
          .getState()
          .actions.find((a) => a.id === actionId);
        if (!action) return null;
        // Guardrail: the backlog stays short so nothing sits unnoticed.
        const waiting = get().tasks.filter(
          (task) => task.status === "queued" || task.status === "running",
        ).length;
        if (waiting >= GUARDRAILS.maxQueuedTasks) {
          notify(
            `Queue is full (${GUARDRAILS.maxQueuedTasks} tasks). Wait for one to finish first.`,
            "error",
          );
          return null;
        }
        const task: Task = {
          id: `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          actionId,
          actionName: action.name,
          status: "queued",
          stepLabels: action.steps.map(stepSummary),
          currentStepIndex: 0,
          progress: 0,
          logs: [{ tsMs: Date.now(), level: "info", message: "Queued." }],
          resultPreview: null,
          error: null,
          createdAtMs: Date.now(),
          startedAtMs: null,
          endedAtMs: null,
        };
        const tasks = [task, ...get().tasks].slice(0, MAX_TASKS);
        set({ tasks });
        void pump();
        return task.id;
      },

      pauseTask: (taskId) => {
        const task = get().tasks.find((t) => t.id === taskId);
        if (task?.status === "running") {
          pauseRequests.add(taskId);
          appendLog(taskId, "info", "Pause requested…");
        }
      },

      resumeTask: (taskId) => {
        const task = get().tasks.find((t) => t.id === taskId);
        if (task?.status !== "paused") return;
        patchTask(taskId, { status: "queued" });
        appendLog(taskId, "info", "Resumed.");
        void pump();
      },

      cancelTask: (taskId) => {
        const task = get().tasks.find((t) => t.id === taskId);
        if (!task) return;
        if (task.status === "running") {
          cancelRequests.add(taskId);
          return;
        }
        if (task.status === "queued" || task.status === "paused") {
          patchTask(taskId, { status: "cancelled", endedAtMs: Date.now() });
          appendLog(taskId, "info", "Cancelled.");
        }
      },

      retryTask: (taskId) => {
        const task = get().tasks.find((t) => t.id === taskId);
        if (!task) return;
        if (task.status === "running" || task.status === "queued") return;
        patchTask(taskId, {
          status: "queued",
          currentStepIndex: 0,
          progress: 0,
          error: null,
          resultPreview: null,
          startedAtMs: null,
          endedAtMs: null,
        });
        appendLog(taskId, "info", "Retrying from the first step.");
        void pump();
      },

      clearFinished: () => {
        set({
          tasks: get().tasks.filter(
            (t) =>
              t.status === "queued" ||
              t.status === "running" ||
              t.status === "paused",
          ),
        });
      },
    }),
    {
      name: "gt.tasks",
      partialize: (state) => ({ tasks: state.tasks }) as unknown as TasksState,
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        // Anything that was live when the app closed can't continue.
        const interrupted = state.tasks.some(
          (t) =>
            t.status === "running" || t.status === "queued" || t.status === "paused",
        );
        if (!interrupted) return;
        useTasksStore.setState({
          tasks: state.tasks.map((task) =>
            task.status === "running" ||
            task.status === "queued" ||
            task.status === "paused"
              ? {
                  ...task,
                  status: "failed" as TaskStatus,
                  error: "Interrupted when the app closed — retry to run it again.",
                  endedAtMs: Date.now(),
                  logs: [
                    ...task.logs,
                    {
                      tsMs: Date.now(),
                      level: "error" as const,
                      message: "Interrupted when the app closed — retry to run it again.",
                    },
                  ].slice(-MAX_LOGS),
                }
              : task,
          ),
        });
      },
    },
  ),
);

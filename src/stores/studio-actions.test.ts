import { beforeEach, describe, expect, it, vi } from "vitest";
import { useStudioStore } from "./studio-store";
import { useSettingsStore } from "./settings-store";
import { useWorkspaceStore } from "./workspace-store";
import { useActionsStore } from "./actions-store";
import { useTasksStore } from "./tasks-store";
import { BUILT_IN_ACTIONS } from "../lib/actions/types";

function resetStores() {
  useStudioStore.setState({
    docs: [],
    activeDocId: null,
    draft: "",
    presetId: "humanized",
    themeId: "obsidian-executive",
    enhancing: false,
    lastError: null,
  });
  useWorkspaceStore.setState({
    view: "chat",
    defaultPresetId: "humanized",
    notificationsEnabled: false,
    actionsOpen: false,
  });
  useTasksStore.setState({ tasks: [] });
  window.localStorage.setItem(
    "gt.usage",
    JSON.stringify({
      date: new Date().toISOString().slice(0, 10),
      aiCalls: 0,
      wordsTyped: 0,
    }),
  );
  useSettingsStore.setState({
    loaded: true,
    settings: {
      provider: null,
      theme: "dark",
      lastVoiceProfile: null,
    },
    presets: [],
    keyPresence: {},
    voiceProfiles: [],
    testing: false,
  });
}

const DRAFT = `Our launch plan could potentially be a huge milestone.
Revenue grew 18% in Q3.

- must send the announcement email`;

describe("studio store", () => {
  beforeEach(resetStores);

  it("enhances a draft into a saved document with a version", async () => {
    useStudioStore.getState().setDraft(DRAFT);
    const version = await useStudioStore.getState().runEnhance();

    expect(version).not.toBeNull();
    const state = useStudioStore.getState();
    expect(state.docs).toHaveLength(1);
    expect(state.docs[0].versions).toHaveLength(1);
    expect(state.activeDocId).toBe(state.docs[0].id);
    expect(state.docs[0].original).toBe(DRAFT);
    expect(state.draft).toBe("");
    expect(version?.engine).toBe("local");
  });

  it("re-runs an active document into a new version", async () => {
    useStudioStore.getState().setDraft(DRAFT);
    await useStudioStore.getState().runEnhance();
    useStudioStore.getState().setTheme("minimal-clean");
    await useStudioStore.getState().runEnhance({ rerunActive: true });

    const state = useStudioStore.getState();
    expect(state.docs).toHaveLength(1);
    expect(state.docs[0].versions).toHaveLength(2);
    expect(state.docs[0].versions[1].themeId).toBe("minimal-clean");
    expect(state.docs[0].activeVersionId).toBe(state.docs[0].versions[1].id);
  });

  it("refuses to enhance an empty draft with a helpful error", async () => {
    const version = await useStudioStore.getState().runEnhance();
    expect(version).toBeNull();
    expect(useStudioStore.getState().lastError).toMatch(/nothing to enhance/i);
  });

  it("switches versions and deletes documents", async () => {
    useStudioStore.getState().setDraft(DRAFT);
    await useStudioStore.getState().runEnhance();
    await useStudioStore.getState().runEnhance({ rerunActive: true });
    const doc = useStudioStore.getState().docs[0];

    useStudioStore.getState().setActiveVersion(doc.id, doc.versions[0].id);
    expect(useStudioStore.getState().docs[0].activeVersionId).toBe(doc.versions[0].id);

    useStudioStore.getState().removeDoc(doc.id);
    expect(useStudioStore.getState().docs).toHaveLength(0);
    expect(useStudioStore.getState().activeDocId).toBeNull();
  });
});

describe("studio compose + skills", () => {
  beforeEach(resetStores);

  it("composes a local scaffold document from a brief", async () => {
    const version = await useStudioStore
      .getState()
      .runCompose(
        "We're moving the Q3 launch to August 12 because QA needs two more weeks.",
        "memo",
        "standard",
      );
    expect(version).not.toBeNull();
    expect(version?.engine).toBe("local");
    const state = useStudioStore.getState();
    expect(state.docs).toHaveLength(1);
    expect(state.docs[0].versions).toHaveLength(1);
    expect(state.activeDocId).toBe(state.docs[0].id);
    expect(version?.markdown).toContain("## Decision");
  });

  it("refuses an empty or oversized brief with a clear error", async () => {
    expect(await useStudioStore.getState().runCompose("   ", "memo", "short")).toBeNull();
    expect(useStudioStore.getState().lastError).toMatch(/write a short brief/i);

    useStudioStore.getState().setDraft("");
    await useStudioStore.getState().runCompose("x".repeat(4001), "memo", "short");
    expect(useStudioStore.getState().lastError).toMatch(/too long/i);
  });

  it("runs a skill over the draft and stores it as a version", async () => {
    useStudioStore.getState().setDraft(
      "Revenue grew 18% in Q3. We hired two engineers and moved offices in March.",
    );
    const version = await useStudioStore.getState().runSkill("summarize");
    expect(version).not.toBeNull();
    expect(version?.engine).toBe("local");
    expect(version?.markdown).toContain("## Summary");
    expect(useStudioStore.getState().draft).toBe("");
  });

  it("skill steps in actions compose and summarize in the background", async () => {
    const created = useActionsStore.getState().addAction("Weekly wrap", [
      { id: "s1", kind: "compose", composeType: "project-update", composeLength: "short", brief: "Launch moved to August 12; QA needs two weeks." },
      { id: "s2", kind: "skill", skillId: "summarize" },
    ])!;
    const taskId = useTasksStore.getState().enqueue(created.id)!;

    await vi.waitFor(() => {
      expect(
        useTasksStore.getState().tasks.find((t) => t.id === taskId)?.status,
      ).toBe("completed");
    }, { timeout: 4000 });

    // The compose step created a document; the skill step added a version.
    const docs = useStudioStore.getState().docs;
    expect(docs).toHaveLength(1);
    expect(docs[0].versions.length).toBeGreaterThanOrEqual(2);
  });
});

describe("actions store", () => {
  beforeEach(resetStores);

  it("ships the built-in starter actions", () => {
    const actions = useActionsStore.getState().actions;
    expect(actions.some((a) => a.id === "builtin-polish")).toBe(true);
    expect(actions.some((a) => a.id === "builtin-executive")).toBe(true);
  });

  it("saves, tracks and removes custom actions", () => {
    const created = useActionsStore
      .getState()
      .addAction("My polish", [
        { id: "s1", kind: "apply_preset", presetId: "warm" },
        { id: "s2", kind: "navigate", view: "studio" },
      ]);
    expect(created).not.toBeNull();

    useActionsStore.getState().noteRun(created!.id);
    const stored = useActionsStore
      .getState()
      .actions.find((a) => a.id === created!.id);
    expect(stored?.runsCount).toBe(1);
    expect(stored?.lastRunMs).not.toBeNull();

    useActionsStore.getState().removeAction(created!.id);
    expect(
      useActionsStore.getState().actions.some((a) => a.id === created!.id),
    ).toBe(false);
  });

  it("rejects empty actions", () => {
    expect(useActionsStore.getState().addAction("  ", [])).toBeNull();
  });

  it("protects built-in actions from deletion", () => {
    useActionsStore.getState().removeAction(BUILT_IN_ACTIONS[0].id);
    expect(
      useActionsStore
        .getState()
        .actions.some((a) => a.id === BUILT_IN_ACTIONS[0].id),
    ).toBe(true);
  });
});

describe("task runner", () => {
  beforeEach(() => {
    resetStores();
    vi.restoreAllMocks();
  });

  it("runs a built-in action end to end and completes", async () => {
    useStudioStore.getState().setDraft(DRAFT);
    const taskId = useTasksStore.getState().enqueue("builtin-polish");
    expect(taskId).not.toBeNull();

    await vi.waitFor(() => {
      const task = useTasksStore.getState().tasks.find((t) => t.id === taskId);
      expect(task?.status).toBe("completed");
    }, { timeout: 4000 });

    const task = useTasksStore.getState().tasks.find((t) => t.id === taskId)!;
    expect(task.progress).toBe(1);
    expect(task.logs.some((l) => l.message.includes("All steps completed"))).toBe(true);
    // The polish step really produced a Studio document.
    expect(useStudioStore.getState().docs).toHaveLength(1);
    // The navigate step switched the workspace.
    expect(useWorkspaceStore.getState().view).toBe("studio");
  });

  it("fails cleanly when a prompt step has no provider", async () => {
    const created = useActionsStore.getState().addAction("Ask the model", [
      { id: "s1", kind: "prompt", prompt: "Summarize {input}." },
    ])!;
    const taskId = useTasksStore.getState().enqueue(created.id)!;

    await vi.waitFor(() => {
      const task = useTasksStore.getState().tasks.find((t) => t.id === taskId);
      expect(task?.status).toBe("failed");
    }, { timeout: 4000 });

    const task = useTasksStore.getState().tasks.find((t) => t.id === taskId)!;
    expect(task.error).toMatch(/no ai provider configured/i);
    expect(task.logs.some((l) => l.level === "error")).toBe(true);
  });

  it("allows retrying a failed task", async () => {
    const created = useActionsStore.getState().addAction("Ask the model", [
      { id: "s1", kind: "prompt", prompt: "Summarize {input}." },
    ])!;
    const taskId = useTasksStore.getState().enqueue(created.id)!;
    await vi.waitFor(() => {
      expect(
        useTasksStore.getState().tasks.find((t) => t.id === taskId)?.status,
      ).toBe("failed");
    }, { timeout: 4000 });

    useTasksStore.getState().retryTask(taskId);
    const task = useTasksStore.getState().tasks.find((t) => t.id === taskId)!;
    expect(["queued", "running", "failed"]).toContain(task.status);
    await vi.waitFor(() => {
      expect(
        useTasksStore.getState().tasks.find((t) => t.id === taskId)?.status,
      ).toBe("failed");
    }, { timeout: 4000 });
  });

  it("clears only finished tasks", async () => {
    const created = useActionsStore.getState().addAction("Go", [
      { id: "s1", kind: "navigate", view: "chat" },
    ])!;
    const taskId = useTasksStore.getState().enqueue(created.id)!;
    await vi.waitFor(() => {
      expect(
        useTasksStore.getState().tasks.find((t) => t.id === taskId)?.status,
      ).toBe("completed");
    }, { timeout: 4000 });

    useTasksStore.getState().clearFinished();
    expect(useTasksStore.getState().tasks).toHaveLength(0);
  });
});

import { describe, expect, it } from "vitest";
import {
  DEFAULT_SESSION_CONFIG,
  isLivePhase,
  isSetupComplete,
  useSessionStore,
} from "./session-store";
import type { ProgressReport } from "../types";

function reset() {
  useSessionStore.getState().resetSession();
}

describe("setup chips update the config", () => {
  it("starts with sane defaults", () => {
    reset();
    const { config } = useSessionStore.getState();
    expect(config).toEqual(DEFAULT_SESSION_CONFIG);
    expect(config.targetApp).toBe("word");
    expect(config.durationSecs).toBe(3600);
  });

  it("each chip setter patches exactly its field", () => {
    reset();
    const s = useSessionStore.getState();
    s.setTarget("excel");
    s.setDuration(null);
    s.setLoopMode("endless_refine");
    s.setSpeedGear("instant_finish");
    s.setVoiceStyle("punchy");
    const { config } = useSessionStore.getState();
    expect(config.targetApp).toBe("excel");
    expect(config.durationSecs).toBeNull();
    expect(config.loopMode).toBe("endless_refine");
    expect(config.speedGear).toBe("instant_finish");
    expect(config.voiceStyle).toBe("punchy");
  });
});

describe("isSetupComplete", () => {
  const content = { title: "Sloths", sourceText: "Sloths are quiet engineers." };

  it("requires content", () => {
    reset();
    expect(isSetupComplete(DEFAULT_SESSION_CONFIG, null)).toBe(false);
    expect(
      isSetupComplete(DEFAULT_SESSION_CONFIG, { title: "x", sourceText: "   " }),
    ).toBe(false);
    expect(isSetupComplete(DEFAULT_SESSION_CONFIG, content)).toBe(true);
  });

  it("requires a style sample for Style Clone", () => {
    reset();
    useSessionStore.getState().setVoiceStyle("style_clone");
    const config = useSessionStore.getState().config;
    expect(isSetupComplete(config, content)).toBe(false);

    useSessionStore.getState().setStyleSample("too short");
    expect(isSetupComplete(useSessionStore.getState().config, content)).toBe(false);

    useSessionStore
      .getState()
      .setStyleSample(
        "I write with short, warm sentences. I use contractions. I keep it human and simple.",
      );
    expect(isSetupComplete(useSessionStore.getState().config, content)).toBe(true);
  });
});

describe("live event ingestion", () => {
  it("tracks live phases", () => {
    expect(isLivePhase("working")).toBe(true);
    expect(isLivePhase("thinking")).toBe(true);
    expect(isLivePhase("paused_by_user")).toBe(true);
    expect(isLivePhase("idle")).toBe(false);
    expect(isLivePhase("complete")).toBe(false);
    expect(isLivePhase("failed")).toBe(false);
  });

  it("applyProgress stores the report and appends wpm history", () => {
    reset();
    const report = (wpm: number): ProgressReport => ({
      phase: "working",
      wpm,
      wordsTyped: 10,
      totalWords: 100,
      cellsFilled: 0,
      elapsedMs: 1000,
      remainingMs: 5000,
      chunkIndex: 0,
      totalChunks: 3,
      pass: 0,
    });
    useSessionStore.getState().applyProgress(report(61));
    useSessionStore.getState().applyProgress(report(72));
    const state = useSessionStore.getState();
    expect(state.progress).toEqual(report(72));
    expect(state.wpmHistory).toEqual([61, 72]);
    expect(state.running).toBe(true);
    expect(state.phase).toBe("working");
  });

  it("caps wpm history at 80 samples", () => {
    reset();
    for (let i = 0; i < 100; i++) {
      useSessionStore.getState().applyProgress({
        phase: "working",
        wpm: i,
        wordsTyped: 0,
        totalWords: 0,
        cellsFilled: 0,
        elapsedMs: 0,
        remainingMs: null,
        chunkIndex: 0,
        totalChunks: 1,
        pass: 0,
      });
    }
    expect(useSessionStore.getState().wpmHistory).toHaveLength(80);
    expect(useSessionStore.getState().wpmHistory[0]).toBe(20);
  });

  it("applyStatus flips the running flag and paused status is surfaced", () => {
    reset();
    useSessionStore.getState().applyStatus("working", null);
    expect(useSessionStore.getState().running).toBe(true);

    useSessionStore.getState().applyStatus("paused_by_user", "Froze on user input — resume any time.");
    const state = useSessionStore.getState();
    expect(state.running).toBe(true); // paused is still a live session
    expect(state.phase).toBe("paused_by_user");
    expect(state.logs.at(-1)?.message).toContain("Froze on user input");

    useSessionStore.getState().applyStatus("complete", null);
    expect(useSessionStore.getState().running).toBe(false);
  });

  it("applyInterrupted remembers the freeze reason", () => {
    reset();
    useSessionStore.getState().applyInterrupted({
      reason: "mouse_moved",
      cursor: [120, 340],
      chunkIndex: 2,
      cell: null,
      remainingMs: 1234,
    });
    expect(useSessionStore.getState().lastInterrupted?.reason).toBe("mouse_moved");
  });

  it("resetSession restores a clean slate", () => {
    reset();
    useSessionStore.getState().applyStatus("working", null);
    useSessionStore.getState().setActiveSession("sess-1");
    useSessionStore.getState().resetSession();
    const state = useSessionStore.getState();
    expect(state.phase).toBe("idle");
    expect(state.running).toBe(false);
    expect(state.activeSessionId).toBeNull();
    expect(state.wpmHistory).toHaveLength(0);
    expect(state.config).toEqual(DEFAULT_SESSION_CONFIG);
  });
});

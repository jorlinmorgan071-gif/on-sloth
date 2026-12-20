import { beforeEach, describe, expect, it } from "vitest";
import { useChatStore } from "./chat-store";
import type { AnalysisOutcome } from "../types";

const analysis: AnalysisOutcome = {
  summary: "A calm essay about sloths.",
  tone: "neutral",
  structure: "3 paragraphs",
  topic: "sloths",
  wordCount: 120,
  readingTimeSecs: 35,
  proposedChunks: 1,
  planSteps: ["split", "humanize", "type"],
  usedLocalAnalyzer: true,
};

beforeEach(() => {
  useChatStore.getState().clear();
});

describe("chat store", () => {
  it("starts empty and idle", () => {
    const state = useChatStore.getState();
    expect(state.messages).toHaveLength(0);
    expect(state.analyzing).toBe(false);
  });

  it("adds user text messages with ids", () => {
    const id = useChatStore.getState().addUserText("Hello there");
    expect(id).toBeTruthy();
    const messages = useChatStore.getState().messages;
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe("user");
    expect(messages[0].kind).toBe("text");
    expect(messages[0].text).toBe("Hello there");
  });

  it("ignores blank user input", () => {
    useChatStore.getState().addUserText("   \n  ");
    expect(useChatStore.getState().messages).toHaveLength(0);
  });

  it("carries analysis payloads", () => {
    useChatStore.getState().addAnalysis(analysis);
    const last = useChatStore.getState().messages.at(-1)!;
    expect(last.kind).toBe("analysis");
    expect(last.analysis?.wordCount).toBe(120);
  });

  it("carries file metadata for dropped attachments", () => {
    useChatStore.getState().addFile({
      name: "essay.pdf",
      kind: "pdf",
      sizeBytes: 12_345,
    });
    const last = useChatStore.getState().messages.at(-1)!;
    expect(last.kind).toBe("file");
    expect(last.file?.name).toBe("essay.pdf");
  });

  it("logs with a severity level", () => {
    useChatStore.getState().addLog("warn", "Paused by user input");
    const last = useChatStore.getState().messages.at(-1)!;
    expect(last.kind).toBe("log");
    expect(last.level).toBe("warn");
    expect(last.text).toContain("Paused");
  });

  it("toggles the analyzing flag", () => {
    useChatStore.getState().setAnalyzing(true);
    expect(useChatStore.getState().analyzing).toBe(true);
    useChatStore.getState().setAnalyzing(false);
    expect(useChatStore.getState().analyzing).toBe(false);
  });

  it("generates unique ids", () => {
    const a = useChatStore.getState().addUserText("one");
    const b = useChatStore.getState().addUserText("two");
    expect(a).not.toBe(b);
  });
});

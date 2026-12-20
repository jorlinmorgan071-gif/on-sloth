/**
 * The chat-first setup workspace: message history, live analysis, setup
 * chips and the composer. This component owns the conversation flow —
 * pasting/dropping content triggers analysis, then setup, then the
 * confirmed start of a live session.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Ghost } from "lucide-react";
import * as backend from "../../lib/backend";
import { firstWords } from "../../lib/format";
import { useChatStore } from "../../stores/chat-store";
import { useSessionStore } from "../../stores/session-store";
import { AnalysisCard } from "./analysis-card";
import { MessageBubble } from "./message-bubble";
import { PromptInput } from "./prompt-input";
import { SetupChips } from "./setup-chips";

export interface ChatPanelProps {
  /** Fired when the user confirms the setup — the shell morphs into the HUD. */
  onStartSession: () => void;
}

export function ChatPanel({ onStartSession }: ChatPanelProps) {
  const messages = useChatStore((s) => s.messages);
  const analyzing = useChatStore((s) => s.analyzing);
  const chat = useChatStore();
  const session = useSessionStore();
  const [draft, setDraft] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  // Keep the newest message in view.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, analyzing]);

  // Analyze the current source and present summary + setup chips.
  const runAnalysis = useCallback(
    async (sourceText: string, title: string) => {
      chat.setAnalyzing(true);
      session.setContent({ title, sourceText });
      try {
        const analysis = await backend.analyzeContent(sourceText);
        session.setAnalysis(analysis);
        chat.addAnalysis(analysis);
        chat.addSetup();
      } catch (error) {
        chat.addError(
          error instanceof Error ? error.message : "The analysis failed unexpectedly.",
        );
      } finally {
        chat.setAnalyzing(false);
      }
    },
    [chat, session],
  );

  const handleSend = useCallback(async () => {
    const text = draft.trim();
    if (!text || analyzing) return;

    // While a session runs, the composer becomes an instruction channel.
    if (session.running) {
      chat.addUserText(text);
      try {
        await backend.updateSessionInstruction(text);
        chat.addLog(
          "info",
          "Got it — I'll apply this at the next chunk boundary.",
        );
      } catch (error) {
        chat.addError(
          error instanceof Error ? error.message : "Could not deliver the instruction.",
        );
      }
      setDraft("");
      return;
    }

    // Otherwise this is (new) source content for the setup conversation.
    chat.addUserText(text);
    setDraft("");
    const title = firstWords(text, 6);
    await runAnalysis(text, title);
  }, [analyzing, chat, draft, runAnalysis, session]);

  const handleFilePicked = useCallback(
    async (file: File) => {
      if (analyzing) return;
      chat.addFile({
        name: file.name,
        kind: file.type.startsWith("image/")
          ? "image"
          : file.type === "application/pdf" || /\.pdf$/i.test(file.name)
            ? "pdf"
            : "text",
        sizeBytes: file.size,
      });
      chat.setAnalyzing(true);
      try {
        // In the Tauri webview, dropped files expose their on-disk path.
        const path = (file as File & { path?: string }).path;
        if (!path) {
          throw new Error(
            "This file's path isn't reachable — paste its text instead.",
          );
        }
        const ingested = await backend.readFile(path);
        let text = ingested.text ?? "";
        if (ingested.kind === "image" && ingested.imageBase64 && ingested.mime) {
          // Images go through the configured vision model (OCR).
          text = await backend.ocrImage(ingested.imageBase64, ingested.mime);
        }
        if (!text.trim()) {
          throw new Error("No text could be extracted from that file.");
        }
        await runAnalysis(text, firstWords(text, 6) || file.name);
      } catch (error) {
        chat.addError(
          error instanceof Error ? error.message : "Could not read that file.",
        );
      } finally {
        chat.setAnalyzing(false);
      }
    },
    [analyzing, chat, runAnalysis],
  );

  const hasContent = Boolean(session.content);

  return (
    <div className="relative mx-auto flex h-full w-full max-w-3xl flex-col px-4 sm:px-6">
      {/* Ambient glow behind the conversation. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-72 bg-gradient-to-b from-primary/8 via-transparent to-transparent blur-2xl"
      />

      <div className="flex-1 overflow-y-auto pt-6 pb-2 [scrollbar-width:thin]">
        {messages.length === 0 && !analyzing && <EmptyState />}
        <AnimatePresence initial={false}>
          <div className="flex flex-col gap-3.5">
            {messages.map((message) => (
              <motion.div
                key={message.id}
                layout
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.25, ease: "easeOut" }}
                className={
                  message.kind === "analysis" && message.analysis
                    ? "w-full"
                    : message.kind === "setup"
                      ? "w-full"
                      : ""
                }
              >
                {message.kind === "analysis" && message.analysis ? (
                  <AnalysisCard analysis={message.analysis} />
                ) : message.kind === "setup" ? (
                  <SetupChips onStart={onStartSession} />
                ) : (
                  <MessageBubble message={message} />
                )}
              </motion.div>
            ))}
          </div>
        </AnimatePresence>
        {analyzing && (
          <div className="mt-3.5 flex items-center gap-2 text-xs text-muted-foreground">
            <span className="h-2 w-2 animate-orb-pulse rounded-full bg-primary" />
            Reading the content…
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="pb-5 pt-2">
        <PromptInput
          value={draft}
          onChange={setDraft}
          onSend={handleSend}
          onFilePicked={handleFilePicked}
          busy={analyzing}
          placeholder={
            hasContent
              ? "Replace the source, or press Start above…"
              : "Paste your text, drop a file, or describe what to build…"
          }
        />
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center gap-3 pb-8 pt-16 text-center">
      <div className="glass glow-primary grid h-14 w-14 place-items-center rounded-2xl">
        <Ghost className="h-7 w-7 text-primary" />
      </div>
      <h2 className="text-lg font-semibold tracking-tight">
        Hi, I'm <span className="text-gradient">GhostType</span>.
      </h2>
      <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
        Give me an essay, a report, a spreadsheet of numbers — paste it, drop a
        PDF, or share a screenshot. I'll analyze it, propose a rewrite plan, and
        then type it into Word or Excel live, like a ghost sitting at your desk.
      </p>
    </div>
  );
}

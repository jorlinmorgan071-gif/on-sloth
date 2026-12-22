/**
 * The chat-first setup workspace: message history, live analysis, setup
 * chips and the composer. This component owns the conversation flow —
 * pasting/dropping content triggers analysis, then setup, then the
 * confirmed start of a live session.
 *
 * The welcome state is a premium hero: a Kokonut TypewriterTitle, the slow
 * showcase slideshow (Embla) and a one-click sample loader (Kokonut
 * GradientButton). The transcript scrolls through Lenis, synced to Motion's
 * frame loop.
 */
import { useCallback, useEffect, useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Ghost, Sparkles } from "lucide-react";
import * as backend from "../../lib/backend";
import { firstWords } from "../../lib/format";
import { SPRING_SNAPPY } from "../../lib/motion";
import { useSmoothScroll } from "../../hooks/use-smooth-scroll";
import { useChatStore } from "../../stores/chat-store";
import { useSessionStore } from "../../stores/session-store";
import GradientButton from "../kokonutui/gradient-button";
import TypewriterTitle from "../kokonutui/type-writer";
import { ShowcaseSlideshow } from "../showcase/showcase-slideshow";
import { AnalysisCard } from "./analysis-card";
import { MessageBubble } from "./message-bubble";
import { PromptInput } from "./prompt-input";
import { SetupChips } from "./setup-chips";

export interface ChatPanelProps {
  /** Fired when the user confirms the setup — the shell morphs into the HUD. */
  onStartSession: () => void;
}

/** A built-in demo essay so the whole flow can be tried in one click. */
const SAMPLE_ESSAY = `# The Quiet Engineers of the Canopy

Sloths are quiet engineers of the forest canopy. They move slowly through the
branches, but they shape entire ecosystems. Algae grows in their fur, moths
raise their young in it, and the trees below them depend on the slow traffic
of nutrients that sloths carry.

They do not hurry, and they do not need to. A sloth's metabolism runs at a
pace that lets it live on leaves most animals cannot digest. Its grip is so
strong that it hangs from a branch long after it has fallen asleep. Nature
did not build the sloth for speed; it built the sloth for patience.

The forest is louder, faster, and hungrier than the sloth, yet the sloth
outlasts it all. It reminds us that doing the work calmly, at a human pace,
is not a weakness. It is a strategy.`;

/** Read a File as base64 (no on-disk path needed). */
async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const CHUNK = 0x8000; // avoid call-stack limits on large files
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function ChatPanel({ onStartSession }: ChatPanelProps) {
  const messages = useChatStore((s) => s.messages);
  const analyzing = useChatStore((s) => s.analyzing);
  const draft = useChatStore((s) => s.draft);
  const setDraft = useChatStore((s) => s.setDraft);
  const chat = useChatStore();
  const session = useSessionStore();
  const scrollRef = useRef<HTMLDivElement>(null);
  const { scrollToBottom } = useSmoothScroll(scrollRef);

  // Keep the newest message in view (Lenis-smoothed when available).
  useEffect(() => {
    scrollToBottom();
  }, [messages.length, analyzing, scrollToBottom]);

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
  }, [analyzing, chat, draft, runAnalysis, session, setDraft]);

  const handleFilePicked = useCallback(
    async (file: File) => {
      if (analyzing) return;
      const isImage =
        file.type.startsWith("image/") ||
        /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
      chat.addFile({
        name: file.name,
        kind: isImage
          ? "image"
          : file.type === "application/pdf" || /\.pdf$/i.test(file.name)
            ? "pdf"
            : "text",
        sizeBytes: file.size,
      });
      chat.setAnalyzing(true);
      try {
        // Read the file's bytes right here in the webview and hand them to
        // the backend. Dropped files no longer depend on on-disk paths
        // (which made photos fail on real machines) — text, PDFs and images
        // all travel the same route.
        const base64 = await fileToBase64(file);
        const ingested = await backend.ingestBytes(file.name, base64);
        let text = ingested.text ?? "";
        if (ingested.kind === "image" && ingested.imageBase64 && ingested.mime) {
          // Images are read with local Windows OCR first, then the
          // configured vision provider.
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

  const handleSample = useCallback(() => {
    if (analyzing) return;
    void runAnalysis(SAMPLE_ESSAY, "The Quiet Engineers of the Canopy");
  }, [analyzing, runAnalysis]);

  const hasContent = Boolean(session.content);

  return (
    <div className="relative mx-auto flex h-full w-full max-w-3xl flex-col px-4 sm:px-6">
      {/* Ambient glow behind the conversation. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-72 bg-gradient-to-b from-primary/8 via-transparent to-transparent blur-2xl"
      />

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto pt-6 pb-2 [scrollbar-width:thin]"
      >
        {messages.length === 0 && !analyzing && (
          <EmptyState onSample={handleSample} />
        )}
        <AnimatePresence initial={false}>
          <div className="flex flex-col gap-3.5">
            {messages.map((message) => (
              <motion.div
                key={message.id}
                layout
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={SPRING_SNAPPY}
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
        <div className="h-1" />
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

function EmptyState({ onSample }: { onSample: () => void }) {
  const reduced = useReducedMotion();
  return (
    <div className="flex flex-col gap-6 pb-8 pt-10">
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="glass glow-primary grid h-14 w-14 place-items-center rounded-2xl">
          <Ghost className="h-7 w-7 text-primary" />
        </div>
        <h2 className="text-lg font-semibold tracking-tight">
          Hi, I'm <span className="text-gradient">GhostType</span>.
        </h2>
        <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
          Give me an essay, a report, or a spreadsheet of numbers — paste it,
          drop a PDF, or share a screenshot. I'll analyze it, propose a
          rewrite plan, and then
        </p>
        <TypewriterTitle
          as="p"
          className="mt-1 min-h-7 max-w-xl justify-center text-sm"
          textClassName="text-[13px] font-medium text-primary"
          sequences={[
            { text: "type it into Word, live.", deleteAfter: true },
            { text: "build it in Excel with formulas.", deleteAfter: true },
            { text: "keep improving it until the timer ends.", deleteAfter: false },
          ]}
          typingSpeed={46}
          typos={!reduced}
          seed={7}
        />
      </div>

      <ShowcaseSlideshow className="mx-auto w-full max-w-2xl" />

      <div className="flex flex-wrap items-center justify-center gap-3">
        <GradientButton
          variant="purple"
          icon={<Sparkles className="h-4 w-4" />}
          label="Load a sample essay"
          onClick={onSample}
        />
        <span className="text-xs text-muted-foreground/70">
          …or paste your own text below
        </span>
      </div>
    </div>
  );
}

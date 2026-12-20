/**
 * The Document Studio. Two modes:
 *  • Enhance — paste, drop or type a rough draft, pick a refinement preset
 *    (the humanizer rulebook strengths) and a luxury theme, and polish it.
 *  • Compose — write a short brief and a brand-new document is drafted
 *    (AI online, local scaffold offline), ready to type into Word, Excel
 *    or PowerPoint with one click.
 * Plus AI skills over the current draft (summarize / proofread / outline /
 * tighten), live themed preview, before/after compare, version history and
 * one-click exports (copy, Markdown, print-ready HTML, DOCX).
 */
import { useCallback, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlignLeft,
  ArrowRightLeft,
  Check,
  Clipboard,
  Code2,
  Eye,
  AlertTriangle,
  FileCode2,
  FileDown,
  FileSpreadsheet,
  FileText,
  FileType,
  ListChecks,
  Presentation,
  Scissors,
  SpellCheck,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { REFINEMENT_PRESETS } from "../../lib/humanizer/presets";
import { countHumanizerSignals } from "../../lib/humanizer/local-refine";
import { themeById, STUDIO_THEMES } from "../../lib/studio/themes";
import { COMPOSE_TEMPLATES, type ComposeLength, type ComposeTypeId } from "../../lib/studio/compose";
import { SKILLS } from "../../lib/skills/skills";
import { MarkdownPreview } from "../../lib/studio/markdown";
import {
  copyTextToClipboard,
  exportDocxFile,
  exportHtmlFile,
  exportMarkdownFile,
  markdownToPlainText,
} from "../../lib/studio/export";
import { SPRING_SNAPPY } from "../../lib/motion";
import { useSettingsStore } from "../../stores/settings-store";
import { useStudioStore } from "../../stores/studio-store";
import { launchSession } from "../../stores/ui-store";
import ParticleButton from "../kokonutui/particle-button";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";

type StudioMode = "enhance" | "compose";

const COMPOSE_LENGTHS: Array<{ id: ComposeLength; label: string }> = [
  { id: "short", label: "Short" },
  { id: "standard", label: "Standard" },
  { id: "thorough", label: "Thorough" },
];

const SKILL_ICONS = {
  summarize: AlignLeft,
  proofread: SpellCheck,
  outline: ListChecks,
  tighten: Scissors,
} as const;

const TYPE_LIVE_TARGETS = [
  { app: "word", label: "Type into Microsoft Word", icon: FileText },
  { app: "excel", label: "Type into Microsoft Excel", icon: FileSpreadsheet },
  { app: "powerpoint", label: "Type into Microsoft PowerPoint", icon: Presentation },
] as const;

type PreviewMode = "preview" | "source" | "compare";

const PREVIEW_MODES: Array<{ id: PreviewMode; label: string; icon: typeof Eye }> = [
  { id: "preview", label: "Preview", icon: Eye },
  { id: "source", label: "Source", icon: Code2 },
  { id: "compare", label: "Before / After", icon: ArrowRightLeft },
];

export function StudioPanel() {
  const draft = useStudioStore((s) => s.draft);
  const setDraft = useStudioStore((s) => s.setDraft);
  const presetId = useStudioStore((s) => s.presetId);
  const setPreset = useStudioStore((s) => s.setPreset);
  const themeId = useStudioStore((s) => s.themeId);
  const setTheme = useStudioStore((s) => s.setTheme);
  const enhancing = useStudioStore((s) => s.enhancing);
  const lastError = useStudioStore((s) => s.lastError);
  const runEnhance = useStudioStore((s) => s.runEnhance);
  const runCompose = useStudioStore((s) => s.runCompose);
  const runSkill = useStudioStore((s) => s.runSkill);
  const docs = useStudioStore((s) => s.docs);
  const activeDocId = useStudioStore((s) => s.activeDocId);
  const setActiveDoc = useStudioStore((s) => s.setActiveDoc);
  const setActiveVersion = useStudioStore((s) => s.setActiveVersion);
  const removeDoc = useStudioStore((s) => s.removeDoc);

  const provider = useSettingsStore((s) => s.settings.provider);

  const [mode, setMode] = useState<PreviewMode>("preview");
  const [studioMode, setStudioMode] = useState<StudioMode>("enhance");
  const [brief, setBrief] = useState("");
  const [composeType, setComposeType] = useState<ComposeTypeId>("memo");
  const [composeLength, setComposeLength] = useState<ComposeLength>("standard");
  const [typing, setTyping] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const activeDoc = useMemo(
    () => docs.find((d) => d.id === activeDocId) ?? null,
    [docs, activeDocId],
  );
  const activeVersion =
    activeDoc?.versions.find((v) => v.id === activeDoc.activeVersionId) ??
    activeDoc?.versions.at(-1) ??
    null;
  const theme = themeById(activeVersion?.themeId ?? themeId);

  const draftWords = useMemo(
    () => draft.trim().split(/\s+/).filter(Boolean).length,
    [draft],
  );
  const draftSignals = useMemo(
    () => (draft.trim() ? countHumanizerSignals(draft) : 0),
    [draft],
  );

  // ------------------------------------------------------------- File input --

  const ingestFile = useCallback(
    async (file: globalThis.File) => {
      const name = file.name.toLowerCase();
      if (name.endsWith(".txt") || name.endsWith(".md")) {
        return await file.text();
      }
      if (name.endsWith(".docx")) {
        const mammoth = await import("mammoth");
        const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
        if (!result.value.trim()) throw new Error("That DOCX has no extractable text.");
        return result.value;
      }
      throw new Error("Drop a .txt, .md or .docx file — or paste the text directly.");
    },
    [],
  );

  const handleFiles = useCallback(
    async (files: FileList | globalThis.File[] | null) => {
      const file = files?.[0];
      if (!file) return;
      setReadingFile(true);
      setDraft("");
      try {
        const text = await ingestFile(file);
        setDraft(text);
      } catch (error) {
        useStudioStore.setState({
          lastError:
            error instanceof Error ? error.message : "Could not read that file.",
        });
      } finally {
        setReadingFile(false);
      }
    },
    [ingestFile, setDraft],
  );

  // -------------------------------------------------------------- Exporting --

  const exportTitle = activeDoc?.title ?? "document";

  const handleCopy = useCallback(async () => {
    if (!activeVersion) return;
    const ok = await copyTextToClipboard(activeVersion.markdown);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  }, [activeVersion]);

  const handleTypeLive = useCallback(async (app: "word" | "excel" | "powerpoint") => {
    if (!activeVersion || !activeDoc) return;
    setTyping(true);
    try {
      await launchSession(
        {
          title: activeDoc.title,
          sourceText: markdownToPlainText(activeVersion.markdown),
        },
        app,
      );
    } finally {
      setTyping(false);
    }
  }, [activeVersion, activeDoc]);

  const handleDocx = useCallback(async () => {
    if (!activeVersion) return;
    try {
      await exportDocxFile(exportTitle, activeVersion.markdown, themeById(activeVersion.themeId));
    } catch (error) {
      useStudioStore.setState({
        lastError: error instanceof Error ? error.message : "The DOCX export failed.",
      });
    }
  }, [activeVersion, exportTitle]);

  // ------------------------------------------------------------------ Render --

  const engineBadge = activeVersion ? (
    <Badge variant={activeVersion.engine === "ai" ? "success" : "default"}>
      {activeVersion.engine === "ai"
        ? `AI · ${provider?.id ?? "provider"}`
        : "Local rules"}
    </Badge>
  ) : null;

  return (
    <div className="mx-auto flex h-full w-full max-w-6xl flex-col px-4 pb-5 sm:px-6">
      {/* Toolbar: mode + presets + theme picker + enhance */}
      <div className="flex flex-wrap items-center gap-2 pt-5 pb-3">
        <div className="flex items-center gap-1 rounded-full glass p-1" role="tablist" aria-label="Studio mode">
          {([
            { id: "enhance", label: "Enhance", icon: Sparkles },
            { id: "compose", label: "Compose", icon: Wand2 },
          ] as const).map(({ id, label, icon: Icon }) => {
            const active = studioMode === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStudioMode(id)}
                className={cn(
                  "relative cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="studio-mode-pill"
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 rounded-full bg-glass-strong shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
                  />
                )}
                <span className="relative flex items-center gap-1.5">
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </span>
              </button>
            );
          })}
        </div>

        {studioMode === "enhance" && (
        <div className="flex flex-wrap items-center gap-1 rounded-full glass p-1">
          {REFINEMENT_PRESETS.map((preset) => {
            const active = preset.id === presetId;
            return (
              <button
                key={preset.id}
                type="button"
                title={preset.description}
                aria-pressed={active}
                onClick={() => setPreset(preset.id)}
                className={cn(
                  "relative cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                  active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="studio-preset-pill"
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 rounded-full bg-primary/80"
                  />
                )}
                <span className="relative">{preset.label}</span>
              </button>
            );
          })}
        </div>
        )}

        <div className="flex flex-wrap items-center gap-1 rounded-full glass p-1">
          {STUDIO_THEMES.map((t) => {
            const active = t.id === themeId;
            return (
              <button
                key={t.id}
                type="button"
                title={t.description}
                aria-pressed={active}
                onClick={() => setTheme(t.id)}
                className={cn(
                  "relative flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                  active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="studio-theme-pill"
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 rounded-full bg-accent/70"
                  />
                )}
                <span
                  aria-hidden
                  className="relative h-2 w-2 rounded-full"
                  style={{ background: t.palette.accent }}
                />
                <span className="relative">{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="ml-auto flex items-center gap-2">
          {studioMode === "enhance" && activeDoc && (
            <Button
              size="sm"
              variant="secondary"
              disabled={enhancing}
              onClick={() => void runEnhance({ rerunActive: true })}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Re-run
            </Button>
          )}
          {studioMode === "enhance" ? (
            <ParticleButton
              size="sm"
              icon={<Sparkles className="h-3.5 w-3.5" />}
              pendingLabel="Polishing…"
              successLabel="Done"
              disabled={enhancing || (!draft.trim() && !activeDoc)}
              onClick={() => runEnhance()}
              className="btn-glass bg-gradient-to-r from-primary to-accent text-primary-foreground"
            >
              Enhance
            </ParticleButton>
          ) : (
            <ParticleButton
              size="sm"
              icon={<Wand2 className="h-3.5 w-3.5" />}
              pendingLabel="Composing…"
              successLabel="Done"
              disabled={enhancing || !brief.trim()}
              onClick={() => runCompose(brief, composeType, composeLength)}
              className="btn-glass bg-gradient-to-r from-primary to-accent text-primary-foreground"
            >
              Compose
            </ParticleButton>
          )}
        </div>
      </div>

      {/* Saved documents switcher */}
      {docs.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5 pb-2">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
            Saved
          </span>
          {docs.map((doc) => (
            <button
              key={doc.id}
              type="button"
              aria-pressed={doc.id === activeDocId}
              onClick={() => setActiveDoc(doc.id)}
              className={cn(
                "max-w-44 cursor-pointer truncate rounded-full px-3 py-1 text-[11px] font-medium transition-colors",
                doc.id === activeDocId
                  ? "bg-primary/20 text-primary"
                  : "text-muted-foreground hover:bg-glass hover:text-foreground",
              )}
            >
              {doc.title}
            </button>
          ))}
        </div>
      )}

      {/* Editor + preview */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        {/* ---------------------------------------------------------- Editor */}
        <section
          aria-label="Draft editor"
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void handleFiles(e.dataTransfer.files);
          }}
          className={cn(
            "card-glass relative flex min-h-[280px] flex-col rounded-2xl p-3 transition-shadow",
            dragOver && "ring-2 ring-ring",
          )}
        >
          {studioMode === "enhance" ? (
            <>
              <div className="flex items-center justify-between px-1 pb-2">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <FileText className="h-3.5 w-3.5" />
                  Your draft
                </div>
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground/80">
                  {draftSignals > 0 && (
                    <span
                      title="Sentences matching humanizer rules"
                      className="rounded-full bg-warning/15 px-2 py-0.5 text-warning"
                    >
                      {draftSignals} AI tells
                    </span>
                  )}
                  {draftWords > 0 && <span>{draftWords} words</span>}
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    className="cursor-pointer rounded-full px-2 py-0.5 transition-colors hover:bg-glass hover:text-foreground"
                  >
                    Upload
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".txt,.md,.docx"
                    className="hidden"
                    onChange={(e) => {
                      void handleFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>

              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  "Paste rough notes, a draft, or meeting minutes here…\n\nDrop a .txt, .md or .docx file — or type directly."
                }
                spellCheck={false}
                aria-label="Draft editor"
                className="min-h-0 flex-1 resize-none rounded-xl bg-transparent p-2 text-sm leading-relaxed outline-none placeholder:text-muted-foreground/50"
              />

              {/* One-click AI skills over the draft */}
              <div className="flex flex-wrap items-center gap-1.5 pt-2">
                <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                  Skills
                </span>
                {SKILLS.map((skill) => {
                  const Icon = SKILL_ICONS[skill.id];
                  return (
                    <button
                      key={skill.id}
                      type="button"
                      title={skill.description}
                      aria-label={`Run skill ${skill.label}`}
                      disabled={enhancing}
                      onClick={() => void runSkill(skill.id)}
                      className="flex cursor-pointer items-center gap-1 rounded-full border border-border bg-glass px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-all hover:border-primary/40 hover:text-foreground active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Icon className="h-3 w-3" />
                      {skill.label}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between px-1 pb-2">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Wand2 className="h-3.5 w-3.5" />
                  Your brief
                </div>
                <span className="text-[11px] text-muted-foreground/80">
                  What should this document say?
                </span>
              </div>

              <textarea
                value={brief}
                onChange={(e) => setBrief(e.target.value)}
                placeholder={
                  "e.g. We're moving the Q3 launch to August 12 because QA needs two more weeks. Marketing needs the new date today. Budget stays at 40k."
                }
                spellCheck={false}
                aria-label="Compose brief"
                className="min-h-[64px] flex-1 resize-none rounded-xl bg-transparent p-2 text-sm leading-relaxed outline-none placeholder:text-muted-foreground/50"
              />

              <div className="flex flex-wrap items-center gap-1.5 pt-2">
                <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                  Type
                </span>
                {COMPOSE_TEMPLATES.map((template) => {
                  const active = template.id === composeType;
                  return (
                    <button
                      key={template.id}
                      type="button"
                      title={template.description}
                      aria-pressed={active}
                      onClick={() => setComposeType(template.id)}
                      className={cn(
                        "cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
                        active
                          ? "bg-primary/20 text-primary"
                          : "text-muted-foreground hover:bg-glass hover:text-foreground",
                      )}
                    >
                      {template.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                  Length
                </span>
                {COMPOSE_LENGTHS.map((option) => {
                  const active = option.id === composeLength;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setComposeLength(option.id)}
                      className={cn(
                        "cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
                        active
                          ? "bg-accent/20 text-accent"
                          : "text-muted-foreground hover:bg-glass hover:text-foreground",
                      )}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>

              <p className="pt-1.5 text-[11px] leading-relaxed text-muted-foreground/70">
                AI drafts it when a provider is connected; offline, a structured
                scaffold from this brief is built instead — every section placed,
                your facts kept, with guidance for what to add.
              </p>
            </>
          )}

          {readingFile && (
            <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 rounded-b-2xl bg-background/80 px-4 py-2 text-xs text-muted-foreground backdrop-blur-sm">
              <span className="h-2 w-2 animate-orb-pulse rounded-full bg-primary" />
              Reading file…
            </div>
          )}

          {/* Version history strip */}
          {activeDoc && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
              <span className="px-1 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                {activeDoc.title}
              </span>
              {[...activeDoc.versions].reverse().map((version, index) => {
                const active = version.id === activeVersion?.id;
                const number = activeDoc.versions.length - index;
                return (
                  <button
                    key={version.id}
                    type="button"
                    title={`${version.engine === "ai" ? "AI" : "Local"} · ${
                      REFINEMENT_PRESETS.find((p) => p.id === version.presetId)?.label ?? version.presetId
                    } · ${themeById(version.themeId).label}`}
                    aria-pressed={active}
                    onClick={() => setActiveVersion(activeDoc.id, version.id)}
                    className={cn(
                      "cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
                      active
                        ? "bg-primary/20 text-primary"
                        : "text-muted-foreground hover:bg-glass hover:text-foreground",
                    )}
                  >
                    v{number}
                  </button>
                );
              })}
              <button
                type="button"
                aria-label={`Delete ${activeDoc.title}`}
                onClick={() => removeDoc(activeDoc.id)}
                className="ml-auto cursor-pointer rounded-full p-1.5 text-muted-foreground/60 transition-colors hover:bg-destructive/15 hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </section>

        {/* --------------------------------------------------------- Preview */}
        <section aria-label="Document preview" className="card-glass flex min-h-[280px] flex-col rounded-2xl p-3">
          <div className="flex flex-wrap items-center gap-2 px-1 pb-2">
            <div className="flex items-center gap-1 rounded-full glass p-1">
              {PREVIEW_MODES.map((m) => {
                const Icon = m.icon;
                const active = m.id === mode;
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setMode(m.id)}
                    className={cn(
                      "relative cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
                      active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="studio-preview-mode"
                        transition={SPRING_SNAPPY}
                        className="absolute inset-0 rounded-full bg-glass-strong"
                      />
                    )}
                    <span className="relative flex items-center gap-1">
                      <Icon className="h-3 w-3" />
                      {m.label}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="ml-auto flex items-center gap-2">
              <div className="flex items-center gap-0.5 rounded-full border border-border bg-glass px-1 py-0.5">
                {TYPE_LIVE_TARGETS.map(({ app, label, icon: Icon }) => (
                  <button
                    key={app}
                    type="button"
                    title={label}
                    aria-label={label}
                    disabled={!activeVersion || typing}
                    onClick={() => void handleTypeLive(app)}
                    className="cursor-pointer rounded-full p-1.5 text-muted-foreground transition-all hover:bg-glass-strong hover:text-foreground active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                ))}
              </div>
              {engineBadge}
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Copy markdown to clipboard"
                disabled={!activeVersion}
                onClick={() => void handleCopy()}
              >
                {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Clipboard className="h-3.5 w-3.5" />}
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Download as Markdown"
                title="Download .md"
                disabled={!activeVersion}
                onClick={() => activeVersion && exportMarkdownFile(exportTitle, activeVersion.markdown)}
              >
                <FileCode2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Download print-ready HTML"
                title="Download .html"
                disabled={!activeVersion}
                onClick={() =>
                  activeVersion &&
                  exportHtmlFile(exportTitle, activeVersion.markdown, themeById(activeVersion.themeId))
                }
              >
                <FileDown className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Download as DOCX"
                title="Download .docx"
                disabled={!activeVersion}
                onClick={() => void handleDocx()}
              >
                <FileType className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto rounded-xl [scrollbar-width:thin]">
            <AnimatePresence mode="wait">
              {!activeVersion ? (
                <motion.div
                  key="empty"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center"
                >
                  <div className="glass glow-primary grid h-14 w-14 place-items-center rounded-2xl">
                    <Sparkles className="h-6 w-6 text-primary" />
                  </div>
                  <p className="text-sm font-medium">Your polished document appears here</p>
                  <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
                    Paste a draft and press Enhance — or switch to Compose and write a
                    brief for a brand-new document. The result reads like a person wrote
                    it, exports to Markdown, HTML or DOCX, and can be typed live into
                    Word, Excel or PowerPoint.
                  </p>
                </motion.div>
              ) : mode === "preview" ? (
                <motion.div
                  key={`preview-${activeVersion.id}-${theme.id}`}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={SPRING_SNAPPY}
                  className={cn("m-1.5 p-5 sm:p-7", theme.preview.surface)}
                >
                  <MarkdownPreview markdown={activeVersion.markdown} theme={theme} />
                </motion.div>
              ) : mode === "source" ? (
                <motion.pre
                  key={`source-${activeVersion.id}`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="h-full overflow-auto rounded-xl bg-black/40 p-4 font-mono text-xs leading-relaxed text-foreground/90"
                >
                  {activeVersion.markdown}
                </motion.pre>
              ) : (
                <motion.div
                  key={`compare-${activeVersion.id}`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="grid h-full grid-cols-1 gap-2 p-1 sm:grid-cols-2"
                >
                  <div className="flex min-w-0 flex-col rounded-xl border border-dashed border-border p-3">
                    <p className="pb-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                      Before — the original
                    </p>
                    <div className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                      {activeDoc?.original}
                    </div>
                  </div>
                  <div className={cn("flex min-w-0 flex-col rounded-xl p-3", theme.preview.surface)}>
                    <p className="pb-2 text-[10px] font-semibold uppercase tracking-widest opacity-70">
                      After — {theme.label}
                    </p>
                    <div className="min-h-0 flex-1 overflow-y-auto">
                      <MarkdownPreview markdown={activeVersion.markdown} theme={theme} />
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </section>
      </div>

      {/* Inline error / notice */}
      <AnimatePresence>
        {lastError && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            className="mt-3 flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-xs text-warning"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {lastError}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}


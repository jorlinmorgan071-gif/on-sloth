/**
 * The Document Studio store: enhanced documents with full version history,
 * persisted to localStorage. Each enhancement appends a version (markdown +
 * preset + theme + engine) so any previous render stays one click away and
 * "before vs after" is always available.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { EnhanceEngine } from "../lib/studio/enhance";
import { enhanceDocument } from "../lib/studio/enhance";
import {
  composeDocument,
  type ComposeLength,
  type ComposeTypeId,
} from "../lib/studio/compose";
import { runSkill, skillById, type SkillId } from "../lib/skills/skills";
import { GUARDRAILS } from "../lib/usage";
import type { StudioThemeId } from "../lib/studio/themes";
import type { RefinementPresetId } from "../lib/humanizer/presets";
import { useSettingsStore } from "./settings-store";

export interface DocVersion {
  id: string;
  presetId: RefinementPresetId;
  themeId: StudioThemeId;
  markdown: string;
  engine: EnhanceEngine;
  appliedRules: string[];
  createdAtMs: number;
}

export interface StudioDoc {
  id: string;
  title: string;
  /** The untouched source text the versions were generated from. */
  original: string;
  createdAtMs: number;
  versions: DocVersion[];
  activeVersionId: string | null;
}

interface StudioState {
  docs: StudioDoc[];
  activeDocId: string | null;
  /** Input being composed in the editor pane. */
  draft: string;
  presetId: RefinementPresetId;
  themeId: StudioThemeId;
  enhancing: boolean;
  lastError: string | null;

  setDraft: (text: string) => void;
  setPreset: (id: RefinementPresetId) => void;
  setTheme: (id: StudioThemeId) => void;
  /** Enhance the draft (or re-run an active document's original). */
  runEnhance: (opts?: { rerunActive?: boolean }) => Promise<DocVersion | null>;
  /** Compose a brand-new document from a brief (AI or local scaffold). */
  runCompose: (brief: string, typeId: ComposeTypeId, length: ComposeLength) => Promise<DocVersion | null>;
  /** Run an AI skill over the draft (or the active document). */
  runSkill: (skillId: SkillId) => Promise<DocVersion | null>;
  setActiveDoc: (id: string | null) => void;
  setActiveVersion: (docId: string, versionId: string) => void;
  removeDoc: (id: string) => void;
}

/** Store a new document, honoring the history cap (oldest falls off). */
function capDocuments(docs: StudioDoc[]): StudioDoc[] {
  return docs.slice(0, GUARDRAILS.maxDocumentsKept);
}

const uid = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function titleOf(markdown: string, fallback: string): string {
  const heading = /^#\s+(.+)$/m.exec(markdown);
  return heading?.[1]?.trim() || fallback;
}

export const useStudioStore = create<StudioState>()(
  persist(
    (set, get) => ({
      docs: [],
      activeDocId: null,
      draft: "",
      presetId: "humanized",
      themeId: "obsidian-executive",
      enhancing: false,
      lastError: null,

      setDraft: (text) => set({ draft: text }),
      setPreset: (presetId) => set({ presetId }),
      setTheme: (themeId) => set({ themeId }),

      runEnhance: async (opts) => {
        const state = get();
        if (state.enhancing) return null;
        const active = state.docs.find((d) => d.id === state.activeDocId);
        const text = opts?.rerunActive && active ? active.original : state.draft.trim();
        if (!text) {
          set({ lastError: "Paste or drop some text first — there's nothing to enhance yet." });
          return null;
        }
        const provider = useSettingsStore.getState().settings.provider;
        set({ enhancing: true, lastError: null });
        try {
          const result = await enhanceDocument(text, state.presetId, state.themeId, provider);
          const title = titleOf(result.markdown, active?.title ?? "Untitled document");
          const version: DocVersion = {
            id: uid("ver"),
            presetId: state.presetId,
            themeId: state.themeId,
            markdown: result.markdown,
            engine: result.engine,
            appliedRules: result.appliedRules,
            createdAtMs: Date.now(),
          };
          if (opts?.rerunActive && active) {
            set({
              docs: state.docs.map((doc) =>
                doc.id === active.id
                  ? { ...doc, versions: [...doc.versions, version], activeVersionId: version.id }
                  : doc,
              ),
              enhancing: false,
            });
            return version;
          } else {
            const doc: StudioDoc = {
              id: uid("doc"),
              title,
              original: text,
              createdAtMs: Date.now(),
              versions: [version],
              activeVersionId: version.id,
            };
            set({
              docs: [doc, ...state.docs],
              activeDocId: doc.id,
              draft: "",
              enhancing: false,
            });
            return version;
          }
        } catch (error) {
          set({
            enhancing: false,
            lastError:
              error instanceof Error ? error.message : "The enhancement failed unexpectedly.",
          });
          return null;
        }
      },

      runCompose: async (brief, typeId, length) => {
        const state = get();
        if (state.enhancing) return null;
        const trimmed = brief.trim();
        if (!trimmed) {
          set({ lastError: "Write a short brief first — what should this document say?" });
          return null;
        }
        if (trimmed.length > GUARDRAILS.maxBriefChars) {
          set({
            lastError: `Brief is too long (${trimmed.length} chars, max ${GUARDRAILS.maxBriefChars}). Trim it down.`,
          });
          return null;
        }
        const provider = useSettingsStore.getState().settings.provider;
        set({ enhancing: true, lastError: null });
        try {
          const result = await composeDocument(trimmed, typeId, length, state.themeId, provider);
          const title = titleOf(result.markdown, "New document");
          const version: DocVersion = {
            id: uid("ver"),
            presetId: "humanized",
            themeId: state.themeId,
            markdown: result.markdown,
            engine: result.engine,
            appliedRules: [],
            createdAtMs: Date.now(),
          };
          const doc: StudioDoc = {
            id: uid("doc"),
            title,
            original: trimmed,
            createdAtMs: Date.now(),
            versions: [version],
            activeVersionId: version.id,
          };
          set({
            docs: capDocuments([doc, ...state.docs]),
            activeDocId: doc.id,
            draft: "",
            enhancing: false,
          });
          return version;
        } catch (error) {
          set({
            enhancing: false,
            lastError:
              error instanceof Error ? error.message : "The composition failed unexpectedly.",
          });
          return null;
        }
      },

      runSkill: async (skillId) => {
        const state = get();
        if (state.enhancing) return null;
        const active = state.docs.find((d) => d.id === state.activeDocId);
        const source = state.draft.trim() || active?.original || "";
        if (!source) {
          set({ lastError: "Add a draft (or open a saved document) to run a skill on it." });
          return null;
        }
        const provider = useSettingsStore.getState().settings.provider;
        set({ enhancing: true, lastError: null });
        try {
          const skill = skillById(skillId);
          const result = await runSkill(skill, source, provider);
          const title = titleOf(result.text, active?.title ?? `${skill.label} result`);
          const version: DocVersion = {
            id: uid("ver"),
            presetId: state.presetId,
            themeId: state.themeId,
            markdown: result.text,
            engine: result.engine,
            appliedRules: [],
            createdAtMs: Date.now(),
          };
          if (active) {
            set({
              docs: state.docs.map((doc) =>
                doc.id === active.id
                  ? { ...doc, versions: [...doc.versions, version], activeVersionId: version.id }
                  : doc,
              ),
              draft: "",
              enhancing: false,
            });
          } else {
            const doc: StudioDoc = {
              id: uid("doc"),
              title,
              original: source,
              createdAtMs: Date.now(),
              versions: [version],
              activeVersionId: version.id,
            };
            set({
              docs: capDocuments([doc, ...state.docs]),
              activeDocId: doc.id,
              draft: "",
              enhancing: false,
            });
          }
          return version;
        } catch (error) {
          set({
            enhancing: false,
            lastError:
              error instanceof Error ? error.message : "The skill failed unexpectedly.",
          });
          return null;
        }
      },

      setActiveDoc: (id) => set({ activeDocId: id }),
      setActiveVersion: (docId, versionId) =>
        set({
          docs: get().docs.map((doc) =>
            doc.id === docId ? { ...doc, activeVersionId: versionId } : doc,
          ),
        }),
      removeDoc: (id) =>
        set((state) => ({
          docs: state.docs.filter((d) => d.id !== id),
          activeDocId: state.activeDocId === id ? null : state.activeDocId,
        })),
    }),
    { name: "gt.studio" },
  ),
);

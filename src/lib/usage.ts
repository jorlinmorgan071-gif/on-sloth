/**
 * Daily usage counters + the guardrail limits they enforce.
 *
 * One record per calendar day in localStorage; budgets reset at midnight.
 * Limits are logical and generous for a real workday, and every one has a
 * clear failure message rather than a silent drop. The hard caps below are
 * fixed; the daily budgets are user-tunable in Settings (capped here).
 */
import { useWorkspaceStore } from "../stores/workspace-store";

export interface GuardrailLimits {
  /** Max characters accepted for a Studio draft or chat paste. */
  maxDraftChars: number;
  /** Max characters for a compose brief. */
  maxBriefChars: number;
  /** Max tasks waiting (queued) at once. */
  maxQueuedTasks: number;
  /** Max AI provider requests per day (completions + analysis). */
  maxAiCallsPerDay: number;
  /** Max words the typer may write per day across all sessions. */
  maxWordsPerDay: number;
  /** Hard cap on a single session's duration, in hours. */
  maxSessionHours: number;
  /** Max enhanced documents kept in local history. */
  maxDocumentsKept: number;
}

export const GUARDRAILS: GuardrailLimits = {
  maxDraftChars: 200_000,
  maxBriefChars: 4_000,
  maxQueuedTasks: 12,
  maxAiCallsPerDay: 250,
  maxWordsPerDay: 40_000,
  maxSessionHours: 8,
  maxDocumentsKept: 30,
};

const KEY = "gt.usage";

export interface DailyUsage {
  date: string;
  aiCalls: number;
  wordsTyped: number;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** The effective budgets: the user's setting, clamped to the hard caps. */
function budgets() {
  const workspace = useWorkspaceStore.getState();
  return {
    ai: Math.min(workspace.dailyAiBudget, GUARDRAILS.maxAiCallsPerDay),
    words: Math.min(workspace.dailyWordBudget, GUARDRAILS.maxWordsPerDay),
  };
}

export function todayUsage(): DailyUsage {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { date: today(), aiCalls: 0, wordsTyped: 0 };
    const record = JSON.parse(raw) as DailyUsage;
    if (record.date !== today()) return { date: today(), aiCalls: 0, wordsTyped: 0 };
    return record;
  } catch {
    return { date: today(), aiCalls: 0, wordsTyped: 0 };
  }
}

function write(record: DailyUsage): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(record));
  } catch {
    /* counters degrade silently */
  }
}

/** Count one AI provider request; returns false when the daily cap is hit. */
export function bumpAiCall(): boolean {
  const record = todayUsage();
  if (record.aiCalls >= budgets().ai) return false;
  write({ ...record, aiCalls: record.aiCalls + 1 });
  return true;
}

/** Add typed words; returns the amount actually allowed under the budget. */
export function bumpWords(count: number): number {
  const record = todayUsage();
  const remaining = Math.max(0, budgets().words - record.wordsTyped);
  const allowed = Math.min(count, remaining);
  write({ ...record, wordsTyped: record.wordsTyped + allowed });
  return allowed;
}

export function remainingWordsToday(): number {
  return Math.max(0, budgets().words - todayUsage().wordsTyped);
}

export function remainingAiCallsToday(): number {
  return Math.max(0, budgets().ai - todayUsage().aiCalls);
}

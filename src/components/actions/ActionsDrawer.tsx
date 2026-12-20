/**
 * The Actions drawer: the user's saved multi-step actions (create, edit,
 * run) and the live activity feed of background tasks — status, progress,
 * logs, pause/resume/cancel/retry.
 */
import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowDown,
  ArrowUp,
  CircleDot,
  FilePlus2,
  ListChecks,
  Loader2,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import {
  STEP_META,
  defaultStep,
  stepSummary,
  type ActionStep,
  type ActionStepKind,
  type UserAction,
} from "../../lib/actions/types";
import { COMPOSE_TEMPLATES, type ComposeLength } from "../../lib/studio/compose";
import { SKILLS } from "../../lib/skills/skills";
import { REFINEMENT_PRESETS } from "../../lib/humanizer/presets";
import { STUDIO_THEMES } from "../../lib/studio/themes";
import { SPRING_SNAPPY } from "../../lib/motion";
import { useActionsStore } from "../../stores/actions-store";
import { useTasksStore, type Task, type TaskStatus } from "../../stores/tasks-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { cn } from "../../lib/utils";

const STEP_KINDS: Array<{ kind: ActionStepKind; icon: typeof Zap }> = [
  { kind: "prompt", icon: Wand2 },
  { kind: "polish_document", icon: Sparkles },
  { kind: "compose", icon: FilePlus2 },
  { kind: "skill", icon: ListChecks },
  { kind: "apply_preset", icon: CircleDot },
  { kind: "navigate", icon: MousePointerClick },
];

const STATUS_STYLES: Record<TaskStatus, { label: string; dot: string; text: string }> = {
  queued: { label: "Queued", dot: "bg-warning animate-orb-pulse", text: "text-warning" },
  running: { label: "Running", dot: "bg-primary animate-orb-pulse", text: "text-primary" },
  paused: { label: "Paused", dot: "bg-muted-foreground", text: "text-muted-foreground" },
  completed: { label: "Completed", dot: "bg-success", text: "text-success" },
  failed: { label: "Failed", dot: "bg-destructive", text: "text-destructive" },
  cancelled: { label: "Cancelled", dot: "bg-muted-foreground", text: "text-muted-foreground" },
};

export interface ActionsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ActionsDrawer({ open, onOpenChange }: ActionsDrawerProps) {
  const actions = useActionsStore((s) => s.actions);
  const addAction = useActionsStore((s) => s.addAction);
  const removeAction = useActionsStore((s) => s.removeAction);
  const tasks = useTasksStore((s) => s.tasks);
  const enqueue = useTasksStore((s) => s.enqueue);
  const clearFinished = useTasksStore((s) => s.clearFinished);

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [draftSteps, setDraftSteps] = useState<ActionStep[]>([]);

  const hasFinished = useMemo(
    () => tasks.some((t) => t.status === "completed" || t.status === "failed" || t.status === "cancelled"),
    [tasks],
  );

  const addStep = (kind: ActionStepKind) => {
    setDraftSteps((steps) => [...steps, defaultStep(kind)]);
  };

  const moveStep = (index: number, delta: number) => {
    setDraftSteps((steps) => {
      const next = [...steps];
      const target = index + delta;
      if (target < 0 || target >= next.length) return steps;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const save = () => {
    const created = addAction(name, draftSteps);
    if (created) {
      setName("");
      setDraftSteps([]);
      setCreating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[86vh] overflow-y-auto max-w-2xl">
        <DialogHeader>
          <DialogTitle>Actions &amp; Activity</DialogTitle>
          <DialogDescription>
            Build reusable multi-step workflows, run them in the background, and
            follow their progress here.
          </DialogDescription>
        </DialogHeader>

        {/* Saved actions */}
        <div className="flex items-center justify-between">
          <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
            Your actions
          </p>
          <Button
            size="sm"
            variant={creating ? "ghost" : "secondary"}
            onClick={() => setCreating((value) => !value)}
            aria-expanded={creating}
          >
            {creating ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {creating ? "Cancel" : "New action"}
          </Button>
        </div>

        <AnimatePresence initial={false}>
          {creating && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={SPRING_SNAPPY}
              className="overflow-hidden"
            >
              <div className="space-y-3 rounded-xl border border-dashed border-border p-3.5">
                <div>
                  <Label htmlFor="action-name">Action name</Label>
                  <Input
                    id="action-name"
                    value={name}
                    placeholder="e.g. Morning polish"
                    onChange={(event) => setName(event.target.value)}
                    className="mt-1.5"
                  />
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium">Steps</p>
                  {draftSteps.length === 0 && (
                    <p className="text-xs text-muted-foreground/70">
                      Add steps below — they run top to bottom.
                    </p>
                  )}
                  {draftSteps.map((step, index) => (
                    <div key={step.id} className="space-y-1.5 rounded-xl bg-glass px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium">
                          {index + 1}. {STEP_META[step.kind].label}
                        </span>
                        <div className="flex items-center gap-0.5">
                          <Button size="icon-sm" variant="ghost" aria-label={`Move step ${index + 1} up`} onClick={() => moveStep(index, -1)} disabled={index === 0}>
                            <ArrowUp className="h-3 w-3" />
                          </Button>
                          <Button size="icon-sm" variant="ghost" aria-label={`Move step ${index + 1} down`} onClick={() => moveStep(index, 1)} disabled={index === draftSteps.length - 1}>
                            <ArrowDown className="h-3 w-3" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Remove step ${index + 1}`}
                            onClick={() =>
                              setDraftSteps((steps) => steps.filter((s) => s.id !== step.id))
                            }
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                      {step.kind === "prompt" && (
                        <Textarea
                          value={step.prompt ?? ""}
                          placeholder="The prompt to run — {input} becomes the current draft."
                          onChange={(event) =>
                            setDraftSteps((steps) =>
                              steps.map((s) =>
                                s.id === step.id ? { ...s, prompt: event.target.value } : s,
                              ),
                            )
                          }
                          className="min-h-[60px] text-xs"
                        />
                      )}
                      {(step.kind === "polish_document" || step.kind === "apply_preset") && (
                        <div className="flex flex-wrap gap-1.5">
                          {REFINEMENT_PRESETS.map((preset) => (
                            <button
                              key={preset.id}
                              type="button"
                              aria-pressed={step.presetId === preset.id}
                              onClick={() =>
                                setDraftSteps((steps) =>
                                  steps.map((s) =>
                                    s.id === step.id ? { ...s, presetId: preset.id } : s,
                                  ),
                                )
                              }
                              className={cn(
                                "cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
                                step.presetId === preset.id
                                  ? "bg-primary/20 text-primary"
                                  : "text-muted-foreground hover:bg-glass hover:text-foreground",
                              )}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      )}
                      {step.kind === "polish_document" && (
                        <div className="flex flex-wrap gap-1.5">
                          {STUDIO_THEMES.map((theme) => (
                            <button
                              key={theme.id}
                              type="button"
                              aria-pressed={step.themeId === theme.id}
                              onClick={() =>
                                setDraftSteps((steps) =>
                                  steps.map((s) =>
                                    s.id === step.id ? { ...s, themeId: theme.id } : s,
                                  ),
                                )
                              }
                              className={cn(
                                "flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
                                step.themeId === theme.id
                                  ? "bg-accent/20 text-accent"
                                  : "text-muted-foreground hover:bg-glass hover:text-foreground",
                              )}
                            >
                              <span
                                aria-hidden
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ background: theme.palette.accent }}
                              />
                              {theme.label}
                            </button>
                          ))}
                        </div>
                      )}
                      {step.kind === "navigate" && (
                        <div className="flex gap-1.5">
                          {(["chat", "studio"] as const).map((view) => (
                            <button
                              key={view}
                              type="button"
                              aria-pressed={step.view === view}
                              onClick={() =>
                                setDraftSteps((steps) =>
                                  steps.map((s) => (s.id === step.id ? { ...s, view } : s)),
                                )
                              }
                              className={cn(
                                "cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium capitalize transition-colors",
                                step.view === view
                                  ? "bg-primary/20 text-primary"
                                  : "text-muted-foreground hover:bg-glass hover:text-foreground",
                              )}
                            >
                              {view}
                            </button>
                          ))}
                        </div>
                      )}
                      {step.kind === "compose" && (
                        <div className="space-y-1.5">
                          <Textarea
                            value={step.brief ?? ""}
                            placeholder="The brief — leave empty to use the Studio draft."
                            onChange={(event) =>
                              setDraftSteps((steps) =>
                                steps.map((s) =>
                                  s.id === step.id ? { ...s, brief: event.target.value } : s,
                                ),
                              )
                            }
                            className="min-h-[52px] text-xs"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            {COMPOSE_TEMPLATES.map((template) => (
                              <button
                                key={template.id}
                                type="button"
                                aria-pressed={step.composeType === template.id}
                                onClick={() =>
                                  setDraftSteps((steps) =>
                                    steps.map((s) =>
                                      s.id === step.id
                                        ? { ...s, composeType: template.id }
                                        : s,
                                    ),
                                  )
                                }
                                className={cn(
                                  "cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
                                  step.composeType === template.id
                                    ? "bg-primary/20 text-primary"
                                    : "text-muted-foreground hover:bg-glass hover:text-foreground",
                                )}
                              >
                                {template.label}
                              </button>
                            ))}
                            {(["short", "standard", "thorough"] as const).map(
                              (length: ComposeLength) => (
                                <button
                                  key={length}
                                  type="button"
                                  aria-pressed={(step.composeLength ?? "standard") === length}
                                  onClick={() =>
                                    setDraftSteps((steps) =>
                                      steps.map((s) =>
                                        s.id === step.id
                                          ? { ...s, composeLength: length }
                                          : s,
                                      ),
                                    )
                                  }
                                  className={cn(
                                    "cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium capitalize transition-colors",
                                    (step.composeLength ?? "standard") === length
                                      ? "bg-accent/20 text-accent"
                                      : "text-muted-foreground hover:bg-glass hover:text-foreground",
                                  )}
                                >
                                  {length}
                                </button>
                              ),
                            )}
                          </div>
                        </div>
                      )}
                      {step.kind === "skill" && (
                        <div className="flex flex-wrap gap-1.5">
                          {SKILLS.map((skill) => (
                            <button
                              key={skill.id}
                              type="button"
                              title={skill.description}
                              aria-pressed={(step.skillId ?? "summarize") === skill.id}
                              onClick={() =>
                                setDraftSteps((steps) =>
                                  steps.map((s) =>
                                    s.id === step.id ? { ...s, skillId: skill.id } : s,
                                  ),
                                )
                              }
                              className={cn(
                                "cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
                                (step.skillId ?? "summarize") === skill.id
                                  ? "bg-primary/20 text-primary"
                                  : "text-muted-foreground hover:bg-glass hover:text-foreground",
                              )}
                            >
                              {skill.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {STEP_KINDS.map(({ kind, icon: Icon }) => (
                    <Button key={kind} size="sm" variant="secondary" title={STEP_META[kind].description} onClick={() => addStep(kind)}>
                      <Icon className="h-3.5 w-3.5" />
                      {STEP_META[kind].label}
                    </Button>
                  ))}
                </div>

                <Button
                  size="sm"
                  onClick={save}
                  disabled={!name.trim() || draftSteps.length === 0}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save action
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="grid gap-2 sm:grid-cols-2">
          {actions.map((action) => (
            <ActionCard key={action.id} action={action} onRun={() => enqueue(action.id)} onRemove={() => removeAction(action.id)} />
          ))}
        </div>

        {/* Activity */}
        <div className="flex items-center justify-between pt-2">
          <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
            Activity
          </p>
          {hasFinished && (
            <Button size="sm" variant="ghost" onClick={clearFinished}>
              Clear finished
            </Button>
          )}
        </div>

        <div className="space-y-2">
          {tasks.length === 0 && (
            <p className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground/70">
              No tasks yet — run an action and it will appear here with live progress.
            </p>
          )}
          <AnimatePresence initial={false}>
            {tasks.map((task) => (
              <TaskCard key={task.id} task={task} />
            ))}
          </AnimatePresence>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ActionCard({
  action,
  onRun,
  onRemove,
}: {
  action: UserAction;
  onRun: () => void;
  onRemove: () => void;
}) {
  return (
    <motion.div layout className="card-glass flex flex-col gap-2 rounded-xl p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{action.name}</p>
          <p className="text-[11px] text-muted-foreground">
            {action.steps.length} step{action.steps.length === 1 ? "" : "s"} ·{" "}
            {action.runsCount} run{action.runsCount === 1 ? "" : "s"}
            {action.builtIn ? " · built-in" : ""}
          </p>
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Delete action ${action.name}`}
          disabled={action.builtIn}
          onClick={onRemove}
          className="text-muted-foreground/60 hover:text-destructive"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
      <ol className="ml-4 list-decimal space-y-0.5 text-[11px] text-muted-foreground">
        {action.steps.map((step) => (
          <li key={step.id}>{stepSummary(step)}</li>
        ))}
      </ol>
      <Button size="sm" onClick={onRun} aria-label={`Run action ${action.name}`} className="mt-auto w-full">
        <Play className="h-3.5 w-3.5" />
        Run
      </Button>
    </motion.div>
  );
}

function TaskCard({ task }: { task: Task }) {
  const pauseTask = useTasksStore((s) => s.pauseTask);
  const resumeTask = useTasksStore((s) => s.resumeTask);
  const cancelTask = useTasksStore((s) => s.cancelTask);
  const retryTask = useTasksStore((s) => s.retryTask);
  const setActionsOpen = useWorkspaceStore((s) => s.setActionsOpen);
  const [expanded, setExpanded] = useState(false);
  const status = STATUS_STYLES[task.status];

  return (
    <motion.div layout className="card-glass rounded-xl p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn("h-2 w-2 shrink-0 rounded-full", status.dot)} />
          <span className="truncate text-sm font-medium">{task.actionName}</span>
          <span className={cn("shrink-0 text-[11px] font-medium", status.text)}>
            {status.label}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {task.status === "running" && (
            <Button size="icon-sm" variant="ghost" aria-label={`Pause ${task.actionName}`} onClick={() => pauseTask(task.id)}>
              <Pause className="h-3.5 w-3.5" />
            </Button>
          )}
          {task.status === "paused" && (
            <Button size="icon-sm" variant="ghost" aria-label={`Resume ${task.actionName}`} onClick={() => resumeTask(task.id)}>
              <Play className="h-3.5 w-3.5" />
            </Button>
          )}
          {(task.status === "running" ||
            task.status === "queued" ||
            task.status === "paused") && (
            <Button size="icon-sm" variant="ghost" aria-label={`Cancel ${task.actionName}`} onClick={() => cancelTask(task.id)}>
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
          {(task.status === "failed" || task.status === "cancelled" || task.status === "completed") && (
            <Button size="icon-sm" variant="ghost" aria-label={`Retry ${task.actionName}`} onClick={() => retryTask(task.id)}>
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Progress rail */}
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-glass-strong">
        <motion.div
          className={cn(
            "h-full origin-left rounded-full",
            task.status === "failed"
              ? "bg-destructive/70"
              : task.status === "completed"
                ? "bg-success/70"
                : "bg-primary/70",
          )}
          initial={false}
          animate={{ scaleX: task.progress }}
          transition={SPRING_SNAPPY}
          style={{ width: "100%" }}
        />
      </div>

      <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
        <span>
          Step {Math.min(task.currentStepIndex + 1, task.stepLabels.length)}/
          {task.stepLabels.length}
          {task.stepLabels[task.currentStepIndex]
            ? ` · ${task.stepLabels[task.currentStepIndex]}`
            : ""}
        </span>
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="cursor-pointer rounded px-1.5 transition-colors hover:text-foreground"
          aria-expanded={expanded}
        >
          {expanded ? "Hide log" : "Log"}
        </button>
      </div>

      {task.error && (
        <p className="mt-2 rounded-lg bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
          {task.error}
        </p>
      )}
      {task.resultPreview && task.status === "completed" && (
        <p className="mt-2 line-clamp-2 rounded-lg bg-glass px-2.5 py-1.5 text-[11px] text-muted-foreground">
          {task.resultPreview}
        </p>
      )}

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={SPRING_SNAPPY}
            className="overflow-hidden"
          >
            <div className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-lg bg-black/20 p-2 font-mono text-[10px] leading-relaxed">
              {task.logs.map((entry, index) => (
                <p
                  key={`${entry.tsMs}-${index}`}
                  className={entry.level === "error" ? "text-destructive" : "text-muted-foreground"}
                >
                  {new Date(entry.tsMs).toLocaleTimeString()} — {entry.message}
                </p>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Tasks that navigate somewhere offer a shortcut. */}
      {task.status === "completed" && task.stepLabels.some((label) => label.startsWith("Go to")) && (
        <Badge
          variant="default"
          className="mt-2 cursor-pointer"
          onClick={() => setActionsOpen(false)}
        >
          <MousePointerClick className="h-3 w-3" /> View the result
        </Badge>
      )}
      {task.status === "running" && (
        <span className="sr-only" aria-live="polite">
          <Loader2 className="hidden" />
          Task {task.actionName} is running
        </span>
      )}
    </motion.div>
  );
}

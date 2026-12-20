/**
 * The Settings drawer: connect any AI provider (OpenAI, Anthropic, Gemini,
 * OpenRouter, or a local Ollama / LM Studio endpoint), assign per-role
 * models with a fallback, store the key in the OS keychain and run a
 * one-click connection test. Voice profiles for Style Clone live here too.
 *
 * The tab bar is Kokonut UI's SmoothTab (drag-tracked indicator with spring
 * physics); the primary CTA is Kokonut's GradientButton.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import {
  BadgeCheck,
  Loader2,
  Plus,
  Server,
  Trash2,
  XCircle,
} from "lucide-react";
import type { ConnectionTestResult, ProviderId, ProviderRole } from "../../types";
import { useSettingsStore } from "../../stores/settings-store";
import { REFINEMENT_PRESETS } from "../../lib/humanizer/presets";
import GradientButton from "../kokonutui/gradient-button";
import SmoothTab, { type SwipeTabItem } from "../kokonutui/smooth-tab";
import { Switch } from "../ui/switch";
import { useWorkspaceStore, type WorkspaceView } from "../../stores/workspace-store";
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
import { Badge } from "../ui/badge";
import { cn } from "../../lib/utils";

const ROLE_LABELS: Array<{ role: ProviderRole; label: string; hint: string }> = [
  { role: "analysis", label: "Analysis & planning", hint: "Reads the source and builds the rewrite plan." },
  { role: "humanizer", label: "Humanizing", hint: "Rewrites each chunk in the chosen voice." },
  { role: "ocr", label: "OCR / vision", hint: "Reads images of text." },
  { role: "spreadsheet", label: "Spreadsheet design", hint: "Designs sheets with formulas." },
];

export interface SettingsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SettingsDrawer({ open, onOpenChange }: SettingsDrawerProps) {
  const settings = useSettingsStore();
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [keyDraft, setKeyDraft] = useState("");
  const [profileName, setProfileName] = useState("");
  const [profileSample, setProfileSample] = useState("");

  useEffect(() => {
    if (open) void settings.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const provider = settings.settings.provider;
  const preset = useMemo(
    () => settings.presets.find((p) => p.id === provider?.id),
    [settings.presets, provider?.id],
  );
  const keyPresent = provider ? settings.keyPresence[provider.id] === true : false;

  const pickProvider = async (id: ProviderId) => {
    const chosen = settings.presets.find((p) => p.id === id);
    if (!chosen) return;
    const current = settings.settings.provider;
    await settings.setProvider({
      id,
      baseUrl: chosen.defaultBaseUrl,
      models: current?.id === id
        ? current.models
        : {
            analysis: chosen.suggestedModels[0] ?? "",
            humanizer: chosen.suggestedModels[0] ?? "",
            ocr: chosen.suggestedModels[0] ?? "",
            spreadsheet: chosen.suggestedModels[0] ?? "",
            fallback: null,
          },
      temperature: current?.temperature ?? 0.7,
    });
    setTestResult(null);
    setKeyDraft("");
  };

  const runTest = async () => {
    setTestResult(null);
    const result = await settings.runConnectionTest();
    setTestResult(result);
  };

  const providerPanel: ReactNode = (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {settings.presets.map((p) => (
          <motion.button
            key={p.id}
            type="button"
            whileTap={{ scale: 0.95 }}
            onClick={() => void pickProvider(p.id)}
            className={cn(
              "cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-all",
              provider?.id === p.id
                ? "border-primary/70 bg-primary/15 text-primary glow-primary"
                : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground",
            )}
          >
            {p.label}
            {!p.requiresKey && (
              <span className="ml-1.5 text-[9px] text-muted-foreground">local</span>
            )}
          </motion.button>
        ))}
      </div>

      {provider ? (
        <div className="space-y-4">
          <div>
            <Label htmlFor="base-url">Base URL</Label>
            <Input
              id="base-url"
              value={provider.baseUrl ?? ""}
              placeholder={preset?.defaultBaseUrl ?? "http://localhost:1234/v1"}
              onChange={(event) =>
                void settings.setProvider({ ...provider, baseUrl: event.target.value })
              }
              className="mt-1.5"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <Label htmlFor="api-key">API key</Label>
              {keyPresent && (
                <Badge variant="success" className="gap-1">
                  <BadgeCheck className="h-3 w-3" /> in keychain
                </Badge>
              )}
            </div>
            <div className="mt-1.5 flex gap-2">
              <Input
                id="api-key"
                type="password"
                value={keyDraft}
                placeholder={preset?.requiresKey ? "sk-…" : "Optional for local endpoints"}
                onChange={(event) => setKeyDraft(event.target.value)}
                disabled={!preset?.requiresKey}
              />
              <Button
                size="sm"
                variant="secondary"
                disabled={keyDraft.trim().length === 0}
                onClick={async () => {
                  await settings.saveApiKey(keyDraft);
                  setKeyDraft("");
                }}
              >
                Save
              </Button>
              {keyPresent && (
                <Button
                  size="sm"
                  variant="ghost"
                  title="Remove the key from the keychain"
                  onClick={() => void settings.clearApiKey()}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </div>

          <div className="space-y-3">
            {ROLE_LABELS.map(({ role, label, hint }) => (
              <div key={role}>
                <Label htmlFor={`model-${role}`}>
                  {label}
                  <span className="ml-1.5 font-normal normal-case text-muted-foreground/70">
                    {hint}
                  </span>
                </Label>
                <Input
                  id={`model-${role}`}
                  value={provider.models[role]}
                  placeholder="model name"
                  onChange={(event) =>
                    void settings.setProvider({
                      ...provider,
                      models: { ...provider.models, [role]: event.target.value },
                    })
                  }
                  className="mt-1.5"
                />
              </div>
            ))}
            <div>
              <Label htmlFor="model-fallback">
                Fallback model
                <span className="ml-1.5 font-normal normal-case text-muted-foreground/70">
                  used automatically if the primary model fails
                </span>
              </Label>
              <Input
                id="model-fallback"
                value={provider.models.fallback ?? ""}
                placeholder="optional"
                onChange={(event) =>
                  void settings.setProvider({
                    ...provider,
                    models: { ...provider.models, fallback: event.target.value || null },
                  })
                }
                className="mt-1.5"
              />
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <GradientButton
              variant="purple"
              icon={
                settings.testing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : undefined
              }
              label={settings.testing ? "Testing…" : "Test connection"}
              disabled={settings.testing}
              onClick={() => void runTest()}
            />
            {testResult && (
              <span
                className={cn(
                  "flex items-center gap-1.5 text-xs",
                  testResult.ok ? "text-success" : "text-destructive",
                )}
              >
                {testResult.ok ? (
                  <BadgeCheck className="h-4 w-4" />
                ) : (
                  <XCircle className="h-4 w-4" />
                )}
                {testResult.message}
                {testResult.ok && (
                  <span className="text-muted-foreground">· {testResult.latencyMs}ms</span>
                )}
              </span>
            )}
          </div>
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          No provider selected — GhostType runs in{" "}
          <span className="font-medium text-foreground">Local mode</span>: heuristic
          analysis and rule-based humanizing, fully offline.
        </p>
      )}
    </div>
  );

  const voicesPanel: ReactNode = (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Saved writing samples power the{" "}
        <span className="font-medium text-foreground">Style Clone</span> voice.
      </p>
      <div className="space-y-2">
        {settings.voiceProfiles.map((profile) => (
          <div
            key={profile.name}
            className="glass flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium">{profile.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {profile.sample.slice(0, 90)}…
              </p>
            </div>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Delete ${profile.name}`}
              onClick={() => void settings.removeVoiceProfile(profile.name)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ))}
      </div>
      <div className="space-y-2 rounded-xl border border-dashed border-border p-3">
        <Input
          value={profileName}
          placeholder="Profile name (e.g. warm-blogger)"
          onChange={(event) => setProfileName(event.target.value)}
        />
        <Textarea
          value={profileSample}
          placeholder="Paste the writing sample to clone…"
          onChange={(event) => setProfileSample(event.target.value)}
          className="min-h-[84px] text-xs"
        />
        <Button
          size="sm"
          onClick={async () => {
            try {
              await settings.addVoiceProfile(profileName, profileSample);
              setProfileName("");
              setProfileSample("");
            } catch (e) {
              setTestResult({
                ok: false,
                latencyMs: 0,
                modelUsed: "",
                replyExcerpt: "",
                message: e instanceof Error ? e.message : "Could not save.",
              });
            }
          }}
          disabled={profileName.trim().length === 0 || profileSample.trim().length < 40}
        >
          <Plus className="h-3.5 w-3.5" /> Save profile
        </Button>
        <p className="text-[10px] text-muted-foreground/70">
          Reuse it from the Voice → Style clone chips in chat.
        </p>
      </div>
    </div>
  );

  const items: SwipeTabItem[] = [
    { id: "provider", title: "AI Provider", icon: Server, content: providerPanel },
    { id: "voices", title: "Voice profiles", content: voicesPanel },
    { id: "workspace", title: "Workspace", content: <WorkspaceSettingsPanel /> },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[86vh] overflow-y-auto max-w-xl">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>
            Bring your own key — it's stored in your OS keychain, never in a
            config file. Local mode works without any provider.
          </DialogDescription>
        </DialogHeader>

        <SmoothTab items={items} defaultTabId="provider" />
      </DialogContent>
    </Dialog>
  );
}


function WorkspaceSettingsPanel() {
  const defaultPresetId = useWorkspaceStore((s) => s.defaultPresetId);
  const setDefaultPreset = useWorkspaceStore((s) => s.setDefaultPreset);
  const notificationsEnabled = useWorkspaceStore((s) => s.notificationsEnabled);
  const setNotificationsEnabled = useWorkspaceStore((s) => s.setNotificationsEnabled);
  const view = useWorkspaceStore((s) => s.view);
  const setView = useWorkspaceStore((s) => s.setView);

  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm font-medium">Default refinement preset</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Applied to new Studio documents and the pre-filled preset when the app opens.
        </p>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {REFINEMENT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-pressed={defaultPresetId === preset.id}
              onClick={() => setDefaultPreset(preset.id)}
              className={cn(
                "cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                defaultPresetId === preset.id
                  ? "bg-primary/20 text-primary"
                  : "text-muted-foreground hover:bg-glass hover:text-foreground",
              )}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium">Task notifications</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Toast a message when a background action finishes or fails.
          </p>
        </div>
        <Switch
          checked={notificationsEnabled}
          onCheckedChange={setNotificationsEnabled}
          aria-label="Toggle task notifications"
        />
      </div>

      <div>
        <p className="text-sm font-medium">Startup view</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Which workspace the app opens on.
        </p>
        <div className="mt-2.5 flex gap-1.5">
          {(["chat", "studio"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={view === option}
              onClick={() => setView(option as WorkspaceView)}
              className={cn(
                "cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium capitalize transition-colors",
                view === option
                  ? "bg-primary/20 text-primary"
                  : "text-muted-foreground hover:bg-glass hover:text-foreground",
              )}
            >
              {option === "chat" ? "Chat workspace" : "Document Studio"}
            </button>
          ))}
        </div>
      </div>

      <p className="rounded-xl border border-dashed border-border p-3 text-xs leading-relaxed text-muted-foreground">
        Model choice and automatic fallback live in the{" "}
        <span className="font-medium text-foreground">AI Provider</span> tab — one
        model per role, plus a fallback that takes over when the primary model
        fails.
      </p>
    </div>
  );
}

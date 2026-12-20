/**
 * The interactive setup chips: Target App, Session Duration, Loop Behavior,
 * Voice Style and Speed Gear — plus the animated Start Session button that
 * confirms the user is ready before GhostType takes control.
 */
import { useState } from "react";
import { motion } from "motion/react";
import {
  FileSpreadsheet,
  FileText,
  Keyboard,
  Play,
  Presentation,
  Repeat,
  WandSparkles,
} from "lucide-react";
import {
  DURATION_OPTIONS,
  LOOP_MODE_OPTIONS,
  SPEED_GEAR_OPTIONS,
  TARGET_APP_OPTIONS,
  VOICE_STYLE_OPTIONS,
  type LoopMode,
  type SpeedGear,
  type TargetApp,
  type VoiceStyle,
} from "../../types";
import {
  isSetupComplete,
  useSessionStore,
} from "../../stores/session-store";
import { useSettingsStore } from "../../stores/settings-store";
import { AnimatedCard } from "../kokonut/animated-card";
import ParticleButton from "../kokonutui/particle-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { cn } from "../../lib/utils";

function ChipGroup({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function Chip({
  selected,
  onClick,
  title,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <motion.button
      type="button"
      title={title}
      onClick={onClick}
      whileTap={{ scale: 0.94 }}
      className={cn(
        "cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all duration-200 select-none",
        selected
          ? "border-primary/70 bg-primary/15 text-primary glow-primary"
          : "border-border bg-glass text-muted-foreground hover:border-primary/40 hover:text-foreground",
      )}
    >
      {children}
    </motion.button>
  );
}

export interface SetupChipsProps {
  onStart: () => void;
  className?: string;
}

export function SetupChips({ onStart, className }: SetupChipsProps) {
  const config = useSessionStore((s) => s.config);
  const content = useSessionStore((s) => s.content);
  const setTarget = useSessionStore((s) => s.setTarget);
  const setDuration = useSessionStore((s) => s.setDuration);
  const setLoopMode = useSessionStore((s) => s.setLoopMode);
  const setSpeedGear = useSessionStore((s) => s.setSpeedGear);
  const setVoiceStyle = useSessionStore((s) => s.setVoiceStyle);
  const setStyleSample = useSessionStore((s) => s.setStyleSample);
  const voiceProfiles = useSettingsStore((s) => s.voiceProfiles);

  const [sampleDraft, setSampleDraft] = useState(config.styleSample ?? "");
  const ready = isSetupComplete(config, content);

  const activeLoopHint = LOOP_MODE_OPTIONS.find((o) => o.value === config.loopMode)?.hint;

  return (
    <AnimatedCard processing={false} className={cn("w-full p-4", className)}>
      <div className="mb-4 flex items-center gap-2">
        <Keyboard className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold tracking-tight">Session setup</h3>
      </div>

      <div className="grid gap-4">
        <ChipGroup label="Target app">
          {TARGET_APP_OPTIONS.map((option) => (
            <Chip
              key={option.value}
              selected={config.targetApp === option.value}
              onClick={() => setTarget(option.value as TargetApp)}
            >
              {option.value === "word" ? (
                <FileText className="mr-1.5 inline h-3 w-3 align-[-2px]" />
              ) : option.value === "excel" ? (
                <FileSpreadsheet className="mr-1.5 inline h-3 w-3 align-[-2px]" />
              ) : (
                <Presentation className="mr-1.5 inline h-3 w-3 align-[-2px]" />
              )}
              {option.label}
            </Chip>
          ))}
        </ChipGroup>

        <ChipGroup label="Session duration">
          {DURATION_OPTIONS.map((option) => (
            <Chip
              key={option.label}
              selected={config.durationSecs === option.value}
              onClick={() => setDuration(option.value)}
            >
              {option.label}
            </Chip>
          ))}
        </ChipGroup>

        <div>
          <ChipGroup label="Loop behavior">
            {LOOP_MODE_OPTIONS.map((option) => (
              <Chip
                key={option.value}
                selected={config.loopMode === option.value}
                onClick={() => setLoopMode(option.value as LoopMode)}
                title={option.hint}
              >
                {option.value !== "stop_when_complete" && (
                  <Repeat className="mr-1.5 inline h-3 w-3 align-[-2px]" />
                )}
                {option.label}
              </Chip>
            ))}
          </ChipGroup>
          {activeLoopHint && (
            <p className="mt-1.5 text-xs text-muted-foreground/80">{activeLoopHint}</p>
          )}
        </div>

        <div>
          <ChipGroup label="Voice">
            {VOICE_STYLE_OPTIONS.map((option) => (
              <Chip
                key={option.value}
                selected={config.voiceStyle === option.value}
                onClick={() => setVoiceStyle(option.value as VoiceStyle)}
              >
                {option.value === "style_clone" && (
                  <WandSparkles className="mr-1.5 inline h-3 w-3 align-[-2px]" />
                )}
                {option.label}
              </Chip>
            ))}
          </ChipGroup>

          {config.voiceStyle === "style_clone" && (
            <div className="mt-2.5 space-y-2 rounded-xl border border-border bg-glass p-3">
              {voiceProfiles.length > 0 && (
                <Select
                  onValueChange={(name) => {
                    const profile = voiceProfiles.find((p) => p.name === name);
                    if (profile) {
                      setStyleSample(profile.sample);
                      setSampleDraft(profile.sample);
                    }
                  }}
                >
                  <SelectTrigger className="h-8">
                    <SelectValue placeholder="Load a saved voice profile…" />
                  </SelectTrigger>
                  <SelectContent>
                    {voiceProfiles.map((profile) => (
                      <SelectItem key={profile.name} value={profile.name}>
                        {profile.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Textarea
                value={sampleDraft}
                placeholder="Paste a writing sample (a few sentences) — GhostType will clone its rhythm, contractions and tone."
                onChange={(event) => {
                  setSampleDraft(event.target.value);
                  setStyleSample(event.target.value);
                }}
                className="min-h-[84px] text-xs"
              />
              <p className="text-[10px] text-muted-foreground/70">
                {(config.styleSample ?? "").trim().length} / 40 characters minimum
              </p>
            </div>
          )}
        </div>

        <ChipGroup label="Speed gear">
          {SPEED_GEAR_OPTIONS.map((option) => (
            <Chip
              key={option.value}
              selected={config.speedGear === option.value}
              onClick={() => setSpeedGear(option.value as SpeedGear)}
              title={option.hint}
            >
              {option.label}
            </Chip>
          ))}
        </ChipGroup>
      </div>

      <div className="mt-5 flex flex-col items-center gap-2.5">
        <ParticleButton
          size="lg"
          icon={<Play className="h-4 w-4" />}
          pendingLabel="Starting…"
          successLabel="Session started"
          onClick={onStart}
          disabled={!ready}
          className="w-full sm:w-auto"
        >
          Start typing session
        </ParticleButton>
        <p className="text-center text-[11px] leading-relaxed text-muted-foreground/75">
          {ready ? (
            <>
              GhostType will <span className="text-foreground/80">take control of your mouse and keyboard</span>.
              Move anything to freeze instantly · <kbd className="rounded border border-border px-1">Esc</kbd> or{" "}
              <kbd className="rounded border border-border px-1">Ctrl+Shift+Space</kbd> stops it.
            </>
          ) : (
            "Pick a voice and add a writing sample to enable the start button."
          )}
        </p>
      </div>
    </AnimatedCard>
  );
}

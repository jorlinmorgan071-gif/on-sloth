import { create } from "zustand";
import * as backend from "../lib/backend";
import type {
  AppSettings,
  ProviderConfig,
  VoiceProfile,
} from "../types";

export type ThemeMode = "dark" | "light" | "system";

export interface SettingsState {
  /** True once the initial load finished. */
  loaded: boolean;
  settings: AppSettings;
  presets: Array<import("../types").ProviderPreset>;
  /** provider id → key present in the OS keychain. */
  keyPresence: Record<string, boolean>;
  voiceProfiles: VoiceProfile[];
  /** While a connection test is in flight. */
  testing: boolean;

  load: () => Promise<void>;
  save: () => Promise<void>;
  refreshKeyPresence: () => Promise<void>;
  updateSettings: (partial: Partial<AppSettings>) => void;
  setProvider: (provider: ProviderConfig | null) => Promise<void>;
  saveApiKey: (key: string) => Promise<void>;
  clearApiKey: () => Promise<void>;
  runConnectionTest: () => Promise<import("../types").ConnectionTestResult | null>;
  addVoiceProfile: (name: string, sample: string) => Promise<void>;
  removeVoiceProfile: (name: string) => Promise<void>;
  setTheme: (mode: ThemeMode) => Promise<void>;
}

const DEFAULT_SETTINGS: AppSettings = {
  provider: null,
  theme: "dark",
  lastVoiceProfile: null,
  typingSlips: false,
  afterSessionEnd: "hud",
};

/** Apply the resolved theme to the document root. */
export function applyThemeClass(mode: ThemeMode): "dark" | "light" {
  const prefersDark =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const resolved = mode === "system" ? (prefersDark ? "dark" : "light") : mode;
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", resolved === "dark");
  }
  return resolved;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  loaded: false,
  settings: DEFAULT_SETTINGS,
  presets: [],
  keyPresence: {},
  voiceProfiles: [],
  testing: false,

  load: async () => {
    const [settings, presets, voiceProfiles] = await Promise.all([
      backend.getAppSettings().catch(() => DEFAULT_SETTINGS),
      backend.getProviderPresets().catch(() => []),
      backend.listVoiceProfiles().catch(() => []),
    ]);
    applyThemeClass((settings.theme as ThemeMode) ?? "dark");
    set({ settings, presets, voiceProfiles, loaded: true });
    await get().refreshKeyPresence();
  },

  refreshKeyPresence: async () => {
    const provider = get().settings.provider;
    if (!provider) {
      set({ keyPresence: {} });
      return;
    }
    const present = await backend
      .hasApiKey(provider.id)
      .catch(() => false);
    set({ keyPresence: { ...get().keyPresence, [provider.id]: present } });
  },

  save: async () => {
    await backend.saveAppSettings(get().settings);
  },

  updateSettings: (partial) =>
    set((state) => ({ settings: { ...state.settings, ...partial } })),

  setProvider: async (provider) => {
    set((state) => ({ settings: { ...state.settings, provider } }));
    await backend.saveAppSettings(get().settings);
    await get().refreshKeyPresence();
  },

  saveApiKey: async (key) => {
    const provider = get().settings.provider;
    if (!provider) return;
    await backend.setApiKey(provider.id, key.trim());
    set((state) => ({
      keyPresence: { ...state.keyPresence, [provider.id]: true },
    }));
  },

  clearApiKey: async () => {
    const provider = get().settings.provider;
    if (!provider) return;
    await backend.clearApiKey(provider.id);
    set((state) => ({
      keyPresence: { ...state.keyPresence, [provider.id]: false },
    }));
  },

  runConnectionTest: async () => {
    const provider = get().settings.provider;
    if (!provider) return null;
    set({ testing: true });
    try {
      return await backend.testProviderConnection(provider);
    } finally {
      set({ testing: false });
    }
  },

  addVoiceProfile: async (name, sample) => {
    await backend.saveVoiceProfile(name, sample);
    const voiceProfiles = await backend.listVoiceProfiles().catch(() => []);
    set({ voiceProfiles });
  },

  removeVoiceProfile: async (name) => {
    await backend.deleteVoiceProfile(name);
    set((state) => ({
      voiceProfiles: state.voiceProfiles.filter((p) => p.name !== name),
    }));
  },

  setTheme: async (mode) => {
    applyThemeClass(mode);
    set((state) => ({ settings: { ...state.settings, theme: mode } }));
    await backend.saveAppSettings(get().settings);
  },
}));

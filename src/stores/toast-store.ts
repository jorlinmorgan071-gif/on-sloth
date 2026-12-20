/**
 * Lightweight toast notifications (runtime only).
 */
import { create } from "zustand";
import { playSound, type SoundEvent } from "../lib/sounds";

export type ToastTone = "info" | "success" | "error";

export interface Toast {
  id: string;
  message: string;
  tone: ToastTone;
  /** Notification sound played alongside the toast (if a pack is on). */
  sound?: SoundEvent;
  createdAtMs: number;
}

interface ToastState {
  toasts: Toast[];
  push: (message: string, tone?: ToastTone, sound?: SoundEvent) => void;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push: (message, tone = "info", sound) => {
    const toast: Toast = {
      id: `toast-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      message,
      tone,
      sound,
      createdAtMs: Date.now(),
    };
    if (sound) playSound(sound);
    set({ toasts: [...get().toasts, toast].slice(-4) });
    window.setTimeout(() => {
      set({ toasts: get().toasts.filter((t) => t.id !== toast.id) });
    }, 4200);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

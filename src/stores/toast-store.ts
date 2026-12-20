/**
 * Lightweight toast notifications (runtime only).
 */
import { create } from "zustand";

export type ToastTone = "info" | "success" | "error";

export interface Toast {
  id: string;
  message: string;
  tone: ToastTone;
  createdAtMs: number;
}

interface ToastState {
  toasts: Toast[];
  push: (message: string, tone?: ToastTone) => void;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push: (message, tone = "info") => {
    const toast: Toast = {
      id: `toast-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      message,
      tone,
      createdAtMs: Date.now(),
    };
    set({ toasts: [...get().toasts, toast].slice(-4) });
    window.setTimeout(() => {
      set({ toasts: get().toasts.filter((t) => t.id !== toast.id) });
    }, 4200);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

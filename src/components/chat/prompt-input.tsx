/**
 * Kokonut-style AI prompt input: a glowing glass composer with the attachment
 * pill, a self-growing textarea and a morphing send button. Used both for
 * the initial setup conversation and for mid-session instructions.
 */
import { useRef, useState, type KeyboardEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUp, CornerDownLeft } from "lucide-react";
import { cn } from "../../lib/utils";
import { AttachmentPill } from "./attachment-pill";

export interface PromptInputProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onFilePicked: (file: File) => void;
  /** True while the assistant is thinking (input disabled, orb shown). */
  busy?: boolean;
  placeholder?: string;
  className?: string;
}

export function PromptInput({
  value,
  onChange,
  onSend,
  onFilePicked,
  busy = false,
  placeholder,
  className,
}: PromptInputProps) {
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const [focused, setFocused] = useState(false);

    const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        if (!busy) onSend();
      }
    };

    const canSend = value.trim().length > 0 && !busy;

    return (
      <div
        className={cn(
          "glass-strong relative rounded-[1.4rem] p-2 transition-all duration-300",
          focused && "glow-primary",
          className,
        )}
      >
        <div className="flex items-end gap-2">
          <AttachmentPill onFilePicked={onFilePicked} className="mb-0.5" />
          <textarea
            ref={textareaRef}
            value={value}
            rows={1}
            disabled={busy}
            placeholder={placeholder ?? "Paste text, drop a file, or tell me what to do…"}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(event) => {
              onChange(event.target.value);
              autoGrow(event.target);
            }}
            onKeyDown={handleKeyDown}
            className="max-h-40 min-h-[2.25rem] flex-1 resize-none bg-transparent px-2 py-2 text-sm leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/60 disabled:opacity-50"
          />
          <motion.button
            type="button"
            onClick={() => canSend && onSend()}
            disabled={!canSend}
            whileTap={canSend ? { scale: 0.88 } : undefined}
            whileHover={canSend ? { scale: 1.06 } : undefined}
            aria-label="Send message"
            className={cn(
              "mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full transition-all duration-300",
              canSend
                ? "bg-gradient-to-br from-primary to-accent text-primary-foreground shadow-[0_4px_18px_-4px_var(--orb-glow)]"
                : "bg-muted text-muted-foreground/50",
            )}
          >
            <AnimatePresence mode="wait" initial={false}>
              {busy ? (
                <motion.span
                  key="busy"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="h-2.5 w-2.5 animate-orb-pulse rounded-full bg-warning"
                />
              ) : (
                <motion.span
                  key="idle"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  <ArrowUp className="h-4 w-4" />
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>
        </div>
        <p className="pointer-events-none mt-1.5 px-2 text-[10px] text-muted-foreground/60 transition-opacity duration-200">
          <CornerDownLeft className="mr-1 inline h-3 w-3 align-[-2px]" />
          Enter to send · Shift+Enter for a new line
        </p>
      </div>
  );
}

function autoGrow(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

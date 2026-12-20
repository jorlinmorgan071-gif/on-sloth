/**
 * A single chat message bubble (text, file chips, logs and errors — the
 * analysis and setup kinds render their own dedicated cards).
 */
import { AlertTriangle, FileText, ImageIcon, Info } from "lucide-react";
import type { ChatMessage } from "../../stores/chat-store";
import { formatBytes } from "../../lib/format";
import { cn } from "../../lib/utils";

const FILE_ICONS = {
  text: FileText,
  pdf: FileText,
  image: ImageIcon,
} as const;

export function MessageBubble({ message }: { message: ChatMessage }) {
  const isUser = message.role === "user";

  if (message.kind === "analysis" && message.analysis) {
    // Analysis cards render full-width, not as bubbles.
    return null;
  }

  return (
    <div className={cn("flex w-full", isUser ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed",
          isUser
            ? "bg-primary/15 border border-primary/25 text-foreground rounded-br-md"
            : "glass text-foreground/90 rounded-bl-md",
          message.kind === "error" && "border-destructive/40 bg-destructive/10",
          message.kind === "log" && "text-muted-foreground text-xs",
        )}
      >
        {message.kind === "file" && message.file ? (
          <span className="flex items-center gap-2">
            {(() => {
              const Icon = FILE_ICONS[message.file.kind];
              return <Icon className="h-4 w-4 shrink-0 text-primary" />;
            })()}
            <span className="font-medium">{message.file.name}</span>
            <span className="text-xs text-muted-foreground">
              {formatBytes(message.file.sizeBytes)}
            </span>
          </span>
        ) : message.kind === "error" ? (
          <span className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            {message.text}
          </span>
        ) : message.kind === "log" ? (
          <span className="flex items-start gap-2">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {message.text}
          </span>
        ) : (
          (message.text ?? "")
        )}
      </div>
    </div>
  );
}

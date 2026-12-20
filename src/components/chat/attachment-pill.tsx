/**
 * The sleek drag-and-drop attachment pill (react-dropzone) — accepts text,
 * PDF and image files and hands them to the ingestion backend.
 */
import { useCallback, useState } from "react";
import { useDropzone } from "react-dropzone";
import { FileSpreadsheet, FileText, ImageIcon, UploadCloud } from "lucide-react";
import { cn } from "../../lib/utils";

export interface AttachmentPillProps {
  onFilePicked: (file: File) => void;
  className?: string;
}

const ACCEPT = {
  "text/plain": [".txt", ".md", ".markdown", ".log", ".csv", ".tsv"],
  "application/json": [".json"],
  "application/pdf": [".pdf"],
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/webp": [".webp"],
  "image/gif": [".gif"],
};

export function AttachmentPill({ onFilePicked, className }: AttachmentPillProps) {
  const [picked, setPicked] = useState<File | null>(null);

  const onDrop = useCallback(
    (accepted: File[]) => {
      const file = accepted[0];
      if (file) {
        onFilePicked(file);
        setPicked(file);
      }
    },
    [onFilePicked],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: ACCEPT,
    maxFiles: 1,
    multiple: false,
    noClick: false,
  });

  // Pick the pill's icon without creating components during render.
  let Icon = UploadCloud;
  if (picked) {
    if (picked.type.startsWith("image/")) {
      Icon = ImageIcon;
    } else if (/\.(csv|tsv)$/i.test(picked.name)) {
      Icon = FileSpreadsheet;
    } else {
      Icon = FileText;
    }
  }

  return (
    <button
      type="button"
      {...getRootProps()}
      className={cn(
        "group inline-flex h-9 items-center gap-2 rounded-full border border-dashed px-3.5 text-xs font-medium transition-all duration-300 cursor-pointer select-none",
        isDragActive
          ? "border-primary bg-primary/15 text-primary scale-105 glow-primary"
          : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground",
        className,
      )}
      title="Drop a text, PDF or image file"
    >
      <input {...getInputProps()} />
      <Icon className={cn("h-3.5 w-3.5 transition-transform", isDragActive && "scale-125")} />
      <span className="whitespace-nowrap">
        {isDragActive
          ? "Drop it here"
          : picked
            ? truncate(picked.name, 18)
            : "Text · PDF · Image"}
      </span>
    </button>
  );
}

function truncate(name: string, max: number): string {
  return name.length <= max ? name : `${name.slice(0, max - 1)}…`;
}

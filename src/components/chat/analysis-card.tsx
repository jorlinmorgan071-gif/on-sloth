/**
 * The assistant's analysis reply: a concise summary of the source material
 * with tone/topic/length chips and the rewrite plan, rendered inside a
 * Kokonut-style animated card.
 */
import { BookOpen, Braces, Clock3, FileText, Sparkles, TypeOutline } from "lucide-react";
import type { AnalysisOutcome } from "../../types";
import { formatNumber, formatReadingTime } from "../../lib/format";
import { AnimatedCard } from "../kokonut/animated-card";
import { Badge } from "../ui/badge";

export function AnalysisCard({ analysis }: { analysis: AnalysisOutcome }) {
  return (
    <AnimatedCard processing={false} className="w-full p-4">
      <div className="mb-3 flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold tracking-tight">Analysis</h3>
        {analysis.usedLocalAnalyzer && (
          <Badge variant="secondary" title="Connect an AI provider in Settings for model-powered analysis.">
            local analyzer
          </Badge>
        )}
      </div>

      <p className="mb-3 text-sm leading-relaxed text-foreground/90">{analysis.summary}</p>

      <div className="mb-3 flex flex-wrap gap-1.5">
        <Badge variant="outline" className="gap-1">
          <TypeOutline className="h-3 w-3" /> {analysis.tone}
        </Badge>
        <Badge variant="outline" className="gap-1">
          <BookOpen className="h-3 w-3" /> {analysis.topic}
        </Badge>
        <Badge variant="outline" className="gap-1">
          <FileText className="h-3 w-3" /> {formatNumber(analysis.wordCount)} words
        </Badge>
        <Badge variant="outline" className="gap-1">
          <Clock3 className="h-3 w-3" /> {formatReadingTime(analysis.readingTimeSecs)}
        </Badge>
        <Badge variant="outline" className="gap-1">
          <Braces className="h-3 w-3" /> {analysis.proposedChunks} chunk
          {analysis.proposedChunks === 1 ? "" : "s"}
        </Badge>
      </div>

      <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        Structure
      </p>
      <p className="mb-3 text-sm text-foreground/80">{analysis.structure}</p>

      <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        Rewrite plan
      </p>
      <ol className="space-y-1.5">
        {analysis.planSteps.map((step, i) => (
          <li key={step} className="flex items-start gap-2 text-sm text-foreground/85">
            <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary">
              {i + 1}
            </span>
            {step}
          </li>
        ))}
      </ol>
    </AnimatedCard>
  );
}

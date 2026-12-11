import { Loader2 } from 'lucide-react';
import { Skeleton } from '../../components/Skeleton';

const REAL_PIPELINE_STEPS = [
  { key: 'reading', label: 'Reading' },
  { key: 'quotes', label: 'Checking quotes' },
  { key: 'conflicts', label: 'Finding conflicts' },
  { key: 'ranking', label: 'Ranking questions' },
];

export function AnalysisProgress({ active }) {
  if (!active) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="animate-panel-fade shrink-0 space-y-2.5 rounded-xl border border-accent/25 bg-accent-soft/80 p-3.5"
    >
      <div className="flex items-center gap-2 text-xs font-semibold text-accent">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
        <span>Analysing client messages on the server...</span>
      </div>
      <ol className="grid grid-cols-2 gap-1.5 text-xs">
        {REAL_PIPELINE_STEPS.map((step, index) => (
          <li
            key={step.key}
            className="flex items-center gap-1.5 rounded-lg border border-accent/15 bg-surface px-2.5 py-1.5 text-ink"
          >
            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[10px] font-bold text-accent">
              {index + 1}
            </span>
            <span className="truncate">{step.label}</span>
          </li>
        ))}
      </ol>
      <div className="space-y-1.5 pt-1" aria-hidden="true">
        <Skeleton className="h-3 w-3/4 bg-accent/15" />
        <Skeleton className="h-3 w-1/2 bg-accent/15" />
      </div>
      <p className="text-[11px] text-ink-muted">
        Steps stay pending until the AI service finishes and quotes are verified.
      </p>
    </div>
  );
}

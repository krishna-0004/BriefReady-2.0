import {
  CheckCircle2,
  HelpCircle,
  MinusCircle,
  UserCheck,
  XCircle,
} from 'lucide-react';

export function ReadinessMeter({ requirements = [] }) {
  const counts = {
    confirmed: 0,
    unclear: 0,
    missing: 0,
    delegated: 0,
    notRelevant: 0,
    mustTotal: 0,
    mustDone: 0,
  };

  for (const req of requirements) {
    if (req.deferred || req.status === 'not_relevant') {
      counts.notRelevant += 1;
      continue;
    }
    const isMust = req.importance === 'must';
    if (isMust) counts.mustTotal += 1;

    if (req.conflict || req.status === 'unclear') {
      counts.unclear += 1;
    } else if (req.status === 'confirmed') {
      counts.confirmed += 1;
      if (isMust) counts.mustDone += 1;
    } else if (req.status === 'delegated') {
      counts.delegated += 1;
    } else {
      counts.missing += 1;
    }
  }

  const activeTotal = Math.max(
    counts.confirmed + counts.unclear + counts.delegated + counts.missing,
    1
  );
  const mustDenominator = counts.mustTotal > 0 ? counts.mustTotal : activeTotal;
  const mustDone = counts.mustTotal > 0 ? counts.mustDone : counts.confirmed;
  const mustPct = Math.round((mustDone / mustDenominator) * 100);
  const confirmedPct = Math.round((counts.confirmed / activeTotal) * 100);
  const unclearPct = Math.round((counts.unclear / activeTotal) * 100);

  // SVG progress ring geometry
  const radius = 21;
  const circumference = 2 * Math.PI * radius;
  const ringPct = counts.mustTotal > 0 ? mustPct : confirmedPct;
  const dashOffset = circumference - (Math.min(Math.max(ringPct, 0), 100) / 100) * circumference;

  return (
    <div className="rounded-xl border border-border bg-paper/90 p-3.5">
      <div className="flex items-center gap-3.5">
        {/* Animated SVG Progress Ring */}
        <div
          className="relative flex h-14 w-14 shrink-0 items-center justify-center"
          role="img"
          aria-label={`Readiness ${ringPct}%`}
        >
          <svg className="h-14 w-14 -rotate-90" viewBox="0 0 52 52" aria-hidden="true">
            <circle
              cx="26"
              cy="26"
              r={radius}
              fill="none"
              stroke="var(--color-border)"
              strokeWidth="5"
            />
            <circle
              cx="26"
              cy="26"
              r={radius}
              fill="none"
              stroke={ringPct === 100 ? 'var(--color-confirmed)' : 'var(--color-accent)'}
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{
                transition: 'stroke-dashoffset 280ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            />
          </svg>
          <span className="absolute font-display text-xs font-bold text-ink">
            {ringPct}%
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
            <span className="font-semibold text-ink">
              {counts.mustTotal > 0 ? 'Must-have progress' : 'Brief Readiness'}
            </span>
            <span
              className="font-medium text-ink-muted"
              data-testid="must-have-progress"
            >
              {counts.mustTotal > 0
                ? `${mustDone} of ${counts.mustTotal} must-have confirmed (${mustPct}%)`
                : `${counts.confirmed} of ${activeTotal} active confirmed (${confirmedPct}%)`}
            </span>
          </div>

          <div
            className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-missing-soft"
            role="img"
            aria-label={`${counts.confirmed} confirmed, ${counts.unclear} unclear, ${counts.missing} missing`}
          >
            <div
              className="bg-confirmed transition-all duration-300"
              style={{ width: `${confirmedPct}%` }}
            />
            <div
              className="bg-unclear transition-all duration-300"
              style={{ width: `${unclearPct}%` }}
            />
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-border/60 pt-2.5 text-xs">
        <span className="inline-flex items-center gap-1 text-confirmed">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          <strong>{counts.confirmed}</strong> Confirmed
        </span>
        <span className="inline-flex items-center gap-1 text-unclear">
          <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <strong>{counts.unclear}</strong> Unclear
        </span>
        {counts.delegated > 0 && (
          <span className="inline-flex items-center gap-1 text-accent">
            <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <strong>{counts.delegated}</strong> You decide
          </span>
        )}
        <span className="inline-flex items-center gap-1 text-missing">
          <MinusCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <strong>{counts.missing}</strong> Missing
        </span>
        {counts.notRelevant > 0 && (
          <span className="inline-flex items-center gap-1 text-ink-muted">
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            <strong>{counts.notRelevant}</strong> Skipped
          </span>
        )}
      </div>
    </div>
  );
}

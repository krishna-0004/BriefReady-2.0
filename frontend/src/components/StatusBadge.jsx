import { AlertTriangle, Clock, ShieldAlert } from 'lucide-react';
import { Badge } from './Badge';
import { STATUS_META } from '../lib/formatters';

export function StatusBadge({ status, deferred = false, conflict = false, needsReview = false }) {
  if (deferred) {
    return <Badge icon={Clock} label="Deferred" tone="neutral" />;
  }
  if (conflict) {
    return <Badge icon={AlertTriangle} label="Conflict" tone="unclear" />;
  }
  const meta = STATUS_META[status] || STATUS_META.missing;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge icon={meta.icon} label={meta.label} tone={meta.tone} />
      {needsReview && (
        <Badge icon={ShieldAlert} label="Needs review" tone="unclear" />
      )}
    </span>
  );
}

import {
  AlertTriangle,
  CheckCircle2,
  FileEdit,
  ShieldAlert,
} from 'lucide-react';
import { formatDateTime } from '../../lib/formatters';

export function ApprovalBanner({ brief, approval, versions = [] }) {
  const earlierApproved = versions.find(
    (v) => v.approved && v.version < (brief?.version || 0)
  );
  const invalidatedApproval =
    earlierApproved || (approval && !approval.active && approval.invalidatedByVersion);

  if (brief?.approved && approval?.status === 'approved') {
    return (
      <div
        data-testid="approval-stamp"
        className="animate-approval-stamp rounded-xl border-2 border-confirmed/45 bg-confirmed-soft p-3.5"
      >
        <div className="flex items-start gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-confirmed text-white shadow-xs">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-display text-sm font-bold uppercase tracking-wide text-confirmed">
              Approved · Version {brief.version}
            </p>
            <p className="mt-0.5 text-xs text-ink">
              Signed off by <strong>{approval.clientIdentifier}</strong> on{' '}
              {formatDateTime(approval.approvedAt)} ({approval.method}
              {!approval.verified ? ' · not a verified signature' : ''}).
            </p>
            {approval.confirmationText && (
              <p className="mt-1.5 rounded-lg bg-surface/80 px-2.5 py-1.5 text-xs italic text-ink-muted">
                “{approval.confirmationText}”
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (invalidatedApproval) {
    const oldVer = earlierApproved?.version || approval?.version;
    return (
      <div
        data-testid="approval-invalidated"
        className="animate-panel-fade rounded-xl border-2 border-missing/40 bg-missing-soft p-3.5"
      >
        <div className="flex items-start gap-2.5">
          <ShieldAlert
            className="mt-0.5 h-5 w-5 shrink-0 text-missing"
            aria-hidden="true"
          />
          <div>
            <p className="font-display text-sm font-bold uppercase tracking-wide text-missing">
              Approval no longer valid
            </p>
            <p className="mt-0.5 text-xs text-ink">
              Scope changed after v{oldVer} was approved. Explicit client
              approval is required on v{brief?.version}.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (approval?.status === 'changes_requested') {
    return (
      <div
        data-testid="approval-changes-requested"
        className="animate-panel-fade rounded-xl border border-unclear/40 bg-unclear-soft p-3.5"
      >
        <div className="flex items-start gap-2.5">
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-unclear"
            aria-hidden="true"
          />
          <div>
            <p className="font-display text-sm font-bold text-unclear">
              Changes requested on v{brief?.version}
            </p>
            <p className="mt-0.5 text-xs text-ink-muted">
              {approval.confirmationText ||
                'Client asked for updates before approving.'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="approval-draft"
      className="rounded-xl border border-border bg-paper px-3.5 py-2.5"
    >
      <div className="flex items-center gap-2 text-xs font-medium text-ink-muted">
        <FileEdit className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Draft {brief?.version ? `v${brief.version}` : 'preview'} — awaiting
          explicit client approval
        </span>
      </div>
    </div>
  );
}

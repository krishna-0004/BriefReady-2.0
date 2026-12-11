import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileCheck2,
  History,
  Save,
} from 'lucide-react';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { Modal } from '../../components/Modal';
import { Textarea } from '../../components/Textarea';
import { BRIEF_SECTION_FIELDS, formatDateTime } from '../../lib/formatters';
import { ApprovalBanner } from './ApprovalBanner';

export function BriefTab({
  project,
  brief,
  approval,
  versions,
  saving,
  downloadingPdf,
  approving,
  onSaveBrief,
  onDownloadPdf,
  onSubmitApproval,
  onDirtyChange,
}) {
  const [title, setTitle] = useState(brief?.title || project.title);
  const [summary, setSummary] = useState(brief?.summary || '');
  const [sections, setSections] = useState(brief?.sections || {});
  const [changeNote, setChangeNote] = useState('');

  // Approval modal state
  const [approveModal, setApproveModal] = useState(null); // null | 'approved' | 'changes_requested'
  const [clientIdentifier, setClientIdentifier] = useState(project.clientName || '');
  const [confirmationText, setConfirmationText] = useState('');
  const [approveError, setApproveError] = useState('');

  useEffect(() => {
    setTitle(brief?.title || project.title);
    setSummary(brief?.summary || '');
    setSections(brief?.sections || {});
    setChangeNote('');
  }, [brief, project.title]);

  const isDirty = useMemo(() => {
    if (!brief) return false;
    if (title !== (brief.title || project.title)) return true;
    if (summary !== (brief.summary || '')) return true;
    for (const f of BRIEF_SECTION_FIELDS) {
      const cur = sections[f.key] ?? 'To be confirmed';
      const orig = brief.sections?.[f.key] ?? 'To be confirmed';
      if (cur !== orig) return true;
    }
    return false;
  }, [brief, project.title, title, summary, sections]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const handleSave = async (e) => {
    e.preventDefault();
    const ok = await onSaveBrief({
      title: title.trim() || project.title,
      summary,
      sections,
      changeNote: changeNote.trim() || 'Brief edited by developer',
    });
    if (ok) {
      setChangeNote('');
    }
  };

  const handleReset = () => {
    setTitle(brief?.title || project.title);
    setSummary(brief?.summary || '');
    setSections(brief?.sections || {});
    setChangeNote('');
  };

  const openApproveModal = (status) => {
    setClientIdentifier(project.clientName || '');
    setConfirmationText('');
    setApproveError('');
    setApproveModal(status);
  };

  const handleApprovalSubmit = async (e) => {
    e.preventDefault();
    if (!clientIdentifier.trim()) {
      setApproveError('Client name or channel ID is required.');
      return;
    }
    setApproveError('');
    const ok = await onSubmitApproval({
      version: brief.version,
      clientIdentifier: clientIdentifier.trim(),
      confirmationText: confirmationText.trim(),
      method: project.channel || 'manual',
      status: approveModal,
    });
    if (ok) {
      setApproveModal(null);
    }
  };

  const canApproveVersion = Boolean(brief?.version && brief.version >= 1) && !isDirty;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="secondary"
          size="sm"
          loading={downloadingPdf}
          disabled={!brief?.version || downloadingPdf}
          onClick={() => onDownloadPdf(brief?.version)}
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Download PDF
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={!canApproveVersion || approving}
            onClick={() => openApproveModal('changes_requested')}
          >
            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
            Request changes
          </Button>
          <Button
            size="sm"
            disabled={!canApproveVersion || approving}
            onClick={() => openApproveModal('approved')}
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Record approval
          </Button>
        </div>
      </div>

      {isDirty && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-unclear/35 bg-unclear-soft px-3 py-2 text-xs text-unclear">
          <span>
            Unsaved brief edits — save as a new version before approving or
            downloading.
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={handleReset}
          >
            Discard
          </Button>
        </div>
      )}

      {/* Editorial Document Sheet */}
      <article className="overflow-hidden rounded-xl border border-border-strong/70 bg-white shadow-[var(--shadow-desk-md)]">
        {/* Paper Masthead */}
        <div className="border-b border-border bg-paper/70 px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-accent">
              <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Project Brief Document</span>
            </div>
            <span className="rounded-md border border-border bg-surface px-2 py-0.5 font-display text-xs font-bold text-ink">
              {brief?.version ? `Version ${brief.version}` : 'Draft Preview'}
            </span>
          </div>
          <p className="mt-1 text-xs text-ink-muted">
            Prepared for <strong className="text-ink">{project.clientName}</strong>
            {brief?.createdAt ? ` · Updated ${formatDateTime(brief.createdAt)}` : ''}
          </p>
          <div className="mt-3">
            <ApprovalBanner brief={brief} approval={approval} versions={versions} />
          </div>
        </div>

        {/* Editable Document Body */}
        <form onSubmit={handleSave} className="space-y-4 p-4 sm:p-5">
          <Input
            label="Brief title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />

          <Textarea
            label="Summary"
            rows={3}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />

          <div className="space-y-3 border-t border-border/80 pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Specification sections
            </h3>
            {BRIEF_SECTION_FIELDS.map((field) => (
              <div
                key={field.key}
                className="rounded-lg border border-border/80 bg-paper/45 p-3"
              >
                <Textarea
                  label={field.label}
                  rows={2}
                  value={sections[field.key] ?? 'To be confirmed'}
                  onChange={(e) =>
                    setSections((prev) => ({
                      ...prev,
                      [field.key]: e.target.value,
                    }))
                  }
                />
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-border/80 bg-confirmed-soft/25 p-3.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-confirmed">
              Confirmed checklist (confirmed items only)
            </h3>
            {brief?.confirmedChecklist?.length > 0 ? (
              <ul className="mt-2.5 space-y-1.5 text-sm text-ink">
                {brief.confirmedChecklist.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-confirmed"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-ink-muted">
                No confirmed items yet. Confirmed requirements appear here
                automatically.
              </p>
            )}
          </div>

          <div className="space-y-3 border-t border-border/80 pt-3">
            <Input
              label="Version change note"
              placeholder="e.g. Updated budget and acceptance criteria"
              value={changeNote}
              onChange={(e) => setChangeNote(e.target.value)}
            />

            <Button
              type="submit"
              size="sm"
              className="w-full"
              loading={saving}
              disabled={!isDirty || saving}
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              Save as version {(brief?.version || 0) + 1}
            </Button>
          </div>
        </form>
      </article>

      {versions.length > 0 && (
        <div className="rounded-xl border border-border bg-paper/70 p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Version history</span>
          </div>
          <ul className="mt-2.5 space-y-2">
            {versions.map((ver) => {
              const isInvalidated =
                ver.approved &&
                ver.approval &&
                ver.approval.active === false;

              return (
                <li
                  key={ver.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-ink">
                        v{ver.version}
                      </span>
                      {ver.approved && !isInvalidated && (
                        <Badge
                          icon={CheckCircle2}
                          label="Approved"
                          tone="confirmed"
                        />
                      )}
                      {isInvalidated && (
                        <Badge
                          icon={AlertCircle}
                          label="Approval no longer valid"
                          tone="missing"
                        />
                      )}
                      {!ver.approved && (
                        <Badge label="Draft" tone="neutral" />
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-ink-muted">
                      {ver.changeNote || 'Updated'} ·{' '}
                      {formatDateTime(ver.createdAt)}
                    </p>
                  </div>

                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => onDownloadPdf(ver.version)}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    PDF
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <Modal
        open={Boolean(approveModal)}
        onClose={() => setApproveModal(null)}
        title={
          approveModal === 'approved'
            ? `Record client approval for v${brief?.version}`
            : `Request changes on v${brief?.version}`
        }
        description={
          approveModal === 'approved'
            ? 'Manual confirmations are labelled as recorded by the developer (not a verified signature).'
            : 'Recording change requests reopens clarification in the Review stage.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setApproveModal(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="approve-brief-form"
              loading={approving}
            >
              {approveModal === 'approved'
                ? 'Confirm approval'
                : 'Submit change request'}
            </Button>
          </>
        }
      >
        <form
          id="approve-brief-form"
          onSubmit={handleApprovalSubmit}
          className="space-y-3.5"
          noValidate
        >
          <Input
            label="Client name or channel ID"
            value={clientIdentifier}
            onChange={(e) => setClientIdentifier(e.target.value)}
            error={approveError}
          />
          <Textarea
            label="Client confirmation text"
            rows={3}
            placeholder={
              approveModal === 'approved'
                ? 'Paste client confirmation message...'
                : 'What changes did the client request?'
            }
            value={confirmationText}
            onChange={(e) => setConfirmationText(e.target.value)}
          />
        </form>
      </Modal>
    </div>
  );
}

import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardCopy,
  HelpCircle,
  Mail,
  MessageCircleQuestion,
  Send,
  Trash2,
  Undo2,
} from 'lucide-react';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { Modal } from '../../components/Modal';
import { Textarea } from '../../components/Textarea';
import { Tooltip } from '../../components/Tooltip';
import { useToast } from '../../components/Toast';
import { formatDateTime, formatQuestionsForWhatsApp } from '../../lib/formatters';
import { ColorSwatches } from './ColorSwatches';

const QUESTION_STATUS_BADGE = {
  pending: { label: 'Draft', icon: HelpCircle, tone: 'neutral' },
  approved: { label: 'Approved', icon: CheckCircle2, tone: 'accent' },
  copied: { label: 'Copied', icon: ClipboardCopy, tone: 'confirmed' },
  sent: { label: 'Sent', icon: Send, tone: 'confirmed' },
};

export function QuestionsTab({
  projectTitle,
  questions,
  onSaveQuestions,
  onActionQuestions,
  saving,
  onDirtyChange,
  tgStatus = null,
  gmStatus = null,
  onOpenSendModal,
}) {
  const { showToast } = useToast();
  const [drafts, setDrafts] = useState(questions);
  const [sendModalOpen, setSendModalOpen] = useState(false);

  useEffect(() => {
    setDrafts(questions);
  }, [questions]);

  const isDirty = JSON.stringify(drafts) !== JSON.stringify(questions);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const moveItem = (idx, delta) => {
    const target = idx + delta;
    if (target < 0 || target >= drafts.length) return;
    const copy = [...drafts];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    setDrafts(copy);
  };

  const removeItem = (idx) => {
    setDrafts((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateText = (idx, text) => {
    // Editing an approved/copied/sent question returns it to Draft immediately
    setDrafts((prev) =>
      prev.map((q, i) =>
        i === idx
          ? {
              ...q,
              text,
              approved: false,
              status: 'pending',
              sentAt: null,
              sentChannel: null,
              sentRecipient: null,
            }
          : q
      )
    );
  };

  // Single Approve / Unapprove persists immediately so Connector counts update live and survive refresh
  const handleToggleApprove = async (idx) => {
    const cleanList = drafts.filter((q) => q.text.trim().length > 0);
    const target = drafts[idx];
    if (!target || target.status === 'sent' || !target.text.trim()) return;

    const nextApproved = !target.approved;
    const nextQuestions = cleanList.map((q) =>
      q.id === target.id
        ? {
            ...q,
            approved: nextApproved,
            status: nextApproved ? 'approved' : 'pending',
          }
        : q
    );

    setDrafts(nextQuestions);
    await onSaveQuestions({ questions: nextQuestions });
  };

  const handleApproveAll = async () => {
    const cleanList = drafts.filter((q) => q.text.trim().length > 0);
    if (cleanList.length === 0) return;

    const nextQuestions = cleanList.map((q) =>
      q.status === 'sent'
        ? q
        : {
            ...q,
            approved: true,
            status: 'approved',
          }
    );

    setDrafts(nextQuestions);
    const ok = await onSaveQuestions({ questions: nextQuestions });
    if (ok) {
      showToast({
        type: 'success',
        title: 'All questions approved',
        message: 'Ready to send via Telegram, Gmail, or WhatsApp.',
      });
    }
  };

  const handleSaveChanges = async () => {
    const clean = drafts.filter((q) => q.text.trim().length > 0);
    await onSaveQuestions({ questions: clean });
  };

  const handleCopyAllWhatsApp = async () => {
    const activeList = drafts.filter((q) => q.text.trim().length > 0);
    if (activeList.length === 0) return;

    const formatted = formatQuestionsForWhatsApp(projectTitle, activeList);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(formatted);
      } else {
        const el = document.createElement('textarea');
        el.value = formatted;
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      }
    } catch {
      // Proceed even if browser blocks clipboard permission in headless environments
    }

    await onActionQuestions({
      questions: activeList,
      action: 'copy',
    });

    showToast({
      type: 'success',
      title: 'Copied for WhatsApp',
      message: 'Questions copied and project moved to Wait stage.',
    });
  };

  const handleConfirmSend = async () => {
    const activeList = drafts.filter((q) => q.text.trim().length > 0);
    await onActionQuestions({
      questions: activeList,
      action: 'send',
    });
    setSendModalOpen(false);
    showToast({
      type: 'success',
      title: 'Marked as sent',
      message: 'Project moved to Wait stage for client reply.',
    });
  };

  if (questions.length === 0 && drafts.length === 0) {
    return (
      <EmptyState
        icon={MessageCircleQuestion}
        title="No open questions"
        description="Run AI analysis on a client request to rank up to 3 high-impact clarification questions."
      />
    );
  }

  const approvedUnsentCount = drafts.filter(
    (q) => q.approved === true && q.status !== 'sent'
  ).length;
  const hasUnapprovedDrafts = drafts.some(
    (q) => q.status !== 'sent' && !q.approved
  );

  const telegramReady = Boolean(tgStatus?.configured && tgStatus?.connected);
  const gmailReady = Boolean(
    gmStatus?.configured &&
      gmStatus?.connected &&
      !gmStatus?.needsReconnect &&
      gmStatus?.project?.threadId &&
      gmStatus?.project?.clientEmail
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          Ranked by impact on scope, deadline, acceptance, and cost (max 3).
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {hasUnapprovedDrafts && (
            <Button
              variant="secondary"
              size="sm"
              disabled={saving || drafts.length === 0}
              onClick={handleApproveAll}
            >
              <CheckCheck className="h-3.5 w-3.5 text-confirmed" aria-hidden="true" />
              Approve all
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            disabled={saving || drafts.length === 0}
            onClick={handleCopyAllWhatsApp}
          >
            <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" />
            Copy all (WhatsApp)
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={saving || drafts.length === 0}
            onClick={() => setSendModalOpen(true)}
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            Mark sent
          </Button>
        </div>
      </div>

      {approvedUnsentCount > 0 && (telegramReady || gmailReady) && onOpenSendModal && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/25 bg-accent-soft px-3 py-2.5 text-xs">
          <span className="font-medium text-ink">
            {approvedUnsentCount} approved{' '}
            {approvedUnsentCount === 1 ? 'question' : 'questions'} ready to send:
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {telegramReady && (
              <Button
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={saving || isDirty}
                onClick={() => onOpenSendModal('telegram')}
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                Send via Telegram
              </Button>
            )}
            {gmailReady && (
              <Button
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={saving || isDirty}
                onClick={() => onOpenSendModal('gmail')}
              >
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                Send via Gmail
              </Button>
            )}
          </div>
        </div>
      )}

      {isDirty && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-unclear/35 bg-unclear-soft px-3 py-2 text-xs text-unclear">
          <span>You have unsaved question changes. Editing a question returns it to Draft.</span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setDrafts(questions)}
              disabled={saving}
            >
              Reset
            </Button>
            <Button
              size="sm"
              className="h-7 px-2.5 text-xs"
              loading={saving}
              onClick={handleSaveChanges}
            >
              Save order & edits
            </Button>
          </div>
        </div>
      )}

      <div className="space-y-3">
        {drafts.map((q, idx) => {
          const statusMeta =
            QUESTION_STATUS_BADGE[q.status] || QUESTION_STATUS_BADGE.pending;
          const isSent = q.status === 'sent';

          return (
            <div
              key={q.id}
              style={{ '--stagger-index': idx }}
              className="animate-desk-stagger rounded-xl border border-border bg-paper/70 p-3.5 shadow-[var(--shadow-desk-sm)] transition-colors hover:border-border-strong"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-white">
                    {idx + 1}
                  </span>
                  <span className="text-xs font-medium text-ink-muted">
                    {(q.targetItemLabel || q.group || q.slot || 'Question').replace(/_/g, ' ')} · Impact {q.impact}
                  </span>
                </div>

                <Badge
                  icon={statusMeta.icon}
                  label={statusMeta.label}
                  tone={statusMeta.tone}
                />
              </div>

              <div className="mt-2.5">
                <Textarea
                  label={`Question ${idx + 1}`}
                  rows={2}
                  value={q.text}
                  onChange={(e) => updateText(idx, e.target.value)}
                />
              </div>

              {(q.whyItMatters || q.reason) && (
                <p className="mt-1.5 text-xs text-ink-muted">
                  Why it matters: {q.whyItMatters || q.reason}
                </p>
              )}

              {Array.isArray(q.options) && q.options.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5" data-testid={`question-options-${idx}`}>
                  {q.options.map((opt) => (
                    <span
                      key={opt.id || opt.label}
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                        opt.isOther
                          ? 'border-dashed border-border-strong bg-paper text-ink-muted'
                          : 'border-border bg-surface text-ink'
                      }`}
                    >
                      {opt.label}
                    </span>
                  ))}
                </div>
              )}

              <ColorSwatches palettes={q.palettes} />

              {isSent && (q.sentAt || q.sentRecipient) && (
                <p className="mt-2 text-[11px] font-medium text-confirmed">
                  Sent{q.sentChannel ? ` via ${q.sentChannel}` : ''}
                  {q.sentRecipient ? ` to ${q.sentRecipient}` : ''}
                  {q.sentAt ? ` · ${formatDateTime(q.sentAt)}` : ''}
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5">
                <div className="flex items-center gap-1">
                  <Tooltip content="Move question up" side="top">
                    <button
                      type="button"
                      aria-label={`Move question ${idx + 1} up`}
                      disabled={idx === 0 || saving}
                      onClick={() => moveItem(idx, -1)}
                      className="rounded p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink disabled:opacity-40 cursor-pointer"
                    >
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </Tooltip>
                  <Tooltip content="Move question down" side="top">
                    <button
                      type="button"
                      aria-label={`Move question ${idx + 1} down`}
                      disabled={idx === drafts.length - 1 || saving}
                      onClick={() => moveItem(idx, 1)}
                      className="rounded p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink disabled:opacity-40 cursor-pointer"
                    >
                      <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>

                <div className="flex items-center gap-2">
                  {!isSent && (
                    <Button
                      variant={q.approved ? 'secondary' : 'ghost'}
                      size="sm"
                      disabled={saving || !q.text.trim()}
                      className="h-7 px-2 text-xs"
                      onClick={() => handleToggleApprove(idx)}
                    >
                      {q.approved ? (
                        <>
                          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Unapprove
                        </>
                      ) : (
                        <>
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          Approve
                        </>
                      )}
                    </Button>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove question ${idx + 1}`}
                    onClick={() => removeItem(idx)}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-ink-muted hover:bg-missing-soft hover:text-missing cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <Modal
        open={sendModalOpen}
        onClose={() => setSendModalOpen(false)}
        title="Mark questions as sent?"
        description="Confirm that these questions have been dispatched manually. The project stage will move to Wait."
        footer={
          <>
            <Button variant="secondary" onClick={() => setSendModalOpen(false)}>
              Cancel
            </Button>
            <Button loading={saving} onClick={handleConfirmSend}>
              Confirm sent
            </Button>
          </>
        }
      >
        <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-paper p-3 text-xs text-ink">
          {formatQuestionsForWhatsApp(projectTitle, drafts)}
        </pre>
      </Modal>
    </div>
  );
}

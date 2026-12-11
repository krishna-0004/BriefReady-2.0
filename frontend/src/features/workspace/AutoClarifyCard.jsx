import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  PauseCircle,
  RefreshCw,
  Square,
} from 'lucide-react';
import { connectorsApi } from '../../api/client';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { formatDateTime } from '../../lib/formatters';

const STATUS_META = {
  idle: { label: 'Off', tone: 'neutral', icon: Bot },
  analysing: { label: 'Analysing', tone: 'accent', icon: RefreshCw },
  waiting: { label: 'Waiting for client', tone: 'accent', icon: Clock },
  paused: { label: 'Paused', tone: 'unclear', icon: PauseCircle },
  complete: { label: 'Complete', tone: 'confirmed', icon: CheckCircle2 },
};

function formatCheckTime(value) {
  if (!value) return 'Not checked yet';
  return formatDateTime(value);
}

export function AutoClarifyCard({
  project,
  clientEmail,
  hasThread,
  onProjectUpdated,
  onToast,
}) {
  const toastContext = useToast();
  const notify = onToast || toastContext?.showToast;
  const ac = project?.autoClarify || {};
  const statusKey = ac.status || 'idle';
  const statusMeta = STATUS_META[statusKey] || STATUS_META.idle;
  const isEnabled = Boolean(ac.enabled);
  const questionsSent = ac.questionsSentCount || 0;
  const maxQuestions = ac.maxQuestions || 10;
  const activity = [...(ac.activity || [])].reverse();

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmRecipient, setConfirmRecipient] = useState(clientEmail || '');
  const [consentChecked, setConsentChecked] = useState(false);
  const [busyAction, setBusyAction] = useState('');

  useEffect(() => {
    if (clientEmail && !confirmOpen) {
      setConfirmRecipient(clientEmail);
    }
  }, [clientEmail, confirmOpen]);

  const handleToggle = () => {
    if (busyAction) return;
    if (isEnabled) {
      handleStop();
      return;
    }
    setConfirmRecipient(clientEmail || '');
    setConsentChecked(false);
    setConfirmOpen(true);
  };

  const handleEnableConfirm = async (e) => {
    e.preventDefault();
    if (!consentChecked || busyAction) return;
    setBusyAction('enable');
    try {
      const res = await connectorsApi.gmailAutoClarifyEnable(project.id, {
        confirmRecipient: confirmRecipient.trim(),
        consentGranted: true,
      });
      setConfirmOpen(false);
      await onProjectUpdated?.(res.project);
      if (res.outcome === 'question_sent') {
        notify?.({
          type: 'success',
          title: 'Auto Clarify started',
          message: 'Analysed thread and sent the first question.',
        });
      } else if (res.outcome === 'complete') {
        notify?.({
          type: 'success',
          title: 'Clarification complete',
          message: 'Unapproved draft brief created for your review.',
        });
      } else if (res.outcome === 'paused') {
        notify?.({
          type: 'error',
          title: 'Auto Clarify paused',
          message: res.project?.autoClarify?.pauseReason || 'Auto Clarify paused.',
        });
      } else {
        notify?.({
          type: 'info',
          title: 'Auto Clarify active',
          message: 'Waiting for client reply.',
        });
      }
    } catch (err) {
      notify?.({
        type: 'error',
        title: 'Could not enable Auto Clarify',
        message: err.displayMessage || err.message || 'Request failed.',
      });
    } finally {
      setBusyAction('');
    }
  };

  const handleCheckNow = async () => {
    if (!isEnabled || busyAction) return;
    setBusyAction('check');
    try {
      const res = await connectorsApi.gmailAutoClarifyCheck(project.id);
      await onProjectUpdated?.(res.project);
      if (res.outcome === 'question_sent') {
        notify?.({
          type: 'success',
          title: 'Next question sent',
          message: 'Processed reply and sent the next question.',
        });
      } else if (res.outcome === 'complete') {
        notify?.({
          type: 'success',
          title: 'Clarification complete',
          message: 'Draft brief is ready in the Brief tab for review.',
        });
      } else if (res.outcome === 'paused') {
        notify?.({
          type: 'error',
          title: 'Auto Clarify paused',
          message: res.project?.autoClarify?.pauseReason || 'Auto Clarify paused.',
        });
      } else {
        notify?.({
          type: 'info',
          title: 'Thread checked',
          message: 'No new client reply yet.',
        });
      }
    } catch (err) {
      notify?.({
        type: 'error',
        title: 'Check failed',
        message: err.displayMessage || err.message || 'Failed to check thread.',
      });
    } finally {
      setBusyAction('');
    }
  };

  const handleStop = async () => {
    if (busyAction) return;
    setBusyAction('stop');
    try {
      const res = await connectorsApi.gmailAutoClarifyStop(project.id);
      await onProjectUpdated?.(res.project);
      notify?.({
        type: 'info',
        title: 'Auto Clarify stopped',
        message: 'Background Gmail polling stopped.',
      });
    } catch (err) {
      notify?.({
        type: 'error',
        title: 'Stop failed',
        message: err.displayMessage || err.message || 'Could not stop Auto Clarify.',
      });
    } finally {
      setBusyAction('');
    }
  };

  return (
    <div
      className="mt-3 rounded-lg border border-border bg-surface-muted/40 p-3 space-y-2.5"
      data-testid="auto-clarify-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-accent" aria-hidden="true" />
          <span className="text-xs font-semibold text-ink">Auto Clarify</span>
          <Badge
            icon={statusMeta.icon}
            label={statusMeta.label}
            tone={statusMeta.tone}
          />
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={isEnabled}
          aria-label="Toggle Auto Clarify"
          disabled={!hasThread || Boolean(project?.paused) || Boolean(busyAction)}
          onClick={handleToggle}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${
            isEnabled
              ? 'border-accent bg-accent'
              : 'border-border bg-surface-muted'
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
              isEnabled ? 'translate-x-4' : 'translate-x-0.5'
            }`}
          />
        </button>
      </div>

      <p className="text-[11px] text-ink-muted">
        Opt-in mode: polls this Gmail thread every 60s and sends one plain-language question per reply (never auto-approves the brief).
      </p>

      {!hasThread && (
        <p className="text-xs text-unclear">
          Select a Gmail thread above before enabling Auto Clarify.
        </p>
      )}

      {project?.paused && (
        <p className="text-xs text-unclear">
          Project is paused. Unpause the project to run Auto Clarify.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/80 bg-surface px-2.5 py-2 text-xs">
        <div>
          <span className="font-medium text-ink">Questions sent: </span>
          <span className="text-ink-muted" data-testid="auto-clarify-count">
            {questionsSent} / {maxQuestions}
          </span>
        </div>
        <div className="text-[11px] text-ink-muted">
          <span>Last checked: </span>
          <span data-testid="auto-clarify-last-checked">
            {formatCheckTime(ac.lastCheckedAt)}
          </span>
        </div>
      </div>

      {statusKey === 'paused' && ac.pauseReason && (
        <div
          className="flex items-start gap-2 rounded-md border border-unclear/30 bg-unclear-soft/60 px-2.5 py-2 text-xs text-ink"
          role="status"
          data-testid="auto-clarify-pause-banner"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-unclear mt-0.5" />
          <div>
            <p className="font-medium text-unclear">
              Paused{ac.pauseCode ? ` (${ac.pauseCode})` : ''}
            </p>
            <p className="text-ink-muted">{ac.pauseReason}</p>
          </div>
        </div>
      )}

      {statusKey === 'complete' && (
        <div
          className="flex items-start gap-2 rounded-md border border-confirmed/30 bg-confirmed-soft/60 px-2.5 py-2 text-xs text-ink"
          role="status"
          data-testid="auto-clarify-complete-banner"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-confirmed mt-0.5" />
          <div>
            <p className="font-medium text-confirmed">Clarification complete</p>
            <p className="text-ink-muted">
              {ac.developerNotification?.message ||
                'Unapproved draft brief created in the Brief tab. Review it before approving or sending the PDF.'}
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={!isEnabled || Boolean(busyAction)}
          loading={busyAction === 'check'}
          onClick={handleCheckNow}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Check now
        </Button>

        <Button
          size="sm"
          variant="secondary"
          disabled={!isEnabled || Boolean(busyAction)}
          loading={busyAction === 'stop'}
          onClick={handleStop}
        >
          <Square className="h-3.5 w-3.5" />
          Stop
        </Button>
      </div>

      <div className="space-y-1.5">
        <p className="text-[11px] font-medium text-ink-muted uppercase tracking-wide">
          Activity timeline
        </p>
        {activity.length === 0 ? (
          <p className="text-[11px] text-ink-muted italic">
            No Auto Clarify activity yet.
          </p>
        ) : (
          <ul
            className="max-h-36 space-y-1.5 overflow-y-auto pr-1"
            aria-label="Auto Clarify activity timeline"
          >
            {activity.map((entry, idx) => (
              <li
                key={`${entry.type}-${entry.at}-${idx}`}
                className="rounded border border-border/70 bg-surface px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2 text-ink-muted">
                  <span className="font-medium text-ink capitalize">
                    {String(entry.type || 'event').replace(/_/g, ' ')}
                  </span>
                  <span>{formatDateTime(entry.at)}</span>
                </div>
                <p className="mt-0.5 text-ink-muted">{entry.message}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => !busyAction && setConfirmOpen(false)}
        title="Enable Auto Clarify for Gmail"
        description="Confirm the exact recipient and automated clarification rules before starting."
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={Boolean(busyAction)}
              onClick={() => setConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              type="submit"
              form="auto-clarify-enable-form"
              loading={busyAction === 'enable'}
              disabled={!consentChecked || !confirmRecipient.trim()}
            >
              Start Auto Clarify
            </Button>
          </>
        }
      >
        <form
          id="auto-clarify-enable-form"
          onSubmit={handleEnableConfirm}
          className="space-y-3"
        >
          <Input
            id="auto-clarify-recipient"
            label="Confirm client email recipient"
            value={confirmRecipient}
            onChange={(e) => setConfirmRecipient(e.target.value)}
            placeholder={clientEmail || 'client@example.com'}
            required
          />

          <ul className="space-y-1 rounded-lg bg-surface-muted p-2.5 text-xs text-ink-muted">
            <li>• Analyses existing client messages and checks this thread every 60s.</li>
            <li>• Sends only 1 plain-language question at a time (max 10 per project).</li>
            <li>• Pauses immediately on conflicts, client questions, legal/pricing talk, or errors.</li>
            <li>• Never approves or sends the brief automatically.</li>
          </ul>

          <label className="flex items-start gap-2 text-xs text-ink cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-border accent-accent"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
            />
            <span>
              I confirm this recipient and consent to AI reading client replies and automatically sending clarifying questions on this thread.
            </span>
          </label>
        </form>
      </Modal>
    </div>
  );
}

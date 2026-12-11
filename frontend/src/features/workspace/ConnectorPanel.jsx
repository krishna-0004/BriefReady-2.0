import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCopy,
  FileText,
  Info,
  Link2,
  Mail,
  RefreshCw,
  RotateCcw,
  Send,
  Unlink,
} from 'lucide-react';
import { connectorsApi } from '../../api/client';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { formatDateTime } from '../../lib/formatters';
import { AutoClarifyCard } from './AutoClarifyCard';

function getTelegramMissingReason(tgStatus) {
  if (!tgStatus?.configured) {
    return 'Missing setup: set TELEGRAM_BOT_TOKEN and TELEGRAM_BOT_USERNAME in backend/.env.';
  }
  if (!tgStatus.connected) {
    return 'Client chat not linked yet: create a 30m invite and ask the client to open the bot link.';
  }
  return '';
}

function getGmailMissingReason(gmStatus) {
  if (!gmStatus?.configured) {
    return 'Missing setup: set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, and TOKEN_ENCRYPTION_KEY in backend/.env.';
  }
  if (gmStatus.needsReconnect) {
    return 'Gmail login expired: click Reconnect to sign in again.';
  }
  if (!gmStatus.connected) {
    return 'Gmail account not connected: click Connect Gmail to link your Google account.';
  }
  if (!gmStatus.project?.threadId) {
    return 'No thread selected: click Choose thread and pick the client conversation thread.';
  }
  if (!gmStatus.project?.clientEmail) {
    return 'Selected thread has no client email address: choose a thread containing client messages.';
  }
  return '';
}

export function ConnectorPanel({
  project,
  brief,
  loading = false,
  tgStatus = null,
  gmStatus = null,
  sending = false,
  onRefreshStatuses,
  onRefreshWorkspace,
  onOpenSendModal,
  onGoToQuestions,
}) {
  const { showToast } = useToast();
  const [inviteInfo, setInviteInfo] = useState(null);
  const [threads, setThreads] = useState([]);
  const [busy, setBusy] = useState(false);

  const isDisabled = busy || sending;

  const copyText = async (val, label) => {
    try {
      await navigator.clipboard?.writeText(val);
    } catch {
      // ignore headless clipboard errors
    }
    showToast({ type: 'success', title: `${label} copied` });
  };

  // Telegram actions
  const handleCreateInvite = async () => {
    setBusy(true);
    try {
      const res = await connectorsApi.telegramInvite(project.id);
      setInviteInfo(res);
      await onRefreshStatuses?.();
      showToast({
        type: 'success',
        title: 'Invitation generated',
        message: 'Single-use link expires in 30 minutes.',
      });
    } catch (err) {
      showToast({ type: 'error', title: 'Invite failed', message: err.message });
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectTelegram = async () => {
    if (!window.confirm('Disconnect this Telegram chat from the project?')) return;
    setBusy(true);
    try {
      await connectorsApi.telegramDisconnect(project.id);
      setInviteInfo(null);
      await Promise.all([onRefreshStatuses?.(), onRefreshWorkspace?.()]);
      showToast({ type: 'info', title: 'Telegram disconnected' });
    } catch (err) {
      showToast({ type: 'error', title: 'Disconnect failed', message: err.message });
    } finally {
      setBusy(false);
    }
  };

  // Gmail actions
  const handleConnectGmail = async () => {
    setBusy(true);
    try {
      const { authUrl } = await connectorsApi.gmailAuthUrl(project.id);
      window.location.assign(authUrl);
    } catch (err) {
      showToast({ type: 'error', title: 'Gmail connect failed', message: err.message });
      setBusy(false);
    }
  };

  const handleLoadThreads = async () => {
    setBusy(true);
    try {
      const items = await connectorsApi.gmailListThreads(project.id);
      setThreads(items);
    } catch (err) {
      showToast({ type: 'error', title: 'Could not list threads', message: err.message });
      await onRefreshStatuses?.();
    } finally {
      setBusy(false);
    }
  };

  const handleSelectThread = async (threadId) => {
    setBusy(true);
    try {
      await connectorsApi.gmailSelectThread(project.id, threadId);
      setThreads([]);
      await Promise.all([onRefreshStatuses?.(), onRefreshWorkspace?.()]);
      showToast({ type: 'success', title: 'Gmail thread linked' });
    } catch (err) {
      showToast({ type: 'error', title: 'Thread select failed', message: err.message });
    } finally {
      setBusy(false);
    }
  };

  const handleSyncGmail = async () => {
    setBusy(true);
    try {
      const res = await connectorsApi.gmailSync(project.id);
      await Promise.all([onRefreshStatuses?.(), onRefreshWorkspace?.()]);
      showToast({
        type: 'success',
        title: 'Gmail sync complete',
        message: `${res.syncedCount} new ${res.syncedCount === 1 ? 'reply' : 'replies'} imported.`,
      });
    } catch (err) {
      showToast({ type: 'error', title: 'Sync failed', message: err.message });
      await onRefreshStatuses?.();
    } finally {
      setBusy(false);
    }
  };

  const handleUnlinkGmail = async () => {
    if (!window.confirm('Unlink this Gmail thread from the project?')) return;
    setBusy(true);
    try {
      await connectorsApi.gmailUnlinkThread(project.id);
      await Promise.all([onRefreshStatuses?.(), onRefreshWorkspace?.()]);
      showToast({ type: 'info', title: 'Gmail thread unlinked' });
    } catch (err) {
      showToast({ type: 'error', title: 'Unlink failed', message: err.message });
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectGmail = async () => {
    if (!window.confirm('Revoke and delete stored Gmail tokens for your account?')) {
      return;
    }
    setBusy(true);
    try {
      await connectorsApi.gmailDisconnect();
      await Promise.all([onRefreshStatuses?.(), onRefreshWorkspace?.()]);
      showToast({ type: 'info', title: 'Gmail disconnected and tokens revoked' });
    } catch (err) {
      showToast({ type: 'error', title: 'Disconnect failed', message: err.message });
    } finally {
      setBusy(false);
    }
  };

  const handleRetryLastDelivery = () => {
    const last = project.lastDelivery;
    if (!last?.channel || !last?.type) return;
    onOpenSendModal(last.channel, last.type, last.recipient || '');
  };

  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }

  const lastDelivery = project.lastDelivery;
  const allQuestions = project.pendingQuestions || [];
  const approvedUnsentCount = allQuestions.filter(
    (q) => q.approved === true && q.status !== 'sent'
  ).length;
  const sentQuestionsCount = allQuestions.filter((q) => q.status === 'sent').length;

  const tgMissing = getTelegramMissingReason(tgStatus);
  const gmMissing = getGmailMissingReason(gmStatus);
  const tgReady = !tgMissing;
  const gmReady = !gmMissing;

  return (
    <div className="space-y-4">
      {project.channel === 'manual' && (
        <div className="rounded-xl border border-border bg-paper/70 p-3.5 text-xs text-ink-muted">
          <div className="flex items-center gap-2 font-semibold text-ink">
            <FileText className="h-4 w-4 text-ink-muted" aria-hidden="true" />
            <span>Manual channel</span>
          </div>
          <p className="mt-1">
            Use the Conversation paste box, copy WhatsApp questions, and record
            manual client approvals. You can also connect Telegram or Gmail below
            at any time.
          </p>
        </div>
      )}

      {approvedUnsentCount === 0 && (
        <div
          role="status"
          data-testid="approve-first-notice"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-unclear/35 bg-unclear-soft px-3.5 py-2.5 text-xs text-ink"
        >
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-unclear" aria-hidden="true" />
            <div>
              <p className="font-semibold text-unclear">
                Approve at least one question first
              </p>
              {sentQuestionsCount > 0 && (
                <p className="mt-0.5 text-ink-muted">
                  All previously approved questions ({sentQuestionsCount}) have already been sent.
                </p>
              )}
            </div>
          </div>
          {onGoToQuestions && (
            <button
              type="button"
              onClick={onGoToQuestions}
              className="font-semibold text-accent underline hover:text-accent-hover cursor-pointer"
            >
              Open Questions tab
            </button>
          )}
        </div>
      )}

      {lastDelivery?.status && (
        <div
          data-testid="last-delivery-banner"
          className={`rounded-xl border p-3 text-xs ${
            lastDelivery.status === 'failed'
              ? 'border-missing/35 bg-missing-soft'
              : 'border-confirmed/30 bg-confirmed-soft'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-ink">
              {lastDelivery.status === 'failed' ? (
                <AlertCircle className="h-4 w-4 text-missing" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-confirmed" aria-hidden="true" />
              )}
              <span>
                Last send ({lastDelivery.channel} · {lastDelivery.type}):{' '}
                {lastDelivery.status}
              </span>
            </div>
            {lastDelivery.status === 'failed' && (
              <Button
                variant="secondary"
                size="sm"
                className="h-7 px-2 text-xs"
                disabled={isDisabled}
                onClick={handleRetryLastDelivery}
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Retry send
              </Button>
            )}
          </div>
          <p className="mt-1 text-ink-muted">
            Recipient: {lastDelivery.recipient} ·{' '}
            {formatDateTime(lastDelivery.sentAt)}
          </p>
          {lastDelivery.errorMessage && (
            <p className="mt-1 font-medium text-missing">
              {lastDelivery.errorMessage}
            </p>
          )}
        </div>
      )}

      {/* Telegram Connector Card */}
      <div className="rounded-xl border border-border bg-paper/50 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Send className="h-4 w-4 text-accent" aria-hidden="true" />
            <h3 className="font-display text-sm font-semibold text-ink">
              Telegram
            </h3>
          </div>
          {!tgStatus?.configured ? (
            <Badge icon={AlertCircle} label="Not configured" tone="neutral" />
          ) : tgStatus.connected ? (
            <Badge
              icon={CheckCircle2}
              label={`Connected (${tgStatus.chatId})`}
              tone="confirmed"
            />
          ) : (
            <Badge icon={Link2} label="Not linked" tone="unclear" />
          )}
        </div>

        {tgMissing && (
          <p className="text-xs text-ink-muted" data-testid="telegram-missing-reason">
            {tgMissing}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={isDisabled || !tgStatus?.configured}
            onClick={handleCreateInvite}
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            Create 30m invite
          </Button>

          {tgReady && (
            <>
              <Button
                size="sm"
                disabled={isDisabled || approvedUnsentCount === 0}
                onClick={() => onOpenSendModal('telegram', 'questions')}
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                Send questions ({approvedUnsentCount})
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={isDisabled || !brief?.version}
                onClick={() => onOpenSendModal('telegram', 'brief_pdf')}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                Send PDF v{brief?.version || '?'}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-missing hover:bg-missing-soft hover:text-missing"
                disabled={isDisabled}
                onClick={handleDisconnectTelegram}
              >
                <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                Disconnect
              </Button>
            </>
          )}
        </div>

        {inviteInfo && (
          <div className="rounded-lg border border-border bg-surface p-2.5 text-xs space-y-1.5">
            <p className="font-medium text-ink">
              Single-use invite (expires {formatDateTime(inviteInfo.expiresAt)}):
            </p>
            <div className="flex items-center justify-between gap-2">
              <code className="truncate text-[11px] text-accent">
                {inviteInfo.inviteUrl || inviteInfo.botCommand}
              </code>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs shrink-0"
                onClick={() =>
                  copyText(
                    inviteInfo.inviteUrl || inviteInfo.botCommand,
                    'Invite'
                  )
                }
              >
                <ClipboardCopy className="h-3 w-3" aria-hidden="true" />
                Copy
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Gmail Connector Card */}
      <div className="rounded-xl border border-border bg-paper/50 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-unclear" aria-hidden="true" />
            <h3 className="font-display text-sm font-semibold text-ink">
              Gmail
            </h3>
          </div>
          {!gmStatus?.configured ? (
            <Badge icon={AlertCircle} label="Not configured" tone="neutral" />
          ) : gmStatus.needsReconnect ? (
            <Badge icon={AlertCircle} label="Reconnect required" tone="missing" />
          ) : gmStatus.connected ? (
            <Badge
              icon={CheckCircle2}
              label={gmStatus.email || 'Connected'}
              tone="confirmed"
            />
          ) : (
            <Badge icon={Link2} label="Not connected" tone="unclear" />
          )}
        </div>

        {gmMissing && (
          <p className="text-xs text-ink-muted" data-testid="gmail-missing-reason">
            {gmMissing}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {gmStatus?.configured && (!gmStatus.connected || gmStatus.needsReconnect) && (
            <Button size="sm" disabled={isDisabled} onClick={handleConnectGmail}>
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              {gmStatus.needsReconnect ? 'Reconnect' : 'Connect Gmail'}
            </Button>
          )}

          {gmStatus?.connected && !gmStatus.needsReconnect && (
            <>
              <Button
                variant="secondary"
                size="sm"
                disabled={isDisabled}
                onClick={handleLoadThreads}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {gmStatus.project?.threadId ? 'Change thread' : 'Choose thread'}
              </Button>

              {gmStatus.project?.threadId && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isDisabled}
                  onClick={handleSyncGmail}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Sync replies
                </Button>
              )}

              {gmReady && (
                <>
                  <Button
                    size="sm"
                    disabled={isDisabled || approvedUnsentCount === 0}
                    onClick={() => onOpenSendModal('gmail', 'questions')}
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    Send questions ({approvedUnsentCount})
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isDisabled || !brief?.version}
                    onClick={() => onOpenSendModal('gmail', 'brief_pdf')}
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    Send PDF v{brief?.version || '?'}
                  </Button>
                </>
              )}

              <Button
                variant="ghost"
                size="sm"
                className="text-missing hover:bg-missing-soft hover:text-missing"
                disabled={isDisabled}
                onClick={handleDisconnectGmail}
              >
                <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                Disconnect
              </Button>
            </>
          )}
        </div>

        {gmStatus?.project?.threadId && (
          <div className="rounded-lg border border-border bg-surface p-2.5 text-xs space-y-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-semibold text-ink">
                  {gmStatus.project.subject}
                </p>
                <p className="truncate text-ink-muted">
                  Client: {gmStatus.project.clientEmail || 'Not detected'}
                </p>
                <p className="text-[11px] text-ink-muted">
                  Last sync:{' '}
                  {gmStatus.project.lastSyncAt
                    ? formatDateTime(gmStatus.project.lastSyncAt)
                    : 'Not synced yet'}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-ink-muted"
                onClick={handleUnlinkGmail}
              >
                Unlink
              </Button>
            </div>
          </div>
        )}

        {gmStatus?.configured && gmStatus?.connected && (
          <AutoClarifyCard
            project={project}
            clientEmail={
              gmStatus?.project?.clientEmail ||
              project?.channelLinks?.gmailClientEmail ||
              ''
            }
            hasThread={Boolean(
              gmStatus?.project?.threadId || project?.channelLinks?.gmailThreadId
            )}
            onProjectUpdated={async () => {
              await onRefreshWorkspace?.();
              await onRefreshStatuses?.();
            }}
          />
        )}

        {threads.length > 0 && (
          <ul className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-surface p-2">
            {threads.map((t) => (
              <li
                key={t.threadId}
                className="flex items-center justify-between gap-2 rounded-md border border-border/70 p-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-ink">{t.subject}</p>
                  <p className="truncate text-[11px] text-ink-muted">
                    {t.fromName} ({t.fromEmail})
                  </p>
                </div>
                <Button
                  size="sm"
                  className="h-7 px-2 text-xs shrink-0"
                  disabled={isDisabled}
                  onClick={() => handleSelectThread(t.threadId)}
                >
                  Select
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

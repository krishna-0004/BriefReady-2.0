import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileText,
  Link2,
  MessageCircleQuestion,
  RotateCcw,
} from 'lucide-react';
import { connectorsApi } from '../../api/client';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { Modal } from '../../components/Modal';
import { Tabs } from '../../components/Tabs';
import { useToast } from '../../components/Toast';
import { formatQuestionWithOptions } from '../../lib/formatters';
import { BriefTab } from './BriefTab';
import { ConnectorPanel } from './ConnectorPanel';
import { QuestionsTab } from './QuestionsTab';

function buildExactSendPreview({ project, brief, channel, type, gmStatus, unsentApproved }) {
  if (!channel || !type) return '';
  const numbered = unsentApproved.map((q, idx) => formatQuestionWithOptions(q, idx + 1));

  if (channel === 'telegram') {
    if (type === 'questions') {
      return [
        `Questions for ${project.title}:`,
        '',
        ...numbered,
        '',
        'Please reply directly in this chat so we can update your project brief.',
      ].join('\n');
    }
    return [
      `Attachment: brief-${project.id}-v${brief?.version || '?'}.pdf`,
      `Caption: ${project.title} — Brief v${brief?.version || '?'}. Please review and use a button below to approve or request changes.`,
      'Buttons: [Approve brief] [Request changes]',
    ].join('\n');
  }

  const baseSubject = gmStatus?.project?.subject || project.title;
  const replySubject = /^re:/i.test(baseSubject) ? baseSubject : `Re: ${baseSubject}`;
  const clientEmail = gmStatus?.project?.clientEmail || '';

  if (type === 'questions') {
    return [
      `To: ${clientEmail}`,
      `Subject: ${replySubject}`,
      '',
      `Hi ${project.clientName},`,
      '',
      `To finalize the project brief for "${project.title}", could you reply to this email with answers to these questions?`,
      '',
      ...numbered,
      '',
      'Thank you!',
    ].join('\n');
  }

  return [
    `To: ${clientEmail}`,
    `Subject: ${replySubject}`,
    `Attachment: brief-${project.id}-v${brief?.version || '?'}.pdf`,
    '',
    `Hi ${project.clientName},`,
    '',
    `Attached is Project Brief v${brief?.version || '?'} for "${project.title}".`,
    'Please reply in this thread to confirm approval of this version or share any requested changes.',
    '',
    'Thank you!',
  ].join('\n');
}

export function RightPanel({
  activeTab,
  onTabChange,
  project,
  requirements = [],
  savingReqId = null,
  questions,
  brief,
  approval,
  versions,
  savingQuestions,
  savingBrief,
  downloadingPdf,
  approving,
  devPackProgress = { active: false, step: 0, total: 3, label: '' },
  questionsDirty,
  briefDirty,
  onSaveQuestions,
  onActionQuestions,
  onSaveBrief,
  onDownloadPdf,
  onGenerateDeveloperPack,
  onUpdateRequirement,
  onRemoveRequirement,
  onSubmitApproval,
  onQuestionsDirtyChange,
  onBriefDirtyChange,
  onRefreshWorkspace,
  initialConnectorStatuses = null,
}) {
  const { showToast } = useToast();
  const [connectorLoading, setConnectorLoading] = useState(!initialConnectorStatuses);
  const [tgStatus, setTgStatus] = useState(initialConnectorStatuses?.telegram || null);
  const [gmStatus, setGmStatus] = useState(initialConnectorStatuses?.gmail || null);

  // Shared confirmation modal state for both QuestionsTab and ConnectorPanel
  const [sendModal, setSendModal] = useState(null); // { channel, type }
  const [confirmRecipient, setConfirmRecipient] = useState('');
  const [sendError, setSendError] = useState('');
  const [sendErrorCode, setSendErrorCode] = useState('');
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);

  const loadStatuses = useCallback(async () => {
    if (initialConnectorStatuses) {
      setTgStatus(initialConnectorStatuses.telegram || null);
      setGmStatus(initialConnectorStatuses.gmail || null);
      setConnectorLoading(false);
      return;
    }
    setConnectorLoading(true);
    try {
      const [tg, gm] = await Promise.all([
        connectorsApi.telegramStatus(project.id),
        connectorsApi.gmailStatus(project.id),
      ]);
      setTgStatus(tg);
      setGmStatus(gm);
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Could not load connector status',
        message: err.message,
      });
    } finally {
      setConnectorLoading(false);
    }
  }, [project.id, showToast, initialConnectorStatuses]);

  useEffect(() => {
    loadStatuses();
  }, [loadStatuses]);

  const handleSelectTab = (nextTab) => {
    if (nextTab === activeTab) return;
    if (
      activeTab === 'brief' &&
      briefDirty &&
      !window.confirm('You have unsaved brief changes. Discard them and switch tabs?')
    ) {
      return;
    }
    if (
      activeTab === 'questions' &&
      questionsDirty &&
      !window.confirm('You have unsaved question changes. Discard them and switch tabs?')
    ) {
      return;
    }
    onTabChange(nextTab);
  };

  const approvedUnsentQuestions = (questions || []).filter(
    (q) => q.approved === true && q.status !== 'sent'
  );

  const openSendModal = (channel, type, prefillRecipient = '') => {
    setConfirmRecipient(prefillRecipient || '');
    setSendError('');
    setSendErrorCode('');
    setSendModal({ channel, type });
  };

  const boundRecipientForModal =
    sendModal?.channel === 'telegram'
      ? tgStatus?.chatId || ''
      : gmStatus?.project?.clientEmail || '';

  const exactPreviewText = sendModal
    ? buildExactSendPreview({
        project,
        brief,
        channel: sendModal.channel,
        type: sendModal.type,
        gmStatus,
        unsentApproved: approvedUnsentQuestions,
      })
    : '';

  const handleConfirmSend = async (e) => {
    e.preventDefault();
    if (sendingRef.current || sending) return;

    const recipient = confirmRecipient.trim();
    if (!recipient) {
      setSendError('Enter the exact recipient to confirm.');
      return;
    }

    sendingRef.current = true;
    setSending(true);
    setSendError('');
    setSendErrorCode('');

    try {
      const payload = {
        type: sendModal.type,
        confirmRecipient: recipient,
        version: sendModal.type === 'brief_pdf' ? brief?.version : undefined,
      };
      let res;
      if (sendModal.channel === 'telegram') {
        res = await connectorsApi.telegramSend(project.id, payload);
      } else {
        res = await connectorsApi.gmailSend(project.id, payload);
      }
      setSendModal(null);
      await Promise.all([loadStatuses(), onRefreshWorkspace?.(res?.project || true)]);
      showToast({
        type: 'success',
        title: 'Sent successfully',
        message:
          sendModal.type === 'questions'
            ? `Sent ${approvedUnsentQuestions.length} approved question${approvedUnsentQuestions.length === 1 ? '' : 's'} to ${boundRecipientForModal}.`
            : `Brief PDF sent to ${boundRecipientForModal}.`,
      });
    } catch (err) {
      setSendError(err.message || 'Send failed');
      setSendErrorCode(err.code || '');
      await Promise.all([loadStatuses(), onRefreshWorkspace?.()]);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const handleReconnectGmailFromModal = async () => {
    try {
      const { authUrl } = await connectorsApi.gmailAuthUrl(project.id);
      window.location.assign(authUrl);
    } catch (err) {
      setSendError(err.message || 'Could not start Gmail reconnect');
    }
  };

  const tabs = [
    {
      id: 'questions',
      label: `Questions (${questions.length})`,
      icon: MessageCircleQuestion,
    },
    {
      id: 'brief',
      label: `Brief ${brief?.version ? `v${brief.version}` : ''}`.trim(),
      icon: FileText,
    },
    {
      id: 'connector',
      label: 'Connector',
      icon: Link2,
    },
  ];

  return (
    <section
      aria-label="Questions, Brief and Connector"
      className="flex flex-col rounded-xl border border-border bg-surface shadow-[var(--shadow-desk-sm)] lg:h-full lg:min-h-0"
    >
      <div className="shrink-0 border-b border-border/80 px-4 py-3 sm:px-5">
        <Tabs
          tabs={tabs}
          activeId={activeTab}
          onChange={handleSelectTab}
          ariaLabel="Workspace output tabs"
        />
      </div>

      <div
        key={activeTab}
        className="animate-panel-fade desk-scroll flex-1 overflow-y-auto px-4 py-4 sm:px-5 lg:min-h-0"
      >
        {activeTab === 'questions' ? (
          <QuestionsTab
            projectTitle={project.title}
            questions={questions}
            onSaveQuestions={onSaveQuestions}
            onActionQuestions={onActionQuestions}
            saving={savingQuestions || sending}
            onDirtyChange={onQuestionsDirtyChange}
            tgStatus={tgStatus}
            gmStatus={gmStatus}
            onOpenSendModal={(channel) => openSendModal(channel, 'questions')}
          />
        ) : activeTab === 'brief' ? (
          <BriefTab
            project={project}
            requirements={requirements}
            savingReqId={savingReqId}
            brief={brief}
            approval={approval}
            versions={versions}
            saving={savingBrief}
            downloadingPdf={downloadingPdf}
            approving={approving}
            devPackProgress={devPackProgress}
            onSaveBrief={onSaveBrief}
            onDownloadPdf={onDownloadPdf}
            onGenerateDeveloperPack={onGenerateDeveloperPack}
            onUpdateRequirement={onUpdateRequirement}
            onRemoveRequirement={onRemoveRequirement}
            onSubmitApproval={onSubmitApproval}
            onDirtyChange={onBriefDirtyChange}
          />
        ) : (
          <ConnectorPanel
            project={project}
            brief={brief}
            loading={connectorLoading}
            tgStatus={tgStatus}
            gmStatus={gmStatus}
            sending={sending}
            onRefreshStatuses={loadStatuses}
            onRefreshWorkspace={onRefreshWorkspace}
            onOpenSendModal={openSendModal}
            onGoToQuestions={() => handleSelectTab('questions')}
          />
        )}
      </div>

      <Modal
        open={Boolean(sendModal)}
        onClose={() => {
          if (!sending) setSendModal(null);
        }}
        title={`Confirm sending via ${sendModal?.channel === 'telegram' ? 'Telegram' : 'Gmail'}`}
        description="Verify the channel, bound client recipient, and exact message below before sending."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={sending}
              onClick={() => setSendModal(null)}
            >
              Cancel
            </Button>
            {sendErrorCode === 'GMAIL_RECONNECT_REQUIRED' && (
              <Button
                variant="secondary"
                disabled={sending}
                onClick={handleReconnectGmailFromModal}
              >
                Reconnect Gmail
              </Button>
            )}
            <Button
              type="submit"
              form="connector-send-form"
              loading={sending}
              disabled={sending}
            >
              {sendError ? (
                <>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry send
                </>
              ) : (
                'Confirm & send'
              )}
            </Button>
          </>
        }
      >
        <form
          id="connector-send-form"
          onSubmit={handleConfirmSend}
          className="space-y-3"
          noValidate
        >
          <div className="rounded-lg border border-border bg-paper/70 p-3 text-xs space-y-1">
            <p>
              <span className="font-semibold text-ink">Channel:</span>{' '}
              {sendModal?.channel === 'telegram' ? 'Telegram (bound chat)' : 'Gmail (bound thread reply)'}
            </p>
            <p>
              <span className="font-semibold text-ink">Recipient:</span>{' '}
              <code className="text-accent">{boundRecipientForModal}</code>
            </p>
          </div>

          <div className="space-y-1">
            <p className="text-xs font-medium text-ink">Exact message to send</p>
            <pre
              data-testid="send-message-preview"
              className="max-h-44 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-paper p-3 text-xs text-ink"
            >
              {exactPreviewText}
            </pre>
          </div>

          <Input
            label={
              sendModal?.channel === 'telegram'
                ? `Type bound Telegram Chat ID (${boundRecipientForModal}) to confirm`
                : `Type bound client email (${boundRecipientForModal}) to confirm`
            }
            placeholder={boundRecipientForModal}
            value={confirmRecipient}
            disabled={sending}
            onChange={(e) => {
              setConfirmRecipient(e.target.value);
              if (sendError) setSendError('');
            }}
            error={sendError}
          />
        </form>
      </Modal>
    </section>
  );
}

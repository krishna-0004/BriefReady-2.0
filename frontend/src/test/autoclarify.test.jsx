import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import { AutoClarifyCard } from '../features/workspace/AutoClarifyCard';
import { ConnectorPanel } from '../features/workspace/ConnectorPanel';
import { connectorsApi } from '../api/client';

function makeProject(autoClarifyOverrides = {}, extra = {}) {
  return {
    id: 'proj-1',
    title: 'Client Onboarding Tool',
    clientName: 'Sam',
    channel: 'gmail',
    stage: 'review',
    paused: false,
    pendingQuestions: [],
    channelLinks: {
      gmailConnected: true,
      gmailThreadId: 'thread-1',
      gmailSubject: 'Onboarding Tool Thread',
      gmailClientEmail: 'sam@acme.com',
      gmailLastSyncAt: '2026-12-10T10:00:00.000Z',
    },
    autoClarify: {
      enabled: false,
      status: 'idle',
      pauseReason: null,
      pauseCode: null,
      confirmedRecipient: null,
      consentConfirmedAt: null,
      questionsSentCount: 0,
      maxQuestions: 10,
      awaitingReply: false,
      lastCheckedAt: null,
      developerNotification: null,
      activity: [],
      ...autoClarifyOverrides,
    },
    ...extra,
  };
}

describe('AutoClarifyCard and ConnectorPanel Auto Clarify UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('starts Off by default and requires confirmation modal with recipient & consent before enabling', async () => {
    const user = userEvent.setup();
    const enableSpy = vi
      .spyOn(connectorsApi, 'gmailAutoClarifyEnable')
      .mockResolvedValue({
        outcome: 'question_sent',
        project: makeProject({
          enabled: true,
          status: 'waiting',
          questionsSentCount: 1,
          awaitingReply: true,
          lastCheckedAt: '2026-12-10T10:05:00.000Z',
          activity: [
            {
              type: 'question_sent',
              message: 'Sent question 1/10 (budget)',
              at: '2026-12-10T10:05:00.000Z',
            },
          ],
        }),
      });
    const onProjectUpdated = vi.fn();

    render(
      <ToastProvider>
        <AutoClarifyCard
          project={makeProject()}
          clientEmail="sam@acme.com"
          hasThread={true}
          onProjectUpdated={onProjectUpdated}
        />
      </ToastProvider>
    );

    const toggle = screen.getByRole('switch', { name: /Toggle Auto Clarify/i });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('Off')).toBeInTheDocument();
    expect(screen.getByTestId('auto-clarify-count')).toHaveTextContent('0 / 10');
    expect(screen.getByRole('button', { name: /Check now/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Stop/i })).toBeDisabled();

    await user.click(toggle);

    const startBtn = screen.getByRole('button', { name: /Start Auto Clarify/i });
    expect(startBtn).toBeDisabled();
    expect(screen.getByLabelText(/Confirm client email recipient/i)).toHaveValue(
      'sam@acme.com'
    );

    const checkbox = screen.getByRole('checkbox');
    await user.click(checkbox);
    expect(startBtn).toBeEnabled();

    await user.click(startBtn);

    await waitFor(() => {
      expect(enableSpy).toHaveBeenCalledWith('proj-1', {
        confirmRecipient: 'sam@acme.com',
        consentGranted: true,
      });
    });
    expect(onProjectUpdated).toHaveBeenCalled();
  });

  it('displays Waiting for client, 3 / 10 count, timeline, and handles Check now & Stop', async () => {
    const user = userEvent.setup();
    const checkSpy = vi
      .spyOn(connectorsApi, 'gmailAutoClarifyCheck')
      .mockResolvedValue({ outcome: 'waiting', project: makeProject({ enabled: true, status: 'waiting', questionsSentCount: 3 }) });
    const stopSpy = vi
      .spyOn(connectorsApi, 'gmailAutoClarifyStop')
      .mockResolvedValue({ outcome: 'stopped', project: makeProject({ enabled: false, status: 'paused', pauseReason: 'Stopped by developer' }) });
    const onProjectUpdated = vi.fn();

    render(
      <ToastProvider>
        <AutoClarifyCard
          project={makeProject({
            enabled: true,
            status: 'waiting',
            questionsSentCount: 3,
            lastCheckedAt: '2026-12-10T10:15:00.000Z',
            activity: [
              {
                type: 'enabled',
                message: 'Auto Clarify enabled for sam@acme.com',
                at: '2026-12-10T10:10:00.000Z',
              },
              {
                type: 'question_sent',
                message: 'Sent question 3/10 (deadline)',
                at: '2026-12-10T10:14:00.000Z',
              },
            ],
          })}
          clientEmail="sam@acme.com"
          hasThread={true}
          onProjectUpdated={onProjectUpdated}
        />
      </ToastProvider>
    );

    expect(screen.getByText('Waiting for client')).toBeInTheDocument();
    expect(screen.getByTestId('auto-clarify-count')).toHaveTextContent('3 / 10');
    expect(screen.getByText(/Sent question 3\/10/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Check now/i }));
    await waitFor(() => expect(checkSpy).toHaveBeenCalledWith('proj-1'));

    await user.click(screen.getByRole('button', { name: /Stop/i }));
    await waitFor(() => expect(stopSpy).toHaveBeenCalledWith('proj-1'));
  });

  it('shows Paused banner with reason and Complete banner with draft notice inside ConnectorPanel', () => {
    const pausedProject = makeProject({
      enabled: false,
      status: 'paused',
      pauseCode: 'CONFLICT_DETECTED',
      pauseReason: 'Conflicting client statements detected.',
      questionsSentCount: 2,
    });

    const { rerender } = render(
      <ToastProvider>
        <ConnectorPanel
          project={pausedProject}
          brief={{ version: 1, approved: false }}
          gmStatus={{
            configured: true,
            connected: true,
            project: {
              threadId: 'thread-1',
              subject: 'Onboarding Tool Thread',
              clientEmail: 'sam@acme.com',
            },
          }}
          tgStatus={{ configured: false, connected: false }}
        />
      </ToastProvider>
    );

    expect(screen.getByTestId('auto-clarify-pause-banner')).toHaveTextContent(
      'Conflicting client statements detected.'
    );

    const completeProject = makeProject({
      enabled: false,
      status: 'complete',
      questionsSentCount: 4,
      developerNotification: {
        title: 'Brief draft ready for review',
        message: 'All important items are confirmed or deferred.',
      },
    });

    rerender(
      <ToastProvider>
        <ConnectorPanel
          project={completeProject}
          brief={{ version: 2, approved: false }}
          gmStatus={{
            configured: true,
            connected: true,
            project: {
              threadId: 'thread-1',
              subject: 'Onboarding Tool Thread',
              clientEmail: 'sam@acme.com',
            },
          }}
          tgStatus={{ configured: false, connected: false }}
        />
      </ToastProvider>
    );

    expect(screen.getByTestId('auto-clarify-complete-banner')).toHaveTextContent(
      'All important items are confirmed or deferred.'
    );
    expect(screen.getByText('Complete')).toBeInTheDocument();
  });
});

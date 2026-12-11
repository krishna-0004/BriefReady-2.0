import { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { authApi, connectorsApi } from '../api/client';
import { ProtectedRoute } from '../components/ProtectedRoute';
import { StatusBadge } from '../components/StatusBadge';
import { ToastProvider } from '../components/Toast';
import { AuthProvider } from '../context/AuthContext';
import { ApprovalBanner } from '../features/workspace/ApprovalBanner';
import { ConflictCard } from '../features/workspace/ConflictCard';
import { HighlightedText } from '../features/workspace/HighlightedText';
import { RequirementCard } from '../features/workspace/RequirementCard';
import { RequirementsPanel } from '../features/workspace/RequirementsPanel';
import { RightPanel } from '../features/workspace/RightPanel';

describe('HighlightedText', () => {
  it('wraps only the exact matched substring in a highlight mark with sweep animation', () => {
    render(
      <HighlightedText
        text="I need a modern website for my restaurant with online booking."
        highlightQuote="online booking"
        sweepKey={1}
      />
    );

    const mark = screen.getByTestId('highlighted-quote');
    expect(mark).toHaveTextContent('online booking');
    expect(mark).toHaveClass('evidence-quote', 'evidence-sweep');
  });

  it('renders plain text safely without raw HTML when quote does not match', () => {
    render(
      <HighlightedText
        text="Safe <script>alert(1)</script> text"
        highlightQuote="missing quote"
      />
    );
    expect(screen.queryByTestId('highlighted-quote')).not.toBeInTheDocument();
    expect(
      screen.getByText('Safe <script>alert(1)</script> text')
    ).toBeInTheDocument();
  });
});

describe('StatusBadge', () => {
  it('always displays icon + word + tone colour for every status', () => {
    const { rerender, container } = render(<StatusBadge status="confirmed" />);
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeInTheDocument();

    rerender(<StatusBadge status="unclear" />);
    expect(screen.getByText('Unclear')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeInTheDocument();

    rerender(<StatusBadge status="missing" />);
    expect(screen.getByText('Missing')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeInTheDocument();

    rerender(<StatusBadge status="missing" deferred />);
    expect(screen.getByText('Deferred')).toBeInTheDocument();

    rerender(<StatusBadge status="unclear" conflict />);
    expect(screen.getByText('Conflict')).toBeInTheDocument();

    rerender(<StatusBadge status="unclear" needsReview />);
    expect(screen.getByText('Needs review')).toBeInTheDocument();
  });
});

describe('ConflictCard', () => {
  it('shows both conflicting values side by side and handles quote jump and choose actions', () => {
    const onJumpToQuote = vi.fn();
    const onResolve = vi.fn();

    render(
      <ConflictCard
        requirement={{
          id: 'req-deadline',
          slot: 'deadline',
          label: 'Deadline',
          conflict: true,
          conflictValues: [
            {
              value: '20 December 2026',
              messageId: 'm1',
              quote: 'Delivery on 20 December 2026',
            },
            {
              value: '25 December 2026',
              messageId: 'm2',
              quote: 'change it to 25 December 2026',
            },
          ],
        }}
        onJumpToQuote={onJumpToQuote}
        onResolve={onResolve}
      />
    );

    expect(screen.getByText('20 December 2026')).toBeInTheDocument();
    expect(screen.getByText('25 December 2026')).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Delivery on 20 December 2026/));
    expect(onJumpToQuote).toHaveBeenCalledWith({
      messageId: 'm1',
      quote: 'Delivery on 20 December 2026',
    });

    const chooseButtons = screen.getAllByRole('button', { name: /Choose this/i });
    expect(chooseButtons).toHaveLength(2);
    fireEvent.click(chooseButtons[1]);
    expect(onResolve).toHaveBeenCalledWith('25 December 2026');
  });
});

describe('ApprovalBanner', () => {
  it('renders draft, approved stamp, invalidated approval, and changes requested states', () => {
    const { rerender } = render(
      <ApprovalBanner brief={{ version: 1, approved: false }} versions={[]} />
    );
    expect(screen.getByTestId('approval-draft')).toHaveTextContent(/Draft v1/);

    rerender(
      <ApprovalBanner
        brief={{ version: 2, approved: true }}
        approval={{
          version: 2,
          status: 'approved',
          clientIdentifier: 'Marco Rossi',
          method: 'manual',
          verified: false,
          active: true,
          approvedAt: '2026-12-10T10:00:00Z',
        }}
        versions={[{ version: 2, approved: true }]}
      />
    );
    const stamp = screen.getByTestId('approval-stamp');
    expect(stamp).toHaveTextContent(/Approved · Version 2/);
    expect(stamp).toHaveTextContent(/Marco Rossi/);
    expect(stamp).toHaveTextContent(/not a verified signature/);

    // After scope edit creates v3, approval on v2 is no longer valid
    rerender(
      <ApprovalBanner
        brief={{ version: 3, approved: false }}
        approval={null}
        versions={[
          { version: 3, approved: false },
          {
            version: 2,
            approved: true,
            approval: { active: false, invalidatedByVersion: 3 },
          },
        ]}
      />
    );
    const invalidated = screen.getByTestId('approval-invalidated');
    expect(invalidated).toHaveTextContent(/Approval no longer valid/);
    expect(invalidated).toHaveTextContent(/v2/);

    // Changes requested
    rerender(
      <ApprovalBanner
        brief={{ version: 3, approved: false }}
        approval={{
          version: 3,
          status: 'changes_requested',
          confirmationText: 'Please clarify hosting.',
        }}
        versions={[{ version: 3, approved: false }]}
      />
    );
    expect(screen.getByTestId('approval-changes-requested')).toHaveTextContent(
      /Changes requested on v3/
    );
  });
});

describe('Mixed-language highlighting & expired session handling', () => {
  it('highlights Hindi and Rupee quotes verbatim without breaking', () => {
    render(
      <HighlightedText
        text="हमें restaurant website चाहिए budget ₹50,000."
        highlightQuote="₹50,000"
        sweepKey={1}
      />
    );
    expect(screen.getByTestId('highlighted-quote')).toHaveTextContent('₹50,000');
  });

  it('redirects protected routes to login when briefready:unauthorized fires', async () => {
    const meSpy = vi
      .spyOn(authApi, 'me')
      .mockResolvedValue({ id: 'u1', name: 'Alex', email: 'alex@studio.dev' });

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <ToastProvider>
          <AuthProvider>
            <Routes>
              <Route
                path="/dashboard"
                element={
                  <ProtectedRoute>
                    <div>Protected Workspace</div>
                  </ProtectedRoute>
                }
              />
              <Route path="/login" element={<div>Login Screen</div>} />
            </Routes>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Protected Workspace')).toBeInTheDocument();
    });

    fireEvent(window, new CustomEvent('briefready:unauthorized'));

    await waitFor(() => {
      expect(screen.getByText('Login Screen')).toBeInTheDocument();
    });

    meSpy.mockRestore();
  });
});

describe('RequirementsPanel multi-feature rendering, quote dedup, and mode banners', () => {
  it('renders separate feature cards, deduplicates identical quotes, and shows mock and fallback banners', () => {
    const reqs = [
      {
        id: 'req-f1',
        slot: 'features',
        label: 'Feature: email',
        value: 'email',
        status: 'confirmed',
        sources: [
          { messageId: 'm1', quote: 'email' },
          { messageId: 'm2', quote: 'email' },
        ],
        needsReview: false,
        conflict: false,
        deferred: false,
      },
      {
        id: 'req-f2',
        slot: 'features',
        label: 'Optional feature: WhatsApp',
        value: 'maybe WhatsApp',
        status: 'unclear',
        sources: [{ messageId: 'm1', quote: 'maybe WhatsApp' }],
        needsReview: false,
        conflict: false,
        deferred: false,
      },
    ];

    const { rerender } = render(
      <RequirementsPanel
        requirements={reqs}
        changedSlots={{}}
        aiMode="mock"
        aiFallback={null}
        onJumpToQuote={vi.fn()}
        onSaveEdit={vi.fn()}
        onToggleDefer={vi.fn()}
        onResolveConflict={vi.fn()}
        onRetryAnalysis={vi.fn()}
      />
    );

    expect(screen.getByTestId('mock-mode-banner')).toBeInTheDocument();
    expect(screen.getByText('Feature: email')).toBeInTheDocument();
    expect(screen.getByText('Optional feature: WhatsApp')).toBeInTheDocument();
    // Quote 'email' rendered once despite 2 duplicate sources
    expect(screen.getAllByText('“email”')).toHaveLength(1);

    rerender(
      <RequirementsPanel
        requirements={reqs}
        changedSlots={{}}
        aiMode="fallback"
        aiFallback={{
          aiUnavailable: true,
          fallback: true,
          error: { code: 'AI_TIMEOUT', message: 'Timed out' },
          fallbackChecklist: [
            { slot: 'core_flow', label: 'Core user flow', question: 'What main steps should a user take?' },
          ],
        }}
        onJumpToQuote={vi.fn()}
        onSaveEdit={vi.fn()}
        onToggleDefer={vi.fn()}
        onResolveConflict={vi.fn()}
        onRetryAnalysis={vi.fn()}
      />
    );

    expect(screen.getByTestId('fallback-mode-banner')).toBeInTheDocument();
    expect(screen.getByText(/Fallback results — AI analysis unavailable/)).toBeInTheDocument();
  });

  it('RequirementCard renders unique quotes only', () => {
    render(
      <RequirementCard
        requirement={{
          id: 'f1',
          slot: 'features',
          label: 'Feature: Telegram',
          value: 'Telegram',
          status: 'confirmed',
          sources: [
            { messageId: 'm1', quote: 'Telegram' },
            { messageId: 'm2', quote: 'Telegram' },
          ],
          needsReview: false,
          conflict: false,
          deferred: false,
        }}
        onJumpToQuote={vi.fn()}
        onSaveEdit={vi.fn()}
        onToggleDefer={vi.fn()}
        onResolveConflict={vi.fn()}
      />
    );
    expect(screen.getAllByText('“Telegram”')).toHaveLength(1);
  });
});

describe('Send-to-client approval & connector workflow (RightPanel)', () => {
  function Harness({ telegramConnected = true, gmailConnected = true, gmailThreadId = 'th-1' }) {
    const [activeTab, setActiveTab] = useState('questions');
    const [project, setProject] = useState({
      id: 'proj-1',
      title: 'Team Clarifier',
      clientName: 'Alex',
      channel: 'telegram',
      lastDelivery: null,
      pendingQuestions: [
        {
          id: 'q-1',
          slot: 'features',
          text: 'Should WhatsApp alerts be two-way?',
          reason: 'Scope clarity',
          impact: 95,
          approved: false,
          status: 'pending',
        },
        {
          id: 'q-2',
          slot: 'budget',
          text: 'What budget range works best?',
          reason: 'Cost planning',
          impact: 84,
          approved: false,
          status: 'pending',
        },
      ],
    });

    const handleSaveQuestions = async ({ questions }) => {
      setProject((prev) => ({ ...prev, pendingQuestions: questions }));
      return true;
    };

    return (
      <ToastProvider>
        <RightPanel
          activeTab={activeTab}
          onTabChange={setActiveTab}
          project={project}
          questions={project.pendingQuestions}
          brief={{ version: 1, title: 'Team Clarifier', sections: {} }}
          versions={[]}
          savingQuestions={false}
          savingBrief={false}
          downloadingPdf={false}
          approving={false}
          questionsDirty={false}
          briefDirty={false}
          onSaveQuestions={handleSaveQuestions}
          onActionQuestions={vi.fn()}
          onSaveBrief={vi.fn()}
          onDownloadPdf={vi.fn()}
          onSubmitApproval={vi.fn()}
          onQuestionsDirtyChange={vi.fn()}
          onBriefDirtyChange={vi.fn()}
          onRefreshWorkspace={(updated) => {
            if (updated?.id) setProject(updated);
          }}
          initialConnectorStatuses={{
            telegram: {
              configured: true,
              connected: telegramConnected,
              chatId: telegramConnected ? '555111' : null,
            },
            gmail: {
              configured: true,
              connected: gmailConnected,
              needsReconnect: false,
              email: 'dev@studio.dev',
              project: {
                threadId: gmailThreadId,
                subject: 'App Thread',
                clientEmail: gmailThreadId ? 'client@co.com' : null,
              },
            },
          }}
        />
      </ToastProvider>
    );
  }

  it('shows Approve at least one question first + exact missing channel reasons when count is 0, updates live without refresh on approve, prevents double send, and keeps approval on failure', async () => {
    const tgSpy = vi.spyOn(connectorsApi, 'telegramSend');

    // First verify missing channel reason when Gmail has no thread selected
    const { unmount } = render(<Harness gmailThreadId={null} telegramConnected={false} />);
    fireEvent.click(screen.getByRole('tab', { name: /Connector/i }));
    expect(screen.getByTestId('approve-first-notice')).toHaveTextContent(/Approve at least one question first/i);
    expect(screen.getByTestId('telegram-missing-reason')).toHaveTextContent(/not linked/i);
    expect(screen.getByTestId('gmail-missing-reason')).toHaveTextContent(/No thread selected/i);

    // Link back to Questions tab works
    fireEvent.click(screen.getByText(/Open Questions tab/i));
    expect(screen.getByRole('button', { name: /Approve all/i })).toBeInTheDocument();
    unmount();

    // Render with both channels connected & ready
    render(<Harness />);

    // Switching to Connector initially shows Send questions (0) + notice
    fireEvent.click(screen.getByRole('tab', { name: /Connector/i }));
    expect(screen.getAllByRole('button', { name: /Send questions \(0\)/i })).toHaveLength(2);
    fireEvent.click(screen.getByText(/Open Questions tab/i));

    // Approve q-1 -> persists & shows Send via Telegram / Send via Gmail right in Questions tab
    const approveBtns = screen.getAllByRole('button', { name: /^Approve$/i });
    fireEvent.click(approveBtns[0]);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Send via Telegram/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Send via Gmail/i })).toBeInTheDocument();
    });

    // Switch to Connector tab -> live count is now (1) with NO reload
    fireEvent.click(screen.getByRole('tab', { name: /Connector/i }));
    expect(screen.getAllByRole('button', { name: /Send questions \(1\)/i })).toHaveLength(2);

    // Clicking Send questions (1) opens confirmation with channel, recipient & exact text preview
    fireEvent.click(screen.getAllByRole('button', { name: /Send questions \(1\)/i })[0]);
    expect(screen.getByTestId('send-message-preview')).toHaveTextContent(/1\. Should WhatsApp alerts be two-way\?/);
    expect(screen.getByTestId('send-message-preview')).not.toHaveTextContent(/What budget range/);

    // Simulate slow failure -> button disables while sending & double click sends ONLY ONCE
    let rejectFn;
    tgSpy.mockImplementationOnce(
      () => new Promise((_resolve, reject) => { rejectFn = reject; })
    );
    fireEvent.change(screen.getByLabelText(/Type bound Telegram Chat ID/i), {
      target: { value: '555111' },
    });
    const confirmBtn = screen.getByRole('button', { name: /Confirm & send/i });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(confirmBtn).toBeDisabled();
    expect(tgSpy).toHaveBeenCalledTimes(1);

    rejectFn(new Error('Telegram bot was blocked by the client or the chat is unavailable.'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Retry send/i })).toBeInTheDocument();
    });

    // Retry succeeds -> updates sent status, recipient & time
    tgSpy.mockResolvedValueOnce({
      sent: true,
      delivery: { channel: 'telegram', type: 'questions', status: 'sent', recipient: '555111', sentAt: '2026-12-10T10:00:00Z' },
      project: {
        id: 'proj-1',
        title: 'Team Clarifier',
        clientName: 'Alex',
        channel: 'telegram',
        lastDelivery: { channel: 'telegram', type: 'questions', status: 'sent', recipient: '555111', sentAt: '2026-12-10T10:00:00Z' },
        pendingQuestions: [
          {
            id: 'q-1',
            slot: 'features',
            text: 'Should WhatsApp alerts be two-way?',
            reason: 'Scope clarity',
            impact: 95,
            approved: true,
            status: 'sent',
            sentChannel: 'telegram',
            sentRecipient: '555111',
            sentAt: '2026-12-10T10:00:00Z',
          },
          {
            id: 'q-2',
            slot: 'budget',
            text: 'What budget range works best?',
            reason: 'Cost planning',
            impact: 84,
            approved: false,
            status: 'pending',
          },
        ],
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /Retry send/i }));
    await waitFor(() => {
      expect(screen.getByTestId('last-delivery-banner')).toHaveTextContent(/555111/);
    });
    // Question count returns to 0 after sent
    expect(screen.getAllByRole('button', { name: /Send questions \(0\)/i })).toHaveLength(2);
    // Back in Questions tab -> shows sent recipient & editing returns to Draft
    fireEvent.click(screen.getByText(/Open Questions tab/i));
    expect(screen.getByText(/Sent via telegram to 555111/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Question 1'), {
      target: { value: 'Edited question text?' },
    });
    expect(screen.getAllByText('Draft')).toHaveLength(2);

    tgSpy.mockRestore();
  });
});

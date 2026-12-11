import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import { BriefTab } from '../features/workspace/BriefTab';
import { RequirementsPanel } from '../features/workspace/RequirementsPanel';

const BASE_PROJECT = {
  id: 'p1',
  title: 'SmileCare Dental Website',
  clientName: 'Dr. Sharma',
  channel: 'manual',
  stage: 'review',
  aiConsent: { granted: true },
  projectUnderstanding: { projectTypeLabel: 'Dental clinic website', goal: 'Book visits online' },
};

const BASE_BRIEF = {
  id: 'b1',
  version: 2,
  title: 'SmileCare Dental Website',
  summary: 'Dental clinic site with slot booking and clinic overview.',
  sections: {
    scope: 'Appointment Booking: Online booking',
    budget: '₹35,000',
    deadline: '3 weeks',
    acceptance: 'Test bookings arrive immediately',
    responsibilities: '2 months maintenance',
  },
  confirmedChecklist: ['Appointment Booking: Online booking'],
  openQuestions: [],
  approved: false,
  isStaleComparedToLive: false,
  developerPack: {
    status: 'idle',
    batches: {
      product_and_flows: 'pending',
      architecture_and_design: 'pending',
      delivery_and_traceability: 'pending',
    },
    failedBatch: null,
    error: null,
    data: null,
  },
};

const SAMPLE_REQUIREMENTS = [
  {
    id: 'r1',
    itemKey: 'booking',
    group: 'features',
    slot: 'features',
    label: 'Online booking',
    importance: 'must',
    value: 'Online appointment slot selector',
    status: 'confirmed',
    sources: [{ messageId: 'm1', quote: 'online appointment booking' }],
  },
  {
    id: 'r2',
    itemKey: 'contact_page',
    group: 'pages_or_screens',
    slot: 'pages',
    label: 'Contact page',
    importance: 'should',
    value: 'Clinic phone and location page',
    status: 'suggested',
    sources: [],
  },
];

describe('BriefTab & Suggested Items Review', () => {
  it('shows separate Client Brief / Developer Pack actions and allows confirming/editing/removing suggestions before download', async () => {
    const onDownloadPdf = vi.fn();
    const onGenerateDeveloperPack = vi.fn();
    const onUpdateRequirement = vi.fn().mockResolvedValue(true);
    const onRemoveRequirement = vi.fn();

    render(
      <ToastProvider>
        <BriefTab
          project={BASE_PROJECT}
          requirements={SAMPLE_REQUIREMENTS}
          brief={BASE_BRIEF}
          approval={null}
          versions={[]}
          saving={false}
          downloadingPdf={false}
          approving={false}
          onSaveBrief={vi.fn()}
          onDownloadPdf={onDownloadPdf}
          onGenerateDeveloperPack={onGenerateDeveloperPack}
          onUpdateRequirement={onUpdateRequirement}
          onRemoveRequirement={onRemoveRequirement}
          onSubmitApproval={vi.fn()}
        />
      </ToastProvider>
    );

    expect(screen.getByText(/Suggestions to review/i)).toBeInTheDocument();
    expect(screen.getByText(/Contact page/i)).toBeInTheDocument();

    const dlClientBtn = screen.getByRole('button', { name: /Download Client Brief/i });
    const genDevBtn = screen.getByRole('button', { name: /Generate Developer Pack/i });
    const dlDevBtn = screen.getByRole('button', { name: /Download Developer Pack/i });

    expect(dlClientBtn).not.toBeDisabled();
    expect(genDevBtn).not.toBeDisabled();
    expect(dlDevBtn).toBeDisabled();

    fireEvent.click(dlClientBtn);
    expect(onDownloadPdf).toHaveBeenCalledWith(undefined, 'client');

    fireEvent.click(genDevBtn);
    expect(onGenerateDeveloperPack).toHaveBeenCalledWith({
      version: 2,
      force: false,
    });

    // Confirm suggestion directly from review drawer
    const confirmButtons = screen.getAllByRole('button', { name: /^Confirm$/i });
    fireEvent.click(confirmButtons[0]);
    await waitFor(() => {
      expect(onUpdateRequirement).toHaveBeenCalledWith('r2', {
        status: 'confirmed',
        changeNote: 'Confirmed suggestion into scope',
      });
    });

    // Remove suggestion directly from review drawer
    fireEvent.click(screen.getByRole('button', { name: /^Remove$/i }));
    expect(onRemoveRequirement).toHaveBeenCalledWith('r2');
  });

  it('shows Retry button on partial Developer Pack and enables Download Developer Pack when sections exist', () => {
    const partialBrief = {
      ...BASE_BRIEF,
      developerPack: {
        status: 'partial',
        batches: {
          product_and_flows: 'completed',
          architecture_and_design: 'failed',
          delivery_and_traceability: 'pending',
        },
        failedBatch: 'architecture_and_design',
        error: { code: 'AI_RATE_LIMIT', message: 'Rate limited' },
        data: {
          userStories: [{ id: 'US-1', story: 'Book slot', priority: 'must' }],
        },
      },
    };
    const onGenerateDeveloperPack = vi.fn();
    const onDownloadPdf = vi.fn();

    render(
      <ToastProvider>
        <BriefTab
          project={BASE_PROJECT}
          requirements={SAMPLE_REQUIREMENTS}
          brief={partialBrief}
          approval={null}
          versions={[]}
          saving={false}
          downloadingPdf={false}
          approving={false}
          devPackProgress={{
            active: true,
            step: 2,
            total: 3,
            label: 'Data model, APIs, tech & design',
          }}
          onSaveBrief={vi.fn()}
          onDownloadPdf={onDownloadPdf}
          onGenerateDeveloperPack={onGenerateDeveloperPack}
          onSubmitApproval={vi.fn()}
        />
      </ToastProvider>
    );

    expect(screen.getByText(/Generating Developer Pack \(2\/3\)/i)).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: /Retry failed sections/i });
    expect(retryBtn).toBeInTheDocument();

    const dlDevBtn = screen.getByRole('button', { name: /Download Developer Pack/i });
    expect(dlDevBtn).not.toBeDisabled();
    fireEvent.click(dlDevBtn);
    expect(onDownloadPdf).toHaveBeenCalledWith(2, 'full');
  });

  it('filters Suggested requirements cleanly in RequirementsPanel', () => {
    render(
      <ToastProvider>
        <RequirementsPanel
          requirements={SAMPLE_REQUIREMENTS}
          changedSlots={{}}
          onDismissChanged={vi.fn()}
          onRetryAnalysis={vi.fn()}
          onJumpToQuote={vi.fn()}
          onSaveEdit={vi.fn()}
          onAddItem={vi.fn()}
          onToggleDefer={vi.fn()}
          onResolveConflict={vi.fn()}
        />
      </ToastProvider>
    );

    const suggestedChip = screen.getByRole('button', { name: /Suggested/i });
    fireEvent.click(suggestedChip);
    expect(screen.getByText('Contact page')).toBeInTheDocument();
    expect(screen.queryByText('Online booking')).not.toBeInTheDocument();
  });
});

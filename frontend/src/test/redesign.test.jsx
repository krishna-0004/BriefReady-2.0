import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authApi, connectorsApi, projectsApi } from '../api/client';
import { AppShell } from '../components/AppShell';
import { ToastProvider } from '../components/Toast';
import { AuthProvider } from '../context/AuthContext';
import { RequirementsPanel } from '../features/workspace/RequirementsPanel';
import { DashboardPage } from '../pages/DashboardPage';
import { LandingPage } from '../pages/LandingPage';
import { LoginPage } from '../pages/LoginPage';
import { WorkspacePage } from '../pages/WorkspacePage';

const SAMPLE_USER = { id: 'u1', name: 'Alex Rivera', email: 'alex@studio.dev' };

const SAMPLE_PROJECTS = [
  {
    id: 'p1',
    title: 'Bella Bistro Website',
    clientName: 'Marco Rossi',
    channel: 'manual',
    stage: 'review',
    paused: false,
    pendingQuestions: [{ id: 'q1', text: 'Which booking tool?' }],
    conflicts: [],
    updatedAt: '2026-12-10T10:00:00Z',
  },
  {
    id: 'p2',
    title: 'Pulse Gym App',
    clientName: 'Dana Lee',
    channel: 'telegram',
    stage: 'wait',
    paused: false,
    pendingQuestions: [],
    conflicts: [{ slot: 'deadline' }],
    updatedAt: '2026-12-10T09:00:00Z',
  },
  {
    id: 'p3',
    title: 'Loom Support Agent',
    clientName: 'Samira Khan',
    channel: 'gmail',
    stage: 'approve',
    paused: true,
    pendingQuestions: [],
    conflicts: [],
    updatedAt: '2026-12-10T08:00:00Z',
  },
];

describe('Redesigned Sidebar, Dashboard, Workspace, Landing & Login', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('AppShell renders collapsible sidebar with search and remembers collapsed state', async () => {
    vi.spyOn(authApi, 'me').mockResolvedValue(SAMPLE_USER);

    render(
      <MemoryRouter initialEntries={['/projects/p1']}>
        <ToastProvider>
          <AuthProvider>
            <Routes>
              <Route
                path="/projects/:id"
                element={
                  <AppShell projects={SAMPLE_PROJECTS}>
                    <div>Main Workspace Content</div>
                  </AppShell>
                }
              />
            </Routes>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Main Workspace Content')).toBeInTheDocument();
    });

    expect(screen.getByText('Bella Bistro Website')).toBeInTheDocument();
    expect(screen.getByText('Pulse Gym App')).toBeInTheDocument();

    // Search filters projects in sidebar
    fireEvent.change(screen.getByLabelText('Search sidebar projects'), {
      target: { value: 'Pulse' },
    });
    expect(screen.getByText('Pulse Gym App')).toBeInTheDocument();
    expect(screen.queryByText('Bella Bistro Website')).not.toBeInTheDocument();

    // Collapse sidebar saves to localStorage
    fireEvent.click(screen.getByTestId('sidebar-collapse-btn'));
    expect(window.localStorage.getItem('briefready_sidebar_collapsed')).toBe('true');
  });

  it('DashboardPage displays real summary counts and filters by search, stage, and channel', async () => {
    vi.spyOn(authApi, 'me').mockResolvedValue(SAMPLE_USER);
    vi.spyOn(projectsApi, 'list').mockResolvedValue(SAMPLE_PROJECTS);

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <ToastProvider>
          <AuthProvider>
            <DashboardPage />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText('Bella Bistro Website').length).toBeGreaterThanOrEqual(1);
    });

    const summary = screen.getByLabelText('Project summary');
    expect(summary).toHaveTextContent('3');
    expect(summary).toHaveTextContent('Total projects');
    expect(summary).toHaveTextContent('In clarification');
    expect(summary).toHaveTextContent('Waiting for client');
    expect(summary).toHaveTextContent('Ready for approval');

    // Channel filter narrows to Gmail only
    fireEvent.click(screen.getByRole('button', { name: 'Gmail' }));
    expect(screen.getAllByText('Loom Support Agent').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('heading', { name: 'Bella Bistro Website' })).not.toBeInTheDocument();

    // Clear filters shows EmptyState first if combined with impossible search
    fireEvent.change(screen.getByLabelText('Filter projects'), {
      target: { value: 'zzzzzz' },
    });
    expect(screen.getByText('No matching projects')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('heading', { name: 'Bella Bistro Website' })).toBeInTheDocument();
  });

  it('RequirementsPanel supports collapsible groups', () => {
    render(
      <RequirementsPanel
        requirements={[
          {
            id: 'r1',
            group: 'budget',
            label: 'Total budget',
            importance: 'must',
            value: '$2,500',
            status: 'confirmed',
            sources: [],
            needsReview: false,
            conflict: false,
            deferred: false,
          },
        ]}
        changedSlots={{}}
        aiMode="live"
        aiFallback={null}
        onJumpToQuote={vi.fn()}
        onSaveEdit={vi.fn()}
        onToggleDefer={vi.fn()}
        onResolveConflict={vi.fn()}
        onRetryAnalysis={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Total budget' })).toBeInTheDocument();
    const toggleBtn = screen.getByRole('button', { name: /Budget 1\/1/i });
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('heading', { name: 'Total budget' })).not.toBeInTheDocument();
  });

  it('WorkspacePage shows Next step CTA and allows hiding and unhiding chat on quote jump', async () => {
    vi.spyOn(authApi, 'me').mockResolvedValue(SAMPLE_USER);
    vi.spyOn(projectsApi, 'list').mockResolvedValue(SAMPLE_PROJECTS);
    vi.spyOn(projectsApi, 'get').mockResolvedValue({
      id: 'p1',
      title: 'Bella Bistro Website',
      clientName: 'Marco Rossi',
      channel: 'manual',
      stage: 'review',
      paused: false,
      aiConsent: { granted: true },
      lastAiMode: 'live',
      pendingQuestions: [
        {
          id: 'q1',
          slot: 'core_flow',
          text: 'Table bookings only?',
          reason: 'Clarifies booking scope',
          impact: 95,
          approved: false,
          status: 'pending',
        },
      ],
    });
    vi.spyOn(projectsApi, 'listMessages').mockResolvedValue([
      {
        id: 'm1',
        sender: 'client',
        channel: 'manual',
        text: 'I need a website for my restaurant with online booking.',
        sentAt: '2026-12-10T10:00:00Z',
      },
    ]);
    vi.spyOn(projectsApi, 'listRequirements').mockResolvedValue([
      {
        id: 'r1',
        group: 'features',
        label: 'Online booking',
        importance: 'must',
        value: 'Online booking',
        status: 'confirmed',
        sources: [{ messageId: 'm1', quote: 'online booking' }],
        needsReview: false,
        conflict: false,
        deferred: false,
      },
    ]);
    vi.spyOn(projectsApi, 'getBrief').mockResolvedValue({
      brief: { version: 1, title: 'Bella Bistro Website', summary: 'Summary', sections: {} },
      approval: null,
    });
    vi.spyOn(projectsApi, 'listBriefVersions').mockResolvedValue([]);
    vi.spyOn(connectorsApi, 'telegramStatus').mockResolvedValue({ configured: false, connected: false });
    vi.spyOn(connectorsApi, 'gmailStatus').mockResolvedValue({ configured: false, connected: false });

    render(
      <MemoryRouter initialEntries={['/projects/p1']}>
        <ToastProvider>
          <AuthProvider>
            <Routes>
              <Route path="/projects/:id" element={<WorkspacePage />} />
            </Routes>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('next-step-btn')).toBeInTheDocument();
    });
    expect(screen.getByTestId('next-step-btn')).toHaveTextContent(/Review 1 question/i);

    // Hide conversation column
    fireEvent.click(screen.getByTestId('toggle-conversation-btn'));
    expect(screen.queryByRole('region', { name: 'Conversation' })).not.toBeInTheDocument();

    // Clicking a source quote automatically shows Conversation again and highlights the quote
    fireEvent.click(screen.getByTitle('Jump to source quote in conversation'));
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Conversation' })).toBeInTheDocument();
      expect(screen.getByTestId('highlighted-quote')).toHaveTextContent('online booking');
    });
  });

  it('LandingPage switches interactive evidence example and LoginPage shows friendly validation', async () => {
    vi.spyOn(authApi, 'me').mockRejectedValue(new Error('unauth'));

    const { unmount } = render(
      <MemoryRouter>
        <ToastProvider>
          <AuthProvider>
            <LandingPage />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: '“ASAP”' }));
    expect(screen.getByText('Target launch date')).toBeInTheDocument();
    expect(screen.getByText(/Which launch date works best/i)).toBeInTheDocument();
    unmount();

    render(
      <MemoryRouter>
        <ToastProvider>
          <AuthProvider>
            <LoginPage />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Please enter a valid email address.')).toBeInTheDocument();
    expect(screen.getByText('Please enter your password.')).toBeInTheDocument();
  });
});

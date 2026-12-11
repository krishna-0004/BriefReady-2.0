import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ToastProvider } from '../components/Toast';
import { StatusBadge } from '../components/StatusBadge';
import { ReadinessMeter } from '../features/workspace/ReadinessMeter';
import { ColorSwatches } from '../features/workspace/ColorSwatches';
import { RequirementCard } from '../features/workspace/RequirementCard';
import { RequirementsPanel } from '../features/workspace/RequirementsPanel';
import { QuestionsTab } from '../features/workspace/QuestionsTab';
import { formatQuestionWithOptions } from '../lib/formatters';

describe('Dynamic Checklist UI, Colour Swatches, and Must-Have Readiness', () => {
  it('renders StatusBadge for delegated (You decide) and not_relevant (Not needed)', () => {
    const { rerender } = render(<StatusBadge status="delegated" />);
    expect(screen.getByText('You decide')).toBeInTheDocument();

    rerender(<StatusBadge status="not_relevant" />);
    expect(screen.getByText('Not needed')).toBeInTheDocument();
  });

  it('renders ReadinessMeter based on must-have items cleanly', () => {
    const reqs = [
      { id: '1', importance: 'must', status: 'confirmed', deferred: false },
      { id: '2', importance: 'must', status: 'missing', deferred: false },
      { id: '3', importance: 'should', status: 'delegated', deferred: false },
      { id: '4', importance: 'optional', status: 'not_relevant', deferred: false },
    ];
    render(<ReadinessMeter requirements={reqs} />);
    expect(screen.getByTestId('must-have-progress')).toHaveTextContent(
      /1 of 2 must-have confirmed \(50%\)/i
    );
    expect(screen.getByRole('img', { name: /Readiness 50%/i })).toBeInTheDocument();
  });

  it('renders ColorSwatches visually and strips hex codes from shareable email/chat text', () => {
    const palettes = [
      {
        name: 'Warm Bistro',
        colorNames: ['Cream white', 'Brick red', 'Charcoal dark'],
        hexCodes: ['#FAF6F0', '#B83A2D', '#262322'],
      },
      {
        name: 'Fresh Olive',
        colorNames: ['Warm ivory', 'Olive green', 'Espresso brown'],
        hexCodes: ['#F7F5EE', '#556B2F', '#382B24'],
      },
      {
        name: 'Golden Bistro',
        colorNames: ['Soft sand', 'Saffron gold', 'Deep slate'],
        hexCodes: ['#F4EFE6', '#D49A2A', '#1F2937'],
      },
    ];

    render(<ColorSwatches palettes={palettes} />);
    expect(screen.getByTestId('colour-swatches')).toBeInTheDocument();
    expect(screen.getByText('Warm Bistro')).toBeInTheDocument();
    expect(screen.getByTitle('Brick red (#B83A2D)')).toHaveStyle({ backgroundColor: '#B83A2D' });

    const formattedPalette = formatQuestionWithOptions({
      text: 'Which colour set fits your restaurant best?',
      options: [
        { id: 'a', label: 'Warm Bistro' },
        { id: 'b', label: 'Fresh Olive' },
        { id: 'c', label: 'Golden Bistro' },
        { id: 'other', label: 'Something else', isOther: true },
      ],
      palettes,
    });
    expect(formattedPalette).toContain('Option A (Warm Bistro): Cream white, Brick red, Charcoal dark');
    expect(formattedPalette).toContain('Option B (Fresh Olive): Warm ivory, Olive green, Espresso brown');
    expect(formattedPalette).not.toContain('#B83A2D');

    const formattedChoice = formatQuestionWithOptions({
      text: 'What main action should visitors take?',
      options: [
        { id: 'a', label: 'Book a table' },
        { id: 'other', label: 'Something else', isOther: true },
      ],
    });
    expect(formattedChoice).toContain('Option A: Book a table');
    expect(formattedChoice).toContain('Something else');
  });

  it('renders grouped checklist, understanding card, delegated confirmation, add/remove controls, and legacy grouping', async () => {
    const onSaveEdit = vi.fn().mockResolvedValue(true);
    const onAddItem = vi.fn().mockResolvedValue(true);
    const onRemoveItem = vi.fn().mockResolvedValue(true);

    const reqs = [
      {
        id: 'r-goal',
        itemKey: 'business_goal',
        group: 'goal_and_users',
        slot: 'deliverables',
        label: 'Main goal & diners',
        whyItMatters: 'Keeps the website focused on reservations.',
        importance: 'must',
        answerType: 'choice',
        value: 'Increase evening table bookings',
        status: 'confirmed',
        sources: [{ messageId: 'm1', quote: 'website for my restaurant with online booking' }],
        answeredQuestion: {
          questionId: 'q1',
          questionText: 'What is the main goal?',
          chosenOption: 'More table bookings',
        },
        options: [],
        palettes: [],
        needsReview: false,
        conflict: false,
        deferred: false,
      },
      {
        id: 'r-design',
        itemKey: 'colour_palette',
        group: 'design',
        slot: 'design',
        label: 'Colour mood',
        whyItMatters: 'Sets brand tone cleanly.',
        importance: 'should',
        answerType: 'choice',
        value: 'Warm Bistro — Cream white, Brick red, Charcoal dark (developer to confirm)',
        status: 'delegated',
        sources: [{ messageId: 'm2', quote: 'You decide' }],
        options: [
          { id: 'a', label: 'Warm Bistro' },
          { id: 'other', label: 'Something else', isOther: true },
        ],
        palettes: [
          {
            name: 'Warm Bistro',
            colorNames: ['Cream white', 'Brick red', 'Charcoal dark'],
            hexCodes: ['#FAF6F0', '#B83A2D', '#262322'],
          },
        ],
        needsReview: false,
        conflict: false,
        deferred: false,
      },
      {
        id: 'legacy-1',
        slot: 'budget',
        label: 'Budget',
        value: '$2,500',
        status: 'confirmed',
        sources: [],
        needsReview: false,
        conflict: false,
        deferred: false,
      },
    ];

    render(
      <RequirementsPanel
        requirements={reqs}
        understanding={{
          projectType: 'website',
          projectTypeLabel: 'Restaurant website',
          industry: 'Hospitality',
          goal: 'Take table bookings online',
          users: 'Local diners and restaurant staff',
          understoodSummary: 'Restaurant website focused on table reservations.',
        }}
        changedSlots={{}}
        aiMode="live"
        aiFallback={null}
        onJumpToQuote={vi.fn()}
        onSaveEdit={onSaveEdit}
        onToggleDefer={vi.fn()}
        onResolveConflict={vi.fn()}
        onAddItem={onAddItem}
        onRemoveItem={onRemoveItem}
        onRetryAnalysis={vi.fn()}
      />
    );

    expect(screen.getByText(/Restaurant website · Hospitality/i)).toBeInTheDocument();
    expect(screen.getByText(/Take table bookings online/i)).toBeInTheDocument();
    expect(screen.getByText(/Local diners and restaurant staff/i)).toBeInTheDocument();
    expect(screen.getByText('Main goal & diners')).toBeInTheDocument();
    expect(screen.getByText('Colour mood')).toBeInTheDocument();
    expect(screen.getAllByText('Budget')).toHaveLength(2);
    expect(screen.getByText(/Answered:/)).toBeInTheDocument();
    expect(screen.getByTestId('colour-swatches')).toBeInTheDocument();

    // Delegated ("You decide") action opens confirmation editor pre-set to confirmed -> Save submits
    const confirmBtn = screen.getByRole('button', { name: /Confirm choice/i });
    fireEvent.click(confirmBtn);
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }));
    await waitFor(() => {
      expect(onSaveEdit).toHaveBeenCalledWith(
        'r-design',
        expect.objectContaining({ status: 'confirmed' })
      );
    });

    // Add item form opens and submits
    fireEvent.click(screen.getByRole('button', { name: /Add item/i }));
    fireEvent.change(screen.getByLabelText('Item name'), {
      target: { value: 'Allergy tags' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add to checklist/i }));
    await waitFor(() => {
      expect(onAddItem).toHaveBeenCalledWith(
        expect.objectContaining({ label: 'Allergy tags' })
      );
    });

    // Remove item triggers callback when confirmed
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getAllByRole('button', { name: /^Remove$/i })[0]);
    expect(onRemoveItem).toHaveBeenCalledWith('r-goal');
    confirmSpy.mockRestore();

    // Filter chips include Must-have & You decide
    fireEvent.click(screen.getByRole('button', { name: /^You decide/i }));
    expect(screen.getByText('Colour mood')).toBeInTheDocument();
    expect(screen.queryByText('Main goal & diners')).not.toBeInTheDocument();
  });

  it('renders options and colour swatches inside QuestionsTab', () => {
    render(
      <ToastProvider>
        <QuestionsTab
          questions={[
            {
              id: 'q-col',
              slot: 'design',
              targetItemLabel: 'Colour mood',
              text: 'Which colours fit your gym app best?',
              whyItMatters: 'Shapes the look and readability of the app.',
              impact: 75,
              approved: false,
              status: 'pending',
              options: [
                { id: 'a', label: 'Energetic Dark', isOther: false },
                { id: 'other', label: 'Something else', isOther: true },
              ],
              palettes: [
                {
                  name: 'Energetic Dark',
                  colorNames: ['Slate black', 'Lime green', 'White'],
                  hexCodes: ['#111827', '#84CC16', '#FFFFFF'],
                },
              ],
            },
          ]}
          saving={false}
          dirty={false}
          onDirtyChange={vi.fn()}
          onSave={vi.fn()}
          onAction={vi.fn()}
        />
      </ToastProvider>
    );

    expect(screen.getByText(/Colour mood/)).toBeInTheDocument();
    expect(screen.getAllByText('Energetic Dark')).toHaveLength(2);
    expect(screen.getByText('Something else')).toBeInTheDocument();
    expect(screen.getByTestId('colour-swatches')).toBeInTheDocument();
  });
});

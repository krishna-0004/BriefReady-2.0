import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bot,
  ChevronDown,
  ChevronRight,
  Plus,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { Input } from '../../components/Input';
import {
  LEGACY_SLOT_TO_GROUP,
  REQUIREMENT_GROUPS,
} from '../../lib/formatters';
import { ReadinessMeter } from './ReadinessMeter';
import { RequirementCard } from './RequirementCard';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'must', label: 'Must-have' },
  { id: 'confirmed', label: 'Confirmed' },
  { id: 'suggested', label: 'Suggested' },
  { id: 'unclear', label: 'Unclear' },
  { id: 'delegated', label: 'You decide' },
  { id: 'missing', label: 'Missing' },
  { id: 'needsReview', label: 'Needs review' },
];

function resolveItemGroup(req) {
  if (req.group) return req.group;
  const slot =
    req.slot === 'booking_or_core_flow' ? 'core_flow' : req.slot;
  return LEGACY_SLOT_TO_GROUP[slot] || 'features';
}

export function RequirementsPanel({
  requirements,
  understanding = null,
  changedSlots,
  onDismissChanged,
  aiFallback,
  aiMode,
  onRetryAnalysis,
  analyzing,
  onJumpToQuote,
  onSaveEdit,
  onAddItem,
  onRemoveItem,
  onToggleDefer,
  onResolveConflict,
  savingReqId,
  externalFilter = null,
  onExternalFilterApplied = null,
}) {
  const [filter, setFilter] = useState('all');
  const [collapsedGroups, setCollapsedGroups] = useState(() => new Set());
  const [addOpen, setAddOpen] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newGroup, setNewGroup] = useState('features');
  const [newImportance, setNewImportance] = useState('should');
  const [newAnswerType, setNewAnswerType] = useState('text');
  const [newWhy, setNewWhy] = useState('');
  const [newValue, setNewValue] = useState('');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (externalFilter) {
      setFilter(externalFilter);
      onExternalFilterApplied?.();
    }
  }, [externalFilter, onExternalFilterApplied]);

  const toggleGroupCollapsed = (groupId) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const counts = useMemo(() => {
    return {
      all: requirements.length,
      must: requirements.filter(
        (r) => !r.deferred && r.status !== 'not_relevant' && r.importance === 'must'
      ).length,
      confirmed: requirements.filter(
        (r) => !r.deferred && r.status === 'confirmed' && !r.conflict
      ).length,
      suggested: requirements.filter(
        (r) => !r.deferred && r.status === 'suggested'
      ).length,
      unclear: requirements.filter(
        (r) => !r.deferred && (r.status === 'unclear' || r.conflict)
      ).length,
      delegated: requirements.filter(
        (r) => !r.deferred && r.status === 'delegated'
      ).length,
      missing: requirements.filter((r) => !r.deferred && r.status === 'missing')
        .length,
      needsReview: requirements.filter((r) => r.needsReview || r.conflict).length,
    };
  }, [requirements]);

  const filteredIds = useMemo(() => {
    const matches = (r) => {
      if (filter === 'all') return true;
      if (filter === 'must')
        return !r.deferred && r.status !== 'not_relevant' && r.importance === 'must';
      if (filter === 'confirmed')
        return !r.deferred && r.status === 'confirmed' && !r.conflict;
      if (filter === 'suggested')
        return !r.deferred && r.status === 'suggested';
      if (filter === 'unclear')
        return !r.deferred && (r.status === 'unclear' || r.conflict);
      if (filter === 'delegated')
        return !r.deferred && r.status === 'delegated';
      if (filter === 'missing') return !r.deferred && r.status === 'missing';
      if (filter === 'needsReview') return r.needsReview || r.conflict;
      return true;
    };
    return new Set(requirements.filter(matches).map((r) => r.id));
  }, [requirements, filter]);

  const reqsByGroup = useMemo(() => {
    const grouped = new Map();
    for (const r of requirements) {
      const grp = resolveItemGroup(r);
      if (!grouped.has(grp)) grouped.set(grp, []);
      grouped.get(grp).push(r);
    }
    return grouped;
  }, [requirements]);

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (!newLabel.trim() || !onAddItem || adding) return;
    setAdding(true);
    try {
      const ok = await onAddItem({
        label: newLabel.trim(),
        group: newGroup,
        importance: newImportance,
        answerType: newAnswerType,
        whyItMatters: newWhy.trim() || 'Added by developer',
        value: newValue.trim(),
        status: newValue.trim() ? 'confirmed' : 'missing',
      });
      if (ok) {
        setNewLabel('');
        setNewWhy('');
        setNewValue('');
        setAddOpen(false);
      }
    } finally {
      setAdding(false);
    }
  };

  const changedCount = Object.keys(changedSlots || {}).length;
  const effectiveMode = aiFallback ? 'fallback' : aiMode;

  return (
    <section
      aria-label="Requirements"
      className="flex flex-col rounded-xl border border-border bg-surface shadow-[var(--shadow-desk-sm)] lg:h-full lg:min-h-0"
    >
      {/* Fixed Header */}
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-base font-semibold text-ink">
              Requirements checklist
            </h2>
          </div>
          <p className="text-xs text-ink-muted">
            Click any highlighted quote to inspect its original message.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {effectiveMode === 'mock' && (
            <Badge icon={Bot} label="Mock AI" tone="unclear" />
          )}
          {effectiveMode === 'fallback' && (
            <Badge icon={AlertTriangle} label="Fallback checklist" tone="missing" />
          )}
          {effectiveMode === 'live' && (
            <Badge icon={Sparkles} label="Live AI" tone="accent" />
          )}
          {onAddItem && (
            <Button
              variant="secondary"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setAddOpen((v) => !v)}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add item</span>
            </Button>
          )}
        </div>
      </div>

      {/* Independent Scrollable Body */}
      <div className="desk-scroll flex-1 space-y-4 overflow-y-auto px-4 py-3.5 sm:px-5 lg:min-h-0">
        {understanding?.projectTypeLabel && (
          <div className="rounded-xl border border-border bg-paper/80 px-3.5 py-2.5 text-xs space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-ink">
                {understanding.projectTypeLabel}
                {understanding.industry ? ` · ${understanding.industry}` : ''}
              </span>
              {understanding.clientLanguage && (
                <span className="text-[11px] text-ink-muted">
                  Language: {understanding.clientLanguage}
                </span>
              )}
            </div>
            {understanding.goal && (
              <p className="text-ink-muted">Goal: {understanding.goal}</p>
            )}
            {(understanding.users || understanding.targetUsers) && (
              <p className="text-ink-muted">
                Users: {understanding.users || understanding.targetUsers}
              </p>
            )}
          </div>
        )}

        {addOpen && (
          <form
            onSubmit={handleAddSubmit}
            className="animate-panel-fade space-y-2.5 rounded-xl border border-accent/30 bg-accent-soft/20 p-3.5"
          >
            <p className="text-xs font-semibold text-ink">Add checklist item</p>
            <Input
              label="Item name"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="e.g. Gift wrapping option"
              required
            />
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="add-req-group" className="text-xs font-medium text-ink">
                  Group
                </label>
                <select
                  id="add-req-group"
                  value={newGroup}
                  onChange={(e) => setNewGroup(e.target.value)}
                  className="h-9 rounded-lg border border-border bg-surface px-2 text-xs text-ink"
                >
                  {REQUIREMENT_GROUPS.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="add-req-imp" className="text-xs font-medium text-ink">
                  Importance
                </label>
                <select
                  id="add-req-imp"
                  value={newImportance}
                  onChange={(e) => setNewImportance(e.target.value)}
                  className="h-9 rounded-lg border border-border bg-surface px-2 text-xs text-ink"
                >
                  <option value="must">Must</option>
                  <option value="should">Should</option>
                  <option value="optional">Optional</option>
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="add-req-type" className="text-xs font-medium text-ink">
                  Answer type
                </label>
                <select
                  id="add-req-type"
                  value={newAnswerType}
                  onChange={(e) => setNewAnswerType(e.target.value)}
                  className="h-9 rounded-lg border border-border bg-surface px-2 text-xs text-ink"
                >
                  <option value="text">Text</option>
                  <option value="choice">Choice</option>
                  <option value="multi-choice">Multi-choice</option>
                  <option value="date">Date</option>
                  <option value="money">Money</option>
                  <option value="number">Number</option>
                </select>
              </div>
            </div>
            <Input
              label="Why it matters"
              value={newWhy}
              onChange={(e) => setNewWhy(e.target.value)}
              placeholder="Plain 1-line reason"
            />
            <Input
              label="Initial value (optional)"
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              placeholder="Leave empty if missing"
            />
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setAddOpen(false)}
                disabled={adding}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" loading={adding}>
                Add to checklist
              </Button>
            </div>
          </form>
        )}

        <ReadinessMeter requirements={requirements} />

        {effectiveMode === 'mock' && !aiFallback && (
          <div
            role="status"
            data-testid="mock-mode-banner"
            className="rounded-xl border border-unclear/35 bg-unclear-soft px-3.5 py-2.5 text-xs text-ink"
          >
            <div className="flex items-start gap-2">
              <Bot className="mt-0.5 h-4 w-4 shrink-0 text-unclear" aria-hidden="true" />
              <div>
                <p className="font-semibold text-unclear">Mock results active</p>
                <p className="mt-0.5 text-ink-muted">
                  These requirements were generated in deterministic mock mode (`LLM_MODE=mock`), not live Groq extraction.
                </p>
              </div>
            </div>
          </div>
        )}

        {aiFallback && (
          <div
            role="alert"
            data-testid="fallback-mode-banner"
            className="rounded-xl border border-missing/30 bg-missing-soft p-3.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-missing"
                  aria-hidden="true"
                />
                <div>
                  <p className="text-sm font-semibold text-missing">
                    Fallback results — AI analysis unavailable
                  </p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {aiFallback.error?.message ||
                      'Showing the rule-based gap checklist so you can edit requirements manually.'}
                  </p>
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                loading={analyzing}
                onClick={onRetryAnalysis}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </Button>
            </div>

            {aiFallback.fallbackChecklist?.length > 0 && (
              <ul className="mt-3 space-y-1.5 border-t border-missing/20 pt-2.5 text-xs text-ink">
                {aiFallback.fallbackChecklist.slice(0, 5).map((item) => (
                  <li
                    key={item.slot}
                    className="flex items-start justify-between gap-2 rounded bg-surface/80 px-2.5 py-1.5"
                  >
                    <span>
                      <strong>{item.label}:</strong> {item.question}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {changedCount > 0 && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-accent/25 bg-accent-soft px-3.5 py-2.5 text-xs text-ink">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              <span>
                <strong>{changedCount}</strong>{' '}
                {changedCount === 1 ? 'item updated' : 'items updated'} after the latest reply.
              </span>
            </div>
            <button
              type="button"
              onClick={onDismissChanged}
              aria-label="Dismiss update summary"
              className="rounded p-1 text-ink-muted hover:bg-surface hover:text-ink cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {requirements.length > 0 && (
          <div
            role="group"
            aria-label="Filter requirements"
            className="flex flex-wrap gap-1.5"
          >
            {FILTERS.map((chip) => {
              const active = filter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(chip.id)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-accent ${
                    active
                      ? 'border-accent bg-accent text-white'
                      : 'border-border bg-paper text-ink-muted hover:bg-surface-muted hover:text-ink'
                  }`}
                >
                  <span>{chip.label}</span>
                  <span
                    className={`text-[11px] ${
                      active ? 'text-white/85' : 'text-ink-muted'
                    }`}
                  >
                    {counts[chip.id]}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {requirements.length === 0 ? (
          <EmptyState
            title="No checklist items yet"
            description="Paste or sync the client's first message to plan a tailored project checklist, or add items manually."
          />
        ) : filteredIds.size === 0 ? (
          <EmptyState
            title="No matching requirements"
            description="Try switching back to All to inspect every checklist item."
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setFilter('all')}
              >
                Show all items
              </Button>
            }
          />
        ) : (
          <div className="space-y-4">
            {REQUIREMENT_GROUPS.map((group) => {
              const items = (reqsByGroup.get(group.id) || []).filter((req) =>
                filteredIds.has(req.id)
              );
              if (items.length === 0) return null;

              const isCollapsed = collapsedGroups.has(group.id);
              const doneInGroup = items.filter((r) => r.status === 'confirmed').length;

              return (
                <div key={group.id} className="space-y-2">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    onClick={() => toggleGroupCollapsed(group.id)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-surface-muted/70 focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5">
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                      )}
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                        {group.label}
                      </h3>
                    </div>
                    <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                      {doneInGroup}/{items.length}
                    </span>
                  </button>

                  {!isCollapsed && (
                    <div className="animate-panel-fade space-y-2.5">
                      {items.map((req, idx) => (
                        <RequirementCard
                          key={req.id}
                          requirement={req}
                          staggerIndex={idx}
                          changedLabel={
                            changedSlots?.[req.id] ||
                            changedSlots?.[req.itemKey] ||
                            changedSlots?.[req.slot]
                          }
                          onJumpToQuote={onJumpToQuote}
                          onSaveEdit={onSaveEdit}
                          onToggleDefer={onToggleDefer}
                          onResolveConflict={onResolveConflict}
                          onRemove={onRemoveItem}
                          savingId={savingReqId}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

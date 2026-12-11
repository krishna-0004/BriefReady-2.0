import { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Edit3,
  MessageCircleQuestion,
  Quote,
  RotateCcw,
  Sparkles,
  Trash2,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { StatusBadge } from '../../components/StatusBadge';
import {
  IMPORTANCE_META,
  REQUIREMENT_GROUPS,
  formatDateTime,
} from '../../lib/formatters';
import { ColorSwatches } from './ColorSwatches';
import { ConflictCard } from './ConflictCard';

export function RequirementCard({
  requirement,
  changedLabel,
  onJumpToQuote,
  onSaveEdit,
  onToggleDefer,
  onResolveConflict,
  onRemove,
  savingId,
  staggerIndex = 0,
}) {
  const [editing, setEditing] = useState(false);
  const [draftLabel, setDraftLabel] = useState(requirement.label || '');
  const [draftGroup, setDraftGroup] = useState(requirement.group || 'features');
  const [draftImportance, setDraftImportance] = useState(
    requirement.importance || 'should'
  );
  const [draftValue, setDraftValue] = useState(requirement.value || '');
  const [draftStatus, setDraftStatus] = useState(requirement.status || 'missing');
  const [changeNote, setChangeNote] = useState('');

  useEffect(() => {
    if (!editing) {
      setDraftLabel(requirement.label || '');
      setDraftGroup(requirement.group || 'features');
      setDraftImportance(requirement.importance || 'should');
      setDraftValue(requirement.value || '');
      setDraftStatus(requirement.status || 'missing');
      setChangeNote('');
    }
  }, [
    requirement.label,
    requirement.group,
    requirement.importance,
    requirement.value,
    requirement.status,
    editing,
  ]);

  const isSaving = savingId === requirement.id;
  const isDirty =
    draftLabel !== (requirement.label || '') ||
    draftGroup !== (requirement.group || 'features') ||
    draftImportance !== (requirement.importance || 'should') ||
    draftValue !== (requirement.value || '') ||
    draftStatus !== (requirement.status || 'missing');

  const handleSave = async (e) => {
    e.preventDefault();
    const ok = await onSaveEdit(requirement.id, {
      label: draftLabel.trim() || requirement.label,
      group: draftGroup,
      importance: draftImportance,
      value: draftValue,
      status: draftStatus,
      changeNote: changeNote.trim() || undefined,
      resolveConflict: requirement.conflict ? true : undefined,
    });
    if (ok) {
      setEditing(false);
    }
  };

  const handleCancelEdit = () => {
    if (isDirty && !window.confirm('Discard unsaved edits to this item?')) {
      return;
    }
    setEditing(false);
  };

  const handleConfirmDelegated = async () => {
    setDraftStatus('confirmed');
    setDraftValue(
      requirement.value && requirement.value !== 'Developer to decide'
        ? requirement.value
        : ''
    );
    setEditing(true);
  };

  const latestEdit =
    requirement.editHistory && requirement.editHistory.length > 0
      ? requirement.editHistory[requirement.editHistory.length - 1]
      : null;
  const impMeta =
    IMPORTANCE_META[requirement.importance] || IMPORTANCE_META.should;

  return (
    <div
      style={{ '--stagger-index': staggerIndex }}
      className={`animate-desk-stagger rounded-xl border p-3.5 transition-all duration-150 ${
        requirement.conflict
          ? 'border-unclear/50 bg-unclear-soft/30'
          : requirement.status === 'delegated'
            ? 'border-accent/40 bg-accent-soft/20'
            : changedLabel
              ? 'border-accent/40 bg-accent-soft/20'
              : 'border-border bg-paper/60 hover:border-border-strong'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h4 className="font-display text-sm font-semibold text-ink">
              {requirement.label}
            </h4>
            {requirement.importance && (
              <Badge label={impMeta.label} tone={impMeta.tone} />
            )}
            {changedLabel && (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                {changedLabel}
              </span>
            )}
            {requirement.editedByDeveloper && (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                <Wrench className="h-3 w-3" aria-hidden="true" />
                Edited
              </span>
            )}
          </div>
          {requirement.whyItMatters && (
            <p className="mt-1 text-[11px] leading-snug text-ink-muted">
              {requirement.whyItMatters}
            </p>
          )}
        </div>

        <StatusBadge
          status={requirement.status}
          deferred={requirement.deferred}
          conflict={requirement.conflict}
          needsReview={requirement.needsReview}
        />
      </div>

      {!editing ? (
        <>
          <p
            className={`mt-2 break-words text-sm leading-relaxed ${
              requirement.value?.trim()
                ? 'font-medium text-ink'
                : 'italic text-ink-muted'
            }`}
          >
            {requirement.deferred
              ? 'Deferred (not applicable)'
              : requirement.status === 'not_relevant'
                ? 'Not needed for this project'
                : requirement.value?.trim() || 'To be confirmed'}
          </p>

          {requirement.status === 'suggested' && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-unclear/35 bg-unclear-soft px-2.5 py-2 text-xs">
              <span className="text-ink">
                Suggested idea — excluded from Client Brief unless confirmed.
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={isSaving}
                  onClick={() =>
                    onSaveEdit(requirement.id, {
                      status: 'confirmed',
                      changeNote: 'Confirmed suggested item into scope',
                    })
                  }
                >
                  Confirm
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={isSaving}
                  onClick={() => setEditing(true)}
                >
                  Edit
                </Button>
                {onRemove && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs text-missing hover:bg-missing-soft"
                    disabled={isSaving}
                    onClick={() => onRemove(requirement.id)}
                  >
                    Remove
                  </Button>
                )}
              </div>
            </div>
          )}

          {requirement.status === 'delegated' && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/25 bg-accent-soft/60 px-2.5 py-2 text-xs">
              <span className="inline-flex items-center gap-1.5 text-ink">
                <UserCheck className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                Client asked you to decide — confirm your decision for the brief.
              </span>
              <Button
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={handleConfirmDelegated}
              >
                Confirm choice
              </Button>
            </div>
          )}

          {requirement.answeredQuestion?.questionText && (
            <p className="mt-2 flex items-start gap-1.5 text-[11px] text-ink-muted">
              <MessageCircleQuestion
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent"
                aria-hidden="true"
              />
              <span>
                Answered: “{requirement.answeredQuestion.questionText}”
              </span>
            </p>
          )}

          {Array.isArray(requirement.options) &&
            requirement.options.length > 0 &&
            requirement.status !== 'confirmed' && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {requirement.options.map((opt) => (
                  <span
                    key={opt.id || opt.label}
                    className="rounded-md border border-border bg-surface px-2 py-0.5 text-[11px] text-ink-muted"
                  >
                    {opt.label}
                  </span>
                ))}
              </div>
            )}

          <ColorSwatches palettes={requirement.palettes} />

          {(() => {
            const seenQuotes = new Set();
            const uniqueSources = (requirement.sources || []).filter((src) => {
              const q = (src?.quote || '').trim();
              if (!q || seenQuotes.has(q)) return false;
              seenQuotes.add(q);
              return true;
            });
            if (uniqueSources.length === 0) return null;
            return (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {uniqueSources.map((src, idx) => (
                  <button
                    key={`${src.messageId}-${idx}-${src.quote}`}
                    type="button"
                    onClick={() => onJumpToQuote(src)}
                    title="Jump to source quote in conversation"
                    className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-highlight bg-highlight/70 px-2 py-1 text-left text-xs font-medium text-ink transition-colors hover:bg-highlight focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
                  >
                    <Quote className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">“{src.quote}”</span>
                  </button>
                ))}
              </div>
            );
          })()}

          {latestEdit && (
            <p className="mt-2 text-[11px] text-ink-muted">
              Developer update {formatDateTime(latestEdit.changedAt)}
              {latestEdit.note ? ` · ${latestEdit.note}` : ''}
            </p>
          )}

          <ConflictCard
            requirement={requirement}
            onJumpToQuote={onJumpToQuote}
            resolving={isSaving}
            onResolve={(chosenValue) =>
              onResolveConflict(requirement.id, {
                value: chosenValue,
                status: 'confirmed',
                resolveConflict: true,
                changeNote: 'Resolved conflict from comparison card',
              })
            }
          />

          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-2.5">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setEditing(true)}
            >
              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
              Edit
            </Button>

            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={isSaving}
              onClick={() =>
                onToggleDefer(requirement.id, !requirement.deferred)
              }
            >
              {requirement.deferred ? (
                <>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Restore
                </>
              ) : (
                <>
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  Defer
                </>
              )}
            </Button>

            {onRemove && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-ink-muted hover:bg-missing-soft hover:text-missing"
                disabled={isSaving}
                onClick={() => {
                  if (
                    window.confirm(
                      `Remove "${requirement.label}" from this checklist?`
                    )
                  ) {
                    onRemove(requirement.id);
                  }
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Remove
              </Button>
            )}

            {requirement.conflict && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-unclear hover:text-unclear"
                disabled={isSaving}
                onClick={() => setEditing(true)}
              >
                Resolve manually
              </Button>
            )}
          </div>
        </>
      ) : (
        <form onSubmit={handleSave} className="mt-3 space-y-3 border-t border-border pt-3">
          <Input
            label="Item name"
            value={draftLabel}
            onChange={(e) => setDraftLabel(e.target.value)}
            required
          />

          <Input
            label="Value / decision"
            value={draftValue}
            onChange={(e) => setDraftValue(e.target.value)}
            placeholder="Enter confirmed requirement detail..."
          />

          <div className="grid gap-2.5 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <label
                htmlFor={`status-${requirement.id}`}
                className="text-xs font-medium text-ink"
              >
                Status
              </label>
              <select
                id={`status-${requirement.id}`}
                value={draftStatus}
                onChange={(e) => setDraftStatus(e.target.value)}
                className="h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                <option value="confirmed">Confirmed</option>
                <option value="suggested">Suggested</option>
                <option value="unclear">Unclear</option>
                <option value="delegated">You decide</option>
                <option value="missing">Missing</option>
                <option value="not_relevant">Not needed</option>
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor={`importance-${requirement.id}`}
                className="text-xs font-medium text-ink"
              >
                Importance
              </label>
              <select
                id={`importance-${requirement.id}`}
                value={draftImportance}
                onChange={(e) => setDraftImportance(e.target.value)}
                className="h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                <option value="must">Must</option>
                <option value="should">Should</option>
                <option value="optional">Optional</option>
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor={`group-${requirement.id}`}
                className="text-xs font-medium text-ink"
              >
                Group
              </label>
              <select
                id={`group-${requirement.id}`}
                value={draftGroup}
                onChange={(e) => setDraftGroup(e.target.value)}
                className="h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                {REQUIREMENT_GROUPS.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <Input
            label="Change note (optional)"
            value={changeNote}
            onChange={(e) => setChangeNote(e.target.value)}
            placeholder="e.g. Confirmed on call"
          />

          <div className="flex items-center justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleCancelEdit}
              disabled={isSaving}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={isSaving} disabled={isSaving}>
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Save
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

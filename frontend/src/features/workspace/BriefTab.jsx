import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Download,
  Edit3,
  FileCheck2,
  History,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { Modal } from '../../components/Modal';
import { Textarea } from '../../components/Textarea';
import { BRIEF_SECTION_FIELDS, formatDateTime } from '../../lib/formatters';
import { ApprovalBanner } from './ApprovalBanner';

function DeveloperPackPreview({ devPack, requirements, devPackProgress, onGenerateDeveloperPack, brief }) {
  const status = devPack?.status || 'idle';
  const data = devPack?.data;
  const batches = devPack?.batches || {};
  const suggestedReqs = requirements.filter((r) => !r.deferred && r.status === 'suggested');

  if (!data || status === 'idle') {
    return (
      <div className="space-y-4 rounded-xl border border-border bg-white p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-bold text-ink">
              Part B — Developer Pack (Team Only)
            </h3>
            <p className="mt-1 text-xs text-ink-muted">
              Generated strictly on demand from confirmed scope and constraints into 3 structured batches (user stories &amp; Given/When/Then tests, flows/screens/architecture/design, and build plan/QA/traceability). Never sent to clients via Telegram or Gmail.
            </p>
          </div>
        </div>

        {suggestedReqs.length > 0 && (
          <p className="rounded-lg border border-unclear/35 bg-unclear-soft px-3 py-2 text-xs text-ink">
            <strong>{suggestedReqs.length}</strong> suggested item(s) exist in the checklist — they will appear clearly as <em>Suggested</em> inside Part B only, never inside the Client Brief.
          </p>
        )}

        <Button
          size="sm"
          loading={devPackProgress?.active}
          disabled={!projectHasConsent(brief)}
          onClick={() => onGenerateDeveloperPack?.({ version: brief?.version })}
        >
          <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
          Generate Developer Pack
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-xl border border-border-strong/70 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-widest text-accent">
            Part B — Developer Pack (Team Only)
          </span>
          <p className="mt-0.5 text-xs text-ink-muted">
            {status === 'completed'
              ? `Cached on v${brief?.version || 1}${devPack?.generatedAt ? ` · ${formatDateTime(devPack.generatedAt)}` : ''}`
              : status === 'partial'
                ? `Partial (${Object.values(batches).filter((b) => b === 'completed').length}/3 batches saved)`
                : `Failed at ${devPack?.failedBatch || 'generation'}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(status === 'partial' || status === 'failed') && (
            <Button
              size="sm"
              loading={devPackProgress?.active}
              onClick={() =>
                onGenerateDeveloperPack?.({
                  version: brief?.version,
                  batch: devPack?.failedBatch || undefined,
                })
              }
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry failed sections
            </Button>
          )}
          {status === 'completed' && (
            <Button
              variant="secondary"
              size="sm"
              loading={devPackProgress?.active}
              onClick={() =>
                onGenerateDeveloperPack?.({ version: brief?.version, force: true })
              }
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Regenerate
            </Button>
          )}
        </div>
      </div>

      {devPack?.error?.message && (
        <div className="rounded-lg border border-missing/35 bg-missing-soft px-3 py-2 text-xs text-missing">
          {devPack.error.message} (Finished batches remain cached above — click Retry to continue.)
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3 text-xs">
        <div className="rounded-lg border border-border bg-paper/60 p-3">
          <p className="font-semibold text-ink">User Stories</p>
          <p className="mt-1 text-lg font-bold text-accent">
            {data.userStories?.length || 0}
          </p>
          <p className="text-ink-muted">With Given/When/Then tests</p>
        </div>
        <div className="rounded-lg border border-border bg-paper/60 p-3">
          <p className="font-semibold text-ink">Screens &amp; Flows</p>
          <p className="mt-1 text-lg font-bold text-accent">
            {(data.screens?.length || 0)} screens / {(data.userFlows?.length || 0)} flows
          </p>
          <p className="text-ink-muted">{data.businessRules?.length || 0} business rules</p>
        </div>
        <div className="rounded-lg border border-border bg-paper/60 p-3">
          <p className="font-semibold text-ink">Delivery &amp; Tests</p>
          <p className="mt-1 text-lg font-bold text-accent">
            {data.buildPlan?.phases?.length || 0} phases
          </p>
          <p className="text-ink-muted">{data.testChecklist?.length || 0} QA checks</p>
        </div>
      </div>

      {data.userStories?.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            User Stories Preview
          </h4>
          <ul className="mt-2 space-y-2 text-xs">
            {data.userStories.slice(0, 5).map((st) => (
              <li
                key={st.id}
                className="rounded-lg border border-border bg-paper/50 p-2.5"
              >
                <p className="font-semibold text-ink">
                  [{st.id} · {(st.priority || 'must').toUpperCase()}] {st.story}
                </p>
                {st.clientQuote && (
                  <p className="mt-1 text-ink-muted">Quote: &ldquo;{st.clientQuote}&rdquo;</p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.buildPlan?.feasibilityWarning && (
        <div className="rounded-lg border border-unclear/40 bg-unclear-soft px-3 py-2 text-xs text-ink">
          <strong className="text-unclear">Feasibility warning:</strong>{' '}
          {data.buildPlan.feasibilityWarning}
        </div>
      )}

      {data.techStack?.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Suggested Tech Stack
          </h4>
          <ul className="mt-1.5 space-y-1 text-xs">
            {data.techStack.map((t, i) => (
              <li key={`${t.layer}-${i}`} className="text-ink">
                <strong>{t.layer}:</strong> {t.choice} —{' '}
                <span className="text-ink-muted">{t.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.traceability?.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Traceability ({data.traceability.length} requirements linked)
          </h4>
        </div>
      )}
    </div>
  );
}

function projectHasConsent() {
  return true;
}

export function BriefTab({
  project,
  requirements = [],
  savingReqId = null,
  brief,
  approval,
  versions = [],
  saving,
  downloadingPdf,
  approving,
  devPackProgress = { active: false, step: 0, total: 3, label: '' },
  onSaveBrief,
  onDownloadPdf,
  onGenerateDeveloperPack,
  onUpdateRequirement,
  onRemoveRequirement,
  onSubmitApproval,
  onDirtyChange,
}) {
  const [previewPart, setPreviewPart] = useState('client'); // 'client' | 'developer'
  const [title, setTitle] = useState(brief?.title || project.title);
  const [summary, setSummary] = useState(brief?.summary || '');
  const [sections, setSections] = useState(brief?.sections || {});
  const [changeNote, setChangeNote] = useState('');

  // Inline editing for suggestions before download
  const [editingSugId, setEditingSugId] = useState(null);
  const [sugDraftVal, setSugDraftVal] = useState('');

  // Approval modal state
  const [approveModal, setApproveModal] = useState(null); // null | 'approved' | 'changes_requested'
  const [clientIdentifier, setClientIdentifier] = useState(project.clientName || '');
  const [confirmationText, setConfirmationText] = useState('');
  const [approveError, setApproveError] = useState('');

  useEffect(() => {
    setTitle(brief?.title || project.title);
    setSummary(brief?.summary || '');
    setSections(brief?.sections || {});
    setChangeNote('');
  }, [brief, project.title]);

  const isDirty = useMemo(() => {
    if (!brief) return false;
    if (title !== (brief.title || project.title)) return true;
    if (summary !== (brief.summary || '')) return true;
    for (const f of BRIEF_SECTION_FIELDS) {
      const cur = sections[f.key] ?? 'To be confirmed';
      const orig = brief.sections?.[f.key] ?? 'To be confirmed';
      if (cur !== orig) return true;
    }
    return false;
  }, [brief, project.title, title, summary, sections]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const suggestedReqs = useMemo(
    () => requirements.filter((r) => !r.deferred && r.status === 'suggested'),
    [requirements]
  );

  const dp = brief?.developerPack || { status: 'idle', batches: {}, data: null };
  const hasAnyDevPackData = Boolean(dp.data && dp.status !== 'idle');
  const structured = brief?.liveStructured || brief?.structured || null;

  const handleSave = async (e) => {
    e.preventDefault();
    const ok = await onSaveBrief({
      title: title.trim() || project.title,
      summary,
      sections,
      changeNote: changeNote.trim() || 'Brief edited by developer',
    });
    if (ok) {
      setChangeNote('');
    }
  };

  const handleReset = () => {
    setTitle(brief?.title || project.title);
    setSummary(brief?.summary || '');
    setSections(brief?.sections || {});
    setChangeNote('');
  };

  const openApproveModal = (status) => {
    setClientIdentifier(project.clientName || '');
    setConfirmationText('');
    setApproveError('');
    setApproveModal(status);
  };

  const handleApprovalSubmit = async (e) => {
    e.preventDefault();
    if (!clientIdentifier.trim()) {
      setApproveError('Client name or channel ID is required.');
      return;
    }
    setApproveError('');
    const ok = await onSubmitApproval({
      version: brief.version,
      clientIdentifier: clientIdentifier.trim(),
      confirmationText: confirmationText.trim(),
      method: project.channel || 'manual',
      status: approveModal,
    });
    if (ok) {
      setApproveModal(null);
    }
  };

  const canApproveVersion = Boolean(brief?.version && brief.version >= 1) && !isDirty;

  return (
    <div className="space-y-4">
      {/* Primary Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={downloadingPdf}
            disabled={downloadingPdf || isDirty}
            onClick={() => onDownloadPdf(undefined, 'client')}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download Client Brief
          </Button>

          {dp.status === 'partial' || dp.status === 'failed' ? (
            <Button
              size="sm"
              variant="secondary"
              loading={devPackProgress.active}
              disabled={devPackProgress.active || !project?.aiConsent?.granted}
              onClick={() =>
                onGenerateDeveloperPack?.({
                  version: brief?.version,
                  batch: dp.failedBatch || undefined,
                })
              }
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry failed sections
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              loading={devPackProgress.active}
              disabled={devPackProgress.active || !project?.aiConsent?.granted}
              onClick={() =>
                onGenerateDeveloperPack?.({
                  version: brief?.version,
                  force: dp.status === 'completed' && brief?.isStaleComparedToLive,
                })
              }
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              {dp.status === 'completed'
                ? 'Refresh Developer Pack'
                : 'Generate Developer Pack'}
            </Button>
          )}

          <Button
            variant="secondary"
            size="sm"
            loading={downloadingPdf}
            disabled={!hasAnyDevPackData || downloadingPdf || isDirty}
            onClick={() => onDownloadPdf(brief?.version, 'full')}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download Developer Pack
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={!canApproveVersion || approving}
            onClick={() => openApproveModal('changes_requested')}
          >
            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
            Request changes
          </Button>
          <Button
            size="sm"
            disabled={!canApproveVersion || approving}
            onClick={() => openApproveModal('approved')}
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Record approval
          </Button>
        </div>
      </div>

      {devPackProgress.active && (
        <div
          role="status"
          className="rounded-lg border border-accent/35 bg-accent-soft px-3.5 py-2.5 text-xs text-ink"
        >
          <p className="font-semibold text-accent">
            Generating Developer Pack ({devPackProgress.step}/{devPackProgress.total})
          </p>
          <p className="mt-0.5 text-ink-muted">{devPackProgress.label}</p>
        </div>
      )}

      {brief?.isStaleComparedToLive && (
        <div
          role="status"
          className="rounded-lg border border-unclear/40 bg-unclear-soft px-3 py-2 text-xs text-unclear"
        >
          Checklist or questions updated since saved brief v{brief?.version}. Download Client Brief uses the latest live data; save a brief version or refresh the Developer Pack if ready.
        </div>
      )}

      {structured?.feasibilityWarning && (
        <div className="flex items-start gap-2 rounded-lg border border-unclear/40 bg-unclear-soft px-3 py-2.5 text-xs text-ink">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-unclear" aria-hidden="true" />
          <div>
            <p className="font-semibold text-unclear">Budget / Timeline Check</p>
            <p className="mt-0.5 text-ink-muted">{structured.feasibilityWarning}</p>
          </div>
        </div>
      )}

      {/* Suggestions Review Drawer before client delivery */}
      {suggestedReqs.length > 0 && (
        <div className="rounded-xl border border-unclear/40 bg-unclear-soft/70 p-3.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-ink">
            <Sparkles className="h-3.5 w-3.5 text-unclear" aria-hidden="true" />
            <span>
              Suggestions to review ({suggestedReqs.length} excluded from Client Brief)
            </span>
          </div>
          <p className="mt-1 text-ink-muted">
            Unsupported ideas stay out of Client Brief Part A unless you confirm them. Confirm, edit, or remove any suggestion before downloading or sending.
          </p>
          <ul className="mt-2.5 space-y-2">
            {suggestedReqs.map((sug) => {
              const isEditingThis = editingSugId === sug.id;
              return (
                <li
                  key={sug.id}
                  className="rounded-lg border border-border bg-surface px-3 py-2"
                >
                  {isEditingThis ? (
                    <div className="space-y-2">
                      <p className="font-semibold text-ink">{sug.label}</p>
                      <input
                        type="text"
                        value={sugDraftVal}
                        onChange={(e) => setSugDraftVal(e.target.value)}
                        className="h-8 w-full rounded border border-border px-2 text-xs text-ink"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          className="h-7 px-2 text-xs"
                          disabled={savingReqId === sug.id}
                          onClick={async () => {
                            const ok = await onUpdateRequirement?.(sug.id, {
                              value: sugDraftVal.trim(),
                              status: 'confirmed',
                              changeNote: 'Confirmed edited suggestion',
                            });
                            if (ok) setEditingSugId(null);
                          }}
                        >
                          <Check className="h-3 w-3" aria-hidden="true" />
                          Save &amp; Confirm
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => setEditingSugId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold text-ink">{sug.label}: </span>
                        <span className="text-ink-muted">{sug.value || 'Suggested addition'}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <Button
                          size="sm"
                          className="h-7 px-2 text-xs"
                          disabled={savingReqId === sug.id}
                          onClick={() =>
                            onUpdateRequirement?.(sug.id, {
                              status: 'confirmed',
                              changeNote: 'Confirmed suggestion into scope',
                            })
                          }
                        >
                          Confirm
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => {
                            setEditingSugId(sug.id);
                            setSugDraftVal(sug.value || '');
                          }}
                        >
                          <Edit3 className="h-3 w-3" aria-hidden="true" />
                          Edit
                        </Button>
                        {onRemoveRequirement && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs text-missing hover:bg-missing-soft"
                            disabled={savingReqId === sug.id}
                            onClick={() => onRemoveRequirement(sug.id)}
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            Remove
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {isDirty && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-unclear/35 bg-unclear-soft px-3 py-2 text-xs text-unclear">
          <span>
            Unsaved brief edits — save as a new version before approving or
            downloading.
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={handleReset}
          >
            Discard
          </Button>
        </div>
      )}

      {/* Part A / Part B Preview Switcher */}
      <div className="inline-flex rounded-lg border border-border bg-paper p-0.5 text-xs">
        <button
          type="button"
          onClick={() => setPreviewPart('client')}
          className={`rounded-md px-3 py-1.5 font-medium transition-colors cursor-pointer ${
            previewPart === 'client'
              ? 'bg-surface text-ink shadow-xs'
              : 'text-ink-muted hover:text-ink'
          }`}
        >
          Part A: Client Brief
        </button>
        <button
          type="button"
          onClick={() => setPreviewPart('developer')}
          className={`rounded-md px-3 py-1.5 font-medium transition-colors cursor-pointer ${
            previewPart === 'developer'
              ? 'bg-surface text-ink shadow-xs'
              : 'text-ink-muted hover:text-ink'
          }`}
        >
          Part B: Developer Pack {dp.status === 'completed' ? '✓' : dp.status === 'partial' ? '(Partial)' : ''}
        </button>
      </div>

      {previewPart === 'developer' ? (
        <DeveloperPackPreview
          devPack={dp}
          requirements={requirements}
          devPackProgress={devPackProgress}
          onGenerateDeveloperPack={onGenerateDeveloperPack}
          brief={brief}
        />
      ) : (
        /* Editorial Client Brief Document Sheet (Part A) */
        <article className="overflow-hidden rounded-xl border border-border-strong/70 bg-white shadow-[var(--shadow-desk-md)]">
          {/* Paper Masthead */}
          <div className="border-b border-border bg-paper/70 px-4 py-4 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-accent">
                <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Part A — Client Project Brief</span>
              </div>
              <span className="rounded-md border border-border bg-surface px-2 py-0.5 font-display text-xs font-bold text-ink">
                {brief?.version ? `Version ${brief.version}` : 'Draft Preview'}
              </span>
            </div>
            <p className="mt-1 text-xs text-ink-muted">
              Prepared for <strong className="text-ink">{project.clientName}</strong>
              {brief?.createdAt ? ` · Updated ${formatDateTime(brief.createdAt)}` : ''}
            </p>
            <div className="mt-3">
              <ApprovalBanner brief={brief} approval={approval} versions={versions} />
            </div>

            {structured?.design?.palettes?.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {structured.design.palettes.flatMap((pal) =>
                  (pal.hexCodes || []).map((hex, i) => (
                    <span
                      key={`${pal.name}-${hex}-${i}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1 text-[11px]"
                    >
                      <span
                        className="h-3 w-3 rounded-xs border border-border"
                        style={{ backgroundColor: hex }}
                      />
                      <span>{pal.colorNames?.[i] || hex}</span>
                      <code className="text-ink-muted">{hex}</code>
                    </span>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Editable Document Body */}
          <form onSubmit={handleSave} className="space-y-4 p-4 sm:p-5">
            <Input
              label="Brief title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />

            <Textarea
              label="Brief summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              rows={3}
            />

            <div className="space-y-3 border-t border-border/80 pt-3">
              <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Part A Brief Sections
              </h3>
              <div className="grid gap-3">
                {BRIEF_SECTION_FIELDS.map((field) => (
                  <Textarea
                    key={field.key}
                    label={field.label}
                    value={sections[field.key] ?? 'To be confirmed'}
                    onChange={(e) =>
                      setSections((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                    rows={field.rows || 2}
                  />
                ))}
              </div>
            </div>

            {structured?.notIncluded?.length > 0 && (
              <div className="rounded-lg border border-border bg-paper/60 p-3 text-xs">
                <p className="font-semibold text-ink">Not included (exclusions)</p>
                <ul className="mt-1 space-y-1 text-ink-muted">
                  {structured.notIncluded.map((ex, i) => (
                    <li key={`${ex.label}-${i}`}>
                      <strong>{ex.label}:</strong> {ex.value}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(structured?.openPoints?.length > 0 || brief?.openQuestions?.length > 0) && (
              <div className="rounded-lg border border-unclear/30 bg-unclear-soft/50 p-3 text-xs">
                <p className="font-semibold text-unclear">Open questions remaining</p>
                <ul className="mt-1 space-y-1 text-ink">
                  {(structured?.openPoints?.length
                    ? structured.openPoints
                    : (brief?.openQuestions || []).map((q) => ({ question: q, whyItMatters: '' }))
                  ).map((q, idx) => (
                    <li key={idx}>
                      • {q.question}
                      {q.whyItMatters ? (
                        <span className="text-ink-muted"> — {q.whyItMatters}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-3 border-t border-border/80 pt-3">
              <Input
                label="Version change note"
                placeholder="e.g. Updated budget and acceptance criteria"
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
              />

              <Button
                type="submit"
                size="sm"
                className="w-full"
                loading={saving}
                disabled={!isDirty || saving}
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                Save as version {(brief?.version || 0) + 1}
              </Button>
            </div>
          </form>
        </article>
      )}

      {versions.length > 0 && (
        <div className="rounded-xl border border-border bg-paper/70 p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Version history</span>
          </div>
          <ul className="mt-2.5 space-y-2">
            {versions.map((ver) => {
              const isInvalidated =
                ver.approved &&
                ver.approval &&
                ver.approval.active === false;

              return (
                <li
                  key={ver.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-ink">
                        v{ver.version}
                      </span>
                      {ver.approved && !isInvalidated && (
                        <Badge
                          icon={CheckCircle2}
                          label="Approved"
                          tone="confirmed"
                        />
                      )}
                      {isInvalidated && (
                        <Badge
                          icon={AlertCircle}
                          label="Approval no longer valid"
                          tone="missing"
                        />
                      )}
                      {!ver.approved && (
                        <Badge label="Draft" tone="neutral" />
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-ink-muted">
                      {ver.changeNote || 'Updated'} ·{' '}
                      {formatDateTime(ver.createdAt)}
                    </p>
                  </div>

                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => onDownloadPdf(ver.version, 'client')}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Client PDF
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <Modal
        open={Boolean(approveModal)}
        onClose={() => setApproveModal(null)}
        title={
          approveModal === 'approved'
            ? `Record client approval for v${brief?.version}`
            : `Request changes on v${brief?.version}`
        }
        description={
          approveModal === 'approved'
            ? 'Approval covers Part A of this exact version only. Manual confirmations are labelled as recorded by the developer (not a verified signature).'
            : 'Reopen this brief so the team can follow up on requested revisions.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setApproveModal(null)}>
              Cancel
            </Button>
            <Button loading={approving} onClick={handleApprovalSubmit}>
              {approveModal === 'approved'
                ? 'Confirm approval'
                : 'Submit change request'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleApprovalSubmit} className="space-y-3" noValidate>
          <Input
            label="Client name or channel handle"
            placeholder="e.g. Client contact name or email"
            value={clientIdentifier}
            onChange={(e) => {
              setClientIdentifier(e.target.value);
              if (approveError) setApproveError('');
            }}
            error={approveError}
            required
          />
          <Textarea
            label="Confirmation message or note (optional)"
            placeholder="e.g. Client approved Part A over phone call."
            value={confirmationText}
            onChange={(e) => setConfirmationText(e.target.value)}
            rows={3}
          />
        </form>
      </Modal>
    </div>
  );
}

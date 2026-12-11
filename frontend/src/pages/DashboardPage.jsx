import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FolderOpen,
  Layers,
  MessageCircleQuestion,
  PauseCircle,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { projectsApi } from '../api/client';
import { AppShell } from '../components/AppShell';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { EmptyState } from '../components/EmptyState';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { NewProjectModal } from '../components/NewProjectModal';
import { ProjectCardSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import {
  CHANNEL_META,
  RESTAURANT_DEMO_MESSAGE,
  STAGE_META,
  formatDateTime,
} from '../lib/formatters';

const STAGE_FILTERS = [
  { id: 'all', label: 'All stages' },
  { id: 'clarifying', label: 'Clarifying' },
  { id: 'wait', label: 'Waiting' },
  { id: 'approve', label: 'Approve' },
];

const CHANNEL_FILTERS = [
  { id: 'all', label: 'All channels' },
  { id: 'manual', label: 'Manual' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'gmail', label: 'Gmail' },
];

export function DashboardPage() {
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Filters
  const [query, setQuery] = useState('');
  const [stageFilter, setStageFilter] = useState('all');
  const [channelFilter, setChannelFilter] = useState('all');

  // Create & Demo states
  const [createOpen, setCreateOpen] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);

  // Delete dialog state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const fetchProjects = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const items = await projectsApi.list();
      setProjects(items);
    } catch (err) {
      setLoadError(err.message || 'Could not load projects');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchProjects();
  }, [fetchProjects]);

  const summary = useMemo(() => {
    let clarifying = 0;
    let waiting = 0;
    let ready = 0;
    for (const p of projects) {
      if (p.stage === 'wait') waiting += 1;
      else if (p.stage === 'approve') ready += 1;
      else clarifying += 1;
    }
    return {
      total: projects.length,
      clarifying,
      waiting,
      ready,
    };
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (q) {
        const hit =
          (p.title || '').toLowerCase().includes(q) ||
          (p.clientName || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (stageFilter === 'clarifying') {
        if (!['input', 'analyse', 'review'].includes(p.stage)) return false;
      } else if (stageFilter !== 'all' && p.stage !== stageFilter) {
        return false;
      }
      if (channelFilter !== 'all' && p.channel !== channelFilter) {
        return false;
      }
      return true;
    });
  }, [projects, query, stageFilter, channelFilter]);

  const hasActiveFilters =
    Boolean(query.trim()) || stageFilter !== 'all' || channelFilter !== 'all';

  const clearFilters = () => {
    setQuery('');
    setStageFilter('all');
    setChannelFilter('all');
  };

  const handleLoadRestaurantDemo = async () => {
    if (loadingDemo) return;
    setLoadingDemo(true);
    try {
      const created = await projectsApi.create({
        title: 'Bella Bistro Website',
        clientName: 'Marco Rossi',
        channel: 'manual',
      });
      await projectsApi.createMessage(created.id, {
        sender: 'client',
        text: RESTAURANT_DEMO_MESSAGE,
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('briefready:projects-changed'));
      }
      showToast({
        type: 'success',
        title: 'Restaurant demo loaded',
        message: 'Confirm AI consent in the workspace to run extraction.',
      });
      navigate(`/projects/${created.id}`);
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Could not load demo',
        message: err.message,
      });
    } finally {
      setLoadingDemo(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await projectsApi.remove(deleteTarget.id);
      setProjects((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('briefready:projects-changed'));
      }
      showToast({
        type: 'success',
        title: 'Project deleted',
        message: `${deleteTarget.title} has been removed.`,
      });
      setDeleteTarget(null);
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Could not delete project',
        message: err.message,
      });
    } finally {
      setDeleting(false);
    }
  };

  const summaryCards = [
    {
      label: 'Total projects',
      value: summary.total,
      icon: Layers,
      tone: 'text-ink bg-paper border-border',
    },
    {
      label: 'In clarification',
      value: summary.clarifying,
      icon: Sparkles,
      tone: 'text-accent bg-accent-soft/60 border-accent/20',
    },
    {
      label: 'Waiting for client',
      value: summary.waiting,
      icon: Clock,
      tone: 'text-unclear bg-unclear-soft/70 border-unclear/20',
    },
    {
      label: 'Ready for approval',
      value: summary.ready,
      icon: CheckCircle2,
      tone: 'text-confirmed bg-confirmed-soft/70 border-confirmed/20',
    },
  ];

  return (
    <AppShell
      projects={projects}
      projectsLoading={loading}
      onProjectCreated={(created) => setProjects((prev) => [created, ...prev])}
    >
      <main className="mx-auto max-w-6xl px-4 py-7 sm:px-6 sm:py-9">
        {/* Header Row */}
        <div className="animate-desk-enter flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-ink sm:text-3xl">
              Projects
            </h1>
            <p className="mt-1 text-sm text-ink-muted">
              Track client conversations, open gaps, and approved briefs from one evidence desk.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="secondary"
              loading={loadingDemo}
              disabled={loadingDemo}
              onClick={handleLoadRestaurantDemo}
            >
              <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
              <span>Load restaurant demo</span>
            </Button>
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>New project</span>
            </Button>
          </div>
        </div>

        {/* Real Summary Strip */}
        {!loading && !loadError && (
          <div
            aria-label="Project summary"
            className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4"
          >
            {summaryCards.map((item, idx) => {
              const Icon = item.icon;
              return (
                <Card
                  key={item.label}
                  padding="p-4"
                  style={{ '--stagger-index': idx }}
                  className="animate-desk-stagger flex items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-xs font-medium text-ink-muted">{item.label}</p>
                    <p className="mt-1 font-display text-2xl font-bold text-ink">
                      {item.value}
                    </p>
                  </div>
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${item.tone}`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                </Card>
              );
            })}
          </div>
        )}

        {/* Search & Filters */}
        {!loading && !loadError && projects.length > 0 && (
          <div className="mt-6 flex flex-col gap-3 rounded-xl border border-border bg-surface p-3.5 shadow-[var(--shadow-desk-sm)] sm:flex-row sm:items-center sm:justify-between">
            <div className="w-full sm:max-w-xs">
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search title or client..."
                aria-label="Filter projects"
                leftIcon={Search}
                className="h-9 text-xs bg-paper/70"
                rightElement={
                  query ? (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="Clear search"
                      className="rounded p-0.5 text-ink-muted hover:text-ink cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : null
                }
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Filter by stage" className="flex flex-wrap gap-1">
                {STAGE_FILTERS.map((sf) => {
                  const active = stageFilter === sf.id;
                  return (
                    <button
                      key={sf.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setStageFilter(sf.id)}
                      className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'border-accent bg-accent text-white'
                          : 'border-border bg-paper text-ink-muted hover:bg-surface-muted hover:text-ink'
                      }`}
                    >
                      {sf.label}
                    </button>
                  );
                })}
              </div>

              <span className="hidden h-4 w-px bg-border sm:inline-block" aria-hidden="true" />

              <div role="group" aria-label="Filter by channel" className="flex flex-wrap gap-1">
                {CHANNEL_FILTERS.map((cf) => {
                  const active = channelFilter === cf.id;
                  return (
                    <button
                      key={cf.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setChannelFilter(cf.id)}
                      className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'border-ink bg-ink text-white'
                          : 'border-border bg-paper text-ink-muted hover:bg-surface-muted hover:text-ink'
                      }`}
                    >
                      {cf.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Content Grid */}
        <div className="mt-6">
          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <ProjectCardSkeleton />
              <ProjectCardSkeleton />
              <ProjectCardSkeleton />
            </div>
          ) : loadError ? (
            <Card className="flex flex-col items-center py-10 text-center">
              <AlertCircle className="h-8 w-8 text-missing" aria-hidden="true" />
              <h2 className="mt-3 font-display text-base font-semibold text-ink">
                Failed to load projects
              </h2>
              <p className="mt-1 text-sm text-ink-muted">{loadError}</p>
              <Button
                variant="secondary"
                className="mt-4"
                onClick={fetchProjects}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Retry
              </Button>
            </Card>
          ) : projects.length === 0 ? (
            <EmptyState
              icon={FolderOpen}
              title="No projects yet"
              description="Create a blank project or load the restaurant demo to test the full clarification and PDF approval workflow."
              action={
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <Button
                    variant="secondary"
                    loading={loadingDemo}
                    disabled={loadingDemo}
                    onClick={handleLoadRestaurantDemo}
                  >
                    <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
                    <span>Load restaurant demo</span>
                  </Button>
                  <Button onClick={() => setCreateOpen(true)}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Create project</span>
                  </Button>
                </div>
              }
            />
          ) : filteredProjects.length === 0 ? (
            <EmptyState
              icon={Search}
              title="No matching projects"
              description="No projects matched your current search or stage/channel filters."
              action={
                <Button variant="secondary" size="sm" onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredProjects.map((project, idx) => {
                const channelMeta =
                  CHANNEL_META[project.channel] || CHANNEL_META.manual;
                const stageMeta = STAGE_META[project.stage] || STAGE_META.input;
                const questionCount = Array.isArray(project.pendingQuestions)
                  ? project.pendingQuestions.length
                  : 0;
                const conflictCount = Array.isArray(project.conflicts)
                  ? project.conflicts.length
                  : 0;

                return (
                  <Card
                    key={project.id}
                    interactive
                    style={{ '--stagger-index': idx }}
                    className="animate-desk-stagger flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <Link
                          to={`/projects/${project.id}`}
                          className="min-w-0 group focus-visible:outline-2 focus-visible:outline-accent rounded"
                        >
                          <h2 className="truncate font-display text-lg font-semibold text-ink transition-colors group-hover:text-accent">
                            {project.title}
                          </h2>
                          <p className="mt-0.5 truncate text-sm text-ink-muted">
                            Client: {project.clientName}
                          </p>
                        </Link>
                        <Badge
                          icon={channelMeta.icon}
                          label={channelMeta.label}
                          tone={channelMeta.tone}
                        />
                      </div>

                      <div className="mt-4 flex flex-wrap items-center gap-1.5">
                        <Badge
                          icon={stageMeta.icon}
                          label={stageMeta.label}
                          tone={stageMeta.tone}
                        />
                        {project.paused && (
                          <Badge
                            icon={PauseCircle}
                            label="Paused"
                            tone="unclear"
                          />
                        )}
                        {questionCount > 0 && (
                          <Badge
                            icon={MessageCircleQuestion}
                            label={`${questionCount} open ${questionCount === 1 ? 'question' : 'questions'}`}
                            tone="neutral"
                          />
                        )}
                        {conflictCount > 0 && (
                          <Badge
                            icon={AlertTriangle}
                            label={`${conflictCount} ${conflictCount === 1 ? 'conflict' : 'conflicts'}`}
                            tone="unclear"
                          />
                        )}
                      </div>
                    </div>

                    <div className="mt-5 flex items-center justify-between border-t border-border/80 pt-3 text-xs text-ink-muted">
                      <span>Updated {formatDateTime(project.updatedAt)}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(project)}
                          aria-label={`Delete ${project.title}`}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-missing-soft hover:text-missing focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                        <Link
                          to={`/projects/${project.id}`}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-accent transition-colors hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          <span>Open</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>

        {hasActiveFilters && filteredProjects.length > 0 && (
          <p className="mt-4 text-xs text-ink-muted">
            Showing {filteredProjects.length} of {projects.length} projects.
          </p>
        )}
      </main>

      <NewProjectModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(created) => {
          setProjects((prev) => [created, ...prev]);
          navigate(`/projects/${created.id}`);
        }}
      />

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete project?"
        description={
          deleteTarget
            ? `This will permanently delete "${deleteTarget.title}" and all saved messages and brief versions.`
            : ''
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={deleting} onClick={handleDelete}>
              Delete project
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-muted">This action cannot be undone.</p>
      </Modal>
    </AppShell>
  );
}

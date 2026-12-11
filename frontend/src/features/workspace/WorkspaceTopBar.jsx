import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  Menu,
  MessageSquare,
  MessageSquareOff,
  MoreVertical,
  Pause,
  Play,
  Trash2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Tooltip } from '../../components/Tooltip';
import { CHANNEL_META, STAGE_STEPS } from '../../lib/formatters';

export function WorkspaceTopBar({
  project,
  analyzing,
  onTogglePause,
  pausing,
  onDownloadPdf,
  onOpenDelete,
  onOpenSidebar,
  showConversation = true,
  onToggleConversation,
  nextStep = null,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handleClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', handleClick);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleClick);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [menuOpen]);

  const channelMeta = CHANNEL_META[project.channel] || CHANNEL_META.manual;
  const activeStage = analyzing ? 'analyse' : project.stage;
  const activeIdx = STAGE_STEPS.findIndex((s) => s.id === activeStage);

  return (
    <header className="shrink-0 border-b border-border bg-surface/95 backdrop-blur-xs">
      <div className="mx-auto max-w-[1640px] px-4 py-2.5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Left: Mobile Drawer Toggle + Back + Title + Client + Channel */}
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {onOpenSidebar && (
              <button
                type="button"
                onClick={onOpenSidebar}
                aria-label="Open navigation menu"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-paper text-ink hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-accent lg:hidden cursor-pointer"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            <Tooltip content="Back to dashboard" side="bottom">
              <Link
                to="/dashboard"
                aria-label="Back to projects"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-paper text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Tooltip>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate font-display text-base font-bold text-ink sm:text-lg">
                  {project.title}
                </h1>
                <Badge
                  icon={channelMeta.icon}
                  label={channelMeta.label}
                  tone={channelMeta.tone}
                />
              </div>
              <p className="truncate text-xs text-ink-muted">
                Client: <span className="font-medium text-ink">{project.clientName}</span>
              </p>
            </div>
          </div>

          {/* Right controls: Next step CTA + Show/Hide chat + Pause + Options */}
          <div className="flex flex-wrap items-center gap-2">
            {nextStep && (
              <Button
                size="sm"
                data-testid="next-step-btn"
                loading={Boolean(nextStep.loading)}
                disabled={Boolean(nextStep.disabled)}
                onClick={nextStep.onClick}
              >
                {nextStep.icon && (
                  <nextStep.icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{nextStep.label}</span>
                {!nextStep.loading && (
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
              </Button>
            )}

            {onToggleConversation && (
              <Tooltip
                content={showConversation ? 'Hide conversation pane' : 'Show conversation pane'}
                side="bottom"
              >
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="toggle-conversation-btn"
                  aria-pressed={!showConversation}
                  onClick={onToggleConversation}
                  className="hidden lg:inline-flex"
                >
                  {showConversation ? (
                    <>
                      <MessageSquareOff className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Hide chat</span>
                    </>
                  ) : (
                    <>
                      <MessageSquare className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                      <span>Show chat</span>
                    </>
                  )}
                </Button>
              </Tooltip>
            )}

            <button
              type="button"
              role="switch"
              aria-checked={Boolean(project.paused)}
              disabled={pausing}
              onClick={onTogglePause}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-accent ${
                project.paused
                  ? 'border-unclear/35 bg-unclear-soft text-unclear'
                  : 'border-border bg-paper text-ink hover:bg-surface-muted'
              }`}
            >
              {project.paused ? (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Paused</span>
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Auto-analyse on</span>
                  <span className="sm:hidden">Active</span>
                </>
              )}
            </button>

            <div className="relative" ref={menuRef}>
              <Button
                variant="secondary"
                size="sm"
                className="h-8 px-2"
                aria-label="Project options"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((prev) => !prev)}
              >
                <MoreVertical className="h-4 w-4" aria-hidden="true" />
              </Button>

              {menuOpen && (
                <div
                  role="menu"
                  className="animate-panel-fade absolute right-0 z-30 mt-1.5 w-48 rounded-xl border border-border bg-surface p-1.5 shadow-[var(--shadow-desk-lg)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onDownloadPdf();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-ink hover:bg-surface-muted cursor-pointer"
                  >
                    <Download className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                    Download PDF
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenDelete();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-missing hover:bg-missing-soft cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    Delete project
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Compact stage tracker bar */}
        <nav
          aria-label="Project workflow stage"
          className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5"
        >
          {STAGE_STEPS.map((step, idx) => {
            const Icon = step.icon;
            const isCurrent = step.id === activeStage;
            const isDone = activeIdx > idx;
            return (
              <div key={step.id} className="inline-flex shrink-0 items-center gap-1.5">
                <div
                  aria-current={isCurrent ? 'step' : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors duration-150 ${
                    isCurrent
                      ? step.id === 'approve'
                        ? 'border-confirmed bg-confirmed text-white shadow-xs'
                        : 'border-accent bg-accent text-white shadow-xs'
                      : isDone
                        ? 'border-confirmed/25 bg-confirmed-soft text-confirmed'
                        : 'border-border bg-paper text-ink-muted'
                  }`}
                >
                  {isDone ? (
                    <Check className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <Icon className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>{step.label}</span>
                </div>
                {idx < STAGE_STEPS.length - 1 && (
                  <span className="h-px w-2 bg-border-strong/80" aria-hidden="true" />
                )}
              </div>
            );
          })}
        </nav>
      </div>
    </header>
  );
}

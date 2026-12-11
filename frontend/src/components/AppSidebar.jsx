import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronUp,
  FileCheck2,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { CHANNEL_META, STAGE_META } from '../lib/formatters';
import { Input } from './Input';
import { Tooltip } from './Tooltip';

function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'BR';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function AppSidebar({
  projects = [],
  projectsLoading = false,
  collapsed = false,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
  onOpenNewProject,
}) {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const searchRef = useRef(null);
  const userMenuRef = useRef(null);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onCloseMobile?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen, onCloseMobile]);

  useEffect(() => {
    if (!userMenuOpen) return undefined;
    const onDown = (e) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        setUserMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [userMenuOpen]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        (p.title || '').toLowerCase().includes(q) ||
        (p.clientName || '').toLowerCase().includes(q)
    );
  }, [projects, search]);

  const handleLogout = async () => {
    setUserMenuOpen(false);
    await logout();
    navigate('/login');
  };

  const handleCollapsedSearchClick = () => {
    if (collapsed) {
      onToggleCollapse?.();
      setTimeout(() => {
        searchRef.current?.focus();
      }, 60);
    }
  };

  const isDashboard = location.pathname === '/dashboard';

  const renderSidebarBody = (isMobileDrawer = false) => {
    const isIconOnly = !isMobileDrawer && collapsed;

    return (
      <div className="flex h-full flex-col bg-surface border-r border-border select-none">
        {/* Top brand + collapse / close */}
        <div
          className={`flex h-14 shrink-0 items-center border-b border-border/80 px-3 ${
            isIconOnly ? 'justify-center' : 'justify-between gap-2'
          }`}
        >
          {!isIconOnly && (
            <Link
              to="/dashboard"
              onClick={isMobileDrawer ? onCloseMobile : undefined}
              className="inline-flex min-w-0 items-center gap-2.5 text-ink hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent rounded-lg px-1 py-0.5"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-white shadow-xs">
                <FileCheck2 className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <span className="block truncate font-display text-base font-bold tracking-tight text-ink">
                  BriefReady
                </span>
              </div>
            </Link>
          )}

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <Tooltip
              content={isIconOnly ? 'Expand sidebar' : 'Collapse sidebar'}
              side="right"
            >
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label={isIconOnly ? 'Expand sidebar' : 'Collapse sidebar'}
                data-testid="sidebar-collapse-btn"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
              >
                {isIconOnly ? (
                  <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </Tooltip>
          )}
        </div>

        {/* Primary Navigation & Search */}
        <div className={`space-y-1.5 p-2.5 ${isIconOnly ? 'flex flex-col items-center' : ''}`}>
          <Tooltip content="Dashboard" disabled={!isIconOnly} side="right">
            <Link
              to="/dashboard"
              onClick={isMobileDrawer ? onCloseMobile : undefined}
              aria-current={isDashboard ? 'page' : undefined}
              className={`flex items-center rounded-lg border text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent ${
                isIconOnly
                  ? 'h-9 w-9 justify-center'
                  : 'w-full gap-2.5 px-2.5 py-2'
              } ${
                isDashboard
                  ? 'border-accent/25 bg-accent-soft text-accent font-semibold'
                  : 'border-transparent text-ink-muted hover:bg-surface-muted/70 hover:text-ink'
              }`}
            >
              <LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!isIconOnly && <span className="truncate">Dashboard</span>}
            </Link>
          </Tooltip>

          <Tooltip content="New project" disabled={!isIconOnly} side="right">
            <button
              type="button"
              onClick={() => {
                if (isMobileDrawer) onCloseMobile?.();
                onOpenNewProject?.();
              }}
              aria-label="New project"
              className={`flex items-center rounded-lg border border-border bg-paper/70 text-sm font-medium text-ink transition-colors duration-150 hover:border-border-strong hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-accent cursor-pointer ${
                isIconOnly
                  ? 'h-9 w-9 justify-center'
                  : 'w-full gap-2.5 px-2.5 py-2'
              }`}
            >
              <Plus className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              {!isIconOnly && <span className="truncate">New project</span>}
            </button>
          </Tooltip>

          {isIconOnly ? (
            <Tooltip content="Search projects" side="right">
              <button
                type="button"
                onClick={handleCollapsedSearchClick}
                aria-label="Search projects"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-transparent text-ink-muted hover:bg-surface-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
              >
                <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
              </button>
            </Tooltip>
          ) : (
            <div className="pt-1.5">
              <Input
                ref={searchRef}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search projects..."
                aria-label="Search sidebar projects"
                leftIcon={Search}
                className="h-9 text-xs bg-paper/70"
                rightElement={
                  search ? (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="Clear sidebar search"
                      className="rounded p-0.5 text-ink-muted hover:text-ink cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : null
                }
              />
            </div>
          )}
        </div>

        {/* Project List */}
        <div className="flex min-h-0 flex-1 flex-col border-t border-border/70">
          {!isIconOnly && (
            <div className="flex items-center justify-between px-3.5 pt-2.5 pb-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Projects ({filteredProjects.length})
              </span>
            </div>
          )}

          <nav
            aria-label="Sidebar projects"
            className={`desk-scroll flex-1 space-y-1 overflow-y-auto px-2 pb-3 ${
              isIconOnly ? 'pt-2 flex flex-col items-center' : ''
            }`}
          >
            {projectsLoading && projects.length === 0 ? (
              <div className="space-y-1.5 px-1 py-2">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className={`animate-pulse rounded-lg bg-surface-muted ${
                      isIconOnly ? 'h-9 w-9' : 'h-10 w-full'
                    }`}
                  />
                ))}
              </div>
            ) : filteredProjects.length === 0 ? (
              !isIconOnly && (
                <div className="px-2 py-4 text-center text-xs text-ink-muted">
                  <FolderKanban className="mx-auto mb-1.5 h-4 w-4 text-ink-muted/70" aria-hidden="true" />
                  {search ? 'No matching projects.' : 'No projects yet.'}
                </div>
              )
            ) : (
              filteredProjects.map((proj) => {
                const active = location.pathname === `/projects/${proj.id}`;
                const chMeta = CHANNEL_META[proj.channel] || CHANNEL_META.manual;
                const ChIcon = chMeta.icon;
                const stMeta = STAGE_META[proj.stage] || STAGE_META.input;

                return (
                  <Tooltip
                    key={proj.id}
                    content={`${proj.title} — ${proj.clientName} (${stMeta.label})`}
                    disabled={!isIconOnly}
                    side="right"
                  >
                    <Link
                      to={`/projects/${proj.id}`}
                      onClick={isMobileDrawer ? onCloseMobile : undefined}
                      aria-current={active ? 'page' : undefined}
                      className={`group flex items-center rounded-lg border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent ${
                        isIconOnly
                          ? 'h-9 w-9 justify-center'
                          : 'w-full gap-2.5 px-2.5 py-2'
                      } ${
                        active
                          ? 'border-accent/25 bg-accent-soft text-accent'
                          : 'border-transparent text-ink hover:bg-surface-muted/70'
                      }`}
                    >
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-[11px] font-semibold ${
                          active
                            ? 'border-accent/30 bg-surface text-accent'
                            : 'border-border bg-paper text-ink-muted group-hover:text-ink'
                        }`}
                      >
                        <ChIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      {!isIconOnly && (
                        <div className="min-w-0 flex-1">
                          <p
                            className={`truncate text-xs font-semibold ${
                              active ? 'text-accent' : 'text-ink'
                            }`}
                          >
                            {proj.title}
                          </p>
                          <p className="truncate text-[11px] text-ink-muted">
                            {proj.clientName} · {stMeta.label}
                          </p>
                        </div>
                      )}
                    </Link>
                  </Tooltip>
                );
              })
            )}
          </nav>
        </div>

        {/* User Footer + Logout */}
        <div
          ref={userMenuRef}
          className="relative shrink-0 border-t border-border/80 bg-paper/50 p-2.5"
        >
          {userMenuOpen && !isIconOnly && (
            <div
              role="menu"
              className="animate-panel-fade absolute right-2.5 bottom-full left-2.5 z-30 mb-1.5 rounded-xl border border-border bg-surface p-1.5 shadow-[var(--shadow-desk-lg)]"
            >
              <div className="border-b border-border/70 px-2.5 py-2 text-xs">
                <p className="truncate font-semibold text-ink">{user?.name}</p>
                <p className="truncate text-[11px] text-ink-muted">{user?.email}</p>
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={handleLogout}
                className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-missing hover:bg-missing-soft cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign out
              </button>
            </div>
          )}

          {isIconOnly ? (
            <div className="flex flex-col items-center gap-1.5">
              <Tooltip content={`${user?.name || 'User'} · Sign out`} side="right">
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Sign out"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-surface text-xs font-bold text-ink hover:border-missing/40 hover:bg-missing-soft hover:text-missing focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
                >
                  {getInitials(user?.name)}
                </button>
              </Tooltip>
            </div>
          ) : (
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={userMenuOpen}
              onClick={() => setUserMenuOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-transparent px-2 py-1.5 text-left transition-colors hover:border-border hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-bold text-white">
                  {getInitials(user?.name)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-ink">
                    {user?.name || 'Account'}
                  </p>
                  <p className="truncate text-[11px] text-ink-muted">
                    {user?.email}
                  </p>
                </div>
              </div>
              <ChevronUp
                className={`h-4 w-4 shrink-0 text-ink-muted transition-transform duration-150 ${
                  userMenuOpen ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop persistent collapsible sidebar */}
      <aside
        aria-label="Workspace navigation"
        className={`hidden shrink-0 transition-[width] duration-200 lg:block ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        {renderSidebarBody(false)}
      </aside>

      {/* Mobile / tablet slide-over drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation drawer"
        >
          <div
            className="fixed inset-0 bg-ink/45 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <aside className="animate-panel-fade relative z-10 h-full w-72 max-w-[85vw] shadow-2xl">
            {renderSidebarBody(true)}
          </aside>
        </div>
      )}
    </>
  );
}

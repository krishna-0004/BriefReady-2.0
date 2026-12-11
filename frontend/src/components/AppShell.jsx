import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileCheck2, Menu } from 'lucide-react';
import { projectsApi } from '../api/client';
import { AppSidebar } from './AppSidebar';
import { NewProjectModal } from './NewProjectModal';

const SIDEBAR_STORAGE_KEY = 'briefready_sidebar_collapsed';

function readInitialCollapsed() {
  try {
    return window.localStorage?.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function AppShell({
  children,
  projects: providedProjects = null,
  projectsLoading: providedLoading = false,
  onProjectCreated = null,
  showDefaultMobileBar = true,
  lockDesktopViewport = false,
}) {
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(readInitialCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [internalProjects, setInternalProjects] = useState([]);
  const [internalLoading, setInternalLoading] = useState(!providedProjects);

  const loadSidebarProjects = useCallback(async () => {
    if (providedProjects) return;
    try {
      const items = await projectsApi.list();
      setInternalProjects(items);
    } catch {
      // Leave list gracefully empty if sidebar fetch fails transiently
    } finally {
      setInternalLoading(false);
    }
  }, [providedProjects]);

  useEffect(() => {
    loadSidebarProjects();
  }, [loadSidebarProjects]);

  useEffect(() => {
    if (providedProjects) return undefined;
    const onRefresh = () => loadSidebarProjects();
    window.addEventListener('briefready:projects-changed', onRefresh);
    return () => window.removeEventListener('briefready:projects-changed', onRefresh);
  }, [providedProjects, loadSidebarProjects]);

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage?.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors in restricted environments
      }
      return next;
    });
  };

  const sidebarProjects = providedProjects ?? internalProjects;
  const sidebarLoading = providedProjects ? providedLoading : internalLoading;

  const content =
    typeof children === 'function'
      ? children({ openMobileSidebar: () => setMobileOpen(true), openNewProjectModal: () => setNewModalOpen(true) })
      : children;

  return (
    <div
      className={`flex bg-paper text-ink ${
        lockDesktopViewport ? 'min-h-screen lg:h-screen lg:overflow-hidden' : 'min-h-screen'
      }`}
    >
      <AppSidebar
        projects={sidebarProjects}
        projectsLoading={sidebarLoading}
        collapsed={collapsed}
        onToggleCollapse={toggleCollapse}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        onOpenNewProject={() => setNewModalOpen(true)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {showDefaultMobileBar && (
          <div className="flex h-13 shrink-0 items-center justify-between border-b border-border bg-surface px-4 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-paper text-ink hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="inline-flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-white">
                <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span className="font-display text-base font-bold text-ink">BriefReady</span>
            </div>
            <div className="w-9" aria-hidden="true" />
          </div>
        )}

        <div className={`min-w-0 flex-1 ${lockDesktopViewport ? 'lg:flex lg:flex-col lg:min-h-0' : ''}`}>
          {content}
        </div>
      </div>

      <NewProjectModal
        open={newModalOpen}
        onClose={() => setNewModalOpen(false)}
        onCreated={(created) => {
          if (!providedProjects) {
            setInternalProjects((prev) => [created, ...prev]);
          }
          onProjectCreated?.(created);
          navigate(`/projects/${created.id}`);
        }}
      />
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Download,
  FileText,
  MessageCircleQuestion,
  MessageSquare,
  PauseCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { projectsApi } from '../api/client';
import { AppShell } from '../components/AppShell';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { Modal } from '../components/Modal';
import { Tabs } from '../components/Tabs';
import { WorkspaceSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { useUnsavedWarning } from '../hooks/useUnsavedWarning';
import { ConversationPanel } from '../features/workspace/ConversationPanel';
import { RequirementsPanel } from '../features/workspace/RequirementsPanel';
import { RightPanel } from '../features/workspace/RightPanel';
import { WorkspaceTopBar } from '../features/workspace/WorkspaceTopBar';

function computeChangedSlots(previousReqs, nextReqs) {
  if (!previousReqs || previousReqs.length === 0) return {};
  const prevById = new Map(previousReqs.map((r) => [r.id, r]));
  const diff = {};
  for (const next of nextReqs) {
    const prev = prevById.get(next.id);
    if (!prev) {
      if (next.status !== 'missing') {
        diff[next.id] = 'New';
      }
      continue;
    }
    if (next.conflict && !prev.conflict) {
      diff[next.id] = 'Conflict';
    } else if (prev.status === 'missing' && next.status !== 'missing') {
      diff[next.id] = 'New';
    } else if (
      prev.status !== next.status ||
      (prev.value || '') !== (next.value || '')
    ) {
      diff[next.id] = 'Updated';
    }
  }
  return diff;
}

export function WorkspacePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [project, setProject] = useState(null);
  const [messages, setMessages] = useState([]);
  const [requirements, setRequirements] = useState([]);
  const [brief, setBrief] = useState(null);
  const [approval, setApproval] = useState(null);
  const [versions, setVersions] = useState([]);

  const [mobileColumn, setMobileColumn] = useState('conversation');
  const [showConversation, setShowConversation] = useState(true);
  const [rightTab, setRightTab] = useState('questions');
  const [reqExternalFilter, setReqExternalFilter] = useState(null);

  const [highlightTarget, setHighlightTarget] = useState(null);
  const [changedSlots, setChangedSlots] = useState({});
  const [aiFallback, setAiFallback] = useState(null);

  const [analyzing, setAnalyzing] = useState(false);
  const [submittingMessage, setSubmittingMessage] = useState(false);
  const [consenting, setConsenting] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [savingReqId, setSavingReqId] = useState(null);
  const [savingQuestions, setSavingQuestions] = useState(false);
  const [savingBrief, setSavingBrief] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [approving, setApproving] = useState(false);
  const [devPackProgress, setDevPackProgress] = useState({
    active: false,
    step: 0,
    total: 3,
    label: '',
  });

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [questionsDirty, setQuestionsDirty] = useState(false);
  const [briefDirty, setBriefDirty] = useState(false);
  const composerRef = useRef(null);

  useUnsavedWarning(questionsDirty || briefDirty);

  const loadWorkspace = useCallback(async (updatedProjectOrSilent = false) => {
    if (updatedProjectOrSilent && typeof updatedProjectOrSilent === 'object' && updatedProjectOrSilent.id) {
      setProject(updatedProjectOrSilent);
      return;
    }
    const silent = updatedProjectOrSilent === true;
    if (!silent) {
      setLoading(true);
      setLoadError('');
    }
    try {
      const [proj, msgs, reqs, briefData, vers] = await Promise.all([
        projectsApi.get(id),
        projectsApi.listMessages(id),
        projectsApi.listRequirements(id),
        projectsApi.getBrief(id),
        projectsApi.listBriefVersions(id),
      ]);
      setProject(proj);
      setMessages(msgs);
      setRequirements(reqs);
      setBrief(briefData.brief);
      setApproval(briefData.approval);
      setVersions(vers);
      if (proj.lastAiError?.code) {
        setAiFallback({
          aiUnavailable: true,
          fallback: true,
          error: proj.lastAiError,
          fallbackChecklist: reqs
            .filter((r) => !r.deferred && r.status !== 'confirmed')
            .map((r) => ({
              slot: r.slot,
              label: r.label,
              question: `Clarify ${r.label.toLowerCase()}.`,
            })),
        });
      } else {
        setAiFallback(null);
      }
    } catch (err) {
      if (!silent) {
        setLoadError(err.message || 'Could not load project workspace');
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [id]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const refreshBriefAndVersions = useCallback(async () => {
    const [briefData, vers] = await Promise.all([
      projectsApi.getBrief(id),
      projectsApi.listBriefVersions(id),
    ]);
    setBrief(briefData.brief);
    setApproval(briefData.approval);
    setVersions(vers);
  }, [id]);

  const applyAnalysisResult = useCallback(
    async (analysis, prevRequirements) => {
      if (!analysis || analysis.skipped) return;

      if (analysis.aiUnavailable) {
        setAiFallback(analysis);
        if (analysis.project) setProject(analysis.project);
        if (analysis.requirements) setRequirements(analysis.requirements);
        if (analysis.brief) setBrief(analysis.brief);
        showToast({
          type: 'error',
          title: 'AI analysis unavailable',
          message: analysis.error?.message || 'Showing manual checklist instead.',
        });
        return;
      }

      setAiFallback(null);
      if (analysis.project) setProject(analysis.project);
      if (analysis.requirements) {
        setRequirements(analysis.requirements);
        setChangedSlots(computeChangedSlots(prevRequirements, analysis.requirements));
      }
      await refreshBriefAndVersions();
    },
    [refreshBriefAndVersions, showToast]
  );

  const handleRunAnalysis = async () => {
    if (analyzing) return;
    setAnalyzing(true);
    const prevReqs = requirements;
    try {
      const result = await projectsApi.analyze(id);
      await applyAnalysisResult(result, prevReqs);
      if (!result.aiUnavailable) {
        showToast({
          type: 'success',
          title: 'Analysis complete',
          message:
            result.action === 'draft'
              ? 'Major requirements confirmed — brief ready for review.'
              : 'Requirements and priority questions updated.',
        });
      }
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Analysis failed',
        message: err.message,
      });
    } finally {
      setAnalyzing(false);
    }
  };

  const handleGrantConsent = async () => {
    if (consenting || analyzing) return;
    setConsenting(true);
    try {
      const updated = await projectsApi.consent(id, true);
      setProject(updated);
      showToast({
        type: 'success',
        title: 'Consent recorded',
        message: 'Running initial analysis now.',
      });
      setConsenting(false);

      if (messages.some((m) => m.sender === 'client')) {
        await handleRunAnalysis();
      }
    } catch (err) {
      setConsenting(false);
      showToast({
        type: 'error',
        title: 'Could not record consent',
        message: err.message,
      });
    }
  };

  const handleSendMessage = async ({ sender, text }) => {
    if (submittingMessage) return { ok: false };
    setSubmittingMessage(true);
    const prevReqs = requirements;
    const willAutoAnalyse =
      sender === 'client' && project?.aiConsent?.granted && !project?.paused;
    if (willAutoAnalyse) {
      setAnalyzing(true);
    }

    try {
      const res = await projectsApi.createMessage(id, { sender, text });
      if (res.duplicate) {
        const notice = 'Duplicate message ignored — this message is already in the conversation.';
        showToast({
          type: 'info',
          title: 'Duplicate ignored',
          message: notice,
        });
        return { ok: false, duplicate: true, message: notice };
      }
      setMessages((prev) => [...prev, res.message]);
      if (res.analysis && !res.analysis.skipped) {
        await applyAnalysisResult(res.analysis, prevReqs);
      } else {
        const freshProj = await projectsApi.get(id);
        setProject(freshProj);
      }
      showToast({
        type: 'success',
        title: 'Message saved',
        message: willAutoAnalyse
          ? 'Requirements refreshed from the new message.'
          : 'Saved to conversation thread.',
      });
      return { ok: true };
    } catch (err) {
      if (err?.code === 'DUPLICATE_MESSAGE' || err?.status === 409) {
        const notice =
          err.message ||
          'Duplicate message rejected — this exact message is already in this project.';
        showToast({
          type: 'info',
          title: 'Duplicate message rejected',
          message: notice,
        });
        return { ok: false, duplicate: true, message: notice };
      }
      showToast({
        type: 'error',
        title: 'Could not save message',
        message: err.message,
      });
      return { ok: false };
    } finally {
      setSubmittingMessage(false);
      setAnalyzing(false);
    }
  };

  const handleTogglePause = async () => {
    if (pausing || !project) return;
    setPausing(true);
    try {
      const updated = await projectsApi.update(id, { paused: !project.paused });
      setProject(updated);
      showToast({
        type: 'info',
        title: updated.paused ? 'Auto-analysis paused' : 'Auto-analysis resumed',
        message: updated.paused
          ? 'New replies will save without running AI automatically.'
          : 'New client replies will trigger analysis.',
      });
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Failed to update pause state',
        message: err.message,
      });
    } finally {
      setPausing(false);
    }
  };

  const handleJumpToQuote = ({ messageId, quote }) => {
    setShowConversation(true);
    setMobileColumn('conversation');
    setHighlightTarget((prev) => ({
      messageId,
      quote,
      sweepKey: (prev?.sweepKey || 0) + 1,
    }));
  };

  const handleSaveRequirementEdit = async (reqId, payload) => {
    setSavingReqId(reqId);
    try {
      const res = await projectsApi.updateRequirement(id, reqId, payload);
      setRequirements((prev) =>
        prev.map((r) => (r.id === reqId ? res.requirement : r))
      );
      const freshProj = await projectsApi.get(id);
      setProject(freshProj);
      await refreshBriefAndVersions();
      showToast({
        type: 'success',
        title: 'Requirement updated',
        message: `Brief updated to v${res.briefVersion}.`,
      });
      return true;
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Could not update requirement',
        message: err.message,
      });
      return false;
    } finally {
      setSavingReqId(null);
    }
  };

  const handleToggleDefer = async (reqId, deferred) => {
    await handleSaveRequirementEdit(reqId, {
      deferred,
      changeNote: deferred ? 'Marked not applicable' : 'Restored item',
    });
  };

  const handleAddRequirement = async (payload) => {
    try {
      const res = await projectsApi.addRequirement(id, payload);
      setRequirements((prev) => [...prev, res.requirement]);
      await refreshBriefAndVersions();
      showToast({
        type: 'success',
        title: 'Checklist item added',
        message: `Brief updated to v${res.briefVersion}.`,
      });
      return true;
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Could not add checklist item',
        message: err.message,
      });
      return false;
    }
  };

  const handleRemoveRequirement = async (reqId) => {
    setSavingReqId(reqId);
    try {
      await projectsApi.removeRequirement(id, reqId);
      setRequirements((prev) => prev.filter((r) => r.id !== reqId));
      await refreshBriefAndVersions();
      showToast({
        type: 'success',
        title: 'Item removed',
        message: 'Checklist item deleted and brief updated.',
      });
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Could not remove item',
        message: err.message,
      });
    } finally {
      setSavingReqId(null);
    }
  };

  const handleUpdateQuestions = async (payload) => {
    setSavingQuestions(true);
    try {
      const res = await projectsApi.updateQuestions(id, payload);
      setProject((prev) => ({
        ...prev,
        pendingQuestions: res.questions,
        stage: res.stage,
      }));
      setQuestionsDirty(false);
      await refreshBriefAndVersions();
      return true;
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Could not update questions',
        message: err.message,
      });
      return false;
    } finally {
      setSavingQuestions(false);
    }
  };

  const handleSaveBrief = async (payload) => {
    setSavingBrief(true);
    try {
      const saved = await projectsApi.updateBrief(id, payload);
      setBriefDirty(false);
      await refreshBriefAndVersions();
      const freshProj = await projectsApi.get(id);
      setProject(freshProj);
      showToast({
        type: 'success',
        title: `Saved brief v${saved.version}`,
        message: 'A new brief version has been recorded.',
      });
      return true;
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Could not save brief',
        message: err.message,
      });
      return false;
    } finally {
      setSavingBrief(false);
    }
  };

  const handleDownloadPdf = async (version, part = 'client') => {
    setDownloadingPdf(true);
    try {
      const targetVersion =
        version !== undefined
          ? version
          : brief?.isStaleComparedToLive
            ? undefined
            : brief?.version;
      const blob = await projectsApi.downloadBriefPdf(id, targetVersion, part);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      const vSuffix = targetVersion ? `-v${targetVersion}` : '';
      const prefix = part === 'full' ? 'developer-pack' : 'client-brief';
      link.href = url;
      link.download = `${prefix}-${project?.title?.toLowerCase().replace(/[^a-z0-9]+/g, '-') || id}${vSuffix}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      showToast({
        type: 'error',
        title: 'PDF download failed',
        message: err.message,
      });
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleGenerateDeveloperPack = async ({
    version,
    batch,
    force = false,
  } = {}) => {
    const batchSteps = [
      { id: 'product_and_flows', label: 'User stories, flows & business rules' },
      { id: 'architecture_and_design', label: 'Data model, APIs, tech & design' },
      { id: 'delivery_and_traceability', label: 'Build plan, QA & traceability' },
    ];
    const targetVersion = version || brief?.version || undefined;
    const currentBatches = brief?.developerPack?.batches || {};
    let stepsToRun;
    if (batch) {
      const startIdx = Math.max(
        0,
        batchSteps.findIndex((b) => b.id === batch)
      );
      stepsToRun = batchSteps
        .slice(startIdx)
        .filter((s, i) => i === 0 || currentBatches[s.id] !== 'completed');
    } else if (force) {
      stepsToRun = batchSteps;
    } else {
      stepsToRun = batchSteps.filter((s) => currentBatches[s.id] !== 'completed');
    }

    if (stepsToRun.length === 0) {
      stepsToRun = [{ id: undefined, label: 'Checking cached Developer Pack' }];
    }

    setDevPackProgress({
      active: true,
      step: 1,
      total: stepsToRun.length,
      label: stepsToRun[0].label,
    });

    try {
      for (let i = 0; i < stepsToRun.length; i += 1) {
        const current = stepsToRun[i];
        setDevPackProgress({
          active: true,
          step: i + 1,
          total: stepsToRun.length,
          label: current.label,
        });
        await projectsApi.generateDeveloperPack(id, {
          ...(targetVersion ? { version: targetVersion } : {}),
          ...(current.id ? { batch: current.id } : {}),
          ...(force ? { force: true } : {}),
        });
        await refreshBriefAndVersions();
      }
      showToast({
        type: 'success',
        title: 'Developer Pack ready',
        message: 'Part B technical specs generated and cached for this brief version.',
      });
      return true;
    } catch (err) {
      await refreshBriefAndVersions();
      showToast({
        type: 'error',
        title: 'Developer Pack step failed',
        message: `${err.message} Completed sections were kept — click Retry to resume.`,
      });
      return false;
    } finally {
      setDevPackProgress({ active: false, step: 0, total: 3, label: '' });
    }
  };

  const handleSubmitApproval = async (payload) => {
    setApproving(true);
    try {
      const res = await projectsApi.approveBrief(id, payload);
      setBrief(res.brief);
      setApproval(res.approval);
      const [freshProj, vers] = await Promise.all([
        projectsApi.get(id),
        projectsApi.listBriefVersions(id),
      ]);
      setProject(freshProj);
      setVersions(vers);
      showToast({
        type: 'success',
        title:
          payload.status === 'approved'
            ? `Version v${res.brief.version} approved`
            : 'Change request recorded',
        message:
          payload.status === 'approved'
            ? 'Client sign-off is locked on this version.'
            : 'Project reopened for clarification.',
      });
      return true;
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Approval failed',
        message: err.message,
      });
      return false;
    } finally {
      setApproving(false);
    }
  };

  const handleDeleteProject = async () => {
    setDeleting(true);
    try {
      await projectsApi.remove(id);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('briefready:projects-changed'));
      }
      showToast({
        type: 'success',
        title: 'Project deleted',
        message: 'Project and all related history removed.',
      });
      navigate('/dashboard');
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Delete failed',
        message: err.message,
      });
      setDeleting(false);
    }
  };

  useEffect(() => {
    if (!project?.autoClarify?.enabled) return undefined;
    const timer = setInterval(async () => {
      try {
        const fresh = await projectsApi.get(id);
        const prevAc = project.autoClarify || {};
        const nextAc = fresh.autoClarify || {};
        if (
          nextAc.lastCheckedAt !== prevAc.lastCheckedAt ||
          nextAc.status !== prevAc.status ||
          (nextAc.questionsSentCount || 0) !== (prevAc.questionsSentCount || 0)
        ) {
          await loadWorkspace();
        }
      } catch {
        // Ignore transient background refresh errors
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [
    id,
    loadWorkspace,
    project?.autoClarify?.enabled,
    project?.autoClarify?.lastCheckedAt,
    project?.autoClarify?.status,
    project?.autoClarify?.questionsSentCount,
  ]);

  const focusComposer = () => {
    setShowConversation(true);
    setMobileColumn('conversation');
    setTimeout(() => {
      composerRef.current?.focus();
    }, 80);
  };

  const questions = project?.pendingQuestions || [];

  const nextStep = useMemo(() => {
    if (!project) return null;
    if (analyzing) {
      return {
        label: 'Analysing...',
        loading: true,
        disabled: true,
        onClick: () => {},
      };
    }
    const hasClientMessages = messages.some((m) => m.sender === 'client');
    const conflictCount = requirements.filter((r) => !r.deferred && r.conflict).length;

    if (!hasClientMessages) {
      return {
        label: 'Add client request',
        icon: MessageSquare,
        onClick: focusComposer,
      };
    }
    if (!project.aiConsent?.granted) {
      return {
        label: 'Consent & analyse',
        icon: ShieldCheck,
        loading: consenting,
        onClick: handleGrantConsent,
      };
    }
    if (project.stage === 'input' || requirements.length === 0) {
      return {
        label: 'Analyse messages',
        icon: Sparkles,
        onClick: handleRunAnalysis,
      };
    }
    if (conflictCount > 0) {
      return {
        label: `Resolve ${conflictCount} ${conflictCount === 1 ? 'conflict' : 'conflicts'}`,
        icon: AlertTriangle,
        onClick: () => {
          setMobileColumn('requirements');
          setReqExternalFilter('unclear');
        },
      };
    }
    if (project.stage === 'review') {
      if (questions.length > 0) {
        return {
          label: `Review ${questions.length} ${questions.length === 1 ? 'question' : 'questions'}`,
          icon: MessageCircleQuestion,
          onClick: () => {
            setMobileColumn('output');
            setRightTab('questions');
          },
        };
      }
      return {
        label: 'Review draft brief',
        icon: FileText,
        onClick: () => {
          setMobileColumn('output');
          setRightTab('brief');
        },
      };
    }
    if (project.stage === 'wait') {
      if (project.channelLinks?.gmailThreadId) {
        return {
          label: 'Check email replies',
          icon: RefreshCw,
          onClick: () => {
            setMobileColumn('output');
            setRightTab('connector');
          },
        };
      }
      return {
        label: 'Paste client reply',
        icon: MessageSquare,
        onClick: focusComposer,
      };
    }
    if (project.stage === 'approve') {
      if (brief?.approved) {
        return {
          label: `Download brief v${brief.version}`,
          icon: Download,
          loading: downloadingPdf,
          onClick: () => handleDownloadPdf(brief.version),
        };
      }
      return {
        label: 'Approve draft brief',
        icon: CheckCircle2,
        onClick: () => {
          setMobileColumn('output');
          setRightTab('brief');
        },
      };
    }
    return null;
  }, [
    project,
    analyzing,
    consenting,
    downloadingPdf,
    messages,
    requirements,
    questions.length,
    brief,
  ]);

  if (loading) {
    return (
      <AppShell lockDesktopViewport showDefaultMobileBar={false}>
        <WorkspaceSkeleton />
      </AppShell>
    );
  }

  if (loadError || !project) {
    return (
      <AppShell>
        <div className="mx-auto max-w-md px-4 py-16">
          <Card className="animate-desk-enter flex flex-col items-center py-10 text-center">
            <AlertCircle className="h-8 w-8 text-missing" aria-hidden="true" />
            <h1 className="mt-3 font-display text-lg font-semibold text-ink">
              Could not open project
            </h1>
            <p className="mt-1 text-sm text-ink-muted">
              {loadError || 'Project not found.'}
            </p>
            <div className="mt-5 flex gap-2">
              <Button variant="secondary" onClick={() => navigate('/dashboard')}>
                Back to projects
              </Button>
              <Button onClick={() => loadWorkspace()}>
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Retry
              </Button>
            </div>
          </Card>
        </div>
      </AppShell>
    );
  }

  const mobileTabs = [
    { id: 'conversation', label: 'Chat', count: messages.length, icon: MessageSquare },
    { id: 'requirements', label: 'Checklist', count: requirements.length, icon: ClipboardList },
    { id: 'output', label: 'Brief & Qs', icon: FileText },
  ];

  return (
    <AppShell lockDesktopViewport showDefaultMobileBar={false}>
      {({ openMobileSidebar }) => (
        <>
          <WorkspaceTopBar
            project={project}
            analyzing={analyzing}
            onTogglePause={handleTogglePause}
            pausing={pausing}
            onDownloadPdf={() => handleDownloadPdf(brief?.version)}
            onOpenDelete={() => setDeleteOpen(true)}
            onOpenSidebar={openMobileSidebar}
            showConversation={showConversation}
            onToggleConversation={() => setShowConversation((v) => !v)}
            nextStep={nextStep}
          />

          {project.autoClarify?.developerNotification?.message &&
            (project.autoClarify.status === 'complete' ||
              project.autoClarify.status === 'paused') && (
              <div
                role="status"
                data-testid="workspace-autoclarify-notification"
                className={`shrink-0 border-b px-4 py-2 sm:px-6 ${
                  project.autoClarify.status === 'complete'
                    ? 'border-confirmed/30 bg-confirmed-soft/50'
                    : 'border-unclear/30 bg-unclear-soft/50'
                }`}
              >
                <div className="mx-auto flex max-w-[1640px] flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    {project.autoClarify.status === 'complete' ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-confirmed" aria-hidden="true" />
                    ) : (
                      <PauseCircle className="h-4 w-4 shrink-0 text-unclear" aria-hidden="true" />
                    )}
                    <span className="font-semibold text-ink">
                      {project.autoClarify.developerNotification.title}:
                    </span>
                    <span className="text-ink-muted">
                      {project.autoClarify.developerNotification.message}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => {
                      setMobileColumn('output');
                      setRightTab(
                        project.autoClarify.status === 'complete' ? 'brief' : 'connector'
                      );
                    }}
                  >
                    {project.autoClarify.status === 'complete'
                      ? 'Review brief draft'
                      : 'Open Auto Clarify'}
                  </Button>
                </div>
              </div>
            )}

          {/* Mobile / tablet column tabs (< 1024px) */}
          <div className="shrink-0 border-b border-border bg-surface px-4 py-2 lg:hidden">
            <Tabs
              tabs={mobileTabs}
              activeId={mobileColumn}
              onChange={setMobileColumn}
              ariaLabel="Workspace columns"
            />
          </div>

          <main className="mx-auto w-full max-w-[1640px] flex-1 px-4 py-4 sm:px-6 lg:min-h-0 lg:overflow-hidden">
            <div className="grid gap-4 lg:h-full lg:min-h-0 lg:grid-cols-12">
              {showConversation && (
                <div
                  className={`lg:col-span-4 lg:h-full lg:min-h-0 ${
                    mobileColumn === 'conversation' ? 'block' : 'hidden lg:block'
                  }`}
                >
                  <ConversationPanel
                    project={project}
                    messages={messages}
                    highlightTarget={highlightTarget}
                    analyzing={analyzing}
                    submittingMessage={submittingMessage}
                    consenting={consenting}
                    onGrantConsent={handleGrantConsent}
                    onSendMessage={handleSendMessage}
                    onRunAnalysis={handleRunAnalysis}
                    composerRef={composerRef}
                  />
                </div>
              )}

              <div
                className={`${showConversation ? 'lg:col-span-4' : 'lg:col-span-6'} lg:h-full lg:min-h-0 ${
                  mobileColumn === 'requirements'
                    ? 'block'
                    : !showConversation && mobileColumn === 'conversation'
                      ? 'block'
                      : 'hidden lg:block'
                }`}
              >
                <RequirementsPanel
                  requirements={requirements}
                  understanding={project.projectUnderstanding}
                  changedSlots={changedSlots}
                  onDismissChanged={() => setChangedSlots({})}
                  aiFallback={aiFallback}
                  aiMode={project.lastAiMode}
                  onRetryAnalysis={handleRunAnalysis}
                  analyzing={analyzing}
                  onJumpToQuote={handleJumpToQuote}
                  onSaveEdit={handleSaveRequirementEdit}
                  onAddItem={handleAddRequirement}
                  onRemoveItem={handleRemoveRequirement}
                  onToggleDefer={handleToggleDefer}
                  onResolveConflict={handleSaveRequirementEdit}
                  savingReqId={savingReqId}
                  externalFilter={reqExternalFilter}
                  onExternalFilterApplied={() => setReqExternalFilter(null)}
                />
              </div>

              <div
                className={`${showConversation ? 'lg:col-span-4' : 'lg:col-span-6'} lg:h-full lg:min-h-0 ${
                  mobileColumn === 'output' ? 'block' : 'hidden lg:block'
                }`}
              >
                <RightPanel
                  activeTab={rightTab}
                  onTabChange={setRightTab}
                  project={project}
                  requirements={requirements}
                  savingReqId={savingReqId}
                  questions={questions}
                  brief={brief}
                  approval={approval}
                  versions={versions}
                  savingQuestions={savingQuestions}
                  savingBrief={savingBrief}
                  downloadingPdf={downloadingPdf}
                  approving={approving}
                  devPackProgress={devPackProgress}
                  onSaveQuestions={handleUpdateQuestions}
                  onActionQuestions={handleUpdateQuestions}
                  onSaveBrief={handleSaveBrief}
                  onDownloadPdf={handleDownloadPdf}
                  onGenerateDeveloperPack={handleGenerateDeveloperPack}
                  onUpdateRequirement={handleSaveRequirementEdit}
                  onRemoveRequirement={handleRemoveRequirement}
                  onSubmitApproval={handleSubmitApproval}
                  onQuestionsDirtyChange={setQuestionsDirty}
                  onBriefDirtyChange={setBriefDirty}
                  onRefreshWorkspace={(arg) => loadWorkspace(arg ?? true)}
                />
              </div>
            </div>
          </main>

          <Modal
            open={deleteOpen}
            onClose={() => setDeleteOpen(false)}
            title="Delete project?"
            description={`This permanently deletes "${project.title}" and all messages, requirements, versions, and approvals.`}
            footer={
              <>
                <Button variant="secondary" onClick={() => setDeleteOpen(false)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  loading={deleting}
                  onClick={handleDeleteProject}
                >
                  Delete project
                </Button>
              </>
            }
          >
            <p className="text-sm text-ink-muted">This action cannot be undone.</p>
          </Modal>
        </>
      )}
    </AppShell>
  );
}

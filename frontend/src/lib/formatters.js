import {
  CheckCircle2,
  Clock,
  FileText,
  HelpCircle,
  Inbox,
  Mail,
  MinusCircle,
  Send,
  Sparkles,
  UserCheck,
  XCircle,
} from 'lucide-react';

export const CHANNEL_META = {
  manual: { label: 'Manual', icon: FileText, tone: 'neutral' },
  telegram: { label: 'Telegram', icon: Send, tone: 'accent' },
  gmail: { label: 'Gmail', icon: Mail, tone: 'unclear' },
};

export const STAGE_STEPS = [
  { id: 'input', label: 'Input', icon: Inbox, tone: 'neutral' },
  { id: 'analyse', label: 'Analyse', icon: Sparkles, tone: 'accent' },
  { id: 'review', label: 'Review', icon: FileText, tone: 'unclear' },
  { id: 'wait', label: 'Wait', icon: Clock, tone: 'neutral' },
  { id: 'approve', label: 'Approve', icon: CheckCircle2, tone: 'confirmed' },
];

export const STAGE_META = Object.fromEntries(
  STAGE_STEPS.map((s) => [s.id, s])
);

export const STATUS_META = {
  confirmed: { label: 'Confirmed', icon: CheckCircle2, tone: 'confirmed' },
  suggested: { label: 'Suggested', icon: Sparkles, tone: 'accent' },
  unclear: { label: 'Unclear', icon: HelpCircle, tone: 'unclear' },
  missing: { label: 'Missing', icon: MinusCircle, tone: 'missing' },
  delegated: { label: 'You decide', icon: UserCheck, tone: 'accent' },
  not_relevant: { label: 'Not needed', icon: XCircle, tone: 'neutral' },
};

export const IMPORTANCE_META = {
  must: { label: 'Must', tone: 'missing' },
  should: { label: 'Should', tone: 'unclear' },
  optional: { label: 'Optional', tone: 'neutral' },
};

export const REQUIREMENT_GROUPS = [
  { id: 'goal_and_users', label: 'Goal and users' },
  { id: 'features', label: 'Features' },
  { id: 'user_flow', label: 'User flow' },
  { id: 'pages_or_screens', label: 'Pages or screens' },
  { id: 'design', label: 'Design' },
  { id: 'content_and_data', label: 'Content and data' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'technical_and_platform', label: 'Technical and platform' },
  { id: 'budget', label: 'Budget' },
  { id: 'deadline', label: 'Deadline' },
  { id: 'acceptance', label: 'Acceptance' },
  { id: 'support_and_maintenance', label: 'Support and maintenance' },
];

export const LEGACY_SLOT_TO_GROUP = {
  features: 'features',
  core_flow: 'user_flow',
  booking_or_core_flow: 'user_flow',
  deliverables: 'goal_and_users',
  pages: 'pages_or_screens',
  design: 'design',
  content_ownership: 'content_and_data',
  budget: 'budget',
  deadline: 'deadline',
  constraints: 'technical_and_platform',
  responsibilities: 'support_and_maintenance',
  acceptance: 'acceptance',
};

export const SLOT_GROUPS = REQUIREMENT_GROUPS.map((g) => ({
  id: g.id,
  title: g.label,
}));

export const BRIEF_SECTION_FIELDS = [
  { key: 'scope', label: 'Scope' },
  { key: 'deliverables', label: 'Deliverables' },
  { key: 'pages', label: 'Pages & Screens' },
  { key: 'design', label: 'Design & Style' },
  { key: 'content', label: 'Content & Asset Ownership' },
  { key: 'budget', label: 'Budget' },
  { key: 'deadline', label: 'Deadline & Timeline' },
  { key: 'constraints', label: 'Technical & Scope Constraints' },
  { key: 'responsibilities', label: 'Team Responsibilities' },
  { key: 'acceptance', label: 'Acceptance Criteria' },
];

export function formatDateTime(isoString) {
  if (!isoString) return 'Just now';
  const date = new Date(isoString);
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Format a question with options and plain colour names (no hex codes for client messages).
 */
export function formatQuestionWithOptions(q, index = null) {
  const prefix = index !== null ? `${index}. ` : '';
  const lines = [`${prefix}${q.text}`];
  const letters = ['Option A', 'Option B', 'Option C', 'Option D', 'Option E'];

  if (Array.isArray(q.palettes) && q.palettes.length > 0) {
    q.palettes.forEach((pal, idx) => {
      const colours = (pal.colorNames || []).filter(Boolean).join(', ');
      lines.push(`   - ${letters[idx] || `Option ${idx + 1}`} (${pal.name}): ${colours}`);
    });
    return lines.join('\n');
  }

  if (Array.isArray(q.options) && q.options.length > 0) {
    q.options.forEach((opt, idx) => {
      const desc = opt.description ? ` - ${opt.description}` : '';
      lines.push(`   - ${letters[idx] || `Option ${idx + 1}`}: ${opt.label}${desc}`);
    });
  }
  return lines.join('\n');
}

export function formatQuestionsForWhatsApp(projectTitle, questions) {
  const lines = [
    `*${projectTitle} — Quick Questions to Finalize Your Brief*`,
    '',
  ];
  questions.forEach((q, idx) => {
    lines.push(formatQuestionWithOptions(q, idx + 1));
  });
  lines.push('');
  lines.push('Please reply with your answers when convenient so we can update the brief.');
  return lines.join('\n');
}

export const RESTAURANT_DEMO_MESSAGE =
  'I need a modern website for my restaurant with online booking. Finish it ASAP.';

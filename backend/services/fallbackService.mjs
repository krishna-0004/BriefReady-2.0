export const SLOT_METADATA = {
  features: {
    label: 'Features',
    priority: 95,
    whyItMatters: 'Defines the key capabilities required for launch.',
    question: 'Which main features matter most for launch?',
  },
  core_flow: {
    label: 'Core user flow',
    priority: 92,
    whyItMatters: 'Clarifies step-by-step actions for visitors or users.',
    question: 'What main steps should a person take from start to finish?',
  },
  deliverables: {
    label: 'Goal & deliverables',
    priority: 90,
    whyItMatters: 'Sets clear expectations on what is being delivered.',
    question: 'What is the main goal and final product you need?',
  },
  pages: {
    label: 'Pages & screens',
    priority: 74,
    whyItMatters: 'Confirms which pages or screens need to be built.',
    question: 'Which pages or screens do you want included?',
  },
  design: {
    label: 'Design',
    priority: 68,
    whyItMatters: 'Guides visual layout and look before picking colours.',
    question: 'Which visual style fits best (clean and simple, warm and friendly, or bold)?',
  },
  content_ownership: {
    label: 'Content & data',
    priority: 72,
    whyItMatters: 'Clarifies who prepares text, images, and starter info.',
    question: 'Who will provide the text, images, and brand assets?',
  },
  budget: {
    label: 'Budget',
    priority: 84,
    whyItMatters: 'Helps match scope and design choices with your budget.',
    question: 'What budget range do you have in mind?',
  },
  deadline: {
    label: 'Deadline',
    priority: 86,
    whyItMatters: 'Sets target build and launch milestones.',
    question: 'When would you like the finished project to launch?',
  },
  constraints: {
    label: 'Technical & platform',
    priority: 55,
    whyItMatters: 'Confirms devices, accounts, or tools it needs to work with.',
    question: 'Where should this run and what existing tools must it connect with?',
  },
  responsibilities: {
    label: 'Support & maintenance',
    priority: 60,
    whyItMatters: 'Clarifies who handles hosting and ongoing changes after launch.',
    question: 'Who handles hosting and updates after launch?',
  },
  acceptance: {
    label: 'Acceptance',
    priority: 80,
    whyItMatters: 'Defines clear checks before launch approval.',
    question: 'How will you test and confirm everything is ready to approve?',
  },
};

const GROUP_FALLBACK_ITEMS = [
  { key: 'goal_and_users', label: 'Main goal & users', priority: 98, question: 'Who will use this and what is the main goal?' },
  { key: 'features', label: 'Core features', priority: 92, question: 'Which key features must work on launch day?' },
  { key: 'user_flow', label: 'User flow', priority: 86, question: 'What steps should a user take from start to finish?' },
  { key: 'technical_and_platform', label: 'Platform & devices', priority: 80, question: 'Which devices or accounts need to be supported?' },
  { key: 'deadline', label: 'Target deadline', priority: 76, question: 'What launch date are you aiming for?' },
  { key: 'budget', label: 'Project budget', priority: 72, question: 'What budget range works best?' },
];

const VAGUE_PATTERNS = [
  { regex: /\b(asap|as soon as possible|soon|quickly|right away|flexible timeline)\b/i, slot: 'deadline' },
  { regex: /\b(modern|nice|sleek|clean|cool|easy to use|user[- ]?friendly|intuitive|simple)\b/i, slot: 'design' },
  { regex: /\b(some pages|a few pages|basic pages|several pages)\b/i, slot: 'pages' },
  {
    regex: /\b(small budget|not a big budget|tight budget|low budget|limited budget|flexible budget|reasonable budget|budget tbd)\b/i,
    slot: 'budget',
  },
  { regex: /\b(maybe|might|possibly|perhaps)\b/i, slot: 'features' },
];

/**
 * Deterministic rule-based gap checklist built inside the Node backend
 * when AI is unavailable, supporting both dynamic items and empty new projects.
 */
export function buildRuleBasedFallbackChecklist(requirements = [], clientMessages = []) {
  if (!requirements || requirements.length === 0) {
    return GROUP_FALLBACK_ITEMS.map((item) => ({
      slot: item.key,
      label: item.label,
      status: 'missing',
      reason: 'AI service unavailable — starter checklist item.',
      question: item.question,
      priority: item.priority,
    }));
  }

  const flaggedSlotsFromText = new Set();
  for (const msg of clientMessages) {
    if (msg.sender !== 'client') continue;
    for (const rule of VAGUE_PATTERNS) {
      if (rule.regex.test(msg.text)) {
        flaggedSlotsFromText.add(rule.slot);
      }
    }
  }

  const scopeReqs = requirements.filter(
    (r) =>
      !r.deferred &&
      r.status !== 'not_relevant' &&
      (['goal_and_users', 'features', 'user_flow'].includes(r.group) ||
        ['features', 'deliverables', 'core_flow'].includes(r.slot))
  );
  const mainScopeClear =
    scopeReqs.length > 0 &&
    scopeReqs.every(
      (r) => (r.status === 'confirmed' || r.status === 'delegated') && !r.conflict
    );

  const checklist = [];
  const seenKeys = new Set();

  for (const req of requirements) {
    if (req.deferred || req.status === 'not_relevant' || req.status === 'delegated') {
      continue;
    }
    const slotKey = req.slot === 'booking_or_core_flow' ? 'core_flow' : req.slot;
    const uniqueKey = req.itemKey || slotKey;

    if ((req.group === 'pages_or_screens' || slotKey === 'pages') && !mainScopeClear && req.status === 'missing') {
      continue;
    }

    const meta = SLOT_METADATA[slotKey] || {
      label: req.label,
      priority: req.importance === 'must' ? 88 : 60,
      question: `What should we plan for ${(req.label || 'this item').toLowerCase()}?`,
    };

    const isVagueText = flaggedSlotsFromText.has(slotKey) && req.status !== 'confirmed';
    if (req.status === 'missing' || req.status === 'unclear' || req.conflict || isVagueText) {
      if (req.status === 'missing' && seenKeys.has(uniqueKey)) {
        continue;
      }
      seenKeys.add(uniqueKey);
      checklist.push({
        slot: uniqueKey,
        label:
          req.label === 'Booking or core flow'
            ? SLOT_METADATA.core_flow.label
            : req.label || meta.label,
        status: req.conflict ? 'unclear' : req.status,
        reason: req.conflict
          ? 'Conflicting values require manual resolution.'
          : isVagueText
            ? 'Client text contains vague or tentative wording for this item.'
            : req.status === 'unclear'
              ? 'Details are unclear and need confirmation.'
              : 'No confirmed evidence found yet.',
        question: meta.question,
        priority: meta.priority + (req.conflict ? 15 : 0) + (req.importance === 'must' ? 10 : 0),
      });
    }
  }

  checklist.sort((a, b) => b.priority - a.priority);
  return checklist;
}

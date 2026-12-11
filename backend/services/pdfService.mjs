import PDFDocument from 'pdfkit';
import mongoose from 'mongoose';
import { Approval } from '../models/Approval.mjs';
import { BriefVersion } from '../models/BriefVersion.mjs';
import { Project } from '../models/Project.mjs';
import { Requirement } from '../models/Requirement.mjs';
import { AppError } from '../utils/AppError.mjs';
import {
  PALETTE,
  PAGE,
  PdfLayout,
  computeWrappedLines,
  drawLineSegments,
  lineHeightFor,
  registerNotoFonts,
  sanitizePdfText,
} from '../utils/pdfLayout.mjs';
import { buildBriefSnapshot } from './briefService.mjs';

function formatShortDate(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function drawCoverBlock(layout, { title, projectName, clientName, versionLabel, dateLabel, statusLabel, part }) {
  const doc = layout.doc;
  const innerW = PAGE.contentWidth - 32;
  const eyebrow =
    part === 'full'
      ? 'BRIEFREADY  |  PART A: CLIENT BRIEF  +  PART B: DEVELOPER PACK'
      : 'BRIEFREADY  |  PART A: CLIENT PROJECT BRIEF';

  const titleLines = computeWrappedLines(doc, title, innerW, 17.5, true);
  const metaLine1 = `Project: ${sanitizePdfText(projectName)}   |   Client: ${sanitizePdfText(clientName || 'Not specified')}`;
  const metaLine2 = `Version: ${versionLabel}   |   Date: ${dateLabel}   |   Status: ${statusLabel}`;
  const metaLines = [
    ...computeWrappedLines(doc, metaLine1, innerW, 8.8, false),
    ...computeWrappedLines(doc, metaLine2, innerW, 8.8, false),
  ];

  const tlh = lineHeightFor(17.5);
  const mlh = lineHeightFor(8.8);
  const boxH = 16 + 14 + 6 + titleLines.length * tlh + 8 + metaLines.length * mlh + 16;

  const startY = layout.y;
  doc.save();
  doc
    .roundedRect(PAGE.marginLeft, startY, PAGE.contentWidth, boxH, 6)
    .fill(PALETTE.navy);
  doc
    .rect(PAGE.marginLeft, startY, 5, boxH)
    .fill(PALETTE.blue);
  doc.restore();

  let curY = startY + 15;
  layout.drawInlineText(eyebrow, PAGE.marginLeft + 18, curY, {
    fontSize: 8.2,
    bold: true,
    color: '#93C5FD',
    maxWidth: innerW,
  });
  curY += 16;

  for (const line of titleLines) {
    drawLineSegments(doc, line, PAGE.marginLeft + 18, curY, 17.5, {
      color: PALETTE.white,
      bold: true,
    });
    curY += tlh;
  }
  curY += 6;

  for (const line of metaLines) {
    drawLineSegments(doc, line, PAGE.marginLeft + 18, curY, 8.8, {
      color: '#E2E8F0',
      bold: false,
    });
    curY += mlh;
  }

  layout.y = startY + boxH + 10;
  layout.markContentDrawn();
}

function drawLabelGuide(layout) {
  layout.drawSubHeading('How to read status labels', PALETTE.navy);
  layout.drawTable(
    [
      { label: 'Label', width: 130 },
      { label: 'Meaning', width: 377 },
    ],
    [
      [
        { text: 'Client confirmed', color: PALETTE.green, bold: true },
        'Explicitly confirmed by the client with supporting source quote in chat/email.',
      ],
      [
        { text: 'Suggested', color: PALETTE.orange, bold: true },
        'Proposed idea or technical recommendation for team review — NOT agreed client scope.',
      ],
      [
        { text: 'To be confirmed', color: PALETTE.red, bold: true },
        'Missing or unclear information that must be confirmed by the client before sign-off.',
      ],
    ],
    { fontSize: 8.4, cellPadY: 4.5 }
  );
}

function drawPartA(layout, { briefData, approval, versionLabel, hasDevPack }) {
  const s = briefData.structured || {};
  const sections = briefData.sections || {};

  // Summary strip
  const summaryStrip = s.summaryStrip || {};
  layout.drawTable(
    [
      { label: 'Budget', width: 120 },
      { label: 'Go live', width: 120 },
      { label: 'Key exclusions', width: 147 },
      { label: 'Support', width: 120 },
    ],
    [
      [
        { text: summaryStrip.budget || s.budget || sections.budget || 'To be confirmed', bold: true },
        { text: summaryStrip.goLive || s.deadline || sections.deadline || 'To be confirmed', bold: true },
        summaryStrip.keyExclusions || 'None stated',
        summaryStrip.support || s.support || sections.responsibilities || 'To be confirmed',
      ],
    ],
    { fontSize: 8.6, cellPadY: 5.5 }
  );

  drawLabelGuide(layout);

  if (hasDevPack) {
    layout.drawCallout(
      'Document Contents',
      'Part A (Client Brief): Approved scope summary, exclusions, pages/screens, design colours, budget/timeline, acceptance, open points, and client sign-off.\nPart B (Developer Pack — Team Only): Technical user stories, flows, screen specs, rules, data/API design, suggested stack, build schedule, tests, risks, and traceability.',
      {
        bg: PALETTE.blueSoft,
        border: PALETTE.blueBorder,
        titleColor: PALETTE.blue,
      }
    );
  }

  // 1. Summary, Goals & Users
  layout.drawSectionHeading('Part A — 1. Project Summary, Goals & Users');
  layout.drawParagraph(s.problemSummary || briefData.summary || 'Clarification in progress.', {
    spaceAfter: 6,
  });
  layout.drawTable(
    [
      { label: 'Area', width: 115, bold: true },
      { label: 'Confirmed Details', width: 392 },
    ],
    [
      ['Goals & Purpose', s.goals || sections.deliverables || 'To be confirmed'],
      ['Target Users', s.users || 'To be confirmed'],
    ],
    { fontSize: 8.8 }
  );

  // 2. Included Scope (Client confirmed ONLY — Suggestions strictly excluded)
  layout.drawSectionHeading(
    'Part A — 2. Included Scope (Agreed Features)',
    'Only client-confirmed items appear here. Suggested ideas are excluded until confirmed.'
  );
  const scopeItems = (s.includedScope || []).filter(
    (item) => item && item.label && item.value && item.status !== 'suggested'
  );
  if (scopeItems.length > 0) {
    layout.drawTable(
      [
        { label: '#', width: 26, align: 'center', bold: true },
        { label: 'Requirement', width: 110, bold: true },
        { label: 'Agreed Detail', width: 170 },
        { label: 'Client Quote', width: 126 },
        { label: 'Status', width: 75, align: 'center' },
      ],
      scopeItems.map((item, idx) => [
        String(idx + 1),
        item.label,
        item.value,
        item.quote ? `"${item.quote}"` : 'Developer / Q&A entry',
        { text: 'Client confirmed', color: PALETTE.green, bold: true },
      ]),
      { fontSize: 8.5 }
    );
  } else if ((briefData.confirmedChecklist || []).length > 0) {
    layout.drawBullets(briefData.confirmedChecklist);
  } else {
    layout.drawCallout(
      'Scope still being gathered',
      'No confirmed scope features have been recorded yet. Refer to Open Points below.',
      { bg: PALETTE.warnBg, border: PALETTE.warnBorder, titleColor: PALETTE.warnText }
    );
  }

  // 3. Not Included (Exclusions)
  layout.drawSectionHeading('Part A — 3. Not Included (Out of Scope)');
  const exclusions = s.notIncluded || [];
  if (exclusions.length > 0) {
    layout.drawTable(
      [
        { label: 'Excluded Item', width: 135, bold: true },
        { label: 'Scope Decision', width: 185 },
        { label: 'Client Quote', width: 117 },
        { label: 'Status', width: 70, align: 'center' },
      ],
      exclusions.map((ex) => [
        ex.label,
        ex.value,
        ex.quote ? `"${ex.quote}"` : 'Confirmed by team',
        { text: 'Not included', color: PALETTE.muted, bold: true },
      ]),
      { fontSize: 8.5 }
    );
  } else {
    layout.drawParagraph('No exclusions have been explicitly specified yet.', {
      color: PALETTE.muted,
    });
  }

  // 4. Pages or Screens
  layout.drawSectionHeading('Part A — 4. Pages or Screens');
  const pagesText = s.pagesOrScreens || sections.pages || 'To be confirmed';
  const pagesQuotes = (s.pagesQuotes || []).filter(Boolean).map((q) => `"${q}"`).join('  |  ');
  const isPagesConfirmed = pagesText && !/^to be confirmed$/i.test(pagesText.trim());
  layout.drawTable(
    [
      { label: 'Item', width: 120, bold: true },
      { label: 'Details', width: 220 },
      { label: 'Client Quote', width: 97 },
      { label: 'Status', width: 70, align: 'center' },
    ],
    [
      [
        'Pages / Screens',
        pagesText,
        pagesQuotes || '—',
        {
          text: isPagesConfirmed ? 'Client confirmed' : 'To be confirmed',
          color: isPagesConfirmed ? PALETTE.green : PALETTE.red,
          bold: true,
        },
      ],
    ],
    { fontSize: 8.6 }
  );

  // 5. Design & Colours
  layout.drawSectionHeading('Part A — 5. Design & Colour Palette');
  const designObj = s.design || {};
  const styleText = designObj.style || sections.design || 'To be confirmed';
  const coloursText = designObj.colours || 'To be confirmed';
  layout.drawTable(
    [
      { label: 'Design Aspect', width: 120, bold: true },
      { label: 'Details', width: 307 },
      { label: 'Status', width: 80, align: 'center' },
    ],
    [
      [
        'Look & Tone',
        styleText,
        {
          text: designObj.styleConfirmed ? 'Client confirmed' : 'To be confirmed',
          color: designObj.styleConfirmed ? PALETTE.green : PALETTE.red,
          bold: true,
        },
      ],
      [
        'Brand Colours',
        coloursText,
        {
          text: designObj.coloursConfirmed ? 'Client confirmed' : 'To be confirmed',
          color: designObj.coloursConfirmed ? PALETTE.green : PALETTE.red,
          bold: true,
        },
      ],
    ],
    { fontSize: 8.6 }
  );
  if (Array.isArray(designObj.palettes) && designObj.palettes.length > 0) {
    layout.drawColorSwatches(designObj.palettes, []);
  }

  // 6. Budget & Timeline + Feasibility Warning
  layout.drawSectionHeading('Part A — 6. Budget & Timeline');
  const budgetText = s.budget || sections.budget || 'To be confirmed';
  const deadlineText = s.deadline || sections.deadline || 'To be confirmed';
  const isBudgetConfirmed = !/^to be confirmed$/i.test(budgetText.trim());
  const isDeadlineConfirmed = !/^to be confirmed$/i.test(deadlineText.trim());
  layout.drawTable(
    [
      { label: 'Constraint', width: 115, bold: true },
      { label: 'Agreed Value', width: 195 },
      { label: 'Client Quote', width: 122 },
      { label: 'Status', width: 75, align: 'center' },
    ],
    [
      [
        'Budget',
        budgetText,
        s.budgetQuote ? `"${s.budgetQuote}"` : '—',
        {
          text: isBudgetConfirmed ? 'Client confirmed' : 'To be confirmed',
          color: isBudgetConfirmed ? PALETTE.green : PALETTE.red,
          bold: true,
        },
      ],
      [
        'Go-Live Timeline',
        deadlineText,
        s.deadlineQuote ? `"${s.deadlineQuote}"` : '—',
        {
          text: isDeadlineConfirmed ? 'Client confirmed' : 'To be confirmed',
          color: isDeadlineConfirmed ? PALETTE.green : PALETTE.red,
          bold: true,
        },
      ],
    ],
    { fontSize: 8.6 }
  );
  if (s.feasibilityWarning) {
    layout.drawCallout('Feasibility Check — Scope vs Budget / Timeline', s.feasibilityWarning, {
      bg: PALETTE.warnBg,
      border: PALETTE.warnBorder,
      titleColor: PALETTE.warnText,
    });
  }

  // 7. Acceptance & Support
  layout.drawSectionHeading('Part A — 7. Acceptance & Post-Launch Support');
  const acceptanceText = s.acceptance || sections.acceptance || 'To be confirmed';
  const supportText = s.support || sections.responsibilities || 'To be confirmed';
  const isAccConfirmed = !/^to be confirmed$/i.test(acceptanceText.trim());
  const isSupConfirmed = !/^to be confirmed$/i.test(supportText.trim());
  layout.drawTable(
    [
      { label: 'Area', width: 120, bold: true },
      { label: 'Agreed Process', width: 205 },
      { label: 'Client Quote', width: 107 },
      { label: 'Status', width: 75, align: 'center' },
    ],
    [
      [
        'How Work Is Accepted',
        acceptanceText,
        (s.acceptanceQuotes || [])[0] ? `"${s.acceptanceQuotes[0]}"` : '—',
        {
          text: isAccConfirmed ? 'Client confirmed' : 'To be confirmed',
          color: isAccConfirmed ? PALETTE.green : PALETTE.red,
          bold: true,
        },
      ],
      [
        'Ongoing Support',
        supportText,
        (s.supportQuotes || [])[0] ? `"${s.supportQuotes[0]}"` : '—',
        {
          text: isSupConfirmed ? 'Client confirmed' : 'To be confirmed',
          color: isSupConfirmed ? PALETTE.green : PALETTE.red,
          bold: true,
        },
      ],
    ],
    { fontSize: 8.6 }
  );

  // 8. Open Points
  layout.drawSectionHeading('Part A — 8. Open Points (Awaiting Client Confirmation)');
  const openPoints =
    Array.isArray(s.openPoints) && s.openPoints.length > 0
      ? s.openPoints
      : (briefData.openQuestions || []).map((q) => ({
          question: q,
          whyItMatters: 'Clarifies scope before build or sign-off.',
        }));

  if (openPoints.length > 0) {
    layout.drawTable(
      [
        { label: '#', width: 26, align: 'center', bold: true },
        { label: 'Open Question', width: 235 },
        { label: 'Why It Matters', width: 171 },
        { label: 'Status', width: 75, align: 'center' },
      ],
      openPoints.map((pt, idx) => [
        String(idx + 1),
        pt.question,
        pt.whyItMatters || 'Needed to finalize requirements.',
        { text: 'To be confirmed', color: PALETTE.red, bold: true },
      ]),
      { fontSize: 8.5 }
    );
  } else {
    layout.drawCallout(
      'No Open Questions',
      'All identified questions and ambiguities have been resolved or deferred.',
      { bg: PALETTE.blueSoft, border: PALETTE.blueBorder, titleColor: PALETTE.blue }
    );
  }

  // 9. Client Approval Sign-Off Box
  layout.drawSectionHeading('Part A — 9. Client Approval Sign-Off');
  const approvalBodyLines = [
    `Scope lock: Approval covers Part A of Brief ${versionLabel} only. Any scope, feature, or timeline change after approval invalidates this sign-off and creates a new version.`,
  ];
  if (approval) {
    approvalBodyLines.push(
      `Recorded decision: ${String(approval.status || 'approved').toUpperCase()} by ${approval.clientIdentifier || 'Client'} on ${formatShortDate(approval.approvedAt)} (${approval.method || 'manual'}).`
    );
    if (approval.confirmationText) {
      approvalBodyLines.push(`Client confirmation note: "${approval.confirmationText}"`);
    }
  } else {
    approvalBodyLines.push(
      'Client Name: ______________________________     Date: _______________',
      'Approval Status:  [  ] Approved as written in Part A     [  ] Changes requested (list above)',
      'Signature / Reply Confirmation: ____________________________________________________'
    );
  }
  layout.drawCallout('Approval Terms & Sign-Off', approvalBodyLines.join('\n'), {
    bg: PALETTE.blueSoft,
    border: PALETTE.blue,
    titleColor: PALETTE.blue,
    textColor: PALETTE.text,
  });
}

function drawPartB(layout, { devPack }) {
  layout.newPage();

  // Dark banner for Part B with wrapped subtitle
  const innerBannerW = PAGE.contentWidth - 28;
  const subText =
    'Contains technical architecture, user stories, rules, API/data specs, build schedule & traceability. Items marked Suggested are team recommendations, NOT client scope.';
  const subLines = computeWrappedLines(layout.doc, subText, innerBannerW, 8.4, false);
  const subLh = lineHeightFor(8.4);
  const bannerH = 34 + subLines.length * subLh + 10;
  const bannerY = layout.y;
  layout.doc
    .roundedRect(PAGE.marginLeft, bannerY, PAGE.contentWidth, bannerH, 5)
    .fill(PALETTE.navy);
  layout.drawInlineText(
    'PART B — DEVELOPER PACK (ENGINEERING & DELIVERY TEAM ONLY)',
    PAGE.marginLeft + 14,
    bannerY + 11,
    { fontSize: 10.5, bold: true, color: PALETTE.white, maxWidth: innerBannerW }
  );
  let subY = bannerY + 29;
  for (const line of subLines) {
    drawLineSegments(layout.doc, line, PAGE.marginLeft + 14, subY, 8.4, {
      color: '#CBD5E1',
      bold: false,
    });
    subY += subLh;
  }
  layout.y = bannerY + bannerH + 10;
  layout.markContentDrawn();

  const data = devPack?.data;
  if (!data || devPack.status === 'idle') {
    layout.drawCallout(
      'Developer Pack Not Generated Yet',
      'Part B has not been generated for this brief version yet. Click "Generate Developer Pack" inside the workspace Brief tab and re-download.',
      { bg: PALETTE.warnBg, border: PALETTE.warnBorder, titleColor: PALETTE.warnText }
    );
    return;
  }

  if (devPack.status === 'partial' || devPack.status === 'failed') {
    layout.drawCallout(
      'Partial Developer Pack',
      `Some Developer Pack sections could not complete (${devPack.failedBatch || 'unknown batch'}: ${devPack.error?.message || 'generation incomplete'}). Completed sections are shown below; retry remaining sections in the workspace.`,
      { bg: PALETTE.warnBg, border: PALETTE.warnBorder, titleColor: PALETTE.warnText }
    );
  }

  const included = new Set(
    Array.isArray(data.includedSections) && data.includedSections.length > 0
      ? data.includedSections
      : [
          'user_stories',
          'priorities',
          'user_flows',
          'screens',
          'business_rules',
          'data_model',
          'api_endpoints',
          'tech_stack',
          'non_functional',
          'design_guide',
          'build_plan',
          'test_checklist',
          'risks_and_open',
          'traceability',
        ]
  );

  let secNum = 0;
  const nextTitle = (label) => {
    secNum += 1;
    return `Part B — ${secNum}. ${label}`;
  };

  // 1. User Stories + Given/When/Then
  const stories = data.userStories || [];
  if (included.has('user_stories') && stories.length > 0) {
    layout.drawSectionHeading(nextTitle('User Stories & Acceptance Tests'));
    const storyRows = [];
    for (const st of stories) {
      const acLines = (st.acceptanceCriteria || [])
        .map((ac) => `Given ${ac.given} / When ${ac.when} / Then ${ac.then}`)
        .join('\n');
      storyRows.push([
        { text: `${st.id}\n(${(st.priority || 'must').toUpperCase()})`, bold: true },
        st.story,
        acLines || 'Verify confirmed outcome.',
        st.clientQuote ? `"${st.clientQuote}"` : '—',
      ]);
    }
    layout.drawTable(
      [
        { label: 'ID', width: 62, align: 'center' },
        { label: 'User Story', width: 145 },
        { label: 'Given / When / Then Tests', width: 195 },
        { label: 'Client Quote', width: 105 },
      ],
      storyRows,
      { fontSize: 8.3 }
    );
  }

  // 2. Priorities
  const pri = data.priorities || {};
  if (
    included.has('priorities') &&
    (pri.must?.length || pri.should?.length || pri.optional?.length)
  ) {
    layout.drawSectionHeading(nextTitle('Priorities (Must / Should / Optional)'));
    layout.drawTable(
      [
        { label: 'Priority Tier', width: 115, bold: true },
        { label: 'Items', width: 392 },
      ],
      [
        [
          { text: 'Must Have (Core)', color: PALETTE.green, bold: true },
          pri.must?.length ? pri.must.map((x) => `• ${x}`).join('\n') : 'None listed',
        ],
        [
          { text: 'Should Have', color: PALETTE.blue, bold: true },
          pri.should?.length ? pri.should.map((x) => `• ${x}`).join('\n') : 'None listed',
        ],
        [
          { text: 'Optional (Suggested)', color: PALETTE.orange, bold: true },
          pri.optional?.length ? pri.optional.map((x) => `• ${x}`).join('\n') : 'None listed',
        ],
      ],
      { fontSize: 8.5 }
    );
  }

  // 3. User Flows
  const flows = data.userFlows || [];
  if (included.has('user_flows') && flows.length > 0) {
    layout.drawSectionHeading(nextTitle('User Flows & Edge Cases'));
    for (const fl of flows) {
      layout.drawSubHeading(`${fl.name} — Trigger: ${fl.trigger}`, PALETTE.navy);
      layout.drawFlowSteps(fl.steps || []);
      if (fl.errorsAndEdgeCases?.length) {
        layout.drawBullets(
          fl.errorsAndEdgeCases.map((e) => `Error / edge case: ${e}`),
          { fontSize: 8.6, indent: 6 }
        );
      }
    }
  }

  // 4. Screens
  const screens = data.screens || [];
  if (included.has('screens') && screens.length > 0) {
    layout.drawSectionHeading(nextTitle('Screens / Pages Specification'));
    layout.drawTable(
      [
        { label: 'Screen', width: 82, bold: true },
        { label: 'Purpose & Content', width: 150 },
        { label: 'Actions', width: 105 },
        { label: 'Empty State', width: 85 },
        { label: 'Error State', width: 85 },
      ],
      screens.map((sc) => [
        sc.name,
        `${sc.purpose}\n${(sc.content || []).map((c) => `• ${c}`).join('\n')}`.trim(),
        (sc.actions || []).map((a) => `• ${a}`).join('\n') || '—',
        sc.emptyState || '—',
        sc.errorState || '—',
      ]),
      { fontSize: 8.2 }
    );
  }

  // 5. Business Rules
  const rules = data.businessRules || [];
  if (included.has('business_rules') && rules.length > 0) {
    layout.drawSectionHeading(nextTitle('Business Rules & Validations'));
    layout.drawTable(
      [
        { label: 'Rule', width: 175, bold: true },
        { label: 'Validation Logic', width: 212 },
        { label: 'Client Quote', width: 120 },
      ],
      rules.map((r) => [
        r.rule,
        r.validation,
        r.clientQuote ? `"${r.clientQuote}"` : '—',
      ]),
      { fontSize: 8.4 }
    );
  }

  // 6. Data Model
  const entities = data.dataModel || [];
  if (included.has('data_model') && entities.length > 0) {
    layout.drawSectionHeading(nextTitle('Data Model'));
    layout.drawTable(
      [
        { label: 'Entity', width: 95, bold: true },
        { label: 'Purpose', width: 135 },
        { label: 'Key Fields', width: 157 },
        { label: 'Relationships', width: 120 },
      ],
      entities.map((e) => [
        e.entity,
        e.purpose,
        (e.fields || []).join(', '),
        (e.relationships || []).join('; ') || '—',
      ]),
      { fontSize: 8.3 }
    );
  }

  // 7. API Endpoints
  const endpoints = data.apiEndpoints || [];
  if (included.has('api_endpoints') && endpoints.length > 0) {
    layout.drawSectionHeading(nextTitle('API Endpoints'));
    layout.drawTable(
      [
        { label: 'Endpoint', width: 120, bold: true },
        { label: 'Purpose', width: 140 },
        { label: 'Auth', width: 75 },
        { label: 'Request / Response', width: 172 },
      ],
      endpoints.map((ep) => [
        `${ep.method} ${ep.path}`,
        ep.purpose,
        ep.auth || 'Standard',
        `Req: ${ep.requestSummary || '—'}\nRes: ${ep.responseSummary || '—'}`,
      ]),
      { fontSize: 8.2 }
    );
  }

  // 8. Suggested Tech Stack
  const tech = data.techStack || [];
  if (included.has('tech_stack') && tech.length > 0) {
    layout.drawSectionHeading(
      nextTitle('Suggested Tech Stack'),
      'Recommendations only (Suggested) — confirm hosting and preferences before setup.'
    );
    layout.drawTable(
      [
        { label: 'Layer', width: 105, bold: true },
        { label: 'Suggested Choice', width: 155, color: PALETTE.orange },
        { label: 'Reasoning', width: 247 },
      ],
      tech.map((t) => [
        t.layer,
        { text: t.choice, color: PALETTE.orange, bold: true },
        t.reason,
      ]),
      { fontSize: 8.5 }
    );
  }

  // 9. Non-Functional Requirements
  const nfr = data.nonFunctional || {};
  if (included.has('non_functional')) {
    const nfrRows = [
      ['Security', (nfr.security || []).map((x) => `• ${x}`).join('\n') || 'Validate inputs & HTTPS.'],
      ['Privacy', (nfr.privacy || []).map((x) => `• ${x}`).join('\n') || 'Minimize stored personal data.'],
      ['Performance', (nfr.performance || []).map((x) => `• ${x}`).join('\n') || 'Optimize mobile load speed.'],
      ['Accessibility', (nfr.accessibility || []).map((x) => `• ${x}`).join('\n') || 'WCAG AA contrast & keyboard nav.'],
      ['Devices & Browsers', (nfr.devices || []).map((x) => `• ${x}`).join('\n') || 'Responsive desktop & mobile.'],
    ];
    layout.drawSectionHeading(nextTitle('Security, Privacy, Performance, Accessibility & Devices'));
    layout.drawTable(
      [
        { label: 'Category', width: 130, bold: true },
        { label: 'Standards & Targets', width: 377 },
      ],
      nfrRows,
      { fontSize: 8.4 }
    );
  }

  // 10. Design Guide
  const dg = data.designGuide || {};
  if (included.has('design_guide') && (dg.mood || dg.fonts?.length || dg.colors?.length)) {
    layout.drawSectionHeading(nextTitle('Developer Design Guide'));
    layout.drawTable(
      [
        { label: 'Design Token', width: 120, bold: true },
        { label: 'Specification', width: 387 },
      ],
      [
        ['Visual Direction', dg.mood || 'Clean readable interface'],
        ['Typography', (dg.fonts || []).join('; ') || 'Noto Sans / System UI'],
        ['Design Notes', (dg.notes || []).join('; ') || 'Confirm missing tokens with client'],
      ],
      { fontSize: 8.5 }
    );
    if (Array.isArray(dg.colors) && dg.colors.length > 0) {
      layout.drawColorSwatches([], dg.colors);
    }
  }

  // 11. Build Plan
  const bp = data.buildPlan || {};
  if (included.has('build_plan') && (bp.phases?.length || bp.deadlineNote)) {
    layout.drawSectionHeading(nextTitle('Build Plan & Milestones'));
    layout.drawParagraph(
      `Estimated effort: ${bp.totalEffortWeeks || 'TBD'}   |   Schedule basis: ${bp.deadlineNote || 'Relative sequencing'}`,
      { spaceAfter: 6, bold: true }
    );
    if (bp.feasibilityWarning) {
      layout.drawCallout('Schedule / Budget Feasibility Note', bp.feasibilityWarning, {
        bg: PALETTE.warnBg,
        border: PALETTE.warnBorder,
        titleColor: PALETTE.warnText,
      });
    }
    if (bp.phases?.length > 0) {
      layout.drawTable(
        [
          { label: 'Phase', width: 105, bold: true },
          { label: 'Goal & Key Tasks', width: 222 },
          { label: 'Effort', width: 70, align: 'center' },
          { label: 'Target Window', width: 110 },
        ],
        bp.phases.map((p) => [
          p.phase,
          `${p.goal}\n${(p.tasks || []).map((t) => `• ${t}`).join('\n')}`.trim(),
          p.effortDays || '—',
          p.targetWindow || '—',
        ]),
        { fontSize: 8.3 }
      );
    }
  }

  // 12. Test Checklist
  const tests = data.testChecklist || [];
  if (included.has('test_checklist') && tests.length > 0) {
    layout.drawSectionHeading(nextTitle('QA & Test Checklist'));
    layout.drawTable(
      [
        { label: 'Area', width: 115, bold: true },
        { label: 'Test Scenario', width: 196 },
        { label: 'Expected Outcome', width: 196 },
      ],
      tests.map((t) => [t.area, t.scenario, t.expected]),
      { fontSize: 8.3 }
    );
  }

  // 13. Risks, Assumptions, Dependencies, Open Questions
  const rad = data.risksAndOpen || {};
  if (included.has('risks_and_open')) {
    layout.drawSectionHeading(nextTitle('Risks, Assumptions, Dependencies & Open Questions'));
    layout.drawTable(
      [
        { label: 'Category', width: 120, bold: true },
        { label: 'Items', width: 387 },
      ],
      [
        ['Risks', (rad.risks || []).map((x) => `• ${x}`).join('\n') || 'None identified'],
        ['Assumptions', (rad.assumptions || []).map((x) => `• ${x}`).join('\n') || 'None listed'],
        ['Dependencies', (rad.dependencies || []).map((x) => `• ${x}`).join('\n') || 'None listed'],
        ['Open Questions', (rad.openQuestions || []).map((x) => `• ${x}`).join('\n') || 'All resolved'],
      ],
      { fontSize: 8.4 }
    );
  }

  // 14. Traceability Matrix
  const trace = data.traceability || [];
  if (included.has('traceability') && trace.length > 0) {
    layout.drawSectionHeading(nextTitle('Requirements Traceability Matrix'));
    layout.drawTable(
      [
        { label: 'Requirement', width: 115, bold: true },
        { label: 'Status', width: 72, align: 'center' },
        { label: 'Client Quote', width: 130 },
        { label: 'Story ID', width: 55, align: 'center' },
        { label: 'Test Summary', width: 135 },
      ],
      trace.map((row) => [
        `${row.requirementLabel} (${row.requirementKey})`,
        {
          text: row.status || 'Client confirmed',
          color: /not included/i.test(row.status || '') ? PALETTE.muted : PALETTE.green,
          bold: true,
        },
        row.clientQuote ? `"${row.clientQuote}"` : '—',
        row.storyId || '—',
        row.testSummary || '—',
      ]),
      { fontSize: 8.2 }
    );
  }
}

export async function generateBriefPdfBuffer(
  ownerId,
  projectId,
  versionQuery,
  { part = 'client' } = {}
) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const project = await Project.findOne({ _id: projectId, owner: ownerId }).lean();
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const latestBrief = await BriefVersion.findOne({ project: projectId })
    .sort({ version: -1 })
    .lean();

  let targetBrief = null;
  let explicitVersionRequested = false;

  if (versionQuery !== undefined && versionQuery !== null && versionQuery !== '') {
    explicitVersionRequested = true;
    const versionNum = Number(versionQuery);
    if (!Number.isInteger(versionNum) || versionNum < 1) {
      throw new AppError(400, 'INVALID_VERSION', 'Invalid brief version number');
    }
    targetBrief = await BriefVersion.findOne({
      project: projectId,
      version: versionNum,
    }).lean();
    if (!targetBrief) {
      throw new AppError(
        404,
        'BRIEF_VERSION_NOT_FOUND',
        `Brief version v${versionNum} not found`
      );
    }
  } else {
    targetBrief = latestBrief;
  }

  const reqs = await Requirement.find({ project: projectId }).lean();
  const liveSnapshot = buildBriefSnapshot(
    project,
    reqs,
    project.pendingQuestions || []
  );

  const latestReqTs = reqs.reduce(
    (max, r) => Math.max(max, new Date(r.updatedAt || 0).getTime()),
    0
  );
  const targetTs = targetBrief ? new Date(targetBrief.createdAt || 0).getTime() : 0;
  const openQuestionsChanged =
    Boolean(targetBrief) &&
    JSON.stringify(liveSnapshot.openQuestions || []) !==
      JSON.stringify(targetBrief.openQuestions || []);
  const liveChangedAfterTarget =
    Boolean(targetBrief) && (latestReqTs > targetTs + 2000 || openQuestionsChanged);

  const isOlderThanLatestVersion =
    Boolean(explicitVersionRequested && targetBrief && latestBrief && targetBrief.version < latestBrief.version);

  const devPackChangedAfterGeneration =
    part === 'full' &&
    Boolean(targetBrief?.developerPack?.generatedAt) &&
    latestReqTs > new Date(targetBrief.developerPack.generatedAt).getTime() + 2000;

  let outOfDateWarning = '';
  if (isOlderThanLatestVersion) {
    outOfDateWarning = `Out of date: This PDF renders Brief v${targetBrief.version}, while the latest saved brief is v${latestBrief.version}. Switch to v${latestBrief.version} for current scope.`;
  } else if (explicitVersionRequested && liveChangedAfterTarget) {
    outOfDateWarning = targetBrief?.approved
      ? `Out of date: Project requirements or open questions were modified after v${targetBrief.version} was approved. Approval applies strictly to v${targetBrief.version}; review latest updates and issue a new brief version.`
      : `Out of date: Checklist items or open questions changed after saved Brief v${targetBrief.version}. Showing the latest live project data below.`;
  } else if (devPackChangedAfterGeneration) {
    outOfDateWarning = `Developer Pack may be out of date: Requirements changed after the Developer Pack on v${targetBrief.version} was generated. Re-run Generate Developer Pack to refresh Part B.`;
  }

  // Decide rendered Part A payload:
  // - Historical older version or pinned approved version preserves its exact Part A snapshot (with answered questions filtered cleanly).
  // - Latest or unpinned download ALWAYS uses latest live data (keeping any manual developer title/summary edits if targetBrief wasn't stale).
  let briefData;
  if (isOlderThanLatestVersion || (explicitVersionRequested && targetBrief?.approved)) {
    const structured = targetBrief.structured || liveSnapshot.structured;
    const liveOpenPoints = liveSnapshot.structured?.openPoints || [];
    // Never keep already-answered questions open even on historical rendering
    const filteredOpen = (structured.openPoints || []).filter((op) =>
      liveOpenPoints.some((lp) => lp.targetItemId === op.targetItemId)
    );
    briefData = {
      ...targetBrief,
      structured: {
        ...structured,
        openPoints: liveOpenPoints.length === 0 ? [] : filteredOpen,
      },
    };
  } else if (
    targetBrief &&
    targetBrief.createdBy === 'developer' &&
    !liveChangedAfterTarget
  ) {
    briefData = {
      ...liveSnapshot,
      ...targetBrief,
      structured: targetBrief.structured || liveSnapshot.structured,
    };
  } else {
    briefData = liveSnapshot;
  }

  const versionNum = targetBrief ? targetBrief.version : 1;
  const versionLabel = targetBrief ? `v${targetBrief.version}` : 'Draft';

  const approval = targetBrief
    ? await Approval.findOne({
        project: projectId,
        version: versionNum,
      })
        .sort({ approvedAt: -1 })
        .lean()
    : null;

  const statusLabel = approval
    ? approval.status === 'approved'
      ? approval.active
        ? 'Approved by Client'
        : 'Superseded'
      : 'Changes Requested'
    : 'Awaiting Client Approval';

  const devPack =
    part === 'full'
      ? targetBrief?.developerPack || latestBrief?.developerPack || null
      : null;

  const doc = new PDFDocument({
    size: 'A4',
    margins: {
      top: PAGE.marginTop,
      bottom: PAGE.marginBottom,
      left: PAGE.marginLeft,
      right: PAGE.marginRight,
    },
    bufferPages: true,
    info: {
      Title: `${sanitizePdfText(briefData.title || project.title)} (${versionLabel})`,
      Author: 'BriefReady',
      Subject:
        part === 'full'
          ? 'Client Brief (Part A) and Developer Pack (Part B)'
          : 'Client Project Brief (Part A)',
    },
  });

  registerNotoFonts(doc);

  const chunks = [];
  const resultPromise = new Promise((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const layout = new PdfLayout(doc, {
    projectTitle: briefData.title || project.title,
    versionLabel,
    subtitle: part === 'full' ? 'Client Brief & Developer Pack' : 'Client Brief',
  });

  drawCoverBlock(layout, {
    title: briefData.title || project.title,
    projectName: project.title,
    clientName: project.clientName,
    versionLabel,
    dateLabel: formatShortDate(targetBrief?.updatedAt || new Date()),
    statusLabel,
    part,
  });

  if (outOfDateWarning) {
    layout.drawCallout('Version Out of Date Warning', outOfDateWarning, {
      bg: PALETTE.alertBg,
      border: PALETTE.alertBorder,
      titleColor: PALETTE.alertText,
      textColor: PALETTE.alertText,
    });
  }

  drawPartA(layout, {
    briefData,
    approval,
    versionLabel,
    hasDevPack: part === 'full',
  });

  if (part === 'full') {
    drawPartB(layout, { devPack });
  }

  layout.finalizeFooters();
  doc.end();

  return resultPromise;
}

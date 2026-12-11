import fs from 'node:fs';
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import { BriefVersion } from '../models/BriefVersion.mjs';
import { Approval } from '../models/Approval.mjs';
import { Project } from '../models/Project.mjs';
import { AppError } from '../utils/AppError.mjs';

const WINDOWS_UNICODE_FONT = 'C:/Windows/Fonts/Nirmala.ttc';

function configureFonts(doc) {
  if (fs.existsSync(WINDOWS_UNICODE_FONT)) {
    try {
      doc.registerFont('BodyFont', WINDOWS_UNICODE_FONT, 'NirmalaUI');
      doc.registerFont('BoldFont', WINDOWS_UNICODE_FONT, 'NirmalaUI-Bold');
      return { body: 'BodyFont', bold: 'BoldFont' };
    } catch {
      // fallback to standard PDF fonts
    }
  }
  return { body: 'Helvetica', bold: 'Helvetica-Bold' };
}

const SECTION_LABELS = [
  ['scope', 'Scope'],
  ['deliverables', 'Deliverables'],
  ['pages', 'Pages & Screens'],
  ['design', 'Design & Style'],
  ['content', 'Content & Asset Ownership'],
  ['budget', 'Budget'],
  ['deadline', 'Deadline & Timeline'],
  ['constraints', 'Technical & Scope Constraints'],
  ['responsibilities', 'Team Responsibilities'],
  ['acceptance', 'Acceptance Criteria'],
];

function ensureSpace(doc, minHeight = 70) {
  const bottomLimit = doc.page.height - doc.page.margins.bottom - 30;
  if (doc.y + minHeight > bottomLimit) {
    doc.addPage();
  }
}

export async function generateBriefPdfBuffer(ownerId, projectId, versionQuery) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId }).lean();
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  let brief;
  if (versionQuery !== undefined && versionQuery !== null && versionQuery !== '') {
    const parsedVersion = Number(versionQuery);
    if (!Number.isInteger(parsedVersion) || parsedVersion < 1) {
      throw new AppError(400, 'VALIDATION_ERROR', 'version must be a positive integer');
    }
    brief = await BriefVersion.findOne({
      project: projectId,
      version: parsedVersion,
    }).lean();
  } else {
    brief = await BriefVersion.findOne({ project: projectId })
      .sort({ version: -1 })
      .lean();
  }

  if (!brief) {
    throw new AppError(
      404,
      'BRIEF_VERSION_NOT_FOUND',
      'Brief version not found'
    );
  }

  const approval = await Approval.findOne({
    project: projectId,
    version: brief.version,
  })
    .sort({ approvedAt: -1 })
    .lean();

  const statusText = brief.approved ? 'Approved' : 'Draft';
  const dateText = new Date(brief.updatedAt || brief.createdAt || Date.now())
    .toISOString()
    .slice(0, 10);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 50, bottom: 55, left: 50, right: 50 },
      bufferPages: true,
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fonts = configureFonts(doc);
    const contentWidth =
      doc.page.width - doc.page.margins.left - doc.page.margins.right;

    // Header
    doc
      .font(fonts.bold)
      .fontSize(10)
      .fillColor('#1D4ED8')
      .text('BRIEFREADY — PROJECT BRIEF', { width: contentWidth });
    doc.moveDown(0.3);

    doc
      .font(fonts.bold)
      .fontSize(20)
      .fillColor('#16181D')
      .text(brief.title || project.title, { width: contentWidth });
    doc.moveDown(0.3);

    doc
      .font(fonts.body)
      .fontSize(10)
      .fillColor('#4B5563')
      .text(
        `Project: ${project.title}  |  Client: ${project.clientName}  |  Version: v${brief.version}  |  Date: ${dateText}  |  Status: ${statusText}`,
        { width: contentWidth }
      );

    doc.moveDown(0.6);
    doc
      .moveTo(doc.page.margins.left, doc.y)
      .lineTo(doc.page.width - doc.page.margins.right, doc.y)
      .strokeColor('#D1D5DB')
      .stroke();
    doc.moveDown(0.8);

    // Summary
    if (brief.summary) {
      doc
        .font(fonts.bold)
        .fontSize(12)
        .fillColor('#16181D')
        .text('Summary', { width: contentWidth });
      doc.moveDown(0.2);
      doc
        .font(fonts.body)
        .fontSize(10.5)
        .fillColor('#1F2937')
        .text(brief.summary, { width: contentWidth, lineGap: 2 });
      doc.moveDown(0.8);
    }

    // All brief sections
    doc
      .font(fonts.bold)
      .fontSize(12)
      .fillColor('#16181D')
      .text('Specification Details', { width: contentWidth });
    doc.moveDown(0.4);

    const sections = brief.sections || {};
    for (const [key, label] of SECTION_LABELS) {
      const value =
        typeof sections[key] === 'string' && sections[key].trim()
          ? sections[key].trim()
          : 'To be confirmed';

      ensureSpace(doc, 48);
      doc
        .font(fonts.bold)
        .fontSize(10)
        .fillColor('#374151')
        .text(label, { width: contentWidth });
      doc
        .font(fonts.body)
        .fontSize(10)
        .fillColor('#111827')
        .text(value, { width: contentWidth, lineGap: 2 });
      doc.moveDown(0.45);
    }

    // Confirmed checklist (confirmed items only)
    ensureSpace(doc, 70);
    doc.moveDown(0.3);
    doc
      .font(fonts.bold)
      .fontSize(12)
      .fillColor('#16181D')
      .text('Confirmed Checklist', { width: contentWidth });
    doc.moveDown(0.3);

    const checklist = brief.confirmedChecklist || [];
    if (checklist.length === 0) {
      doc
        .font(fonts.body)
        .fontSize(10)
        .fillColor('#6B7280')
        .text('No confirmed items yet.', { width: contentWidth });
    } else {
      for (const item of checklist) {
        ensureSpace(doc, 26);
        doc
          .font(fonts.body)
          .fontSize(10)
          .fillColor('#111827')
          .text(`[x] ${item}`, { width: contentWidth, indent: 8, lineGap: 2 });
      }
    }

    // Open questions
    ensureSpace(doc, 70);
    doc.moveDown(0.6);
    doc
      .font(fonts.bold)
      .fontSize(12)
      .fillColor('#16181D')
      .text('Open Questions', { width: contentWidth });
    doc.moveDown(0.3);

    const questions = brief.openQuestions || [];
    if (questions.length === 0) {
      doc
        .font(fonts.body)
        .fontSize(10)
        .fillColor('#6B7280')
        .text('No open clarification questions.', { width: contentWidth });
    } else {
      questions.forEach((q, idx) => {
        ensureSpace(doc, 28);
        doc
          .font(fonts.body)
          .fontSize(10)
          .fillColor('#111827')
          .text(`${idx + 1}. ${q}`, {
            width: contentWidth,
            indent: 8,
            lineGap: 2,
          });
      });
    }

    // Approval Record
    ensureSpace(doc, 90);
    doc.moveDown(0.7);
    doc
      .font(fonts.bold)
      .fontSize(12)
      .fillColor('#16181D')
      .text('Approval Record', { width: contentWidth });
    doc.moveDown(0.3);

    if (!approval) {
      doc
        .font(fonts.body)
        .fontSize(10)
        .fillColor('#6B7280')
        .text(`Status: ${statusText} — awaiting explicit client approval.`, {
          width: contentWidth,
        });
    } else {
      const appDate = new Date(approval.approvedAt).toISOString();
      const verificationNote = approval.verified
        ? 'Verified channel confirmation'
        : 'Manual confirmation recorded by developer (not a verified signature)';
      const validityNote =
        brief.approved && approval.active
          ? 'Approved'
          : approval.status === 'changes_requested'
            ? 'Changes requested'
            : 'Superseded by a newer version';

      doc
        .font(fonts.body)
        .fontSize(10)
        .fillColor('#111827')
        .text(`Decision: ${validityNote}`, { width: contentWidth })
        .text(`Client Identifier: ${approval.clientIdentifier}`, {
          width: contentWidth,
        })
        .text(`Method: ${approval.method} (${verificationNote})`, {
          width: contentWidth,
        })
        .text(`Timestamp: ${appDate}`, { width: contentWidth });
      if (approval.confirmationText) {
        doc.text(`Confirmation Text: ${approval.confirmationText}`, {
          width: contentWidth,
          lineGap: 2,
        });
      }
    }

    // Add page numbers to every page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const footerY = doc.page.height - doc.page.margins.bottom + 15;
      doc
        .font(fonts.body)
        .fontSize(8.5)
        .fillColor('#6B7280')
        .text(
          `BriefReady  |  ${project.title} (v${brief.version})  |  Page ${i + 1} of ${range.count}`,
          doc.page.margins.left,
          footerY,
          { width: contentWidth, align: 'center', lineBreak: false }
        );
    }

    doc.end();
  });
}

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const FONTS_DIR = path.resolve(__dirname, '../assets/fonts');

export const PALETTE = {
  navy: '#0F1E36',
  navyLight: '#1E293B',
  blue: '#1D4ED8',
  blueSoft: '#EFF6FF',
  blueBorder: '#93C5FD',
  text: '#0F172A',
  muted: '#475569',
  subtle: '#64748B',
  border: '#CBD5E1',
  altRow: '#F8FAFC',
  white: '#FFFFFF',
  green: '#15803D',
  orange: '#C2410C',
  red: '#B91C1C',
  warnBg: '#FEF3C7',
  warnBorder: '#F59E0B',
  warnText: '#92400E',
  alertBg: '#FEE2E2',
  alertBorder: '#EF4444',
  alertText: '#991B1B',
};

export const PAGE = {
  width: 595.28,
  height: 841.89,
  marginLeft: 44,
  marginRight: 44,
  marginTop: 44,
  marginBottom: 56,
  contentWidth: 595.28 - 88,
};

const DEVA_RE = /[\u0900-\u097F\u200C\u200D]+/g;
const DEVA_COMB_RE = /^[\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962-\u0963\u0970]$/;

export function registerNotoFonts(doc) {
  const fonts = {
    sans: path.join(FONTS_DIR, 'NotoSans-Regular.ttf'),
    sansBold: path.join(FONTS_DIR, 'NotoSans-Bold.ttf'),
    deva: path.join(FONTS_DIR, 'NotoSansDevanagari-Regular.ttf'),
    devaBold: path.join(FONTS_DIR, 'NotoSansDevanagari-Bold.ttf'),
  };
  for (const fp of Object.values(fonts)) {
    if (!fs.existsSync(fp)) {
      throw new Error(`Required PDF font missing: ${fp}`);
    }
  }
  doc.registerFont('Sans', fonts.sans);
  doc.registerFont('Sans-Bold', fonts.sansBold);
  doc.registerFont('Deva', fonts.deva);
  doc.registerFont('Deva-Bold', fonts.devaBold);
}

/**
 * Normalize control characters and unsupported symbols safely so mixed English,
 * INR symbol, Hindi/Marathi Devanagari text, and punctuation render cleanly.
 */
export function sanitizePdfText(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
    .replace(/[\u{1F000}-\u{1FFFF}]/gu, '')
    .trim();
}

/**
 * Segment text into intact Devanagari and non-Devanagari script runs.
 * Keeping each Devanagari run intact preserves OpenType Indic shaping.
 */
export function splitScriptRuns(text) {
  const clean = String(text || '');
  if (!clean) return [];
  const runs = [];
  let lastIndex = 0;
  DEVA_RE.lastIndex = 0;
  let match;
  while ((match = DEVA_RE.exec(clean)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: clean.slice(lastIndex, match.index), script: 'sans' });
    }
    runs.push({ text: match[0], script: 'deva' });
    lastIndex = DEVA_RE.lastIndex;
  }
  if (lastIndex < clean.length) {
    runs.push({ text: clean.slice(lastIndex), script: 'sans' });
  }
  return runs;
}

function fontForScript(script, bold) {
  if (script === 'deva') return bold ? 'Deva-Bold' : 'Deva';
  return bold ? 'Sans-Bold' : 'Sans';
}

function measureRunWidth(doc, text, script, fontSize, bold) {
  if (!text) return 0;
  doc.font(fontForScript(script, bold)).fontSize(fontSize);
  return doc.widthOfString(text);
}

export function measureSegmentsWidth(doc, segments, fontSize, bold) {
  let total = 0;
  for (const seg of segments) {
    total += measureRunWidth(doc, seg.text, seg.script, fontSize, bold);
  }
  return total;
}

function splitLongWord(doc, word, maxWidth, fontSize, bold) {
  const chars = Array.from(word);
  // Keep Indic combining marks attached to their preceding base character
  const clusters = [];
  for (const ch of chars) {
    if (DEVA_COMB_RE.test(ch) && clusters.length > 0) {
      clusters[clusters.length - 1] += ch;
    } else {
      clusters.push(ch);
    }
  }
  const pieces = [];
  let acc = '';
  for (const cluster of clusters) {
    const candidate = acc + cluster;
    const width = measureSegmentsWidth(doc, splitScriptRuns(candidate), fontSize, bold);
    if (acc && width > maxWidth) {
      pieces.push(acc);
      acc = cluster;
    } else {
      acc = candidate;
    }
  }
  if (acc) pieces.push(acc);
  return pieces.length > 0 ? pieces : [word];
}

/**
 * Wrap mixed-script text explicitly within maxWidth before rendering so
 * PDFKit never triggers implicit pagination or clips table text.
 */
export function computeWrappedLines(doc, rawText, maxWidth, fontSize = 9.5, bold = false) {
  const safe = sanitizePdfText(rawText);
  if (!safe) return [[]];
  const effectiveWidth = Math.max(maxWidth, 24);
  const paragraphs = safe.split('\n');
  const lines = [];

  for (const para of paragraphs) {
    const words = para.split(/(\s+)/).filter((t) => t.length > 0);
    if (words.length === 0) {
      lines.push([]);
      continue;
    }
    let currentWords = [];
    let currentWidth = 0;

    for (const token of words) {
      const isSpace = /^\s+$/.test(token);
      if (isSpace && currentWords.length === 0) continue;

      const tokenWidth = measureSegmentsWidth(
        doc,
        splitScriptRuns(token),
        fontSize,
        bold
      );

      if (currentWords.length > 0 && currentWidth + tokenWidth > effectiveWidth && !isSpace) {
        lines.push(splitScriptRuns(currentWords.join('').trimEnd()));
        currentWords = [];
        currentWidth = 0;
      }

      if (!isSpace && tokenWidth > effectiveWidth) {
        if (currentWords.length > 0) {
          lines.push(splitScriptRuns(currentWords.join('').trimEnd()));
          currentWords = [];
          currentWidth = 0;
        }
        const chunks = splitLongWord(doc, token, effectiveWidth, fontSize, bold);
        for (let i = 0; i < chunks.length; i += 1) {
          if (i < chunks.length - 1) {
            lines.push(splitScriptRuns(chunks[i]));
          } else {
            currentWords = [chunks[i]];
            currentWidth = measureSegmentsWidth(
              doc,
              splitScriptRuns(chunks[i]),
              fontSize,
              bold
            );
          }
        }
      } else {
        currentWords.push(token);
        currentWidth += tokenWidth;
      }
    }
    if (currentWords.length > 0) {
      const joined = currentWords.join('').trimEnd();
      if (joined || lines.length === 0) {
        lines.push(splitScriptRuns(joined));
      }
    }
  }
  return lines.length > 0 ? lines : [[]];
}

export function lineHeightFor(fontSize) {
  return Math.round(fontSize * 1.42 * 10) / 10;
}

export function drawLineSegments(
  doc,
  segments,
  x,
  y,
  fontSize,
  { color = PALETTE.text, bold = false, align = 'left', maxWidth = null } = {}
) {
  if (!segments || segments.length === 0) return;
  let drawX = x;
  if (maxWidth && align !== 'left') {
    const w = measureSegmentsWidth(doc, segments, fontSize, bold);
    if (align === 'right') drawX = x + Math.max(0, maxWidth - w);
    else if (align === 'center') drawX = x + Math.max(0, (maxWidth - w) / 2);
  }
  doc.fillColor(color);
  for (const seg of segments) {
    if (!seg.text) continue;
    const f = fontForScript(seg.script, bold);
    doc.font(f).fontSize(fontSize);
    doc.text(seg.text, drawX, y, { lineBreak: false });
    drawX += doc.widthOfString(seg.text);
  }
}

export class PdfLayout {
  constructor(doc, { projectTitle, versionLabel, subtitle = 'Client Brief' }) {
    this.doc = doc;
    this.projectTitle = sanitizePdfText(projectTitle) || 'Project Brief';
    this.versionLabel = versionLabel || 'v1';
    this.subtitle = subtitle;
    this.y = PAGE.marginTop;
    this.pageIndex = 0;
    this.pageContentCount = [0];
  }

  get usableBottom() {
    return PAGE.height - PAGE.marginBottom;
  }

  get remainingHeight() {
    return this.usableBottom - this.y;
  }

  markContentDrawn() {
    this.pageContentCount[this.pageIndex] =
      (this.pageContentCount[this.pageIndex] || 0) + 1;
  }

  newPage({ onlyIfDirty = true } = {}) {
    if (onlyIfDirty && (this.pageContentCount[this.pageIndex] || 0) === 0) {
      this.y = PAGE.marginTop;
      return;
    }
    this.doc.addPage({
      size: 'A4',
      margins: {
        top: PAGE.marginTop,
        bottom: PAGE.marginBottom,
        left: PAGE.marginLeft,
        right: PAGE.marginRight,
      },
    });
    this.pageIndex += 1;
    this.pageContentCount.push(0);
    this.y = PAGE.marginTop;
  }

  ensureSpace(neededHeight) {
    if (this.y + neededHeight > this.usableBottom && (this.pageContentCount[this.pageIndex] || 0) > 0) {
      this.newPage({ onlyIfDirty: false });
      return true;
    }
    return false;
  }

  drawInlineText(text, x, y, opts = {}) {
    const fontSize = opts.fontSize || 9.5;
    const lines = computeWrappedLines(
      this.doc,
      text,
      opts.maxWidth || PAGE.contentWidth,
      fontSize,
      Boolean(opts.bold)
    );
    drawLineSegments(this.doc, lines[0] || [], x, y, fontSize, opts);
  }

  drawParagraph(text, { fontSize = 9.5, bold = false, color = PALETTE.text, indent = 0, spaceAfter = 6 } = {}) {
    const safe = sanitizePdfText(text);
    if (!safe) return;
    const x = PAGE.marginLeft + indent;
    const width = PAGE.contentWidth - indent;
    const lines = computeWrappedLines(this.doc, safe, width, fontSize, bold);
    const lh = lineHeightFor(fontSize);

    let idx = 0;
    while (idx < lines.length) {
      if (this.remainingHeight < lh) {
        this.newPage();
      }
      const chunkCount = Math.max(1, Math.min(lines.length - idx, Math.floor(this.remainingHeight / lh)));
      for (let i = 0; i < chunkCount; i += 1) {
        drawLineSegments(this.doc, lines[idx + i], x, this.y, fontSize, { color, bold });
        this.y += lh;
      }
      this.markContentDrawn();
      idx += chunkCount;
    }
    this.y += spaceAfter;
  }

  drawSectionHeading(title, subtitle = '') {
    const subLines = subtitle
      ? computeWrappedLines(this.doc, subtitle, PAGE.contentWidth, 8.8, false)
      : [];
    const headingHeight = 24 + (subLines.length > 0 ? subLines.length * lineHeightFor(8.8) + 4 : 0);
    // Reserve heading + minimum content block (~85pt) so headings are never left alone at page bottom
    this.ensureSpace(headingHeight + 85);
    this.y += 4;

    const titleLines = computeWrappedLines(this.doc, title, PAGE.contentWidth, 12.5, true);
    const tlh = lineHeightFor(12.5);
    for (const line of titleLines) {
      drawLineSegments(this.doc, line, PAGE.marginLeft, this.y, 12.5, {
        color: PALETTE.blue,
        bold: true,
      });
      this.y += tlh;
    }
    this.doc
      .moveTo(PAGE.marginLeft, this.y + 1)
      .lineTo(PAGE.marginLeft + PAGE.contentWidth, this.y + 1)
      .lineWidth(0.9)
      .strokeColor(PALETTE.blueBorder)
      .stroke();
    this.y += 6;

    if (subLines.length > 0) {
      const slh = lineHeightFor(8.8);
      for (const line of subLines) {
        drawLineSegments(this.doc, line, PAGE.marginLeft, this.y, 8.8, {
          color: PALETTE.muted,
          bold: false,
        });
        this.y += slh;
      }
      this.y += 3;
    }
    this.markContentDrawn();
  }

  drawSubHeading(title, color = PALETTE.navy) {
    const lines = computeWrappedLines(this.doc, title, PAGE.contentWidth, 10.2, true);
    const h = lines.length * lineHeightFor(10.2) + 4;
    this.ensureSpace(h + 26);
    for (const line of lines) {
      drawLineSegments(this.doc, line, PAGE.marginLeft, this.y, 10.2, {
        color,
        bold: true,
      });
      this.y += lineHeightFor(10.2);
    }
    this.y += 2;
    this.markContentDrawn();
  }

  drawCallout(title, body, { bg = PALETTE.warnBg, border = PALETTE.warnBorder, titleColor = PALETTE.warnText, textColor = PALETTE.text } = {}) {
    const innerWidth = PAGE.contentWidth - 24;
    const titleLines = title ? computeWrappedLines(this.doc, title, innerWidth, 9.8, true) : [];
    const bodyLines = body ? computeWrappedLines(this.doc, body, innerWidth, 9.2, false) : [];
    const tlh = lineHeightFor(9.8);
    const blh = lineHeightFor(9.2);
    const padY = 9;
    const totalH =
      padY * 2 +
      titleLines.length * tlh +
      (titleLines.length > 0 && bodyLines.length > 0 ? 3 : 0) +
      bodyLines.length * blh;

    if (totalH <= PAGE.height - PAGE.marginTop - PAGE.marginBottom - 10) {
      this.ensureSpace(totalH);
      const boxY = this.y;
      this.doc.save();
      this.doc
        .roundedRect(PAGE.marginLeft, boxY, PAGE.contentWidth, totalH, 4)
        .fillAndStroke(bg, border);
      this.doc
        .rect(PAGE.marginLeft, boxY, 4, totalH)
        .fill(border);
      this.doc.restore();

      let curY = boxY + padY;
      for (const line of titleLines) {
        drawLineSegments(this.doc, line, PAGE.marginLeft + 14, curY, 9.8, {
          color: titleColor,
          bold: true,
        });
        curY += tlh;
      }
      if (titleLines.length > 0 && bodyLines.length > 0) curY += 3;
      for (const line of bodyLines) {
        drawLineSegments(this.doc, line, PAGE.marginLeft + 14, curY, 9.2, {
          color: textColor,
          bold: false,
        });
        curY += blh;
      }
      this.y = boxY + totalH + 8;
      this.markContentDrawn();
    } else {
      if (title) this.drawSubHeading(title, titleColor);
      if (body) this.drawParagraph(body, { color: textColor, indent: 8 });
    }
  }

  drawBullets(items = [], { fontSize = 9.3, color = PALETTE.text, indent = 8 } = {}) {
    const lh = lineHeightFor(fontSize);
    for (const raw of items) {
      const text = sanitizePdfText(raw);
      if (!text) continue;
      const bulletX = PAGE.marginLeft + indent;
      const textX = bulletX + 12;
      const availW = PAGE.marginLeft + PAGE.contentWidth - textX;
      const lines = computeWrappedLines(this.doc, text, availW, fontSize, false);
      const needed = Math.min(lines.length * lh + 3, PAGE.height - PAGE.marginTop - PAGE.marginBottom - 20);
      this.ensureSpace(Math.min(needed, lh * 2 + 4));

      for (let i = 0; i < lines.length; i += 1) {
        if (this.remainingHeight < lh) {
          this.newPage();
        }
        if (i === 0) {
          this.drawInlineText('•', bulletX, this.y, { fontSize, color: PALETTE.blue, bold: true });
        }
        drawLineSegments(this.doc, lines[i], textX, this.y, fontSize, { color });
        this.y += lh;
      }
      this.y += 2;
      this.markContentDrawn();
    }
    this.y += 3;
  }

  /**
   * Render a crisp structured table with repeating dark header rows,
   * alternate shading, colored status text, and guaranteed zero overlapping/cut text.
   * columns: [{ label, width, align?, bold? }]
   * rows: array of arrays of cell specs: string OR { text, color?, bold? }
   */
  drawTable(columns, rows, { fontSize = 8.8, headerFontSize = 8.6, cellPadX = 7, cellPadY = 5.5 } = {}) {
    if (!rows || rows.length === 0) return;

    const totalDefined = columns.reduce((s, c) => s + c.width, 0);
    const scale = PAGE.contentWidth / totalDefined;
    const cols = columns.map((c) => ({ ...c, width: c.width * scale }));

    const hlh = lineHeightFor(headerFontSize);
    const headerLines = cols.map((c) =>
      computeWrappedLines(this.doc, c.label, c.width - cellPadX * 2, headerFontSize, true)
    );
    const maxHeadLines = Math.max(1, ...headerLines.map((l) => l.length));
    const headerH = maxHeadLines * hlh + cellPadY * 2;

    const renderHeader = () => {
      const hy = this.y;
      this.doc
        .rect(PAGE.marginLeft, hy, PAGE.contentWidth, headerH)
        .fill(PALETTE.navy);
      let cx = PAGE.marginLeft;
      for (let i = 0; i < cols.length; i += 1) {
        const col = cols[i];
        let ly = hy + cellPadY;
        for (const line of headerLines[i]) {
          drawLineSegments(this.doc, line, cx + cellPadX, ly, headerFontSize, {
            color: PALETTE.white,
            bold: true,
            align: col.align || 'left',
            maxWidth: col.width - cellPadX * 2,
          });
          ly += hlh;
        }
        cx += col.width;
      }
      this.y = hy + headerH;
      this.markContentDrawn();
    };

    const lh = lineHeightFor(fontSize);
    const maxBodySliceHeight = PAGE.height - PAGE.marginTop - PAGE.marginBottom - headerH - 12;
    const maxLinesPerSlice = Math.max(2, Math.floor((maxBodySliceHeight - cellPadY * 2) / lh));

    let headerVisibleOnCurrentPage = false;

    for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
      const row = rows[rIdx];
      const cells = cols.map((col, cIdx) => {
        const rawCell = row[cIdx];
        const cell =
          rawCell && typeof rawCell === 'object' && !Array.isArray(rawCell)
            ? rawCell
            : { text: rawCell ?? '' };
        const bold = cell.bold !== undefined ? Boolean(cell.bold) : Boolean(col.bold);
        const color = cell.color || PALETTE.text;
        const lines = computeWrappedLines(
          this.doc,
          cell.text ?? '',
          col.width - cellPadX * 2,
          fontSize,
          bold
        );
        return { ...col, color, bold, lines };
      });

      const totalRowLines = Math.max(1, ...cells.map((c) => c.lines.length));
      const rowOffsetChunks = [];
      for (let start = 0; start < totalRowLines; start += maxLinesPerSlice) {
        rowOffsetChunks.push({
          start,
          end: Math.min(totalRowLines, start + maxLinesPerSlice),
        });
      }

      for (let chunkIdx = 0; chunkIdx < rowOffsetChunks.length; chunkIdx += 1) {
        const { start, end } = rowOffsetChunks[chunkIdx];
        const sliceH = (end - start) * lh + cellPadY * 2;
        const needed = headerVisibleOnCurrentPage ? sliceH : headerH + sliceH;

        if (this.y + needed > this.usableBottom) {
          this.newPage();
          headerVisibleOnCurrentPage = false;
        }
        if (!headerVisibleOnCurrentPage) {
          renderHeader();
          headerVisibleOnCurrentPage = true;
        }

        const ry = this.y;
        const bg = rIdx % 2 === 1 ? PALETTE.altRow : PALETTE.white;
        this.doc
          .rect(PAGE.marginLeft, ry, PAGE.contentWidth, sliceH)
          .fill(bg);

        let cx = PAGE.marginLeft;
        for (const c of cells) {
          let ly = ry + cellPadY;
          for (let li = start; li < end; li += 1) {
            const segs = c.lines[li];
            if (segs && segs.length > 0) {
              drawLineSegments(this.doc, segs, cx + cellPadX, ly, fontSize, {
                color: c.color,
                bold: c.bold,
                align: c.align || 'left',
                maxWidth: c.width - cellPadX * 2,
              });
            }
            ly += lh;
          }
          cx += c.width;
        }

        this.doc
          .moveTo(PAGE.marginLeft, ry + sliceH)
          .lineTo(PAGE.marginLeft + PAGE.contentWidth, ry + sliceH)
          .lineWidth(0.4)
          .strokeColor(PALETTE.border)
          .stroke();

        this.y = ry + sliceH;
        this.markContentDrawn();
      }
    }

    this.y += 8;
  }

  drawColorSwatches(palettes = [], flatColors = []) {
    const swatches = [];
    for (const c of flatColors) {
      if (c?.hex || c?.name) {
        swatches.push({
          label: c.role ? `${c.role}: ${c.name || c.hex}` : (c.name || c.hex),
          hex: /^#[0-9a-f]{3,8}$/i.test(c.hex || '') ? c.hex : '#CBD5E1',
          hexLabel: c.hex || 'TBD',
        });
      }
    }
    for (const p of palettes) {
      const hexes = p.hexCodes || [];
      const names = p.colorNames || [];
      for (let i = 0; i < hexes.length; i += 1) {
        swatches.push({
          label: names[i] || `Color ${i + 1}`,
          hex: /^#[0-9a-f]{3,8}$/i.test(hexes[i] || '') ? hexes[i] : '#CBD5E1',
          hexLabel: hexes[i] || '',
        });
      }
    }
    if (swatches.length === 0) return;

    const cardW = 118;
    const cardH = 44;
    const gap = 10;
    const perRow = Math.max(1, Math.floor((PAGE.contentWidth + gap) / (cardW + gap)));

    for (let idx = 0; idx < swatches.length; idx += perRow) {
      this.ensureSpace(cardH + 10);
      const row = swatches.slice(idx, idx + perRow);
      const ry = this.y;
      row.forEach((sw, i) => {
        const sx = PAGE.marginLeft + i * (cardW + gap);
        this.doc
          .roundedRect(sx, ry, cardW, cardH, 4)
          .fillAndStroke(PALETTE.white, PALETTE.border);
        this.doc
          .roundedRect(sx + 6, ry + 6, 28, 32, 3)
          .fillAndStroke(sw.hex, PALETTE.border);
        this.drawInlineText(sw.label, sx + 40, ry + 8, {
          fontSize: 8.5,
          bold: true,
          maxWidth: cardW - 44,
        });
        this.drawInlineText(sw.hexLabel, sx + 40, ry + 22, {
          fontSize: 8,
          color: PALETTE.muted,
          maxWidth: cardW - 44,
        });
      });
      this.y = ry + cardH + 8;
      this.markContentDrawn();
    }
  }

  drawFlowSteps(steps = []) {
    if (!steps || steps.length === 0) return;
    const items = steps.slice(0, 6);
    const arrowW = 16;
    const cols = Math.min(items.length, 3);
    const boxW = (PAGE.contentWidth - (cols - 1) * arrowW) / cols;

    for (let rowStart = 0; rowStart < items.length; rowStart += cols) {
      const chunk = items.slice(rowStart, rowStart + cols);
      const stepLines = chunk.map((txt, idx) =>
        computeWrappedLines(
          this.doc,
          `${rowStart + idx + 1}. ${sanitizePdfText(txt)}`,
          boxW - 14,
          8.3,
          false
        )
      );
      const lh = lineHeightFor(8.3);
      const maxL = Math.max(1, ...stepLines.map((l) => l.length));
      const boxH = Math.max(32, maxL * lh + 12);

      this.ensureSpace(boxH + 10);
      const ry = this.y;

      chunk.forEach((_, i) => {
        const bx = PAGE.marginLeft + i * (boxW + arrowW);
        this.doc
          .roundedRect(bx, ry, boxW, boxH, 4)
          .fillAndStroke(PALETTE.blueSoft, PALETTE.blueBorder);

        let ly = ry + 6;
        for (const line of stepLines[i]) {
          drawLineSegments(this.doc, line, bx + 7, ly, 8.3, { color: PALETTE.text });
          ly += lh;
        }

        // Vector chevron arrow strictly between horizontally adjacent steps on this row
        if (i < chunk.length - 1) {
          const ax = bx + boxW + 4;
          const ay = ry + boxH / 2;
          this.doc
            .moveTo(ax, ay - 4)
            .lineTo(ax + 6, ay)
            .lineTo(ax, ay + 4)
            .lineWidth(1.5)
            .strokeColor(PALETTE.blue)
            .stroke();
        }
      });

      this.y = ry + boxH + 8;
      this.markContentDrawn();
    }
  }

  finalizeFooters() {
    const range = this.doc.bufferedPageRange();
    const total = range.count;
    for (let i = 0; i < total; i += 1) {
      this.doc.switchToPage(range.start + i);
      const footY = PAGE.height - 32;
      this.doc
        .moveTo(PAGE.marginLeft, footY - 8)
        .lineTo(PAGE.marginLeft + PAGE.contentWidth, footY - 8)
        .lineWidth(0.5)
        .strokeColor(PALETTE.border)
        .stroke();

      const leftText = `BriefReady — ${this.projectTitle} (${this.versionLabel})`;
      const rightText = `Page ${i + 1} of ${total}`;
      this.drawInlineText(leftText, PAGE.marginLeft, footY, {
        fontSize: 8,
        color: PALETTE.subtle,
        maxWidth: PAGE.contentWidth - 90,
      });
      this.drawInlineText(rightText, PAGE.marginLeft, footY, {
        fontSize: 8,
        color: PALETTE.subtle,
        align: 'right',
        maxWidth: PAGE.contentWidth,
      });
    }
  }
}

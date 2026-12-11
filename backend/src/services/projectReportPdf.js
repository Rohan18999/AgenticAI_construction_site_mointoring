import PDFDocument from 'pdfkit';

const PAGE_MARGIN = 48;
const CONTENT_WIDTH = 595.28 - PAGE_MARGIN * 2;
const BOTTOM_LIMIT = 841.89 - PAGE_MARGIN - 34;

const INK = '#0f172a';
const BODY = '#334155';
const MUTED = '#64748b';
const LINE = '#e2e8f0';
const BRAND = '#1f5fd6';
const SURFACE = '#f8fafc';
const GREEN = '#16a34a';
const RED = '#dc2626';
const AMBER = '#d97706';

function clean(value) {
  return String(value ?? '')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\u00b7/g, '|')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201c|\u201d/g, '"')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/\u20b9/g, 'INR ')
    .replace(/[^\x09\x0a\x0d\x20-\x7e\u00a0-\u00ff]/g, '');
}

function formatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return `${date.toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

function statusColor(status) {
  if (/^(Ready|Available|Operational|Compliant|Resolved|Low)$/i.test(status || '')) {
    return GREEN;
  }
  if (/^(Critical|Non-compliant|Failed)$/i.test(status || '')) return RED;
  if (/^(High|Medium|Pending|Stale|Provisional|P2)$/i.test(status || '')) return AMBER;
  return BODY;
}

function ensureSpace(doc, height) {
  if (doc.y + height > BOTTOM_LIMIT) doc.addPage();
}

function textBlock(doc, text, options = {}) {
  const {
    bold = false,
    size = 9,
    color = BODY,
    indent = 0,
    gap = 3,
    italic = false,
  } = options;
  const font = bold
    ? 'Helvetica-Bold'
    : italic
      ? 'Helvetica-Oblique'
      : 'Helvetica';
  const width = CONTENT_WIDTH - indent;
  const value = clean(text);
  doc.font(font).fontSize(size);
  const height = doc.heightOfString(value, { width, lineGap: 1.5 });
  ensureSpace(doc, height + 2);
  doc.fillColor(color).text(value, PAGE_MARGIN + indent, doc.y, { width, lineGap: 1.5 });
  doc.y += gap;
}

function sectionHeading(doc, title) {
  ensureSpace(doc, 42);
  doc.y += 9;
  textBlock(doc, title, { bold: true, size: 12.5, color: INK, gap: 2 });
  doc
    .moveTo(PAGE_MARGIN, doc.y)
    .lineTo(PAGE_MARGIN + CONTENT_WIDTH, doc.y)
    .lineWidth(0.8)
    .strokeColor(LINE)
    .stroke();
  doc.y += 7;
}

function bullet(doc, text) {
  textBlock(doc, `-  ${text}`, { size: 8.8, indent: 8, gap: 2 });
}

function kpiRow(doc, items) {
  const gap = 12;
  const width = (CONTENT_WIDTH - gap * 3) / 4;
  const height = 64;
  ensureSpace(doc, height + 12);
  const y = doc.y;
  items.slice(0, 4).forEach((item, index) => {
    const x = PAGE_MARGIN + index * (width + gap);
    doc
      .save()
      .roundedRect(x, y, width, height, 8)
      .fillAndStroke('#ffffff', LINE)
      .restore();
    doc
      .font('Helvetica')
      .fontSize(6.6)
      .fillColor(MUTED)
      .text(clean(item.label.toUpperCase()), x + 10, y + 9, { width: width - 20 });
    doc
      .font('Helvetica-Bold')
      .fontSize(17)
      .fillColor(item.color || INK)
      .text(clean(item.value), x + 10, y + 22, { width: width - 20 });
    if (item.hint) {
      doc
        .font('Helvetica')
        .fontSize(6.6)
        .fillColor(MUTED)
        .text(clean(item.hint), x + 10, y + 47, { width: width - 20 });
    }
  });
  doc.y = y + height + 12;
}

function renderItems(doc, items = []) {
  items.forEach((entry) => {
    ensureSpace(doc, 30);
    const label = entry.label || 'Finding';
    const value = entry.value == null || entry.value === '' ? '' : ` [${entry.value}]`;
    textBlock(doc, `${label}${value}`, {
      bold: true,
      size: 9,
      color: entry.status ? statusColor(entry.status) : INK,
      gap: 1,
    });
    if (entry.detail) {
      textBlock(doc, entry.detail, { size: 8.4, color: BODY, indent: 10, gap: 5 });
    } else {
      doc.y += 3;
    }
  });
}

function addFooters(doc, title) {
  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    const originalBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .font('Helvetica')
      .fontSize(7)
      .fillColor(MUTED)
      .text(
        clean(`Construction Risk Intelligence | ${title} | Page ${index + 1} of ${range.count}`),
        PAGE_MARGIN,
        doc.page.height - 30,
        { width: CONTENT_WIDTH, align: 'right', lineBreak: false },
      );
    doc.page.margins.bottom = originalBottom;
  }
}

function renderReport(doc, { report, site, intelligence }) {
  doc
    .font('Helvetica-Bold')
    .fontSize(8.5)
    .fillColor(BRAND)
    .text('PROJECT INTELLIGENCE REPORT', { characterSpacing: 1.2 });
  doc.y += 4;
  doc.font('Helvetica-Bold').fontSize(22).fillColor(INK).text(clean(report.title));
  doc.y += 2;
  doc
    .font('Helvetica')
    .fontSize(9.5)
    .fillColor(MUTED)
    .text(
      clean(
        `${site?.name || 'Site'} | ${site?.location || 'Location not recorded'} | ${
          report.reportType
        } report`,
      ),
    );
  doc.y += 12;

  const meta = [
    ['Report type', report.reportType],
    ['Reporting period', `${formatDate(report.periodFrom)} to ${formatDate(report.periodTo)}`],
    ['Intelligence engine', intelligence?.engineVersion || report.reportVersion],
    ['Generated', formatDate(report.generatedAt)],
    ['Generated by', report.generatedBy || 'Platform'],
  ];
  const valueWidth = CONTENT_WIDTH - 120;
  let metaY = doc.y;
  meta.forEach(([label, value]) => {
    doc
      .font('Helvetica')
      .fontSize(7)
      .fillColor(MUTED)
      .text(clean(label.toUpperCase()), PAGE_MARGIN, metaY, { width: 110 });
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(BODY)
      .text(clean(value), PAGE_MARGIN + 120, metaY, { width: valueWidth, lineGap: 1 });
    const height = Math.max(
      doc.heightOfString(clean(value), { width: valueWidth, lineGap: 1 }),
      10,
    );
    metaY += height + 3;
  });
  doc.y = metaY + 8;

  kpiRow(doc, [
    {
      label: 'Project risk',
      value:
        intelligence?.projectRiskScore == null
          ? 'Not scoreable'
          : `${intelligence.projectRiskScore}/100`,
      hint: `${intelligence?.projectRiskLevel || 'Unknown'} · ${
        intelligence?.provisional ? 'provisional' : 'evidence-based'
      }`,
      color:
        intelligence?.projectRiskLevel === 'Critical' ||
        intelligence?.projectRiskLevel === 'High'
          ? RED
          : BRAND,
    },
    {
      label: 'Open hazards',
      value: String(intelligence?.counts?.hazards?.open ?? 0),
      hint: `${intelligence?.counts?.hazards?.criticalHigh ?? 0} High/Critical`,
      color: (intelligence?.counts?.hazards?.criticalHigh ?? 0) > 0 ? RED : GREEN,
    },
    {
      label: 'Compliance',
      value:
        intelligence?.counts?.compliance?.score == null
          ? 'Not verifiable'
          : `${intelligence.counts.compliance.score}%`,
      hint: `${intelligence?.counts?.compliance?.openViolations ?? 0} open violation(s)`,
      color: (intelligence?.counts?.compliance?.openViolations ?? 0) > 0 ? RED : GREEN,
    },
    {
      label: 'Evidence completeness',
      value: `${intelligence?.dataCompleteness ?? 0}%`,
      hint: 'Share of risk weighting with data',
      color: (intelligence?.dataCompleteness ?? 0) >= 75 ? GREEN : AMBER,
    },
  ]);

  sectionHeading(doc, 'Executive summary');
  textBlock(doc, report.summary, { size: 9.5, color: BODY, gap: 5 });

  (report.sections || []).forEach((section, index) => {
    sectionHeading(doc, `${index + 1}. ${section.title}`);
    if (section.body) {
      textBlock(doc, section.body, { size: 9, color: BODY, gap: 4 });
    }
    if (section.bullets?.length) {
      section.bullets.forEach((entry) => bullet(doc, entry));
      doc.y += 2;
    }
    if (section.items?.length) {
      renderItems(doc, section.items);
    }
    if (!section.body && !section.bullets?.length && !section.items?.length) {
      textBlock(doc, 'No records in this section.', { italic: true, color: MUTED });
    }
  });

  sectionHeading(doc, 'Methodology and disclaimer');
  textBlock(
    doc,
    intelligence?.methodology?.engine ||
      'Project risk aggregates the persisted M1-M3 agent findings. Missing evidence reduces completeness and is never treated as compliant.',
    { size: 8.6, color: BODY },
  );
  textBlock(
    doc,
    intelligence?.methodology?.forecast ||
      'The forecast is a rule-based early warning, not a guarantee that an incident will occur.',
    { size: 8.6, color: BODY },
  );
}

/**
 * Render one stored project report as a self-contained PDF buffer.
 */
export function buildProjectReportPdf(data) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: PAGE_MARGIN, bottom: PAGE_MARGIN, left: PAGE_MARGIN, right: PAGE_MARGIN },
      bufferPages: true,
      info: {
        Title: data.report?.title || 'Project Intelligence Report',
        Author: 'Construction Risk Intelligence',
        Subject: 'Milestone 4 project intelligence report',
        Creator: 'Construction Risk Intelligence',
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      renderReport(doc, data);
      addFooters(doc, data.report?.title || 'Project report');
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

export default { buildProjectReportPdf };

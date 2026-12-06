import PDFDocument from 'pdfkit';

const PAGE_MARGIN = 48;
const CONTENT_WIDTH = 595.28 - PAGE_MARGIN * 2;
const BOTTOM_LIMIT = 841.89 - PAGE_MARGIN - 30;

const INK = '#0f172a';
const BODY = '#334155';
const MUTED = '#64748b';
const LINE = '#e2e8f0';
const BRAND = '#1f5fd6';
const GREEN = '#16a34a';
const RED = '#dc2626';
const AMBER = '#d97706';
const SLATE = '#475569';
const SURFACE = '#f8fafc';

/** Replace characters the built-in PDF fonts cannot encode reliably. */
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
  if (status === 'Compliant' || status === 'Resolved' || status === 'Closed') return GREEN;
  if (status === 'Non-compliant' || status === 'Open') return RED;
  if (status === 'Pending' || status === 'Under Review') return AMBER;
  return SLATE;
}

function ensureSpace(doc, height) {
  if (doc.y + height > BOTTOM_LIMIT) {
    doc.addPage();
  }
}

function textBlock(doc, text, options = {}) {
  const {
    bold = false,
    size = 9,
    color = BODY,
    indent = 0,
    gap = 3,
    align = 'left',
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
  doc
    .fillColor(color)
    .text(value, PAGE_MARGIN + indent, doc.y, { width, lineGap: 1.5, align });
  doc.y += gap;
}

function sectionHeading(doc, number, title) {
  ensureSpace(doc, 44);
  doc.y += 10;
  textBlock(doc, `${number}. ${title}`, { bold: true, size: 12.5, color: INK, gap: 2 });
  doc
    .moveTo(PAGE_MARGIN, doc.y)
    .lineTo(PAGE_MARGIN + CONTENT_WIDTH, doc.y)
    .lineWidth(0.8)
    .strokeColor(LINE)
    .stroke();
  doc.y += 7;
}

function subHeading(doc, text) {
  ensureSpace(doc, 26);
  textBlock(doc, text, { bold: true, size: 9.5, color: INK, gap: 3 });
}

function bullet(doc, text, { size = 8.8, color = BODY } = {}) {
  textBlock(doc, `-  ${text}`, { size, color, indent: 8, gap: 2 });
}

function table(doc, { columns, rows, fontSize = 8, headerSize = 7.5 }) {
  const padding = 5;
  const totalWidth = columns.reduce((sum, column) => sum + column.width, 0);

  const drawHeader = () => {
    doc.font('Helvetica-Bold').fontSize(headerSize);
    const height =
      Math.max(
        ...columns.map((column) =>
          doc.heightOfString(clean(column.label), {
            width: column.width - padding * 2,
            lineGap: 1,
          }),
        ),
      ) +
      padding * 2;
    if (doc.y + height > BOTTOM_LIMIT) {
      doc.addPage();
      return drawHeader();
    }
    const y = doc.y;
    doc.save().rect(PAGE_MARGIN, y, totalWidth, height).fill('#eef2f7').restore();
    let x = PAGE_MARGIN;
    columns.forEach((column) => {
      doc
        .font('Helvetica-Bold')
        .fontSize(headerSize)
        .fillColor('#475569')
        .text(clean(column.label), x + padding, y + padding, {
          width: column.width - padding * 2,
          lineGap: 1,
        });
      x += column.width;
    });
    doc.y = y + height;
  };

  drawHeader();

  rows.forEach((row, rowIndex) => {
    const heights = row.map((cell, index) => {
      const text = clean(typeof cell === 'object' && cell !== null ? cell.text : cell);
      const font = cell?.bold ? 'Helvetica-Bold' : 'Helvetica';
      doc.font(font).fontSize(fontSize);
      return doc.heightOfString(text, {
        width: columns[index].width - padding * 2,
        lineGap: 1,
      });
    });
    const height = Math.max(...heights) + padding * 2;
    if (doc.y + height > BOTTOM_LIMIT) {
      doc.addPage();
      drawHeader();
    }
    const y = doc.y;
    if (rowIndex % 2 === 1) {
      doc.save().rect(PAGE_MARGIN, y, totalWidth, height).fill(SURFACE).restore();
    }
    doc
      .save()
      .moveTo(PAGE_MARGIN, y + height)
      .lineTo(PAGE_MARGIN + totalWidth, y + height)
      .lineWidth(0.5)
      .strokeColor(LINE)
      .stroke()
      .restore();
    let x = PAGE_MARGIN;
    row.forEach((cell, index) => {
      const isObject = typeof cell === 'object' && cell !== null;
      const text = clean(isObject ? cell.text : cell);
      const font = isObject && cell.bold ? 'Helvetica-Bold' : 'Helvetica';
      const color = (isObject && cell.color) || INK;
      const align = (isObject && cell.align) || 'left';
      doc
        .font(font)
        .fontSize(fontSize)
        .fillColor(color)
        .text(text, x + padding, y + padding, {
          width: columns[index].width - padding * 2,
          lineGap: 1,
          align,
        });
      x += columns[index].width;
    });
    doc.y = y + height;
  });
  doc.y += 8;
}

function kpiRow(doc, items) {
  const gap = 12;
  const width = (CONTENT_WIDTH - gap * 3) / 4;
  const height = 64;
  ensureSpace(doc, height + 12);
  const y = doc.y;
  items.forEach((item, index) => {
    const x = PAGE_MARGIN + index * (width + gap);
    doc
      .save()
      .roundedRect(x, y, width, height, 8)
      .fillAndStroke('#ffffff', LINE)
      .restore();
    doc
      .font('Helvetica')
      .fontSize(7)
      .fillColor(MUTED)
      .text(clean(item.label.toUpperCase()), x + 10, y + 9, { width: width - 20 });
    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .fillColor(item.color || INK)
      .text(clean(item.value), x + 10, y + 22, { width: width - 20 });
    if (item.hint) {
      doc
        .font('Helvetica')
        .fontSize(6.8)
        .fillColor(MUTED)
        .text(clean(item.hint), x + 10, y + 47, { width: width - 20 });
    }
  });
  doc.y = y + height + 12;
}

function evidenceSummary(evidence = []) {
  const text = evidence
    .map((item) => `${item.type}: ${item.label}`)
    .join('; ');
  return text.length > 220 ? `${text.slice(0, 217)}...` : text || 'No evidence';
}

function renderReport(doc, data) {
  const {
    site,
    assessment,
    checks,
    categories,
    insurance,
    incidents,
    policy,
    policies = [],
  } = data;

  doc
    .font('Helvetica-Bold')
    .fontSize(8.5)
    .fillColor(BRAND)
    .text('COMPLIANCE & INSURANCE REPORT', { characterSpacing: 1.2 });
  doc.y += 4;
  doc.font('Helvetica-Bold').fontSize(22).fillColor(INK).text(clean(site.name));
  doc.y += 2;
  doc
    .font('Helvetica')
    .fontSize(9.5)
    .fillColor(MUTED)
    .text(clean(`${site.location || 'Location not recorded'} | Project status: ${site.status}`));
  doc.y += 12;

  const meta = [
    ['Assessment date', formatDate(assessment.assessedAt)],
    ['Rules version', assessment.rulesVersion],
    ['Evidence window', `${assessment.evidenceWindowDays} days`],
    ['Generated', formatDate(new Date())],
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
      label: 'Compliance score',
      value:
        assessment.complianceScore == null
          ? 'Not verifiable'
          : `${assessment.complianceScore}%`,
      hint: 'Verified requirements only',
      color: BRAND,
    },
    {
      label: 'Open violations',
      value: String(assessment.openViolations),
      hint: 'Corrective action outstanding',
      color: assessment.openViolations > 0 ? RED : GREEN,
    },
    {
      label: 'Insurance risk',
      value: insurance ? `${insurance.riskScore}/100` : 'Not assessed',
      hint: insurance ? `${insurance.riskLevel} exposure` : 'No assessment',
      color: insurance && insurance.riskLevel === 'High' ? RED : AMBER,
    },
    {
      label: 'Audit readiness',
      value: `${assessment.auditReadiness}%`,
      hint: 'Applicable requirements backed by evidence',
      color: GREEN,
    },
  ]);

  /* ------------------------------------------------------ executive summary */
  sectionHeading(doc, 1, 'Executive summary');
  textBlock(
    doc,
    `The Compliance Agent evaluated ${checks.length} requirements across ${
      categories.length
    } categories using evidence collected from hazards, PPE observations, incidents and the policy record. ` +
      'A requirement is only marked compliant when supporting evidence exists; missing evidence is reported as pending and reduces audit readiness rather than being treated as compliance.',
  );
  textBlock(
    doc,
    `Compliance score: ${
      assessment.complianceScore == null
        ? 'not verifiable'
        : `${assessment.complianceScore}%`
    }. Audit readiness: ${assessment.auditReadiness}%. Open violations: ${
      assessment.openViolations
    }.`,
    { bold: true, color: INK },
  );
  if (insurance) {
    textBlock(
      doc,
      `Insurance exposure is ${insurance.riskLevel.toLowerCase()} at ${insurance.riskScore}/100, with a ${insurance.claimRisk.toLowerCase()} claim-risk band. ${insurance.exposureSummary}`,
    );
  }

  table(doc, {
    columns: [
      { label: 'Claim risk', width: 120 },
      { label: 'Highest severity', width: 120 },
      { label: 'Policy status', width: 130 },
      { label: 'Policy on file', width: CONTENT_WIDTH - 370 },
    ],
    rows: [
      [
        insurance ? { text: insurance.claimRisk, color: statusColor(insurance.claimRisk) } : '-',
        insurance ? insurance.severity : '-',
        insurance ? insurance.coverage.status : 'Not assessed',
        policies.length
          ? `${policies.length} policy record(s); selected: ${
              policy?.insurer || 'insurer not recorded'
            }${policy?.policyNumber ? ` (${policy.policyNumber})` : ''}`
          : 'No policy record',
      ],
    ],
  });

  /* ------------------------------------------------------- category scores */
  sectionHeading(doc, 2, 'Compliance by category');
  table(doc, {
    columns: [
      { label: 'Category', width: 150 },
      { label: 'Score', width: 55 },
      { label: 'Compliant', width: 65 },
      { label: 'Non-compliant', width: 80 },
      { label: 'Pending', width: 60 },
      { label: 'N/A', width: CONTENT_WIDTH - 410 },
    ],
    rows: categories.map((category) => [
      { text: category.label, bold: true },
      category.score == null ? '-' : `${category.score}%`,
      String(category.compliant),
      { text: String(category.nonCompliant), color: category.nonCompliant ? RED : INK },
      { text: String(category.pending), color: category.pending ? AMBER : INK },
      String(category.notApplicable),
    ]),
  });

  /* -------------------------------------------------------- compliance checks */
  sectionHeading(doc, 3, 'Compliance checks');
  textBlock(
    doc,
    'Every requirement is listed with its regulation, status, corrective-action state and a short evidence summary. Full source identifiers are listed in section 7.',
    { size: 8.5, color: MUTED },
  );
  table(doc, {
    columns: [
      { label: 'Requirement', width: 135 },
      { label: 'Regulation', width: 120 },
      { label: 'Status', width: 70 },
      { label: 'Violation', width: 62 },
      { label: 'Evidence', width: CONTENT_WIDTH - 387 },
    ],
    rows: checks.map((check) => [
      { text: check.requirementName, bold: true },
      check.regulation,
      { text: check.status, color: statusColor(check.status) },
      { text: check.violationStatus, color: statusColor(check.violationStatus) },
      evidenceSummary(check.evidence),
    ]),
    fontSize: 7.6,
  });

  /* ------------------------------------------------------------- violations */
  sectionHeading(doc, 4, 'Violations and corrective actions');
  const violations = checks.filter((check) => check.status === 'Non-compliant');
  if (!violations.length) {
    textBlock(doc, 'No non-compliant requirement was identified in this assessment.');
  } else {
    violations.forEach((check) => {
      const blockHeight = Math.min(260, 100 + (check.evidence?.length || 0) * 14);
      ensureSpace(doc, blockHeight);
      textBlock(doc, check.requirementName, { bold: true, size: 9.5, color: INK, gap: 2 });
      textBlock(
        doc,
        `${check.status} (${check.violationStatus}) | ${check.regulation}`,
        { size: 8, color: statusColor(check.violationStatus), gap: 3 },
      );
      textBlock(doc, `Finding: ${check.finding}`, { size: 8.5 });
      textBlock(doc, `Violation: ${check.violation || 'Not recorded'}`, { size: 8.5 });
      textBlock(doc, `Recommended action: ${check.recommendation}`, {
        size: 8.5,
        color: INK,
      });
      if (check.evidence?.length) {
        textBlock(doc, 'Evidence', { bold: true, size: 8, color: MUTED, gap: 1 });
        check.evidence.forEach((item) => {
          bullet(
            doc,
            `${item.type} - ${item.label}${item.detail ? `: ${item.detail}` : ''}`,
            { size: 7.8 },
          );
        });
      }
      doc.y += 6;
      doc
        .moveTo(PAGE_MARGIN, doc.y)
        .lineTo(PAGE_MARGIN + CONTENT_WIDTH, doc.y)
        .lineWidth(0.5)
        .strokeColor(LINE)
        .stroke();
      doc.y += 8;
    });
  }

  /* --------------------------------------------------------------- insurance */
  sectionHeading(doc, 5, 'Insurance assessment');
  if (!insurance) {
    textBlock(doc, 'No insurance assessment has been generated.');
  } else {
    textBlock(
      doc,
      `Exposure score: ${insurance.riskScore}/100 (${insurance.riskLevel}). Claim risk: ${insurance.claimRisk}. Highest severity: ${insurance.severity}. Policy status: ${insurance.coverage.status}.`,
      { bold: true, color: INK },
    );
    textBlock(doc, insurance.claimRiskBasis, { size: 8.5, color: MUTED });
    table(doc, {
      columns: [
        { label: 'Factor', width: 135 },
        { label: 'Weight', width: 45 },
        { label: 'Score', width: 45 },
        { label: 'Weighted', width: 55 },
        { label: 'Detail', width: CONTENT_WIDTH - 280 },
      ],
      rows: insurance.factors.map((factor) => [
        { text: factor.label, bold: true },
        `${factor.weight}%`,
        String(factor.score),
        String(factor.weighted),
        factor.detail,
      ]),
      fontSize: 7.8,
    });

    if (policies.length) {
      subHeading(doc, 'Confirmed policies');
      table(doc, {
        columns: [
          { label: 'Insurer', width: 115 },
          { label: 'Number', width: 80 },
          { label: 'Type', width: 90 },
          { label: 'Coverage', width: 90 },
          { label: 'Valid to', width: 65 },
          { label: 'Status', width: CONTENT_WIDTH - 440 },
        ],
        rows: policies.map((item) => [
          { text: item.insurer || 'Not recorded', bold: true },
          item.policyNumber || 'Not recorded',
          item.policyType || item.policyName || 'Not recorded',
          item.coverageLimit == null
            ? 'Not recorded'
            : `${item.currency ? `${item.currency} ` : ''}${Number(
                item.coverageLimit,
              ).toLocaleString('en-US')}`,
          item.validTo ? formatDate(item.validTo).slice(0, 12) : 'Not recorded',
          item.status || 'Missing',
        ]),
        fontSize: 7.6,
      });
    }

    subHeading(doc, 'Recommendations');
    insurance.recommendations.forEach((item) => bullet(doc, item));
    textBlock(doc, insurance.methodology, { italic: true, size: 7.8, color: MUTED });
  }

  /* ---------------------------------------------------------------- incidents */
  sectionHeading(doc, 6, 'Incident register');
  if (!incidents.length) {
    textBlock(doc, 'No incident is recorded in the evidence window.');
  } else {
    table(doc, {
      columns: [
        { label: 'Date', width: 88 },
        { label: 'Type', width: 100 },
        { label: 'Severity', width: 50 },
        { label: 'Status', width: 55 },
        { label: 'Reported by', width: 75 },
        { label: 'Description', width: CONTENT_WIDTH - 368 },
      ],
      rows: incidents.map((incident) => [
        formatDate(incident.occurredAt).replace(' UTC', ''),
        { text: incident.incidentType, bold: true },
        { text: incident.severity, color: statusColor(incident.severity) },
        { text: incident.status, color: statusColor(incident.status) },
        incident.reportedBy || 'Not recorded',
        incident.description || 'Not recorded',
      ]),
      fontSize: 7.6,
    });
  }

  /* ------------------------------------------------------------- traceability */
  sectionHeading(doc, 7, 'Evidence and traceability');
  const unique = new Map();
  checks.forEach((check) => {
    (check.evidence || []).forEach((item) => {
      if (item.refId) unique.set(`${item.type}:${item.refId}`, item);
    });
  });
  (insurance?.documentation || []).forEach((item) => {
    unique.set(`${item.type}:${item.refId}`, item);
  });
  if (!unique.size) {
    textBlock(doc, 'No source records were available.');
  } else {
    textBlock(
      doc,
      'Every finding is linked to a persisted source record. Source identifiers:',
      { size: 8.5, color: MUTED },
    );
    unique.forEach((item) => {
      bullet(
        doc,
        `${item.type} - ${item.label}${item.detail ? `: ${item.detail}` : ''} [${item.refId}]`,
        { size: 7.4 },
      );
    });
  }

  /* ------------------------------------------------------------------ gaps */
  sectionHeading(doc, 8, 'Data gaps and limitations');
  const gaps = new Set([...(assessment.dataGaps || []), ...(insurance?.dataGaps || [])]);
  if (gaps.size) {
    gaps.forEach((gap) => bullet(doc, gap));
  } else {
    bullet(doc, 'No data gaps were detected in the current evidence window.');
  }
  bullet(
    doc,
    'A "Compliant" result based on the absence of a detection is a monitoring indicator, not a statutory inspection.',
  );
  bullet(
    doc,
    'The Insurance Agent is a risk-exposure model. It does not underwrite, price a premium or estimate a claim amount.',
  );
  bullet(doc, 'Policy limits are shown only when a user has recorded the real figure.');
  if (policy) {
    bullet(
      doc,
      `Policy on file: ${policy.insurer || 'insurer not recorded'}${
        policy.policyNumber ? ` (${policy.policyNumber})` : ''
      }.`,
    );
  }
}

function addFooters(doc, siteName) {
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
        clean(
          `Construction Risk Intelligence | ${siteName} | Page ${index + 1} of ${range.count}`,
        ),
        PAGE_MARGIN,
        doc.page.height - 30,
        { width: CONTENT_WIDTH, align: 'right', lineBreak: false },
      );
    doc.page.margins.bottom = originalBottom;
  }
}

/**
 * Render the compliance report as a self-contained PDF buffer.
 * Deterministic, no browser and no external rendering service.
 */
export function buildReportPdf(data) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: PAGE_MARGIN, bottom: PAGE_MARGIN, left: PAGE_MARGIN, right: PAGE_MARGIN },
      bufferPages: true,
      info: {
        Title: `Compliance & Insurance Report - ${data.site?.name || 'Site'}`,
        Author: 'Construction Risk Intelligence',
        Subject: 'Compliance and insurance assessment',
        Creator: 'Construction Risk Intelligence',
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      renderReport(doc, data);
      addFooters(doc, data.site?.name || 'Site');
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

export default { buildReportPdf };

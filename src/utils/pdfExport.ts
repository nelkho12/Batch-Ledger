import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  BatchRun,
  InventoryLot,
  RawMaterial,
  Recipe,
  WeightDisplayUnit
} from '../types';
import {
  computeRecipeMetrics,
  formatWeight,
  formatWeightNumber
} from './calculations';

export interface BatchPdfExportOptions {
  batch: BatchRun;
  recipe?: Recipe;
  materials: RawMaterial[];
  lots: InventoryLot[];
  weightUnit: WeightDisplayUnit;
  exportedBy?: string;
  maskProprietaryFormula?: boolean;
}

type AutoTableDoc = jsPDF & {
  lastAutoTable?: {
    finalY?: number;
  };
};

const PAGE_MARGIN = 14;
const BRAND_BLUE: [number, number, number] = [0, 71, 179];
const BRAND_DARK: [number, number, number] = [15, 23, 42];
const SLATE_600: [number, number, number] = [71, 85, 105];
const SLATE_500: [number, number, number] = [100, 116, 139];
const SLATE_200: [number, number, number] = [226, 232, 240];
const SLATE_50: [number, number, number] = [248, 250, 252];
const EMERALD_700: [number, number, number] = [4, 120, 87];
const EMERALD_50: [number, number, number] = [236, 253, 245];
const AMBER_700: [number, number, number] = [180, 83, 9];
const AMBER_50: [number, number, number] = [255, 251, 235];
const RED_700: [number, number, number] = [185, 28, 28];
const RED_50: [number, number, number] = [254, 242, 242];

function formatTimestamp(iso?: string): string {
  if (!iso) return '—';
  return iso.slice(0, 19).replace('T', ' ');
}

function formatShortTimestamp(iso?: string): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

function sanitizeFilenameSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'document';
}

function getStatusColors(status: string): {
  text: [number, number, number];
  fill: [number, number, number];
} {
  if (status === 'Released' || status === 'PASS' || status === 'Completed') {
    return { text: EMERALD_700, fill: EMERALD_50 };
  }
  if (status === 'Rejected' || status === 'Cancelled' || status === 'FAIL' || status === 'Deviation') {
    return { text: RED_700, fill: RED_50 };
  }
  return { text: AMBER_700, fill: AMBER_50 };
}

function getLastTableY(doc: jsPDF, fallbackY: number): number {
  const finalY = (doc as AutoTableDoc).lastAutoTable?.finalY;
  return typeof finalY === 'number' ? finalY : fallbackY;
}

function ensureVerticalSpace(doc: jsPDF, currentY: number, requiredHeight: number): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  if (currentY + requiredHeight > pageHeight - 18) {
    doc.addPage();
    return 18;
  }
  return currentY;
}

function drawSectionHeading(doc: jsPDF, title: string, y: number): number {
  const nextY = ensureVerticalSpace(doc, y, 16);
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...BRAND_DARK);
  doc.text(title, PAGE_MARGIN, nextY);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.3);
  doc.line(PAGE_MARGIN, nextY + 2, pageWidth - PAGE_MARGIN, nextY + 2);
  return nextY + 6;
}

function drawHeaderBanner(
  doc: jsPDF,
  opts: {
    kicker: string;
    title: string;
    subtitle: string;
    rightLines: { label: string; value: string }[];
    statusLabel: string;
  }
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - PAGE_MARGIN * 2;

  // Top accent rule
  doc.setFillColor(...BRAND_BLUE);
  doc.rect(0, 0, pageWidth, 4, 'F');

  // Header metadata container
  const rightBoxWidth = 64;
  const leftWidth = contentWidth - rightBoxWidth - 6;

  doc.setFont('courier', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...SLATE_500);
  doc.text(opts.kicker, PAGE_MARGIN, 13);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(...BRAND_DARK);
  const titleLines = doc.splitTextToSize(opts.title, leftWidth) as string[];
  doc.text(titleLines, PAGE_MARGIN, 20);

  const afterTitleY = 20 + (titleLines.length - 1) * 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(...SLATE_600);
  const subLines = doc.splitTextToSize(opts.subtitle, leftWidth) as string[];
  doc.text(subLines, PAGE_MARGIN, afterTitleY + 5.5);

  // Right identification card
  const rightX = pageWidth - PAGE_MARGIN - rightBoxWidth;
  const rightBoxHeight = Math.max(25, opts.rightLines.length * 5.2 + 12);
  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.35);
  doc.roundedRect(rightX, 10, rightBoxWidth, rightBoxHeight, 1.5, 1.5, 'FD');

  let ry = 15.2;
  for (const line of opts.rightLines) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_500);
    doc.text(`${line.label}:`, rightX + 3, ry);

    doc.setFont('courier', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...BRAND_DARK);
    doc.text(line.value, rightX + rightBoxWidth - 3, ry, { align: 'right' });
    ry += 5.2;
  }

  // Status badge inside right box
  const statusColors = getStatusColors(opts.statusLabel);
  doc.setFillColor(...statusColors.fill);
  doc.roundedRect(rightX + 3, ry - 1.8, rightBoxWidth - 6, 5.5, 1, 1, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...statusColors.text);
  doc.text(`STATUS: ${opts.statusLabel.toUpperCase()}`, rightX + rightBoxWidth / 2, ry + 2, {
    align: 'center'
  });

  const bottomY = Math.max(afterTitleY + 5.5 + subLines.length * 4.5, 10 + rightBoxHeight) + 3;
  doc.setDrawColor(...BRAND_BLUE);
  doc.setLineWidth(0.5);
  doc.line(PAGE_MARGIN, bottomY, pageWidth - PAGE_MARGIN, bottomY);

  return bottomY + 5;
}

function drawKeyValueGrid(
  doc: jsPDF,
  items: { label: string; value: string }[],
  columns: number,
  startY: number
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - PAGE_MARGIN * 2;
  const colWidth = contentWidth / columns;
  const rows = Math.ceil(items.length / columns);
  const rowHeight = 12;

  const y = ensureVerticalSpace(doc, startY, rows * rowHeight + 4);

  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.3);
  doc.rect(PAGE_MARGIN, y, contentWidth, rows * rowHeight, 'FD');

  items.forEach((item, idx) => {
    const r = Math.floor(idx / columns);
    const c = idx % columns;
    const cellX = PAGE_MARGIN + c * colWidth;
    const cellY = y + r * rowHeight;

    if (c > 0) {
      doc.setDrawColor(...SLATE_200);
      doc.line(cellX, cellY, cellX, cellY + rowHeight);
    }
    if (r > 0) {
      doc.setDrawColor(...SLATE_200);
      doc.line(PAGE_MARGIN, cellY, PAGE_MARGIN + contentWidth, cellY);
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...SLATE_500);
    doc.text(item.label, cellX + 2.5, cellY + 4.2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...BRAND_DARK);
    const wrapped = doc.splitTextToSize(item.value || '—', colWidth - 5) as string[];
    doc.text(wrapped.slice(0, 2), cellX + 2.5, cellY + 8.6);
  });

  return y + rows * rowHeight + 6;
}

function drawSignatureFooterBlock(
  doc: jsPDF,
  batch: BatchRun,
  exportedBy: string | undefined,
  startY: number,
  certificateNotice?: string
): number {
  const blockHeight = certificateNotice ? 44 : 34;
  let y = ensureVerticalSpace(doc, startY, blockHeight);
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - PAGE_MARGIN * 2;

  if (certificateNotice) {
    doc.setFillColor(...SLATE_50);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.3);
    doc.rect(PAGE_MARGIN, y, contentWidth, 9, 'FD');
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_600);
    const noticeLines = doc.splitTextToSize(certificateNotice, contentWidth - 6) as string[];
    doc.text(noticeLines.slice(0, 2), PAGE_MARGIN + 3, y + 4.2);
    y += 12;
  }

  const colW = contentWidth / 3;
  const boxH = 24;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.35);
  doc.rect(PAGE_MARGIN, y, contentWidth, boxH, 'FD');
  doc.line(PAGE_MARGIN + colW, y, PAGE_MARGIN + colW, y + boxH);
  doc.line(PAGE_MARGIN + colW * 2, y, PAGE_MARGIN + colW * 2, y + boxH);

  // Col 1: QA Release Officer
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...SLATE_500);
  doc.text('QA Release Officer', PAGE_MARGIN + 3, y + 4.8);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...BRAND_DARK);
  doc.text(batch.qaReleaseBy ?? 'Pending QA Review', PAGE_MARGIN + 3, y + 10.5);
  doc.setFont('courier', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...SLATE_500);
  doc.text(formatTimestamp(batch.qaReleaseAt), PAGE_MARGIN + 3, y + 16);

  // Col 2: Regulated Second Signature
  const c2X = PAGE_MARGIN + colW;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...SLATE_500);
  doc.text('Regulated Second Signature', c2X + 3, y + 4.8);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...BRAND_DARK);
  const sigText = batch.secondSignature
    ? `${batch.secondSignature.signedBy} (${batch.secondSignature.role})`
    : 'Not required / Pending';
  const sigLines = doc.splitTextToSize(sigText, colW - 6) as string[];
  doc.text(sigLines.slice(0, 2), c2X + 3, y + 10.5);
  doc.setFont('courier', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...SLATE_500);
  const sigSub = batch.secondSignature
    ? `${batch.secondSignature.reason} · ${formatShortTimestamp(batch.secondSignature.signedAt)}`
    : '—';
  const sigSubLines = doc.splitTextToSize(sigSub, colW - 6) as string[];
  doc.text(sigSubLines.slice(0, 2), c2X + 3, y + 17.5);

  // Col 3: QA Disposition Notes
  const c3X = PAGE_MARGIN + colW * 2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...SLATE_500);
  doc.text('QA Disposition Notes', c3X + 3, y + 4.8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...BRAND_DARK);
  const noteLines = doc.splitTextToSize(
    batch.qaReleaseNotes || 'Awaiting final batch release sign-off.',
    colW - 6
  ) as string[];
  doc.text(noteLines.slice(0, 3), c3X + 3, y + 10.2);

  const afterY = y + boxH + 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...SLATE_500);
  doc.text(
    `Electronic export generated ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC${
      exportedBy ? ` by ${exportedBy}` : ''
    }`,
    PAGE_MARGIN,
    afterY
  );
  return afterY + 4;
}

function applyPageFooters(doc: jsPDF, leftLabel: string): void {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.25);
    doc.line(PAGE_MARGIN, pageHeight - 12, pageWidth - PAGE_MARGIN, pageHeight - 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_500);
    doc.text(leftLabel, PAGE_MARGIN, pageHeight - 7.5);

    doc.setFont('courier', 'normal');
    doc.text(`Page ${page} of ${totalPages}`, pageWidth - PAGE_MARGIN, pageHeight - 7.5, {
      align: 'right'
    });
  }
}

export function buildBmrPdfDoc({
  batch,
  recipe,
  weightUnit,
  exportedBy,
  maskProprietaryFormula
}: BatchPdfExportOptions): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - PAGE_MARGIN * 2;
  const masked = Boolean(maskProprietaryFormula && recipe?.confidential);

  const subtitleParts = [
    masked
      ? `Confidential Master Formulation (${batch.recipeCode} · ${batch.recipeRevision})`
      : `${batch.recipeName} (${batch.recipeCode} · ${batch.recipeRevision})`
  ];
  if (batch.jobNumber) {
    subtitleParts.push(`Job ${batch.jobNumber}`);
  }
  if (batch.batchSequenceLabel) {
    subtitleParts.push(batch.batchSequenceLabel);
  }

  let y = drawHeaderBanner(doc, {
    kicker: 'BATCHLEDGER · GMP COMPLIANCE RECORD · 21 CFR PART 117 / FSMA TRACEABILITY',
    title: 'Batch Manufacturing Record (BMR)',
    subtitle: subtitleParts.join(' · '),
    rightLines: [
      { label: 'Batch ID', value: batch.batchNumber },
      { label: 'Finished Lot', value: batch.finishedLotCode },
      { label: 'Weight Unit', value: weightUnit.toUpperCase() }
    ],
    statusLabel: batch.status
  });

  const yieldText =
    batch.actualYieldKg !== undefined
      ? `${formatWeight(batch.actualYieldKg, weightUnit, 2)}${
          batch.yieldVariancePct !== undefined
            ? ` (${batch.yieldVariancePct >= 0 ? '+' : ''}${batch.yieldVariancePct.toFixed(2)}%)`
            : ''
        }`
      : 'In Progress';

  y = drawKeyValueGrid(
    doc,
    [
      { label: 'Production Date', value: batch.plannedDate },
      { label: 'Best By / Expiry Date', value: batch.expiryDate ?? 'Computed on completion' },
      { label: 'Weighing Station', value: batch.productionLine },
      { label: 'Lead Operator', value: batch.leadOperator },
      {
        label: 'Target Batch Size',
        value: formatWeight(batch.targetBatchSizeKg, weightUnit, 2)
      },
      { label: 'Actual Output Yield', value: yieldText },
      { label: 'Started At', value: formatShortTimestamp(batch.startedAt) },
      { label: 'Completed At', value: formatShortTimestamp(batch.completedAt) }
    ],
    4,
    y
  );

  // Clearance & Allergen block
  y = drawKeyValueGrid(
    doc,
    [
      {
        label: 'Allergens Declared on Label',
        value:
          batch.allergensDeclared.length > 0
            ? batch.allergensDeclared.join(', ')
            : 'None (Top-9 Allergen Free)'
      },
      {
        label: 'Pre-Op Sanitation Inspection',
        value: batch.preOpSanitationPassed ? 'PASS — Station Cleared' : 'Pending Verification'
      },
      {
        label: 'Allergen Changeover Swab',
        value: batch.allergenCleanVerified ? 'PASS — ATP/Protein Negative' : 'Pending Verification'
      }
    ],
    3,
    y
  );

  // Process exception / recalculation notice banner if present
  const processNotes: string[] = [];
  if (batch.overdosageRecalculated) {
    processNotes.push(
      `Overdosage Recalculated${batch.recalcFactor ? ` (Factor ${batch.recalcFactor.toFixed(4)}x)` : ''}`
    );
  }
  if (batch.linearResizeApplied) {
    processNotes.push('Linear Batch Resize Applied');
  }
  if (batch.checkAndAdjustNotes) {
    processNotes.push(`Check & Adjust: ${batch.checkAndAdjustNotes}`);
  }
  if (processNotes.length > 0) {
    y = ensureVerticalSpace(doc, y, 12);
    doc.setFillColor(...AMBER_50);
    doc.setDrawColor(...AMBER_700);
    doc.setLineWidth(0.25);
    const wrappedNotice = doc.splitTextToSize(processNotes.join(' · '), contentWidth - 6) as string[];
    const boxH = Math.max(8, wrappedNotice.length * 4 + 4);
    doc.rect(PAGE_MARGIN, y, contentWidth, boxH, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...AMBER_700);
    doc.text(wrappedNotice, PAGE_MARGIN + 3, y + 4.8);
    y += boxH + 5;
  }

  // Section 1: Raw Material Lot Traceability & Weigh-Out Log
  y = drawSectionHeading(doc, '1. Raw Material Lot Traceability & Weigh-Out Log', y);

  const traceRows: (string | number)[][] = [];
  let ingIdx = 1;
  for (const alloc of batch.allocations) {
    const ingLabelBase = masked ? `Proprietary Component #${ingIdx}` : alloc.materialName;
    if (alloc.lotsUsed.length === 0) {
      traceRows.push([
        masked ? 'MASKED' : alloc.sku,
        ingLabelBase,
        alloc.stage,
        'Unallocated',
        '—',
        formatWeightNumber(alloc.potencyAdjustedTargetKg ?? alloc.targetKg, weightUnit, 3),
        '—',
        'Pending'
      ]);
    } else {
      for (const lotEntry of alloc.lotsUsed) {
        const notes: string[] = [];
        if (lotEntry.preWeighed) notes.push('[PRE-WEIGHED BAG]');
        if (lotEntry.partialWeighCount && lotEntry.partialWeighCount > 1) {
          notes.push(`${lotEntry.partialWeighCount} sub-weighs`);
        }
        if (lotEntry.operatorNotes) notes.push(`Comment: ${lotEntry.operatorNotes}`);
        const ingCell = notes.length > 0 ? `${ingLabelBase}\n${notes.join(' · ')}` : ingLabelBase;

        traceRows.push([
          masked ? 'MASKED' : alloc.sku,
          ingCell,
          alloc.stage,
          lotEntry.lotCode,
          lotEntry.coaNumber,
          formatWeightNumber(lotEntry.allocatedKg, weightUnit, 3),
          lotEntry.actualWeighedKg !== undefined
            ? formatWeightNumber(lotEntry.actualWeighedKg, weightUnit, 3)
            : '—',
          lotEntry.verified ? 'Verified' : 'Pending'
        ]);
      }
    }
    ingIdx += 1;
  }

  autoTable(doc, {
    startY: y,
    margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: 18 },
    head: [
      [
        'SKU',
        'Ingredient & Operator Notes',
        'Stage',
        'Raw Lot Code',
        'COA #',
        `Target (${weightUnit})`,
        `Actual (${weightUnit})`,
        'Status'
      ]
    ],
    body:
      traceRows.length > 0
        ? traceRows
        : [['—', 'No ingredient weigh-out allocations recorded.', '—', '—', '—', '—', '—', '—']],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: 2,
      textColor: BRAND_DARK,
      lineColor: SLATE_200,
      lineWidth: 0.25,
      overflow: 'linebreak'
    },
    headStyles: {
      fillColor: SLATE_50,
      textColor: SLATE_600,
      fontStyle: 'bold',
      fontSize: 7.2
    },
    columnStyles: {
      0: { font: 'courier', cellWidth: 19 },
      1: { cellWidth: 44 },
      2: { cellWidth: 21 },
      3: { font: 'courier', cellWidth: 26 },
      4: { font: 'courier', cellWidth: 23 },
      5: { font: 'courier', halign: 'right', cellWidth: 17 },
      6: { font: 'courier', halign: 'right', cellWidth: 17 },
      7: { halign: 'center', cellWidth: 15 }
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 7) {
        const val = String(data.cell.raw ?? '');
        if (val === 'Verified') {
          data.cell.styles.textColor = EMERALD_700;
          data.cell.styles.fontStyle = 'bold';
        } else if (val === 'Pending') {
          data.cell.styles.textColor = AMBER_700;
        }
      }
    }
  });

  y = getLastTableY(doc, y) + 7;

  // Section 2: Scale Verification & Weighing Checkpoints
  y = drawSectionHeading(doc, '2. Scale Verification & Critical Control Point (CCP) Checkpoints', y);

  if (recipe) {
    y = drawKeyValueGrid(
      doc,
      [
        { label: 'Weighing Tolerance Spec', value: recipe.targetSpecs.weighingTolerance },
        { label: 'Required Scale Class', value: recipe.targetSpecs.requiredScaleClass },
        { label: 'Dosing Sequence', value: recipe.targetSpecs.dosingSequence },
        { label: 'Container Target', value: recipe.targetSpecs.containerTarget }
      ],
      4,
      y
    );
  }

  autoTable(doc, {
    startY: y,
    margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: 18 },
    head: [['Verification Checkpoint', 'Acceptance Limit', 'Actual Reading', 'Result', 'Checked By & Time']],
    body:
      batch.ccpLogs.length > 0
        ? batch.ccpLogs.map((log) => [
            log.stepName,
            log.criticalLimit,
            log.actualReading,
            log.passed ? 'PASS' : 'FAIL',
            `${log.checkedBy} · ${formatShortTimestamp(log.checkedAt)}`
          ])
        : [['No scale verification or CCP checks logged yet for this batch.', '—', '—', '—', '—']],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: 2,
      textColor: BRAND_DARK,
      lineColor: SLATE_200,
      lineWidth: 0.25
    },
    headStyles: {
      fillColor: SLATE_50,
      textColor: SLATE_600,
      fontStyle: 'bold',
      fontSize: 7.2
    },
    columnStyles: {
      0: { cellWidth: 46, fontStyle: 'bold' },
      1: { font: 'courier', cellWidth: 38 },
      2: { font: 'courier', cellWidth: 34 },
      3: { halign: 'center', cellWidth: 16, fontStyle: 'bold' },
      4: { cellWidth: 48 }
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 3) {
        const val = String(data.cell.raw ?? '');
        if (val === 'PASS') data.cell.styles.textColor = EMERALD_700;
        if (val === 'FAIL') data.cell.styles.textColor = RED_700;
      }
    }
  });

  y = getLastTableY(doc, y) + 7;

  // Optional Section: Picking & Collation Verification (when recorded)
  const hasPicking = (batch.pickingItems?.length ?? 0) > 0;
  const hasCollation = (batch.collationItems?.length ?? 0) > 0;
  if (hasPicking || hasCollation) {
    y = drawSectionHeading(doc, '3. Warehouse Picking & Stage Collation Verification', y);
    y = drawKeyValueGrid(
      doc,
      [
        { label: 'Picking Sign-Off', value: batch.pickingVerified ? 'Verified' : 'Pending' },
        { label: 'Collation Sign-Off', value: batch.collationVerified ? 'Verified' : 'Pending' },
        { label: 'Collation Vessel', value: batch.collationVessel || 'Standard Staging Tote' }
      ],
      3,
      y
    );

    if (hasCollation && batch.collationItems) {
      autoTable(doc, {
        startY: y,
        margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: 18 },
        head: [['Container', 'Material', 'Stage', 'Raw Lot', `Weighed (${weightUnit})`, 'Collated By']],
        body: batch.collationItems.map((ci, idx) => [
          ci.containerCode,
          masked ? `Component #${idx + 1}` : `${ci.materialName} (${ci.sku})`,
          ci.stage,
          ci.lotCode,
          formatWeightNumber(ci.weighedKg, weightUnit, 3),
          ci.collated
            ? `${ci.collatedBy ?? 'Verified'}${ci.collatedAt ? ` · ${formatShortTimestamp(ci.collatedAt)}` : ''}`
            : 'Pending'
        ]),
        theme: 'grid',
        styles: {
          font: 'helvetica',
          fontSize: 7.3,
          cellPadding: 1.8,
          textColor: BRAND_DARK,
          lineColor: SLATE_200,
          lineWidth: 0.25
        },
        headStyles: {
          fillColor: SLATE_50,
          textColor: SLATE_600,
          fontStyle: 'bold',
          fontSize: 7.1
        },
        columnStyles: {
          0: { font: 'courier', cellWidth: 28 },
          1: { cellWidth: 48 },
          2: { cellWidth: 24 },
          3: { font: 'courier', cellWidth: 26 },
          4: { font: 'courier', halign: 'right', cellWidth: 20 },
          5: { cellWidth: 36 }
        }
      });
      y = getLastTableY(doc, y) + 7;
    }
  }

  // Next Section: Step-by-Step Production & Batching Execution Record
  const stepSectionNum = hasPicking || hasCollation ? 4 : 3;
  y = drawSectionHeading(
    doc,
    `${stepSectionNum}. Step-by-Step Production & Batching Execution Record`,
    y
  );

  const steps = batch.stepRecords ?? [];
  autoTable(doc, {
    startY: y,
    margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: 18 },
    head: [['Step', 'Phase & Operation', 'Target Spec', 'Recorded Observation', 'Operator & Time', 'Status']],
    body:
      steps.length > 0
        ? steps.map((sr) => [
            sr.stepNumber,
            `${sr.title}\n(${sr.phase})`,
            sr.targetSpec,
            sr.notes ? `${sr.actualObservation || '—'}\nNote: ${sr.notes}` : sr.actualObservation || '—',
            sr.operator
              ? `${sr.operator}${sr.recordedAt ? `\n${formatShortTimestamp(sr.recordedAt)}` : ''}`
              : '—',
            sr.status
          ])
        : [['—', 'No process execution steps recorded.', '—', '—', '—', '—']],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.3,
      cellPadding: 1.9,
      textColor: BRAND_DARK,
      lineColor: SLATE_200,
      lineWidth: 0.25
    },
    headStyles: {
      fillColor: SLATE_50,
      textColor: SLATE_600,
      fontStyle: 'bold',
      fontSize: 7.1
    },
    columnStyles: {
      0: { font: 'courier', halign: 'center', cellWidth: 11 },
      1: { cellWidth: 42 },
      2: { font: 'courier', cellWidth: 36 },
      3: { cellWidth: 44 },
      4: { cellWidth: 31 },
      5: { halign: 'center', cellWidth: 18, fontStyle: 'bold' }
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 5) {
        const val = String(data.cell.raw ?? '');
        if (val === 'Completed') data.cell.styles.textColor = EMERALD_700;
        else if (val === 'Deviation') data.cell.styles.textColor = RED_700;
        else if (val === 'In Progress') data.cell.styles.textColor = BRAND_BLUE;
      }
    }
  });

  y = getLastTableY(doc, y) + 7;

  const signSectionNum = stepSectionNum + 1;
  y = drawSectionHeading(doc, `${signSectionNum}. Regulated Electronic Signatures & QA Disposition`, y);
  drawSignatureFooterBlock(doc, batch, exportedBy, y);

  applyPageFooters(doc, `BatchLedger GMP Electronic Record · BMR-${batch.batchNumber}`);
  return doc;
}

export function buildCoaPdfDoc({
  batch,
  recipe,
  materials,
  lots,
  weightUnit,
  exportedBy,
  maskProprietaryFormula
}: BatchPdfExportOptions): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - PAGE_MARGIN * 2;
  const masked = Boolean(maskProprietaryFormula && recipe?.confidential);
  const issueDate = new Date().toISOString().slice(0, 10);

  let y = drawHeaderBanner(doc, {
    kicker: 'BATCHLEDGER QUALITY ASSURANCE · CERTIFICATE OF ANALYSIS (COA)',
    title: 'Certificate of Analysis',
    subtitle: masked
      ? `Confidential Product Specification (${batch.recipeCode} · ${batch.recipeRevision})`
      : `${batch.recipeName} (${batch.recipeCode} · ${batch.recipeRevision})`,
    rightLines: [
      { label: 'Finished Lot', value: batch.finishedLotCode },
      { label: 'Batch Ref', value: batch.batchNumber },
      { label: 'Issue Date', value: issueDate }
    ],
    statusLabel: batch.status
  });

  // Unreleased warning notice if batch is not Released
  if (batch.status !== 'Released') {
    y = ensureVerticalSpace(doc, y, 12);
    const isRejected = batch.status === 'Rejected' || batch.status === 'Cancelled';
    const colors = isRejected
      ? { fill: RED_50, text: RED_700 }
      : { fill: AMBER_50, text: AMBER_700 };
    doc.setFillColor(...colors.fill);
    doc.setDrawColor(...colors.text);
    doc.setLineWidth(0.25);
    const msg = isRejected
      ? `NON-CONFORMANCE NOTICE: Batch status is '${batch.status}'. This finished lot is NOT approved for commercial release.`
      : `PRELIMINARY CERTIFICATE: Batch status is '${batch.status}'. Final QA Release disposition is required prior to shipment.`;
    const lines = doc.splitTextToSize(msg, contentWidth - 6) as string[];
    const h = Math.max(8, lines.length * 4 + 4);
    doc.rect(PAGE_MARGIN, y, contentWidth, h, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(...colors.text);
    doc.text(lines, PAGE_MARGIN + 3, y + 4.8);
    y += h + 5;
  }

  // Section 1: Product & Lot Identification
  y = drawSectionHeading(doc, '1. Finished Product & Lot Identification', y);
  y = drawKeyValueGrid(
    doc,
    [
      {
        label: 'Product / Formula',
        value: masked ? `${batch.recipeCode} (${batch.recipeRevision})` : `${batch.recipeName} (${batch.recipeCode})`
      },
      { label: 'Finished Lot Number', value: batch.finishedLotCode },
      { label: 'Production Batch #', value: batch.batchNumber },
      { label: 'Job / Customer Ref', value: batch.jobNumber ?? 'Standalone Production Run' },
      {
        label: 'Manufacture Date',
        value: batch.completedAt ? batch.completedAt.slice(0, 10) : batch.plannedDate
      },
      { label: 'Best By / Expiry Date', value: batch.expiryDate ?? 'Pending completion' },
      {
        label: 'Declared Allergens',
        value:
          batch.allergensDeclared.length > 0
            ? batch.allergensDeclared.join(', ')
            : 'None (Top-9 Allergen Free)'
      },
      {
        label: 'Shelf Life & Storage',
        value: recipe
          ? `${recipe.shelfLifeDays} days · ${recipe.storageInstructions}`
          : 'Per Master Specification'
      }
    ],
    4,
    y
  );

  // Section 2: Analytical, Physical & CCP Release Testing
  y = drawSectionHeading(doc, '2. Release Specifications & Critical Control Point (CCP) Results', y);

  let totalLotEntries = 0;
  let verifiedLotEntries = 0;
  for (const alloc of batch.allocations) {
    for (const lotEntry of alloc.lotsUsed) {
      totalLotEntries += 1;
      if (lotEntry.verified) verifiedLotEntries += 1;
    }
  }

  const testRows: (string | number)[][] = [
    [
      'Batch Mass Balance & Yield',
      `Target ${formatWeight(batch.targetBatchSizeKg, weightUnit, 2)}${
        recipe ? ` (Expected ${recipe.expectedYieldPct}%)` : ''
      }`,
      batch.actualYieldKg !== undefined
        ? `${formatWeight(batch.actualYieldKg, weightUnit, 2)}${
            batch.yieldVariancePct !== undefined
              ? ` (${batch.yieldVariancePct >= 0 ? '+' : ''}${batch.yieldVariancePct.toFixed(2)}% var)`
              : ''
          }`
        : 'In Progress',
      batch.actualYieldKg !== undefined ? 'PASS' : 'PENDING',
      batch.leadOperator
    ],
    [
      'Ingredient Weigh-Out & Tolerance',
      recipe ? recipe.targetSpecs.weighingTolerance : '100% lots verified within tolerance',
      `${verifiedLotEntries} / ${totalLotEntries} lot entries verified`,
      totalLotEntries > 0 && verifiedLotEntries === totalLotEntries ? 'PASS' : 'PENDING',
      batch.leadOperator
    ],
    [
      'Pre-Op Sanitation Clearance',
      'Station cleaned & visually inspected',
      batch.preOpSanitationPassed ? 'Station Cleared' : 'Pending',
      batch.preOpSanitationPassed ? 'PASS' : 'PENDING',
      batch.leadOperator
    ],
    [
      'Allergen Changeover Swab',
      'ATP / Protein Swab Negative',
      batch.allergenCleanVerified ? 'Negative / Verified' : 'Pending',
      batch.allergenCleanVerified ? 'PASS' : 'PENDING',
      batch.leadOperator
    ]
  ];

  for (const log of batch.ccpLogs) {
    testRows.push([
      `CCP: ${log.stepName}`,
      log.criticalLimit,
      log.actualReading,
      log.passed ? 'PASS' : 'FAIL',
      `${log.checkedBy} (${formatShortTimestamp(log.checkedAt)})`
    ]);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: 18 },
    head: [['Parameter / Verification Test', 'Specification / Limit', 'Observed Result', 'Disposition', 'Verified By']],
    body: testRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: 2,
      textColor: BRAND_DARK,
      lineColor: SLATE_200,
      lineWidth: 0.25
    },
    headStyles: {
      fillColor: SLATE_50,
      textColor: SLATE_600,
      fontStyle: 'bold',
      fontSize: 7.2
    },
    columnStyles: {
      0: { cellWidth: 46, fontStyle: 'bold' },
      1: { font: 'courier', cellWidth: 42 },
      2: { font: 'courier', cellWidth: 40 },
      3: { halign: 'center', cellWidth: 18, fontStyle: 'bold' },
      4: { cellWidth: 36 }
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 3) {
        const val = String(data.cell.raw ?? '');
        if (val === 'PASS') data.cell.styles.textColor = EMERALD_700;
        else if (val === 'FAIL') data.cell.styles.textColor = RED_700;
        else data.cell.styles.textColor = AMBER_700;
      }
    }
  });

  y = getLastTableY(doc, y) + 7;

  // Section 3: Constituent Raw Material Lot Provenance
  y = drawSectionHeading(doc, '3. Constituent Raw Material Lot & COA Provenance', y);
  const lotMap = new Map<string, InventoryLot>();
  for (const lot of lots) {
    lotMap.set(lot.id, lot);
  }

  const provenanceRows: (string | number)[][] = [];
  let compIdx = 1;
  for (const alloc of batch.allocations) {
    for (const lotEntry of alloc.lotsUsed) {
      const invLot = lotMap.get(lotEntry.lotId);
      provenanceRows.push([
        masked ? 'MASKED' : alloc.sku,
        masked ? `Proprietary Component #${compIdx}` : alloc.materialName,
        lotEntry.lotCode,
        lotEntry.coaNumber,
        invLot?.expiryDate ?? '—',
        lotEntry.verified ? 'Verified' : 'Pending'
      ]);
    }
    compIdx += 1;
  }

  autoTable(doc, {
    startY: y,
    margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: 18 },
    head: [['SKU', 'Component', 'Raw Lot #', 'COA #', 'Lot Expiry', 'Status']],
    body:
      provenanceRows.length > 0
        ? provenanceRows
        : [['—', 'No raw material lots allocated.', '—', '—', '—', '—']],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.4,
      cellPadding: 1.9,
      textColor: BRAND_DARK,
      lineColor: SLATE_200,
      lineWidth: 0.25
    },
    headStyles: {
      fillColor: SLATE_50,
      textColor: SLATE_600,
      fontStyle: 'bold',
      fontSize: 7.1
    },
    columnStyles: {
      0: { font: 'courier', cellWidth: 22 },
      1: { cellWidth: 58 },
      2: { font: 'courier', cellWidth: 32 },
      3: { font: 'courier', cellWidth: 28 },
      4: { font: 'courier', cellWidth: 23 },
      5: { halign: 'center', cellWidth: 19 }
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 5) {
        const val = String(data.cell.raw ?? '');
        if (val === 'Verified') {
          data.cell.styles.textColor = EMERALD_700;
          data.cell.styles.fontStyle = 'bold';
        } else {
          data.cell.styles.textColor = AMBER_700;
        }
      }
    }
  });

  y = getLastTableY(doc, y) + 7;

  // Section 4: Calculated Nutritional Profile (per 100g) when recipe is available
  let nextSectionNum = 4;
  if (recipe) {
    const metrics = computeRecipeMetrics(recipe, materials, lots, batch.targetBatchSizeKg);
    y = drawSectionHeading(doc, '4. Calculated Nutritional Composition (per 100g Theoretical)', y);
    autoTable(doc, {
      startY: y,
      margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: 18 },
      head: [['Energy (kcal)', 'Protein (g)', 'Total Fat (g)', 'Carbohydrate (g)', 'Total Sugars (g)', 'Sodium (mg)']],
      body: [
        [
          metrics.nutrition.calories.toFixed(1),
          metrics.nutrition.proteinG.toFixed(2),
          metrics.nutrition.fatG.toFixed(2),
          metrics.nutrition.carbsG.toFixed(2),
          metrics.nutrition.sugarG.toFixed(2),
          metrics.nutrition.sodiumMg.toFixed(1)
        ]
      ],
      theme: 'grid',
      styles: {
        font: 'courier',
        fontSize: 8.2,
        cellPadding: 2.4,
        halign: 'center',
        textColor: BRAND_DARK,
        lineColor: SLATE_200,
        lineWidth: 0.25
      },
      headStyles: {
        font: 'helvetica',
        fillColor: SLATE_50,
        textColor: SLATE_600,
        fontStyle: 'bold',
        fontSize: 7.2,
        halign: 'center'
      }
    });
    y = getLastTableY(doc, y) + 7;
    nextSectionNum = 5;
  }

  // Final Section: QA Release Authorization
  y = drawSectionHeading(doc, `${nextSectionNum}. Quality Assurance Release Authorization`, y);
  drawSignatureFooterBlock(
    doc,
    batch,
    exportedBy,
    y,
    'Certification Statement: This Certificate of Analysis attests that the finished lot identified above was manufactured, weighed, and inspected in accordance with documented BatchLedger GMP controls and release specifications.'
  );

  applyPageFooters(doc, `BatchLedger Quality Assurance · COA-${batch.finishedLotCode}`);
  return doc;
}

export function exportBmrPdf(options: BatchPdfExportOptions): void {
  const doc = buildBmrPdfDoc(options);
  const safeBatch = sanitizeFilenameSegment(options.batch.batchNumber);
  doc.save(`BMR-${safeBatch}.pdf`);
}

export function exportCoaPdf(options: BatchPdfExportOptions): void {
  const doc = buildCoaPdfDoc(options);
  const safeLot = sanitizeFilenameSegment(options.batch.finishedLotCode);
  doc.save(`COA-${safeLot}.pdf`);
}

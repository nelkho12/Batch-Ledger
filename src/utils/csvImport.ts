import type {
  Allergen,
  GhsHazard,
  IngredientStage,
  MaterialCategory,
  QaStatus,
  RawMaterial,
  RecipeIngredient,
  StorageRequirement,
  WeightDisplayUnit
} from '../types';
import { displayToKg } from './calculations.ts';

const VALID_ALLERGENS: Allergen[] = [
  'Wheat',
  'Milk',
  'Eggs',
  'Soy',
  'Tree Nuts',
  'Peanuts',
  'Sesame',
  'Fish',
  'Shellfish'
];

const VALID_CATEGORIES: MaterialCategory[] = [
  'Dry Goods',
  'Dairy & Fats',
  'Sweeteners',
  'Proteins',
  'Hydrocolloids & Acids',
  'Flavors & Extracts'
];

const VALID_STORAGE: StorageRequirement[] = [
  'Dry (<55% RH)',
  'Ambient (15-22°C)',
  'Refrigerated (2-4°C)',
  'Frozen (-18°C)'
];

const VALID_GHS: GhsHazard[] = [
  'None',
  'Irritant',
  'Corrosive',
  'Flammable',
  'Health Hazard'
];

export interface ParsedCsvGrid {
  headers: string[];
  rows: string[][];
}

export function parseCsvGrid(rawText: string): ParsedCsvGrid {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentCell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  if (currentCell !== '' || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((c) => c !== '')) rows.push(currentRow);
  }

  if (rows.length === 0) {
    return { headers: [], rows: [] };
  }

  const [headers, ...dataRows] = rows;
  return { headers, rows: dataRows };
}

function normalizeHeaderKey(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function findColumnIndex(headers: string[], aliases: string[]): { index: number; header: string } {
  const normalizedHeaders = headers.map((h) => normalizeHeaderKey(h));
  for (const alias of aliases) {
    const normAlias = normalizeHeaderKey(alias);
    const idx = normalizedHeaders.indexOf(normAlias);
    if (idx !== -1) {
      return { index: idx, header: headers[idx] };
    }
  }
  return { index: -1, header: '' };
}

export type CsvDateFormat = 'DMY' | 'MDY';

function formatLocalDateIso(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function isValidIsoDate(dateStr: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return false;
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(day) || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function normalizeDateIso(raw: string, dateFormat: CsvDateFormat = 'DMY'): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return isValidIsoDate(trimmed) ? trimmed : null;
  }
  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    let day: number;
    let month: number;
    if (dateFormat === 'MDY') {
      month = a;
      day = b;
    } else {
      day = a;
      month = b;
    }
    const iso = formatLocalDateIso(y, month, day);
    return isValidIsoDate(iso) ? iso : null;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const iso = formatLocalDateIso(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
    return isValidIsoDate(iso) ? iso : null;
  }
  return null;
}

function headerImpliesGrams(header: string, fallbackUnit: WeightDisplayUnit): boolean {
  const lower = header.toLowerCase();
  if (lower.includes('(g)') || lower.endsWith(' g') || lower.endsWith('_g')) return true;
  if (lower.includes('(kg)') || lower.endsWith(' kg') || lower.endsWith('_kg')) return false;
  return fallbackUnit === 'g';
}

export interface CsvParseResult {
  records: Record<string, unknown>[];
  errors: string[];
  totalRows: number;
}

export function parseMaterialsCsv(
  csvText: string,
  weightUnit: WeightDisplayUnit
): CsvParseResult {
  const { headers, rows } = parseCsvGrid(csvText);
  if (headers.length === 0 || rows.length === 0) {
    return { records: [], errors: ['CSV file has no header or data rows.'], totalRows: 0 };
  }

  const skuCol = findColumnIndex(headers, ['Material Code', 'SKU', 'Code', 'materialCode']);
  const nameCol = findColumnIndex(headers, ['Material Name', 'Name', 'Ingredient', 'Description']);
  const catCol = findColumnIndex(headers, ['Category', 'Group', 'Type']);
  const reorderCol = findColumnIndex(headers, [
    'Reorder Point (kg)',
    'Reorder Point (g)',
    'Reorder Point',
    'Reorder (kg)',
    'Reorder (g)',
    'Reorder',
    'reorderPointKg'
  ]);
  const storageCol = findColumnIndex(headers, ['Storage Requirement', 'Storage', 'storageRequirement']);
  const tolCol = findColumnIndex(headers, [
    'Default Tolerance (%)',
    'Default Tolerance',
    'Tolerance (%)',
    'Tolerance',
    'defaultTolerancePct'
  ]);
  const activeCol = findColumnIndex(headers, [
    'Active Content (%)',
    'Active Content',
    'Potency (%)',
    'Potency',
    'activeContentPct'
  ]);
  const allergenCol = findColumnIndex(headers, ['Allergens', 'Allergen']);
  const ghsCol = findColumnIndex(headers, ['GHS Hazard', 'GHS Hazards', 'GHS', 'ghsHazards']);
  const packUnitCol = findColumnIndex(headers, ['Packing Unit', 'Pack Unit', 'Container', 'packingUnit']);
  const packSizeCol = findColumnIndex(headers, [
    'Packing Size (kg)',
    'Packing Size (g)',
    'Packing Size',
    'Pack Size (kg)',
    'Pack Size (g)',
    'Pack Size',
    'Bag Weight (kg)',
    'Bag Weight (g)',
    'Bag Weight',
    'bagWeightKg'
  ]);
  const barcodeCol = findColumnIndex(headers, ['Barcode']);

  if (skuCol.index === -1 || nameCol.index === -1) {
    return {
      records: [],
      errors: ['CSV must include "Material Code" (or "SKU") and "Material Name" (or "Name") columns.'],
      totalRows: rows.length
    };
  }

  const records: Record<string, unknown>[] = [];
  const errors: string[] = [];

  rows.forEach((row, idx) => {
    const lineNum = idx + 2;
    const sku = (row[skuCol.index] ?? '').trim().toUpperCase();
    const name = (row[nameCol.index] ?? '').trim();
    if (!sku || !name) {
      errors.push(`Row ${lineNum}: Missing Material Code or Material Name.`);
      return;
    }

    const rawCat = (catCol.index !== -1 ? row[catCol.index] : '').trim();
    const matchedCat =
      VALID_CATEGORIES.find((c) => c.toLowerCase() === rawCat.toLowerCase()) ?? 'Dry Goods';

    const rawStorage = (storageCol.index !== -1 ? row[storageCol.index] : '').trim();
    const matchedStorage =
      VALID_STORAGE.find((s) => s.toLowerCase() === rawStorage.toLowerCase()) ?? 'Dry (<55% RH)';

    let reorderKg = 25;
    if (reorderCol.index !== -1 && row[reorderCol.index] !== '') {
      const val = Number(row[reorderCol.index]);
      if (Number.isFinite(val) && val >= 0) {
        reorderKg = headerImpliesGrams(reorderCol.header, weightUnit)
          ? displayToKg(val, 'g')
          : val;
      }
    }

    let tolPct = 0.5;
    if (tolCol.index !== -1 && row[tolCol.index] !== '') {
      const val = Number(String(row[tolCol.index]).replace(/[±%]/g, ''));
      if (Number.isFinite(val) && val > 0) {
        tolPct = Math.round(Math.min(25, Math.max(0.01, val)) * 100) / 100;
      }
    }

    let activePct = 100;
    if (activeCol.index !== -1 && row[activeCol.index] !== '') {
      const val = Number(String(row[activeCol.index]).replace(/%/g, ''));
      if (Number.isFinite(val) && val >= 1) {
        activePct = Math.min(100, Math.max(1, val));
      }
    }

    const rawAllergens = allergenCol.index !== -1 ? row[allergenCol.index] ?? '' : '';
    const allergens = rawAllergens
      .split(/[;|/]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => VALID_ALLERGENS.find((a) => a.toLowerCase() === item.toLowerCase()))
      .filter((a): a is Allergen => Boolean(a));

    const rawGhs = ghsCol.index !== -1 ? row[ghsCol.index] ?? '' : '';
    const ghsHazards = rawGhs
      .split(/[;|/]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => VALID_GHS.find((g) => g.toLowerCase() === item.toLowerCase()))
      .filter((g): g is GhsHazard => Boolean(g));

    const validPackingUnits = ['Bag', 'Drum', 'Pail', 'Carton', 'Box', 'Tote', 'Bulk'] as const;
    const rawPackUnit = (packUnitCol.index !== -1 ? row[packUnitCol.index] : '').trim();
    const matchedPackUnit = validPackingUnits.find(
      (u) => u.toLowerCase() === rawPackUnit.toLowerCase()
    );
    let bagWeightKg: number | undefined;
    if (packSizeCol.index !== -1 && row[packSizeCol.index] !== '') {
      const cleaned = String(row[packSizeCol.index]).replace(/[^\d.]/g, '');
      const val = Number(cleaned);
      if (Number.isFinite(val) && val > 0) {
        bagWeightKg = headerImpliesGrams(packSizeCol.header, weightUnit)
          ? displayToKg(val, 'g')
          : val;
      }
    }

    records.push({
      sku,
      name,
      category: matchedCat,
      reorderPointKg: reorderKg,
      storageRequirement: matchedStorage,
      defaultTolerancePct: tolPct,
      activeContentPct: activePct,
      packingUnit: matchedPackUnit ?? (bagWeightKg ? 'Bag' : undefined),
      bagWeightKg,
      allergens,
      ghsHazards: ghsHazards.length > 0 ? ghsHazards : ['None'],
      barcode: barcodeCol.index !== -1 && row[barcodeCol.index] ? row[barcodeCol.index].trim() : undefined
    });
  });

  return { records, errors, totalRows: rows.length };
}

export function parseLotsCsv(
  csvText: string,
  weightUnit: WeightDisplayUnit,
  dateFormat: CsvDateFormat = 'DMY'
): CsvParseResult {
  const { headers, rows } = parseCsvGrid(csvText);
  if (headers.length === 0 || rows.length === 0) {
    return { records: [], errors: ['CSV file has no header or data rows.'], totalRows: 0 };
  }

  const lotCol = findColumnIndex(headers, ['Lot Code', 'lotCode', 'Lot', 'Lot #', 'Internal Lot Code']);
  const skuCol = findColumnIndex(headers, ['Material Code', 'SKU', 'Material SKU', 'Code', 'materialId']);
  const coaCol = findColumnIndex(headers, ['COA Reference', 'COA Number', 'COA', 'COA #', 'coaNumber']);
  const statusCol = findColumnIndex(headers, ['QA Status', 'Status', 'qaStatus']);
  const qtyCol = findColumnIndex(headers, [
    'Quantity (kg)',
    'Quantity (g)',
    'Received Qty (kg)',
    'Received Qty (g)',
    'Current Qty (kg)',
    'Current Qty (g)',
    'Available (kg)',
    'Available (g)',
    'Qty (kg)',
    'Qty (g)',
    'Quantity',
    'Qty',
    'qtyInitialKg',
    'Available'
  ]);
  const receivedCol = findColumnIndex(headers, ['Received Date', 'Received', 'receivedDate']);
  const expiryCol = findColumnIndex(headers, ['Expiry Date', 'Expiry', 'Expiration Date', 'Best By', 'expiryDate']);
  const zoneCol = findColumnIndex(headers, ['Storage Zone', 'Zone', 'Location', 'storageZone']);
  const notesCol = findColumnIndex(headers, ['QA Notes', 'Notes', 'qaNotes']);

  if (lotCol.index === -1 || skuCol.index === -1 || qtyCol.index === -1 || expiryCol.index === -1) {
    return {
      records: [],
      errors: [
        'CSV must include "Lot Code", "Material Code" (or "SKU"), "Quantity" (or "Available (kg)"), and "Expiry Date" columns.'
      ],
      totalRows: rows.length
    };
  }

  const records: Record<string, unknown>[] = [];
  const errors: string[] = [];
  const now = new Date();
  const todayIso = formatLocalDateIso(now.getFullYear(), now.getMonth() + 1, now.getDate());

  rows.forEach((row, idx) => {
    const lineNum = idx + 2;
    const lotCode = (row[lotCol.index] ?? '').trim().toUpperCase();
    const sku = (row[skuCol.index] ?? '').trim().toUpperCase();
    const rawQty = Number(String(row[qtyCol.index] ?? '').replace(/,/g, ''));
    const expiryIso = normalizeDateIso(row[expiryCol.index] ?? '', dateFormat);

    if (!lotCode || !sku) {
      errors.push(`Row ${lineNum}: Missing Lot Code or Material Code.`);
      return;
    }
    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      errors.push(`Row ${lineNum} (${lotCode}): Quantity must be greater than 0.`);
      return;
    }
    if (!expiryIso) {
      errors.push(
        `Row ${lineNum} (${lotCode}): Invalid or missing Expiry Date (use YYYY-MM-DD or ${dateFormat === 'DMY' ? 'DD/MM/YYYY' : 'MM/DD/YYYY'}).`
      );
      return;
    }

    const qtyKg = headerImpliesGrams(qtyCol.header, weightUnit)
      ? displayToKg(rawQty, 'g')
      : rawQty;

    const rawStatus = (statusCol.index !== -1 ? row[statusCol.index] : '').trim().toLowerCase();
    let qaStatus: QaStatus = 'Quarantine';
    if (rawStatus === 'released') qaStatus = 'Released';
    else if (rawStatus === 'hold') qaStatus = 'Hold';

    const receivedIso =
      receivedCol.index !== -1
        ? normalizeDateIso(row[receivedCol.index] ?? '', dateFormat) ?? todayIso
        : todayIso;

    const coaNumber =
      coaCol.index !== -1 && row[coaCol.index]?.trim()
        ? row[coaCol.index].trim().toUpperCase()
        : 'N/A';

    const storageZone =
      zoneCol.index !== -1 && row[zoneCol.index]?.trim()
        ? row[zoneCol.index].trim()
        : 'Receiving Bay R-01';

    const qaNotes =
      notesCol.index !== -1 && row[notesCol.index]?.trim() ? row[notesCol.index].trim() : undefined;

    records.push({
      lotCode,
      sku,
      coaNumber,
      qaStatus,
      qtyInitialKg: Math.round(qtyKg * 1000) / 1000,
      receivedDate: receivedIso,
      expiryDate: expiryIso,
      storageZone,
      qaNotes
    });
  });

  return { records, errors, totalRows: rows.length };
}

export function parseJobOrdersCsv(
  csvText: string,
  weightUnit: WeightDisplayUnit,
  dateFormat: CsvDateFormat = 'DMY'
): CsvParseResult {
  const { headers, rows } = parseCsvGrid(csvText);
  if (headers.length === 0 || rows.length === 0) {
    return { records: [], errors: ['CSV file has no header or data rows.'], totalRows: 0 };
  }

  const recipeCol = findColumnIndex(headers, ['Recipe Code', 'Formula Code', 'recipeCode']);
  const refCol = findColumnIndex(headers, ['Order Ref', 'Customer / Order Ref', 'customerOrOrderRef', 'PO']);
  const totalCol = findColumnIndex(headers, ['Target Qty (kg)', 'Target Qty (g)', 'Target Qty', 'targetTotalQtyKg']);
  const limitCol = findColumnIndex(headers, ['Batch Size Limit (kg)', 'Batch Limit', 'batchSizeLimitKg']);
  const lineCol = findColumnIndex(headers, ['Production Line', 'Station', 'productionLine']);
  const schedCol = findColumnIndex(headers, ['Scheduled Date', 'scheduledDate']);
  const dueCol = findColumnIndex(headers, ['Due Date', 'dueDate']);

  if (recipeCol.index === -1 || totalCol.index === -1) {
    return {
      records: [],
      errors: ['CSV must include "Recipe Code" and "Target Qty" columns.'],
      totalRows: rows.length
    };
  }

  const records: Record<string, unknown>[] = [];
  const errors: string[] = [];

  rows.forEach((row, idx) => {
    const lineNum = idx + 2;
    const recipeCode = (row[recipeCol.index] ?? '').trim().toUpperCase();
    const rawQty = Number(String(row[totalCol.index] ?? '').replace(/,/g, ''));
    if (!recipeCode || !Number.isFinite(rawQty) || rawQty <= 0) {
      errors.push(`Row ${lineNum}: Missing Recipe Code or valid Target Qty.`);
      return;
    }
    const qtyKg = headerImpliesGrams(totalCol.header, weightUnit) ? displayToKg(rawQty, 'g') : rawQty;
    let limitKg: number | undefined;
    if (limitCol.index !== -1 && row[limitCol.index]) {
      const rawLimit = Number(String(row[limitCol.index]).replace(/,/g, ''));
      if (Number.isFinite(rawLimit) && rawLimit > 0) {
        limitKg = headerImpliesGrams(limitCol.header, weightUnit) ? displayToKg(rawLimit, 'g') : rawLimit;
      }
    }

    records.push({
      recipeCode,
      customerOrOrderRef: refCol.index !== -1 && row[refCol.index] ? row[refCol.index].trim() : 'CSV-IMPORT',
      targetTotalQtyKg: Math.round(qtyKg * 1000) / 1000,
      batchSizeLimitKg: limitKg ? Math.round(limitKg * 1000) / 1000 : undefined,
      productionLine:
        lineCol.index !== -1 && row[lineCol.index]
          ? row[lineCol.index].trim()
          : 'Station 01 - Micro & Bench Scales',
      scheduledDate:
        schedCol.index !== -1
          ? normalizeDateIso(row[schedCol.index] ?? '', dateFormat) ?? undefined
          : undefined,
      dueDate:
        dueCol.index !== -1
          ? normalizeDateIso(row[dueCol.index] ?? '', dateFormat) ?? undefined
          : undefined
    });
  });

  return { records, errors, totalRows: rows.length };
}

const VALID_STAGES: IngredientStage[] = ['Dry Blend', 'Wet Emulsion', 'Finish & Inclusion'];
const MAX_RECIPE_CSV_ROWS = 200;

export interface ParsedRecipeIngredientRow {
  lineNum: number;
  rawMaterialRef: string;
  matchedSku: string;
  matchedName: string;
  stage: IngredientStage;
  percentage: number;
  tolerancePct: number;
  weightKg?: number;
}

export interface RecipeIngredientsCsvParseResult {
  ingredients: RecipeIngredient[];
  rows: ParsedRecipeIngredientRow[];
  errors: string[];
  totalRows: number;
  totalPct: number;
  totalWeightKg?: number;
  derivedFromWeight: boolean;
}

function matchStage(raw: string): IngredientStage {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return 'Dry Blend';
  const exact = VALID_STAGES.find((s) => s.toLowerCase() === cleaned);
  if (exact) return exact;
  if (cleaned.includes('wet') || cleaned.includes('emulsion') || cleaned.includes('liquid')) {
    return 'Wet Emulsion';
  }
  if (cleaned.includes('finish') || cleaned.includes('inclusion') || cleaned.includes('coating') || cleaned.includes('topping')) {
    return 'Finish & Inclusion';
  }
  return 'Dry Blend';
}

function findMaterialMatch(
  skuRef: string,
  nameRef: string,
  materials: RawMaterial[]
): RawMaterial | undefined {
  const normSku = skuRef.trim().toLowerCase();
  const normName = nameRef.trim().toLowerCase();

  if (normSku) {
    const bySku = materials.find((m) => m.sku.trim().toLowerCase() === normSku);
    if (bySku) return bySku;
    const byNameFallback = materials.find((m) => m.name.trim().toLowerCase() === normSku);
    if (byNameFallback) return byNameFallback;
  }

  if (normName) {
    const byName = materials.find((m) => m.name.trim().toLowerCase() === normName);
    if (byName) return byName;
    const bySkuFallback = materials.find((m) => m.sku.trim().toLowerCase() === normName);
    if (bySkuFallback) return bySkuFallback;
  }

  return undefined;
}

function parseNumericCell(raw: string): number {
  const cleaned = String(raw ?? '')
    .replace(/[±%,\s]/g, '')
    .replace(/kg$|g$/i, '');
  if (cleaned === '') return Number.NaN;
  return Number(cleaned);
}

export function parseRecipeIngredientsCsv(
  csvText: string,
  materials: RawMaterial[],
  weightUnit: WeightDisplayUnit = 'kg'
): RecipeIngredientsCsvParseResult {
  const { headers, rows } = parseCsvGrid(csvText);
  if (headers.length === 0 || rows.length === 0) {
    return {
      ingredients: [],
      rows: [],
      errors: ['CSV file has no header or data rows.'],
      totalRows: 0,
      totalPct: 0,
      derivedFromWeight: false
    };
  }

  const skuCol = findColumnIndex(headers, [
    'Material Code',
    'Raw Material Code',
    'SKU',
    'Code',
    'Material SKU',
    'Item Code',
    'materialId'
  ]);
  const nameCol = findColumnIndex(headers, [
    'Material Name',
    'Raw Material',
    'Ingredient Name',
    'Ingredient',
    'Name',
    'Description'
  ]);
  const stageCol = findColumnIndex(headers, ['Stage', 'Process Stage', 'Mixing Stage', 'Phase']);
  const pctCol = findColumnIndex(headers, [
    'Formula %',
    'Formula Percentage',
    'Percentage (%)',
    'Percentage',
    'Percent (%)',
    'Percent',
    'Ratio %',
    'Ratio',
    'Weight %',
    'Wt %',
    '%'
  ]);
  const weightCol = findColumnIndex(headers, [
    'Weight (kg)',
    'Weight (g)',
    'Target Weight (kg)',
    'Target Weight (g)',
    'Qty (kg)',
    'Qty (g)',
    'Quantity (kg)',
    'Quantity (g)',
    'Amount (kg)',
    'Amount (g)',
    'Weight',
    'Qty',
    'Quantity',
    'Amount'
  ]);
  const tolCol = findColumnIndex(headers, [
    'Tolerance (%)',
    'Tolerance ±%',
    'Tol ±%',
    'Tol (%)',
    'Tol %',
    'Tol',
    'Tolerance',
    'tolerancePct'
  ]);

  if (skuCol.index === -1 && nameCol.index === -1) {
    return {
      ingredients: [],
      rows: [],
      errors: ['CSV must include a "Material Code" (or "SKU") or "Material Name" (or "Ingredient") column.'],
      totalRows: rows.length,
      totalPct: 0,
      derivedFromWeight: false
    };
  }

  if (pctCol.index === -1 && weightCol.index === -1) {
    return {
      ingredients: [],
      rows: [],
      errors: ['CSV must include a "Formula %" (or "Percentage") column, or a "Weight (kg)" / "Weight (g)" column.'],
      totalRows: rows.length,
      totalPct: 0,
      derivedFromWeight: false
    };
  }

  const useWeightMode = pctCol.index === -1 && weightCol.index !== -1;
  const weightIsGrams = useWeightMode ? headerImpliesGrams(weightCol.header, weightUnit) : false;

  const limitedRows = rows.slice(0, MAX_RECIPE_CSV_ROWS);
  const errors: string[] = [];
  if (rows.length > MAX_RECIPE_CSV_ROWS) {
    errors.push(`Only the first ${MAX_RECIPE_CSV_ROWS} rows were processed.`);
  }

  interface StagedEntry {
    lineNum: number;
    rawMaterialRef: string;
    material: RawMaterial;
    stage: IngredientStage;
    rawPct: number;
    weightKg?: number;
    tolerancePct: number;
  }

  const staged: StagedEntry[] = [];
  let dataRowCount = 0;

  limitedRows.forEach((row, idx) => {
    const lineNum = idx + 2;
    const skuRef = skuCol.index !== -1 ? (row[skuCol.index] ?? '').trim() : '';
    const nameRef = nameCol.index !== -1 ? (row[nameCol.index] ?? '').trim() : '';
    const combinedRef = skuRef || nameRef;

    if (!combinedRef) {
      return;
    }

    const material = findMaterialMatch(skuRef, nameRef, materials);
    if (!material && /^totals?$/i.test(combinedRef)) {
      return;
    }

    dataRowCount += 1;

    if (!material) {
      errors.push(
        `Row ${lineNum}: Material "${skuRef && nameRef ? `${skuRef} (${nameRef})` : combinedRef}" not found in Inventory.`
      );
      return;
    }

    const stage = stageCol.index !== -1 ? matchStage(row[stageCol.index] ?? '') : 'Dry Blend';

    let tolerancePct = material.defaultTolerancePct ?? 0.5;
    if (tolCol.index !== -1 && (row[tolCol.index] ?? '').trim() !== '') {
      const parsedTol = parseNumericCell(row[tolCol.index]);
      if (Number.isFinite(parsedTol) && parsedTol > 0) {
        tolerancePct = Math.round(Math.min(25, Math.max(0.01, parsedTol)) * 100) / 100;
      }
    }

    if (useWeightMode) {
      const rawWeight = parseNumericCell(row[weightCol.index] ?? '');
      if (!Number.isFinite(rawWeight) || rawWeight <= 0) {
        errors.push(`Row ${lineNum} (${material.sku}): Invalid weight "${row[weightCol.index] ?? ''}".`);
        return;
      }
      const weightKg = weightIsGrams ? displayToKg(rawWeight, 'g') : rawWeight;
      staged.push({
        lineNum,
        rawMaterialRef: combinedRef,
        material,
        stage,
        rawPct: 0,
        weightKg: Math.round(weightKg * 10000) / 10000,
        tolerancePct
      });
    } else {
      const rawPct = parseNumericCell(row[pctCol.index] ?? '');
      if (!Number.isFinite(rawPct) || rawPct <= 0 || rawPct > 100) {
        errors.push(`Row ${lineNum} (${material.sku}): Formula % must be between 0.01 and 100.`);
        return;
      }
      staged.push({
        lineNum,
        rawMaterialRef: combinedRef,
        material,
        stage,
        rawPct: Math.round(rawPct * 100) / 100,
        tolerancePct
      });
    }
  });

  if (dataRowCount === 0 && errors.length === 0) {
    errors.push('No ingredient rows found in CSV.');
  }

  let totalWeightKg: number | undefined;
  if (useWeightMode && staged.length > 0) {
    totalWeightKg = staged.reduce((sum, entry) => sum + (entry.weightKg ?? 0), 0);
    totalWeightKg = Math.round(totalWeightKg * 1000) / 1000;
    if (totalWeightKg > 0) {
      let runningPct = 0;
      let maxIdx = 0;
      staged.forEach((entry, idx) => {
        const pct = Math.round((((entry.weightKg ?? 0) / totalWeightKg!) * 100) * 100) / 100;
        entry.rawPct = pct;
        runningPct += pct;
        if ((entry.weightKg ?? 0) > (staged[maxIdx].weightKg ?? 0)) {
          maxIdx = idx;
        }
      });
      const drift = Math.round((100 - runningPct) * 100) / 100;
      if (Math.abs(drift) > 0 && Math.abs(drift) <= 0.1) {
        staged[maxIdx].rawPct = Math.round((staged[maxIdx].rawPct + drift) * 100) / 100;
      }
    }
  }

  const parsedRows: ParsedRecipeIngredientRow[] = staged.map((entry) => ({
    lineNum: entry.lineNum,
    rawMaterialRef: entry.rawMaterialRef,
    matchedSku: entry.material.sku,
    matchedName: entry.material.name,
    stage: entry.stage,
    percentage: entry.rawPct,
    tolerancePct: entry.tolerancePct,
    weightKg: entry.weightKg
  }));

  const ingredients: RecipeIngredient[] = staged.map((entry) => ({
    materialId: entry.material.id,
    percentage: entry.rawPct,
    tolerancePct: entry.tolerancePct,
    stage: entry.stage
  }));

  const totalPct = Math.round(ingredients.reduce((sum, ing) => sum + ing.percentage, 0) * 100) / 100;

  return {
    ingredients,
    rows: parsedRows,
    errors,
    totalRows: dataRowCount,
    totalPct,
    totalWeightKg,
    derivedFromWeight: useWeightMode
  };
}


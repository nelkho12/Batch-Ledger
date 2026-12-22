import type {
  Allergen,
  InventoryLot,
  NutritionProfile,
  RawMaterial,
  Recipe,
  WeightDisplayUnit
} from '../types';

export function kgToDisplay(kg: number, unit: WeightDisplayUnit = 'kg'): number {
  return unit === 'g' ? Math.round(kg * 1000 * 1000) / 1000 : kg;
}

export function displayToKg(value: number, unit: WeightDisplayUnit = 'kg'): number {
  return unit === 'g' ? Math.round((value / 1000) * 1000000) / 1000000 : value;
}

function getGramDecimals(grams: number, kgDecimals: number): number {
  if (kgDecimals >= 3 && Math.abs(grams - Math.round(grams)) >= 0.05) {
    return 1;
  }
  return 0;
}

export function formatWeightNumber(
  kg: number,
  unit: WeightDisplayUnit = 'kg',
  kgDecimals = 2
): string {
  if (unit === 'g') {
    const grams = kg * 1000;
    const dec = getGramDecimals(grams, kgDecimals);
    return grams.toLocaleString('en-US', {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec
    });
  }
  return kg.toLocaleString('en-US', {
    minimumFractionDigits: kgDecimals,
    maximumFractionDigits: kgDecimals
  });
}

export function formatWeightPlain(
  kg: number,
  unit: WeightDisplayUnit = 'kg',
  kgDecimals = 3
): string {
  if (unit === 'g') {
    const grams = kg * 1000;
    const dec = getGramDecimals(grams, kgDecimals);
    return dec > 0 ? grams.toFixed(dec) : String(Math.round(grams));
  }
  return kg.toFixed(kgDecimals);
}

export function formatWeight(
  kg: number,
  unit: WeightDisplayUnit = 'kg',
  kgDecimals = 2
): string {
  return `${formatWeightNumber(kg, unit, kgDecimals)} ${unit}`;
}

export function formatKg(kg: number, decimals = 2, unit: WeightDisplayUnit = 'kg'): string {
  return formatWeight(kg, unit, decimals);
}

export function formatCurrency(amount: number): string {
  return amount.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

export function daysUntil(dateIso: string): number {
  const target = new Date(`${dateIso}T00:00:00Z`).getTime();
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((target - todayUtc) / (1000 * 60 * 60 * 24));
}

export function getMaterialStockSummary(materialId: string, lots: InventoryLot[]) {
  const matLots = lots.filter((l) => l.materialId === materialId);
  let releasedAvailableKg = 0;
  let unreservedReleasedKg = 0;
  let quarantineKg = 0;
  let holdKg = 0;
  let weightedCostNumerator = 0;
  let weightedCostDenominator = 0;

  for (const lot of matLots) {
    if (lot.qaStatus === 'Released') {
      releasedAvailableKg += lot.qtyAvailableKg;
      unreservedReleasedKg += Math.max(0, lot.qtyAvailableKg - lot.qtyReservedKg);
      weightedCostNumerator += lot.qtyAvailableKg * lot.unitCostPerKg;
      weightedCostDenominator += lot.qtyAvailableKg;
    } else if (lot.qaStatus === 'Quarantine') {
      quarantineKg += lot.qtyAvailableKg;
    } else {
      holdKg += lot.qtyAvailableKg;
    }
  }

  return {
    releasedAvailableKg: Math.round(releasedAvailableKg * 1000) / 1000,
    unreservedReleasedKg: Math.round(unreservedReleasedKg * 1000) / 1000,
    quarantineKg: Math.round(quarantineKg * 1000) / 1000,
    holdKg: Math.round(holdKg * 1000) / 1000,
    avgCostPerKg:
      weightedCostDenominator > 0 ? weightedCostNumerator / weightedCostDenominator : null,
    lotCount: matLots.filter((l) => l.qtyAvailableKg > 0).length
  };
}

export function computeRecipeMetrics(
  recipe: Recipe,
  materials: RawMaterial[],
  lots: InventoryLot[],
  batchSizeKg?: number
) {
  const size = batchSizeKg ?? recipe.standardBatchSizeKg;
  const allergenSet = new Set<Allergen>();
  let costPer100Kg = 0;
  const nutrition: NutritionProfile = {
    calories: 0,
    proteinG: 0,
    fatG: 0,
    carbsG: 0,
    sugarG: 0,
    sodiumMg: 0
  };

  let maxFeasibleBatchKg = Infinity;
  let limitingMaterial: string | null = null;

  const lines = recipe.ingredients.map((ing) => {
    const mat = materials.find((m) => m.id === ing.materialId);
    const stock = getMaterialStockSummary(ing.materialId, lots);
    const unitCost = stock.avgCostPerKg ?? mat?.defaultUnitCostPerKg ?? 0;
    const targetKg = Math.round(((size * ing.percentage) / 100) * 1000) / 1000;
    const lineCost = targetKg * unitCost;
    costPer100Kg += ing.percentage * unitCost;

    if (mat) {
      for (const a of mat.allergens) allergenSet.add(a);
      const factor = ing.percentage / 100;
      nutrition.calories += mat.nutritionPer100g.calories * factor;
      nutrition.proteinG += mat.nutritionPer100g.proteinG * factor;
      nutrition.fatG += mat.nutritionPer100g.fatG * factor;
      nutrition.carbsG += mat.nutritionPer100g.carbsG * factor;
      nutrition.sugarG += mat.nutritionPer100g.sugarG * factor;
      nutrition.sodiumMg += mat.nutritionPer100g.sodiumMg * factor;
    }

    if (ing.percentage > 0) {
      const feasibleForIng = (stock.unreservedReleasedKg * 100) / ing.percentage;
      if (feasibleForIng < maxFeasibleBatchKg) {
        maxFeasibleBatchKg = feasibleForIng;
        limitingMaterial = mat?.name ?? ing.materialId;
      }
    }

    return {
      ...ing,
      material: mat,
      targetKg,
      unitCost,
      lineCost,
      unreservedKg: stock.unreservedReleasedKg,
      shortfallKg: Math.max(0, Math.round((targetKg - stock.unreservedReleasedKg) * 1000) / 1000)
    };
  });

  const costPerKg = costPer100Kg / 100;
  const totalBatchCost = size * costPerKg;
  const expectedOutputKg = (size * recipe.expectedYieldPct) / 100;

  return {
    lines,
    allergens: Array.from(allergenSet),
    costPerKg,
    totalBatchCost,
    expectedOutputKg,
    costPerOutputKg: expectedOutputKg > 0 ? totalBatchCost / expectedOutputKg : costPerKg,
    nutrition,
    maxFeasibleBatchKg: Number.isFinite(maxFeasibleBatchKg)
      ? Math.floor(maxFeasibleBatchKg * 100) / 100
      : 0,
    limitingMaterial
  };
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escape = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function formatPackingSize(
  bagWeightKg: number | undefined,
  packingUnit: string | undefined,
  unit: WeightDisplayUnit = 'kg'
): string | null {
  if (!bagWeightKg || !Number.isFinite(bagWeightKg) || bagWeightKg <= 0) {
    return packingUnit === 'Bulk' ? 'Bulk' : null;
  }
  const displayVal = kgToDisplay(bagWeightKg, unit);
  const formatted = Number.isInteger(displayVal)
    ? displayVal.toLocaleString('en-US')
    : Number(displayVal.toFixed(unit === 'g' ? 0 : 2)).toString();
  const container = packingUnit?.trim() || 'Bag';
  return `${formatted} ${unit} / ${container}`;
}

export function formatPackCount(
  totalKg: number,
  bagWeightKg: number | undefined,
  packingUnit: string | undefined
): string | null {
  if (!bagWeightKg || !Number.isFinite(bagWeightKg) || bagWeightKg <= 0 || totalKg <= 0) {
    return null;
  }
  const count = totalKg / bagWeightKg;
  const rounded = Math.abs(count - Math.round(count)) < 0.01 ? Math.round(count) : Number(count.toFixed(1));
  const container = packingUnit?.trim() || 'Bag';
  const plural = rounded === 1 ? container : `${container}s`;
  return `${rounded} ${plural}`;
}

export interface PackBreakdown {
  packSizeKg: number;
  unitLabel: string;
  fullPacks: number;
  fullTotalKg: number;
  remainderKg: number;
  hasFullPacks: boolean;
  isExactMultiple: boolean;
}

export function computePackBreakdown(
  targetKg: number,
  bagWeightKg: number | undefined,
  packingUnit: string | undefined
): PackBreakdown | null {
  if (
    !Number.isFinite(targetKg) ||
    targetKg <= 0 ||
    !bagWeightKg ||
    !Number.isFinite(bagWeightKg) ||
    bagWeightKg <= 0 ||
    packingUnit === 'Bulk'
  ) {
    return null;
  }

  const packSizeKg = Math.round(bagWeightKg * 1000) / 1000;
  const unitLabel = packingUnit?.trim() || 'Bag';
  const fullPacks = Math.floor((targetKg + 0.001) / packSizeKg);
  const fullTotalKg = Math.round(fullPacks * packSizeKg * 1000) / 1000;
  const rawRem = Math.round((targetKg - fullTotalKg) * 1000) / 1000;
  const remainderKg = rawRem < 0.005 ? 0 : rawRem;

  return {
    packSizeKg,
    unitLabel,
    fullPacks,
    fullTotalKg,
    remainderKg,
    hasFullPacks: fullPacks > 0,
    isExactMultiple: fullPacks > 0 && remainderKg === 0
  };
}


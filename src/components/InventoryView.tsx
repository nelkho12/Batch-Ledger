import { useEffect, useMemo, useState } from 'react';
import { Download, Edit3, Plus, Search, ShieldCheck, Upload, X } from 'lucide-react';
import { api } from '../api/client';
import type {
  Allergen,
  GhsHazard,
  InventoryLot,
  ManufacturingDatabase,
  MaterialCategory,
  PackingUnit,
  QaStatus,
  RawMaterial,
  StockMovement,
  StockMovementType,
  StorageRequirement,
  WorkstationUser
} from '../types';
import {
  daysUntil,
  displayToKg,
  downloadCsv,
  formatKg,
  formatPackCount,
  formatPackingSize,
  formatWeight,
  formatWeightNumber,
  getMaterialStockSummary,
  kgToDisplay
} from '../utils/calculations';
import { type CsvDateFormat, parseLotsCsv, parseMaterialsCsv } from '../utils/csvImport';
import { hasPermission } from '../utils/permissions';
import { GhsDiamondIcon } from './LabelPrintModal';
import { StatusLabel } from './StatusLabel';

interface InventoryViewProps {
  db: ManufacturingDatabase;
  activeUser: WorkstationUser;
  onRefresh: () => Promise<void>;
}

const ALLERGENS: Allergen[] = [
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

const CATEGORIES: MaterialCategory[] = [
  'Dry Goods',
  'Dairy & Fats',
  'Sweeteners',
  'Proteins',
  'Hydrocolloids & Acids',
  'Flavors & Extracts'
];

const STORAGE_REQS: StorageRequirement[] = [
  'Dry (<55% RH)',
  'Ambient (15-22°C)',
  'Refrigerated (2-4°C)',
  'Frozen (-18°C)'
];

const PACKING_UNITS: PackingUnit[] = ['Bag', 'Drum', 'Pail', 'Carton', 'Box', 'Tote', 'Bulk'];

const PACKING_PRESETS: { weightKg: number; unit: PackingUnit; label: string }[] = [
  { weightKg: 1, unit: 'Bag', label: '1 kg Bag' },
  { weightKg: 5, unit: 'Bag', label: '5 kg Bag' },
  { weightKg: 10, unit: 'Bag', label: '10 kg Bag' },
  { weightKg: 20, unit: 'Bag', label: '20 kg Bag' },
  { weightKg: 25, unit: 'Bag', label: '25 kg Bag' },
  { weightKg: 50, unit: 'Bag', label: '50 kg Bag' },
  { weightKg: 200, unit: 'Drum', label: '200 kg Drum' },
  { weightKg: 1000, unit: 'Tote', label: '1000 kg Tote' }
];

export function InventoryView({ db, activeUser, onRefresh }: InventoryViewProps) {
  const weightUnit = db.systemSettings?.weightUnit ?? 'kg';
  const canCreateSku = hasPermission(activeUser, 'action:skuCreate');
  const canReceiveLot = hasPermission(activeUser, 'action:receiveLot');
  const canLotQa = hasPermission(activeUser, 'action:lotQa');
  const canImportMaterials = canCreateSku || hasPermission(activeUser, 'action:erpImport');
  const canImportLots = canReceiveLot || hasPermission(activeUser, 'action:erpImport');
  const canImportCsv = canImportMaterials || canImportLots;
  const canEditMaterialSpecs =
    canCreateSku || hasPermission(activeUser, 'action:recipeEdit') || canLotQa;

  const [subTab, setSubTab] = useState<'lots' | 'materials' | 'ledger'>('lots');
  const [statusFilter, setStatusFilter] = useState<'All' | QaStatus>('All');
  const [search, setSearch] = useState('');

  // Paginated Lots & Stock Movements state
  const [extraLots, setExtraLots] = useState<InventoryLot[]>([]);
  const [lotsHasMore, setLotsHasMore] = useState<boolean>(db.pagination?.lots?.hasMore ?? false);
  const [lotsCursor, setLotsCursor] = useState<string | null>(db.pagination?.lots?.nextCursor ?? null);
  const [loadingMoreLots, setLoadingMoreLots] = useState(false);

  const [movementTypeFilter, setMovementTypeFilter] = useState<'All' | StockMovementType>('All');
  const [extraMovements, setExtraMovements] = useState<StockMovement[]>([]);
  const [movementsHasMore, setMovementsHasMore] = useState<boolean>(
    db.pagination?.movements?.hasMore ?? false
  );
  const [movementsCursor, setMovementsCursor] = useState<string | null>(
    db.pagination?.movements?.nextCursor ?? null
  );
  const [loadingMoreMovements, setLoadingMoreMovements] = useState(false);
  const [paginationError, setPaginationError] = useState<string | null>(null);

  const [showReceiveModal, setShowReceiveModal] = useState(false);
  const [recMaterialId, setRecMaterialId] = useState(db.materials[0]?.id ?? '');
  const [recLotCode, setRecLotCode] = useState('');
  const [recCoa, setRecCoa] = useState('');
  const [recReceivedDate, setRecReceivedDate] = useState(new Date().toISOString().slice(0, 10));
  const [recExpiryDate, setRecExpiryDate] = useState('2027-12-01');
  const [recQtyKg, setRecQtyKg] = useState('100');
  const [recQaStatus, setRecQaStatus] = useState<QaStatus>('Quarantine');
  const [recZone, setRecZone] = useState('Receiving Bay R-01');
  const [recOperator, setRecOperator] = useState('D. Morales');
  const [recNotes, setRecNotes] = useState('');
  const [recError, setRecError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [qaLot, setQaLot] = useState<InventoryLot | null>(null);
  const [qaNewStatus, setQaNewStatus] = useState<QaStatus>('Released');
  const [qaVerifier, setQaVerifier] = useState('M. Alvarez');
  const [qaNotes, setQaNotes] = useState('');
  const [adjustDelta, setAdjustDelta] = useState('0');
  const [adjustReason, setAdjustReason] = useState('');
  const [qaError, setQaError] = useState<string | null>(null);

  const [showSkuModal, setShowSkuModal] = useState(false);
  const [skuCode, setSkuCode] = useState('RM-1200');
  const [skuName, setSkuName] = useState('');
  const [skuCategory, setSkuCategory] = useState<MaterialCategory>('Dry Goods');
  const [skuReorder, setSkuReorder] = useState('50');
  const [skuTolerance, setSkuTolerance] = useState('0.50');
  const [skuStorage, setSkuStorage] = useState<StorageRequirement>('Dry (<55% RH)');
  const [skuAllergens, setSkuAllergens] = useState<Allergen[]>([]);
  const [skuActivePct, setSkuActivePct] = useState('100');
  const [skuGhs, setSkuGhs] = useState<GhsHazard>('None');
  const [skuPackingUnit, setSkuPackingUnit] = useState<PackingUnit>('Bag');
  const [skuPackSize, setSkuPackSize] = useState<string>(() =>
    String(kgToDisplay(25, weightUnit))
  );
  const [skuPreWeighed, setSkuPreWeighed] = useState(false);
  const [skuError, setSkuError] = useState<string | null>(null);

  const [editingMat, setEditingMat] = useState<RawMaterial | null>(null);
  const [editMatName, setEditMatName] = useState('');
  const [editMatTol, setEditMatTol] = useState('0.50');
  const [editMatReorder, setEditMatReorder] = useState('0');
  const [editMatActivePct, setEditMatActivePct] = useState('100');
  const [editMatStorage, setEditMatStorage] = useState<StorageRequirement>('Dry (<55% RH)');
  const [editMatPackingUnit, setEditMatPackingUnit] = useState<PackingUnit>('Bag');
  const [editMatPackSize, setEditMatPackSize] = useState('');
  const [editMatPreWeighed, setEditMatPreWeighed] = useState(false);
  const [editSyncDrafts, setEditSyncDrafts] = useState(false);
  const [editMatError, setEditMatError] = useState<string | null>(null);

  const [showCsvModal, setShowCsvModal] = useState(false);
  const [csvKind, setCsvKind] = useState<'lots' | 'materials'>(
    canImportLots ? 'lots' : 'materials'
  );
  const [csvFileName, setCsvFileName] = useState('');
  const [csvText, setCsvText] = useState('');
  const [csvDateFormat, setCsvDateFormat] = useState<CsvDateFormat>('DMY');
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvSuccess, setCsvSuccess] = useState<string | null>(null);

  useEffect(() => {
    setLotsHasMore(db.pagination?.lots?.hasMore ?? false);
    setLotsCursor(db.pagination?.lots?.nextCursor ?? null);
  }, [db.pagination?.lots?.hasMore, db.pagination?.lots?.nextCursor]);

  useEffect(() => {
    setMovementsHasMore(db.pagination?.movements?.hasMore ?? false);
    setMovementsCursor(db.pagination?.movements?.nextCursor ?? null);
  }, [db.pagination?.movements?.hasMore, db.pagination?.movements?.nextCursor]);

  const allLots = useMemo(() => {
    const map = new Map<string, InventoryLot>();
    for (const l of db.lots) map.set(l.id, l);
    for (const l of extraLots) {
      if (!map.has(l.id)) map.set(l.id, l);
    }
    return Array.from(map.values());
  }, [db.lots, extraLots]);

  const allMovements = useMemo(() => {
    const map = new Map<string, StockMovement>();
    for (const m of db.movements) map.set(m.id, m);
    for (const m of extraMovements) {
      if (!map.has(m.id)) map.set(m.id, m);
    }
    return Array.from(map.values())
      .filter((m) => (movementTypeFilter === 'All' ? true : m.type === movementTypeFilter))
      .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
  }, [db.movements, extraMovements, movementTypeFilter]);

  const handleLoadMoreLots = async () => {
    if (!lotsCursor || loadingMoreLots) return;
    setLoadingMoreLots(true);
    setPaginationError(null);
    try {
      const page = await api.getLotsPage({
        qaStatus: statusFilter === 'All' ? undefined : statusFilter,
        limit: 25,
        cursor: lotsCursor
      });
      setExtraLots((prev) => [...prev, ...page.items]);
      setLotsHasMore(page.hasMore);
      setLotsCursor(page.nextCursor);
    } catch (err) {
      setPaginationError(err instanceof Error ? err.message : 'Failed to load more inventory lots.');
    } finally {
      setLoadingMoreLots(false);
    }
  };

  const handleMovementFilterChange = async (nextType: 'All' | StockMovementType) => {
    setMovementTypeFilter(nextType);
    setPaginationError(null);
    setLoadingMoreMovements(true);
    try {
      const page = await api.getMovementsPage({
        type: nextType === 'All' ? undefined : nextType,
        limit: 25
      });
      setExtraMovements(page.items);
      setMovementsHasMore(page.hasMore);
      setMovementsCursor(page.nextCursor);
    } catch (err) {
      setPaginationError(err instanceof Error ? err.message : 'Failed to filter stock movements.');
    } finally {
      setLoadingMoreMovements(false);
    }
  };

  const handleLoadMoreMovements = async () => {
    if (!movementsCursor || loadingMoreMovements) return;
    setLoadingMoreMovements(true);
    setPaginationError(null);
    try {
      const page = await api.getMovementsPage({
        type: movementTypeFilter === 'All' ? undefined : movementTypeFilter,
        limit: 25,
        cursor: movementsCursor
      });
      setExtraMovements((prev) => [...prev, ...page.items]);
      setMovementsHasMore(page.hasMore);
      setMovementsCursor(page.nextCursor);
    } catch (err) {
      setPaginationError(err instanceof Error ? err.message : 'Failed to load more stock movements.');
    } finally {
      setLoadingMoreMovements(false);
    }
  };

  const filteredLots = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allLots
      .filter((l) => (statusFilter === 'All' ? true : l.qaStatus === statusFilter))
      .filter((l) => {
        if (!q) return true;
        const mat = db.materials.find((m) => m.id === l.materialId);
        return (
          l.lotCode.toLowerCase().includes(q) ||
          l.coaNumber.toLowerCase().includes(q) ||
          l.storageZone.toLowerCase().includes(q) ||
          (mat?.name.toLowerCase().includes(q) ?? false) ||
          (mat?.sku.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
  }, [allLots, db.materials, statusFilter, search]);

  const filteredMaterials = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return db.materials;
    return db.materials.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.sku.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
    );
  }, [db.materials, search]);

  const openReceiveModal = (materialId?: string) => {
    const targetMat = db.materials.find((m) => m.id === materialId) ?? db.materials[0];
    if (targetMat) {
      setRecMaterialId(targetMat.id);
      const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
      setRecLotCode(`LOT-${targetMat.sku.replace('RM-', '')}-${stamp}`);
    }
    setRecCoa('');
    setRecQtyKg(String(kgToDisplay(100, weightUnit)));
    setRecQaStatus('Quarantine');
    setRecOperator(activeUser.name);
    setRecNotes('');
    setRecError(null);
    setShowReceiveModal(true);
  };

  const handleReceiveLot = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecError(null);
    setSaving(true);
    try {
      await api.receiveLot({
        materialId: recMaterialId,
        lotCode: recLotCode,
        coaNumber: recCoa || 'N/A',
        receivedDate: recReceivedDate,
        expiryDate: recExpiryDate,
        qtyInitialKg: displayToKg(Number(recQtyKg), weightUnit),
        qaStatus: recQaStatus,
        storageZone: recZone,
        operator: recOperator,
        qaNotes: recNotes
      });
      await onRefresh();
      setShowReceiveModal(false);
    } catch (err) {
      setRecError(err instanceof Error ? err.message : 'Failed to receive lot.');
    } finally {
      setSaving(false);
    }
  };

  const openQaModal = (lot: InventoryLot) => {
    setQaLot(lot);
    setQaNewStatus(lot.qaStatus);
    setQaVerifier(activeUser.name);
    setQaNotes(lot.qaNotes || '');
    setAdjustDelta('0');
    setAdjustReason('');
    setQaError(null);
  };

  const handleSaveQa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qaLot) return;
    setQaError(null);
    setSaving(true);
    try {
      await api.updateLotQa(qaLot.id, {
        qaStatus: qaNewStatus,
        qaVerifiedBy: qaVerifier,
        qaNotes,
        adjustDeltaKg: displayToKg(Number(adjustDelta) || 0, weightUnit),
        adjustmentReason: adjustReason
      });
      await onRefresh();
      setQaLot(null);
    } catch (err) {
      setQaError(err instanceof Error ? err.message : 'Failed to update QA disposition.');
    } finally {
      setSaving(false);
    }
  };

  const openEditMaterialModal = (mat: RawMaterial) => {
    setEditingMat(mat);
    setEditMatName(mat.name);
    setEditMatTol(String(mat.defaultTolerancePct ?? 0.5));
    setEditMatReorder(String(kgToDisplay(mat.reorderPointKg, weightUnit)));
    setEditMatActivePct(String(mat.activeContentPct ?? 100));
    setEditMatStorage(mat.storageRequirement);
    setEditMatPackingUnit(mat.packingUnit ?? 'Bag');
    setEditMatPackSize(
      mat.bagWeightKg && mat.bagWeightKg > 0
        ? String(kgToDisplay(mat.bagWeightKg, weightUnit))
        : ''
    );
    setEditMatPreWeighed(Boolean(mat.preWeighedBag));
    setEditSyncDrafts(false);
    setEditMatError(null);
  };

  const handleSaveEditMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMat) return;
    setEditMatError(null);
    const tolNum = Number(editMatTol);
    if (!Number.isFinite(tolNum) || tolNum < 0.01 || tolNum > 25) {
      setEditMatError('Default tolerance must be between ±0.01% and ±25.00%.');
      return;
    }
    const parsedPackKg =
      editMatPackingUnit === 'Bulk' || !editMatPackSize.trim()
        ? 0
        : displayToKg(Number(editMatPackSize) || 0, weightUnit);
    if (editMatPackingUnit !== 'Bulk' && editMatPackSize.trim() !== '' && parsedPackKg <= 0) {
      setEditMatError('Packing size must be greater than 0.');
      return;
    }
    setSaving(true);
    try {
      await api.updateMaterial(editingMat.id, {
        name: editMatName.trim() || editingMat.name,
        defaultTolerancePct: tolNum,
        reorderPointKg: displayToKg(Number(editMatReorder) || 0, weightUnit),
        activeContentPct: Number(editMatActivePct) || 100,
        storageRequirement: editMatStorage,
        packingUnit: editMatPackingUnit,
        bagWeightKg: parsedPackKg > 0 ? parsedPackKg : 0,
        preWeighedBag: parsedPackKg > 0 && editMatPreWeighed,
        syncDraftRecipes: editSyncDrafts
      });
      await onRefresh();
      setEditingMat(null);
    } catch (err) {
      setEditMatError(err instanceof Error ? err.message : 'Failed to update raw material tolerance.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateSku = async (e: React.FormEvent) => {
    e.preventDefault();
    setSkuError(null);
    const parsedPackKg =
      skuPackingUnit === 'Bulk' || !skuPackSize.trim()
        ? 0
        : displayToKg(Number(skuPackSize) || 0, weightUnit);
    if (skuPackingUnit !== 'Bulk' && skuPackSize.trim() !== '' && parsedPackKg <= 0) {
      setSkuError('Packing size must be greater than 0.');
      return;
    }
    setSaving(true);
    try {
      await api.createMaterial({
        sku: skuCode,
        name: skuName,
        category: skuCategory,
        defaultUnitCostPerKg: 0,
        reorderPointKg: displayToKg(Number(skuReorder), weightUnit),
        allergens: skuAllergens,
        storageRequirement: skuStorage,
        defaultTolerancePct: Number(skuTolerance) || 0.5,
        activeContentPct: Number(skuActivePct) || 100,
        packingUnit: skuPackingUnit,
        ...(parsedPackKg > 0 ? { bagWeightKg: parsedPackKg } : {}),
        ...(parsedPackKg > 0 && skuPreWeighed ? { preWeighedBag: true } : {}),
        ghsHazards: [skuGhs],
        nutritionPer100g: {
          calories: 0,
          proteinG: 0,
          fatG: 0,
          carbsG: 0,
          sugarG: 0,
          sodiumMg: 0
        }
      });
      await onRefresh();
      setSubTab('materials');
      setShowSkuModal(false);
      setSkuName('');
      setSkuTolerance('0.50');
      setSkuPackingUnit('Bag');
      setSkuPackSize(String(kgToDisplay(25, weightUnit)));
      setSkuPreWeighed(false);
      setSkuAllergens([]);
    } catch (err) {
      setSkuError(err instanceof Error ? err.message : 'Failed to create raw material.');
    } finally {
      setSaving(false);
    }
  };

  const parsedCsvPreview = useMemo(() => {
    if (!csvText.trim()) return { records: [], errors: [], totalRows: 0 };
    return csvKind === 'lots'
      ? parseLotsCsv(csvText, weightUnit, csvDateFormat)
      : parseMaterialsCsv(csvText, weightUnit);
  }, [csvText, csvKind, weightUnit, csvDateFormat]);

  const openCsvImportModal = () => {
    const defaultKind: 'lots' | 'materials' =
      subTab === 'materials' && canImportMaterials
        ? 'materials'
        : canImportLots
        ? 'lots'
        : 'materials';
    setCsvKind(defaultKind);
    setCsvFileName('');
    setCsvText('');
    setCsvError(null);
    setCsvSuccess(null);
    setShowCsvModal(true);
  };

  const handleCsvFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    setCsvError(null);
    setCsvSuccess(null);
    const content = await file.text();
    setCsvText(content);
  };

  const handleDownloadCsvTemplate = () => {
    if (csvKind === 'lots') {
      const sampleSku = db.materials[0]?.sku ?? 'RM-1001';
      downloadCsv(
        `batchledger-lots-template-${weightUnit}.csv`,
        [
          'Lot Code',
          'Material Code',
          'COA Reference',
          'QA Status',
          `Quantity (${weightUnit})`,
          'Received Date',
          'Expiry Date',
          'Storage Zone',
          'QA Notes'
        ],
        [
          [
            `LOT-${sampleSku.replace('RM-', '')}-001`,
            sampleSku,
            'COA-2026-01',
            'Quarantine',
            weightUnit === 'g' ? '25000' : '25',
            new Date().toISOString().slice(0, 10),
            '2027-12-31',
            'Receiving Bay R-01',
            'CSV upload sample'
          ]
        ]
      );
    } else {
      downloadCsv(
        `batchledger-materials-template-${weightUnit}.csv`,
        [
          'Material Code',
          'Material Name',
          'Category',
          'Packing Unit',
          `Packing Size (${weightUnit})`,
          'Storage Requirement',
          'Default Tolerance (%)',
          'Active Content (%)',
          `Reorder Point (${weightUnit})`,
          'Allergens',
          'GHS Hazard'
        ],
        [
          [
            'RM-7010',
            'Refined Cane Sugar',
            'Sweeteners',
            'Bag',
            weightUnit === 'g' ? '50000' : '50',
            'Dry (<55% RH)',
            '0.50',
            '100',
            weightUnit === 'g' ? '100000' : '100',
            '',
            'None'
          ]
        ]
      );
    }
  };

  const handleExecuteCsvImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setCsvError(null);
    setCsvSuccess(null);
    if (parsedCsvPreview.records.length === 0) {
      setCsvError(
        parsedCsvPreview.errors[0] || 'No valid rows found in CSV. Upload or paste a CSV file first.'
      );
      return;
    }
    setCsvImporting(true);
    try {
      const res = await api.importData({
        kind: csvKind,
        records: parsedCsvPreview.records,
        operator: activeUser.name
      });
      await onRefresh();
      setSubTab(csvKind === 'lots' ? 'lots' : 'materials');
      const skippedText =
        res.skippedCount && res.skippedCount > 0
          ? ` (${res.skippedCount} skipped${res.errors?.length ? `: ${res.errors[0]}` : ''})`
          : '';
      setCsvSuccess(
        `Imported ${res.importedCount} ${csvKind === 'lots' ? 'inventory lot' : 'raw material'}(s)${skippedText}.`
      );
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : 'CSV import failed.');
    } finally {
      setCsvImporting(false);
    }
  };

  const exportInventoryCsv = () => {
    const dec = weightUnit === 'g' ? 1 : 3;
    if (subTab === 'materials') {
      downloadCsv(
        `batchledger-materials-${new Date().toISOString().slice(0, 10)}.csv`,
        [
          'Material Code',
          'Material Name',
          'Category',
          'Packing Unit',
          `Packing Size (${weightUnit})`,
          'Pre-Weighed Pack',
          'Storage Requirement',
          'Default Tolerance (%)',
          'Active Content (%)',
          `Reorder Point (${weightUnit})`,
          'Allergens',
          'GHS Hazard'
        ],
        filteredMaterials.map((m) => [
          m.sku,
          m.name,
          m.category,
          m.packingUnit ?? '',
          m.bagWeightKg && m.bagWeightKg > 0
            ? kgToDisplay(m.bagWeightKg, weightUnit).toFixed(weightUnit === 'g' ? 0 : 2)
            : '',
          m.preWeighedBag ? 'Yes' : 'No',
          m.storageRequirement,
          (m.defaultTolerancePct ?? 0.5).toFixed(2),
          String(m.activeContentPct ?? 100),
          kgToDisplay(m.reorderPointKg, weightUnit).toFixed(dec),
          m.allergens.join('; '),
          (m.ghsHazards ?? ['None']).join('; ')
        ])
      );
      return;
    }
    downloadCsv(
      `batchledger-lots-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Lot Code',
        'Material Code',
        'Material Name',
        'COA Reference',
        'QA Status',
        `Available (${weightUnit})`,
        `Reserved (${weightUnit})`,
        `Unreserved (${weightUnit})`,
        'Expiry Date',
        'Storage Zone'
      ],
      filteredLots.map((l) => {
        const mat = db.materials.find((m) => m.id === l.materialId);
        return [
          l.lotCode,
          mat?.sku ?? '',
          mat?.name ?? '',
          l.coaNumber,
          l.qaStatus,
          kgToDisplay(l.qtyAvailableKg, weightUnit).toFixed(dec),
          kgToDisplay(l.qtyReservedKg, weightUnit).toFixed(dec),
          kgToDisplay(Math.max(0, l.qtyAvailableKg - l.qtyReservedKg), weightUnit).toFixed(dec),
          l.expiryDate,
          l.storageZone
        ];
      })
    );
  };

  return (
    <div className="space-y-6">
      {/* Touch Toolbar */}
      <div className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-3 border border-slate-300 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded w-fit max-w-full overflow-x-auto shrink-0">
            {(
              [
                ['lots', 'Active Lots (FEFO)'],
                ['materials', 'Raw Materials'],
                ['ledger', 'Mass-Balance Ledger']
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSubTab(key)}
                className={`touch-key inline-flex items-center justify-center px-3.5 py-2 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 ${
                  subTab === key ? 'bg-[#0047B3] text-white' : 'text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {subTab === 'lots' && (
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded w-fit shrink-0">
              {(['All', 'Released', 'Quarantine', 'Hold'] as const).map((st) => {
                const count =
                  st === 'All' ? allLots.length : allLots.filter((l) => l.qaStatus === st).length;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`touch-key inline-flex items-center justify-center px-3 py-2 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                      statusFilter === st ? 'bg-[#0047B3] text-white' : 'text-slate-700 hover:bg-slate-200/70'
                    }`}
                  >
                    {st} ({count})
                  </button>
                );
              })}
            </div>
          )}
          {subTab === 'ledger' && (
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded w-fit shrink-0">
              {(['All', 'Receive', 'Batch Consume', 'QA Adjustment', 'Scrap / Waste'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => void handleMovementFilterChange(tp)}
                  className={`touch-key inline-flex items-center justify-center px-3 py-2 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 ${
                    movementTypeFilter === tp
                      ? 'bg-[#0047B3] text-white'
                      : 'text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  {tp}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {subTab !== 'ledger' && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search lot, COA, material, zone..."
                className="touch-key w-60 pl-8 pr-8 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0047B3]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear inventory search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={exportInventoryCsv}
            className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          {canImportCsv && (
            <button
              type="button"
              onClick={openCsvImportModal}
              className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/35 hover:bg-blue-100 rounded whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import CSV</span>
            </button>
          )}
          {canCreateSku && (
            <button
              type="button"
              onClick={() => {
                setSkuReorder(String(kgToDisplay(50, weightUnit)));
                setSkuError(null);
                setShowSkuModal(true);
              }}
              className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Material</span>
            </button>
          )}
          {canReceiveLot && (
            <button
              type="button"
              onClick={() => openReceiveModal()}
              className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Receive Lot</span>
            </button>
          )}
        </div>
      </div>

      {paginationError && (
        <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
          {paginationError}
        </div>
      )}

      {/* Lots Table */}
      {subTab === 'lots' && (
        <section className="border border-slate-300 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-600 bg-slate-50">
                <th className="py-3 px-4">Lot Code &amp; COA</th>
                <th className="py-3 px-4">Raw Material</th>
                <th className="py-3 px-4">Storage Zone</th>
                <th className="py-3 px-4">Expiry (FEFO)</th>
                <th className="py-3 px-4 text-right">On Hand</th>
                <th className="py-3 px-4 text-right">Reserved</th>
                <th className="py-3 px-4 text-right">Free Stock</th>
                <th className="py-3 px-4">QA Status</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {filteredLots.map((lot) => {
                const mat = db.materials.find((m) => m.id === lot.materialId);
                const freeKg = Math.max(0, lot.qtyAvailableKg - lot.qtyReservedKg);
                const dLeft = daysUntil(lot.expiryDate);
                return (
                  <tr key={lot.id} className="hover:bg-blue-50/40">
                    <td className="py-3 px-4">
                      <div className="font-mono text-xs font-semibold text-slate-900">
                        {lot.lotCode}
                      </div>
                      <div className="font-mono text-xs text-slate-500 mt-0.5">
                        {lot.coaNumber}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{mat?.name ?? lot.materialId}</div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        <span className="font-mono">{mat?.sku}</span>
                        {mat && mat.allergens.length > 0 && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className="text-amber-700 font-medium">
                              {mat.allergens.join(', ')}
                            </span>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      <div className="text-slate-900 font-medium">{lot.storageZone}</div>
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums">
                      <div className="text-slate-900">{lot.expiryDate}</div>
                      <div className={dLeft <= 30 ? 'text-red-700 font-semibold' : dLeft <= 90 ? 'text-amber-700 font-semibold' : 'text-slate-500'}>
                        {dLeft}d remaining
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatKg(lot.qtyAvailableKg, 2, weightUnit)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-500">
                      {formatKg(lot.qtyReservedKg, 2, weightUnit)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#0047B3]">
                      {formatKg(freeKg, 2, weightUnit)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusLabel status={lot.qaStatus} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      {canLotQa ? (
                        <button
                          type="button"
                          onClick={() => openQaModal(lot)}
                          className="touch-key inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded whitespace-nowrap"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>QA / Adjust</span>
                        </button>
                      ) : (
                        <span className="text-xs text-slate-500">QA / Admin only</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filteredLots.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-sm text-slate-600 space-y-2">
                    <div>No inventory lots match your current filter.</div>
                    {(statusFilter !== 'All' || search.trim() !== '') && (
                      <button
                        type="button"
                        onClick={() => {
                          setStatusFilter('All');
                          setSearch('');
                        }}
                        className="touch-key px-3 py-1.5 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded"
                      >
                        Reset Filters
                      </button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {lotsHasMore && (
            <div className="p-3 border-t border-slate-200 bg-slate-50 flex justify-center">
              <button
                type="button"
                disabled={loadingMoreLots}
                onClick={() => void handleLoadMoreLots()}
                className="touch-key px-4 py-2 text-xs font-semibold text-[#0047B3] bg-white border border-slate-300 hover:border-[#0047B3] rounded disabled:opacity-50"
              >
                {loadingMoreLots ? 'Loading Lots...' : 'Load More Inventory Lots'}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Raw Material SKUs */}
      {subTab === 'materials' && (
        <section className="border border-slate-300 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-600 bg-slate-50">
                <th className="py-3 px-4">Material Code &amp; Ingredient</th>
                <th className="py-3 px-4">Packing Size</th>
                <th className="py-3 px-4">Category &amp; Storage</th>
                <th className="py-3 px-4">Allergens &amp; GHS</th>
                <th className="py-3 px-4 text-right">Default Tol</th>
                <th className="py-3 px-4 text-right">Reorder Point</th>
                <th className="py-3 px-4 text-right">Unreserved Released</th>
                <th className="py-3 px-4 text-right">Quarantine</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {filteredMaterials.map((mat) => {
                const stock = getMaterialStockSummary(mat.id, db.lots);
                const belowReorder = stock.unreservedReleasedKg < mat.reorderPointKg;
                const matTol = mat.defaultTolerancePct ?? 0.5;
                const packLabel = formatPackingSize(mat.bagWeightKg, mat.packingUnit, weightUnit);
                const packStockLabel = formatPackCount(
                  stock.unreservedReleasedKg,
                  mat.bagWeightKg,
                  mat.packingUnit
                );
                return (
                  <tr key={mat.id} className="hover:bg-blue-50/40">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{mat.name}</div>
                      <div className="font-mono text-xs text-slate-500 mt-0.5">
                        {mat.sku} · {stock.lotCount} active lots
                        {mat.activeContentPct !== undefined && mat.activeContentPct < 100 && (
                          <span className="text-[#0047B3] font-semibold"> · {mat.activeContentPct}% active</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      {packLabel ? (
                        <div>
                          <div className="font-mono font-semibold text-slate-900">{packLabel}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {packStockLabel ? `≈ ${packStockLabel}` : 'Standard pack'}
                            {mat.preWeighedBag ? ' · Pre-weighed' : ''}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">Not set</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      <div>{mat.category}</div>
                      <div className="text-slate-500 mt-0.5">{mat.storageRequirement}</div>
                    </td>
                    <td className="py-3 px-4 text-xs space-y-1">
                      <div>
                        {mat.allergens.length > 0 ? (
                          <span className="font-medium text-amber-700">{mat.allergens.join(', ')}</span>
                        ) : (
                          <span className="text-slate-500">None</span>
                        )}
                      </div>
                      {(mat.ghsHazards ?? []).filter((g) => g !== 'None').length > 0 && (
                        <div className="flex flex-wrap gap-2 bg-slate-50 border border-slate-200 px-2 py-1 rounded inline-flex">
                          {(mat.ghsHazards ?? [])
                            .filter((g) => g !== 'None')
                            .map((hz) => (
                              <GhsDiamondIcon key={hz} hazard={hz} />
                            ))}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#0047B3] whitespace-nowrap">
                      ±{matTol.toFixed(2)}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                      {formatKg(mat.reorderPointKg, 0, weightUnit)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                        belowReorder ? 'text-amber-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatKg(stock.unreservedReleasedKg, 2, weightUnit)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatKg(stock.quarantineKg, 2, weightUnit)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        {canEditMaterialSpecs && (
                          <button
                            type="button"
                            onClick={() => openEditMaterialModal(mat)}
                            className="touch-key inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-[#0047B3] hover:text-[#0047B3] rounded whitespace-nowrap"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                        )}
                        {canReceiveLot ? (
                          <button
                            type="button"
                            onClick={() => openReceiveModal(mat.id)}
                            className="touch-key px-3 py-1.5 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded whitespace-nowrap"
                          >
                            + Receive Lot
                          </button>
                        ) : !canEditMaterialSpecs ? (
                          <span className="text-xs text-slate-500">Read-only</span>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredMaterials.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-sm text-slate-600 space-y-2">
                    <div>No raw materials match your current filter.</div>
                    {search.trim() !== '' && (
                      <button
                        type="button"
                        onClick={() => setSearch('')}
                        className="touch-key px-3 py-1.5 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded"
                      >
                        Clear Search
                      </button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* Mass-Balance Ledger */}
      {subTab === 'ledger' && (
        <section className="border border-slate-300 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-600 bg-slate-50">
                <th className="py-3 px-4">Timestamp</th>
                <th className="py-3 px-4">Movement Type</th>
                <th className="py-3 px-4">Lot Code</th>
                <th className="py-3 px-4">Material</th>
                <th className="py-3 px-4 text-right">Delta ({weightUnit})</th>
                <th className="py-3 px-4 text-right">Balance After</th>
                <th className="py-3 px-4">Reference &amp; Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {allMovements.map((m) => (
                <tr key={m.id} className="hover:bg-blue-50/40">
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {m.timestamp.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                    {m.type}
                  </td>
                  <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                    {m.lotCode}
                  </td>
                  <td className="py-3 px-4 text-slate-700">{m.materialName}</td>
                  <td
                    className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                      m.deltaKg >= 0 ? 'text-emerald-700' : 'text-slate-900'
                    }`}
                  >
                    {m.deltaKg >= 0 ? `+${formatWeightNumber(m.deltaKg, weightUnit, 3)}` : formatWeightNumber(m.deltaKg, weightUnit, 3)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                    {formatWeight(m.balanceAfterKg, weightUnit, 3)}
                  </td>
                  <td className="py-3 px-4 text-slate-600">
                    <span className="font-mono font-semibold text-slate-800">{m.referenceId}</span> · {m.operator} —{' '}
                    {m.notes}
                  </td>
                </tr>
              ))}
              {allMovements.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-slate-500">
                    {loadingMoreMovements ? 'Loading movements...' : 'No stock movements match this filter.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {movementsHasMore && (
            <div className="p-3 border-t border-slate-200 bg-slate-50 flex justify-center">
              <button
                type="button"
                disabled={loadingMoreMovements}
                onClick={() => void handleLoadMoreMovements()}
                className="touch-key px-4 py-2 text-xs font-semibold text-[#0047B3] bg-white border border-slate-300 hover:border-[#0047B3] rounded disabled:opacity-50"
              >
                {loadingMoreMovements ? 'Loading Movements...' : 'Load Older Stock Movements'}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Receive Lot Modal */}
      {showReceiveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden max-w-xl w-full max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between text-white">
              <h2 className="text-base font-display font-semibold text-white">Receive Raw Material Lot</h2>
              <button
                type="button"
                onClick={() => setShowReceiveModal(false)}
                className="touch-key px-3 py-1.5 text-xs font-semibold text-blue-100 hover:text-white"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleReceiveLot} className="p-6 overflow-y-auto space-y-4">
              {recError && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {recError}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Raw Material</label>
                <select
                  value={recMaterialId}
                  onChange={(e) => setRecMaterialId(e.target.value)}
                  className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                >
                  {db.materials.map((m) => {
                    const packStr = formatPackingSize(m.bagWeightKg, m.packingUnit, weightUnit);
                    return (
                      <option key={m.id} value={m.id}>
                        {m.sku} — {m.name}
                        {packStr ? ` (${packStr})` : ''}
                      </option>
                    );
                  })}
                </select>
                {(() => {
                  const recMat = db.materials.find((m) => m.id === recMaterialId);
                  if (!recMat?.bagWeightKg || recMat.bagWeightKg <= 0) return null;
                  const unitLabel = recMat.packingUnit ?? 'Bag';
                  const packStr = formatPackingSize(recMat.bagWeightKg, unitLabel, weightUnit);
                  const qtyKg = displayToKg(Number(recQtyKg) || 0, weightUnit);
                  const packCountStr = formatPackCount(qtyKg, recMat.bagWeightKg, unitLabel);
                  return (
                    <div className="mt-2 p-2.5 bg-blue-50/70 border border-blue-200 rounded flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-slate-700">
                        Standard Pack: <span className="font-mono font-semibold text-[#0047B3]">{packStr}</span>
                        {packCountStr && (
                          <span className="ml-2 font-mono text-slate-600">(= {packCountStr})</span>
                        )}
                      </span>
                      <div className="flex flex-wrap items-center gap-1">
                        {[1, 5, 10, 20].map((cnt) => (
                          <button
                            key={cnt}
                            type="button"
                            onClick={() =>
                              setRecQtyKg(
                                String(
                                  Number(
                                    kgToDisplay(cnt * (recMat.bagWeightKg ?? 0), weightUnit).toFixed(
                                      weightUnit === 'g' ? 0 : 3
                                    )
                                  )
                                )
                              )
                            }
                            className="px-2 py-1 text-[11px] font-mono font-semibold bg-white border border-blue-300 text-[#0047B3] hover:bg-blue-100 rounded"
                          >
                            {cnt} {cnt === 1 ? unitLabel : `${unitLabel}s`}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Internal Lot Code</label>
                  <input
                    required
                    value={recLotCode}
                    onChange={(e) => setRecLotCode(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">COA Number</label>
                  <input
                    value={recCoa}
                    onChange={(e) => setRecCoa(e.target.value)}
                    placeholder="COA-1029 (optional)"
                    className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Received Date</label>
                  <input
                    required
                    type="date"
                    value={recReceivedDate}
                    onChange={(e) => setRecReceivedDate(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Date</label>
                  <input
                    required
                    type="date"
                    value={recExpiryDate}
                    onChange={(e) => setRecExpiryDate(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Quantity ({weightUnit})</label>
                  <input
                    required
                    type="number"
                    step={weightUnit === 'g' ? '1' : '0.001'}
                    min={weightUnit === 'g' ? '1' : '0.001'}
                    value={recQtyKg}
                    onChange={(e) => setRecQtyKg(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Initial QA Status</label>
                  <select
                    value={recQaStatus}
                    onChange={(e) => setRecQaStatus(e.target.value as QaStatus)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  >
                    <option value="Quarantine">Quarantine (Awaiting Lab)</option>
                    {canLotQa && <option value="Released">Released (COA Verified)</option>}
                    <option value="Hold">Hold</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Storage Zone</label>
                  <input
                    required
                    value={recZone}
                    onChange={(e) => setRecZone(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Receiving Operator &amp; Inspection Notes
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    required
                    value={recOperator}
                    onChange={(e) => setRecOperator(e.target.value)}
                    placeholder="Operator"
                    className="touch-key px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  />
                  <input
                    value={recNotes}
                    onChange={(e) => setRecNotes(e.target.value)}
                    placeholder="Seal intact, weight check OK..."
                    className="touch-key col-span-2 px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowReceiveModal(false)}
                  className="touch-key px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="touch-key px-5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-50"
                >
                  {saving ? 'Logging...' : 'Log Lot Receipt'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QA Disposition Modal */}
      {qaLot && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden max-w-lg w-full">
            <div className="px-6 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between text-white">
              <div>
                <h2 className="text-base font-display font-semibold text-white">QA Disposition &amp; Stock Adjustment</h2>
                <p className="text-xs font-mono text-blue-100 mt-0.5">
                  {qaLot.lotCode} · Available: {formatWeight(qaLot.qtyAvailableKg, weightUnit, 3)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQaLot(null)}
                className="touch-key px-3 py-1.5 text-xs font-semibold text-blue-100 hover:text-white"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSaveQa} className="p-6 space-y-4">
              {qaError && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {qaError}
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">QA Status</label>
                  <select
                    value={qaNewStatus}
                    onChange={(e) => setQaNewStatus(e.target.value as QaStatus)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  >
                    <option value="Released">Released</option>
                    <option value="Quarantine">Quarantine</option>
                    <option value="Hold">Hold</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">QA Officer</label>
                  <input
                    required
                    value={qaVerifier}
                    onChange={(e) => setQaVerifier(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">QA Verification Notes</label>
                <input
                  value={qaNotes}
                  onChange={(e) => setQaNotes(e.target.value)}
                  placeholder="COA specs verified, micro clearance passed..."
                  className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                />
              </div>
              <div className="pt-3 border-t border-slate-200 grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Stock Adjustment Delta ({weightUnit})
                  </label>
                  <input
                    type="number"
                    step={weightUnit === 'g' ? '1' : '0.001'}
                    value={adjustDelta}
                    onChange={(e) => setAdjustDelta(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                  <span className="text-[11px] text-slate-500">Use negative for scrap/loss</span>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Adjustment Reason
                  </label>
                  <input
                    value={adjustReason}
                    onChange={(e) => setAdjustReason(e.target.value)}
                    placeholder="Cycle count / Lab sample"
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setQaLot(null)}
                  className="touch-key px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="touch-key px-5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-50"
                >
                  {saving ? 'Updating...' : 'Save Disposition'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create New SKU Modal */}
      {showSkuModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden max-w-lg w-full">
            <div className="px-6 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between text-white">
              <h2 className="text-base font-display font-semibold text-white">Register Raw Material</h2>
              <button
                type="button"
                onClick={() => setShowSkuModal(false)}
                className="touch-key px-3 py-1.5 text-xs font-semibold text-blue-100 hover:text-white"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCreateSku} className="p-6 space-y-4">
              {skuError && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {skuError}
                </div>
              )}
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Material Code</label>
                  <input
                    required
                    value={skuCode}
                    onChange={(e) => setSkuCode(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Material Name</label>
                  <input
                    required
                    value={skuName}
                    onChange={(e) => setSkuName(e.target.value)}
                    placeholder="e.g., Organic Pea Protein 80%"
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <select
                    value={skuCategory}
                    onChange={(e) => setSkuCategory(e.target.value as MaterialCategory)}
                    className="touch-key w-full px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Reorder ({weightUnit})</label>
                  <input
                    required
                    type="number"
                    step={weightUnit === 'g' ? '100' : '1'}
                    min="0"
                    value={skuReorder}
                    onChange={(e) => setSkuReorder(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
              </div>
              <div className="p-3.5 border border-slate-200 bg-slate-50 rounded space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-900">
                    Packing Size &amp; Container
                  </label>
                  <span className="font-mono text-xs font-semibold text-[#0047B3]">
                    {skuPackingUnit === 'Bulk'
                      ? 'Bulk'
                      : Number(skuPackSize) > 0
                      ? `${skuPackSize} ${weightUnit} / ${skuPackingUnit}`
                      : 'Optional'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PACKING_PRESETS.map((preset) => {
                    const presetDisplay = kgToDisplay(preset.weightKg, weightUnit);
                    const active =
                      skuPackingUnit === preset.unit &&
                      Math.abs((Number(skuPackSize) || 0) - presetDisplay) < 0.01;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setSkuPackingUnit(preset.unit);
                          setSkuPackSize(String(presetDisplay));
                        }}
                        className={`px-2.5 py-1 text-[11px] font-mono font-semibold rounded border transition-colors ${
                          active
                            ? 'bg-[#0047B3] border-[#003380] text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:border-[#0047B3]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Container Type
                    </label>
                    <select
                      value={skuPackingUnit}
                      onChange={(e) => setSkuPackingUnit(e.target.value as PackingUnit)}
                      className="touch-key w-full px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
                    >
                      {PACKING_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Net Weight per {skuPackingUnit} ({weightUnit})
                    </label>
                    <input
                      type="number"
                      disabled={skuPackingUnit === 'Bulk'}
                      step="any"
                      min="0.001"
                      value={skuPackingUnit === 'Bulk' ? '' : skuPackSize}
                      onChange={(e) => setSkuPackSize(e.target.value)}
                      placeholder={skuPackingUnit === 'Bulk' ? 'Bulk / Silo' : weightUnit === 'g' ? '25000' : '25 or 50'}
                      className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100"
                    />
                  </div>
                </div>
                {skuPackingUnit !== 'Bulk' && Number(skuPackSize) > 0 && (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={skuPreWeighed}
                      onChange={(e) => setSkuPreWeighed(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-400 text-[#0047B3]"
                    />
                    <span>Pre-weighed supplier pack (eligible for whole-{skuPackingUnit.toLowerCase()} dosing)</span>
                  </label>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Storage Requirement
                </label>
                <select
                  value={skuStorage}
                  onChange={(e) => setSkuStorage(e.target.value as StorageRequirement)}
                  className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                >
                  {STORAGE_REQS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Declared Allergens (Top-9)
                </label>
                <div className="flex flex-wrap gap-2">
                  {ALLERGENS.map((al) => {
                    const checked = skuAllergens.includes(al);
                    return (
                      <button
                        key={al}
                        type="button"
                        onClick={() =>
                          setSkuAllergens((prev) =>
                            checked ? prev.filter((x) => x !== al) : [...prev, al]
                          )
                        }
                        className={`touch-key px-3 py-1.5 text-xs rounded border transition-colors ${
                          checked
                            ? 'bg-amber-100 border-amber-500 text-amber-900 font-semibold'
                            : 'bg-white border-slate-300 text-slate-700 hover:border-slate-500'
                        }`}
                      >
                        {al}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Default Tolerance (±%)
                  </label>
                  <input
                    required
                    type="number"
                    step="0.01"
                    min="0.01"
                    max="25"
                    value={skuTolerance}
                    onChange={(e) => setSkuTolerance(e.target.value)}
                    className="touch-key w-full h-11 px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Active Content / Potency (%)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    max="100"
                    value={skuActivePct}
                    onChange={(e) => setSkuActivePct(e.target.value)}
                    className="touch-key w-full h-11 px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    GHS Hazard Classification
                  </label>
                  <select
                    value={skuGhs}
                    onChange={(e) => setSkuGhs(e.target.value as GhsHazard)}
                    className="touch-key w-full h-11 px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  >
                    <option value="None">None (Standard Food Grade)</option>
                    <option value="Irritant">Irritant (Dust / Acid)</option>
                    <option value="Flammable">Flammable (Solvent / Extract)</option>
                    <option value="Corrosive">Corrosive</option>
                    <option value="Health Hazard">Health Hazard</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowSkuModal(false)}
                  className="touch-key px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="touch-key px-5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-50"
                >
                  {saving ? 'Creating...' : 'Create Material'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Raw Material Tolerance & Specs Modal */}
      {editingMat && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden max-w-lg w-full">
            <div className="px-6 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between text-white">
              <div>
                <h2 className="text-base font-display font-semibold text-white">
                  Edit Raw Material
                </h2>
                <p className="text-xs font-mono text-blue-100 mt-0.5">
                  {editingMat.sku} · {editingMat.category}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingMat(null)}
                className="touch-key px-3 py-1.5 text-xs font-semibold text-blue-100 hover:text-white"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSaveEditMaterial} className="p-6 space-y-4">
              {editMatError && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {editMatError}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Raw Material Name
                </label>
                <input
                  required
                  value={editMatName}
                  onChange={(e) => setEditMatName(e.target.value)}
                  className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                />
              </div>

              <div className="p-4 border border-slate-200 bg-slate-50 rounded space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-900">
                    Individual Weighing Tolerance (±%)
                  </label>
                  <span className="font-mono text-xs font-semibold text-[#0047B3]">
                    ±{(Number(editMatTol) || 0).toFixed(2)}%
                  </span>
                </div>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="25"
                  value={editMatTol}
                  onChange={(e) => setEditMatTol(e.target.value)}
                  className="touch-key w-full px-3 py-2 text-base font-mono tabular-nums font-semibold border border-slate-300 rounded bg-white text-slate-900"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 mr-1">Quick presets:</span>
                  {[0.05, 0.1, 0.2, 0.3, 0.5, 1.0, 2.0].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setEditMatTol(String(preset))}
                      className={`px-2.5 py-1 text-xs font-mono font-semibold rounded border transition-colors ${
                        Math.abs(Number(editMatTol) - preset) < 0.001
                          ? 'bg-[#0047B3] border-[#003380] text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:border-[#0047B3]'
                      }`}
                    >
                      ±{preset}%
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editSyncDrafts}
                    onChange={(e) => setEditSyncDrafts(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-400 text-[#0047B3]"
                  />
                  <span>Also apply this tolerance to Draft recipes using {editingMat.sku}</span>
                </label>
              </div>

              <div className="p-3.5 border border-slate-200 bg-slate-50 rounded space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-900">
                    Packing Size &amp; Container
                  </label>
                  <span className="font-mono text-xs font-semibold text-[#0047B3]">
                    {editMatPackingUnit === 'Bulk'
                      ? 'Bulk'
                      : Number(editMatPackSize) > 0
                      ? `${editMatPackSize} ${weightUnit} / ${editMatPackingUnit}`
                      : 'Not set'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PACKING_PRESETS.map((preset) => {
                    const presetDisplay = kgToDisplay(preset.weightKg, weightUnit);
                    const active =
                      editMatPackingUnit === preset.unit &&
                      Math.abs((Number(editMatPackSize) || 0) - presetDisplay) < 0.01;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setEditMatPackingUnit(preset.unit);
                          setEditMatPackSize(String(presetDisplay));
                        }}
                        className={`px-2.5 py-1 text-[11px] font-mono font-semibold rounded border transition-colors ${
                          active
                            ? 'bg-[#0047B3] border-[#003380] text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:border-[#0047B3]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Container Type
                    </label>
                    <select
                      value={editMatPackingUnit}
                      onChange={(e) => setEditMatPackingUnit(e.target.value as PackingUnit)}
                      className="touch-key w-full px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
                    >
                      {PACKING_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Net Weight per {editMatPackingUnit} ({weightUnit})
                    </label>
                    <input
                      type="number"
                      disabled={editMatPackingUnit === 'Bulk'}
                      step="any"
                      min="0.001"
                      value={editMatPackingUnit === 'Bulk' ? '' : editMatPackSize}
                      onChange={(e) => setEditMatPackSize(e.target.value)}
                      placeholder={editMatPackingUnit === 'Bulk' ? 'Bulk / Silo' : weightUnit === 'g' ? '25000' : '25 or 50'}
                      className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100"
                    />
                  </div>
                </div>
                {editMatPackingUnit !== 'Bulk' && Number(editMatPackSize) > 0 && (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={editMatPreWeighed}
                      onChange={(e) => setEditMatPreWeighed(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-400 text-[#0047B3]"
                    />
                    <span>Pre-weighed supplier pack (eligible for whole-{editMatPackingUnit.toLowerCase()} dosing)</span>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Reorder Point ({weightUnit})
                  </label>
                  <input
                    required
                    type="number"
                    step={weightUnit === 'g' ? '100' : '1'}
                    min="0"
                    value={editMatReorder}
                    onChange={(e) => setEditMatReorder(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Active Content (%)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    max="100"
                    value={editMatActivePct}
                    onChange={(e) => setEditMatActivePct(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Storage Requirement
                  </label>
                  <select
                    value={editMatStorage}
                    onChange={(e) => setEditMatStorage(e.target.value as StorageRequirement)}
                    className="touch-key w-full px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
                  >
                    {STORAGE_REQS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingMat(null)}
                  className="touch-key px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="touch-key px-5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Upload Modal */}
      {showCsvModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden max-w-2xl w-full max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between text-white">
              <div>
                <h2 className="text-base font-display font-semibold text-white">
                  Import Inventory via CSV
                </h2>
                <p className="text-xs text-blue-100 mt-0.5">
                  Upload a .csv file or paste CSV rows to bulk register materials or receive lots
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCsvModal(false)}
                className="touch-key px-3 py-1.5 text-xs font-semibold text-blue-100 hover:text-white"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleExecuteCsvImport} className="p-6 overflow-y-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded">
                  {canImportLots && (
                    <button
                      type="button"
                      onClick={() => {
                        setCsvKind('lots');
                        setCsvError(null);
                        setCsvSuccess(null);
                      }}
                      className={`touch-key px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                        csvKind === 'lots'
                          ? 'bg-[#0047B3] text-white'
                          : 'text-slate-700 hover:bg-slate-200/70'
                      }`}
                    >
                      Inventory Lots (CSV)
                    </button>
                  )}
                  {canImportMaterials && (
                    <button
                      type="button"
                      onClick={() => {
                        setCsvKind('materials');
                        setCsvError(null);
                        setCsvSuccess(null);
                      }}
                      className={`touch-key px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                        csvKind === 'materials'
                          ? 'bg-[#0047B3] text-white'
                          : 'text-slate-700 hover:bg-slate-200/70'
                      }`}
                    >
                      Raw Materials (CSV)
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {csvKind === 'lots' && (
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                      <span className="font-medium">Slash Date:</span>
                      <select
                        value={csvDateFormat}
                        onChange={(e) => setCsvDateFormat(e.target.value as CsvDateFormat)}
                        className="touch-key px-2 py-1.5 text-xs border border-slate-300 rounded bg-white text-slate-900"
                      >
                        <option value="DMY">D/M/YYYY</option>
                        <option value="MDY">M/D/YYYY</option>
                      </select>
                    </label>
                  )}
                  <button
                    type="button"
                    onClick={handleDownloadCsvTemplate}
                    className="touch-key inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-[#0047B3] hover:text-[#0047B3] rounded whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Sample CSV</span>
                  </button>
                </div>
              </div>

              {csvSuccess && (
                <div className="p-3 border border-emerald-300 bg-emerald-50 text-xs text-emerald-900 rounded">
                  {csvSuccess}
                </div>
              )}
              {csvError && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {csvError}
                </div>
              )}

              <div className="p-4 border border-dashed border-slate-300 bg-slate-50 rounded space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-800">
                    Select CSV File (.csv)
                  </label>
                  {csvFileName && (
                    <span className="text-xs font-mono text-[#0047B3]">{csvFileName}</span>
                  )}
                </div>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => void handleCsvFileChange(e)}
                  className="block w-full text-xs text-slate-700 file:mr-3 file:py-2 file:px-3.5 file:rounded file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-white file:text-slate-800 hover:file:bg-slate-100 cursor-pointer"
                />
                <p className="text-[11px] text-slate-500">
                  {csvKind === 'lots'
                    ? `Required columns: Lot Code, Material Code, Quantity (${weightUnit}), Expiry Date (YYYY-MM-DD or ${csvDateFormat === 'DMY' ? 'D/M/YYYY' : 'M/D/YYYY'}). Optional: COA Reference, QA Status, Storage Zone.`
                    : `Required columns: Material Code, Material Name. Optional: Category, Packing Unit, Packing Size (${weightUnit}), Storage Requirement, Default Tolerance (%), Active Content (%), Reorder Point (${weightUnit}), Allergens, GHS Hazard.`}
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  CSV Content Preview / Paste
                </label>
                <textarea
                  rows={6}
                  value={csvText}
                  onChange={(e) => {
                    setCsvText(e.target.value);
                    setCsvError(null);
                    setCsvSuccess(null);
                  }}
                  placeholder={
                    csvKind === 'lots'
                      ? `Lot Code,Material Code,COA Reference,QA Status,Quantity (${weightUnit}),Expiry Date,Storage Zone\nLOT-1001-01,RM-1001,COA-9001,Quarantine,50,2027-12-31,Receiving Bay R-01`
                      : `Material Code,Material Name,Category,Packing Unit,Packing Size (${weightUnit}),Storage Requirement,Default Tolerance (%),Active Content (%),Reorder Point (${weightUnit})\nRM-7010,Refined Cane Sugar,Sweeteners,Bag,50,Dry (<55% RH),0.50,100,100`
                  }
                  className="w-full p-3 font-mono text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                />
              </div>

              {csvText.trim() !== '' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">
                      Parsed Preview: {parsedCsvPreview.records.length} valid row(s) of{' '}
                      {parsedCsvPreview.totalRows}
                    </span>
                    {parsedCsvPreview.errors.length > 0 && (
                      <span className="text-amber-700 font-medium">
                        {parsedCsvPreview.errors.length} row issue(s)
                      </span>
                    )}
                  </div>
                  {parsedCsvPreview.errors.length > 0 && (
                    <div className="p-2.5 border border-amber-300 bg-amber-50 text-[11px] text-amber-900 rounded space-y-0.5">
                      {parsedCsvPreview.errors.slice(0, 4).map((errMsg, idx) => (
                        <div key={idx}>{errMsg}</div>
                      ))}
                    </div>
                  )}
                  {parsedCsvPreview.records.length > 0 && (
                    <div className="border border-slate-200 rounded max-h-72 overflow-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 z-10 bg-slate-50">
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            <th className="py-1.5 px-2.5 text-right w-10">#</th>
                            {csvKind === 'lots' ? (
                              <>
                                <th className="py-1.5 px-2.5">Lot Code</th>
                                <th className="py-1.5 px-2.5">Material Code</th>
                                <th className="py-1.5 px-2.5">COA</th>
                                <th className="py-1.5 px-2.5 text-right">Qty ({weightUnit})</th>
                                <th className="py-1.5 px-2.5">Expiry</th>
                                <th className="py-1.5 px-2.5">Status</th>
                              </>
                            ) : (
                              <>
                                <th className="py-1.5 px-2.5">Material Code</th>
                                <th className="py-1.5 px-2.5">Name</th>
                                <th className="py-1.5 px-2.5">Packing</th>
                                <th className="py-1.5 px-2.5">Category</th>
                                <th className="py-1.5 px-2.5 text-right">Tol (%)</th>
                                <th className="py-1.5 px-2.5 text-right">Reorder ({weightUnit})</th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 font-mono">
                          {parsedCsvPreview.records.map((rec, idx) => (
                            <tr key={idx}>
                              <td className="py-1.5 px-2.5 text-right text-slate-400 tabular-nums">
                                {idx + 1}
                              </td>
                              {csvKind === 'lots' ? (
                                <>
                                  <td className="py-1.5 px-2.5 font-semibold">{String(rec.lotCode)}</td>
                                  <td className="py-1.5 px-2.5">{String(rec.sku)}</td>
                                  <td className="py-1.5 px-2.5">{String(rec.coaNumber)}</td>
                                  <td className="py-1.5 px-2.5 text-right tabular-nums">
                                    {formatWeightNumber(Number(rec.qtyInitialKg), weightUnit, 2)}
                                  </td>
                                  <td className="py-1.5 px-2.5">{String(rec.expiryDate)}</td>
                                  <td className="py-1.5 px-2.5">{String(rec.qaStatus)}</td>
                                </>
                              ) : (
                                <>
                                  <td className="py-1.5 px-2.5 font-semibold">{String(rec.sku)}</td>
                                  <td className="py-1.5 px-2.5 font-sans">{String(rec.name)}</td>
                                  <td className="py-1.5 px-2.5 font-mono">
                                    {formatPackingSize(
                                      rec.bagWeightKg ? Number(rec.bagWeightKg) : undefined,
                                      rec.packingUnit ? String(rec.packingUnit) : undefined,
                                      weightUnit
                                    ) ?? '—'}
                                  </td>
                                  <td className="py-1.5 px-2.5 font-sans">{String(rec.category)}</td>
                                  <td className="py-1.5 px-2.5 text-right tabular-nums">
                                    ±{Number(rec.defaultTolerancePct ?? 0.5).toFixed(2)}%
                                  </td>
                                  <td className="py-1.5 px-2.5 text-right tabular-nums">
                                    {formatWeightNumber(Number(rec.reorderPointKg ?? 0), weightUnit, 1)}
                                  </td>
                                </>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCsvModal(false)}
                  className="touch-key px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={csvImporting || parsedCsvPreview.records.length === 0}
                  className="touch-key inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {csvImporting
                      ? 'Importing...'
                      : `Upload ${parsedCsvPreview.records.length} Row(s)`}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}

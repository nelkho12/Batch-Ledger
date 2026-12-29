import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Edit3,
  EyeOff,
  GitBranch,
  History,
  Play,
  Plus,
  Printer,
  RotateCcw,
  Scale,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  XCircle
} from 'lucide-react';
import { api } from '../api/client';
import type {
  CcpStep,
  IngredientStage,
  ManufacturingDatabase,
  Recipe,
  RecipeApprovalHistoryEntry,
  RecipeIngredient,
  RecipeRevisionSnapshot,
  RecipeStatus,
  WorkstationUser
} from '../types';
import {
  computeRecipeMetrics,
  displayToKg,
  downloadCsv,
  formatKg,
  formatWeight,
  formatWeightNumber,
  kgToDisplay
} from '../utils/calculations';
import { parseRecipeIngredientsCsv } from '../utils/csvImport';
import { hasPermission } from '../utils/permissions';
import { StatusLabel } from './StatusLabel';

interface RecipesViewProps {
  db: ManufacturingDatabase;
  activeUser: WorkstationUser;
  onRefresh: () => Promise<void>;
  onStartBatchFromRecipe: (recipeId: string, batchSizeKg: number) => void;
}

const STAGES: IngredientStage[] = ['Dry Blend', 'Wet Emulsion', 'Finish & Inclusion'];
const STATUS_FILTERS: ('All' | RecipeStatus)[] = ['All', 'Approved', 'Pending QA', 'Draft', 'Archived'];
const CATEGORY_OPTIONS_STORAGE_KEY = 'batchledger_recipe_categories_v1';
const CATEGORY_REMOVED_STORAGE_KEY = 'batchledger_recipe_categories_removed_v1';
const DEFAULT_CATEGORY_OPTIONS = [
  'Functional Snack Bars',
  'Bakery & Premixes',
  'Beverage & Hydration Mixes',
  'Protein & Sports Nutrition',
  'Dairy & Emulsions',
  'Confectionery & Chocolates',
  'Sauces, Dressings & Seasonings',
  'Supplements & Nutraceuticals',
  'Dry Blends & Powders',
  'Syrups & Liquid Concentrates'
];

type DetailSubTab = 'spec' | 'versions' | 'approvals';

function suggestNextRevisionLabel(currentRevision: string): string {
  const match = currentRevision.trim().match(/^(.*?)(\d+)(?:\.(\d+))?$/);
  if (match) {
    const prefix = match[1] ?? '';
    const major = Number(match[2]);
    const minor = match[3] !== undefined ? Number(match[3]) : null;
    if (minor !== null && Number.isFinite(minor)) {
      return `${prefix}${major}.${minor + 1}`;
    }
    if (Number.isFinite(major)) {
      return `${prefix}${major + 1}.0`;
    }
  }
  return `${currentRevision.trim()}.1`;
}

function formatAuditTimestamp(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 19)} UTC`;
}

export function RecipesView({
  db,
  activeUser,
  onRefresh,
  onStartBatchFromRecipe
}: RecipesViewProps) {
  const weightUnit = db.systemSettings?.weightUnit ?? 'kg';
  const canEditRecipe = hasPermission(activeUser, 'action:recipeEdit');
  const canApproveRecipe = hasPermission(activeUser, 'action:recipeApprove');
  const canSubmitQa = canEditRecipe || hasPermission(activeUser, 'action:jobDispatch');
  const canManageBatch = hasPermission(activeUser, 'action:batchManage');

  const [selectedId, setSelectedId] = useState<string>(db.recipes[0]?.id ?? '');
  const [scaleUnit, setScaleUnit] = useState<'kg' | 'g' | 'lbs'>(weightUnit);
  const [targetScaleKg, setTargetScaleKg] = useState<number>(
    db.recipes[0]?.standardBatchSizeKg ?? 250
  );
  const [showModal, setShowModal] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<Recipe | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | RecipeStatus>('All');
  const [detailTab, setDetailTab] = useState<DetailSubTab>('spec');

  // Version diff selection
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string>('');

  // Workflow action bar state
  const [workflowComment, setWorkflowComment] = useState('');
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const [workflowError, setWorkflowError] = useState<string | null>(null);
  const [workflowNotice, setWorkflowNotice] = useState<string | null>(null);

  // New Revision / Restore Snapshot modal
  const [showReviseModal, setShowReviseModal] = useState(false);
  const [reviseTargetRev, setReviseTargetRev] = useState('');
  const [reviseSummary, setReviseSummary] = useState('');
  const [restoreSnapshot, setRestoreSnapshot] = useState<RecipeRevisionSnapshot | null>(null);
  const [reviseError, setReviseError] = useState<string | null>(null);
  const [revising, setRevising] = useState(false);

  // Lazy-loaded recipe subcollection history (approvals & revisions)
  const [historyByRecipe, setHistoryByRecipe] = useState<
    Record<string, { approvals: RecipeApprovalHistoryEntry[]; revisions: RecipeRevisionSnapshot[] }>
  >({});

  const filteredRecipes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return db.recipes.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q)
      );
    });
  }, [db.recipes, search, statusFilter]);

  const selectedRecipe =
    db.recipes.find((r) => r.id === selectedId) ?? filteredRecipes[0] ?? db.recipes[0];

  const loadRecipeSubHistory = async (recipeId: string) => {
    try {
      const res = await api.getRecipeHistory(recipeId, { limit: 50 });
      setHistoryByRecipe((prev) => ({
        ...prev,
        [recipeId]: res
      }));
    } catch {
      // Ignore transient fetch errors; in-memory entries still show
    }
  };

  useEffect(() => {
    if (!selectedRecipe?.id) return;
    void loadRecipeSubHistory(selectedRecipe.id);
  }, [selectedRecipe?.id]);

  const mergedVersionSnapshots = useMemo(() => {
    if (!selectedRecipe) return [];
    const fetched = historyByRecipe[selectedRecipe.id]?.revisions ?? [];
    const map = new Map<string, RecipeRevisionSnapshot>();
    for (const snap of selectedRecipe.versionHistory ?? []) map.set(snap.id, snap);
    for (const snap of fetched) {
      if (!map.has(snap.id)) map.set(snap.id, snap);
    }
    return Array.from(map.values());
  }, [selectedRecipe, historyByRecipe]);

  const mergedApprovalHistory = useMemo(() => {
    if (!selectedRecipe) return [];
    const fetched = historyByRecipe[selectedRecipe.id]?.approvals ?? [];
    const map = new Map<string, RecipeApprovalHistoryEntry>();
    for (const entry of selectedRecipe.approvalHistory ?? []) map.set(entry.id, entry);
    for (const entry of fetched) {
      if (!map.has(entry.id)) map.set(entry.id, entry);
    }
    return Array.from(map.values()).sort((a, b) =>
      (b.timestamp || '').localeCompare(a.timestamp || '')
    );
  }, [selectedRecipe, historyByRecipe]);

  useEffect(() => {
    setScaleUnit(weightUnit);
  }, [weightUnit]);

  useEffect(() => {
    if (selectedRecipe) {
      setTargetScaleKg(selectedRecipe.standardBatchSizeKg);
      setSelectedSnapshotId(mergedVersionSnapshots[0]?.id ?? '');
      setWorkflowError(null);
      setWorkflowNotice(null);
      setWorkflowComment('');
    }
  }, [selectedRecipe?.id]);

  useEffect(() => {
    if (mergedVersionSnapshots.length > 0) {
      if (!mergedVersionSnapshots.some((v) => v.id === selectedSnapshotId)) {
        setSelectedSnapshotId(mergedVersionSnapshots[0].id);
      }
    } else {
      setSelectedSnapshotId('');
    }
  }, [mergedVersionSnapshots, selectedSnapshotId]);

  const metrics = useMemo(() => {
    if (!selectedRecipe) return null;
    return computeRecipeMetrics(selectedRecipe, db.materials, db.lots, targetScaleKg);
  }, [selectedRecipe, db.materials, db.lots, targetScaleKg]);

  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formRevision, setFormRevision] = useState('Rev 1.0');
  const [formStatus, setFormStatus] = useState<RecipeStatus>('Draft');
  const [formCategory, setFormCategory] = useState('Functional Snack Bars');
  const [savedCategories, setSavedCategories] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(CATEGORY_OPTIONS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const cleaned = parsed
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .map((item) => item.trim());
          return Array.from(new Set(cleaned));
        }
      }
    } catch {
      // Ignore storage read errors
    }
    return DEFAULT_CATEGORY_OPTIONS;
  });
  const [removedCategories, setRemovedCategories] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(CATEGORY_REMOVED_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return Array.from(
            new Set(
              parsed
                .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
                .map((item) => item.trim().toLowerCase())
            )
          );
        }
      }
    } catch {
      // Ignore storage read errors
    }
    return [];
  });
  const [categoryDropdownOpen, setCategoryDropdownOpen] = useState(false);
  const [editingCategoryOption, setEditingCategoryOption] = useState<string | null>(null);
  const [editingCategoryDraft, setEditingCategoryDraft] = useState('');
  const [newCategoryDraft, setNewCategoryDraft] = useState('');
  const categoryPickerRef = useRef<HTMLDivElement | null>(null);

  const persistRemovedCategories = (next: string[]) => {
    const deduped = Array.from(new Set(next.map((c) => c.trim().toLowerCase()).filter(Boolean)));
    setRemovedCategories(deduped);
    try {
      window.localStorage.setItem(CATEGORY_REMOVED_STORAGE_KEY, JSON.stringify(deduped));
    } catch {
      // Ignore storage write errors
    }
  };

  const categoryOptions = useMemo(() => {
    const removedSet = new Set(removedCategories.map((c) => c.toLowerCase()));
    const merged = [...savedCategories];
    const seen = new Set(merged.map((c) => c.toLowerCase()));
    for (const r of db.recipes) {
      const cat = r.category?.trim();
      const key = cat?.toLowerCase();
      if (cat && key && !seen.has(key) && !removedSet.has(key)) {
        seen.add(key);
        merged.push(cat);
      }
    }
    return merged;
  }, [savedCategories, removedCategories, db.recipes]);

  const persistCategoryOptions = (next: string[]) => {
    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const item of next) {
      const trimmed = item.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(trimmed);
      }
    }
    setSavedCategories(deduped);
    try {
      window.localStorage.setItem(CATEGORY_OPTIONS_STORAGE_KEY, JSON.stringify(deduped));
    } catch {
      // Ignore storage write errors
    }
  };

  const commitEditCategoryOption = () => {
    if (!editingCategoryOption) return;
    const oldVal = editingCategoryOption;
    const newVal = editingCategoryDraft.trim();
    if (!newVal) {
      setEditingCategoryOption(null);
      setEditingCategoryDraft('');
      return;
    }
    const existsInSaved = savedCategories.some((c) => c.toLowerCase() === oldVal.toLowerCase());
    const nextList = existsInSaved
      ? savedCategories.map((c) => (c.toLowerCase() === oldVal.toLowerCase() ? newVal : c))
      : [...savedCategories, newVal];
    persistCategoryOptions(nextList);

    const nextRemoved = removedCategories.filter((c) => c !== newVal.toLowerCase());
    if (oldVal.toLowerCase() !== newVal.toLowerCase()) {
      nextRemoved.push(oldVal.toLowerCase());
    }
    persistRemovedCategories(nextRemoved);

    if (formCategory.trim().toLowerCase() === oldVal.toLowerCase()) {
      setFormCategory(newVal);
    }
    setEditingCategoryOption(null);
    setEditingCategoryDraft('');
  };

  const addCategoryOption = (rawValue: string, closeDropdown = false) => {
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    const alreadyExists = categoryOptions.some((c) => c.toLowerCase() === lower);
    if (!alreadyExists) {
      persistCategoryOptions([trimmed, ...savedCategories]);
    }
    if (removedCategories.includes(lower)) {
      persistRemovedCategories(removedCategories.filter((c) => c !== lower));
    }
    setFormCategory(trimmed);
    setNewCategoryDraft('');
    if (closeDropdown) {
      setCategoryDropdownOpen(false);
    }
  };

  const addCurrentCategoryOption = () => {
    addCategoryOption(formCategory, true);
  };

  const deleteCategoryOption = (optionToDelete: string) => {
    const lower = optionToDelete.trim().toLowerCase();
    persistCategoryOptions(savedCategories.filter((c) => c.toLowerCase() !== lower));
    persistRemovedCategories([...removedCategories, lower]);
    if (editingCategoryOption?.toLowerCase() === lower) {
      setEditingCategoryOption(null);
      setEditingCategoryDraft('');
    }
  };

  useEffect(() => {
    if (!categoryDropdownOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (categoryPickerRef.current && !categoryPickerRef.current.contains(event.target as Node)) {
        setCategoryDropdownOpen(false);
        setEditingCategoryOption(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [categoryDropdownOpen]);

  const [formBatchSize, setFormBatchSize] = useState('250');
  const [formYieldPct, setFormYieldPct] = useState('96.5');
  const [formShelfLife, setFormShelfLife] = useState('180');
  const [formTolerance, setFormTolerance] = useState('±0.5% Macro / ±0.1% Micro');
  const [formScaleClass, setFormScaleClass] = useState('Micro (PR 5220) + Bench (PR 5410)');
  const [formDosingSequence, setFormDosingSequence] = useState('Dry Blend -> Wet Emulsion -> Inclusion');
  const [formContainerTarget, setFormContainerTarget] = useState('250 kg Lined Batch Tote');
  const [formStorage, setFormStorage] = useState('Seal weighed containers immediately; store at 15–22°C.');
  const [formApprovedBy, setFormApprovedBy] = useState('Pending QA Approval');
  const [formIngredients, setFormIngredients] = useState<RecipeIngredient[]>([]);
  const [formCcpSteps, setFormCcpSteps] = useState<CcpStep[]>([]);
  const [formConfidential, setFormConfidential] = useState(false);
  const [formChangeSummary, setFormChangeSummary] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showIngredientCsv, setShowIngredientCsv] = useState(false);
  const [ingredientCsvText, setIngredientCsvText] = useState('');
  const [ingredientCsvFileName, setIngredientCsvFileName] = useState('');
  const [ingredientCsvMode, setIngredientCsvMode] = useState<'replace' | 'append'>('replace');
  const [ingredientCsvNotice, setIngredientCsvNotice] = useState<string | null>(null);
  const [ingredientCsvError, setIngredientCsvError] = useState<string | null>(null);
  const [syncBatchSizeFromCsv, setSyncBatchSizeFromCsv] = useState(true);
  const ingredientCsvInputRef = useRef<HTMLInputElement>(null);

  const openCreateModal = (base?: Recipe, isClone = false) => {
    if (base) {
      setEditingRecipe(isClone ? null : base);
      setFormCode(isClone ? `${base.code}-COPY` : base.code);
      setFormName(isClone ? `${base.name} (Variant)` : base.name);
      setFormRevision(isClone ? 'Rev 1.0' : base.revision);
      setFormStatus(isClone ? 'Draft' : base.status);
      setFormCategory(base.category);
      setFormBatchSize(String(kgToDisplay(base.standardBatchSizeKg, weightUnit)));
      setFormYieldPct(String(base.expectedYieldPct));
      setFormShelfLife(String(base.shelfLifeDays));
      setFormTolerance(base.targetSpecs.weighingTolerance);
      setFormScaleClass(base.targetSpecs.requiredScaleClass);
      setFormDosingSequence(base.targetSpecs.dosingSequence);
      setFormContainerTarget(base.targetSpecs.containerTarget);
      setFormStorage(base.storageInstructions);
      setFormApprovedBy(isClone ? 'Pending QA Approval' : base.approvedBy);
      setFormConfidential(Boolean(base.confidential));
      setFormIngredients(base.ingredients.map((i) => ({ ...i })));
      setFormCcpSteps(base.ccpSteps.map((c) => ({ ...c })));
      setFormChangeSummary(isClone ? `Cloned from ${base.code} (${base.revision})` : '');
    } else {
      setEditingRecipe(null);
      setFormCode('FRM-NEW-001');
      setFormName('');
      setFormRevision('Rev 1.0');
      setFormStatus(canApproveRecipe ? 'Approved' : 'Draft');
      setFormCategory('Functional Snack Bars');
      setFormBatchSize(String(kgToDisplay(250, weightUnit)));
      setFormYieldPct('96.5');
      setFormShelfLife('180');
      setFormTolerance('±0.5% Macro / ±0.1% Micro');
      setFormScaleClass('Micro (PR 5220) + Bench (PR 5410)');
      setFormDosingSequence('Dry Blend -> Wet Emulsion -> Inclusion');
      setFormContainerTarget('250 kg Lined Batch Tote');
      setFormStorage('Seal weighed containers immediately; store at 15–22°C.');
      setFormApprovedBy(canApproveRecipe ? `${activeUser.name} (${activeUser.role})` : 'Pending QA Approval');
      setFormConfidential(false);
      setFormIngredients(
        db.materials[0]
          ? [
              {
                materialId: db.materials[0].id,
                percentage: 100,
                tolerancePct: db.materials[0].defaultTolerancePct ?? 0.5,
                stage: 'Dry Blend'
              }
            ]
          : []
      );
      setFormCcpSteps([
        {
          id: `ccp-${Date.now()}`,
          stepName: 'Scale Zero & Check-Weight Span Verification',
          criticalLimit: 'Deviation ≤ ±1.0 g (Micro) / ±5.0 g (Bench)',
          monitoringMethod: 'F1/M1 Reference Check Weight'
        }
      ]);
      setFormChangeSummary('Initial master formulation release.');
    }
    setCategoryDropdownOpen(false);
    setEditingCategoryOption(null);
    setEditingCategoryDraft('');
    setNewCategoryDraft('');
    setFormError(null);
    setShowIngredientCsv(false);
    setIngredientCsvText('');
    setIngredientCsvFileName('');
    setIngredientCsvMode('replace');
    setIngredientCsvNotice(null);
    setIngredientCsvError(null);
    setSyncBatchSizeFromCsv(true);
    setShowModal(true);
  };

  const totalPct = formIngredients.reduce((s, i) => s + (Number(i.percentage) || 0), 0);

  const parsedIngredientCsv = useMemo(() => {
    if (!ingredientCsvText.trim()) return null;
    return parseRecipeIngredientsCsv(ingredientCsvText, db.materials, weightUnit);
  }, [ingredientCsvText, db.materials, weightUnit]);

  const handleDownloadIngredientTemplate = () => {
    const sampleMats = db.materials.slice(0, 3);
    const sampleRows: (string | number)[][] =
      sampleMats.length >= 3
        ? [
            [sampleMats[0].sku, sampleMats[0].name, 'Dry Blend', 60, sampleMats[0].defaultTolerancePct ?? 0.5],
            [sampleMats[1].sku, sampleMats[1].name, 'Wet Emulsion', 30, sampleMats[1].defaultTolerancePct ?? 0.5],
            [sampleMats[2].sku, sampleMats[2].name, 'Finish & Inclusion', 10, sampleMats[2].defaultTolerancePct ?? 0.5]
          ]
        : sampleMats.length === 2
        ? [
            [sampleMats[0].sku, sampleMats[0].name, 'Dry Blend', 70, sampleMats[0].defaultTolerancePct ?? 0.5],
            [sampleMats[1].sku, sampleMats[1].name, 'Wet Emulsion', 30, sampleMats[1].defaultTolerancePct ?? 0.5]
          ]
        : sampleMats.length === 1
        ? [[sampleMats[0].sku, sampleMats[0].name, 'Dry Blend', 100, sampleMats[0].defaultTolerancePct ?? 0.5]]
        : [
            ['RM-SAMPLE-01', 'Sample Dry Ingredient', 'Dry Blend', 60, 0.5],
            ['RM-SAMPLE-02', 'Sample Wet Ingredient', 'Wet Emulsion', 40, 0.2]
          ];
    downloadCsv(
      'batchledger-formulation-ingredients-template.csv',
      ['Material Code', 'Material Name', 'Stage', 'Formula %', 'Tolerance %'],
      sampleRows
    );
  };

  const handleIngredientCsvFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setIngredientCsvNotice(null);
      setIngredientCsvError('CSV file is too large (max 2 MB).');
      return;
    }
    const content = await file.text();
    setIngredientCsvFileName(file.name);
    setIngredientCsvText(content);
    setIngredientCsvNotice(null);
    setIngredientCsvError(null);
    setShowIngredientCsv(true);
  };

  const handleApplyIngredientCsv = () => {
    if (!parsedIngredientCsv || parsedIngredientCsv.ingredients.length === 0) return;
    setFormIngredients((prev) =>
      ingredientCsvMode === 'append'
        ? [...prev, ...parsedIngredientCsv.ingredients]
        : parsedIngredientCsv.ingredients
    );
    if (
      parsedIngredientCsv.derivedFromWeight &&
      syncBatchSizeFromCsv &&
      parsedIngredientCsv.totalWeightKg &&
      parsedIngredientCsv.totalWeightKg > 0
    ) {
      setFormBatchSize(
        String(Math.round(kgToDisplay(parsedIngredientCsv.totalWeightKg, weightUnit) * 1000) / 1000)
      );
    }
    setIngredientCsvError(null);
    setIngredientCsvNotice(
      `${ingredientCsvMode === 'append' ? 'Added' : 'Loaded'} ${parsedIngredientCsv.ingredients.length} ingredient(s) (${parsedIngredientCsv.totalPct.toFixed(2)}%).`
    );
    setIngredientCsvText('');
    setIngredientCsvFileName('');
    setFormError(null);
  };

  const handleSaveRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (Math.abs(totalPct - 100) > 0.05) {
      setFormError(`Formulation percentages must sum to 100.00% (currently ${totalPct.toFixed(2)}%).`);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        code: formCode,
        name: formName,
        revision: formRevision,
        status: formStatus,
        category: formCategory,
        standardBatchSizeKg: displayToKg(Number(formBatchSize), weightUnit),
        expectedYieldPct: Number(formYieldPct),
        shelfLifeDays: Number(formShelfLife),
        targetSpecs: {
          weighingTolerance: formTolerance,
          requiredScaleClass: formScaleClass,
          dosingSequence: formDosingSequence,
          containerTarget: formContainerTarget
        },
        storageInstructions: formStorage,
        ingredients: formIngredients,
        ccpSteps: formCcpSteps,
        approvedBy: formApprovedBy,
        confidential: formConfidential,
        changeSummary: formChangeSummary.trim() || undefined
      };
      if (editingRecipe) {
        const updated = await api.updateRecipe(editingRecipe.id, payload);
        await onRefresh();
        setSelectedId(updated.id);
        void loadRecipeSubHistory(updated.id);
      } else {
        const created = await api.createRecipe(payload);
        await onRefresh();
        setSelectedId(created.id);
        void loadRecipeSubHistory(created.id);
      }
      setShowModal(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save formulation.');
    } finally {
      setSaving(false);
    }
  };

  const openReviseModal = (snapshot?: RecipeRevisionSnapshot) => {
    if (!selectedRecipe) return;
    setRestoreSnapshot(snapshot ?? null);
    setReviseTargetRev(suggestNextRevisionLabel(selectedRecipe.revision));
    setReviseSummary(
      snapshot
        ? `Restoring ${snapshot.revision} ingredient ratio into new Draft revision.`
        : ''
    );
    setReviseError(null);
    setShowReviseModal(true);
  };

  const handleCreateRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRecipe) return;
    setReviseError(null);
    if (!reviseTargetRev.trim()) {
      setReviseError('Target revision label is required.');
      return;
    }
    setRevising(true);
    try {
      const updated = await api.reviseRecipe(selectedRecipe.id, {
        newRevision: reviseTargetRev.trim(),
        changeSummary: reviseSummary.trim() || undefined,
        restoreFromSnapshotId: restoreSnapshot?.id
      });
      await onRefresh();
      setSelectedId(updated.id);
      void loadRecipeSubHistory(updated.id);
      setShowReviseModal(false);
      setWorkflowNotice(`Created ${updated.revision} in Draft status; prior version archived in Version History.`);
      setDetailTab('versions');
    } catch (err) {
      setReviseError(err instanceof Error ? err.message : 'Failed to create revision.');
    } finally {
      setRevising(false);
    }
  };

  const handleWorkflowTransition = async (
    action: 'submit_qa' | 'approve' | 'reject' | 'archive'
  ) => {
    if (!selectedRecipe) return;
    setWorkflowError(null);
    setWorkflowNotice(null);
    if (action === 'reject' && !workflowComment.trim()) {
      setWorkflowError('Enter a QA review comment before returning this formulation to Draft.');
      return;
    }
    setWorkflowBusy(true);
    try {
      const updated = await api.transitionRecipeWorkflow(selectedRecipe.id, {
        action,
        comment: workflowComment.trim() || undefined
      });
      await onRefresh();
      setSelectedId(updated.id);
      void loadRecipeSubHistory(updated.id);
      setWorkflowComment('');
      const labels: Record<typeof action, string> = {
        submit_qa: 'Submitted formulation to QA review queue.',
        approve: 'Formulation approved and released for production.',
        reject: 'Formulation returned to Draft with QA review comment.',
        archive: 'Formulation archived and locked from dispatch.'
      };
      setWorkflowNotice(labels[action]);
    } catch (err) {
      setWorkflowError(err instanceof Error ? err.message : 'Workflow transition failed.');
    } finally {
      setWorkflowBusy(false);
    }
  };

  const displayMass = (kg: number) =>
    scaleUnit === 'lbs'
      ? `${(kg * 2.20462).toFixed(2)} lb`
      : formatWeight(kg, scaleUnit, 3);

  const isConfidentialMasked =
    Boolean(selectedRecipe?.confidential) && activeUser.role === 'Weighing Operator';

  const integrityChecks = useMemo(() => {
    if (!selectedRecipe || !metrics) return null;
    const pctSum = selectedRecipe.ingredients.reduce((s, i) => s + i.percentage, 0);
    const sumOk = Math.abs(pctSum - 100) <= 0.05;
    const statusOk = selectedRecipe.status === 'Approved';
    const ccpOk = selectedRecipe.ccpSteps.length >= 1;
    const uncoveredLines = metrics.lines.filter((line) => {
      if (line.material?.preWeighedBag) return false;
      return !db.scales.some((sc) => line.targetKg >= sc.minKg && line.targetKg <= sc.maxKg);
    });
    const scaleCoverageOk = uncoveredLines.length === 0;
    return {
      pctSum,
      sumOk,
      statusOk,
      ccpOk,
      scaleCoverageOk,
      uncoveredLines,
      allPassed: sumOk && statusOk && ccpOk && scaleCoverageOk
    };
  }, [selectedRecipe, metrics, db.scales]);

  const versionSnapshots = mergedVersionSnapshots;
  const activeSnapshot =
    versionSnapshots.find((v) => v.id === selectedSnapshotId) ?? versionSnapshots[0] ?? null;

  const ingredientDiffRows = useMemo(() => {
    if (!selectedRecipe || !activeSnapshot) return [];
    const currentMap = new Map(selectedRecipe.ingredients.map((i) => [i.materialId, i]));
    const snapMap = new Map(activeSnapshot.ingredients.map((i) => [i.materialId, i]));
    const allIds: string[] = [];
    for (const ing of selectedRecipe.ingredients) {
      if (!allIds.includes(ing.materialId)) allIds.push(ing.materialId);
    }
    for (const ing of activeSnapshot.ingredients) {
      if (!allIds.includes(ing.materialId)) allIds.push(ing.materialId);
    }

    return allIds.map((materialId, idx) => {
      const mat = db.materials.find((m) => m.id === materialId);
      const cur = currentMap.get(materialId);
      const snap = snapMap.get(materialId);
      const prevPct = snap?.percentage ?? null;
      const curPct = cur?.percentage ?? null;
      const deltaPct =
        curPct !== null && prevPct !== null
          ? curPct - prevPct
          : curPct !== null
            ? curPct
            : -(prevPct ?? 0);
      const kind: 'added' | 'removed' | 'changed' | 'unchanged' =
        !snap && cur
          ? 'added'
          : snap && !cur
            ? 'removed'
            : Math.abs(deltaPct) > 0.001 || snap?.tolerancePct !== cur?.tolerancePct
              ? 'changed'
              : 'unchanged';

      return {
        index: idx,
        materialId,
        sku: mat?.sku ?? materialId,
        name: mat?.name ?? materialId,
        stage: cur?.stage ?? snap?.stage ?? 'Dry Blend',
        prevPct,
        prevTol: snap?.tolerancePct ?? null,
        curPct,
        curTol: cur?.tolerancePct ?? null,
        deltaPct,
        kind
      };
    });
  }, [selectedRecipe, activeSnapshot, db.materials]);

  const approvalHistory = mergedApprovalHistory;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Formulation Directory */}
        <aside className="no-print lg:col-span-4 border border-slate-300 bg-white">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-100">
            <div>
              <h2 className="text-sm font-display font-semibold text-slate-900">Master Formulations</h2>
              <p className="text-xs text-slate-600">{db.recipes.length} controlled recipes</p>
            </div>
            {canEditRecipe && (
              <button
                type="button"
                onClick={() => openCreateModal()}
                className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Formula</span>
              </button>
            )}
          </div>

          <div className="p-3 border-b border-slate-200 bg-slate-50 space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search code, product, category..."
                className="touch-key w-full pl-8 pr-8 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0047B3]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear recipe search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {STATUS_FILTERS.map((st) => {
                const count =
                  st === 'All'
                    ? db.recipes.length
                    : db.recipes.filter((r) => r.status === st).length;
                const active = statusFilter === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#0047B3] text-white border-[#0047B3]'
                        : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {st} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          <ul className="divide-y divide-slate-200 max-h-[640px] overflow-y-auto">
            {filteredRecipes.length === 0 ? (
              <li className="p-6 text-center text-xs text-slate-500 space-y-2">
                <div>No formulations match the current filter.</div>
                {(statusFilter !== 'All' || search.trim() !== '') && (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('All');
                      setSearch('');
                    }}
                    className="touch-key px-3 py-1.5 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded"
                  >
                    Clear Filters
                  </button>
                )}
              </li>
            ) : (
              filteredRecipes.map((recipe) => {
                const active = selectedRecipe?.id === recipe.id;
                const revCount = (recipe.versionHistory?.length ?? 0) + 1;
                return (
                  <li key={recipe.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(recipe.id)}
                      className={`touch-key w-full text-left p-4 transition-colors ${
                        active ? 'bg-blue-50 ring-1 ring-inset ring-[#0047B3]' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-[#0047B3]">
                          {recipe.code} · {recipe.revision}
                        </span>
                        <StatusLabel status={recipe.status} />
                      </div>
                      <div className="mt-1 font-medium text-sm text-slate-900">{recipe.name}</div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        <span>{recipe.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatKg(recipe.standardBatchSizeKg, 0, weightUnit)} std
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-500">
                          {revCount} {revCount === 1 ? 'rev' : 'revs'}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </aside>

        {/* Right Formulation Specification, Version Control & Approval Workflow */}
        {selectedRecipe && metrics ? (
          <section className="print-only-full lg:col-span-8 border border-slate-300 bg-white divide-y divide-slate-200">
            <div className="p-5 sm:p-6 bg-slate-100">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                    <span className="font-mono font-semibold text-[#0047B3]">
                      {selectedRecipe.code}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {selectedRecipe.revision}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedRecipe.category}</span>
                    <span aria-hidden="true">·</span>
                    <StatusLabel status={selectedRecipe.status} />
                    {selectedRecipe.confidential && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-semibold bg-slate-800 text-white rounded whitespace-nowrap">
                        <EyeOff className="w-3 h-3" />
                        CONFIDENTIAL FORMULA
                      </span>
                    )}
                  </div>
                  <h1 className="mt-2 text-xl font-display font-bold text-slate-900 text-balance leading-snug">
                    {selectedRecipe.name}
                  </h1>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    {selectedRecipe.status === 'Approved'
                      ? `Approved by ${selectedRecipe.approvedBy}`
                      : selectedRecipe.status === 'Pending QA' && selectedRecipe.submittedForQaBy
                        ? `Submitted for QA by ${selectedRecipe.submittedForQaBy}`
                        : `Sign-off: ${selectedRecipe.approvedBy}`}{' '}
                    · Updated <span className="font-mono">{selectedRecipe.updatedAt}</span> · Shelf
                    life <span className="font-mono tabular-nums">{selectedRecipe.shelfLifeDays} days</span>
                  </p>
                </div>

                <div className="no-print flex flex-wrap items-center gap-2 shrink-0">
                  {!canEditRecipe && (
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap shrink-0"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print Spec</span>
                    </button>
                  )}
                  {canManageBatch && (
                    <button
                      type="button"
                      disabled={selectedRecipe.status !== 'Approved'}
                      onClick={() => onStartBatchFromRecipe(selectedRecipe.id, targetScaleKg)}
                      title={
                        selectedRecipe.status !== 'Approved'
                          ? `Cannot execute ${selectedRecipe.status} recipe in production`
                          : 'Start batch from approved formulation'
                      }
                      className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>
                        {selectedRecipe.status === 'Approved'
                          ? `Batch ${formatKg(targetScaleKg, 0, weightUnit)}`
                          : `${selectedRecipe.status} Locked`}
                      </span>
                    </button>
                  )}
                  {!canEditRecipe && !canManageBatch && !canApproveRecipe && (
                    <span className="px-3 py-2 text-xs text-slate-600 border border-slate-300 bg-white rounded whitespace-nowrap shrink-0">
                      Read-only for {activeUser.role}
                    </span>
                  )}
                </div>
              </div>

              {canEditRecipe && (
                <div className="no-print mt-4 pt-3.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openCreateModal(selectedRecipe, false)}
                      className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap shrink-0"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openReviseModal()}
                      className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded whitespace-nowrap shrink-0"
                    >
                      <GitBranch className="w-3.5 h-3.5" />
                      <span>New Revision</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openCreateModal(selectedRecipe, true)}
                      className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Clone</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap shrink-0"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Spec</span>
                  </button>
                </div>
              )}
            </div>

            {/* Governance Approval Workflow Action Bar */}
            {(canSubmitQa || canApproveRecipe) && (
              <div className="no-print px-6 py-3.5 bg-slate-50 space-y-2.5">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-800">Approval Gate:</span>
                    <div className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                      {(['Draft', 'Pending QA', 'Approved'] as RecipeStatus[]).map((stage, idx) => {
                        const active = selectedRecipe.status === stage;
                        return (
                          <span key={stage} className="inline-flex items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded border ${
                                active
                                  ? 'bg-[#0047B3] text-white border-[#0047B3] font-semibold'
                                  : 'bg-white text-slate-500 border-slate-300'
                              }`}
                            >
                              {stage}
                            </span>
                            {idx < 2 && <ArrowRight className="w-3 h-3 text-slate-400" />}
                          </span>
                        );
                      })}
                      {selectedRecipe.status === 'Archived' && (
                        <>
                          <ArrowRight className="w-3 h-3 text-slate-400" />
                          <span className="px-2 py-0.5 rounded border bg-slate-700 text-white border-slate-700 font-semibold">
                            Archived
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(selectedRecipe.status === 'Draft' ||
                      selectedRecipe.status === 'Pending QA' ||
                      selectedRecipe.status === 'Approved') && (
                      <input
                        type="text"
                        value={workflowComment}
                        onChange={(e) => setWorkflowComment(e.target.value)}
                        placeholder={
                          canApproveRecipe
                            ? 'QA sign-off note / rejection reason...'
                            : 'Submission note for QA review...'
                        }
                        className="touch-key w-full sm:w-64 px-3 py-1.5 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0047B3]"
                      />
                    )}

                    {selectedRecipe.status === 'Draft' && canSubmitQa && (
                      <button
                        type="button"
                        disabled={workflowBusy}
                        onClick={() => handleWorkflowTransition('submit_qa')}
                        className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Submit for QA</span>
                      </button>
                    )}

                    {(selectedRecipe.status === 'Pending QA' || selectedRecipe.status === 'Draft') &&
                      canApproveRecipe && (
                        <button
                          type="button"
                          disabled={workflowBusy}
                          onClick={() => handleWorkflowTransition('approve')}
                          className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve &amp; Release</span>
                        </button>
                      )}

                    {(selectedRecipe.status === 'Pending QA' || selectedRecipe.status === 'Approved') &&
                      canApproveRecipe && (
                        <button
                          type="button"
                          disabled={workflowBusy}
                          onClick={() => handleWorkflowTransition('reject')}
                          className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Return to Draft</span>
                        </button>
                      )}

                    {selectedRecipe.status !== 'Archived' && (canEditRecipe || canApproveRecipe) && (
                      <button
                        type="button"
                        disabled={workflowBusy}
                        onClick={() => handleWorkflowTransition('archive')}
                        className="touch-key inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span>Archive</span>
                      </button>
                    )}
                  </div>
                </div>

                {workflowError && (
                  <div className="px-3 py-2 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                    {workflowError}
                  </div>
                )}
                {workflowNotice && (
                  <div className="px-3 py-2 border border-emerald-300 bg-emerald-50 text-xs text-emerald-900 rounded">
                    {workflowNotice}
                  </div>
                )}
              </div>
            )}

            {selectedRecipe.status !== 'Approved' && (
              <div className="px-6 py-3 bg-amber-50 text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  Execution Lock: Formulations in <span className="font-semibold">{selectedRecipe.status}</span> status cannot be dispatched to job orders or batch runs until QA Officer or Admin approves them.
                </span>
              </div>
            )}

            {isConfidentialMasked && (
              <div className="px-6 py-3 bg-slate-100 text-xs text-slate-800 flex items-center gap-2">
                <EyeOff className="w-4 h-4 text-[#0047B3] shrink-0" />
                <span>
                  Confidential Recipe Mode active for Level 1 Operator: ingredient identities, percentages, and revision diffs are masked while target kg and allergen controls remain visible.
                </span>
              </div>
            )}

            {/* Sub-Navigation Tabs inside Selected Formulation */}
            <div className="no-print px-6 py-2.5 bg-white flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setDetailTab('spec')}
                className={`touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded border transition-colors whitespace-nowrap shrink-0 ${
                  detailTab === 'spec'
                    ? 'bg-[#0047B3] text-white border-[#0047B3]'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500'
                }`}
              >
                <Scale className="w-3.5 h-3.5" />
                <span>Specification &amp; Scaler</span>
              </button>
              <button
                type="button"
                onClick={() => setDetailTab('versions')}
                className={`touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded border transition-colors whitespace-nowrap shrink-0 ${
                  detailTab === 'versions'
                    ? 'bg-[#0047B3] text-white border-[#0047B3]'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>Version History &amp; Diff ({versionSnapshots.length + 1})</span>
              </button>
              <button
                type="button"
                onClick={() => setDetailTab('approvals')}
                className={`touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded border transition-colors whitespace-nowrap shrink-0 ${
                  detailTab === 'approvals'
                    ? 'bg-[#0047B3] text-white border-[#0047B3]'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Approval Workflow Log ({approvalHistory.length})</span>
              </button>
            </div>

            {detailTab === 'spec' && (
              <>
                {integrityChecks && (
                  <div className="px-6 py-3 bg-white flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                      <ShieldCheck
                        className={`w-4 h-4 ${integrityChecks.allPassed ? 'text-emerald-700' : 'text-amber-700'}`}
                      />
                      <span>Recipe Integrity Check:</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 font-mono">
                      <span
                        className={`inline-flex items-center gap-1 ${
                          integrityChecks.sumOk ? 'text-emerald-700' : 'text-red-700 font-semibold'
                        }`}
                      >
                        {integrityChecks.sumOk ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        Sum {integrityChecks.pctSum.toFixed(2)}%
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 ${
                          integrityChecks.scaleCoverageOk
                            ? 'text-emerald-700'
                            : 'text-amber-700 font-semibold'
                        }`}
                      >
                        {integrityChecks.scaleCoverageOk ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        {integrityChecks.scaleCoverageOk
                          ? 'Scale Range Covered'
                          : `${integrityChecks.uncoveredLines.length} Line Outside Scale Min/Max`}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 ${
                          integrityChecks.statusOk ? 'text-emerald-700' : 'text-amber-700 font-semibold'
                        }`}
                      >
                        {integrityChecks.statusOk ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        Status: {selectedRecipe.status}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 ${
                          integrityChecks.ccpOk ? 'text-emerald-700' : 'text-amber-700 font-semibold'
                        }`}
                      >
                        {integrityChecks.ccpOk ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        {selectedRecipe.ccpSteps.length} CCP Check(s)
                      </span>
                    </div>
                  </div>
                )}

                {/* Interactive Batch Scaler Toolbar */}
                <div className="p-5 bg-slate-50 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                  <div className="flex flex-wrap items-end gap-4">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1.5">
                        <Scale className="w-3.5 h-3.5 text-[#0047B3]" />
                        <span>Target Batch Weight ({weightUnit})</span>
                      </label>
                      <input
                        type="number"
                        min={weightUnit === 'g' ? 10 : 0.1}
                        step="any"
                        value={Number(kgToDisplay(targetScaleKg, weightUnit).toFixed(weightUnit === 'g' ? 0 : 2))}
                        onChange={(e) =>
                          setTargetScaleKg(
                            Math.max(0.01, displayToKg(Number(e.target.value) || 0, weightUnit))
                          )
                        }
                        className="touch-key h-10 w-36 px-3 text-sm font-mono font-semibold tabular-nums bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-[#0047B3]"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-600">
                        Quick Scale
                      </div>
                      <div className="inline-flex h-10 items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded">
                        {[0.5, 1, 2, 4].map((mult) => {
                          const val = Math.round(selectedRecipe.standardBatchSizeKg * mult * 100) / 100;
                          const active = Math.abs(targetScaleKg - val) < 0.01;
                          return (
                            <button
                              key={mult}
                              type="button"
                              onClick={() => setTargetScaleKg(val)}
                              className={`touch-key h-full px-3 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 flex items-center justify-center ${
                                active
                                  ? 'bg-[#0047B3] text-white font-semibold'
                                  : 'text-slate-700 hover:bg-slate-200/70'
                              }`}
                            >
                              {mult}x
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5 shrink-0">
                    <div className="text-[11px] font-semibold text-slate-600">
                      Display Unit
                    </div>
                    <div className="inline-flex h-10 items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded">
                      {(['kg', 'g', 'lbs'] as const).map((unit) => (
                        <button
                          key={unit}
                          type="button"
                          onClick={() => setScaleUnit(unit)}
                          className={`touch-key h-full px-3 text-xs font-semibold rounded whitespace-nowrap shrink-0 flex items-center justify-center ${
                            scaleUnit === unit
                              ? 'bg-[#0047B3] text-white'
                              : 'text-slate-700 hover:bg-slate-200/70'
                          }`}
                        >
                          {unit}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Key Formulation Rollup Metrics */}
                <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-white">
                  <div className="p-4">
                    <div className="text-xs text-slate-600">Target Batch Weight</div>
                    <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900">
                      {displayMass(targetScaleKg)}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                      {selectedRecipe.ingredients.length}{' '}
                      {selectedRecipe.ingredients.length === 1 ? 'ingredient' : 'ingredients'}
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-xs text-slate-600">
                      Expected Output ({selectedRecipe.expectedYieldPct}%)
                    </div>
                    <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900">
                      {displayMass(metrics.expectedOutputKg)}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                      {displayMass(Math.max(0, targetScaleKg - metrics.expectedOutputKg))} expected loss
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-xs text-slate-600">Declared Allergens</div>
                    <div className="mt-1 text-sm font-semibold text-amber-700">
                      {metrics.allergens.length > 0 ? metrics.allergens.join(', ') : 'None (Top-9 Free)'}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">FALCPA / FASTER rollup</div>
                  </div>
                </div>

                {/* Formulation Matrix Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-medium text-slate-600 bg-slate-50">
                        <th className="py-3 px-4">Material Code &amp; Ingredient</th>
                        <th className="py-3 px-4">Stage</th>
                        <th className="py-3 px-4 text-right">Formula %</th>
                        <th className="py-3 px-4 text-right">Tol. ±%</th>
                        <th className="py-3 px-4 text-right">Scaled Mass</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {metrics.lines.map((line, lineIdx) => (
                        <tr key={line.materialId} className="hover:bg-blue-50/40">
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">
                              {isConfidentialMasked
                                ? `Confidential Component #${lineIdx + 1}`
                                : line.material?.name ?? line.materialId}
                            </div>
                            <div className="text-xs text-slate-600 mt-0.5">
                              <span className="font-mono">
                                {isConfidentialMasked ? `CONF-${lineIdx + 1}` : line.material?.sku}
                              </span>
                              {line.material && line.material.allergens.length > 0 && (
                                <>
                                  <span aria-hidden="true"> · </span>
                                  <span className="text-amber-700 font-medium">
                                    Allergen: {line.material.allergens.join(', ')}
                                  </span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                            {line.stage}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                            {isConfidentialMasked ? '***%' : `${line.percentage.toFixed(2)}%`}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                            ±{line.tolerancePct.toFixed(2)}%
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#0047B3]">
                            {displayMass(line.targetKg)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Weighing Specs */}
                <div className="divide-y divide-slate-200">
                  <div className="p-6 space-y-4">
                    <h3 className="text-sm font-display font-semibold text-slate-900">
                      Weighing Station Specs &amp; Verification Checkpoints
                    </h3>
                    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div>
                        <dt className="text-slate-500">Tolerance Window</dt>
                        <dd className="font-mono font-medium text-slate-900 mt-0.5">
                          {selectedRecipe.targetSpecs.weighingTolerance}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Required Scale Class</dt>
                        <dd className="font-mono font-medium text-slate-900 mt-0.5">
                          {selectedRecipe.targetSpecs.requiredScaleClass}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Dosing Sequence</dt>
                        <dd className="font-mono font-medium text-slate-900 mt-0.5">
                          {selectedRecipe.targetSpecs.dosingSequence}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Target Container</dt>
                        <dd className="font-mono font-medium text-slate-900 mt-0.5">
                          {selectedRecipe.targetSpecs.containerTarget}
                        </dd>
                      </div>
                    </dl>

                    <div className="pt-3 border-t border-slate-200 space-y-2.5">
                      {selectedRecipe.ccpSteps.map((ccp) => (
                        <div key={ccp.id} className="text-xs">
                          <div className="font-medium text-slate-900">{ccp.stepName}</div>
                          <div className="text-slate-600 mt-0.5">
                            Limit: <span className="font-mono text-slate-800">{ccp.criticalLimit}</span> ·{' '}
                            {ccp.monitoringMethod}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Print-only Governance Summary */}
                <div className="hidden print:block p-6 space-y-2 text-xs">
                  <div className="font-semibold text-slate-900">
                    Revision Governance &amp; Latest Approval Sign-Off
                  </div>
                  {approvalHistory.slice(0, 3).map((entry) => (
                    <div key={entry.id} className="font-mono text-slate-700">
                      {formatAuditTimestamp(entry.timestamp)} · {entry.revision} · {entry.action} ({entry.fromStatus ?? '—'} → {entry.toStatus}) by {entry.actor} ({entry.actorRole})
                      {entry.comment ? ` — ${entry.comment}` : ''}
                    </div>
                  ))}
                </div>
              </>
            )}

            {detailTab === 'versions' && (
              <div className="divide-y divide-slate-200">
                <div className="p-6 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-display font-semibold text-slate-900">
                      Controlled Revision Snapshots &amp; Ingredient Diff
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Compare historical formula snapshots against the active revision ({selectedRecipe.revision}) or branch a prior revision into a new Draft.
                    </p>
                  </div>
                  {canEditRecipe && (
                    <button
                      type="button"
                      onClick={() => openReviseModal()}
                      className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded whitespace-nowrap shrink-0"
                    >
                      <GitBranch className="w-3.5 h-3.5" />
                      <span>Create New Revision</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
                  {/* Revision Timeline Selector */}
                  <div className="lg:col-span-5 divide-y divide-slate-200">
                    <div className="p-4 bg-blue-50/70">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-[#0047B3]">
                          {selectedRecipe.revision} (Active)
                        </span>
                        <StatusLabel status={selectedRecipe.status} />
                      </div>
                      <div className="mt-1 text-xs text-slate-700">
                        Updated <span className="font-mono">{selectedRecipe.updatedAt}</span> · Sign-off:{' '}
                        {selectedRecipe.approvedBy}
                      </div>
                      <div className="mt-1 text-xs font-mono tabular-nums text-slate-600">
                        Std {formatKg(selectedRecipe.standardBatchSizeKg, 0, weightUnit)} · Yield {selectedRecipe.expectedYieldPct}% · Shelf {selectedRecipe.shelfLifeDays}d
                      </div>
                    </div>

                    {versionSnapshots.length === 0 ? (
                      <div className="p-6 text-xs text-slate-500">
                        No prior revision snapshots recorded yet. Use &ldquo;New Revision&rdquo; or edit formulation percentages to capture a controlled snapshot.
                      </div>
                    ) : (
                      versionSnapshots.map((snap) => {
                        const isSelected = activeSnapshot?.id === snap.id;
                        return (
                          <div
                            key={snap.id}
                            className={`p-4 transition-colors ${
                              isSelected ? 'bg-slate-100' : 'bg-white hover:bg-slate-50'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedSnapshotId(snap.id)}
                              className="w-full text-left"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-xs font-semibold text-slate-900">
                                  {snap.revision}
                                </span>
                                <StatusLabel status={snap.status} />
                              </div>
                              <div className="mt-1 text-xs text-slate-600">
                                Saved <span className="font-mono">{snap.updatedAt}</span> by {snap.savedBy}
                              </div>
                              <p className="mt-1.5 text-xs text-slate-800 leading-relaxed">
                                {isConfidentialMasked
                                  ? 'Confidential revision notes masked for Level 1 Weighing Operator.'
                                  : snap.changeSummary}
                              </p>
                            </button>

                            <div className="mt-3 flex items-center justify-between gap-2 text-[11px] font-mono text-slate-600">
                              <span>
                                {formatKg(snap.standardBatchSizeKg, 0, weightUnit)} · {snap.expectedYieldPct}% · {snap.shelfLifeDays}d
                              </span>
                              {canEditRecipe && (
                                <button
                                  type="button"
                                  onClick={() => openReviseModal(snap)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-sans font-semibold text-[#0047B3] bg-white border border-[#0047B3]/30 hover:bg-blue-50 rounded whitespace-nowrap shrink-0"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Branch to Draft</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Diff Inspector */}
                  <div className="lg:col-span-7 p-6 space-y-5 bg-white">
                    {activeSnapshot ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-display font-semibold text-slate-900">
                              Delta Comparison: <span className="font-mono">{activeSnapshot.revision}</span> →{' '}
                              <span className="font-mono text-[#0047B3]">{selectedRecipe.revision}</span>
                            </h3>
                            <p className="text-xs text-slate-600 mt-0.5">
                              Comparing archived snapshot ({activeSnapshot.updatedAt}) against current master formula ({selectedRecipe.updatedAt}).
                            </p>
                          </div>
                        </div>

                        {/* Parameter Diff Summary */}
                        <div className="grid grid-cols-3 gap-3 text-xs">
                          <div className="p-3 border border-slate-200 bg-slate-50">
                            <div className="text-slate-500">Std Batch Size</div>
                            <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900">
                              {formatWeightNumber(activeSnapshot.standardBatchSizeKg, weightUnit, 0)} → {formatKg(selectedRecipe.standardBatchSizeKg, 0, weightUnit)}
                            </div>
                          </div>
                          <div className="p-3 border border-slate-200 bg-slate-50">
                            <div className="text-slate-500">Expected Yield</div>
                            <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900">
                              {activeSnapshot.expectedYieldPct}% → {selectedRecipe.expectedYieldPct}%
                            </div>
                          </div>
                          <div className="p-3 border border-slate-200 bg-slate-50">
                            <div className="text-slate-500">Shelf Life</div>
                            <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900">
                              {activeSnapshot.shelfLifeDays}d → {selectedRecipe.shelfLifeDays}d
                            </div>
                          </div>
                        </div>

                        <div className="overflow-x-auto border border-slate-200">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                                <th className="py-2.5 px-3">Ingredient</th>
                                <th className="py-2.5 px-3 text-right">{activeSnapshot.revision}</th>
                                <th className="py-2.5 px-3 text-right">{selectedRecipe.revision}</th>
                                <th className="py-2.5 px-3 text-right">Delta</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {ingredientDiffRows.map((row) => (
                                <tr key={row.materialId}>
                                  <td className="py-2.5 px-3">
                                    <div className="font-medium text-slate-900">
                                      {isConfidentialMasked
                                        ? `Confidential Component #${row.index + 1}`
                                        : row.name}
                                    </div>
                                    <div className="font-mono text-[11px] text-slate-500">
                                      {isConfidentialMasked ? `CONF-${row.index + 1}` : row.sku} · {row.stage}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                                    {isConfidentialMasked
                                      ? row.prevPct !== null
                                        ? '***%'
                                        : '—'
                                      : row.prevPct !== null
                                        ? `${row.prevPct.toFixed(2)}% (±${row.prevTol?.toFixed(2)}%)`
                                        : '—'}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 font-medium">
                                    {isConfidentialMasked
                                      ? row.curPct !== null
                                        ? '***%'
                                        : '—'
                                      : row.curPct !== null
                                        ? `${row.curPct.toFixed(2)}% (±${row.curTol?.toFixed(2)}%)`
                                        : '—'}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                                    {isConfidentialMasked ? (
                                      <span className="text-slate-500">
                                        {row.kind === 'unchanged' ? '0.00%' : 'Modified'}
                                      </span>
                                    ) : row.kind === 'added' ? (
                                      <span className="text-[#0047B3]">+Added ({row.curPct?.toFixed(2)}%)</span>
                                    ) : row.kind === 'removed' ? (
                                      <span className="text-amber-700">-Removed</span>
                                    ) : Math.abs(row.deltaPct) > 0.001 ? (
                                      <span className={row.deltaPct > 0 ? 'text-emerald-700' : 'text-red-700'}>
                                        {row.deltaPct > 0 ? '+' : ''}
                                        {row.deltaPct.toFixed(2)}%
                                      </span>
                                    ) : row.prevTol !== row.curTol ? (
                                      <span className="text-[#0047B3]">Tol ±{row.curTol?.toFixed(2)}%</span>
                                    ) : (
                                      <span className="text-slate-400">0.00%</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    ) : (
                      <div className="py-10 text-center text-xs text-slate-500">
                        Select a historical snapshot on the left to inspect ingredient and parameter differences.
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {detailTab === 'approvals' && (
              <div className="divide-y divide-slate-200">
                <div className="p-6 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-display font-semibold text-slate-900">
                      Approval Workflow History &amp; Electronic Sign-Off Trail
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Chronological governance record of creations, QA submissions, approvals, draft rejections, and archival transitions.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-slate-600">
                    {approvalHistory.length} event{approvalHistory.length === 1 ? '' : 's'}
                  </span>
                </div>

                {approvalHistory.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No approval workflow transitions logged for this formulation yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                          <th className="py-3 px-4">Timestamp</th>
                          <th className="py-3 px-4">Revision</th>
                          <th className="py-3 px-4">Action</th>
                          <th className="py-3 px-4">Transition</th>
                          <th className="py-3 px-4">Actor &amp; Role</th>
                          <th className="py-3 px-4">Review Comment</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 bg-white">
                        {approvalHistory.map((entry) => (
                          <tr key={entry.id} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {formatAuditTimestamp(entry.timestamp)}
                            </td>
                            <td className="py-3 px-4 font-mono font-semibold text-[#0047B3] whitespace-nowrap">
                              {entry.revision}
                            </td>
                            <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                              {entry.action}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {entry.fromStatus ? (
                                  <span className="font-mono text-slate-600">{entry.fromStatus}</span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                                <ArrowRight className="w-3 h-3 text-slate-400" />
                                <StatusLabel status={entry.toStatus} />
                              </div>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="font-medium text-slate-900">{entry.actor}</div>
                              <div className="text-[11px] text-slate-500">{entry.actorRole}</div>
                            </td>
                            <td className="py-3 px-4 text-slate-700 max-w-md">
                              {isConfidentialMasked
                                ? 'Confidential governance comment masked for Level 1 Operator.'
                                : entry.comment || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        ) : (
          <div className="lg:col-span-8 p-12 border border-slate-300 bg-white text-center text-sm text-slate-600">
            Select or create a formulation to inspect ingredient percentages and scaling.
          </div>
        )}
      </div>

      {/* Create New Revision / Restore Snapshot Modal */}
      {showReviseModal && selectedRecipe && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden max-w-lg w-full">
            <div className="px-6 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between text-white">
              <h2 className="text-base font-display font-semibold text-white">
                {restoreSnapshot
                  ? `Branch Historical ${restoreSnapshot.revision} to Draft`
                  : `Create New Revision (${selectedRecipe.code})`}
              </h2>
              <button
                type="button"
                onClick={() => setShowReviseModal(false)}
                className="touch-key px-3 py-1 text-xs font-semibold text-blue-100 hover:text-white"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCreateRevision} className="p-6 space-y-4">
              {reviseError && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {reviseError}
                </div>
              )}
              <div className="p-3 border border-slate-200 bg-slate-50 text-xs text-slate-700 leading-relaxed">
                Archiving current <span className="font-mono font-semibold">{selectedRecipe.revision}</span> ({selectedRecipe.status}) into Version History and opening the new revision in{' '}
                <span className="font-semibold">Draft</span> status until QA approves it.
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  New Revision Number
                </label>
                <input
                  required
                  value={reviseTargetRev}
                  onChange={(e) => setReviseTargetRev(e.target.value)}
                  className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Revision Rationale / Change Summary
                </label>
                <textarea
                  rows={3}
                  value={reviseSummary}
                  onChange={(e) => setReviseSummary(e.target.value)}
                  placeholder="Describe why this revision is being created (e.g., allergen substitution, micro-balance tolerance adjustment)..."
                  className="touch-key w-full px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                />
              </div>
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowReviseModal(false)}
                  className="touch-key px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={revising}
                  className="touch-key px-5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-50"
                >
                  {revising ? 'Creating...' : 'Create Draft Revision'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Edit Formulation Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden max-w-4xl w-full max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between text-white">
              <h2 className="text-base font-display font-semibold text-white">
                {editingRecipe ? `Edit Formulation (${editingRecipe.code})` : 'Create Master Formulation'}
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="touch-key px-3 py-1.5 text-xs font-semibold text-blue-100 hover:text-white"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleSaveRecipe} className="p-6 overflow-y-auto space-y-6">
              {formError && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Formula Code</label>
                  <input
                    required
                    disabled={Boolean(editingRecipe)}
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Product Name</label>
                  <input
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g., Cinnamon Cashew Energy Bites"
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Revision</label>
                  <input
                    required
                    value={formRevision}
                    onChange={(e) => setFormRevision(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as RecipeStatus)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  >
                    <option value="Draft">Draft</option>
                    <option value="Pending QA">Pending QA</option>
                    {(canApproveRecipe || editingRecipe?.status === 'Approved') && (
                      <option value="Approved">Approved</option>
                    )}
                    <option value="Archived">Archived</option>
                  </select>
                </div>
                <div ref={categoryPickerRef} className="relative">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <input
                    required
                    value={formCategory}
                    onFocus={() => setCategoryDropdownOpen(true)}
                    onChange={(e) => {
                      setFormCategory(e.target.value);
                      if (!categoryDropdownOpen) setCategoryDropdownOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setCategoryDropdownOpen(false);
                        setEditingCategoryOption(null);
                      }
                    }}
                    placeholder="Select or type category"
                    className="touch-key w-full pl-3 pr-9 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setCategoryDropdownOpen((prev) => !prev);
                      setEditingCategoryOption(null);
                    }}
                    title="Browse or edit category options"
                    aria-label="Toggle category options"
                    className="absolute right-1 top-[21px] h-[36px] w-7 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded"
                  >
                    <ChevronDown
                      className={`w-4 h-4 transition-transform ${categoryDropdownOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {categoryDropdownOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-300 rounded-md shadow-lg overflow-hidden">
                      {formCategory.trim() &&
                        !categoryOptions.some(
                          (opt) => opt.toLowerCase() === formCategory.trim().toLowerCase()
                        ) && (
                          <button
                            type="button"
                            onClick={addCurrentCategoryOption}
                            className="w-full px-3 py-2 text-left text-xs font-medium text-[#0047B3] bg-blue-50/70 hover:bg-blue-100/80 border-b border-slate-200 flex items-center gap-1.5"
                          >
                            <Plus className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">Add &ldquo;{formCategory.trim()}&rdquo; to options</span>
                          </button>
                        )}
                      <ul className="max-h-52 overflow-y-auto divide-y divide-slate-100">
                        {categoryOptions.length === 0 ? (
                          <li className="px-3 py-3 text-xs text-slate-500 text-center">
                            No saved categories. Add a new option below.
                          </li>
                        ) : (
                          categoryOptions.map((option) => {
                            const isSelected =
                              option.toLowerCase() === formCategory.trim().toLowerCase();
                            const isEditingThis = editingCategoryOption === option;

                            return (
                              <li
                                key={option}
                                className={`flex items-center gap-1 px-2 py-1 text-sm ${
                                  isSelected ? 'bg-blue-50 text-[#0047B3]' : 'text-slate-800 hover:bg-slate-50'
                                }`}
                              >
                                {isEditingThis ? (
                                  <div className="flex items-center gap-1 w-full py-0.5">
                                    <input
                                      type="text"
                                      autoFocus
                                      value={editingCategoryDraft}
                                      onChange={(e) => setEditingCategoryDraft(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          commitEditCategoryOption();
                                        } else if (e.key === 'Escape') {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          setEditingCategoryOption(null);
                                          setEditingCategoryDraft('');
                                        }
                                      }}
                                      className="flex-1 min-w-0 px-2 py-1 text-xs border border-[#0047B3] rounded bg-white text-slate-900 focus:outline-none"
                                    />
                                    <button
                                      type="button"
                                      onClick={commitEditCategoryOption}
                                      title="Save option"
                                      aria-label="Save option"
                                      className="p-1 text-emerald-700 hover:bg-emerald-50 rounded"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingCategoryOption(null);
                                        setEditingCategoryDraft('');
                                      }}
                                      title="Cancel edit"
                                      aria-label="Cancel edit"
                                      className="p-1 text-slate-500 hover:bg-slate-200 rounded"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setFormCategory(option);
                                        setCategoryDropdownOpen(false);
                                        setEditingCategoryOption(null);
                                      }}
                                      className={`flex-1 text-left px-1.5 py-1.5 text-xs rounded truncate ${
                                        isSelected ? 'font-semibold text-[#0047B3]' : 'text-slate-800'
                                      }`}
                                    >
                                      {option}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setEditingCategoryOption(option);
                                        setEditingCategoryDraft(option);
                                      }}
                                      title={`Edit "${option}"`}
                                      aria-label={`Edit ${option}`}
                                      className="p-1 text-slate-400 hover:text-[#0047B3] hover:bg-slate-100 rounded shrink-0"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        deleteCategoryOption(option);
                                      }}
                                      title={`Delete "${option}"`}
                                      aria-label={`Delete ${option}`}
                                      className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded shrink-0"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </li>
                            );
                          })
                        )}
                      </ul>
                      <div className="border-t border-slate-200 bg-slate-50 p-1.5 flex items-center gap-1">
                        <input
                          type="text"
                          value={newCategoryDraft}
                          onChange={(e) => setNewCategoryDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.stopPropagation();
                              addCategoryOption(newCategoryDraft);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              setNewCategoryDraft('');
                              setCategoryDropdownOpen(false);
                            }
                          }}
                          placeholder="Add new category..."
                          className="flex-1 min-w-0 px-2 py-1 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0047B3]"
                        />
                        <button
                          type="button"
                          onClick={() => addCategoryOption(newCategoryDraft)}
                          disabled={!newCategoryDraft.trim()}
                          className="px-2 py-1 text-xs font-medium text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-40 flex items-center gap-1 shrink-0"
                        >
                          <Plus className="w-3 h-3" />
                          Add
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Standard Batch Size ({weightUnit})
                  </label>
                  <input
                    required
                    type="number"
                    step="any"
                    min="1"
                    value={formBatchSize}
                    onChange={(e) => setFormBatchSize(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Expected Yield (%)
                  </label>
                  <input
                    required
                    type="number"
                    step="0.1"
                    min="50"
                    max="100"
                    value={formYieldPct}
                    onChange={(e) => setFormYieldPct(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Shelf Life (Days)
                  </label>
                  <input
                    required
                    type="number"
                    min="1"
                    value={formShelfLife}
                    onChange={(e) => setFormShelfLife(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Change Summary / Revision Note (logged to Version &amp; Approval History)
                </label>
                <input
                  type="text"
                  value={formChangeSummary}
                  onChange={(e) => setFormChangeSummary(e.target.value)}
                  placeholder="Optional summary (e.g., Adjusted whey protein split; tightened salt micro tolerance)"
                  className="touch-key w-full px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                />
              </div>

              <label className="flex items-center gap-2.5 p-3 border border-slate-300 bg-slate-50 rounded text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formConfidential}
                  onChange={(e) => setFormConfidential(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-400 text-[#0047B3]"
                />
                <span>
                  <span className="font-semibold text-slate-900">Confidential Formulation Mode (IP Protection)</span> — Masks ingredient names and formula percentages from Level 1 Weighing Operators
                </span>
              </label>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Ingredient Formula Matrix (Must equal 100.00%)
                    </h3>
                    <p
                      className={`text-xs font-mono tabular-nums mt-0.5 ${
                        Math.abs(totalPct - 100) <= 0.05 ? 'text-emerald-700' : 'text-red-700 font-semibold'
                      }`}
                    >
                      Current Sum: {totalPct.toFixed(2)}%{' '}
                      {Math.abs(totalPct - 100) > 0.05 &&
                        `(Remaining: ${(100 - totalPct).toFixed(2)}%)`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowIngredientCsv((prev) => !prev);
                        setIngredientCsvNotice(null);
                      }}
                      className={`touch-key inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border rounded ${
                        showIngredientCsv
                          ? 'text-white bg-[#0047B3] border-[#0047B3]'
                          : 'text-[#0047B3] bg-white border-[#0047B3]/40 hover:bg-blue-50'
                      }`}
                      title="Upload or paste ingredients from a CSV file"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setFormIngredients((prev) =>
                          prev.map((row) => {
                            const mat = db.materials.find((m) => m.id === row.materialId);
                            return {
                              ...row,
                              tolerancePct: mat?.defaultTolerancePct ?? row.tolerancePct
                            };
                          })
                        )
                      }
                      className="touch-key px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-300 hover:border-[#0047B3] hover:text-[#0047B3] rounded"
                      title="Apply each raw material's default tolerance from Inventory"
                    >
                      Apply Material Tolerances
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setFormIngredients((prev) => [
                          ...prev,
                          {
                            materialId: db.materials[0]?.id ?? '',
                            percentage: Math.max(0, Math.round((100 - totalPct) * 100) / 100),
                            tolerancePct: db.materials[0]?.defaultTolerancePct ?? 0.5,
                            stage: 'Dry Blend'
                          }
                        ])
                      }
                      className="touch-key inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Ingredient</span>
                    </button>
                  </div>
                </div>

                {showIngredientCsv && (
                  <div className="p-4 border border-[#0047B3]/30 bg-blue-50/40 rounded-md space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900">
                          Import Ingredients from CSV
                        </p>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          Columns: <span className="font-mono">Material Code</span> (or{' '}
                          <span className="font-mono">Material Name</span>),{' '}
                          <span className="font-mono">Stage</span>,{' '}
                          <span className="font-mono">Formula %</span> (or{' '}
                          <span className="font-mono">Weight ({weightUnit})</span>),{' '}
                          <span className="font-mono">Tolerance %</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleDownloadIngredientTemplate}
                          className="touch-key inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:border-[#0047B3] hover:text-[#0047B3] rounded"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Template</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowIngredientCsv(false);
                            setIngredientCsvNotice(null);
                          }}
                          aria-label="Close CSV import panel"
                          className="p-1.5 text-slate-500 hover:text-slate-800 rounded"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        ref={ingredientCsvInputRef}
                        type="file"
                        accept=".csv,text/csv"
                        onChange={(e) => void handleIngredientCsvFileChange(e)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => ingredientCsvInputRef.current?.click()}
                        className="touch-key inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Choose .csv File</span>
                      </button>
                      {ingredientCsvFileName && (
                        <span className="text-xs font-mono text-[#0047B3] truncate max-w-[220px]">
                          {ingredientCsvFileName}
                        </span>
                      )}
                      <div className="inline-flex items-center border border-slate-300 rounded overflow-hidden bg-white text-xs ml-auto">
                        <button
                          type="button"
                          onClick={() => setIngredientCsvMode('replace')}
                          className={`px-2.5 py-1.5 font-medium ${
                            ingredientCsvMode === 'replace'
                              ? 'bg-[#0047B3] text-white'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          Replace List
                        </button>
                        <button
                          type="button"
                          onClick={() => setIngredientCsvMode('append')}
                          className={`px-2.5 py-1.5 font-medium border-l border-slate-300 ${
                            ingredientCsvMode === 'append'
                              ? 'bg-[#0047B3] text-white'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          Append Rows
                        </button>
                      </div>
                    </div>

                    <textarea
                      rows={3}
                      value={ingredientCsvText}
                      onChange={(e) => {
                        setIngredientCsvText(e.target.value);
                        setIngredientCsvNotice(null);
                      }}
                      placeholder={`Material Code,Material Name,Stage,Formula %,Tolerance %\n${
                        db.materials[0]?.sku ?? 'RM-001'
                      },${db.materials[0]?.name ?? 'Ingredient A'},Dry Blend,60,0.5`}
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                    />

                    {ingredientCsvError && (
                      <div className="p-2.5 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                        {ingredientCsvError}
                      </div>
                    )}

                    {ingredientCsvNotice && (
                      <div className="p-2.5 border border-emerald-300 bg-emerald-50 text-xs text-emerald-800 rounded">
                        {ingredientCsvNotice}
                      </div>
                    )}

                    {parsedIngredientCsv && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-800">
                            Preview: {parsedIngredientCsv.rows.length} matched of{' '}
                            {parsedIngredientCsv.totalRows} row(s) · Sum:{' '}
                            <span
                              className={`font-mono tabular-nums font-semibold ${
                                Math.abs(parsedIngredientCsv.totalPct - 100) <= 0.05
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {parsedIngredientCsv.totalPct.toFixed(2)}%
                            </span>
                            {parsedIngredientCsv.derivedFromWeight &&
                              parsedIngredientCsv.totalWeightKg !== undefined && (
                                <span className="text-slate-600 font-mono">
                                  {' '}
                                  (auto-converted from{' '}
                                  {formatWeight(parsedIngredientCsv.totalWeightKg, weightUnit)})
                                </span>
                              )}
                          </span>
                          {parsedIngredientCsv.errors.length > 0 && (
                            <span className="text-red-700 font-medium">
                              {parsedIngredientCsv.errors.length} issue(s)
                            </span>
                          )}
                        </div>

                        {parsedIngredientCsv.errors.length > 0 && (
                          <div className="p-2.5 border border-red-200 bg-red-50 rounded text-[11px] text-red-800 space-y-0.5 max-h-24 overflow-y-auto">
                            {parsedIngredientCsv.errors.map((errMsg, idx) => (
                              <div key={idx}>{errMsg}</div>
                            ))}
                          </div>
                        )}

                        {parsedIngredientCsv.rows.length > 0 && (
                          <div className="border border-slate-300 bg-white rounded overflow-auto max-h-52">
                            <table className="w-full text-[11px] border-collapse">
                              <thead className="sticky top-0 bg-slate-100 text-slate-600 border-b border-slate-300">
                                <tr>
                                  <th className="py-1.5 px-2 text-left font-semibold">#</th>
                                  <th className="py-1.5 px-2 text-left font-semibold">SKU</th>
                                  <th className="py-1.5 px-2 text-left font-semibold">Material</th>
                                  <th className="py-1.5 px-2 text-left font-semibold">Stage</th>
                                  {parsedIngredientCsv.derivedFromWeight && (
                                    <th className="py-1.5 px-2 text-right font-semibold">
                                      Weight
                                    </th>
                                  )}
                                  <th className="py-1.5 px-2 text-right font-semibold">%</th>
                                  <th className="py-1.5 px-2 text-right font-semibold">Tol ±%</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {parsedIngredientCsv.rows.map((r, idx) => (
                                  <tr key={`${r.lineNum}-${idx}`}>
                                    <td className="py-1 px-2 font-mono text-slate-500">
                                      {idx + 1}
                                    </td>
                                    <td className="py-1 px-2 font-mono text-slate-900">
                                      {r.matchedSku}
                                    </td>
                                    <td className="py-1 px-2 text-slate-800">{r.matchedName}</td>
                                    <td className="py-1 px-2 text-slate-600">{r.stage}</td>
                                    {parsedIngredientCsv.derivedFromWeight && (
                                      <td className="py-1 px-2 font-mono tabular-nums text-right text-slate-700">
                                        {r.weightKg !== undefined
                                          ? formatWeight(r.weightKg, weightUnit)
                                          : '—'}
                                      </td>
                                    )}
                                    <td className="py-1 px-2 font-mono tabular-nums text-right text-slate-900">
                                      {r.percentage.toFixed(2)}%
                                    </td>
                                    <td className="py-1 px-2 font-mono tabular-nums text-right text-slate-600">
                                      ±{r.tolerancePct.toFixed(2)}%
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          {parsedIngredientCsv.derivedFromWeight &&
                          parsedIngredientCsv.totalWeightKg &&
                          parsedIngredientCsv.totalWeightKg > 0 ? (
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={syncBatchSizeFromCsv}
                                onChange={(e) => setSyncBatchSizeFromCsv(e.target.checked)}
                                className="w-3.5 h-3.5 rounded border-slate-400 text-[#0047B3]"
                              />
                              <span>
                                Update Standard Batch Size to{' '}
                                {formatWeight(parsedIngredientCsv.totalWeightKg, weightUnit)}
                              </span>
                            </label>
                          ) : (
                            <span />
                          )}
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setIngredientCsvText('');
                                setIngredientCsvFileName('');
                                setIngredientCsvNotice(null);
                              }}
                              className="touch-key px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:border-slate-500"
                            >
                              Clear
                            </button>
                            <button
                              type="button"
                              disabled={parsedIngredientCsv.ingredients.length === 0}
                              onClick={handleApplyIngredientCsv}
                              className="touch-key inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded disabled:opacity-40"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>
                                Apply {parsedIngredientCsv.ingredients.length} Ingredient(s)
                              </span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="border border-slate-300 divide-y divide-slate-200">
                  <div className="grid grid-cols-12 gap-2 px-2.5 py-2 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <div className="col-span-5">Raw Material</div>
                    <div className="col-span-3">Stage</div>
                    <div className="col-span-2 text-right">Formula %</div>
                    <div className="col-span-1 text-right">Tol ±%</div>
                    <div className="col-span-1 text-right">Del</div>
                  </div>
                  {formIngredients.map((ing, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 p-2.5 items-center text-xs bg-white">
                      <div className="col-span-5">
                        <select
                          value={ing.materialId}
                          onChange={(e) => {
                            const nextMat = db.materials.find((m) => m.id === e.target.value);
                            const next = [...formIngredients];
                            next[idx] = {
                              ...next[idx],
                              materialId: e.target.value,
                              tolerancePct:
                                nextMat?.defaultTolerancePct ?? next[idx].tolerancePct
                            };
                            setFormIngredients(next);
                          }}
                          className="touch-key w-full px-2 py-2 border border-slate-300 rounded bg-white text-slate-900"
                        >
                          {db.materials.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.sku} — {m.name} (±{(m.defaultTolerancePct ?? 0.5).toFixed(2)}%)
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-3">
                        <select
                          value={ing.stage}
                          onChange={(e) => {
                            const next = [...formIngredients];
                            next[idx] = { ...next[idx], stage: e.target.value as IngredientStage };
                            setFormIngredients(next);
                          }}
                          className="touch-key w-full px-2 py-2 border border-slate-300 rounded bg-white text-slate-900"
                        >
                          {STAGES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-2">
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          max="100"
                          value={ing.percentage}
                          onChange={(e) => {
                            const next = [...formIngredients];
                            next[idx] = { ...next[idx], percentage: Number(e.target.value) };
                            setFormIngredients(next);
                          }}
                          className="touch-key w-full px-2 py-2 font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900 text-right"
                          placeholder="%"
                        />
                      </div>
                      <div className="col-span-1">
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          max="25"
                          value={ing.tolerancePct}
                          onChange={(e) => {
                            const next = [...formIngredients];
                            next[idx] = { ...next[idx], tolerancePct: Number(e.target.value) };
                            setFormIngredients(next);
                          }}
                          className="touch-key w-full px-2 py-2 font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900 text-right"
                          title="Individual weighing tolerance (±%)"
                        />
                      </div>
                      <div className="col-span-1 text-right">
                        <button
                          type="button"
                          disabled={formIngredients.length <= 1}
                          onClick={() =>
                            setFormIngredients((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="touch-key p-2 text-slate-500 hover:text-red-600 disabled:opacity-30"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Weighing Tolerance</label>
                  <input
                    value={formTolerance}
                    onChange={(e) => setFormTolerance(e.target.value)}
                    className="touch-key w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Required Scale Class</label>
                  <input
                    value={formScaleClass}
                    onChange={(e) => setFormScaleClass(e.target.value)}
                    className="touch-key w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Dosing Sequence</label>
                  <input
                    value={formDosingSequence}
                    onChange={(e) => setFormDosingSequence(e.target.value)}
                    className="touch-key w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Target Container</label>
                  <input
                    value={formContainerTarget}
                    onChange={(e) => setFormContainerTarget(e.target.value)}
                    className="touch-key w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="touch-key px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="touch-key px-5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingRecipe ? 'Save Revision' : 'Create Formulation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

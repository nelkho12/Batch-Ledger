export type Allergen =
  | 'Wheat'
  | 'Milk'
  | 'Eggs'
  | 'Soy'
  | 'Tree Nuts'
  | 'Peanuts'
  | 'Sesame'
  | 'Fish'
  | 'Shellfish';

export type MaterialCategory =
  | 'Dry Goods'
  | 'Dairy & Fats'
  | 'Sweeteners'
  | 'Proteins'
  | 'Hydrocolloids & Acids'
  | 'Flavors & Extracts';

export type StorageRequirement =
  | 'Ambient (15-22°C)'
  | 'Dry (<55% RH)'
  | 'Refrigerated (2-4°C)'
  | 'Frozen (-18°C)';

export type QaStatus = 'Released' | 'Quarantine' | 'Hold';

export type RecipeStatus = 'Approved' | 'Pending QA' | 'Draft' | 'Archived';

export type BatchStatus =
  | 'Planned'
  | 'In Progress'
  | 'QA Review'
  | 'Released'
  | 'Rejected'
  | 'Cancelled';

export type JobOrderStatus =
  | 'Open'
  | 'In Production'
  | 'On Hold'
  | 'QA Hold'
  | 'Completed'
  | 'Cancelled';

export type JobOrderPriority = 'Standard' | 'Rush' | 'Scheduled';

export type IngredientStage = 'Dry Blend' | 'Wet Emulsion' | 'Finish & Inclusion';

export type StepPhase =
  | 'Job Dispatch'
  | 'Pre-Op & Staging'
  | 'Ingredient Weighing'
  | 'Mixing & Processing'
  | 'CCP Verification'
  | 'Packaging & Yield'
  | 'QA Disposition';

export type StepRecordStatus = 'Pending' | 'In Progress' | 'Completed' | 'Deviation';

export type GhsHazard =
  | 'None'
  | 'Irritant'
  | 'Corrosive'
  | 'Flammable'
  | 'Health Hazard';

export type UserGroupRole =
  | 'Administrator'
  | 'QA Officer'
  | 'Supervisor'
  | 'Weighing Operator';

export type PermissionKey =
  | 'view:operate'
  | 'action:weigh'
  | 'action:batchManage'
  | 'action:overdoseRecalc'
  | 'action:jobDispatch'
  | 'action:jobHold'
  | 'action:recipeEdit'
  | 'action:recipeApprove'
  | 'action:receiveLot'
  | 'action:lotQa'
  | 'action:batchQaRelease'
  | 'action:skuCreate'
  | 'action:calibrateScale'
  | 'action:scaleConfig'
  | 'action:complianceExport'
  | 'action:erpImport'
  | 'action:userAdmin';

export interface WorkstationUser {
  id: string;
  name: string;
  role: UserGroupRole;
  badgeBarcode: string;
  permissions: string[];
  functionAccess?: PermissionKey[];
  pinHash?: string;
  hasPin?: boolean;
  tokenVersion?: number;
}

export type ScaleTransportMode =
  | 'Simulated'
  | 'Modbus TCP'
  | 'LAN TCP Socket'
  | 'Serial-to-LAN Gateway';

export type ScaleProtocolType =
  | 'Simulated Load Cell'
  | 'Modbus TCP (FC03/FC04)'
  | 'Minebea Intec SBI / xBPI'
  | 'Mettler Toledo MT-SICS'
  | 'Toledo Continuous'
  | 'OHAUS / Generic ASCII';

export type ModbusDataType = 'INT16' | 'UINT16' | 'INT32' | 'UINT32' | 'FLOAT32';
export type ModbusByteOrder = 'ABCD' | 'CDAB' | 'BADC' | 'DCBA';
export type SerialParity = 'None' | 'Even' | 'Odd';
export type LineEndingType = 'CRLF' | 'LF' | 'CR';

export interface ScaleConnectionConfig {
  transport: ScaleTransportMode;
  protocol: ScaleProtocolType;
  host: string;
  port: number;
  timeoutMs: number;
  pollIntervalMs: number;
  modbusUnitId: number;
  modbusFunctionCode: 3 | 4;
  modbusRegisterAddress: number;
  modbusDataType: ModbusDataType;
  modbusByteOrder: ModbusByteOrder;
  scaleFactorToKg: number;
  modbusZeroCoil?: number;
  modbusTareCoil?: number;
  baudRate?: number;
  dataBits?: 7 | 8;
  parity?: SerialParity;
  stopBits?: 1 | 2;
  lineEnding?: LineEndingType;
  pollCommand?: string;
  zeroCommand?: string;
  tareCommand?: string;
}

export interface ScaleTestResult {
  scaleId: string;
  reachable: boolean;
  simulated?: boolean;
  transport: ScaleTransportMode;
  protocol: ScaleProtocolType;
  endpoint: string;
  latencyMs: number;
  weightKg?: number;
  rawValue?: number;
  unit?: string;
  stable?: boolean;
  rawTx: string;
  rawRx: string;
  error?: string;
  testedAt: string;
}

export interface ScaleLiveReading {
  scaleId: string;
  simulated?: boolean;
  transport: ScaleTransportMode;
  protocol: ScaleProtocolType;
  weightKg: number;
  unit: string;
  stable: boolean;
  latencyMs: number;
  rawRx?: string;
  timestamp: string;
}

export type ScaleVerificationStandard = 'GWP™' | 'OIML R76' | 'NTEP HB44' | 'USP <41>';
export type ScaleTestType =
  | 'Sensitivity & Repeatability'
  | 'Eccentricity + Repeatability'
  | 'Single-Point Check';

export interface ScaleRoutineTestPlan {
  standard: ScaleVerificationStandard;
  testType: ScaleTestType;
  frequencyHours: number;
  lastRoutineTestAt?: string;
  nextRoutineTestDue?: string;
}

export interface ScaleWeightCheckPoint {
  id: string;
  label: string;
  weightClass?: string;
  weightSerial?: string;
  referenceWeightKg: number;
  measuredWeightKg: number;
  deviationG: number;
  passed: boolean;
}

export interface ScaleDevice {
  id: string;
  name: string;
  model: string;
  category: 'Micro Balance' | 'Bench Scale' | 'Floor Scale';
  minKg: number;
  maxKg: number;
  readabilityKg: number;
  calibrationStatus: 'Calibrated' | 'Due Soon' | 'Out of Tolerance';
  lastCalibratedAt: string;
  nextCalibrationDue: string;
  certificateNumber?: string;
  certificateExpiryDate?: string;
  testWeightKg: number;
  toleranceG: number;
  routineTestPlan?: ScaleRoutineTestPlan;
  connectionConfig?: ScaleConnectionConfig;
  connectionStatus?: 'Simulated' | 'Connected' | 'Disconnected' | 'Error';
  lastCommunicationAt?: string;
  lastError?: string;
}

export interface ScaleCalibrationRecord {
  id: string;
  scaleId: string;
  scaleName: string;
  timestamp: string;
  referenceWeightKg: number;
  measuredWeightKg: number;
  deviationG: number;
  passed: boolean;
  operator: string;
  standard?: ScaleVerificationStandard;
  testType?: ScaleTestType;
  certificateNumber?: string;
  certificateExpiryDate?: string;
  testWeightClass?: string;
  testWeightSerial?: string;
  weightChecks?: ScaleWeightCheckPoint[];
  notes?: string;
}

export type InterfaceMode = 'pc' | 'touchscreen';

export interface CollationItem {
  id: string;
  materialId: string;
  sku: string;
  materialName: string;
  stage: IngredientStage;
  lotId: string;
  lotCode: string;
  containerCode: string;
  weighedKg: number;
  collated: boolean;
  collatedBy?: string;
  collatedAt?: string;
  vesselRef?: string;
}

export interface PickingItem {
  materialId: string;
  sku: string;
  materialName: string;
  lotCode: string;
  storageZone: string;
  targetKg: number;
  picked: boolean;
  pickedBy?: string;
  pickedAt?: string;
}

export interface SecondSignature {
  signedBy: string;
  role: UserGroupRole;
  reason: string;
  signedAt: string;
}

export type AuditCategory =
  | 'Weighing'
  | 'Overdosage'
  | 'Batch Resize'
  | 'Calibration'
  | 'Picking'
  | 'Collation'
  | 'QA Disposition'
  | 'Recipe Governance'
  | 'Data Exchange'
  | 'Production Step'
  | 'PLC';

export interface AuditTrailEntry {
  id: string;
  timestamp: string;
  category: AuditCategory;
  entityRef: string;
  action: string;
  details: string;
  operator: string;
  secondSigner?: string;
}

export interface NutritionProfile {
  calories: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
  sugarG: number;
  sodiumMg: number;
}

export type PackingUnit = 'Bag' | 'Drum' | 'Pail' | 'Carton' | 'Box' | 'Tote' | 'Bulk';

export interface RawMaterial {
  id: string;
  sku: string;
  name: string;
  category: MaterialCategory;
  defaultUnitCostPerKg: number;
  reorderPointKg: number;
  allergens: Allergen[];
  storageRequirement: StorageRequirement;
  defaultTolerancePct?: number;
  activeContentPct?: number;
  packingUnit?: PackingUnit;
  preWeighedBag?: boolean;
  bagWeightKg?: number;
  ghsHazards?: GhsHazard[];
  ghsSafetyText?: string;
  barcode?: string;
  nutritionPer100g: NutritionProfile;
}

export interface InventoryLot {
  id: string;
  lotCode: string;
  materialId: string;
  supplierName?: string;
  coaNumber: string;
  receivedDate: string;
  expiryDate: string;
  qtyInitialKg: number;
  qtyAvailableKg: number;
  qtyReservedKg: number;
  unitCostPerKg: number;
  qaStatus: QaStatus;
  qaVerifiedBy?: string;
  qaNotes?: string;
  storageZone: string;
}

export interface RecipeIngredient {
  materialId: string;
  percentage: number;
  tolerancePct: number;
  stage: IngredientStage;
}

export interface CcpStep {
  id: string;
  stepName: string;
  criticalLimit: string;
  monitoringMethod: string;
}

export interface RecipeProcessStep {
  id: string;
  stepNumber: number;
  phase: StepPhase;
  title: string;
  targetParameters: string;
}

export type RecipeWorkflowAction =
  | 'Created'
  | 'Updated'
  | 'New Revision'
  | 'Submitted for QA'
  | 'Approved'
  | 'Rejected to Draft'
  | 'Archived';

export interface RecipeApprovalHistoryEntry {
  id: string;
  timestamp: string;
  revision: string;
  action: RecipeWorkflowAction;
  fromStatus?: RecipeStatus;
  toStatus: RecipeStatus;
  actor: string;
  actorRole: UserGroupRole;
  comment?: string;
}

export interface RecipeRevisionSnapshot {
  id: string;
  revision: string;
  status: RecipeStatus;
  updatedAt: string;
  approvedBy: string;
  standardBatchSizeKg: number;
  expectedYieldPct: number;
  shelfLifeDays: number;
  confidential?: boolean;
  ingredients: RecipeIngredient[];
  changeSummary: string;
  savedBy: string;
}

export interface Recipe {
  id: string;
  code: string;
  name: string;
  revision: string;
  status: RecipeStatus;
  confidential?: boolean;
  category: string;
  standardBatchSizeKg: number;
  expectedYieldPct: number;
  shelfLifeDays: number;
  targetSpecs: {
    weighingTolerance: string;
    requiredScaleClass: string;
    dosingSequence: string;
    containerTarget: string;
  };
  storageInstructions: string;
  ingredients: RecipeIngredient[];
  processSteps?: RecipeProcessStep[];
  ccpSteps: CcpStep[];
  updatedAt: string;
  approvedBy: string;
  submittedForQaAt?: string;
  submittedForQaBy?: string;
  submittedForQaById?: string;
  approvalHistory?: RecipeApprovalHistoryEntry[];
  versionHistory?: RecipeRevisionSnapshot[];
}

export interface LotAllocationEntry {
  entryId?: string;
  lotId: string;
  lotCode: string;
  coaNumber: string;
  allocatedKg: number;
  actualWeighedKg?: number;
  verified: boolean;
  verifiedAt?: string;
  verifiedBy?: string;
  scaleId?: string;
  partialWeighCount?: number;
  preWeighed?: boolean;
  operatorNotes?: string;
  unitCostPerKg: number;
  entryMethod?: 'scale' | 'manual' | 'PLC';
  simulatedPlc?: boolean;
}

export interface BatchIngredientAllocation {
  materialId: string;
  materialName: string;
  sku: string;
  stage: IngredientStage;
  targetKg: number;
  potencyAdjustedTargetKg?: number;
  tolerancePct: number;
  lotsUsed: LotAllocationEntry[];
}

export interface CcpLogEntry {
  ccpId: string;
  stepName: string;
  criticalLimit: string;
  actualReading: string;
  passed: boolean;
  checkedBy: string;
  checkedAt: string;
}

export interface BatchStepRecord {
  id: string;
  stepNumber: number;
  phase: StepPhase;
  title: string;
  targetSpec: string;
  actualObservation: string;
  status: StepRecordStatus;
  operator: string;
  recordedAt?: string;
  notes?: string;
}

export interface BatchRun {
  id: string;
  batchNumber: string;
  finishedLotCode: string;
  jobOrderId?: string;
  jobNumber?: string;
  batchSequenceLabel?: string;
  recipeId: string;
  recipeCode: string;
  recipeName: string;
  recipeRevision: string;
  status: BatchStatus;
  productionLine: string;
  leadOperator: string;
  plannedDate: string;
  startedAt?: string;
  completedAt?: string;
  targetBatchSizeKg: number;
  actualYieldKg?: number;
  yieldVariancePct?: number;
  expiryDate?: string;
  allergensDeclared: Allergen[];
  allocations: BatchIngredientAllocation[];
  stepRecords: BatchStepRecord[];
  ccpLogs: CcpLogEntry[];
  preOpSanitationPassed: boolean;
  allergenCleanVerified: boolean;
  paused?: boolean;
  pausedAt?: string;
  pausedBy?: string;
  overdosageRecalculated?: boolean;
  recalcFactor?: number;
  linearResizeApplied?: boolean;
  checkAndAdjustNotes?: string;
  pickingVerified?: boolean;
  pickingItems?: PickingItem[];
  collationVerified?: boolean;
  collationItems?: CollationItem[];
  collationVessel?: string;
  secondSignature?: SecondSignature;
  qaReleaseBy?: string;
  qaReleaseAt?: string;
  qaReleaseNotes?: string;
}

export interface ProductionEventLog {
  id: string;
  timestamp: string;
  batchNumber: string;
  phase: StepPhase;
  action: string;
  details: string;
  operator: string;
  status: StepRecordStatus;
}

export interface JobOrder {
  id: string;
  jobNumber: string;
  recipeId: string;
  recipeCode: string;
  recipeName: string;
  recipeRevision: string;
  customerOrOrderRef: string;
  priority: JobOrderPriority;
  status: JobOrderStatus;
  targetTotalQtyKg: number;
  batchSizeLimitKg: number;
  scheduledDate: string;
  dueDate: string;
  validUntil?: string;
  autoCancelExpired?: boolean;
  productionLine: string;
  supervisor: string;
  notes: string;
  createdAt: string;
  completedAt?: string;
  heldAt?: string;
  heldBy?: string;
  holdReason?: string;
  previousStatus?: 'Open' | 'In Production' | 'QA Hold';
  batchIds: string[];
  eventLogs: ProductionEventLog[];
}

export type StockMovementType =
  | 'Receive'
  | 'Batch Consume'
  | 'QA Adjustment'
  | 'Scrap / Waste';

export interface StockMovement {
  id: string;
  timestamp: string;
  type: StockMovementType;
  lotId: string;
  lotCode: string;
  materialId: string;
  materialName: string;
  deltaKg: number;
  balanceAfterKg: number;
  referenceId: string;
  operator: string;
  notes: string;
}

export type WeightDisplayUnit = 'kg' | 'g';

export type TouchscreenResolutionPreset =
  | 'auto'
  | '800x600'
  | '1024x768'
  | '1280x800'
  | '1366x768'
  | '1920x1080'
  | '1080x1920'
  | 'custom';

export type TouchscreenFitMode = 'responsive' | 'fit' | 'scroll';
export type TouchscreenDensity = 'compact' | 'standard' | 'glove';
export type TouchscreenReadoutSize = 'compact' | 'standard' | 'large';

export interface TouchscreenUiSettings {
  resolutionPreset: TouchscreenResolutionPreset;
  customWidthPx: number;
  customHeightPx: number;
  fitMode: TouchscreenFitMode;
  uiScalePct: number;
  density: TouchscreenDensity;
  readoutSize: TouchscreenReadoutSize;
  showRadialGauge: boolean;
  compactHeader: boolean;
  highContrast: boolean;
  showSessionBar: boolean;
  showBatchSelector: boolean;
  showStageAndPick: boolean;
  showBarcodeScanner: boolean;
  showScaleSelector: boolean;
  showSopStrip: boolean;
  showJobOrderProgress: boolean;
  showLoadCellControls: boolean;
  showManualKeypad: boolean;
  showOperatorNotes: boolean;
  showComponentQueue: boolean;
  showPcSwitchButton: boolean;
}

export interface SystemSettings {
  weightUnit: WeightDisplayUnit;
  touchscreenSettings?: TouchscreenUiSettings;
  jobHoldAccessBackfilled?: boolean;
  counters?: {
    batchSeq?: number;
    jobOrderSeq?: number;
    calSeq?: number;
  };
  updatedBy?: string;
  updatedAt?: string;
}

export interface PaginationMeta {
  hasMore: boolean;
  nextCursor: string | null;
}

export type PlcJobStatus =
  | 'Queued'
  | 'Sent'
  | 'Accepted'
  | 'Rejected'
  | 'Weighed'
  | 'Failed'
  | 'Cancelled';

export type PlcSimulationScenario =
  | 'normal'
  | 'out_of_tolerance'
  | 'rejected'
  | 'duplicate';

export interface PlcConfigRecord {
  id: string;
  enabled: boolean;
  stationName: string;
  pairingKeyHash?: string;
  pairingKeyPrefix?: string;
  pairingKeyCreatedAt?: string;
  simulatePlc: boolean;
  bridgeVersion?: string;
  plcConnected: boolean;
  lastHeartbeatAt?: string;
  lastRecordReceivedAt?: string;
  nextJobNumber: number;
  nextBatchNumber: number;
  updatedBy?: string;
  updatedAtIso?: string;
}

export interface PlcConfigPublic {
  id: string;
  enabled: boolean;
  stationName: string;
  hasPairingKey: boolean;
  pairingKeyPrefix?: string;
  pairingKeyCreatedAt?: string;
  simulatePlc: boolean;
  bridgeVersion?: string;
  plcConnected: boolean;
  lastHeartbeatAt?: string;
  lastRecordReceivedAt?: string;
  nextJobNumber: number;
  nextBatchNumber: number;
  updatedBy?: string;
  updatedAtIso?: string;
  online: boolean;
  locked: boolean;
}

export interface PlcMaterialCode {
  id: string;
  materialId: string;
  plcCode: number;
}

export interface PlcBatchLink {
  id: string;
  batchId: string;
  plcBatchNumber: number;
  plcPaused: boolean;
  pauseReason?: string;
  pauseBy?: string;
  pauseAt?: string;
  pausedJobNumber?: number;
  hasSimulatedWeight: boolean;
  simulatedAt?: string;
}

export interface PlcJob {
  id: string;
  jobNumber: number;
  batchNumber: number;
  lineNumber: number;
  materialCode: number;
  targetGrams: number;
  toleranceGrams: number;
  batchId: string;
  batchCode: string;
  materialId: string;
  materialName: string;
  sku: string;
  lotId: string;
  lotCode: string;
  entryId: string;
  stationName: string;
  status: PlcJobStatus;
  actualGrams?: number;
  alarmCode?: number;
  errorReason?: string;
  simulated: boolean;
  retryOfJobNumber?: number;
  sentAt?: string;
  acceptedAt?: string;
  completedAt?: string;
  createdBy: string;
  createdAtIso: string;
}

export interface PlcRecord {
  id: string;
  recordKey: string;
  recordNumber: number;
  plcSessionId: string;
  jobNumber: number;
  batchNumber: number;
  lineNumber: number;
  materialCode: number;
  actualGrams: number;
  alarmCode: number;
  recordTime: string;
  rawPayload: Record<string, unknown>;
  matchStatus: 'Matched' | 'Failed' | 'Duplicate';
  failureReason?: string;
  simulated: boolean;
  processedAtIso: string;
}

export interface PlcLineEligibility {
  entryId: string;
  materialId: string;
  materialName: string;
  sku: string;
  lotId: string;
  lotCode: string;
  targetKg: number;
  targetGrams: number;
  toleranceGrams: number;
  lineNumber: number;
  materialCode: number | null;
  verified: boolean;
  entryMethod?: 'scale' | 'manual' | 'PLC';
  simulatedPlc?: boolean;
  eligible: boolean;
  reasons: string[];
  activeJob?: PlcJob | null;
  latestJob?: PlcJob | null;
}

export interface ManufacturingDatabase {
  materials: RawMaterial[];
  lots: InventoryLot[];
  recipes: Recipe[];
  jobOrders: JobOrder[];
  batches: BatchRun[];
  movements: StockMovement[];
  scales: ScaleDevice[];
  calibrationLogs: ScaleCalibrationRecord[];
  users: WorkstationUser[];
  auditTrail: AuditTrailEntry[];
  systemSettings?: SystemSettings;
  authSetupComplete?: boolean;
  plcConfigs?: PlcConfigRecord[];
  plcMaterialCodes?: PlcMaterialCode[];
  plcBatchLinks?: PlcBatchLink[];
  plcJobs?: PlcJob[];
  plcRecords?: PlcRecord[];
  pagination?: {
    lots: PaginationMeta;
    jobOrders: PaginationMeta;
    batches: PaginationMeta;
    movements: PaginationMeta;
    calibrationLogs: PaginationMeta;
    auditTrail: PaginationMeta;
  };
}

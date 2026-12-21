import type { PermissionKey, UserGroupRole, WorkstationUser } from '../types';

export type { PermissionKey };

export type PermissionGroupName =
  | 'Production & Weighing'
  | 'Formulations & Recipes'
  | 'Inventory & Warehouse'
  | 'Scales & Calibration'
  | 'Compliance & System Admin';

export interface PermissionDefinition {
  key: PermissionKey;
  group: PermissionGroupName;
  label: string;
  description: string;
}

export const PERMISSION_CATALOG: PermissionDefinition[] = [
  {
    key: 'view:operate',
    group: 'Production & Weighing',
    label: 'Access Weighing Terminal',
    description: 'Open production batches and inspect live scale weighing stations.'
  },
  {
    key: 'action:weigh',
    group: 'Production & Weighing',
    label: 'Weigh & Pick Lots',
    description: 'Scan FEFO lots, tare containers, record weigh-outs, and complete SOP steps.'
  },
  {
    key: 'action:batchManage',
    group: 'Production & Weighing',
    label: 'Start, Pause & Cancel Batches',
    description: 'Initiate new batch runs, resize batches, pause/resume, or cancel runs.'
  },
  {
    key: 'action:overdoseRecalc',
    group: 'Production & Weighing',
    label: 'Overdosage Recalculation',
    description: 'Approve over-tolerance recalculations and act as second signer.'
  },
  {
    key: 'action:jobDispatch',
    group: 'Production & Weighing',
    label: 'Create & Dispatch Job Orders',
    description: 'Schedule production job orders, spawn batches, and submit formulas to QA.'
  },
  {
    key: 'action:jobHold',
    group: 'Production & Weighing',
    label: 'Hold / Resume Job Orders',
    description: 'Place job orders on urgent hold before or during weighing, and release holds to resume.'
  },
  {
    key: 'action:recipeEdit',
    group: 'Formulations & Recipes',
    label: 'Create, Edit & Revise Recipes',
    description: 'Author master formulations, edit ingredient percentages, and branch revisions.'
  },
  {
    key: 'action:recipeApprove',
    group: 'Formulations & Recipes',
    label: 'Approve / Reject Recipes',
    description: 'Release Pending QA formulations for production or return revisions to Draft.'
  },
  {
    key: 'action:receiveLot',
    group: 'Inventory & Warehouse',
    label: 'Receive Raw Material Lots',
    description: 'Log incoming raw material lots, COAs, and storage locations.'
  },
  {
    key: 'action:lotQa',
    group: 'Inventory & Warehouse',
    label: 'Lot QA Disposition',
    description: 'Release, Hold, or Quarantine raw material lots and adjust stock balances.'
  },
  {
    key: 'action:skuCreate',
    group: 'Inventory & Warehouse',
    label: 'Create Raw Materials',
    description: 'Define new raw material items, allergens, GHS hazards, and potency specs.'
  },
  {
    key: 'action:calibrateScale',
    group: 'Scales & Calibration',
    label: 'Scale Calibration & Routine Tests',
    description: 'Run check-weight verifications and record GWP/OIML calibration logs.'
  },
  {
    key: 'action:scaleConfig',
    group: 'Scales & Calibration',
    label: 'Configure Scale Devices & LAN',
    description: 'Add weighing devices and edit Modbus TCP, LAN socket, or serial settings.'
  },
  {
    key: 'action:batchQaRelease',
    group: 'Compliance & System Admin',
    label: 'Batch QA Release / Reject',
    description: 'Perform final electronic QA disposition on completed batch records.'
  },
  {
    key: 'action:complianceExport',
    group: 'Compliance & System Admin',
    label: 'Export Compliance BMR & Audits',
    description: 'Export Electronic Batch Records, audit logs, and XML/CSV reports.'
  },
  {
    key: 'action:erpImport',
    group: 'Compliance & System Admin',
    label: 'ERP / MES Data Exchange',
    description: 'Import external formulation XML/JSON payloads and synchronize ERP records.'
  },
  {
    key: 'action:userAdmin',
    group: 'Compliance & System Admin',
    label: 'User & Access Administration',
    description: 'Create workstation users, reset PINs, and configure ticked function access.'
  }
];

export const ALL_PERMISSION_KEYS: PermissionKey[] = PERMISSION_CATALOG.map((p) => p.key);

export interface RoleLevelInfo {
  level: 1 | 2 | 3 | 4;
  label: string;
  summary: string;
  permissions: PermissionKey[];
  highlights: string[];
  restricted: string[];
}

export const ROLE_LEVELS: Record<UserGroupRole, RoleLevelInfo> = {
  'Weighing Operator': {
    level: 1,
    label: 'Level 1 · Floor Operator',
    summary: 'Execute picking, scale weighing, SOP steps, label printing, and lot receipts.',
    permissions: [
      'view:operate',
      'action:weigh',
      'action:receiveLot'
    ],
    highlights: [
      'Stage & pick warehouse FEFO lots',
      'Weigh ingredients, pause, & split lots',
      'Complete SOP checks, yield & labels',
      'Receive raw lots into Quarantine'
    ],
    restricted: [
      'Start/cancel batches & Job Orders',
      'Overdosage formula recalculation',
      'QA lot/batch release & scale calibration',
      'Formula edits, ERP import & user admin'
    ]
  },
  Supervisor: {
    level: 2,
    label: 'Level 2 · Production Supervisor',
    summary: 'Dispatch job orders, manage batch runs, recalibrate scales, and co-sign deviations.',
    permissions: [
      'view:operate',
      'action:weigh',
      'action:batchManage',
      'action:overdoseRecalc',
      'action:jobDispatch',
      'action:jobHold',
      'action:receiveLot',
      'action:calibrateScale'
    ],
    highlights: [
      'All Level 1 floor weighing actions',
      'Create Job Orders & dispatch batches',
      'Approve overdosage recalc & 2nd signature',
      'Log daily scale calibration checks'
    ],
    restricted: [
      'QA Release/Reject of finished batches',
      'Lot QA Quarantine/Hold disposition',
      'Master formulation edits & ERP import'
    ]
  },
  'QA Officer': {
    level: 3,
    label: 'Level 3 · Quality Assurance',
    summary: 'Verify raw lot COAs, release finished batches, co-sign deviations, and export audits.',
    permissions: [
      'view:operate',
      'action:overdoseRecalc',
      'action:receiveLot',
      'action:lotQa',
      'action:batchQaRelease',
      'action:recipeApprove',
      'action:complianceExport'
    ],
    highlights: [
      'Release/Hold/Quarantine raw material lots',
      'Approve or reject Master Formulation revisions',
      'Approve & release finished production batches',
      'Dual-signature audit & traceability export'
    ],
    restricted: [
      'Floor scale dosing & job dispatch',
      'Scale calibration & formula revisions',
      'ERP/MES import & user administration'
    ]
  },
  Administrator: {
    level: 4,
    label: 'Level 4 · System Administrator',
    summary: 'Unrestricted access across formulations, materials, calibration, ERP exchange, and users.',
    permissions: [
      'view:operate',
      'action:weigh',
      'action:batchManage',
      'action:overdoseRecalc',
      'action:jobDispatch',
      'action:jobHold',
      'action:recipeEdit',
      'action:recipeApprove',
      'action:receiveLot',
      'action:lotQa',
      'action:batchQaRelease',
      'action:skuCreate',
      'action:calibrateScale',
      'action:scaleConfig',
      'action:complianceExport',
      'action:erpImport',
      'action:userAdmin'
    ],
    highlights: [
      'Full access to all production & QA actions',
      'Create, clone & edit Master Formulations',
      'Manage user accounts, role levels & PINs',
      'ERP/MES import/export & scale setup'
    ],
    restricted: []
  }
};

export function sanitizePermissionKeys(keys: unknown): PermissionKey[] {
  if (!Array.isArray(keys)) return [];
  const validSet = new Set<PermissionKey>(ALL_PERMISSION_KEYS);
  const seen = new Set<PermissionKey>();
  const result: PermissionKey[] = [];
  for (const item of keys) {
    if (typeof item === 'string' && validSet.has(item as PermissionKey) && !seen.has(item as PermissionKey)) {
      seen.add(item as PermissionKey);
      result.push(item as PermissionKey);
    }
  }
  return result;
}

export function getUserFunctionAccess(
  user: Pick<WorkstationUser, 'role' | 'functionAccess'> | undefined
): PermissionKey[] {
  if (!user) return [];
  if (Array.isArray(user.functionAccess)) {
    return sanitizePermissionKeys(user.functionAccess);
  }
  return [...(ROLE_LEVELS[user.role]?.permissions ?? [])];
}

export function getPermissionLabels(keys: PermissionKey[]): string[] {
  const keySet = new Set(keys);
  return PERMISSION_CATALOG.filter((item) => keySet.has(item.key)).map((item) => item.label);
}

export function hasCustomFunctionAccess(
  user: Pick<WorkstationUser, 'role' | 'functionAccess'> | undefined
): boolean {
  if (!user || !Array.isArray(user.functionAccess)) return false;
  const userSet = new Set(sanitizePermissionKeys(user.functionAccess));
  const roleSet = new Set(ROLE_LEVELS[user.role]?.permissions ?? []);
  if (userSet.size !== roleSet.size) return true;
  for (const k of userSet) {
    if (!roleSet.has(k)) return true;
  }
  return false;
}

export function hasPermission(
  subject: Pick<WorkstationUser, 'role' | 'functionAccess'> | UserGroupRole | undefined,
  perm: PermissionKey
): boolean {
  if (!subject) return false;
  if (typeof subject === 'string') {
    return ROLE_LEVELS[subject]?.permissions.includes(perm) ?? false;
  }
  if (Array.isArray(subject.functionAccess)) {
    return subject.functionAccess.includes(perm);
  }
  return ROLE_LEVELS[subject.role]?.permissions.includes(perm) ?? false;
}

export function getRoleDefaultPermissions(role: UserGroupRole): string[] {
  return ROLE_LEVELS[role]?.highlights ?? [];
}

const PC_CONTROL_PERMS: PermissionKey[] = [
  'action:recipeEdit',
  'action:recipeApprove',
  'action:jobDispatch',
  'action:jobHold',
  'action:batchManage',
  'action:lotQa',
  'action:skuCreate',
  'action:calibrateScale',
  'action:scaleConfig',
  'action:batchQaRelease',
  'action:complianceExport',
  'action:erpImport',
  'action:userAdmin'
];

export function canAccessPcInterface(
  user: Pick<WorkstationUser, 'role' | 'functionAccess'> | undefined
): boolean {
  if (!user) return false;
  return PC_CONTROL_PERMS.some((perm) => hasPermission(user, perm));
}

export function getDefaultInterfaceForUser(
  user: Pick<WorkstationUser, 'role' | 'functionAccess'> | undefined
): 'pc' | 'touchscreen' {
  if (!user) return 'touchscreen';
  if (user.role === 'Weighing Operator' && !canAccessPcInterface(user)) {
    return 'touchscreen';
  }
  return canAccessPcInterface(user) ? 'pc' : 'touchscreen';
}

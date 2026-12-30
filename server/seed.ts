import type { ManufacturingDatabase } from '../src/types.ts';

export function createSeedDatabase(): ManufacturingDatabase {
  return {
    systemSettings: {
      weightUnit: 'kg',
      jobHoldAccessBackfilled: true
    },
    materials: [],
    lots: [],
    recipes: [],
    batches: [],
    movements: [],
    jobOrders: [],
    scales: [],
    calibrationLogs: [],
    users: [
      {
        id: 'usr-chen',
        name: 'R. Chen',
        role: 'Supervisor',
        badgeBarcode: 'USR-201',
        permissions: [
          'Access Weighing Terminal',
          'Weigh & Pick Lots',
          'Start, Pause & Cancel Batches',
          'Overdosage Recalculation',
          'Create & Dispatch Job Orders',
          'Hold / Resume Job Orders',
          'Receive Raw Material Lots',
          'Scale Calibration & Routine Tests'
        ],
        functionAccess: [
          'view:operate',
          'action:weigh',
          'action:batchManage',
          'action:overdoseRecalc',
          'action:jobDispatch',
          'action:jobHold',
          'action:receiveLot',
          'action:calibrateScale'
        ]
      },
      {
        id: 'usr-kowalski',
        name: 'J. Kowalski',
        role: 'Weighing Operator',
        badgeBarcode: 'USR-301',
        permissions: [
          'Access Weighing Terminal',
          'Weigh & Pick Lots',
          'Receive Raw Material Lots'
        ],
        functionAccess: ['view:operate', 'action:weigh', 'action:receiveLot']
      },
      {
        id: 'usr-alvarez',
        name: 'M. Alvarez',
        role: 'QA Officer',
        badgeBarcode: 'USR-101',
        permissions: [
          'Access Weighing Terminal',
          'Overdosage Recalculation',
          'Approve / Reject Recipes',
          'Receive Raw Material Lots',
          'Lot QA Disposition',
          'Batch QA Release / Reject',
          'Export Compliance BMR & Audits'
        ],
        functionAccess: [
          'view:operate',
          'action:overdoseRecalc',
          'action:receiveLot',
          'action:lotQa',
          'action:batchQaRelease',
          'action:recipeApprove',
          'action:complianceExport'
        ]
      },
      {
        id: 'usr-morales',
        name: 'D. Morales',
        role: 'Weighing Operator',
        badgeBarcode: 'USR-302',
        permissions: [
          'Access Weighing Terminal',
          'Weigh & Pick Lots',
          'Receive Raw Material Lots'
        ],
        functionAccess: ['view:operate', 'action:weigh', 'action:receiveLot']
      },
      {
        id: 'usr-rostova',
        name: 'Dr. Elena Rostova',
        role: 'Administrator',
        badgeBarcode: 'USR-001',
        permissions: [
          'Access Weighing Terminal',
          'Weigh & Pick Lots',
          'Start, Pause & Cancel Batches',
          'Overdosage Recalculation',
          'Create & Dispatch Job Orders',
          'Hold / Resume Job Orders',
          'Create, Edit & Revise Recipes',
          'Approve / Reject Recipes',
          'Receive Raw Material Lots',
          'Lot QA Disposition',
          'Create Raw Materials',
          'Scale Calibration & Routine Tests',
          'Configure Scale Devices & LAN',
          'Batch QA Release / Reject',
          'Export Compliance BMR & Audits',
          'ERP / MES Data Exchange',
          'User & Access Administration'
        ],
        functionAccess: [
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
        ]
      }
    ],
    auditTrail: [],
    plcConfigs: [],
    plcMaterialCodes: [],
    plcBatchLinks: [],
    plcJobs: [],
    plcRecords: []
  };
}

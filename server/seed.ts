import type { ManufacturingDatabase } from '../src/types.ts';

export function createSeedDatabase(): ManufacturingDatabase {
  return {
    systemSettings: {
      weightUnit: 'kg'
    },
    materials: [
      {
        id: 'mat-oat-01',
        sku: 'RM-1012',
        name: 'Rolled Whole Grain Oats (GF)',
        category: 'Dry Goods',
        defaultUnitCostPerKg: 2.85,
        reorderPointKg: 150,
        allergens: [],
        storageRequirement: 'Dry (<55% RH)',
        defaultTolerancePct: 0.5,
        preWeighedBag: true,
        bagWeightKg: 25,
        nutritionPer100g: { calories: 389, proteinG: 16.9, fatG: 6.9, carbsG: 66.3, sugarG: 0.9, sodiumMg: 2 }
      },
      {
        id: 'mat-alm-02',
        sku: 'RM-1044',
        name: 'Roasted Diced California Almonds',
        category: 'Dry Goods',
        defaultUnitCostPerKg: 11.4,
        reorderPointKg: 80,
        allergens: ['Tree Nuts'],
        storageRequirement: 'Dry (<55% RH)',
        defaultTolerancePct: 0.5,
        nutritionPer100g: { calories: 579, proteinG: 21.2, fatG: 49.9, carbsG: 21.6, sugarG: 4.4, sodiumMg: 1 }
      },
      {
        id: 'mat-hny-03',
        sku: 'RM-2008',
        name: 'Wildflower Raw Honey (Grade A)',
        category: 'Sweeteners',
        defaultUnitCostPerKg: 7.2,
        reorderPointKg: 100,
        allergens: [],
        storageRequirement: 'Ambient (15-22°C)',
        defaultTolerancePct: 0.5,
        nutritionPer100g: { calories: 304, proteinG: 0.3, fatG: 0, carbsG: 82.4, sugarG: 82.1, sodiumMg: 4 }
      },
      {
        id: 'mat-but-04',
        sku: 'RM-3015',
        name: 'Creamy Almond Butter (Unsalted)',
        category: 'Dairy & Fats',
        defaultUnitCostPerKg: 12.6,
        reorderPointKg: 60,
        allergens: ['Tree Nuts'],
        storageRequirement: 'Ambient (15-22°C)',
        defaultTolerancePct: 0.5,
        nutritionPer100g: { calories: 614, proteinG: 21.0, fatG: 55.5, carbsG: 18.8, sugarG: 4.4, sodiumMg: 7 }
      },
      {
        id: 'mat-whey-05',
        sku: 'RM-4022',
        name: 'Whey Protein Isolate 90%',
        category: 'Proteins',
        defaultUnitCostPerKg: 19.8,
        reorderPointKg: 50,
        allergens: ['Milk'],
        storageRequirement: 'Dry (<55% RH)',
        defaultTolerancePct: 0.3,
        activeContentPct: 90,
        ghsHazards: ['None'],
        ghsSafetyText: 'Airborne protein dust: scoop gently; Milk allergen containment zone.',
        barcode: 'RM-4022-WHEY',
        nutritionPer100g: { calories: 375, proteinG: 90.0, fatG: 0.8, carbsG: 1.5, sugarG: 0.8, sodiumMg: 180 }
      },
      {
        id: 'mat-flx-06',
        sku: 'RM-1088',
        name: 'Milled Golden Flaxseed',
        category: 'Dry Goods',
        defaultUnitCostPerKg: 4.1,
        reorderPointKg: 40,
        allergens: [],
        storageRequirement: 'Refrigerated (2-4°C)',
        defaultTolerancePct: 0.3,
        nutritionPer100g: { calories: 534, proteinG: 18.3, fatG: 42.2, carbsG: 28.9, sugarG: 1.6, sodiumMg: 30 }
      },
      {
        id: 'mat-slt-07',
        sku: 'RM-5003',
        name: 'Fine Sea Salt (Food Grade)',
        category: 'Hydrocolloids & Acids',
        defaultUnitCostPerKg: 0.95,
        reorderPointKg: 25,
        allergens: [],
        storageRequirement: 'Dry (<55% RH)',
        defaultTolerancePct: 0.1,
        nutritionPer100g: { calories: 0, proteinG: 0, fatG: 0, carbsG: 0, sugarG: 0, sodiumMg: 38758 }
      },
      {
        id: 'mat-tom-08',
        sku: 'RM-1120',
        name: 'Concentrated Tomato Paste (30 Brix)',
        category: 'Dry Goods',
        defaultUnitCostPerKg: 3.4,
        reorderPointKg: 180,
        allergens: [],
        storageRequirement: 'Ambient (15-22°C)',
        defaultTolerancePct: 0.5,
        nutritionPer100g: { calories: 82, proteinG: 4.3, fatG: 0.5, carbsG: 18.9, sugarG: 12.2, sodiumMg: 59 }
      },
      {
        id: 'mat-vin-09',
        sku: 'RM-5018',
        name: 'Apple Cider Vinegar (5% Acidity)',
        category: 'Hydrocolloids & Acids',
        defaultUnitCostPerKg: 1.95,
        reorderPointKg: 120,
        allergens: [],
        storageRequirement: 'Ambient (15-22°C)',
        defaultTolerancePct: 0.2,
        activeContentPct: 100,
        ghsHazards: ['None'],
        barcode: 'RM-5018-VIN',
        ghsSafetyText: 'Avoid eye contact; rinse thoroughly if splashed.',
        nutritionPer100g: { calories: 21, proteinG: 0, fatG: 0, carbsG: 0.9, sugarG: 0.4, sodiumMg: 5 }
      },
      {
        id: 'mat-mol-10',
        sku: 'RM-2041',
        name: 'Blackstrap Molasses',
        category: 'Sweeteners',
        defaultUnitCostPerKg: 2.6,
        reorderPointKg: 90,
        allergens: [],
        storageRequirement: 'Ambient (15-22°C)',
        defaultTolerancePct: 0.5,
        activeContentPct: 100,
        ghsHazards: ['None'],
        barcode: 'RM-2041-MOL',
        nutritionPer100g: { calories: 290, proteinG: 0, fatG: 0.1, carbsG: 74.7, sugarG: 55.2, sodiumMg: 37 }
      },
      {
        id: 'mat-soy-11',
        sku: 'RM-6011',
        name: 'Fermented Tamari Soy Sauce',
        category: 'Flavors & Extracts',
        defaultUnitCostPerKg: 4.8,
        reorderPointKg: 60,
        allergens: ['Soy'],
        storageRequirement: 'Ambient (15-22°C)',
        defaultTolerancePct: 0.2,
        activeContentPct: 100,
        ghsHazards: ['None'],
        barcode: 'RM-6011-SOY',
        nutritionPer100g: { calories: 60, proteinG: 10.5, fatG: 0.1, carbsG: 5.6, sugarG: 1.7, sodiumMg: 5493 }
      },
      {
        id: 'mat-xan-12',
        sku: 'RM-5040',
        name: 'Xanthan Gum (200 Mesh)',
        category: 'Hydrocolloids & Acids',
        defaultUnitCostPerKg: 16.5,
        reorderPointKg: 15,
        allergens: [],
        storageRequirement: 'Dry (<55% RH)',
        defaultTolerancePct: 0.05,
        activeContentPct: 100,
        ghsHazards: ['Irritant'],
        ghsSafetyText: 'Fine dust: wear N95 particulate mask & safety goggles during open scooping.',
        barcode: 'RM-5040-XAN',
        nutritionPer100g: { calories: 330, proteinG: 0, fatG: 0, carbsG: 78.0, sugarG: 0, sodiumMg: 2900 }
      },
      {
        id: 'mat-wtr-13',
        sku: 'RM-0001',
        name: 'RO Purified Process Water',
        category: 'Dry Goods',
        defaultUnitCostPerKg: 0.02,
        reorderPointKg: 500,
        allergens: [],
        storageRequirement: 'Ambient (15-22°C)',
        defaultTolerancePct: 0.5,
        activeContentPct: 100,
        ghsHazards: ['None'],
        barcode: 'RM-0001-WTR',
        nutritionPer100g: { calories: 0, proteinG: 0, fatG: 0, carbsG: 0, sugarG: 0, sodiumMg: 0 }
      },
      {
        id: 'mat-van-14',
        sku: 'RM-6029',
        name: 'Madagascar Vanilla Extract (2-Fold)',
        category: 'Flavors & Extracts',
        defaultUnitCostPerKg: 48.0,
        reorderPointKg: 12,
        allergens: [],
        storageRequirement: 'Ambient (15-22°C)',
        defaultTolerancePct: 0.1,
        activeContentPct: 95,
        ghsHazards: ['Flammable', 'Irritant'],
        ghsSafetyText: '35% ethanol carrier: Keep away from sparks/open flame; use grounded bench scale.',
        barcode: 'RM-6029-VAN',
        nutritionPer100g: { calories: 288, proteinG: 0.1, fatG: 0.1, carbsG: 12.7, sugarG: 12.7, sodiumMg: 9 }
      }
    ],
    lots: [
      {
        id: 'lot-01',
        lotCode: 'LOT-OAT-261015-A',
        materialId: 'mat-oat-01',
        supplierName: 'Prairie Heritage Grains',
        coaNumber: 'COA-PHG-9041',
        receivedDate: '2026-10-15',
        expiryDate: '2027-04-15',
        qtyInitialKg: 450,
        qtyAvailableKg: 312.5,
        qtyReservedKg: 82.5,
        unitCostPerKg: 2.8,
        qaStatus: 'Released',
        qaVerifiedBy: 'M. Alvarez',
        qaNotes: 'Gluten ELISA < 5 ppm verified.',
        storageZone: 'Dry Bay A-01'
      },
      {
        id: 'lot-02',
        lotCode: 'LOT-OAT-261120-B',
        materialId: 'mat-oat-01',
        supplierName: 'Prairie Heritage Grains',
        coaNumber: 'COA-PHG-9388',
        receivedDate: '2026-11-20',
        expiryDate: '2027-05-20',
        qtyInitialKg: 500,
        qtyAvailableKg: 500,
        qtyReservedKg: 0,
        unitCostPerKg: 2.9,
        qaStatus: 'Released',
        qaVerifiedBy: 'M. Alvarez',
        storageZone: 'Dry Bay A-02'
      },
      {
        id: 'lot-03',
        lotCode: 'LOT-ALM-261028-A',
        materialId: 'mat-alm-02',
        supplierName: 'Central Valley Orchards',
        coaNumber: 'COA-CVO-4412',
        receivedDate: '2026-10-28',
        expiryDate: '2027-02-18',
        qtyInitialKg: 200,
        qtyAvailableKg: 145.0,
        qtyReservedKg: 37.5,
        unitCostPerKg: 11.4,
        qaStatus: 'Released',
        qaVerifiedBy: 'S. Patel',
        qaNotes: 'Aflatoxin negative; moisture 3.1%.',
        storageZone: 'Allergen Cage C-01'
      },
      {
        id: 'lot-04',
        lotCode: 'LOT-HNY-261102-A',
        materialId: 'mat-hny-03',
        supplierName: 'Sierra Apiary Co-op',
        coaNumber: 'COA-SAC-1129',
        receivedDate: '2026-11-02',
        expiryDate: '2028-11-02',
        qtyInitialKg: 300,
        qtyAvailableKg: 242.0,
        qtyReservedKg: 45.0,
        unitCostPerKg: 7.2,
        qaStatus: 'Released',
        qaVerifiedBy: 'M. Alvarez',
        storageZone: 'Liquid Bay B-04'
      },
      {
        id: 'lot-05',
        lotCode: 'LOT-BUT-261019-A',
        materialId: 'mat-but-04',
        supplierName: 'Central Valley Orchards',
        coaNumber: 'COA-CVO-4390',
        receivedDate: '2026-10-19',
        expiryDate: '2027-01-25',
        qtyInitialKg: 150,
        qtyAvailableKg: 98.0,
        qtyReservedKg: 45.0,
        unitCostPerKg: 12.6,
        qaStatus: 'Released',
        qaVerifiedBy: 'S. Patel',
        storageZone: 'Allergen Cage C-02'
      },
      {
        id: 'lot-06',
        lotCode: 'LOT-WHY-261110-A',
        materialId: 'mat-whey-05',
        supplierName: 'Alpine Dairy Ingredients',
        coaNumber: 'COA-ADI-7710',
        receivedDate: '2026-11-10',
        expiryDate: '2027-08-10',
        qtyInitialKg: 180,
        qtyAvailableKg: 148.0,
        qtyReservedKg: 25.0,
        unitCostPerKg: 19.8,
        qaStatus: 'Released',
        qaVerifiedBy: 'M. Alvarez',
        storageZone: 'Allergen Cage C-04'
      },
      {
        id: 'lot-07',
        lotCode: 'LOT-FLX-261115-A',
        materialId: 'mat-flx-06',
        supplierName: 'Northern Seed Co.',
        coaNumber: 'COA-NSC-3011',
        receivedDate: '2026-11-15',
        expiryDate: '2027-03-15',
        qtyInitialKg: 100,
        qtyAvailableKg: 74.0,
        qtyReservedKg: 10.0,
        unitCostPerKg: 4.1,
        qaStatus: 'Released',
        qaVerifiedBy: 'S. Patel',
        storageZone: 'Cooler R-01'
      },
      {
        id: 'lot-08',
        lotCode: 'LOT-SLT-260901-A',
        materialId: 'mat-slt-07',
        supplierName: 'Pacific Salt Works',
        coaNumber: 'COA-PSW-0192',
        receivedDate: '2026-09-01',
        expiryDate: '2029-09-01',
        qtyInitialKg: 125,
        qtyAvailableKg: 112.0,
        qtyReservedKg: 2.5,
        unitCostPerKg: 0.95,
        qaStatus: 'Released',
        qaVerifiedBy: 'M. Alvarez',
        storageZone: 'Dry Bay A-05'
      },
      {
        id: 'lot-09',
        lotCode: 'LOT-TOM-261118-A',
        materialId: 'mat-tom-08',
        supplierName: 'Sonoma Valley Cannery',
        coaNumber: 'COA-SVC-6612',
        receivedDate: '2026-11-18',
        expiryDate: '2027-11-18',
        qtyInitialKg: 600,
        qtyAvailableKg: 420.0,
        qtyReservedKg: 0,
        unitCostPerKg: 3.4,
        qaStatus: 'Released',
        qaVerifiedBy: 'S. Patel',
        storageZone: 'Drum Bay D-01'
      },
      {
        id: 'lot-10',
        lotCode: 'LOT-VIN-261105-A',
        materialId: 'mat-vin-09',
        supplierName: 'Orchard Ferments Ltd.',
        coaNumber: 'COA-OFL-5520',
        receivedDate: '2026-11-05',
        expiryDate: '2028-05-05',
        qtyInitialKg: 400,
        qtyAvailableKg: 310.0,
        qtyReservedKg: 0,
        unitCostPerKg: 1.95,
        qaStatus: 'Released',
        qaVerifiedBy: 'M. Alvarez',
        storageZone: 'Liquid Bay B-02'
      },
      {
        id: 'lot-11',
        lotCode: 'LOT-MOL-261030-A',
        materialId: 'mat-mol-10',
        supplierName: 'Gulf Coast Refiners',
        coaNumber: 'COA-GCR-2209',
        receivedDate: '2026-10-30',
        expiryDate: '2028-04-30',
        qtyInitialKg: 250,
        qtyAvailableKg: 185.0,
        qtyReservedKg: 0,
        unitCostPerKg: 2.6,
        qaStatus: 'Released',
        qaVerifiedBy: 'S. Patel',
        storageZone: 'Liquid Bay B-03'
      },
      {
        id: 'lot-12',
        lotCode: 'LOT-SOY-261112-A',
        materialId: 'mat-soy-11',
        supplierName: 'Kyoto Artisanal Ferments',
        coaNumber: 'COA-KAF-8140',
        receivedDate: '2026-11-12',
        expiryDate: '2027-11-12',
        qtyInitialKg: 150,
        qtyAvailableKg: 118.0,
        qtyReservedKg: 0,
        unitCostPerKg: 4.8,
        qaStatus: 'Released',
        qaVerifiedBy: 'M. Alvarez',
        storageZone: 'Allergen Cage C-03'
      },
      {
        id: 'lot-13',
        lotCode: 'LOT-XAN-261124-Q',
        materialId: 'mat-xan-12',
        supplierName: 'BioPoly Hydrocolloids',
        coaNumber: 'COA-BPH-4910',
        receivedDate: '2026-11-24',
        expiryDate: '2028-06-24',
        qtyInitialKg: 50,
        qtyAvailableKg: 50.0,
        qtyReservedKg: 0,
        unitCostPerKg: 16.5,
        qaStatus: 'Quarantine',
        qaNotes: 'Awaiting microbial plate count clearance from lab.',
        storageZone: 'QA Quarantine Q-01'
      },
      {
        id: 'lot-14',
        lotCode: 'LOT-XAN-260912-A',
        materialId: 'mat-xan-12',
        supplierName: 'BioPoly Hydrocolloids',
        coaNumber: 'COA-BPH-4402',
        receivedDate: '2026-09-12',
        expiryDate: '2028-03-12',
        qtyInitialKg: 25,
        qtyAvailableKg: 18.4,
        qtyReservedKg: 0,
        unitCostPerKg: 16.2,
        qaStatus: 'Released',
        qaVerifiedBy: 'S. Patel',
        storageZone: 'Dry Bay A-06'
      },
      {
        id: 'lot-15',
        lotCode: 'LOT-WTR-261201-A',
        materialId: 'mat-wtr-13',
        supplierName: 'In-House RO Plant',
        coaNumber: 'COA-RO-261201',
        receivedDate: '2026-12-01',
        expiryDate: '2027-12-01',
        qtyInitialKg: 5000,
        qtyAvailableKg: 4650,
        qtyReservedKg: 0,
        unitCostPerKg: 0.02,
        qaStatus: 'Released',
        qaVerifiedBy: 'Auto-Inline',
        storageZone: 'Process Tank T-01'
      },
      {
        id: 'lot-16',
        lotCode: 'LOT-VAN-261108-A',
        materialId: 'mat-van-14',
        supplierName: 'Botanical Aromatics Inc.',
        coaNumber: 'COA-BAI-3304',
        receivedDate: '2026-11-08',
        expiryDate: '2028-11-08',
        qtyInitialKg: 25,
        qtyAvailableKg: 19.2,
        qtyReservedKg: 2.5,
        unitCostPerKg: 48.0,
        qaStatus: 'Released',
        qaVerifiedBy: 'M. Alvarez',
        storageZone: 'Flavor Vault F-01'
      }
    ],
    recipes: [
      {
        id: 'rec-bar-014',
        code: 'FRM-BAR-014',
        name: 'Roasted Almond & Honey Protein Bar',
        revision: 'Rev 3.2',
        status: 'Approved',
        category: 'Functional Snack Bars',
        standardBatchSizeKg: 250,
        expectedYieldPct: 96.5,
        shelfLifeDays: 180,
        targetSpecs: {
          weighingTolerance: '±0.5% Macro / ±0.1% Micro',
          requiredScaleClass: 'Micro (PR 5220) + Bench (PR 5410)',
          dosingSequence: 'Dry Blend -> Wet Emulsion -> Inclusion',
          containerTarget: '250 kg Lined Batch Tote'
        },
        storageInstructions: 'Keep totes sealed & staged at 15–20°C, <55% RH prior to packaging.',
        ingredients: [
          { materialId: 'mat-oat-01', percentage: 33.0, tolerancePct: 0.5, stage: 'Dry Blend' },
          { materialId: 'mat-alm-02', percentage: 15.0, tolerancePct: 0.5, stage: 'Finish & Inclusion' },
          { materialId: 'mat-hny-03', percentage: 18.0, tolerancePct: 0.5, stage: 'Wet Emulsion' },
          { materialId: 'mat-but-04', percentage: 18.0, tolerancePct: 0.5, stage: 'Wet Emulsion' },
          { materialId: 'mat-whey-05', percentage: 10.0, tolerancePct: 0.3, stage: 'Dry Blend' },
          { materialId: 'mat-flx-06', percentage: 4.0, tolerancePct: 0.3, stage: 'Dry Blend' },
          { materialId: 'mat-slt-07', percentage: 1.0, tolerancePct: 0.1, stage: 'Dry Blend' },
          { materialId: 'mat-van-14', percentage: 1.0, tolerancePct: 0.1, stage: 'Wet Emulsion' }
        ],
        processSteps: [
          {
            id: 'sop-bar-1',
            stepNumber: 1,
            phase: 'Pre-Op & Staging',
            title: 'Pre-Weigh Allergen Swab & Scale Zero/Span Check',
            targetParameters: 'ATP < 10 RLU; 2.0 kg & 20.0 kg check weights verified'
          },
          {
            id: 'sop-bar-2',
            stepNumber: 2,
            phase: 'Ingredient Weighing',
            title: 'Multi-Stage FEFO Lot Picking & Container Staging',
            targetParameters: 'All 8 allocated lots barcode-verified at Station 01'
          },
          {
            id: 'sop-bar-3',
            stepNumber: 3,
            phase: 'Ingredient Weighing',
            title: 'Micro & Bench Scale Dosing (Dry Blend & Minor Additives)',
            targetParameters: 'Oats, Whey, Flax, Salt & Vanilla weighed within ±0.1%–±0.5%'
          },
          {
            id: 'sop-bar-4',
            stepNumber: 4,
            phase: 'Ingredient Weighing',
            title: 'Bench Platform Tare & Dosing (Liquid Honey, Butter & Almonds)',
            targetParameters: 'Gross/Tare/Net reconciled within ±0.5% tolerance'
          },
          {
            id: 'sop-bar-5',
            stepNumber: 5,
            phase: 'Packaging & Yield',
            title: 'Tote Seal, GMP Label Print & Net Weight Reconciliation',
            targetParameters: 'Thermal barcode labels applied; Net batch yield ≥ 96.5%'
          }
        ],
        ccpSteps: [
          {
            id: 'ccp-1',
            stepName: 'Scale Zero & Check-Weight Span Verification',
            criticalLimit: 'Deviation ≤ ±1.0 g (Micro) / ±5.0 g (Bench)',
            monitoringMethod: 'F1/M1 Class Reference Check Weight'
          },
          {
            id: 'ccp-2',
            stepName: 'Batch Net Mass Tolerance Reconciliation',
            criticalLimit: 'All 8 ingredients within ±0.1%–±0.5% setpoint',
            monitoringMethod: 'Scale Load-Cell Capture + Lot Barcode Lock'
          },
          {
            id: 'ccp-3',
            stepName: 'Container Seal & Allergen Label Verification',
            criticalLimit: '100% Lot & Allergen Label Match on Sealed Totes',
            monitoringMethod: 'Thermal Label Scan & Checkweigh'
          }
        ],
        updatedAt: '2026-11-18',
        approvedBy: 'Dr. Elena Rostova (QA Director)',
        submittedForQaAt: '2026-11-17T15:20:00Z',
        submittedForQaBy: 'R. Chen',
        approvalHistory: [
          {
            id: 'rah-bar-4',
            timestamp: '2026-11-18T09:10:00Z',
            revision: 'Rev 3.2',
            action: 'Approved',
            fromStatus: 'Pending QA',
            toStatus: 'Approved',
            actor: 'Dr. Elena Rostova',
            actorRole: 'Administrator',
            comment: 'Approved tightened salt/vanilla micro-balance tolerance (±0.1%) and updated allergen labeling.'
          },
          {
            id: 'rah-bar-3',
            timestamp: '2026-11-17T15:20:00Z',
            revision: 'Rev 3.2',
            action: 'Submitted for QA',
            fromStatus: 'Draft',
            toStatus: 'Pending QA',
            actor: 'R. Chen',
            actorRole: 'Supervisor',
            comment: 'Updated Oats & Whey split for improved bar binding and micro-balance verification.'
          },
          {
            id: 'rah-bar-2',
            timestamp: '2026-09-12T11:45:00Z',
            revision: 'Rev 3.1',
            action: 'Approved',
            fromStatus: 'Pending QA',
            toStatus: 'Approved',
            actor: 'M. Alvarez',
            actorRole: 'QA Officer',
            comment: 'Validated shelf-life extension to 180 days with sealed tote spec.'
          },
          {
            id: 'rah-bar-1',
            timestamp: '2026-06-04T08:30:00Z',
            revision: 'Rev 3.0',
            action: 'Approved',
            fromStatus: 'Draft',
            toStatus: 'Approved',
            actor: 'Dr. Elena Rostova',
            actorRole: 'Administrator',
            comment: 'Initial production release for Station 01 micro & bench scale line.'
          }
        ],
        versionHistory: [
          {
            id: 'rvh-bar-31',
            revision: 'Rev 3.1',
            status: 'Archived',
            updatedAt: '2026-09-12',
            approvedBy: 'M. Alvarez',
            standardBatchSizeKg: 250,
            expectedYieldPct: 96.0,
            shelfLifeDays: 180,
            confidential: false,
            changeSummary: 'Increased Whey Protein Isolate from 9.0% to 10.0%; reduced Oats from 34.0% to 33.0% in Rev 3.2.',
            savedBy: 'R. Chen',
            ingredients: [
              { materialId: 'mat-oat-01', percentage: 34.0, tolerancePct: 0.5, stage: 'Dry Blend' },
              { materialId: 'mat-alm-02', percentage: 15.0, tolerancePct: 0.5, stage: 'Finish & Inclusion' },
              { materialId: 'mat-hny-03', percentage: 18.0, tolerancePct: 0.5, stage: 'Wet Emulsion' },
              { materialId: 'mat-but-04', percentage: 18.0, tolerancePct: 0.5, stage: 'Wet Emulsion' },
              { materialId: 'mat-whey-05', percentage: 9.0, tolerancePct: 0.3, stage: 'Dry Blend' },
              { materialId: 'mat-flx-06', percentage: 4.0, tolerancePct: 0.3, stage: 'Dry Blend' },
              { materialId: 'mat-slt-07', percentage: 1.0, tolerancePct: 0.2, stage: 'Dry Blend' },
              { materialId: 'mat-van-14', percentage: 1.0, tolerancePct: 0.2, stage: 'Wet Emulsion' }
            ]
          },
          {
            id: 'rvh-bar-30',
            revision: 'Rev 3.0',
            status: 'Archived',
            updatedAt: '2026-06-04',
            approvedBy: 'Dr. Elena Rostova',
            standardBatchSizeKg: 200,
            expectedYieldPct: 95.5,
            shelfLifeDays: 150,
            confidential: false,
            changeSummary: 'Baseline commercial formulation before standard batch size scaling from 200 kg to 250 kg.',
            savedBy: 'Dr. Elena Rostova',
            ingredients: [
              { materialId: 'mat-oat-01', percentage: 35.0, tolerancePct: 0.5, stage: 'Dry Blend' },
              { materialId: 'mat-alm-02', percentage: 15.0, tolerancePct: 0.5, stage: 'Finish & Inclusion' },
              { materialId: 'mat-hny-03', percentage: 18.5, tolerancePct: 0.5, stage: 'Wet Emulsion' },
              { materialId: 'mat-but-04', percentage: 17.5, tolerancePct: 0.5, stage: 'Wet Emulsion' },
              { materialId: 'mat-whey-05', percentage: 8.5, tolerancePct: 0.5, stage: 'Dry Blend' },
              { materialId: 'mat-flx-06', percentage: 3.5, tolerancePct: 0.5, stage: 'Dry Blend' },
              { materialId: 'mat-slt-07', percentage: 1.0, tolerancePct: 0.2, stage: 'Dry Blend' },
              { materialId: 'mat-van-14', percentage: 1.0, tolerancePct: 0.2, stage: 'Wet Emulsion' }
            ]
          }
        ]
      },
      {
        id: 'rec-sau-009',
        code: 'FRM-SAU-009',
        name: 'Smoky Molasses & Tamari Glaze',
        revision: 'Rev 2.0',
        status: 'Approved',
        category: 'Sauces & Condiments',
        standardBatchSizeKg: 400,
        expectedYieldPct: 97.8,
        shelfLifeDays: 365,
        targetSpecs: {
          weighingTolerance: '±0.5% Bulk / ±0.05% Micro',
          requiredScaleClass: 'Micro (PR 5220) + Floor (Maxxis 5)',
          dosingSequence: 'Dry Blend -> Wet Emulsion -> Inclusion',
          containerTarget: '400 kg Drum / Tote Staging'
        },
        storageInstructions: 'Seal weighed drums/totes immediately after dosing; store ambient.',
        ingredients: [
          { materialId: 'mat-tom-08', percentage: 34.0, tolerancePct: 0.5, stage: 'Wet Emulsion' },
          { materialId: 'mat-wtr-13', percentage: 25.0, tolerancePct: 0.5, stage: 'Wet Emulsion' },
          { materialId: 'mat-vin-09', percentage: 16.0, tolerancePct: 0.2, stage: 'Wet Emulsion' },
          { materialId: 'mat-mol-10', percentage: 14.0, tolerancePct: 0.5, stage: 'Wet Emulsion' },
          { materialId: 'mat-soy-11', percentage: 9.0, tolerancePct: 0.2, stage: 'Finish & Inclusion' },
          { materialId: 'mat-slt-07', percentage: 1.5, tolerancePct: 0.1, stage: 'Dry Blend' },
          { materialId: 'mat-xan-12', percentage: 0.5, tolerancePct: 0.05, stage: 'Dry Blend' }
        ],
        processSteps: [
          {
            id: 'sop-sau-1',
            stepNumber: 1,
            phase: 'Pre-Op & Staging',
            title: 'Weighing Station Clearance & Soy Allergen Swab',
            targetParameters: 'Platform tared to 0.000 kg; Allergen swab negative'
          },
          {
            id: 'sop-sau-2',
            stepNumber: 2,
            phase: 'Ingredient Weighing',
            title: 'Micro-Balance Weighing (Xanthan Gum & Sea Salt)',
            targetParameters: 'PR 5220 micro scale within ±0.05%–±0.1% tolerance'
          },
          {
            id: 'sop-sau-3',
            stepNumber: 3,
            phase: 'Ingredient Weighing',
            title: 'Floor Platform Weighing (Tomato, Vinegar, Molasses & Tamari)',
            targetParameters: 'Maxxis 5 floor scale dosed within ±0.2%–±0.5%'
          },
          {
            id: 'sop-sau-4',
            stepNumber: 4,
            phase: 'Packaging & Yield',
            title: 'Container Seal, Barcode Label & Net Weight Reconciliation',
            targetParameters: 'All 7 lots verified; Net batch yield ≥ 97.8%'
          }
        ],
        ccpSteps: [
          {
            id: 'ccp-s1',
            stepName: 'Micro-Balance Check Weight (PR 5220)',
            criticalLimit: 'Deviation ≤ ±1.0 g on 2.000 kg reference',
            monitoringMethod: 'Pre-Weigh F1 Reference Mass Check'
          },
          {
            id: 'ccp-s2',
            stepName: 'Floor Scale Bulk Platform Check (Maxxis 5)',
            criticalLimit: 'Deviation ≤ ±20.0 g on 50.000 kg reference',
            monitoringMethod: 'Certified 50 kg Calibration Block'
          }
        ],
        updatedAt: '2026-11-04',
        approvedBy: 'Dr. Elena Rostova (QA Director)',
        submittedForQaAt: '2026-11-03T16:10:00Z',
        submittedForQaBy: 'J. Kowalski',
        approvalHistory: [
          {
            id: 'rah-sau-2',
            timestamp: '2026-11-04T10:15:00Z',
            revision: 'Rev 2.0',
            action: 'Approved',
            fromStatus: 'Pending QA',
            toStatus: 'Approved',
            actor: 'M. Alvarez',
            actorRole: 'QA Officer',
            comment: 'Verified Xanthan Gum ±0.05% micro-balance tolerance and floor scale batch weight.'
          },
          {
            id: 'rah-sau-1',
            timestamp: '2026-11-03T16:10:00Z',
            revision: 'Rev 2.0',
            action: 'Submitted for QA',
            fromStatus: 'Draft',
            toStatus: 'Pending QA',
            actor: 'R. Chen',
            actorRole: 'Supervisor',
            comment: 'Adjusted Xanthan viscosity stabilizer from 0.4% to 0.5% for line consistency.'
          }
        ],
        versionHistory: [
          {
            id: 'rvh-sau-10',
            revision: 'Rev 1.0',
            status: 'Archived',
            updatedAt: '2026-07-19',
            approvedBy: 'M. Alvarez',
            standardBatchSizeKg: 400,
            expectedYieldPct: 97.2,
            shelfLifeDays: 365,
            confidential: false,
            changeSummary: 'Original viscosity ratio (0.40% Xanthan Gum, 34.10% Tomato Paste).',
            savedBy: 'Dr. Elena Rostova',
            ingredients: [
              { materialId: 'mat-tom-08', percentage: 34.1, tolerancePct: 0.5, stage: 'Wet Emulsion' },
              { materialId: 'mat-wtr-13', percentage: 25.0, tolerancePct: 0.5, stage: 'Wet Emulsion' },
              { materialId: 'mat-vin-09', percentage: 16.0, tolerancePct: 0.2, stage: 'Wet Emulsion' },
              { materialId: 'mat-mol-10', percentage: 14.0, tolerancePct: 0.5, stage: 'Wet Emulsion' },
              { materialId: 'mat-soy-11', percentage: 9.0, tolerancePct: 0.2, stage: 'Finish & Inclusion' },
              { materialId: 'mat-slt-07', percentage: 1.5, tolerancePct: 0.1, stage: 'Dry Blend' },
              { materialId: 'mat-xan-12', percentage: 0.4, tolerancePct: 0.05, stage: 'Dry Blend' }
            ]
          }
        ]
      },
      {
        id: 'rec-bar-022',
        code: 'FRM-BAR-022',
        name: 'High-Protein Honey Oat Cluster',
        revision: 'Rev 1.1',
        status: 'Pending QA',
        confidential: true,
        category: 'Functional Snack Bars',
        standardBatchSizeKg: 200,
        expectedYieldPct: 96.0,
        shelfLifeDays: 180,
        targetSpecs: {
          weighingTolerance: '±0.5% Macro / ±0.1% Micro',
          requiredScaleClass: 'Micro (PR 5220) + Bench (PR 5410)',
          dosingSequence: 'Dry Blend -> Wet Emulsion -> Inclusion',
          containerTarget: '200 kg Lined Batch Tote'
        },
        storageInstructions: 'Keep totes sealed at 15–20°C; IP-protected proprietary blend.',
        ingredients: [
          { materialId: 'mat-oat-01', percentage: 46.0, tolerancePct: 0.5, stage: 'Dry Blend' },
          { materialId: 'mat-hny-03', percentage: 24.0, tolerancePct: 0.5, stage: 'Wet Emulsion' },
          { materialId: 'mat-whey-05', percentage: 18.0, tolerancePct: 0.3, stage: 'Dry Blend' },
          { materialId: 'mat-flx-06', percentage: 10.0, tolerancePct: 0.3, stage: 'Dry Blend' },
          { materialId: 'mat-slt-07', percentage: 1.0, tolerancePct: 0.1, stage: 'Dry Blend' },
          { materialId: 'mat-van-14', percentage: 1.0, tolerancePct: 0.1, stage: 'Wet Emulsion' }
        ],
        processSteps: [
          {
            id: 'sop-clu-1',
            stepNumber: 1,
            phase: 'Pre-Op & Staging',
            title: 'Milk Allergen Clearance & Micro-Balance Span Check',
            targetParameters: 'ATP < 10 RLU; 2.0 kg check weight verified'
          },
          {
            id: 'sop-clu-2',
            stepNumber: 2,
            phase: 'Ingredient Weighing',
            title: 'Confidential Blend Weigh-Out (Dry & Wet Stages)',
            targetParameters: 'Weigh all 6 components within ±0.1%–±0.5% tolerance'
          }
        ],
        ccpSteps: [
          {
            id: 'ccp-c1',
            stepName: 'Scale Zero & Check-Weight Span Verification',
            criticalLimit: 'Deviation ≤ ±1.0 g (Micro) / ±5.0 g (Bench)',
            monitoringMethod: 'F1/M1 Class Reference Check Weight'
          }
        ],
        updatedAt: '2026-12-10',
        approvedBy: 'Pending QA Approval',
        submittedForQaAt: '2026-12-10T14:30:00Z',
        submittedForQaBy: 'R. Chen',
        approvalHistory: [
          {
            id: 'rah-clu-2',
            timestamp: '2026-12-10T14:30:00Z',
            revision: 'Rev 1.1',
            action: 'Submitted for QA',
            fromStatus: 'Draft',
            toStatus: 'Pending QA',
            actor: 'R. Chen',
            actorRole: 'Supervisor',
            comment: 'Reduced honey by 2% and raised whey isolate to 18% for high-protein label claim; ready for QA sign-off.'
          },
          {
            id: 'rah-clu-1',
            timestamp: '2026-12-01T09:00:00Z',
            revision: 'Rev 1.0',
            action: 'New Revision',
            fromStatus: 'Draft',
            toStatus: 'Draft',
            actor: 'Dr. Elena Rostova',
            actorRole: 'Administrator',
            comment: 'Initial pilot formulation created in Confidential Mode.'
          }
        ],
        versionHistory: [
          {
            id: 'rvh-clu-10',
            revision: 'Rev 1.0',
            status: 'Draft',
            updatedAt: '2026-12-01',
            approvedBy: 'Pending QA Approval',
            standardBatchSizeKg: 200,
            expectedYieldPct: 95.5,
            shelfLifeDays: 180,
            confidential: true,
            changeSummary: 'Pilot Rev 1.0 prior to increasing Whey Protein Isolate from 16% to 18%.',
            savedBy: 'Dr. Elena Rostova',
            ingredients: [
              { materialId: 'mat-oat-01', percentage: 46.0, tolerancePct: 0.5, stage: 'Dry Blend' },
              { materialId: 'mat-hny-03', percentage: 26.0, tolerancePct: 0.5, stage: 'Wet Emulsion' },
              { materialId: 'mat-whey-05', percentage: 16.0, tolerancePct: 0.3, stage: 'Dry Blend' },
              { materialId: 'mat-flx-06', percentage: 10.0, tolerancePct: 0.3, stage: 'Dry Blend' },
              { materialId: 'mat-slt-07', percentage: 1.0, tolerancePct: 0.1, stage: 'Dry Blend' },
              { materialId: 'mat-van-14', percentage: 1.0, tolerancePct: 0.1, stage: 'Wet Emulsion' }
            ]
          }
        ]
      }
    ],
    jobOrders: [
      {
        id: 'jo-01',
        jobNumber: 'JO-261129-01',
        recipeId: 'rec-sau-009',
        recipeCode: 'FRM-SAU-009',
        recipeName: 'Smoky Molasses & Tamari Glaze',
        recipeRevision: 'Rev 2.0',
        customerOrOrderRef: 'PO-44810 (Pacific Rim Grocers)',
        priority: 'Standard',
        status: 'Completed',
        targetTotalQtyKg: 400,
        batchSizeLimitKg: 400,
        scheduledDate: '2026-11-29',
        dueDate: '2026-11-30',
        productionLine: 'Station 02 - Bench & Floor Scales',
        supervisor: 'J. Kowalski',
        notes: 'Full 400 kg batch weighed into sealed intermediate drums.',
        createdAt: '2026-11-28T16:00:00Z',
        completedAt: '2026-11-29T14:10:00Z',
        batchIds: ['bat-01'],
        eventLogs: [
          {
            id: 'evt-jo1-1',
            timestamp: '2026-11-28T16:00:00Z',
            batchNumber: '—',
            phase: 'Job Dispatch',
            action: 'Job Order Created',
            details: 'Scheduled 400.00 kg (1 batch) for PO-44810.',
            operator: 'J. Kowalski',
            status: 'Completed'
          },
          {
            id: 'evt-jo1-2',
            timestamp: '2026-11-29T07:30:00Z',
            batchNumber: 'B-261129-01',
            phase: 'Job Dispatch',
            action: 'Batch Spawned & FEFO Reserved',
            details: 'Spawned B-261129-01 (400.00 kg); 7 supplier lots reserved.',
            operator: 'J. Kowalski',
            status: 'Completed'
          },
          {
            id: 'evt-jo1-3',
            timestamp: '2026-11-29T12:15:00Z',
            batchNumber: 'B-261129-01',
            phase: 'Packaging & Yield',
            action: 'Weigh-Out Completed & Inventory Deducted',
            details: 'Net reconciled weight 392.40 kg (-1.90% variance). Submitted to QA Review.',
            operator: 'J. Kowalski',
            status: 'Completed'
          },
          {
            id: 'evt-jo1-4',
            timestamp: '2026-11-29T14:10:00Z',
            batchNumber: 'B-261129-01',
            phase: 'QA Disposition',
            action: 'Finished Lot Released',
            details: 'FG-SAU009-261129 released by M. Alvarez (all 7 scale weigh-outs within tolerance).',
            operator: 'M. Alvarez',
            status: 'Completed'
          }
        ]
      },
      {
        id: 'jo-02',
        jobNumber: 'JO-261202-01',
        recipeId: 'rec-bar-014',
        recipeCode: 'FRM-BAR-014',
        recipeName: 'Roasted Almond & Honey Protein Bar',
        recipeRevision: 'Rev 3.2',
        customerOrOrderRef: 'PO-99214 (Summit Outdoor Foods)',
        priority: 'Rush',
        status: 'In Production',
        targetTotalQtyKg: 500,
        batchSizeLimitKg: 250,
        scheduledDate: '2026-12-02',
        dueDate: '2026-12-04',
        validUntil: '2026-12-31',
        autoCancelExpired: true,
        productionLine: 'Station 01 - Micro & Bench Scales',
        supervisor: 'R. Chen',
        notes: 'Split across two 250 kg batches to match bench/floor scale tote capacity.',
        createdAt: '2026-12-02T07:15:00Z',
        batchIds: ['bat-02'],
        eventLogs: [
          {
            id: 'evt-jo2-1',
            timestamp: '2026-12-02T07:15:00Z',
            batchNumber: '—',
            phase: 'Job Dispatch',
            action: 'Job Order Created',
            details: 'Scheduled 500.00 kg (2 x 250 kg batches) for PO-99214.',
            operator: 'R. Chen',
            status: 'Completed'
          },
          {
            id: 'evt-jo2-2',
            timestamp: '2026-12-02T08:00:00Z',
            batchNumber: 'B-261202-01',
            phase: 'Job Dispatch',
            action: 'Batch 1 of 2 Spawned',
            details: 'Spawned B-261202-01 (250.00 kg) with FEFO lot allocation.',
            operator: 'R. Chen',
            status: 'Completed'
          },
          {
            id: 'evt-jo2-3',
            timestamp: '2026-12-02T08:27:00Z',
            batchNumber: 'B-261202-01',
            phase: 'Ingredient Weighing',
            action: 'Dry Blend Lots Weighed (3/8)',
            details: 'Verified Oats (82.600 kg), Almonds (37.450 kg), Whey (25.020 kg).',
            operator: 'R. Chen',
            status: 'Completed'
          },
          {
            id: 'evt-jo2-4',
            timestamp: '2026-12-02T09:10:00Z',
            batchNumber: 'B-261202-01',
            phase: 'CCP Verification',
            action: 'Scale Check Weight Logged',
            details: 'PR 5410 Bench Scale 20.000 kg check weight -> 20.002 kg (+2.0 g PASS).',
            operator: 'R. Chen',
            status: 'Completed'
          }
        ]
      }
    ],
    batches: [
      {
        id: 'bat-01',
        batchNumber: 'B-261129-01',
        finishedLotCode: 'FG-SAU009-261129',
        jobOrderId: 'jo-01',
        jobNumber: 'JO-261129-01',
        batchSequenceLabel: 'Batch 1 of 1',
        recipeId: 'rec-sau-009',
        recipeCode: 'FRM-SAU-009',
        recipeName: 'Smoky Molasses & Tamari Glaze',
        recipeRevision: 'Rev 2.0',
        status: 'Released',
        productionLine: 'Station 02 - Bench & Floor Scales',
        leadOperator: 'J. Kowalski',
        plannedDate: '2026-11-29',
        startedAt: '2026-11-29T07:30:00Z',
        completedAt: '2026-11-29T12:15:00Z',
        targetBatchSizeKg: 400,
        actualYieldKg: 392.4,
        yieldVariancePct: -1.9,
        expiryDate: '2027-11-29',
        allergensDeclared: ['Soy'],
        preOpSanitationPassed: true,
        allergenCleanVerified: true,
        qaReleaseBy: 'M. Alvarez',
        qaReleaseAt: '2026-11-29T14:10:00Z',
        qaReleaseNotes: 'All 7 scale weigh-outs within tolerance; 4 sealed & labeled totes reconciled.',
        allocations: [
          {
            materialId: 'mat-tom-08',
            materialName: 'Concentrated Tomato Paste (30 Brix)',
            sku: 'RM-1120',
            stage: 'Wet Emulsion',
            targetKg: 136.0,
            tolerancePct: 0.5,
            lotsUsed: [
              {
                lotId: 'lot-09',
                lotCode: 'LOT-TOM-261118-A',
                coaNumber: 'COA-SVC-6612',
                allocatedKg: 136.0,
                actualWeighedKg: 136.15,
                verified: true,
                verifiedAt: '2026-11-29T08:05:00Z',
                verifiedBy: 'J. Kowalski',
                scaleId: 'scale-floor-03',
                unitCostPerKg: 3.4
              }
            ]
          },
          {
            materialId: 'mat-wtr-13',
            materialName: 'RO Purified Process Water',
            sku: 'RM-0001',
            stage: 'Wet Emulsion',
            targetKg: 100.0,
            tolerancePct: 0.5,
            lotsUsed: [
              {
                lotId: 'lot-15',
                lotCode: 'LOT-WTR-261201-A',
                coaNumber: 'COA-RO-261201',
                allocatedKg: 100.0,
                actualWeighedKg: 100.0,
                verified: true,
                verifiedAt: '2026-11-29T08:08:00Z',
                verifiedBy: 'J. Kowalski',
                scaleId: 'scale-floor-03',
                unitCostPerKg: 0.02
              }
            ]
          },
          {
            materialId: 'mat-vin-09',
            materialName: 'Apple Cider Vinegar (5% Acidity)',
            sku: 'RM-5018',
            stage: 'Wet Emulsion',
            targetKg: 64.0,
            tolerancePct: 0.2,
            lotsUsed: [
              {
                lotId: 'lot-10',
                lotCode: 'LOT-VIN-261105-A',
                coaNumber: 'COA-OFL-5520',
                allocatedKg: 64.0,
                actualWeighedKg: 64.05,
                verified: true,
                verifiedAt: '2026-11-29T08:12:00Z',
                verifiedBy: 'J. Kowalski',
                scaleId: 'scale-floor-03',
                unitCostPerKg: 1.95
              }
            ]
          },
          {
            materialId: 'mat-mol-10',
            materialName: 'Blackstrap Molasses',
            sku: 'RM-2041',
            stage: 'Wet Emulsion',
            targetKg: 56.0,
            tolerancePct: 0.5,
            lotsUsed: [
              {
                lotId: 'lot-11',
                lotCode: 'LOT-MOL-261030-A',
                coaNumber: 'COA-GCR-2209',
                allocatedKg: 56.0,
                actualWeighedKg: 56.1,
                verified: true,
                verifiedAt: '2026-11-29T08:19:00Z',
                verifiedBy: 'J. Kowalski',
                scaleId: 'scale-bench-02',
                unitCostPerKg: 2.6
              }
            ]
          },
          {
            materialId: 'mat-soy-11',
            materialName: 'Fermented Tamari Soy Sauce',
            sku: 'RM-6011',
            stage: 'Finish & Inclusion',
            targetKg: 36.0,
            tolerancePct: 0.2,
            lotsUsed: [
              {
                lotId: 'lot-12',
                lotCode: 'LOT-SOY-261112-A',
                coaNumber: 'COA-KAF-8140',
                allocatedKg: 36.0,
                actualWeighedKg: 36.02,
                verified: true,
                verifiedAt: '2026-11-29T08:25:00Z',
                verifiedBy: 'J. Kowalski',
                scaleId: 'scale-bench-02',
                unitCostPerKg: 4.8
              }
            ]
          },
          {
            materialId: 'mat-slt-07',
            materialName: 'Fine Sea Salt (Food Grade)',
            sku: 'RM-5003',
            stage: 'Dry Blend',
            targetKg: 6.0,
            tolerancePct: 0.1,
            lotsUsed: [
              {
                lotId: 'lot-08',
                lotCode: 'LOT-SLT-260901-A',
                coaNumber: 'COA-PSW-0192',
                allocatedKg: 6.0,
                actualWeighedKg: 6.0,
                verified: true,
                verifiedAt: '2026-11-29T08:29:00Z',
                verifiedBy: 'J. Kowalski',
                scaleId: 'scale-bench-02',
                unitCostPerKg: 0.95
              }
            ]
          },
          {
            materialId: 'mat-xan-12',
            materialName: 'Xanthan Gum (200 Mesh)',
            sku: 'RM-5040',
            stage: 'Dry Blend',
            targetKg: 2.0,
            tolerancePct: 0.05,
            lotsUsed: [
              {
                lotId: 'lot-14',
                lotCode: 'LOT-XAN-260912-A',
                coaNumber: 'COA-BPH-4402',
                allocatedKg: 2.0,
                actualWeighedKg: 2.0,
                verified: true,
                verifiedAt: '2026-11-29T08:32:00Z',
                verifiedBy: 'J. Kowalski',
                scaleId: 'scale-micro-01',
                unitCostPerKg: 16.2
              }
            ]
          }
        ],
        ccpLogs: [
          {
            ccpId: 'ccp-s1',
            stepName: 'Micro-Balance Check Weight (PR 5220)',
            criticalLimit: 'Deviation ≤ ±1.0 g on 2.000 kg reference',
            actualReading: '2.000 kg (+0.0 g)',
            passed: true,
            checkedBy: 'S. Patel',
            checkedAt: '2026-11-29T07:45:00Z'
          },
          {
            ccpId: 'ccp-s2',
            stepName: 'Floor Scale Bulk Platform Check (Maxxis 5)',
            criticalLimit: 'Deviation ≤ ±20.0 g on 50.000 kg reference',
            actualReading: '50.010 kg (+10.0 g)',
            passed: true,
            checkedBy: 'J. Kowalski',
            checkedAt: '2026-11-29T07:50:00Z'
          }
        ],
        stepRecords: [
          {
            id: 'sr-b1-1',
            stepNumber: 1,
            phase: 'Pre-Op & Staging',
            title: 'Weighing Station Clearance & Soy Allergen Swab',
            targetSpec: 'Platform tared to 0.000 kg; Allergen swab negative',
            actualObservation: 'PR 5220 & Maxxis 5 zeroed; ATP swab 4 RLU',
            status: 'Completed',
            operator: 'J. Kowalski',
            recordedAt: '2026-11-29T07:40:00Z'
          },
          {
            id: 'sr-b1-2',
            stepNumber: 2,
            phase: 'Ingredient Weighing',
            title: 'Micro-Balance Weighing (Xanthan Gum & Sea Salt)',
            targetSpec: 'PR 5220 micro scale within ±0.05%–±0.1% tolerance',
            actualObservation: 'Xanthan 2.000 kg + Salt 6.000 kg (0.00% dev)',
            status: 'Completed',
            operator: 'J. Kowalski',
            recordedAt: '2026-11-29T08:35:00Z'
          },
          {
            id: 'sr-b1-3',
            stepNumber: 3,
            phase: 'Ingredient Weighing',
            title: 'Floor Platform Weighing (Tomato, Vinegar, Molasses & Tamari)',
            targetSpec: 'Maxxis 5 floor scale dosed within ±0.2%–±0.5%',
            actualObservation: 'All 5 liquid/bulk lots weighed & barcode-verified',
            status: 'Completed',
            operator: 'J. Kowalski',
            recordedAt: '2026-11-29T10:45:00Z'
          },
          {
            id: 'sr-b1-4',
            stepNumber: 4,
            phase: 'Packaging & Yield',
            title: 'Container Seal, Barcode Label & Net Weight Reconciliation',
            targetSpec: 'All 7 lots verified; Net batch yield ≥ 97.8%',
            actualObservation: '4 sealed totes labeled; 392.40 kg net reconciled',
            status: 'Completed',
            operator: 'J. Kowalski',
            recordedAt: '2026-11-29T12:15:00Z'
          },
          {
            id: 'sr-b1-5',
            stepNumber: 5,
            phase: 'QA Disposition',
            title: 'Finished Lot QA Sign-Off & Disposition',
            targetSpec: 'All scale tolerances & label checks verified',
            actualObservation: 'Released FG-SAU009-261129 (4 sealed totes)',
            status: 'Completed',
            operator: 'M. Alvarez',
            recordedAt: '2026-11-29T14:10:00Z'
          }
        ]
      },
      {
        id: 'bat-02',
        batchNumber: 'B-261202-01',
        finishedLotCode: 'FG-BAR014-261202',
        jobOrderId: 'jo-02',
        jobNumber: 'JO-261202-01',
        batchSequenceLabel: 'Batch 1 of 2',
        recipeId: 'rec-bar-014',
        recipeCode: 'FRM-BAR-014',
        recipeName: 'Roasted Almond & Honey Protein Bar',
        recipeRevision: 'Rev 3.2',
        status: 'In Progress',
        productionLine: 'Station 01 - Micro & Bench Scales',
        leadOperator: 'R. Chen',
        plannedDate: '2026-12-02',
        startedAt: '2026-12-02T08:00:00Z',
        targetBatchSizeKg: 250,
        allergensDeclared: ['Tree Nuts', 'Milk'],
        preOpSanitationPassed: true,
        allergenCleanVerified: true,
        pickingVerified: true,
        pickingItems: [
          {
            materialId: 'mat-oat-01',
            sku: 'RM-1012',
            materialName: 'Rolled Whole Grain Oats (GF)',
            lotCode: 'LOT-OAT-261015-A',
            storageZone: 'Dry Bay A-01',
            targetKg: 82.5,
            picked: true,
            pickedBy: 'R. Chen',
            pickedAt: '2026-12-02T07:50:00Z'
          },
          {
            materialId: 'mat-alm-02',
            sku: 'RM-1044',
            materialName: 'Roasted Diced California Almonds',
            lotCode: 'LOT-ALM-261028-A',
            storageZone: 'Allergen Cage C-01',
            targetKg: 37.5,
            picked: true,
            pickedBy: 'R. Chen',
            pickedAt: '2026-12-02T07:52:00Z'
          },
          {
            materialId: 'mat-hny-03',
            sku: 'RM-2008',
            materialName: 'Wildflower Raw Honey (Grade A)',
            lotCode: 'LOT-HNY-261102-A',
            storageZone: 'Liquid Bay B-04',
            targetKg: 45.0,
            picked: true,
            pickedBy: 'R. Chen',
            pickedAt: '2026-12-02T07:54:00Z'
          },
          {
            materialId: 'mat-but-04',
            sku: 'RM-3015',
            materialName: 'Creamy Almond Butter (Unsalted)',
            lotCode: 'LOT-BUT-261019-A',
            storageZone: 'Allergen Cage C-02',
            targetKg: 45.0,
            picked: true,
            pickedBy: 'R. Chen',
            pickedAt: '2026-12-02T07:55:00Z'
          },
          {
            materialId: 'mat-whey-05',
            sku: 'RM-4022',
            materialName: 'Whey Protein Isolate 90%',
            lotCode: 'LOT-WHY-261110-A',
            storageZone: 'Allergen Cage C-04',
            targetKg: 25.0,
            picked: true,
            pickedBy: 'R. Chen',
            pickedAt: '2026-12-02T07:56:00Z'
          },
          {
            materialId: 'mat-flx-06',
            sku: 'RM-1088',
            materialName: 'Milled Golden Flaxseed',
            lotCode: 'LOT-FLX-261115-A',
            storageZone: 'Cooler R-01',
            targetKg: 10.0,
            picked: true,
            pickedBy: 'R. Chen',
            pickedAt: '2026-12-02T07:57:00Z'
          },
          {
            materialId: 'mat-slt-07',
            sku: 'RM-5003',
            materialName: 'Fine Sea Salt (Food Grade)',
            lotCode: 'LOT-SLT-260901-A',
            storageZone: 'Dry Bay A-05',
            targetKg: 2.5,
            picked: true,
            pickedBy: 'R. Chen',
            pickedAt: '2026-12-02T07:58:00Z'
          },
          {
            materialId: 'mat-van-14',
            sku: 'RM-6029',
            materialName: 'Madagascar Vanilla Extract (2-Fold)',
            lotCode: 'LOT-VAN-261108-A',
            storageZone: 'Flavor Vault F-01',
            targetKg: 2.5,
            picked: true,
            pickedBy: 'R. Chen',
            pickedAt: '2026-12-02T07:59:00Z'
          }
        ],
        allocations: [
          {
            materialId: 'mat-oat-01',
            materialName: 'Rolled Whole Grain Oats (GF)',
            sku: 'RM-1012',
            stage: 'Dry Blend',
            targetKg: 82.5,
            tolerancePct: 0.5,
            lotsUsed: [
              {
                lotId: 'lot-01',
                lotCode: 'LOT-OAT-261015-A',
                coaNumber: 'COA-PHG-9041',
                allocatedKg: 82.5,
                actualWeighedKg: 82.6,
                verified: true,
                verifiedAt: '2026-12-02T08:14:00Z',
                verifiedBy: 'R. Chen',
                scaleId: 'scale-floor-03',
                unitCostPerKg: 2.8
              }
            ]
          },
          {
            materialId: 'mat-alm-02',
            materialName: 'Roasted Diced California Almonds',
            sku: 'RM-1044',
            stage: 'Finish & Inclusion',
            targetKg: 37.5,
            tolerancePct: 0.5,
            lotsUsed: [
              {
                lotId: 'lot-03',
                lotCode: 'LOT-ALM-261028-A',
                coaNumber: 'COA-CVO-4412',
                allocatedKg: 37.5,
                actualWeighedKg: 37.45,
                verified: true,
                verifiedAt: '2026-12-02T08:19:00Z',
                verifiedBy: 'R. Chen',
                scaleId: 'scale-bench-02',
                unitCostPerKg: 11.4
              }
            ]
          },
          {
            materialId: 'mat-hny-03',
            materialName: 'Wildflower Raw Honey (Grade A)',
            sku: 'RM-2008',
            stage: 'Wet Emulsion',
            targetKg: 45.0,
            tolerancePct: 0.5,
            lotsUsed: [
              {
                lotId: 'lot-04',
                lotCode: 'LOT-HNY-261102-A',
                coaNumber: 'COA-SAC-1129',
                allocatedKg: 45.0,
                verified: false,
                unitCostPerKg: 7.2
              }
            ]
          },
          {
            materialId: 'mat-but-04',
            materialName: 'Creamy Almond Butter (Unsalted)',
            sku: 'RM-3015',
            stage: 'Wet Emulsion',
            targetKg: 45.0,
            tolerancePct: 0.5,
            lotsUsed: [
              {
                lotId: 'lot-05',
                lotCode: 'LOT-BUT-261019-A',
                coaNumber: 'COA-CVO-4390',
                allocatedKg: 45.0,
                verified: false,
                unitCostPerKg: 12.6
              }
            ]
          },
          {
            materialId: 'mat-whey-05',
            materialName: 'Whey Protein Isolate 90%',
            sku: 'RM-4022',
            stage: 'Dry Blend',
            targetKg: 25.0,
            tolerancePct: 0.3,
            lotsUsed: [
              {
                lotId: 'lot-06',
                lotCode: 'LOT-WHY-261110-A',
                coaNumber: 'COA-ADI-7710',
                allocatedKg: 25.0,
                actualWeighedKg: 25.02,
                verified: true,
                verifiedAt: '2026-12-02T08:27:00Z',
                verifiedBy: 'R. Chen',
                scaleId: 'scale-bench-02',
                unitCostPerKg: 19.8
              }
            ]
          },
          {
            materialId: 'mat-flx-06',
            materialName: 'Milled Golden Flaxseed',
            sku: 'RM-1088',
            stage: 'Dry Blend',
            targetKg: 10.0,
            tolerancePct: 0.3,
            lotsUsed: [
              {
                lotId: 'lot-07',
                lotCode: 'LOT-FLX-261115-A',
                coaNumber: 'COA-NSC-3011',
                allocatedKg: 10.0,
                verified: false,
                unitCostPerKg: 4.1
              }
            ]
          },
          {
            materialId: 'mat-slt-07',
            materialName: 'Fine Sea Salt (Food Grade)',
            sku: 'RM-5003',
            stage: 'Dry Blend',
            targetKg: 2.5,
            tolerancePct: 0.1,
            lotsUsed: [
              {
                lotId: 'lot-08',
                lotCode: 'LOT-SLT-260901-A',
                coaNumber: 'COA-PSW-0192',
                allocatedKg: 2.5,
                verified: false,
                unitCostPerKg: 0.95
              }
            ]
          },
          {
            materialId: 'mat-van-14',
            materialName: 'Madagascar Vanilla Extract (2-Fold)',
            sku: 'RM-6029',
            stage: 'Wet Emulsion',
            targetKg: 2.5,
            tolerancePct: 0.1,
            lotsUsed: [
              {
                lotId: 'lot-16',
                lotCode: 'LOT-VAN-261108-A',
                coaNumber: 'COA-BAI-3304',
                allocatedKg: 2.5,
                verified: false,
                unitCostPerKg: 48.0
              }
            ]
          }
        ],
        ccpLogs: [
          {
            ccpId: 'ccp-1',
            stepName: 'Scale Zero & Check-Weight Span Verification',
            criticalLimit: 'Deviation ≤ ±1.0 g (Micro) / ±5.0 g (Bench)',
            actualReading: '20.002 kg (+2.0 g)',
            passed: true,
            checkedBy: 'R. Chen',
            checkedAt: '2026-12-02T08:05:00Z'
          }
        ],
        stepRecords: [
          {
            id: 'sr-b2-1',
            stepNumber: 1,
            phase: 'Pre-Op & Staging',
            title: 'Pre-Weigh Allergen Swab & Scale Zero/Span Check',
            targetSpec: 'ATP < 10 RLU; 2.0 kg & 20.0 kg check weights verified',
            actualObservation: 'ATP 6 RLU; 20 kg reference weight verified (+2.0 g)',
            status: 'Completed',
            operator: 'R. Chen',
            recordedAt: '2026-12-02T08:05:00Z'
          },
          {
            id: 'sr-b2-2',
            stepNumber: 2,
            phase: 'Ingredient Weighing',
            title: 'Multi-Stage FEFO Lot Picking & Container Staging',
            targetSpec: 'All 8 allocated lots barcode-verified at Station 01',
            actualObservation: '8 of 8 FEFO lots picked and staged at Station 01',
            status: 'Completed',
            operator: 'R. Chen',
            recordedAt: '2026-12-02T08:09:00Z'
          },
          {
            id: 'sr-b2-3',
            stepNumber: 3,
            phase: 'Ingredient Weighing',
            title: 'Micro & Bench Scale Dosing (Dry Blend & Minor Additives)',
            targetSpec: 'Oats, Whey, Flax, Salt & Vanilla weighed within ±0.1%–±0.5%',
            actualObservation: '3 of 8 lots weighed; Flax, Salt & Vanilla queued',
            status: 'In Progress',
            operator: 'R. Chen',
            recordedAt: '2026-12-02T08:27:00Z'
          },
          {
            id: 'sr-b2-4',
            stepNumber: 4,
            phase: 'Ingredient Weighing',
            title: 'Bench Platform Tare & Dosing (Liquid Honey, Butter & Almonds)',
            targetSpec: 'Gross/Tare/Net reconciled within ±0.5% tolerance',
            actualObservation: '',
            status: 'Pending',
            operator: ''
          },
          {
            id: 'sr-b2-5',
            stepNumber: 5,
            phase: 'Packaging & Yield',
            title: 'Tote Seal, GMP Label Print & Net Weight Reconciliation',
            targetSpec: 'Thermal barcode labels applied; Net batch yield ≥ 96.5%',
            actualObservation: '',
            status: 'Pending',
            operator: ''
          }
        ]
      }
    ],
    movements: [
      {
        id: 'mov-01',
        timestamp: '2026-11-24T10:15:00Z',
        type: 'Receive',
        lotId: 'lot-13',
        lotCode: 'LOT-XAN-261124-Q',
        materialId: 'mat-xan-12',
        materialName: 'Xanthan Gum (200 Mesh)',
        deltaKg: 50.0,
        balanceAfterKg: 50.0,
        referenceId: 'PO-7821',
        operator: 'D. Morales',
        notes: 'Placed in QA Quarantine pending microbial COA verification.'
      },
      {
        id: 'mov-02',
        timestamp: '2026-11-29T12:15:00Z',
        type: 'Batch Consume',
        lotId: 'lot-09',
        lotCode: 'LOT-TOM-261118-A',
        materialId: 'mat-tom-08',
        materialName: 'Concentrated Tomato Paste (30 Brix)',
        deltaKg: -136.15,
        balanceAfterKg: 420.0,
        referenceId: 'B-261129-01',
        operator: 'J. Kowalski',
        notes: 'Consumed in Smoky Molasses & Tamari Glaze (FG-SAU009-261129).'
      },
      {
        id: 'mov-03',
        timestamp: '2026-11-29T12:15:00Z',
        type: 'Batch Consume',
        lotId: 'lot-12',
        lotCode: 'LOT-SOY-261112-A',
        materialId: 'mat-soy-11',
        materialName: 'Fermented Tamari Soy Sauce',
        deltaKg: -36.02,
        balanceAfterKg: 118.0,
        referenceId: 'B-261129-01',
        operator: 'J. Kowalski',
        notes: 'Consumed in Smoky Molasses & Tamari Glaze (FG-SAU009-261129).'
      },
      {
        id: 'mov-04',
        timestamp: '2026-11-29T12:15:00Z',
        type: 'Batch Consume',
        lotId: 'lot-14',
        lotCode: 'LOT-XAN-260912-A',
        materialId: 'mat-xan-12',
        materialName: 'Xanthan Gum (200 Mesh)',
        deltaKg: -2.0,
        balanceAfterKg: 18.4,
        referenceId: 'B-261129-01',
        operator: 'J. Kowalski',
        notes: 'Consumed in Smoky Molasses & Tamari Glaze (FG-SAU009-261129).'
      }
    ],
    scales: [
      {
        id: 'scale-micro-01',
        name: 'Station 1 Micro Balance',
        model: 'Minebea Intec PR 5220 · 0.001–5 kg',
        category: 'Micro Balance',
        minKg: 0.001,
        maxKg: 5,
        readabilityKg: 0.001,
        calibrationStatus: 'Calibrated',
        lastCalibratedAt: '2026-12-02T06:45:00Z',
        nextCalibrationDue: '2026-12-09',
        certificateNumber: 'ACC-261202-01',
        certificateExpiryDate: '2027-06-02',
        testWeightKg: 2.0,
        toleranceG: 1.0,
        routineTestPlan: {
          standard: 'GWP™',
          testType: 'Sensitivity & Repeatability',
          frequencyHours: 24,
          lastRoutineTestAt: '2026-12-02T06:45:00Z',
          nextRoutineTestDue: '2026-12-03T06:45:00Z'
        },
        connectionStatus: 'Simulated',
        connectionConfig: {
          transport: 'Simulated',
          protocol: 'Minebea Intec SBI / xBPI',
          host: '192.168.10.21',
          port: 4001,
          timeoutMs: 1500,
          pollIntervalMs: 500,
          modbusUnitId: 1,
          modbusFunctionCode: 3,
          modbusRegisterAddress: 0,
          modbusDataType: 'FLOAT32',
          modbusByteOrder: 'ABCD',
          scaleFactorToKg: 1,
          baudRate: 9600,
          dataBits: 8,
          parity: 'None',
          stopBits: 1,
          lineEnding: 'CRLF',
          pollCommand: 'SI',
          zeroCommand: 'Z',
          tareCommand: 'T'
        }
      },
      {
        id: 'scale-bench-02',
        name: 'Station 1 Bench Platform',
        model: 'Minebea Intec PR 5410 (X3) · 5–60 kg',
        category: 'Bench Scale',
        minKg: 5,
        maxKg: 60,
        readabilityKg: 0.005,
        calibrationStatus: 'Calibrated',
        lastCalibratedAt: '2026-12-02T06:50:00Z',
        nextCalibrationDue: '2026-12-09',
        certificateNumber: 'ACC-261202-02',
        certificateExpiryDate: '2026-12-22',
        testWeightKg: 20.0,
        toleranceG: 5.0,
        routineTestPlan: {
          standard: 'OIML R76',
          testType: 'Eccentricity + Repeatability',
          frequencyHours: 24,
          lastRoutineTestAt: '2026-12-02T06:50:00Z',
          nextRoutineTestDue: '2026-12-03T06:50:00Z'
        },
        connectionStatus: 'Simulated',
        connectionConfig: {
          transport: 'Simulated',
          protocol: 'Modbus TCP (FC03/FC04)',
          host: '192.168.10.22',
          port: 502,
          timeoutMs: 1500,
          pollIntervalMs: 500,
          modbusUnitId: 1,
          modbusFunctionCode: 3,
          modbusRegisterAddress: 100,
          modbusDataType: 'INT32',
          modbusByteOrder: 'ABCD',
          scaleFactorToKg: 0.001,
          modbusZeroCoil: 0,
          modbusTareCoil: 1,
          baudRate: 9600,
          dataBits: 8,
          parity: 'None',
          stopBits: 1,
          lineEnding: 'CRLF',
          pollCommand: 'SI',
          zeroCommand: 'Z',
          tareCommand: 'T'
        }
      },
      {
        id: 'scale-floor-03',
        name: 'Hopper Floor Scale (Maxxis 5)',
        model: 'Minebea Intec Maxxis 5 · 60–1500 kg',
        category: 'Floor Scale',
        minKg: 60,
        maxKg: 1500,
        readabilityKg: 0.05,
        calibrationStatus: 'Calibrated',
        lastCalibratedAt: '2026-12-02T07:00:00Z',
        nextCalibrationDue: '2026-12-09',
        certificateNumber: 'ACC-261202-03',
        certificateExpiryDate: '2027-03-02',
        testWeightKg: 50.0,
        toleranceG: 20.0,
        routineTestPlan: {
          standard: 'NTEP HB44',
          testType: 'Single-Point Check',
          frequencyHours: 168,
          lastRoutineTestAt: '2026-12-02T07:00:00Z',
          nextRoutineTestDue: '2026-12-09T07:00:00Z'
        },
        connectionStatus: 'Simulated',
        connectionConfig: {
          transport: 'Simulated',
          protocol: 'Modbus TCP (FC03/FC04)',
          host: '192.168.10.23',
          port: 502,
          timeoutMs: 1500,
          pollIntervalMs: 500,
          modbusUnitId: 2,
          modbusFunctionCode: 4,
          modbusRegisterAddress: 200,
          modbusDataType: 'FLOAT32',
          modbusByteOrder: 'CDAB',
          scaleFactorToKg: 1,
          modbusZeroCoil: 10,
          modbusTareCoil: 11,
          baudRate: 19200,
          dataBits: 8,
          parity: 'Even',
          stopBits: 1,
          lineEnding: 'CRLF',
          pollCommand: 'SI',
          zeroCommand: 'Z',
          tareCommand: 'T'
        }
      }
    ],
    calibrationLogs: [
      {
        id: 'cal-01',
        scaleId: 'scale-micro-01',
        scaleName: 'Station 1 Micro Balance',
        timestamp: '2026-12-02T06:45:00Z',
        referenceWeightKg: 2.0,
        measuredWeightKg: 2.0,
        deviationG: 0,
        passed: true,
        operator: 'R. Chen',
        standard: 'GWP™',
        testType: 'Sensitivity & Repeatability',
        certificateNumber: 'ACC-261202-01',
        certificateExpiryDate: '2027-06-02',
        testWeightClass: 'F1',
        testWeightSerial: 'WT-F1-2KG-01',
        weightChecks: [
          {
            id: 'wc-01-a',
            label: 'Mid Span (2 kg)',
            weightClass: 'F1',
            weightSerial: 'WT-F1-2KG-01',
            referenceWeightKg: 2.0,
            measuredWeightKg: 2.0,
            deviationG: 0,
            passed: true
          },
          {
            id: 'wc-01-b',
            label: 'Low Span (0.5 kg)',
            weightClass: 'F1',
            weightSerial: 'WT-F1-500G-02',
            referenceWeightKg: 0.5,
            measuredWeightKg: 0.5,
            deviationG: 0,
            passed: true
          }
        ],
        notes: 'F1 Class 2.000 kg and 0.500 kg check weights verified pre-shift.'
      },
      {
        id: 'cal-02',
        scaleId: 'scale-bench-02',
        scaleName: 'Station 1 Bench Platform',
        timestamp: '2026-12-02T06:50:00Z',
        referenceWeightKg: 20.0,
        measuredWeightKg: 20.002,
        deviationG: 2.0,
        passed: true,
        operator: 'R. Chen',
        standard: 'OIML R76',
        testType: 'Eccentricity + Repeatability',
        certificateNumber: 'ACC-261202-02',
        certificateExpiryDate: '2026-12-22',
        testWeightClass: 'M1',
        testWeightSerial: 'WT-M1-20KG-04',
        weightChecks: [
          {
            id: 'wc-02-a',
            label: 'Center Load (20 kg)',
            weightClass: 'M1',
            weightSerial: 'WT-M1-20KG-04',
            referenceWeightKg: 20.0,
            measuredWeightKg: 20.002,
            deviationG: 2.0,
            passed: true
          }
        ],
        notes: 'M1 Class 20 kg reference block verified within ±5g.'
      },
      {
        id: 'cal-03',
        scaleId: 'scale-floor-03',
        scaleName: 'Hopper Floor Scale (Maxxis 5)',
        timestamp: '2026-12-02T07:00:00Z',
        referenceWeightKg: 50.0,
        measuredWeightKg: 50.01,
        deviationG: 10.0,
        passed: true,
        operator: 'R. Chen',
        standard: 'NTEP HB44',
        testType: 'Single-Point Check',
        certificateNumber: 'ACC-261202-03',
        certificateExpiryDate: '2027-03-02',
        testWeightClass: 'M1',
        testWeightSerial: 'WT-M1-50KG-01',
        weightChecks: [
          {
            id: 'wc-03-a',
            label: 'Standard Span (50 kg)',
            weightClass: 'M1',
            weightSerial: 'WT-M1-50KG-01',
            referenceWeightKg: 50.0,
            measuredWeightKg: 50.01,
            deviationG: 10.0,
            passed: true
          }
        ],
        notes: '50 kg floor deck calibration verified.'
      }
    ],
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
          'Receive Raw Material Lots',
          'Scale Calibration & Routine Tests'
        ],
        functionAccess: [
          'view:operate',
          'action:weigh',
          'action:batchManage',
          'action:overdoseRecalc',
          'action:jobDispatch',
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
          'Create, Edit & Revise Recipes',
          'Approve / Reject Recipes',
          'Receive Raw Material Lots',
          'Lot QA Disposition',
          'Create Raw Material SKUs',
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
    auditTrail: [
      {
        id: 'aud-01',
        timestamp: '2026-11-29T14:10:00Z',
        category: 'QA Disposition',
        entityRef: 'B-261129-01',
        action: 'Finished Lot Released (Dual Verified)',
        details: 'FG-SAU009-261129 released after 7/7 scale tolerance & label reconciliation checks.',
        operator: 'M. Alvarez',
        secondSigner: 'J. Kowalski'
      },
      {
        id: 'aud-02',
        timestamp: '2026-12-02T07:00:00Z',
        category: 'Calibration',
        entityRef: 'scale-floor-03',
        action: 'Daily Calibration Check Passed',
        details: 'Hopper Floor Scale (Maxxis 5) tested with 50.000 kg -> 50.010 kg (+10.0g).',
        operator: 'R. Chen'
      },
      {
        id: 'aud-03',
        timestamp: '2026-12-02T07:59:00Z',
        category: 'Picking',
        entityRef: 'B-261202-01',
        action: 'Multi-Stage Picking Completeness Verified',
        details: '8 of 8 FEFO ingredient lots staged and barcode-checked before weighing.',
        operator: 'R. Chen'
      },
      {
        id: 'aud-04',
        timestamp: '2026-12-02T08:27:00Z',
        category: 'Weighing',
        entityRef: 'B-261202-01',
        action: 'Weighed Whey Protein Isolate 90% (LOT-WHY-261110-A)',
        details: 'Target 25.000 kg -> Actual 25.020 kg (+0.08%) on Station 1 Bench Platform.',
        operator: 'R. Chen'
      }
    ]
  };
}

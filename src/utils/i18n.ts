export type TerminalLang = 'en' | 'de' | 'fr' | 'es';

export const SUPPORTED_LANGS: { code: TerminalLang; label: string }[] = [
  { code: 'en', label: 'EN' },
  { code: 'de', label: 'DE' },
  { code: 'fr', label: 'FR' },
  { code: 'es', label: 'ES' }
];

export interface HudDictionary {
  nav: {
    batches: string;
    overview: string;
    jobOrders: string;
    recipes: string;
    inventory: string;
    scales: string;
    plcBridge: string;
    compliance: string;
    reports: string;
    settings: string;
  };
  titles: {
    batches: string;
    overview: string;
    jobOrders: string;
    recipes: string;
    inventory: string;
    scales: string;
    plcBridge: string;
    compliance: string;
    reports: string;
    settings: string;
  };
  actions: {
    startBatch: string;
    complianceQa: string;
    scaleStation: string;
    usersAccess: string;
    lockSwitch: string;
    openTouchscreen: string;
    openPcApp: string;
  };
  interfaces: {
    pcLabel: string;
    pcDesc: string;
    touchLabel: string;
    touchDesc: string;
  };
}

export const HUD_TEXT: Record<TerminalLang, HudDictionary> = {
  en: {
    nav: {
      batches: 'Touchscreen',
      overview: 'Floor Hub',
      jobOrders: 'Job Orders',
      recipes: 'Recipes',
      inventory: 'Raw Materials',
      scales: 'Scales',
      plcBridge: 'PLC Bridge',
      compliance: 'Compliance',
      reports: 'Reports',
      settings: 'Display & UI'
    },
    titles: {
      batches: 'Touchscreen Execution · Recipe Instructions, Weighing & Collation',
      overview: 'Floor Hub · Active Stations, Scale Readiness & Queue',
      jobOrders: 'Production Job Orders · Batch Dispatch & Step Logs',
      recipes: 'Master Formulations · Recipe Versioning, Approvals & Scaler',
      inventory: 'Raw Materials · Packing Sizes, Tolerances & Allergens',
      scales: 'Scales & Calibration · Hardware Devices, LAN / Modbus & Check-Weights',
      plcBridge: 'PLC Bridge · Keyence Link, Pairing Key, Material Codes & Job Queue',
      compliance: 'Compliance & Audit · Batch Records, Recall & ERP Exchange',
      reports: 'Production Report · Finished Output, Raw Material Consumption & Wastage',
      settings: 'Touchscreen Display & UI · Screen Resolution, Scaling & Operator Layout'
    },
    actions: {
      startBatch: 'Start Batch Run',
      complianceQa: 'Compliance & QA',
      scaleStation: 'Scale Station',
      usersAccess: 'Users & Access',
      lockSwitch: 'Lock / Switch User',
      openTouchscreen: 'Open Touchscreen',
      openPcApp: 'PC Application'
    },
    interfaces: {
      pcLabel: 'PC Application',
      pcDesc: 'Recipes & Process Controls',
      touchLabel: 'Touchscreen',
      touchDesc: 'Weighing & Collation'
    }
  },
  de: {
    nav: {
      batches: 'Touchscreen',
      overview: 'Leitstand',
      jobOrders: 'Aufträge',
      recipes: 'Rezepturen',
      inventory: 'Lager',
      scales: 'Waagen',
      plcBridge: 'PLC Bridge',
      compliance: 'Audit & BMR',
      reports: 'Berichte',
      settings: 'Display & UI'
    },
    titles: {
      batches: 'Touchscreen-Terminal · Rezeptführung, Dosieren & Zusammenstellung',
      overview: 'Leitstand · Aktive Stationen, Waagenstatus & Warteschlange',
      jobOrders: 'Produktionsaufträge · Chargenfreigabe & Schrittprotokoll',
      recipes: 'Stammrezepturen · Versionierung, Freigabe & Skalierung',
      inventory: 'Chargenbestand · FEFO-Steuerung & Massenbilanz',
      scales: 'Waagen & Kalibrierung · LAN / Modbus & Prüfgewichte',
      plcBridge: 'PLC Bridge · Keyence-Kopplung, Schlüssel, Codes & Aufträge',
      compliance: 'Compliance & Audit · Chargenprotokoll, Rückruf & ERP',
      reports: 'Produktionsbericht · Ausbringung, Rohstoffverbrauch & Ausschuss',
      settings: 'Touchscreen-Anzeige & UI · Auflösung, Skalierung & Bedienlayout'
    },
    actions: {
      startBatch: 'Charge starten',
      complianceQa: 'QS & Audit',
      scaleStation: 'Wägestation',
      usersAccess: 'Benutzerrechte',
      lockSwitch: 'Sperren / Wechsel',
      openTouchscreen: 'Touchscreen',
      openPcApp: 'PC-Anwendung'
    },
    interfaces: {
      pcLabel: 'PC-Anwendung',
      pcDesc: 'Rezepturen & Prozesssteuerung',
      touchLabel: 'Touchscreen',
      touchDesc: 'Wiegen & Zusammenstellung'
    }
  },
  fr: {
    nav: {
      batches: 'Écran Tactile',
      overview: 'Atelier',
      jobOrders: 'Ordres',
      recipes: 'Formules',
      inventory: 'Stocks',
      scales: 'Balances',
      plcBridge: 'PLC Bridge',
      compliance: 'Conformité',
      reports: 'Rapports',
      settings: 'Écran & UI'
    },
    titles: {
      batches: 'Terminal Tactile · Instructions Recette, Pesée & Collationnement',
      overview: 'Atelier · Postes Actifs, État des Balances & File',
      jobOrders: 'Ordres de Fabrication · Lancement & Journal des Étapes',
      recipes: 'Formules Maîtres · Versions, Approbation & Mise à l’Échelle',
      inventory: 'Stock par Lot · Contrôle FEFO & Bilan Matière',
      scales: 'Balances & Calibration · Réseau LAN / Modbus & Certificats',
      plcBridge: 'PLC Bridge · Liaison Keyence, Clé, Codes & File',
      compliance: 'Conformité & Audit · Dossier de Lot, Rappel & ERP',
      reports: 'Rapport de Production · Sorties Produits Finis, Matières & Pertes',
      settings: 'Écran Tactile & UI · Résolution, Mise à l’Échelle & Ergonomie'
    },
    actions: {
      startBatch: 'Lancer un Lot',
      complianceQa: 'Qualité & Audit',
      scaleStation: 'Poste Pesée',
      usersAccess: 'Utilisateurs',
      lockSwitch: 'Verrouiller / Changer',
      openTouchscreen: 'Terminal Tactile',
      openPcApp: 'Application PC'
    },
    interfaces: {
      pcLabel: 'Application PC',
      pcDesc: 'Recettes & Contrôle Process',
      touchLabel: 'Écran Tactile',
      touchDesc: 'Pesée & Collationnement'
    }
  },
  es: {
    nav: {
      batches: 'Pantalla Táctil',
      overview: 'Planta',
      jobOrders: 'Órdenes',
      recipes: 'Fórmulas',
      inventory: 'Inventario',
      scales: 'Básculas',
      plcBridge: 'PLC Bridge',
      compliance: 'Cumplimiento',
      reports: 'Reportes',
      settings: 'Pantalla y UI'
    },
    titles: {
      batches: 'Terminal Táctil · Instrucciones de Receta, Pesaje y Colación',
      overview: 'Centro de Planta · Estaciones, Básculas y Cola Activa',
      jobOrders: 'Órdenes de Producción · Despacho y Registro de Pasos',
      recipes: 'Fórmulas Maestras · Versiones, Aprobación y Escalado',
      inventory: 'Inventario por Lote · Control FEFO y Balance de Masa',
      scales: 'Básculas y Calibración · LAN / Modbus y Certificados',
      plcBridge: 'PLC Bridge · Enlace Keyence, Clave, Códigos y Cola',
      compliance: 'Cumplimiento y Auditoría · BMR, Trazabilidad y ERP',
      reports: 'Reporte de Producción · Salida Terminada, Materias Primas y Mermas',
      settings: 'Pantalla Táctil y UI · Resolución, Escala y Diseño Operativo'
    },
    actions: {
      startBatch: 'Iniciar Lote',
      complianceQa: 'Calidad y Auditoría',
      scaleStation: 'Estación Pesaje',
      usersAccess: 'Usuarios y Acceso',
      lockSwitch: 'Bloquear / Cambiar',
      openTouchscreen: 'Pantalla Táctil',
      openPcApp: 'Aplicación PC'
    },
    interfaces: {
      pcLabel: 'Aplicación PC',
      pcDesc: 'Recetas y Control de Proceso',
      touchLabel: 'Pantalla Táctil',
      touchDesc: 'Pesaje y Colación'
    }
  }
};

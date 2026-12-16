import { useState } from 'react';
import { Activity, Network, Server, Wifi, X } from 'lucide-react';
import { api } from '../api/client';
import type {
  LineEndingType,
  ModbusByteOrder,
  ModbusDataType,
  ScaleConnectionConfig,
  ScaleDevice,
  ScaleProtocolType,
  ScaleTestResult,
  ScaleTransportMode,
  SerialParity,
  WeightDisplayUnit
} from '../types';
import { formatWeight } from '../utils/calculations';

interface ScaleConnectionModalProps {
  scale: ScaleDevice;
  canEdit: boolean;
  weightUnit?: WeightDisplayUnit;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const DEFAULT_CONFIG: ScaleConnectionConfig = {
  transport: 'Simulated',
  protocol: 'Modbus TCP (FC03/FC04)',
  host: '192.168.10.21',
  port: 502,
  timeoutMs: 1500,
  pollIntervalMs: 500,
  modbusUnitId: 1,
  modbusFunctionCode: 3,
  modbusRegisterAddress: 0,
  modbusDataType: 'FLOAT32',
  modbusByteOrder: 'ABCD',
  scaleFactorToKg: 1,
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
};

interface PresetTemplate {
  id: string;
  label: string;
  subtitle: string;
  apply: (current: ScaleConnectionConfig) => ScaleConnectionConfig;
}

const PRESETS: PresetTemplate[] = [
  {
    id: 'simulated',
    label: 'Simulated Load Cell',
    subtitle: 'Offline touchscreen simulation',
    apply: (c) => ({
      ...c,
      transport: 'Simulated',
      protocol: 'Simulated Load Cell'
    })
  },
  {
    id: 'modbus-generic',
    label: 'Modbus TCP (Generic / PLC)',
    subtitle: 'Port 502 · FC03 Holding Reg · FLOAT32',
    apply: (c) => ({
      ...c,
      transport: 'Modbus TCP',
      protocol: 'Modbus TCP (FC03/FC04)',
      port: 502,
      modbusUnitId: 1,
      modbusFunctionCode: 3,
      modbusRegisterAddress: 0,
      modbusDataType: 'FLOAT32',
      modbusByteOrder: 'ABCD',
      scaleFactorToKg: 1,
      modbusZeroCoil: 0,
      modbusTareCoil: 1
    })
  },
  {
    id: 'minebea-maxxis',
    label: 'Minebea Intec Maxxis 5 (Modbus)',
    subtitle: 'Port 502 · FC04 Input Reg · CDAB',
    apply: (c) => ({
      ...c,
      transport: 'Modbus TCP',
      protocol: 'Modbus TCP (FC03/FC04)',
      port: 502,
      modbusUnitId: 1,
      modbusFunctionCode: 4,
      modbusRegisterAddress: 200,
      modbusDataType: 'FLOAT32',
      modbusByteOrder: 'CDAB',
      scaleFactorToKg: 1,
      modbusZeroCoil: 10,
      modbusTareCoil: 11
    })
  },
  {
    id: 'minebea-sbi',
    label: 'Minebea PR 5220 / 5410 (SBI LAN)',
    subtitle: 'Serial-to-LAN · Port 4001 · SBI ASCII',
    apply: (c) => ({
      ...c,
      transport: 'Serial-to-LAN Gateway',
      protocol: 'Minebea Intec SBI / xBPI',
      port: 4001,
      baudRate: 9600,
      dataBits: 8,
      parity: 'None',
      stopBits: 1,
      lineEnding: 'CRLF',
      pollCommand: 'SI',
      zeroCommand: 'Z',
      tareCommand: 'T',
      scaleFactorToKg: 1
    })
  },
  {
    id: 'mettler-mtsics',
    label: 'Mettler Toledo (MT-SICS LAN)',
    subtitle: 'LAN TCP · Port 1701 · SI / Z / T',
    apply: (c) => ({
      ...c,
      transport: 'LAN TCP Socket',
      protocol: 'Mettler Toledo MT-SICS',
      port: 1701,
      lineEnding: 'CRLF',
      pollCommand: 'SI',
      zeroCommand: 'Z',
      tareCommand: 'T',
      scaleFactorToKg: 1
    })
  },
  {
    id: 'ohaus-ascii',
    label: 'OHAUS / Generic ASCII Gateway',
    subtitle: 'Serial-to-LAN · Port 4001 · P / Z / T',
    apply: (c) => ({
      ...c,
      transport: 'Serial-to-LAN Gateway',
      protocol: 'OHAUS / Generic ASCII',
      port: 4001,
      baudRate: 9600,
      dataBits: 8,
      parity: 'None',
      stopBits: 1,
      lineEnding: 'CRLF',
      pollCommand: 'P',
      zeroCommand: 'Z',
      tareCommand: 'T',
      scaleFactorToKg: 1
    })
  }
];

export function ScaleConnectionModal({
  scale,
  canEdit,
  weightUnit = 'kg',
  onClose,
  onSaved
}: ScaleConnectionModalProps) {
  const [draft, setDraft] = useState<ScaleConnectionConfig>(() => ({
    ...DEFAULT_CONFIG,
    ...(scale.connectionConfig ?? {})
  }));
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<ScaleTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isModbus =
    draft.transport === 'Modbus TCP' || draft.protocol === 'Modbus TCP (FC03/FC04)';
  const isSimulated = draft.transport === 'Simulated';

  const handleTest = async () => {
    setTesting(true);
    setError(null);
    try {
      const res = await api.testScaleConnection(scale.id, draft);
      setTestResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection probe failed.');
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSaving(true);
    setError(null);
    try {
      await api.updateScaleConnection(scale.id, draft);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save scale connection.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-300 rounded w-full max-w-4xl my-4 shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between gap-4 text-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-white/15 border border-white/30 rounded flex items-center justify-center text-white">
              <Network className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-display font-bold text-white">
                Scale Hardware Link · {scale.name}
              </h3>
              <p className="text-xs font-mono text-blue-100">
                {scale.model} · Max {formatWeight(scale.maxKg, weightUnit, 2)} (d = {formatWeight(scale.readabilityKg, weightUnit, 3)})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="touch-key px-3 py-2 text-xs font-semibold text-blue-100 hover:text-white border border-blue-400/50 rounded inline-flex items-center gap-1.5"
          >
            <X className="w-4 h-4" />
            <span>Close</span>
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-5 max-h-[82vh] overflow-y-auto">
          {error && (
            <div className="p-3 bg-red-50 border border-red-300 rounded text-xs text-red-800">
              {error}
            </div>
          )}

          {!canEdit && (
            <div className="p-3 bg-amber-50 border border-amber-300 rounded text-xs text-amber-900">
              View &amp; Diagnostics Only — saving LAN IP, protocol, or Modbus register mappings requires an Administrator (Level 4).
            </div>
          )}

          {/* Quick Vendor / Protocol Presets */}
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-2">
              Quick Vendor &amp; Protocol Presets
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {PRESETS.map((preset) => {
                const isActive =
                  (preset.id === 'simulated' && draft.transport === 'Simulated') ||
                  (preset.id === 'modbus-generic' &&
                    draft.transport === 'Modbus TCP' &&
                    draft.modbusFunctionCode === 3) ||
                  (preset.id === 'minebea-maxxis' &&
                    draft.transport === 'Modbus TCP' &&
                    draft.modbusFunctionCode === 4) ||
                  (preset.id === 'minebea-sbi' &&
                    draft.protocol === 'Minebea Intec SBI / xBPI' &&
                    draft.transport !== 'Simulated') ||
                  (preset.id === 'mettler-mtsics' &&
                    draft.protocol === 'Mettler Toledo MT-SICS' &&
                    draft.transport !== 'Simulated') ||
                  (preset.id === 'ohaus-ascii' &&
                    draft.protocol === 'OHAUS / Generic ASCII' &&
                    draft.transport !== 'Simulated');

                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => {
                      setDraft((prev) => preset.apply(prev));
                      setTestResult(null);
                    }}
                    className={`touch-key px-3 py-2.5 rounded border text-left transition-colors disabled:opacity-60 ${
                      isActive
                        ? 'bg-blue-50 border-[#0047B3] text-slate-900 ring-1 ring-[#0047B3]'
                        : 'bg-white border-slate-300 text-slate-700 hover:border-slate-500'
                    }`}
                  >
                    <div className="text-xs font-semibold">{preset.label}</div>
                    <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                      {preset.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Transport & Protocol + LAN Network Settings */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 border border-slate-300 bg-slate-50 rounded space-y-3">
              <div className="text-xs font-semibold text-slate-900 flex items-center gap-2">
                <Wifi className="w-4 h-4 text-[#0047B3]" />
                <span>Transport &amp; LAN Endpoint</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Transport Mode</label>
                  <select
                    disabled={!canEdit}
                    value={draft.transport}
                    onChange={(e) => {
                      const transport = e.target.value as ScaleTransportMode;
                      setDraft((prev) => ({
                        ...prev,
                        transport,
                        protocol:
                          transport === 'Simulated'
                            ? 'Simulated Load Cell'
                            : transport === 'Modbus TCP'
                            ? 'Modbus TCP (FC03/FC04)'
                            : prev.protocol === 'Simulated Load Cell' ||
                              prev.protocol === 'Modbus TCP (FC03/FC04)'
                            ? 'Mettler Toledo MT-SICS'
                            : prev.protocol,
                        port:
                          transport === 'Modbus TCP'
                            ? 502
                            : transport === 'Serial-to-LAN Gateway'
                            ? 4001
                            : prev.port === 502
                            ? 1701
                            : prev.port
                      }));
                    }}
                    className="touch-key w-full px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="Simulated">Simulated (In-Memory)</option>
                    <option value="Modbus TCP">Modbus TCP (Ethernet)</option>
                    <option value="LAN TCP Socket">LAN TCP Socket (Direct Ethernet)</option>
                    <option value="Serial-to-LAN Gateway">Serial-to-LAN Gateway (RS-232/485)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">
                    Communication Protocol
                  </label>
                  <select
                    disabled={!canEdit || isSimulated}
                    value={draft.protocol}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        protocol: e.target.value as ScaleProtocolType
                      }))
                    }
                    className="touch-key w-full px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="Simulated Load Cell">Simulated Load Cell</option>
                    <option value="Modbus TCP (FC03/FC04)">Modbus TCP (FC03/FC04)</option>
                    <option value="Minebea Intec SBI / xBPI">Minebea Intec SBI / xBPI</option>
                    <option value="Mettler Toledo MT-SICS">Mettler Toledo MT-SICS</option>
                    <option value="Toledo Continuous">Toledo Continuous Output</option>
                    <option value="OHAUS / Generic ASCII">OHAUS / Generic ASCII</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-[11px] text-slate-600 mb-1">
                    Scale IP Address / LAN Hostname
                  </label>
                  <input
                    disabled={!canEdit || isSimulated}
                    value={draft.host}
                    onChange={(e) => setDraft((prev) => ({ ...prev, host: e.target.value }))}
                    placeholder="192.168.10.21"
                    className="touch-key w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">TCP Port</label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    disabled={!canEdit || isSimulated}
                    value={draft.port}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, port: Number(e.target.value) || 502 }))
                    }
                    className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Timeout (ms)</label>
                  <input
                    type="number"
                    min={300}
                    max={5000}
                    step={100}
                    disabled={!canEdit || isSimulated}
                    value={draft.timeoutMs}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, timeoutMs: Number(e.target.value) || 1500 }))
                    }
                    className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Auto-Poll (ms)</label>
                  <input
                    type="number"
                    min={250}
                    max={10000}
                    step={50}
                    disabled={!canEdit || isSimulated}
                    value={draft.pollIntervalMs}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        pollIntervalMs: Number(e.target.value) || 500
                      }))
                    }
                    className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Scale Factor → kg</label>
                  <input
                    type="number"
                    step="0.0001"
                    min={0.0001}
                    disabled={!canEdit || isSimulated}
                    value={draft.scaleFactorToKg}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        scaleFactorToKg: Number(e.target.value) || 1
                      }))
                    }
                    className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
              </div>
            </div>

            {/* Conditional Modbus TCP or Serial/ASCII Parameters */}
            {isModbus ? (
              <div className="p-4 border border-slate-300 bg-slate-50 rounded space-y-3">
                <div className="text-xs font-semibold text-slate-900 flex items-center gap-2">
                  <Server className="w-4 h-4 text-[#0047B3]" />
                  <span>Modbus TCP Register Mapping</span>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Unit / Slave ID</label>
                    <input
                      type="number"
                      min={1}
                      max={247}
                      disabled={!canEdit || isSimulated}
                      value={draft.modbusUnitId}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          modbusUnitId: Number(e.target.value) || 1
                        }))
                      }
                      className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Function Code</label>
                    <select
                      disabled={!canEdit || isSimulated}
                      value={draft.modbusFunctionCode}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          modbusFunctionCode: Number(e.target.value) === 4 ? 4 : 3
                        }))
                      }
                      className="touch-key w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <option value={3}>FC03 · Holding Reg</option>
                      <option value={4}>FC04 · Input Reg</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">
                      Weight Reg Addr
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={65535}
                      disabled={!canEdit || isSimulated}
                      value={draft.modbusRegisterAddress}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          modbusRegisterAddress: Number(e.target.value) || 0
                        }))
                      }
                      className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Data Type</label>
                    <select
                      disabled={!canEdit || isSimulated}
                      value={draft.modbusDataType}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          modbusDataType: e.target.value as ModbusDataType
                        }))
                      }
                      className="touch-key w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <option value="FLOAT32">FLOAT32 (2 regs · IEEE-754)</option>
                      <option value="INT32">INT32 (2 regs · Signed)</option>
                      <option value="UINT32">UINT32 (2 regs · Unsigned)</option>
                      <option value="INT16">INT16 (1 reg · Signed)</option>
                      <option value="UINT16">UINT16 (1 reg · Unsigned)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">
                      Byte / Word Order
                    </label>
                    <select
                      disabled={!canEdit || isSimulated}
                      value={draft.modbusByteOrder}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          modbusByteOrder: e.target.value as ModbusByteOrder
                        }))
                      }
                      className="touch-key w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <option value="ABCD">ABCD (Big-Endian)</option>
                      <option value="CDAB">CDAB (Word-Swapped)</option>
                      <option value="BADC">BADC (Byte-Swapped)</option>
                      <option value="DCBA">DCBA (Little-Endian)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">
                      Zero Coil Addr (FC05, optional)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={65535}
                      disabled={!canEdit || isSimulated}
                      value={draft.modbusZeroCoil ?? ''}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          modbusZeroCoil:
                            e.target.value === '' ? undefined : Number(e.target.value)
                        }))
                      }
                      placeholder="e.g. 0"
                      className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">
                      Tare Coil Addr (FC05, optional)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={65535}
                      disabled={!canEdit || isSimulated}
                      value={draft.modbusTareCoil ?? ''}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          modbusTareCoil:
                            e.target.value === '' ? undefined : Number(e.target.value)
                        }))
                      }
                      placeholder="e.g. 1"
                      className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 border border-slate-300 bg-slate-50 rounded space-y-3">
                <div className="text-xs font-semibold text-slate-900 flex items-center gap-2">
                  <Server className="w-4 h-4 text-[#0047B3]" />
                  <span>ASCII Framing &amp; Serial-to-LAN Parameters</span>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Baud Rate</label>
                    <select
                      disabled={!canEdit || isSimulated}
                      value={draft.baudRate ?? 9600}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, baudRate: Number(e.target.value) }))
                      }
                      className="touch-key w-full px-2 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <option value={2400}>2400</option>
                      <option value={4800}>4800</option>
                      <option value={9600}>9600</option>
                      <option value={19200}>19200</option>
                      <option value={38400}>38400</option>
                      <option value={115200}>115200</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Parity</label>
                    <select
                      disabled={!canEdit || isSimulated}
                      value={draft.parity ?? 'None'}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, parity: e.target.value as SerialParity }))
                      }
                      className="touch-key w-full px-2 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <option value="None">None</option>
                      <option value="Even">Even</option>
                      <option value="Odd">Odd</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Bits / Stop</label>
                    <select
                      disabled={!canEdit || isSimulated}
                      value={`${draft.dataBits ?? 8}-${draft.stopBits ?? 1}`}
                      onChange={(e) => {
                        const [dbits, sbits] = e.target.value.split('-').map(Number);
                        setDraft((prev) => ({
                          ...prev,
                          dataBits: dbits === 7 ? 7 : 8,
                          stopBits: sbits === 2 ? 2 : 1
                        }));
                      }}
                      className="touch-key w-full px-2 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <option value="8-1">8-N-1</option>
                      <option value="7-1">7-x-1</option>
                      <option value="8-2">8-x-2</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Terminator</label>
                    <select
                      disabled={!canEdit || isSimulated}
                      value={draft.lineEnding ?? 'CRLF'}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          lineEnding: e.target.value as LineEndingType
                        }))
                      }
                      className="touch-key w-full px-2 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <option value="CRLF">CR+LF</option>
                      <option value="LF">LF</option>
                      <option value="CR">CR</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Poll Command</label>
                    <input
                      disabled={!canEdit || isSimulated}
                      value={draft.pollCommand ?? 'SI'}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, pollCommand: e.target.value }))
                      }
                      placeholder="SI"
                      className="touch-key w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Zero Command</label>
                    <input
                      disabled={!canEdit || isSimulated}
                      value={draft.zeroCommand ?? 'Z'}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, zeroCommand: e.target.value }))
                      }
                      placeholder="Z"
                      className="touch-key w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Tare Command</label>
                    <input
                      disabled={!canEdit || isSimulated}
                      value={draft.tareCommand ?? 'T'}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, tareCommand: e.target.value }))
                      }
                      placeholder="T"
                      className="touch-key w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Live Connection Diagnostic & TX/RX Frame Inspector */}
          <div className="p-4 border border-slate-300 bg-slate-50 rounded space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-900 flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#0047B3]" />
                  <span>Hardware Probe &amp; Frame Inspector</span>
                </div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Opens a real TCP/Modbus socket from the plant server to{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {isSimulated ? 'In-Memory Simulator' : `${draft.host}:${draft.port}`}
                  </span>
                  . (Private factory IPs require running BatchLedger on the plant LAN or VPN.)
                </div>
              </div>
              <button
                type="button"
                disabled={testing}
                onClick={handleTest}
                className="touch-key px-4 py-2.5 text-xs font-semibold text-[#0047B3] bg-blue-50 hover:bg-blue-100 border border-[#0047B3]/30 rounded disabled:opacity-50"
              >
                {testing ? 'Probing Socket...' : 'Test Link & Inspect Frame'}
              </button>
            </div>

            {testResult && (
              <div
                className={`p-3 rounded border text-xs space-y-2 ${
                  testResult.reachable
                    ? 'border-emerald-300 bg-emerald-50'
                    : 'border-red-300 bg-red-50'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`font-semibold ${
                      testResult.reachable ? 'text-emerald-800' : 'text-red-800'
                    }`}
                  >
                    {testResult.simulated
                      ? 'SIMULATED FRAME VERIFIED'
                      : testResult.reachable
                      ? 'LINK CONNECTED & PARSED'
                      : 'LINK FAILED / UNREACHABLE'}
                  </span>
                  <span className="font-mono tabular-nums text-slate-700">
                    {testResult.endpoint} · {testResult.latencyMs} ms
                    {testResult.weightKg !== undefined
                      ? ` · Parsed ${testResult.weightKg.toFixed(3)} ${testResult.unit ?? 'kg'}`
                      : ''}
                  </span>
                </div>

                {testResult.error && (
                  <div className="font-mono text-red-800">{testResult.error}</div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11px]">
                  <div className="p-2 bg-white border border-slate-300 rounded break-all">
                    <span className="text-slate-500">TX → </span>
                    <span className="text-slate-900">{testResult.rawTx || '—'}</span>
                  </div>
                  <div className="p-2 bg-white border border-slate-300 rounded break-all">
                    <span className="text-slate-500">RX ← </span>
                    <span className="text-slate-900">{testResult.rawRx || '(No bytes received)'}</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Footer Buttons */}
          <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="touch-key px-4 py-2.5 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
            >
              Cancel
            </button>
            {canEdit && (
              <button
                type="submit"
                disabled={saving}
                className="touch-key px-5 py-2.5 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Scale Link'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}

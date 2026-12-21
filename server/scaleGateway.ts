import net from 'net';
import type {
  LineEndingType,
  ModbusByteOrder,
  ModbusDataType,
  ScaleConnectionConfig,
  ScaleProtocolType,
  ScaleTestResult,
  ScaleTransportMode,
  SerialParity
} from '../src/types.ts';

const VALID_TRANSPORTS: ScaleTransportMode[] = [
  'Simulated',
  'Modbus TCP',
  'LAN TCP Socket',
  'Serial-to-LAN Gateway'
];

const VALID_PROTOCOLS: ScaleProtocolType[] = [
  'Simulated Load Cell',
  'Modbus TCP (FC03/FC04)',
  'Minebea Intec SBI / xBPI',
  'Mettler Toledo MT-SICS',
  'Toledo Continuous',
  'OHAUS / Generic ASCII'
];

const VALID_DATA_TYPES: ModbusDataType[] = ['INT16', 'UINT16', 'INT32', 'UINT32', 'FLOAT32'];
const VALID_BYTE_ORDERS: ModbusByteOrder[] = ['ABCD', 'CDAB', 'BADC', 'DCBA'];
const VALID_PARITIES: SerialParity[] = ['None', 'Even', 'Odd'];
const VALID_LINE_ENDINGS: LineEndingType[] = ['CRLF', 'LF', 'CR'];

const MAX_RX_BYTES = 4096;

function isBlockedMetadataHost(host: string): boolean {
  const lower = host.toLowerCase();
  if (
    lower === '0.0.0.0' ||
    lower === '::' ||
    lower === '::1' ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata.goog' ||
    lower.endsWith('.internal') && lower.includes('metadata')
  ) {
    return true;
  }
  if (lower.startsWith('169.254.')) return true;
  if (lower.startsWith('fe80:') || lower.startsWith('fc00:') || lower.startsWith('fd00:')) {
    return true;
  }
  return false;
}

function isValidIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    if (!/^\d{1,3}$/.test(p)) return false;
    const n = Number(p);
    return n >= 0 && n <= 255;
  });
}

function isValidHostname(host: string): boolean {
  if (host.length === 0 || host.length > 253) return false;
  if (host.includes('://') || host.includes('/') || host.includes(' ') || host.includes(':')) {
    return false;
  }
  const labels = host.split('.');
  return labels.every(
    (lbl) =>
      lbl.length >= 1 &&
      lbl.length <= 63 &&
      /^[a-zA-Z0-9-]+$/.test(lbl) &&
      !lbl.startsWith('-') &&
      !lbl.endsWith('-')
  );
}

function sanitizeAsciiCommand(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().slice(0, 32);
  // Keep printable ASCII only (0x20-0x7E)
  let out = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      out += trimmed[i];
    }
  }
  return out || fallback;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function validateScaleConnectionConfig(
  raw: unknown,
  fallback?: ScaleConnectionConfig
): { config?: ScaleConnectionConfig; error?: string } {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<ScaleConnectionConfig>;
  const base: ScaleConnectionConfig = fallback ?? {
    transport: 'Simulated',
    protocol: 'Modbus TCP (FC03/FC04)',
    host: '192.168.10.20',
    port: 502,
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
  };

  const transport = VALID_TRANSPORTS.includes(input.transport as ScaleTransportMode)
    ? (input.transport as ScaleTransportMode)
    : base.transport;

  const protocol = VALID_PROTOCOLS.includes(input.protocol as ScaleProtocolType)
    ? (input.protocol as ScaleProtocolType)
    : base.protocol;

  const host = String(input.host ?? base.host).trim();
  if (transport !== 'Simulated') {
    if (!host) {
      return { error: 'Scale IP address or LAN hostname is required for hardware connections.' };
    }
    if (isBlockedMetadataHost(host)) {
      return { error: 'Invalid or restricted host address.' };
    }
    if (!isValidIpv4(host) && !isValidHostname(host)) {
      return { error: 'Host must be a valid IPv4 address (e.g. 192.168.10.22) or LAN hostname.' };
    }
  }

  const rawPort = Number(input.port ?? base.port);
  if (!Number.isInteger(rawPort) || rawPort < 1 || rawPort > 65535) {
    return { error: 'TCP Port must be an integer between 1 and 65535.' };
  }

  const timeoutMs = clampInt(input.timeoutMs ?? base.timeoutMs, 300, 5000, 1500);
  const pollIntervalMs = clampInt(input.pollIntervalMs ?? base.pollIntervalMs, 250, 10000, 500);

  const modbusUnitId = clampInt(input.modbusUnitId ?? base.modbusUnitId, 1, 247, 1);
  const modbusFunctionCode: 3 | 4 =
    Number(input.modbusFunctionCode ?? base.modbusFunctionCode) === 4 ? 4 : 3;
  const modbusRegisterAddress = clampInt(
    input.modbusRegisterAddress ?? base.modbusRegisterAddress,
    0,
    65535,
    0
  );
  const modbusDataType = VALID_DATA_TYPES.includes(input.modbusDataType as ModbusDataType)
    ? (input.modbusDataType as ModbusDataType)
    : base.modbusDataType;
  const modbusByteOrder = VALID_BYTE_ORDERS.includes(input.modbusByteOrder as ModbusByteOrder)
    ? (input.modbusByteOrder as ModbusByteOrder)
    : base.modbusByteOrder;

  const rawFactor = Number(input.scaleFactorToKg ?? base.scaleFactorToKg);
  if (!Number.isFinite(rawFactor) || rawFactor <= 0 || rawFactor > 10000) {
    return { error: 'Scale factor to kg must be a positive number (e.g. 1, 0.001, or 0.01).' };
  }

  const modbusZeroCoil =
    input.modbusZeroCoil === undefined || input.modbusZeroCoil === null || String(input.modbusZeroCoil) === ''
      ? undefined
      : clampInt(input.modbusZeroCoil, 0, 65535, 0);
  const modbusTareCoil =
    input.modbusTareCoil === undefined || input.modbusTareCoil === null || String(input.modbusTareCoil) === ''
      ? undefined
      : clampInt(input.modbusTareCoil, 0, 65535, 1);

  const baudRate = clampInt(input.baudRate ?? base.baudRate ?? 9600, 1200, 115200, 9600);
  const dataBits: 7 | 8 = Number(input.dataBits ?? base.dataBits ?? 8) === 7 ? 7 : 8;
  const parity = VALID_PARITIES.includes(input.parity as SerialParity)
    ? (input.parity as SerialParity)
    : (base.parity ?? 'None');
  const stopBits: 1 | 2 = Number(input.stopBits ?? base.stopBits ?? 1) === 2 ? 2 : 1;
  const lineEnding = VALID_LINE_ENDINGS.includes(input.lineEnding as LineEndingType)
    ? (input.lineEnding as LineEndingType)
    : (base.lineEnding ?? 'CRLF');

  return {
    config: {
      transport,
      protocol,
      host: host || '127.0.0.1',
      port: rawPort,
      timeoutMs,
      pollIntervalMs,
      modbusUnitId,
      modbusFunctionCode,
      modbusRegisterAddress,
      modbusDataType,
      modbusByteOrder,
      scaleFactorToKg: rawFactor,
      modbusZeroCoil,
      modbusTareCoil,
      baudRate,
      dataBits,
      parity,
      stopBits,
      lineEnding,
      pollCommand: sanitizeAsciiCommand(input.pollCommand, base.pollCommand ?? 'SI'),
      zeroCommand: sanitizeAsciiCommand(input.zeroCommand, base.zeroCommand ?? 'Z'),
      tareCommand: sanitizeAsciiCommand(input.tareCommand, base.tareCommand ?? 'T')
    }
  };
}

function getModbusRegisterCount(dataType: ModbusDataType): number {
  return dataType === 'INT16' || dataType === 'UINT16' ? 1 : 2;
}

export function buildModbusReadRequest(txId: number, cfg: ScaleConnectionConfig): Buffer {
  const qty = getModbusRegisterCount(cfg.modbusDataType);
  const frame = Buffer.alloc(12);
  frame.writeUInt16BE(txId & 0xffff, 0);
  frame.writeUInt16BE(0, 2); // Protocol ID 0 = Modbus TCP
  frame.writeUInt16BE(6, 4); // Remaining bytes: Unit ID + 5 byte PDU
  frame.writeUInt8(cfg.modbusUnitId & 0xff, 6);
  frame.writeUInt8(cfg.modbusFunctionCode & 0xff, 7);
  frame.writeUInt16BE(cfg.modbusRegisterAddress & 0xffff, 8);
  frame.writeUInt16BE(qty, 10);
  return frame;
}

export function buildModbusWriteCoilRequest(
  txId: number,
  unitId: number,
  coilAddress: number,
  turnOn: boolean
): Buffer {
  const frame = Buffer.alloc(12);
  frame.writeUInt16BE(txId & 0xffff, 0);
  frame.writeUInt16BE(0, 2);
  frame.writeUInt16BE(6, 4);
  frame.writeUInt8(unitId & 0xff, 6);
  frame.writeUInt8(0x05, 7); // FC05 Write Single Coil
  frame.writeUInt16BE(coilAddress & 0xffff, 8);
  frame.writeUInt16BE(turnOn ? 0xff00 : 0x0000, 10);
  return frame;
}

function reorder4Bytes(bytes: Buffer, order: ModbusByteOrder): Buffer {
  const [a, b, c, d] = [bytes[0], bytes[1], bytes[2], bytes[3]];
  switch (order) {
    case 'ABCD':
      return Buffer.from([a, b, c, d]);
    case 'CDAB':
      return Buffer.from([c, d, a, b]);
    case 'BADC':
      return Buffer.from([b, a, d, c]);
    case 'DCBA':
      return Buffer.from([d, c, b, a]);
  }
}

export function decodeModbusReadResponse(
  rx: Buffer,
  expectedTxId: number,
  cfg: ScaleConnectionConfig
): { weightKg?: number; rawValue?: number; error?: string } {
  if (rx.length < 9) {
    return { error: `Incomplete Modbus TCP frame (${rx.length} bytes received).` };
  }
  const rxTxId = rx.readUInt16BE(0);
  if (rxTxId !== (expectedTxId & 0xffff)) {
    return { error: `Modbus Transaction ID mismatch (expected ${expectedTxId}, got ${rxTxId}).` };
  }
  const rxFc = rx.readUInt8(7);
  if (rxFc === (cfg.modbusFunctionCode | 0x80)) {
    const code = rx.readUInt8(8);
    const excNames: Record<number, string> = {
      1: 'Illegal Function (0x01)',
      2: 'Illegal Data Address (0x02)',
      3: 'Illegal Data Value (0x03)',
      4: 'Slave Device Failure (0x04)'
    };
    return { error: `Modbus Exception: ${excNames[code] ?? `Code 0x${code.toString(16)}`}` };
  }
  if (rxFc !== cfg.modbusFunctionCode) {
    return { error: `Unexpected Modbus Function Code 0x${rxFc.toString(16)}.` };
  }
  const byteCount = rx.readUInt8(8);
  const expectedBytes = getModbusRegisterCount(cfg.modbusDataType) * 2;
  if (byteCount < expectedBytes || rx.length < 9 + expectedBytes) {
    return { error: `Modbus payload too short (expected ${expectedBytes} register bytes, got ${byteCount}).` };
  }

  const payload = rx.subarray(9, 9 + expectedBytes);
  let rawValue = 0;

  if (cfg.modbusDataType === 'INT16') {
    const buf =
      cfg.modbusByteOrder === 'BADC' || cfg.modbusByteOrder === 'DCBA'
        ? Buffer.from([payload[1], payload[0]])
        : payload;
    rawValue = buf.readInt16BE(0);
  } else if (cfg.modbusDataType === 'UINT16') {
    const buf =
      cfg.modbusByteOrder === 'BADC' || cfg.modbusByteOrder === 'DCBA'
        ? Buffer.from([payload[1], payload[0]])
        : payload;
    rawValue = buf.readUInt16BE(0);
  } else {
    const ordered = reorder4Bytes(payload, cfg.modbusByteOrder);
    if (cfg.modbusDataType === 'INT32') {
      rawValue = ordered.readInt32BE(0);
    } else if (cfg.modbusDataType === 'UINT32') {
      rawValue = ordered.readUInt32BE(0);
    } else {
      rawValue = ordered.readFloatBE(0);
    }
  }

  if (!Number.isFinite(rawValue)) {
    return { error: 'Decoded Modbus register value is NaN/Infinite (check Byte Order).' };
  }

  const weightKg = Math.round(rawValue * cfg.scaleFactorToKg * 10000) / 10000;
  return { weightKg, rawValue };
}

function formatHex(buf: Buffer): string {
  return Array.from(buf)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

function getLineEndingBytes(ending?: LineEndingType): string {
  if (ending === 'LF') return '\n';
  if (ending === 'CR') return '\r';
  return '\r\n';
}

export function parseAsciiWeightFrame(
  rawText: string,
  protocol: ScaleProtocolType,
  scaleFactorToKg: number
): { weightKg?: number; rawValue?: number; unit: string; stable: boolean; error?: string } {
  const cleaned = rawText
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const line = cleaned[cleaned.length - 1];
  if (!line) {
    return { unit: 'kg', stable: false, error: 'Empty response from scale.' };
  }

  if (line === 'ES' || line === 'EL' || line === 'SYNTAX ERROR') {
    return { unit: 'kg', stable: false, error: `Scale returned command error: ${line}` };
  }
  if (line === 'S I' || line === 'I') {
    return { unit: 'kg', stable: false, error: 'Scale busy / command not executable right now.' };
  }

  // Determine stability marker deterministically
  let stable = true;
  if (protocol === 'Mettler Toledo MT-SICS') {
    if (line.startsWith('S D')) stable = false;
    else if (line.startsWith('S S')) stable = true;
  } else if (line.includes('?') || line.startsWith('US,')) {
    stable = false;
  }

  // Extract first signed decimal number deterministically without backtracking regexes
  const match = line.match(/[+-]?\s*\d+(?:\.\d+)?/);
  if (!match) {
    return { unit: 'kg', stable: false, error: `Could not parse numeric weight from frame: "${line}"` };
  }

  const numStr = match[0].replace(/\s+/g, '');
  const rawValue = Number(numStr);
  if (!Number.isFinite(rawValue)) {
    return { unit: 'kg', stable: false, error: `Invalid numeric reading in frame: "${line}"` };
  }

  const afterNum = line.slice((match.index ?? 0) + match[0].length);
  const directUnitMatch = /^\s*(kg|mg|g|lb)\b/i.exec(afterNum);
  const fallbackUnitMatch = /(?:^|[\s,0-9])(kg|mg|g|lb)\b/i.exec(line);
  const matchedUnit = (directUnitMatch?.[1] ?? fallbackUnitMatch?.[1] ?? 'kg').toLowerCase();

  let unit = 'kg';
  let unitMultiplier = 1;
  if (matchedUnit === 'kg') {
    unit = 'kg';
    unitMultiplier = 1;
  } else if (matchedUnit === 'mg') {
    unit = 'mg';
    unitMultiplier = 0.000001;
  } else if (matchedUnit === 'g') {
    unit = 'g';
    unitMultiplier = 0.001;
  } else if (matchedUnit === 'lb') {
    unit = 'lb';
    unitMultiplier = 0.45359237;
  }

  const weightKg = Math.round(rawValue * unitMultiplier * scaleFactorToKg * 10000) / 10000;
  return { weightKg, rawValue, unit, stable };
}

function runTcpExchange(
  host: string,
  port: number,
  timeoutMs: number,
  txPayload: Buffer,
  isModbus: boolean
): Promise<{ rx: Buffer; latencyMs: number }> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const socket = new net.Socket();
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;
    let idleFlushTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      if (idleFlushTimer) clearTimeout(idleFlushTimer);
      socket.removeAllListeners();
      socket.destroy();
      const latencyMs = Date.now() - start;
      if (err) {
        reject(err);
      } else {
        resolve({ rx: Buffer.concat(chunks), latencyMs });
      }
    };

    socket.setTimeout(timeoutMs);

    socket.on('timeout', () => {
      finish(new Error(`TCP connection timed out after ${timeoutMs} ms (${host}:${port}).`));
    });

    socket.on('error', (err) => {
      finish(err);
    });

    socket.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_RX_BYTES) {
        chunks.push(chunk.subarray(0, MAX_RX_BYTES - (totalBytes - chunk.length)));
        finish();
        return;
      }
      chunks.push(chunk);
      const combined = Buffer.concat(chunks);

      if (isModbus) {
        if (combined.length >= 6) {
          const pduLen = combined.readUInt16BE(4);
          if (combined.length >= 6 + pduLen) {
            finish();
          }
        }
      } else {
        const text = combined.toString('utf8');
        if (text.includes('\n') || text.includes('\r')) {
          finish();
        } else {
          if (idleFlushTimer) clearTimeout(idleFlushTimer);
          idleFlushTimer = setTimeout(() => finish(), 120);
        }
      }
    });

    socket.on('close', () => {
      if (!settled) {
        if (chunks.length > 0) {
          finish();
        } else {
          finish(new Error(`Connection closed by ${host}:${port} without response.`));
        }
      }
    });

    socket.connect(port, host, () => {
      if (txPayload.length > 0) {
        socket.write(txPayload);
      }
    });
  });
}

export async function probeAndReadScale(
  scaleId: string,
  cfg: ScaleConnectionConfig,
  simulatedSampleKg = 0
): Promise<ScaleTestResult> {
  const testedAt = new Date().toISOString();
  const isModbus =
    cfg.transport === 'Modbus TCP' || cfg.protocol === 'Modbus TCP (FC03/FC04)';
  const endpoint =
    cfg.transport === 'Simulated' ? 'In-Memory Simulator' : `${cfg.host}:${cfg.port}`;

  if (cfg.transport === 'Simulated') {
    const txPreview = isModbus
      ? formatHex(buildModbusReadRequest(1, cfg))
      : `${cfg.pollCommand || 'SI'}${cfg.lineEnding === 'LF' ? '\\n' : cfg.lineEnding === 'CR' ? '\\r' : '\\r\\n'}`;
    const rxPreview = isModbus
      ? `SIMULATED MODBUS FC0${cfg.modbusFunctionCode} REG ${cfg.modbusRegisterAddress} (${cfg.modbusDataType})`
      : `S S ${simulatedSampleKg.toFixed(3)} kg`;

    return {
      scaleId,
      reachable: true,
      simulated: true,
      transport: cfg.transport,
      protocol: cfg.protocol,
      endpoint,
      latencyMs: 1,
      weightKg: simulatedSampleKg,
      rawValue: simulatedSampleKg,
      unit: 'kg',
      stable: true,
      rawTx: txPreview,
      rawRx: rxPreview,
      testedAt
    };
  }

  if (isModbus) {
    const txId = Math.floor(Math.random() * 65000) + 1;
    const txFrame = buildModbusReadRequest(txId, cfg);
    const rawTx = formatHex(txFrame);
    try {
      const { rx, latencyMs } = await runTcpExchange(cfg.host, cfg.port, cfg.timeoutMs, txFrame, true);
      const rawRx = formatHex(rx);
      const decoded = decodeModbusReadResponse(rx, txId, cfg);
      if (decoded.error) {
        return {
          scaleId,
          reachable: false,
          transport: cfg.transport,
          protocol: cfg.protocol,
          endpoint,
          latencyMs,
          rawTx,
          rawRx,
          error: decoded.error,
          testedAt
        };
      }
      return {
        scaleId,
        reachable: true,
        transport: cfg.transport,
        protocol: cfg.protocol,
        endpoint,
        latencyMs,
        weightKg: decoded.weightKg,
        rawValue: decoded.rawValue,
        unit: 'kg',
        stable: true,
        rawTx,
        rawRx,
        testedAt
      };
    } catch (err) {
      return {
        scaleId,
        reachable: false,
        transport: cfg.transport,
        protocol: cfg.protocol,
        endpoint,
        latencyMs: cfg.timeoutMs,
        rawTx,
        rawRx: '',
        error: err instanceof Error ? err.message : 'TCP connection failed.',
        testedAt
      };
    }
  }

  // LAN TCP Socket or Serial-to-LAN Gateway (ASCII / MT-SICS / SBI / Toledo)
  const pollCmd = cfg.protocol === 'Toledo Continuous' ? '' : (cfg.pollCommand || 'SI');
  const txText = pollCmd ? `${pollCmd}${getLineEndingBytes(cfg.lineEnding)}` : '';
  const txBuf = Buffer.from(txText, 'utf8');
  const rawTx = txText ? txText.replace(/\r/g, '<CR>').replace(/\n/g, '<LF>') : '(Passive Stream Listen)';

  try {
    const { rx, latencyMs } = await runTcpExchange(cfg.host, cfg.port, cfg.timeoutMs, txBuf, false);
    const rxText = rx.toString('utf8');
    const rawRx = rxText.replace(/\r/g, '<CR>').replace(/\n/g, '<LF>').trim();
    const parsed = parseAsciiWeightFrame(rxText, cfg.protocol, cfg.scaleFactorToKg);
    if (parsed.error) {
      return {
        scaleId,
        reachable: false,
        transport: cfg.transport,
        protocol: cfg.protocol,
        endpoint,
        latencyMs,
        rawTx,
        rawRx,
        error: parsed.error,
        testedAt
      };
    }
    return {
      scaleId,
      reachable: true,
      transport: cfg.transport,
      protocol: cfg.protocol,
      endpoint,
      latencyMs,
      weightKg: parsed.weightKg,
      rawValue: parsed.rawValue,
      unit: parsed.unit,
      stable: parsed.stable,
      rawTx,
      rawRx,
      testedAt
    };
  } catch (err) {
    return {
      scaleId,
      reachable: false,
      transport: cfg.transport,
      protocol: cfg.protocol,
      endpoint,
      latencyMs: cfg.timeoutMs,
      rawTx,
      rawRx: '',
      error: err instanceof Error ? err.message : 'LAN scale connection failed.',
      testedAt
    };
  }
}

export async function sendScaleCommand(
  scaleId: string,
  cfg: ScaleConnectionConfig,
  command: 'ZERO' | 'TARE'
): Promise<{ ok: boolean; simulated?: boolean; latencyMs: number; rawTx: string; rawRx: string; error?: string }> {
  const isModbus =
    cfg.transport === 'Modbus TCP' || cfg.protocol === 'Modbus TCP (FC03/FC04)';

  if (cfg.transport === 'Simulated') {
    const cmdStr = command === 'ZERO' ? (cfg.zeroCommand || 'Z') : (cfg.tareCommand || 'T');
    return {
      ok: true,
      simulated: true,
      latencyMs: 1,
      rawTx: isModbus
        ? `MODBUS COIL ${command === 'ZERO' ? cfg.modbusZeroCoil ?? 0 : cfg.modbusTareCoil ?? 1}`
        : cmdStr,
      rawRx: 'OK (Simulated)'
    };
  }

  if (isModbus) {
    const coil = command === 'ZERO' ? cfg.modbusZeroCoil : cfg.modbusTareCoil;
    if (coil === undefined) {
      return {
        ok: false,
        latencyMs: 0,
        rawTx: '',
        rawRx: '',
        error: `No Modbus ${command} coil address configured for this scale.`
      };
    }
    const txId = Math.floor(Math.random() * 65000) + 1;
    const frame = buildModbusWriteCoilRequest(txId, cfg.modbusUnitId, coil, true);
    const rawTx = formatHex(frame);
    try {
      const { rx, latencyMs } = await runTcpExchange(cfg.host, cfg.port, cfg.timeoutMs, frame, true);
      const rawRx = formatHex(rx);
      if (rx.length >= 8 && rx.readUInt8(7) === 0x85) {
        return {
          ok: false,
          latencyMs,
          rawTx,
          rawRx,
          error: `Modbus Write Coil failed (Exception 0x${rx.readUInt8(8).toString(16)}).`
        };
      }
      return { ok: true, latencyMs, rawTx, rawRx };
    } catch (err) {
      return {
        ok: false,
        latencyMs: cfg.timeoutMs,
        rawTx,
        rawRx: '',
        error: err instanceof Error ? err.message : `Failed to send Modbus ${command} coil.`
      };
    }
  }

  const asciiCmd = command === 'ZERO' ? (cfg.zeroCommand || 'Z') : (cfg.tareCommand || 'T');
  const txText = `${asciiCmd}${getLineEndingBytes(cfg.lineEnding)}`;
  const rawTx = txText.replace(/\r/g, '<CR>').replace(/\n/g, '<LF>');
  try {
    const { rx, latencyMs } = await runTcpExchange(
      cfg.host,
      cfg.port,
      cfg.timeoutMs,
      Buffer.from(txText, 'utf8'),
      false
    );
    const rawRx = rx.toString('utf8').replace(/\r/g, '<CR>').replace(/\n/g, '<LF>').trim();
    return { ok: true, latencyMs, rawTx, rawRx };
  } catch (err) {
    return {
      ok: false,
      latencyMs: cfg.timeoutMs,
      rawTx,
      rawRx: '',
      error: err instanceof Error ? err.message : `Failed to send ${command} command.`
    };
  }
}

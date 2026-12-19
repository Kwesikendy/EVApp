export interface ParsedChargerQr {
  stationId: string;
  connectorId: number;
  raw: string;
}

const DEFAULT_PUBLIC_ORIGIN = 'https://wilpowerevhub.com';

export function buildChargerShortCode(stationId: string, connectorId: number): string {
  const cleanId = String(stationId || 'CL-KSI-001').trim().toUpperCase();
  const suffix = connectorId === 2 ? 'B' : 'A';
  return `${cleanId}-${suffix}`;
}

export function buildChargerQrUrl(
  stationId: string,
  connectorId: number,
  origin: string = DEFAULT_PUBLIC_ORIGIN
): string {
  const base = origin.replace(/\/$/, '');
  const cleanId = encodeURIComponent(String(stationId || 'CL-KSI-001').trim().toUpperCase());
  const outlet = Number(connectorId) === 2 ? 2 : 1;
  return `${base}/?scan=${cleanId}&outlet=${outlet}`;
}

/**
 * Parse any Wilpower charger QR code, URL, short code, or factory pile ID into
 * `{ stationId, connectorId }`.
 */
export function parseChargerQrPayload(input: string): ParsedChargerQr | null {
  const raw = String(input || '').trim();
  if (!raw) return null;

  // 1. JSON payload format
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const obj = JSON.parse(raw);
      const st = String(obj.stationId || obj.scan || obj.chargeBoxId || '').trim().toUpperCase();
      if (st) {
        const cid = Number(obj.connectorId ?? obj.outlet ?? 1) === 2 ? 2 : 1;
        return { stationId: st, connectorId: cid, raw };
      }
    } catch {
      // fall through
    }
  }

  // 2. URL format: https://wilpowerevhub.com/?scan=CL-KSI-001&outlet=1
  if (/^https?:\/\//i.test(raw) || raw.includes('scan=') || raw.includes('stationId=')) {
    try {
      const url = new URL(/^https?:\/\//i.test(raw) ? raw : `${DEFAULT_PUBLIC_ORIGIN}/${raw.replace(/^\/+/, '')}`);
      const scanParam = (
        url.searchParams.get('scan') ||
        url.searchParams.get('stationId') ||
        url.searchParams.get('station') ||
        url.searchParams.get('box') ||
        ''
      )
        .trim()
        .toUpperCase();
      const outletRaw = (
        url.searchParams.get('outlet') ||
        url.searchParams.get('connectorId') ||
        url.searchParams.get('connector') ||
        '1'
      )
        .trim()
        .toUpperCase();

      if (scanParam) {
        const connectorId = outletRaw === '2' || outletRaw === 'B' ? 2 : 1;
        return { stationId: normalizeStationCode(scanParam), connectorId, raw };
      }
    } catch {
      // fall through
    }
  }

  // 3. Short code format: CL-KSI-001-A, CL-KSI-001-B, CL-KSI-001:2, CL-KSI-002, 19046744073709551615
  const upper = raw.toUpperCase().replace(/\s+/g, '');

  // Factory MaxPower VCP160 Pile ID
  if (upper.includes('19046744073709551615')) {
    const connectorId = upper.endsWith('-B') || upper.endsWith(':2') || upper.endsWith('-2') ? 2 : 1;
    return { stationId: 'CL-KSI-001', connectorId, raw };
  }

  // Match CL-XXX-NNN with optional outlet suffix (-A, -B, -1, -2, :1, :2)
  const codeMatch = upper.match(/^(CL-[A-Z0-9]+-\d{2,4})(?:[-:/_](A|B|1|2))?$/);
  if (codeMatch) {
    const stationId = codeMatch[1];
    const suffix = codeMatch[2];
    const connectorId = suffix === 'B' || suffix === '2' ? 2 : 1;
    return { stationId, connectorId, raw };
  }

  // Friendly shorthand like "STATION1A", "STATION1B", "STATION2"
  const shortMatch = upper.match(/^STATION([12])(A|B|1|2)?$/);
  if (shortMatch) {
    const stationId = shortMatch[1] === '2' ? 'CL-KSI-002' : 'CL-KSI-001';
    const connectorId = shortMatch[1] === '1' && (shortMatch[2] === 'B' || shortMatch[2] === '2') ? 2 : 1;
    return { stationId, connectorId, raw };
  }

  return null;
}

function normalizeStationCode(code: string): string {
  if (code === '19046744073709551615' || code === 'ST-GREENWOOD-01') return 'CL-KSI-001';
  if (code === 'ST-GREENWOOD-02') return 'CL-KSI-002';
  return code;
}

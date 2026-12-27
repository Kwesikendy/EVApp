import fs from 'fs';
import path from 'path';
import { getLedgerSqlPools } from './chargingLedger';
import { normalizeGhanaPhoneNumber } from './auth';

export type AdminRefundType = 'WALLET_REFUND' | 'PAYSTACK_REVERSAL';

export interface AdminRefundRecord {
  id: string;
  timestamp: string;
  refundType: AdminRefundType;
  driverPhone: string;
  driverName: string;
  amountGhs: number;
  reason: string;
  sourceRecordId?: string;
  sourceSessionId?: string;
  stationName?: string;
  paystackReference?: string;
  paystackRefundId?: string;
  adminName: string;
  adminEmail: string;
  status: 'COMPLETED' | 'PENDING_PAYSTACK';
}

const DATA_DIR = path.join(process.cwd(), 'data');
const REFUNDS_FILE = path.join(DATA_DIR, 'refunds.json');
const REFUNDS_MAP = new Map<string, AdminRefundRecord>();

function saveToDisk(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const payload = JSON.stringify(Array.from(REFUNDS_MAP.values()), null, 2);
    const tmp = `${REFUNDS_FILE}.tmp`;
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, REFUNDS_FILE);
  } catch (err: any) {
    console.warn('[Refunds] Disk save warning:', err?.message || err);
  }
}

function loadFromDisk(): void {
  try {
    if (!fs.existsSync(REFUNDS_FILE)) return;
    const raw = fs.readFileSync(REFUNDS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item?.id) REFUNDS_MAP.set(item.id, item);
      }
    }
  } catch (err: any) {
    console.warn('[Refunds] Disk load warning:', err?.message || err);
  }
}

function persistRefundToCloud(rec: AdminRefundRecord): void {
  const { mysql, pg } = getLedgerSqlPools();
  const payload = JSON.stringify(rec);
  if (mysql) {
    void mysql
      .query(
        'INSERT INTO wilpower_refunds (id, data, updated_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = NOW()',
        [rec.id, payload]
      )
      .catch((err: any) => console.warn('[Refunds] MySQL upsert warning:', err?.message || err));
  } else if (pg) {
    void pg
      .query(
        'INSERT INTO wilpower_refunds (id, data, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()',
        [rec.id, payload]
      )
      .catch((err: any) => console.warn('[Refunds] Postgres upsert warning:', err?.message || err));
  }
}

export async function initRefundsStore(): Promise<void> {
  loadFromDisk();
  const { mysql, pg } = getLedgerSqlPools();
  try {
    if (mysql) {
      await mysql.query(`
        CREATE TABLE IF NOT EXISTS wilpower_refunds (
          id VARCHAR(96) PRIMARY KEY,
          data LONGTEXT NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
      const [rows] = (await mysql.query('SELECT id, data FROM wilpower_refunds')) as any;
      let loaded = 0;
      for (const row of rows || []) {
        try {
          const parsed = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
          if (parsed?.id) {
            REFUNDS_MAP.set(parsed.id, parsed);
            loaded++;
          }
        } catch {}
      }
      console.log(`[Refunds] Loaded ${loaded} admin refund record(s) from Hostinger MySQL.`);
      saveToDisk();
      return;
    }
    if (pg) {
      await pg.query(`
        CREATE TABLE IF NOT EXISTS wilpower_refunds (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      const result = await pg.query('SELECT id, data FROM wilpower_refunds');
      for (const row of result.rows) {
        const parsed = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        if (parsed?.id) REFUNDS_MAP.set(parsed.id, parsed);
      }
      saveToDisk();
    }
  } catch (err: any) {
    console.warn('[Refunds] Cloud DB init warning (using disk fallback):', err?.message || err);
  }
}

export function recordAdminRefund(input: Omit<AdminRefundRecord, 'id' | 'timestamp'> & { id?: string; timestamp?: string }): AdminRefundRecord {
  const rec: AdminRefundRecord = {
    ...input,
    id: input.id || `rfd-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    timestamp: input.timestamp || new Date().toISOString(),
    driverPhone: normalizeGhanaPhoneNumber(input.driverPhone),
    amountGhs: Number(Math.max(0, Number(input.amountGhs || 0)).toFixed(2)),
  };
  REFUNDS_MAP.set(rec.id, rec);
  saveToDisk();
  persistRefundToCloud(rec);
  return rec;
}

export function getAllAdminRefunds(): AdminRefundRecord[] {
  return Array.from(REFUNDS_MAP.values()).sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
}

export function getRefundedAmountForRecord(recordId?: string, sessionId?: string): number {
  if (!recordId && !sessionId) return 0;
  let total = 0;
  for (const r of REFUNDS_MAP.values()) {
    if (r.refundType !== 'WALLET_REFUND') continue;
    const matchRecord = Boolean(recordId && r.sourceRecordId && r.sourceRecordId === recordId);
    const matchSession = Boolean(sessionId && r.sourceSessionId && r.sourceSessionId === sessionId);
    if (matchRecord || matchSession) {
      total += Number(r.amountGhs || 0);
    }
  }
  return Number(total.toFixed(2));
}

export function getRefundedAmountForPaystackRef(paystackReference?: string): number {
  if (!paystackReference) return 0;
  let total = 0;
  for (const r of REFUNDS_MAP.values()) {
    if (r.refundType !== 'PAYSTACK_REVERSAL') continue;
    if (r.paystackReference === paystackReference) {
      total += Number(r.amountGhs || 0);
    }
  }
  return Number(total.toFixed(2));
}

export function getRefundSummary() {
  const all = getAllAdminRefunds();
  const walletRefundsTotalGhs = Number(
    all
      .filter((r) => r.refundType === 'WALLET_REFUND')
      .reduce((s, r) => s + Number(r.amountGhs || 0), 0)
      .toFixed(2)
  );
  const paystackReversalsTotalGhs = Number(
    all
      .filter((r) => r.refundType === 'PAYSTACK_REVERSAL')
      .reduce((s, r) => s + Number(r.amountGhs || 0), 0)
      .toFixed(2)
  );
  return {
    count: all.length,
    walletRefundsTotalGhs,
    paystackReversalsTotalGhs,
    totalRefundedGhs: Number((walletRefundsTotalGhs + paystackReversalsTotalGhs).toFixed(2)),
  };
}

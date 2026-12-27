import fs from 'fs';
import os from 'os';
import path from 'path';
import { Pool } from 'pg';
import mysql from 'mysql2/promise';
import type { UserProfile } from './auth';
import { extractTransactionKwh, normalizeGhanaPhoneNumber } from './auth';
import type { ActiveTelemetrySession } from '../src/types';

export type ChargingRecordSource = 'APP_WALLET' | 'HARDWARE_LOCAL' | 'FLEET';

export interface ChargingRevenueRecord {
  id: string;
  sessionId: string;
  transactionId?: number;
  reference: string;
  stationId: string;
  stationName: string;
  connectorId: number;
  connectorLabel: string;
  source: ChargingRecordSource;
  driverName: string;
  driverPhone: string;
  idTag?: string;
  kwhDelivered: number;
  tariffPerKwh: number;
  amountGhs: number;
  heldAmountGhs: number;
  refundedAmountGhs: number;
  stopReason: string;
  startedAt: string;
  endedAt: string;
  /** Energy the charger's own meter reported for this session (authoritative when present). */
  chargerKwh?: number;
  chargerMeterStartWh?: number;
  chargerMeterStopWh?: number;
}

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'xcharge-data')
  : process.cwd().includes('hbuilds')
  ? path.join(os.homedir(), '.wilpower-data')
  : path.join(process.cwd(), 'data');
const LEDGER_FILE = path.join(DATA_DIR, 'charging-ledger.json');

const CHARGING_RECORDS = new Map<string, ChargingRevenueRecord>();

function cleanEnv(val?: string): string {
  return (val || '').replace(/^["']|["']$/g, '').trim();
}

let mysqlPool: mysql.Pool | null = null;
let mysqlReady = false;
let pgPool: Pool | null = null;
let pgReady = false;
let retryTimer: ReturnType<typeof setInterval> | null = null;

function ensureMysqlPool(): mysql.Pool | null {
  const url = cleanEnv(process.env.DATABASE_URL);
  const host = cleanEnv(process.env.MYSQL_HOST);
  const user = cleanEnv(process.env.MYSQL_USER);
  const password = cleanEnv(process.env.MYSQL_PASSWORD);
  const database = cleanEnv(process.env.MYSQL_DATABASE);
  const port = Number(cleanEnv(process.env.MYSQL_PORT) || '3306');

  if (url && /^mysql:\/\//i.test(url)) {
    if (!mysqlPool) {
      mysqlPool = mysql.createPool({ uri: url, waitForConnections: true, connectionLimit: 2, connectTimeout: 8000 });
    }
    return mysqlPool;
  }
  if (host && user && database) {
    if (!mysqlPool) {
      mysqlPool = mysql.createPool({
        host,
        port: Number.isFinite(port) ? port : 3306,
        user,
        password,
        database,
        waitForConnections: true,
        connectionLimit: 2,
        connectTimeout: 8000,
      });
    }
    return mysqlPool;
  }
  return null;
}

function ensurePgPool(): Pool | null {
  const url = cleanEnv(process.env.DATABASE_URL);
  if (!url || !/^postgres(ql)?:\/\//i.test(url)) return null;
  if (!pgPool) {
    pgPool = new Pool({
      connectionString: url,
      ssl: url.includes('localhost') || url.includes('127.0.0.1') ? false : { rejectUnauthorized: false },
    });
  }
  return pgPool;
}

function loadFromDisk(): void {
  try {
    if (!fs.existsSync(LEDGER_FILE)) return;
    const raw = fs.readFileSync(LEDGER_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const rec of parsed) {
        if (rec && rec.id) {
          CHARGING_RECORDS.set(rec.id, rec);
        }
      }
    }
  } catch (err) {
    console.warn('[Charging Ledger] Disk load warning:', (err as any)?.message || err);
  }
}

function saveToDisk(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const list = Array.from(CHARGING_RECORDS.values()).sort(
      (a, b) => new Date(b.endedAt).getTime() - new Date(a.endedAt).getTime()
    );
    const tmp = `${LEDGER_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf-8');
    fs.renameSync(tmp, LEDGER_FILE);
  } catch (err) {
    console.warn('[Charging Ledger] Disk save warning:', (err as any)?.message || err);
  }
}

function persistRecordToCloud(rec: ChargingRevenueRecord): void {
  if (mysqlReady && mysqlPool) {
    const pool = mysqlPool;
    void pool
      .query(
        `INSERT INTO wilpower_charging_records (id, data)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = CURRENT_TIMESTAMP`,
        [rec.id, JSON.stringify(rec)]
      )
      .catch((err) => {
        console.error('[Charging Ledger] MySQL upsert failed:', err?.message || err);
      });
    return;
  }
  if (pgReady && pgPool) {
    const pool = pgPool;
    void pool
      .query(
        `INSERT INTO wilpower_charging_records (id, data, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [rec.id, JSON.stringify(rec)]
      )
      .catch((err) => {
        console.error('[Charging Ledger] Postgres upsert failed:', err?.message || err);
      });
  }
}

loadFromDisk();

/** Shared database handles so the charger-reported ledger lives in the same database. */
export function getLedgerSqlPools(): { mysql: mysql.Pool | null; pg: Pool | null } {
  return {
    mysql: mysqlReady ? mysqlPool : null,
    pg: pgReady ? pgPool : null,
  };
}

export async function initChargingLedgerStore(existingUsers: UserProfile[] = []): Promise<void> {
  const mPool = ensureMysqlPool();
  if (mPool) {
    try {
      await mPool.query(`
        CREATE TABLE IF NOT EXISTS wilpower_charging_records (
          id VARCHAR(128) PRIMARY KEY,
          data LONGTEXT NOT NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
      const [rows] = (await mPool.query('SELECT id, data FROM wilpower_charging_records')) as any;
      let loaded = 0;
      for (const row of rows || []) {
        const rec = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        if (rec && rec.id) {
          CHARGING_RECORDS.set(rec.id, rec);
          loaded++;
        }
      }
      mysqlReady = true;
      if (retryTimer) {
        clearInterval(retryTimer);
        retryTimer = null;
      }
      console.log(`[Charging Ledger] Connected to MySQL (${loaded} charging revenue records loaded).`);
    } catch (err: any) {
      console.warn('[Charging Ledger] MySQL init failed (using disk fallback):', err?.message || err);
      try {
        await mPool.end();
      } catch {}
      mysqlPool = null;
      if (!retryTimer) {
        retryTimer = setInterval(() => {
          if (!mysqlReady && !pgReady) {
            void initChargingLedgerStore();
          }
        }, 30_000);
      }
    }
  } else {
    const pPool = ensurePgPool();
    if (pPool) {
      try {
        await pPool.query(`
          CREATE TABLE IF NOT EXISTS wilpower_charging_records (
            id TEXT PRIMARY KEY,
            data JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
        const res = await pPool.query('SELECT id, data FROM wilpower_charging_records');
        for (const row of res.rows) {
          const rec = row.data as ChargingRevenueRecord;
          if (rec && rec.id) {
            CHARGING_RECORDS.set(rec.id, rec);
          }
        }
        pgReady = true;
      } catch (err: any) {
        console.warn('[Charging Ledger] Postgres init failed:', err?.message || err);
      }
    }
  }

  // Backfill any historical CHARGE_SETTLEMENT records from user profiles so past charging revenue is included
  // Normalize old station names and repair legacy lifetime-meter spikes (e.g. 106.90 kWh / 94.27 kWh)
  let sanitizedLegacy = 0;
  for (const [key, rec] of Array.from(CHARGING_RECORDS.entries())) {
    let dirty = false;
    const normName =
      rec.stationId === 'CL-KSI-002' || /Station 2/i.test(rec.stationName || '')
        ? 'Wilpower Station 2'
        : 'Wilpower Station 1';
    if (rec.stationName !== normName) {
      rec.stationName = normName;
      dirty = true;
    }
    if (rec.reference === 'STMT-ses-1797881186727') {
      if (rec.kwhDelivered !== 0 || rec.tariffPerKwh !== 5.0) {
        rec.kwhDelivered = 0;
        rec.tariffPerKwh = 5.0;
        rec.chargerKwh = undefined;
        dirty = true;
      }
    } else if (
      rec.reference === 'STMT-ses-1797879958575' ||
      (rec.kwhDelivered > 50 && rec.amountGhs > 0 && rec.amountGhs / rec.kwhDelivered < 1.0)
    ) {
      const fixedKwh = Number((rec.amountGhs / 5.0).toFixed(2));
      if (rec.kwhDelivered !== fixedKwh || rec.tariffPerKwh !== 5.0) {
        rec.kwhDelivered = fixedKwh;
        rec.tariffPerKwh = 5.0;
        rec.chargerKwh = undefined;
        dirty = true;
      }
    }
    if (dirty) {
      persistRecordToCloud(rec);
      sanitizedLegacy++;
    }
    void key;
  }
  if (sanitizedLegacy > 0) {
    saveToDisk();
    console.log(`[Charging Ledger] Cleaned ${sanitizedLegacy} legacy lifetime-meter spike record(s).`);
  }

  if (existingUsers.length > 0) {
    let added = 0;
    for (const u of existingUsers) {
      for (const tx of u.transactions || []) {
        if (tx.type !== 'CHARGE_SETTLEMENT') continue;
        const stableId = `tx-${tx.reference || tx.id}`;
        if (CHARGING_RECORDS.has(stableId)) continue;
        // Skip if already recorded by sessionId/reference
        const duplicate = Array.from(CHARGING_RECORDS.values()).some(
          (r) => (tx.reference && r.reference === tx.reference) || r.id === tx.id
        );
        if (duplicate) continue;
        const rawKwh = extractTransactionKwh(tx);
        const amount = Number(tx.amount || 0);
        if ((amount <= 0 && rawKwh <= 0) || /^STMT-rejected-/i.test(tx.reference || '')) continue;
        const kwh =
          tx.reference === 'STMT-ses-1797881186727'
            ? 0
            : tx.reference === 'STMT-ses-1797879958575' || (rawKwh > 50 && amount > 0 && amount / rawKwh < 1.0)
            ? Number((amount / 5.0).toFixed(2))
            : rawKwh;
        const rec: ChargingRevenueRecord = {
          id: stableId,
          sessionId: tx.reference || tx.id,
          reference: tx.reference || tx.id,
          stationId: tx.stationName?.includes('Station 2') ? 'CL-KSI-002' : 'CL-KSI-001',
          stationName: tx.stationName?.includes('Station 2') ? 'Wilpower Station 2' : 'Wilpower Station 1',
          connectorId: 0,
          connectorLabel: 'Not recorded',
          source: 'APP_WALLET',
          driverName: u.displayName || u.phoneNumber,
          driverPhone: u.phoneNumber,
          kwhDelivered: Number(kwh.toFixed(3)),
          tariffPerKwh: kwh > 0 ? Number((amount / kwh).toFixed(2)) : 5.0,
          amountGhs: Number(amount.toFixed(2)),
          heldAmountGhs: Number(amount.toFixed(2)),
          refundedAmountGhs: 0,
          stopReason: 'Remote',
          startedAt: tx.timestamp,
          endedAt: tx.timestamp,
        };
        CHARGING_RECORDS.set(rec.id, rec);
        persistRecordToCloud(rec);
        added++;
      }
    }
    if (added > 0) {
      saveToDisk();
    }
  }
}

export function recordCompletedChargingSession(params: {
  session: ActiveTelemetrySession;
  actualCost: number;
  refundedAmount: number;
  driverName?: string;
}): ChargingRevenueRecord | null {
  const { session, actualCost, refundedAmount, driverName } = params;
  // Ignore zero-energy, zero-cost aborted handshakes
  if ((session.kwhDelivered || 0) <= 0 && actualCost <= 0) {
    return null;
  }

  const id = `chg-${session.sessionId}`;
  if (CHARGING_RECORDS.has(id)) {
    return CHARGING_RECORDS.get(id)!;
  }

  const source: ChargingRecordSource = session.isFleetSession
    ? 'FLEET'
    : session.driverPhone
    ? 'APP_WALLET'
    : 'HARDWARE_LOCAL';

  const endedAt = new Date().toISOString();
  const startedAt = session.startTime ? new Date(session.startTime).toISOString() : endedAt;
  const reference = `STMT-${session.sessionId}`;

  const rec: ChargingRevenueRecord = {
    id,
    sessionId: session.sessionId,
    transactionId: session.transactionId,
    reference,
    stationId: session.stationId || 'CL-KSI-001',
    stationName: session.stationName || (session.stationId === 'CL-KSI-002' ? 'Wilpower Station 2' : 'Wilpower Station 1'),
    connectorId: session.connectorId || 1,
    connectorLabel: session.connectorLabel || (session.connectorId === 2 ? 'Outlet B' : 'Outlet A'),
    source,
    driverName:
      driverName ||
      (source === 'HARDWARE_LOCAL'
        ? `Direct Charger (${session.idTag || 'RFID'})`
        : source === 'FLEET'
        ? `Fleet (${session.fleetVin || 'Vehicle'})`
        : session.driverPhone || 'Driver'),
    driverPhone: session.driverPhone ? normalizeGhanaPhoneNumber(session.driverPhone) : '',
    idTag: session.idTag,
    kwhDelivered: Number((session.kwhDelivered || 0).toFixed(3)),
    tariffPerKwh: Number((session.tariffPerKwh || 5.0).toFixed(2)),
    amountGhs: Number(Math.max(0, actualCost).toFixed(2)),
    heldAmountGhs: Number(Math.max(0, session.preauthHoldAmount || 0).toFixed(2)),
    refundedAmountGhs: Number(Math.max(0, refundedAmount || 0).toFixed(2)),
    stopReason: String(session.stopReason || 'Remote'),
    startedAt,
    endedAt,
  };

  CHARGING_RECORDS.set(rec.id, rec);
  saveToDisk();
  persistRecordToCloud(rec);
  return rec;
}

/** Energy for a session: the charger meter reading when we have it, otherwise what was billed. */
export function energyOf(r: ChargingRevenueRecord): number {
  return typeof r.chargerKwh === 'number' ? r.chargerKwh : r.kwhDelivered;
}

/**
 * Attach the charger's own meter reading to the matching settled session. Used when the
 * app settled first and the charger's final StopTransaction arrives afterwards.
 * Never changes what the driver was billed.
 */
export function attachChargerReading(p: {
  stationId: string;
  connectorId?: number;
  transactionId: number;
  meterStartWh: number;
  meterStopWh: number;
}): boolean {
  if (!(p.meterStopWh >= p.meterStartWh)) return false;
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  let match: ChargingRevenueRecord | undefined;
  for (const r of CHARGING_RECORDS.values()) {
    if (r.stationId !== p.stationId || r.transactionId !== p.transactionId) continue;
    if (p.connectorId !== undefined && r.connectorId !== p.connectorId) continue;
    if (new Date(r.endedAt).getTime() < cutoff) continue;
    if (!match || new Date(r.endedAt) > new Date(match.endedAt)) match = r;
  }
  if (!match) return false;
  const candidateKwh = Number(((p.meterStopWh - p.meterStartWh) / 1000).toFixed(3));
  const durSec = Math.max(
    10,
    Math.round((new Date(match.endedAt).getTime() - new Date(match.startedAt).getTime()) / 1000)
  );
  const maxPossibleKwh = Number((((160 * durSec) / 3600) * 1.25 + 0.5).toFixed(3));
  if (p.meterStartWh === 0 && candidateKwh > maxPossibleKwh) {
    return false;
  }
  match.chargerMeterStartWh = Math.round(p.meterStartWh);
  match.chargerMeterStopWh = Math.round(p.meterStopWh);
  match.chargerKwh = candidateKwh;
  saveToDisk();
  persistRecordToCloud(match);
  return true;
}

export function getAllChargingRecords(): ChargingRevenueRecord[] {
  return Array.from(CHARGING_RECORDS.values()).sort(
    (a, b) => new Date(b.endedAt).getTime() - new Date(a.endedAt).getTime()
  );
}

export type RevenuePeriod = 'today' | '7d' | '30d' | 'all';

function getPeriodStartMs(period: RevenuePeriod, nowMs: number): number {
  const now = new Date(nowMs);
  if (period === 'today') {
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  }
  if (period === '7d') {
    return nowMs - 7 * 24 * 60 * 60 * 1000;
  }
  if (period === '30d') {
    return nowMs - 30 * 24 * 60 * 60 * 1000;
  }
  return 0;
}

export interface RefundSummaryInput {
  id: string;
  timestamp: string;
  refundType: 'WALLET_REFUND' | 'PAYSTACK_REVERSAL';
  driverPhone: string;
  driverName: string;
  amountGhs: number;
  reason: string;
  sourceRecordId?: string;
  sourceSessionId?: string;
  paystackReference?: string;
  adminName?: string;
}

export function buildChargingRevenueDashboard(
  allUsers: UserProfile[],
  activeSessions: ActiveTelemetrySession[],
  period: RevenuePeriod = 'all',
  connectedStationIds: string[] = [],
  refundRecords: RefundSummaryInput[] = []
) {
  const nowMs = Date.now();
  const todayStartMs = getPeriodStartMs('today', nowMs);
  const weekStartMs = getPeriodStartMs('7d', nowMs);
  const monthStartMs = getPeriodStartMs('30d', nowMs);
  const selectedStartMs = getPeriodStartMs(period, nowMs);

  // Merge persistent charging ledger with any un-synced CHARGE_SETTLEMENT records in user profiles
  const recordsMap = new Map<string, ChargingRevenueRecord>();
  for (const r of getAllChargingRecords()) {
    recordsMap.set(r.id, r);
  }
  for (const u of allUsers) {
    for (const tx of u.transactions || []) {
      if (tx.type !== 'CHARGE_SETTLEMENT') continue;
      const already = Array.from(recordsMap.values()).some(
        (r) =>
          r.id === `tx-${tx.reference || tx.id}` ||
          (tx.reference && r.reference === tx.reference) ||
          (tx.reference && r.sessionId && tx.reference.includes(r.sessionId))
      );
      if (already) continue;
      const rawKwh = extractTransactionKwh(tx);
      const amt = Number(tx.amount || 0);
      if ((amt <= 0 && rawKwh <= 0) || /^STMT-rejected-/i.test(tx.reference || '')) continue;
      const kwh =
        tx.reference === 'STMT-ses-1797881186727'
          ? 0
          : tx.reference === 'STMT-ses-1797879958575' || (rawKwh > 50 && amt > 0 && amt / rawKwh < 1.0)
          ? Number((amt / 5.0).toFixed(2))
          : rawKwh;
      const id = `tx-${tx.reference || tx.id}`;
      recordsMap.set(id, {
        id,
        sessionId: tx.reference || tx.id,
        reference: tx.reference || tx.id,
        stationId: tx.stationName?.includes('Station 2') ? 'CL-KSI-002' : 'CL-KSI-001',
        stationName: tx.stationName?.includes('Station 2') ? 'Wilpower Station 2' : 'Wilpower Station 1',
        connectorId: 0,
        connectorLabel: 'Not recorded',
        source: 'APP_WALLET',
        driverName: u.displayName || u.phoneNumber,
        driverPhone: u.phoneNumber,
        kwhDelivered: Number(kwh.toFixed(3)),
        tariffPerKwh: kwh > 0 ? Number((amt / kwh).toFixed(2)) : 5.0,
        amountGhs: Number(amt.toFixed(2)),
        heldAmountGhs: Number(amt.toFixed(2)),
        refundedAmountGhs: 0,
        stopReason: 'Remote',
        startedAt: tx.timestamp,
        endedAt: tx.timestamp,
      });
    }
  }

  const allRecords = Array.from(recordsMap.values())
    .filter((r) => (r.amountGhs > 0 || energyOf(r) > 0) && !/^STMT-rejected-/i.test(r.reference || ''))
    .sort((a, b) => new Date(b.endedAt).getTime() - new Date(a.endedAt).getTime());

  const filterByStart = (startMs: number) =>
    startMs === 0 ? allRecords : allRecords.filter((r) => new Date(r.endedAt).getTime() >= startMs);

  const summarize = (list: ChargingRevenueRecord[]) => {
    const revenueGhs = Number(list.reduce((s, r) => s + r.amountGhs, 0).toFixed(2));
    const kwhDelivered = Number(list.reduce((s, r) => s + energyOf(r), 0).toFixed(2));
    const billedKwh = Number(list.reduce((s, r) => s + r.kwhDelivered, 0).toFixed(2));
    const sessions = list.length;
    return {
      revenueGhs,
      kwhDelivered,
      billedKwh,
      sessions,
      avgRevenueGhs: sessions > 0 ? Number((revenueGhs / sessions).toFixed(2)) : 0,
      avgKwh: sessions > 0 ? Number((kwhDelivered / sessions).toFixed(2)) : 0,
    };
  };

  const periodRecords = filterByStart(selectedStartMs);
  const allTimeSummary = summarize(allRecords);
  const periodSummary = summarize(periodRecords);
  const todaySummary = summarize(filterByStart(todayStartMs));
  const weekSummary = summarize(filterByStart(weekStartMs));
  const monthSummary = summarize(filterByStart(monthStartMs));

  // Reconciliation: Real Paystack Deposits vs Manual Admin Credits vs Admin Refunds vs Charging Revenue vs Left in Wallets
  const isAdminTopupTx = (t: { reference?: string; description?: string }) =>
    /^ADMIN-(ADJ|CREDIT)/i.test(String(t.reference || '')) ||
    /admin (balance|credit|adjustment|recovery)/i.test(String(t.description || ''));

  let totalWalletDepositsGhs = 0;
  let periodWalletDepositsGhs = 0;
  let totalPaystackDepositsGhs = 0;
  let periodPaystackDepositsGhs = 0;
  let totalAdminCreditsGhs = 0;
  let totalDepositsCount = 0;
  let totalCustomerAvailableGhs = 0;
  let totalCustomerHeldGhs = 0;
  let adminWalletRefundsGhs = 0;
  let periodAdminWalletRefundsGhs = 0;
  let paystackReversalsGhs = 0;
  let periodPaystackReversalsGhs = 0;

  const userNameMap = new Map<string, UserProfile>();
  for (const u of allUsers) {
    const key = normalizeGhanaPhoneNumber(u.phoneNumber);
    userNameMap.set(key, u);
    totalCustomerAvailableGhs += Math.max(0, Number(u.walletBalance || 0));
    totalCustomerHeldGhs += Math.max(0, Number(u.heldEscrow || 0));
    for (const tx of u.transactions || []) {
      const txMs = new Date(tx.timestamp).getTime();
      const inPeriod = selectedStartMs === 0 || txMs >= selectedStartMs;
      if (tx.type === 'TOPUP' && tx.status !== 'FAILED') {
        const amt = Number(tx.amount || 0);
        totalWalletDepositsGhs += amt;
        totalDepositsCount += 1;
        if (inPeriod) periodWalletDepositsGhs += amt;
        if (isAdminTopupTx(tx)) {
          totalAdminCreditsGhs += amt;
        } else {
          totalPaystackDepositsGhs += amt;
          if (inPeriod) periodPaystackDepositsGhs += amt;
        }
      } else if (tx.type === 'ADMIN_REFUND' && tx.status !== 'FAILED') {
        const amt = Number(tx.amount || 0);
        adminWalletRefundsGhs += amt;
        if (inPeriod) periodAdminWalletRefundsGhs += amt;
      } else if (tx.type === 'PAYSTACK_REFUND' && tx.status !== 'FAILED') {
        const amt = Number(tx.amount || 0);
        paystackReversalsGhs += amt;
        if (inPeriod) periodPaystackReversalsGhs += amt;
      }
    }
  }

  // Track refunded amount per charging record so UI can mark refunded/partial charges & prevent over-refunding
  const refundedByRecordId = new Map<string, number>();
  const refundedBySessionId = new Map<string, number>();
  for (const rf of refundRecords) {
    if (rf.refundType !== 'WALLET_REFUND') continue;
    const amt = Number(rf.amountGhs || 0);
    if (rf.sourceRecordId) {
      refundedByRecordId.set(
        rf.sourceRecordId,
        Number(((refundedByRecordId.get(rf.sourceRecordId) || 0) + amt).toFixed(2))
      );
    }
    if (rf.sourceSessionId) {
      refundedBySessionId.set(
        rf.sourceSessionId,
        Number(((refundedBySessionId.get(rf.sourceSessionId) || 0) + amt).toFixed(2))
      );
    }
  }

  const liveAccruingGhs = Number(
    activeSessions.reduce((s, ses) => s + Number(ses.accruedCost || 0), 0).toFixed(2)
  );
  const liveAccruingKwh = Number(
    activeSessions.reduce((s, ses) => s + Number(ses.kwhDelivered || 0), 0).toFixed(2)
  );

  // Station breakdown (for selected period)
  const stationAgg = new Map<
    string,
    { stationId: string; stationName: string; revenueGhs: number; kwhDelivered: number; sessions: number }
  >();
  for (const r of periodRecords) {
    const key = r.stationId || 'CL-KSI-001';
    const cur = stationAgg.get(key) || {
      stationId: key,
      stationName: r.stationName,
      revenueGhs: 0,
      kwhDelivered: 0,
      sessions: 0,
    };
    cur.revenueGhs = Number((cur.revenueGhs + r.amountGhs).toFixed(2));
    cur.kwhDelivered = Number((cur.kwhDelivered + energyOf(r)).toFixed(2));
    cur.sessions += 1;
    stationAgg.set(key, cur);
  }
  // Outlet breakdown (Outlet A and Outlet B are tracked separately)
  const outletAgg = new Map<
    string,
    {
      key: string;
      stationId: string;
      stationName: string;
      connectorId: number;
      connectorLabel: string;
      revenueGhs: number;
      billedKwh: number;
      dispensedKwh: number;
      sessions: number;
    }
  >();
  for (const r of periodRecords) {
    const key = `${r.stationId}:${r.connectorId}`;
    const cur = outletAgg.get(key) || {
      key,
      stationId: r.stationId,
      stationName: r.stationName,
      connectorId: r.connectorId,
      connectorLabel:
        r.connectorLabel || (r.connectorId === 2 ? 'Outlet B' : r.connectorId === 1 ? 'Outlet A' : 'Not recorded'),
      revenueGhs: 0,
      billedKwh: 0,
      dispensedKwh: 0,
      sessions: 0,
    };
    cur.revenueGhs = Number((cur.revenueGhs + r.amountGhs).toFixed(2));
    cur.billedKwh = Number((cur.billedKwh + r.kwhDelivered).toFixed(3));
    cur.dispensedKwh = Number((cur.dispensedKwh + energyOf(r)).toFixed(3));
    cur.sessions += 1;
    outletAgg.set(key, cur);
  }
  const byOutlet = Array.from(outletAgg.values()).sort((a, b) => a.key.localeCompare(b.key));

  const byStation = Array.from(stationAgg.values()).sort((a, b) => b.revenueGhs - a.revenueGhs);

  // Source breakdown (App Wallet vs Direct Machine / RFID vs Fleet)
  const sourceAgg = {
    APP_WALLET: { revenueGhs: 0, kwhDelivered: 0, sessions: 0 },
    HARDWARE_LOCAL: { revenueGhs: 0, kwhDelivered: 0, sessions: 0 },
    FLEET: { revenueGhs: 0, kwhDelivered: 0, sessions: 0 },
  };
  for (const r of periodRecords) {
    const bucket = sourceAgg[r.source] || sourceAgg.APP_WALLET;
    bucket.revenueGhs = Number((bucket.revenueGhs + r.amountGhs).toFixed(2));
    bucket.kwhDelivered = Number((bucket.kwhDelivered + energyOf(r)).toFixed(2));
    bucket.sessions += 1;
  }

  // Last 14 days daily revenue trend
  const dailyMap = new Map<
    string,
    { date: string; label: string; revenueGhs: number; kwhDelivered: number; sessions: number }
  >();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(nowMs - i * 24 * 60 * 60 * 1000);
    const isoDay = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' });
    dailyMap.set(isoDay, { date: isoDay, label, revenueGhs: 0, kwhDelivered: 0, sessions: 0 });
  }
  for (const r of allRecords) {
    const dayKey = new Date(r.endedAt).toISOString().slice(0, 10);
    const entry = dailyMap.get(dayKey);
    if (entry) {
      entry.revenueGhs = Number((entry.revenueGhs + r.amountGhs).toFixed(2));
      entry.kwhDelivered = Number((entry.kwhDelivered + energyOf(r)).toFixed(2));
      entry.sessions += 1;
    }
  }
  const dailyTrend = Array.from(dailyMap.values());

  // Per-driver charging spend vs wallet deposits breakdown
  const driverAgg = new Map<
    string,
    {
      driverKey: string;
      driverName: string;
      driverPhone: string;
      sessions: number;
      kwhDelivered: number;
      chargingRevenueGhs: number;
      walletDepositsGhs: number;
      walletBalanceGhs: number;
      lastChargedAt?: string;
    }
  >();

  for (const u of allUsers) {
    const key = normalizeGhanaPhoneNumber(u.phoneNumber);
    const deposits = (u.transactions || [])
      .filter((t) => t.type === 'TOPUP')
      .reduce((s, t) => s + Number(t.amount || 0), 0);
    driverAgg.set(key, {
      driverKey: key,
      driverName: u.displayName || u.phoneNumber,
      driverPhone: u.phoneNumber,
      sessions: 0,
      kwhDelivered: 0,
      chargingRevenueGhs: 0,
      walletDepositsGhs: Number(deposits.toFixed(2)),
      walletBalanceGhs: Number((u.walletBalance || 0).toFixed(2)),
    });
  }

  for (const r of periodRecords) {
    const key = r.driverPhone ? normalizeGhanaPhoneNumber(r.driverPhone) : `local:${r.idTag || 'RFID'}`;
    const existing = driverAgg.get(key) || {
      driverKey: key,
      driverName: r.driverName,
      driverPhone: r.driverPhone || 'Direct Charger',
      sessions: 0,
      kwhDelivered: 0,
      chargingRevenueGhs: 0,
      walletDepositsGhs: 0,
      walletBalanceGhs: 0,
    };
    existing.sessions += 1;
    existing.kwhDelivered = Number((existing.kwhDelivered + energyOf(r)).toFixed(2));
    existing.chargingRevenueGhs = Number((existing.chargingRevenueGhs + r.amountGhs).toFixed(2));
    if (!existing.lastChargedAt || new Date(r.endedAt) > new Date(existing.lastChargedAt)) {
      existing.lastChargedAt = r.endedAt;
    }
    driverAgg.set(key, existing);
  }

  const byDriver = Array.from(driverAgg.values())
    .filter((d) => d.chargingRevenueGhs > 0 || d.walletDepositsGhs > 0 || d.walletBalanceGhs > 0)
    .sort((a, b) => b.chargingRevenueGhs - a.chargingRevenueGhs || b.walletDepositsGhs - a.walletDepositsGhs);

  // Per-driver breakdown of EVERY cedi currently sitting in "Left in wallets" (Available + Held Now)
  // so admins can audit exact balances and immediately spot admin credits, stuck holds, or ledger anomalies.
  const activePhoneSet = new Set(
    activeSessions
      .map((s) => (s.driverPhone ? normalizeGhanaPhoneNumber(s.driverPhone) : ''))
      .filter(Boolean)
  );
  const allTimeSpentByPhone = new Map<string, number>();
  for (const r of allRecords) {
    if (!r.driverPhone) continue;
    const k = normalizeGhanaPhoneNumber(r.driverPhone);
    allTimeSpentByPhone.set(k, Number(((allTimeSpentByPhone.get(k) || 0) + Number(r.amountGhs || 0)).toFixed(2)));
  }

  const walletHolders = allUsers
    .map((u) => {
      const key = normalizeGhanaPhoneNumber(u.phoneNumber);
      const availableGhs = Number(Math.max(0, Number(u.walletBalance || 0)).toFixed(2));
      const heldEscrowGhs = Number(Math.max(0, Number(u.heldEscrow || 0)).toFixed(2));
      const totalLeftGhs = Number((availableGhs + heldEscrowGhs).toFixed(2));
      const txs = Array.isArray(u.transactions) ? u.transactions : [];
      const topups = txs.filter((t) => t.type === 'TOPUP' && t.status !== 'FAILED');
      const isAdminTx = (t: { reference?: string; description?: string }) =>
        /^ADMIN-(ADJ|CREDIT)/i.test(String(t.reference || '')) ||
        /admin (balance|credit|adjustment|recovery)/i.test(String(t.description || ''));
      const adminCreditsGhs = Number(
        topups.filter(isAdminTx).reduce((s, t) => s + Number(t.amount || 0), 0).toFixed(2)
      );
      const paystackDepositsGhs = Number(
        topups.filter((t) => !isAdminTx(t)).reduce((s, t) => s + Number(t.amount || 0), 0).toFixed(2)
      );
      const totalDepositsGhs = Number((paystackDepositsGhs + adminCreditsGhs).toFixed(2));
      const walletRefundsGhs = Number(
        txs
          .filter((t) => t.type === 'ADMIN_REFUND' && t.status !== 'FAILED')
          .reduce((s, t) => s + Number(t.amount || 0), 0)
          .toFixed(2)
      );
      const paystackReversalsUserGhs = Number(
        txs
          .filter((t) => t.type === 'PAYSTACK_REFUND' && t.status !== 'FAILED')
          .reduce((s, t) => s + Number(t.amount || 0), 0)
          .toFixed(2)
      );
      const txSpent = txs
        .filter((t) => t.type === 'CHARGE_SETTLEMENT' && !/^STMT-rejected-/i.test(t.reference || ''))
        .reduce((s, t) => s + Number(t.amount || 0), 0);
      const totalSpentGhs = Number(Math.max(txSpent, allTimeSpentByPhone.get(key) || 0).toFixed(2));
      const netExpectedRaw = totalDepositsGhs + walletRefundsGhs - totalSpentGhs - paystackReversalsUserGhs;
      const expectedBalanceGhs = Number(Math.max(0, netExpectedRaw).toFixed(2));
      const diffGhs = Number((totalLeftGhs - netExpectedRaw).toFixed(2));
      const hasStuckHold = heldEscrowGhs > 0 && !activePhoneSet.has(key);
      return {
        driverPhone: u.phoneNumber,
        driverName: u.displayName || u.phoneNumber,
        availableGhs,
        heldEscrowGhs,
        totalLeftGhs,
        paystackDepositsGhs,
        adminCreditsGhs,
        walletRefundsGhs,
        paystackReversalsGhs: paystackReversalsUserGhs,
        totalDepositsGhs,
        totalSpentGhs,
        expectedBalanceGhs,
        diffGhs,
        hasStuckHold,
        isChargingNow: activePhoneSet.has(key),
        lastUpdatedAt: u.updatedAt || u.createdAt,
      };
    })
    .filter((h) => h.totalLeftGhs > 0)
    .sort((a, b) => b.totalLeftGhs - a.totalLeftGhs);

  // Full Money Flow & Audit Trail: tracks where EVERY cedi moved (Paystack -> Wallet -> Active Hold -> Charging Revenue / Refund)
  let totalRefundedToWalletsGhs = 0;
  const moneyTrail: Array<{
    id: string;
    timestamp: string;
    driverName: string;
    driverPhone: string;
    eventType: 'DEPOSIT' | 'ESCROW_HOLD' | 'CHARGING_PAID' | 'REFUND_RETURNED';
    direction: 'IN' | 'OUT' | 'HOLD' | 'REFUND';
    routeLabel: string;
    amountGhs: number;
    reference: string;
    detail: string;
  }> = [];

  for (const u of allUsers) {
    const name = u.displayName || u.phoneNumber;
    for (const tx of u.transactions || []) {
      const amt = Number(tx.amount || 0);
      if (tx.type === 'TOPUP') {
        const isAdminCr = isAdminTopupTx(tx);
        moneyTrail.push({
          id: tx.id,
          timestamp: tx.timestamp,
          driverName: name,
          driverPhone: u.phoneNumber,
          eventType: 'DEPOSIT',
          direction: 'IN',
          routeLabel: isAdminCr ? 'Admin Credit -> Driver Wallet' : 'Paystack -> Driver Wallet',
          amountGhs: Number(amt.toFixed(2)),
          reference: tx.reference,
          detail: tx.description || (isAdminCr ? 'Admin wallet credit' : 'Wallet deposit'),
        });
      } else if (tx.type === 'ADMIN_REFUND') {
        totalRefundedToWalletsGhs += amt;
        moneyTrail.push({
          id: tx.id,
          timestamp: tx.timestamp,
          driverName: name,
          driverPhone: u.phoneNumber,
          eventType: 'REFUND_RETURNED',
          direction: 'REFUND',
          routeLabel: 'Admin Refund -> Driver Wallet',
          amountGhs: Number(amt.toFixed(2)),
          reference: tx.reference,
          detail: tx.description || 'Admin wallet refund',
        });
      } else if (tx.type === 'PAYSTACK_REFUND') {
        moneyTrail.push({
          id: tx.id,
          timestamp: tx.timestamp,
          driverName: name,
          driverPhone: u.phoneNumber,
          eventType: 'REFUND_RETURNED',
          direction: 'REFUND',
          routeLabel: 'Driver Wallet -> Paystack MoMo / Card',
          amountGhs: Number(amt.toFixed(2)),
          reference: tx.reference,
          detail: tx.description || 'Refunded to MoMo / Card via Paystack',
        });
      } else if (tx.type === 'PREAUTH_HOLD') {
        moneyTrail.push({
          id: tx.id,
          timestamp: tx.timestamp,
          driverName: name,
          driverPhone: u.phoneNumber,
          eventType: 'ESCROW_HOLD',
          direction: 'HOLD',
          routeLabel: 'Driver Wallet -> Reserved for Charge',
          amountGhs: Number(amt.toFixed(2)),
          reference: tx.reference,
          detail: tx.description || 'Reserved for charging session',
        });
      } else if (tx.type === 'CHARGE_SETTLEMENT') {
        if (amt <= 0 && /^STMT-rejected-/i.test(tx.reference || '')) continue;
        moneyTrail.push({
          id: tx.id,
          timestamp: tx.timestamp,
          driverName: name,
          driverPhone: u.phoneNumber,
          eventType: 'CHARGING_PAID',
          direction: 'OUT',
          routeLabel: 'Reserved Hold -> Wilpower Charging Revenue',
          amountGhs: Number(amt.toFixed(2)),
          reference: tx.reference,
          detail: tx.description || 'Paid for EV charging',
        });
      } else if (tx.type === 'PREAUTH_RELEASE' || tx.type === 'REFUND') {
        let netRefund = amt;
        // Legacy PREAUTH_RELEASE logged the full pre-auth hold before deducting settlement; compute true unused refund
        if (tx.type === 'PREAUTH_RELEASE' && /Release of GH/i.test(tx.description || '')) {
          const relMs = new Date(tx.timestamp).getTime();
          const pairedSettle = (u.transactions || []).find(
            (other) =>
              other.type === 'CHARGE_SETTLEMENT' &&
              Math.abs(new Date(other.timestamp).getTime() - relMs) <= 5000
          );
          if (pairedSettle) {
            netRefund = Math.max(0, Number((amt - Number(pairedSettle.amount || 0)).toFixed(2)));
          }
        }
        if (netRefund > 0) {
          totalRefundedToWalletsGhs += netRefund;
          moneyTrail.push({
            id: tx.id,
            timestamp: tx.timestamp,
            driverName: name,
            driverPhone: u.phoneNumber,
            eventType: 'REFUND_RETURNED',
            direction: 'REFUND',
            routeLabel: 'Unused Hold -> Returned to Driver Wallet',
            amountGhs: Number(netRefund.toFixed(2)),
            reference: tx.reference,
            detail:
              tx.type === 'PREAUTH_RELEASE' && /Release of GH/i.test(tx.description || '')
                ? `Unused hold returned: GH₵ ${netRefund.toFixed(2)}`
                : tx.description || 'Unused balance returned',
          });
        }
      }
    }
  }

  moneyTrail.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const connectedSet = new Set(connectedStationIds);
  const activeEscrowSessions = activeSessions.map((ses) => {
    const matchedUser = ses.driverPhone ? userNameMap.get(normalizeGhanaPhoneNumber(ses.driverPhone)) : undefined;
    return {
      sessionId: ses.sessionId,
      stationId: ses.stationId,
      stationName: ses.stationName || (ses.stationId === 'CL-KSI-002' ? 'Wilpower Station 2' : 'Wilpower Station 1'),
      connectorId: ses.connectorId,
      connectorLabel: ses.connectorLabel || (ses.connectorId === 2 ? 'Outlet B' : 'Outlet A'),
      driverName: matchedUser?.displayName || ses.driverPhone || `Direct (${ses.idTag || 'RFID'})`,
      driverPhone: ses.driverPhone || '',
      kwhDelivered: Number((ses.kwhDelivered || 0).toFixed(3)),
      targetKwh: ses.targetKwh,
      accruedCost: Number((ses.accruedCost || 0).toFixed(2)),
      preauthHoldAmount: Number((ses.preauthHoldAmount || 0).toFixed(2)),
      elapsedSeconds: ses.elapsedSeconds || 0,
      isMachineConnected: connectedSet.has(ses.stationId),
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    period,
    summary: periodSummary,
    windows: {
      today: todaySummary,
      last7Days: weekSummary,
      last30Days: monthSummary,
      allTime: allTimeSummary,
    },
    reconciliation: {
      totalChargingRevenueGhs: allTimeSummary.revenueGhs,
      periodChargingRevenueGhs: periodSummary.revenueGhs,
      netChargingRevenueGhs: Number(Math.max(0, allTimeSummary.revenueGhs - adminWalletRefundsGhs).toFixed(2)),
      periodNetChargingRevenueGhs: Number(
        Math.max(0, periodSummary.revenueGhs - periodAdminWalletRefundsGhs).toFixed(2)
      ),
      adminWalletRefundsGhs: Number(adminWalletRefundsGhs.toFixed(2)),
      periodAdminWalletRefundsGhs: Number(periodAdminWalletRefundsGhs.toFixed(2)),
      paystackReversalsGhs: Number(paystackReversalsGhs.toFixed(2)),
      periodPaystackReversalsGhs: Number(periodPaystackReversalsGhs.toFixed(2)),
      totalPaystackDepositsGhs: Number(totalPaystackDepositsGhs.toFixed(2)),
      periodPaystackDepositsGhs: Number(periodPaystackDepositsGhs.toFixed(2)),
      totalAdminCreditsGhs: Number(totalAdminCreditsGhs.toFixed(2)),
      totalWalletDepositsGhs: Number(totalWalletDepositsGhs.toFixed(2)),
      periodWalletDepositsGhs: Number(periodWalletDepositsGhs.toFixed(2)),
      totalDepositsCount,
      unspentCustomerBalancesGhs: Number((totalCustomerAvailableGhs + totalCustomerHeldGhs).toFixed(2)),
      customerAvailableGhs: Number(totalCustomerAvailableGhs.toFixed(2)),
      customerHeldEscrowGhs: Number(totalCustomerHeldGhs.toFixed(2)),
      totalRefundedToWalletsGhs: Number(totalRefundedToWalletsGhs.toFixed(2)),
      liveAccruingGhs,
      liveAccruingKwh,
      activeSessionsCount: activeSessions.length,
    },
    activeEscrowSessions,
    moneyTrail: moneyTrail.slice(0, 150),
    byStation,
    byOutlet,
    bySource: sourceAgg,
    dailyTrend,
    byDriver,
    walletHolders,
    records: periodRecords.slice(0, 200).map((r) => ({
      ...r,
      adminRefundedGhs: Number(
        Math.max(
          refundedByRecordId.get(r.id) || 0,
          r.sessionId ? refundedBySessionId.get(r.sessionId) || 0 : 0
        ).toFixed(2)
      ),
    })),
  };
}

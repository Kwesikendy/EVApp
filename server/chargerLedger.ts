import fs from 'fs';
import os from 'os';
import path from 'path';
import { getLedgerSqlPools } from './chargingLedger';

/**
 * Charger-reported transaction ledger.
 *
 * Records what the physical charger itself says happened (OCPP StartTransaction /
 * StopTransaction meter readings), independent of what the app billed. This is the
 * verifiable source used to reconcile energy, to split energy per outlet, and to hold
 * any imported historical records. Nothing in here ever touches wallets, escrow or SMS.
 */

export type ChargerTxSource = 'LIVE_OCPP' | 'OFFLINE_REPLAY' | 'IMPORT';

export interface ChargerTransaction {
  id: string;
  stationId: string;
  connectorId: number;
  transactionId?: number;
  idTag?: string;
  startedAt: string;
  stoppedAt?: string;
  meterStartWh: number;
  meterStopWh?: number;
  energyKwh?: number;
  durationSeconds?: number;
  status: 'IN_PROGRESS' | 'COMPLETED';
  stopReason?: string;
  source: ChargerTxSource;
  originalSource?: string;
  importBatchId?: string;
  importedAt?: string;
  recordedAt: string;
}

export interface ChargerImportBatch {
  id: string;
  createdAt: string;
  label: string;
  originalSource: string;
  inserted: number;
  skipped: number;
  rejected: number;
  rolledBackAt?: string;
}

export interface ChargerImportRowResult {
  index: number;
  outcome: 'inserted' | 'skipped_duplicate' | 'rejected';
  reason?: string;
  id?: string;
}

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'xcharge-data')
  : process.cwd().includes('hbuilds')
  ? path.join(os.homedir(), '.wilpower-data')
  : path.join(process.cwd(), 'data');
const TX_FILE = path.join(DATA_DIR, 'charger-transactions.json');
const BATCH_FILE = path.join(DATA_DIR, 'charger-import-batches.json');
const AUDIT_FILE = path.join(DATA_DIR, 'charger-import-audit.log');

const TRANSACTIONS = new Map<string, ChargerTransaction>();
const BATCHES = new Map<string, ChargerImportBatch>();

function readJsonArray<T>(file: string): T[] {
  try {
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('[Charger Ledger] Disk load warning:', (err as any)?.message || err);
    return [];
  }
}

function writeJson(file: string, value: unknown): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf-8');
    fs.renameSync(tmp, file);
  } catch (err) {
    console.warn('[Charger Ledger] Disk save warning:', (err as any)?.message || err);
  }
}

function saveAll(): void {
  writeJson(TX_FILE, Array.from(TRANSACTIONS.values()));
  writeJson(BATCH_FILE, Array.from(BATCHES.values()));
}

function auditLog(line: string): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(AUDIT_FILE, `${new Date().toISOString()} ${line}\n`, 'utf-8');
  } catch {}
}

for (const t of readJsonArray<ChargerTransaction>(TX_FILE)) {
  if (t?.id) TRANSACTIONS.set(t.id, t);
}
for (const b of readJsonArray<ChargerImportBatch>(BATCH_FILE)) {
  if (b?.id) BATCHES.set(b.id, b);
}

// ---------- Cloud persistence (same database the rest of the platform uses) ----------

function persistToCloud(kind: 'tx' | 'batch', id: string, data: unknown, deleted = false): void {
  const { mysql, pg } = getLedgerSqlPools();
  const table = kind === 'tx' ? 'wilpower_charger_transactions' : 'wilpower_charger_import_batches';
  if (mysql) {
    const q = deleted
      ? mysql.query(`DELETE FROM ${table} WHERE id = ?`, [id])
      : mysql.query(
          `INSERT INTO ${table} (id, data) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = CURRENT_TIMESTAMP`,
          [id, JSON.stringify(data)]
        );
    void q.catch((err: any) => console.error('[Charger Ledger] MySQL write failed:', err?.message || err));
    return;
  }
  if (pg) {
    const q = deleted
      ? pg.query(`DELETE FROM ${table} WHERE id = $1`, [id])
      : pg.query(
          `INSERT INTO ${table} (id, data, updated_at) VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
          [id, JSON.stringify(data)]
        );
    void q.catch((err: any) => console.error('[Charger Ledger] Postgres write failed:', err?.message || err));
  }
}

export async function initChargerLedgerStore(): Promise<void> {
  const { mysql, pg } = getLedgerSqlPools();
  try {
    if (mysql) {
      for (const table of ['wilpower_charger_transactions', 'wilpower_charger_import_batches']) {
        await mysql.query(`
          CREATE TABLE IF NOT EXISTS ${table} (
            id VARCHAR(190) PRIMARY KEY,
            data LONGTEXT NOT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `);
      }
      const [txRows] = (await mysql.query('SELECT id, data FROM wilpower_charger_transactions')) as any;
      for (const row of txRows || []) {
        const rec = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        if (rec?.id) TRANSACTIONS.set(rec.id, rec);
      }
      const [bRows] = (await mysql.query('SELECT id, data FROM wilpower_charger_import_batches')) as any;
      for (const row of bRows || []) {
        const rec = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        if (rec?.id) BATCHES.set(rec.id, rec);
      }
    } else if (pg) {
      for (const table of ['wilpower_charger_transactions', 'wilpower_charger_import_batches']) {
        await pg.query(`
          CREATE TABLE IF NOT EXISTS ${table} (
            id TEXT PRIMARY KEY,
            data JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
      }
      const tx = await pg.query('SELECT id, data FROM wilpower_charger_transactions');
      for (const row of tx.rows) if (row.data?.id) TRANSACTIONS.set(row.data.id, row.data);
      const b = await pg.query('SELECT id, data FROM wilpower_charger_import_batches');
      for (const row of b.rows) if (row.data?.id) BATCHES.set(row.data.id, row.data);
    }
    console.log(`[Charger Ledger] Loaded ${TRANSACTIONS.size} charger transaction records.`);
  } catch (err: any) {
    console.warn('[Charger Ledger] Cloud init failed (using disk copy):', err?.message || err);
  }
}

// ---------- Helpers ----------

export function connectorLabel(connectorId: number): string {
  if (connectorId === 1) return 'Outlet A';
  if (connectorId === 2) return 'Outlet B';
  return connectorId > 0 ? `Outlet ${connectorId}` : 'Not recorded';
}

function round3(n: number): number {
  return Number(n.toFixed(3));
}

function finalizeDerived(t: ChargerTransaction): void {
  if (t.meterStopWh !== undefined && t.meterStopWh >= t.meterStartWh) {
    t.energyKwh = round3((t.meterStopWh - t.meterStartWh) / 1000);
  }
  if (t.stoppedAt) {
    const s = Date.parse(t.startedAt);
    const e = Date.parse(t.stoppedAt);
    if (Number.isFinite(s) && Number.isFinite(e) && e >= s) {
      t.durationSeconds = Math.round((e - s) / 1000);
    }
  }
}

/** Natural key used to detect duplicates when a transaction id is missing or not trustworthy. */
function naturalKey(t: Pick<ChargerTransaction, 'stationId' | 'connectorId' | 'startedAt' | 'meterStartWh'>): string {
  const ts = Date.parse(t.startedAt);
  const bucket = Number.isFinite(ts) ? Math.floor(ts / 1000) : t.startedAt;
  return `${t.stationId}|${t.connectorId}|${bucket}|${Math.round(t.meterStartWh)}`;
}

function findDuplicate(candidate: Pick<ChargerTransaction, 'stationId' | 'connectorId' | 'startedAt' | 'meterStartWh'>) {
  const key = naturalKey(candidate);
  for (const t of TRANSACTIONS.values()) {
    if (naturalKey(t) === key) return t;
  }
  return undefined;
}

// ---------- Live capture from the OCPP engine ----------

export function recordChargerStart(p: {
  stationId: string;
  connectorId: number;
  transactionId: number;
  idTag?: string;
  meterStartWh: number;
  startedAt?: string;
  replay: boolean;
}): ChargerTransaction {
  const startedAt = p.startedAt && Number.isFinite(Date.parse(p.startedAt)) ? new Date(p.startedAt).toISOString() : new Date().toISOString();
  const candidate = { stationId: p.stationId, connectorId: p.connectorId, startedAt, meterStartWh: p.meterStartWh };
  const existing = findDuplicate(candidate);
  if (existing) return existing;

  const t: ChargerTransaction = {
    id: `ctx-${p.stationId}-${p.connectorId}-${p.transactionId}-${Date.parse(startedAt)}`,
    stationId: p.stationId,
    connectorId: p.connectorId,
    transactionId: p.transactionId,
    idTag: p.idTag,
    startedAt,
    meterStartWh: Math.round(p.meterStartWh),
    status: 'IN_PROGRESS',
    source: p.replay ? 'OFFLINE_REPLAY' : 'LIVE_OCPP',
    recordedAt: new Date().toISOString(),
  };
  TRANSACTIONS.set(t.id, t);
  saveAll();
  persistToCloud('tx', t.id, t);
  return t;
}

function findOpenByTransaction(stationId: string, transactionId: number, connectorId?: number): ChargerTransaction | undefined {
  let best: ChargerTransaction | undefined;
  for (const t of TRANSACTIONS.values()) {
    if (t.stationId !== stationId || t.transactionId !== transactionId || t.status !== 'IN_PROGRESS') continue;
    if (connectorId !== undefined && t.connectorId !== connectorId) continue;
    if (!best || Date.parse(t.startedAt) > Date.parse(best.startedAt)) best = t;
  }
  return best;
}

/**
 * Some firmwares send meterStart = 0 in StartTransaction while MeterValues carry the lifetime
 * register. When that happens, take the first lifetime reading as the true start meter.
 */
export function anchorChargerStartMeter(p: {
  stationId: string;
  connectorId?: number;
  transactionId?: number;
  lifetimeWh: number;
}): void {
  if (p.transactionId === undefined) return;
  const open = findOpenByTransaction(p.stationId, p.transactionId, p.connectorId);
  if (!open || open.meterStartWh !== 0 || p.lifetimeWh <= 5000) return;
  open.meterStartWh = Math.round(p.lifetimeWh);
  saveAll();
  persistToCloud('tx', open.id, open);
}

export function recordChargerStop(p: {
  stationId: string;
  connectorId?: number;
  transactionId: number;
  meterStopWh: number;
  stoppedAt?: string;
  reason?: string;
}): ChargerTransaction | null {
  const open = findOpenByTransaction(p.stationId, p.transactionId, p.connectorId);
  if (!open) return null;
  open.meterStopWh = Math.round(p.meterStopWh);
  open.stoppedAt = p.stoppedAt && Number.isFinite(Date.parse(p.stoppedAt)) ? new Date(p.stoppedAt).toISOString() : new Date().toISOString();
  open.stopReason = p.reason || 'Local';
  open.status = 'COMPLETED';
  finalizeDerived(open);
  saveAll();
  persistToCloud('tx', open.id, open);
  return open;
}

export function getHighestRecordedTransactionId(): number {
  let max = 0;
  for (const t of TRANSACTIONS.values()) {
    if (t.source !== 'IMPORT' && t.transactionId && t.transactionId > max) max = t.transactionId;
  }
  return max;
}

// ---------- Historical import (display only, never billed) ----------

function parseTimestamp(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  const ms = typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(String(v));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function toWh(v: unknown, unit: string | undefined, fieldName: string): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  const u = (unit || '').toLowerCase();
  if (u === 'kwh') return Math.round(n * 1000);
  if (u === 'wh') return Math.round(n);
  // Unit not declared: refuse to guess.
  void fieldName;
  return null;
}

function resolveConnector(raw: any): number | null {
  const v = raw.connectorId ?? raw.connector ?? raw.gun ?? raw.outlet;
  if (v === undefined || v === null) return null;
  const s = String(v).trim().toUpperCase();
  if (s === 'A' || s === 'OUTLET A' || s === 'GUN A') return 1;
  if (s === 'B' || s === 'OUTLET B' || s === 'GUN B') return 2;
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export interface ChargerImportInput {
  rows: any[];
  originalSource: string;
  label?: string;
  stationId: string;
  /** Unit of every meter column in this file: 'kWh' or 'Wh'. Must be declared by the operator. */
  meterUnit: 'kWh' | 'Wh';
  dryRun: boolean;
}

export function importHistoricalChargerRecords(input: ChargerImportInput) {
  const results: ChargerImportRowResult[] = [];
  const batchId = `imp-${Date.now().toString(36)}`;
  const now = new Date().toISOString();
  const pending: ChargerTransaction[] = [];
  const seenInFile = new Set<string>();

  input.rows.forEach((raw, index) => {
    const connectorId = resolveConnector(raw || {});
    const startedAt = parseTimestamp(raw?.startedAt ?? raw?.startTime ?? raw?.start);
    const stoppedAt = parseTimestamp(raw?.stoppedAt ?? raw?.endTime ?? raw?.stopTime ?? raw?.end);
    const meterStartWh = toWh(raw?.meterStart ?? raw?.startMeter, input.meterUnit, 'meterStart');
    const meterStopWh = toWh(raw?.meterStop ?? raw?.endMeter ?? raw?.stopMeter, input.meterUnit, 'meterStop');
    const txIdRaw = raw?.transactionId ?? raw?.orderId ?? raw?.serial;
    const transactionId = Number.isFinite(Number(txIdRaw)) && txIdRaw !== '' && txIdRaw !== null && txIdRaw !== undefined ? Number(txIdRaw) : undefined;

    const problems: string[] = [];
    if (connectorId === null) problems.push('connector not identifiable');
    if (!startedAt) problems.push('start time missing or invalid');
    if (meterStartWh === null) problems.push('start meter missing or invalid');
    if (stoppedAt && startedAt && Date.parse(stoppedAt) < Date.parse(startedAt)) problems.push('stop time is before start time');
    if (meterStopWh !== null && meterStartWh !== null && meterStopWh < meterStartWh) problems.push('stop meter is below start meter');
    if (problems.length) {
      results.push({ index, outcome: 'rejected', reason: problems.join('; ') });
      return;
    }

    const base = { stationId: input.stationId, connectorId: connectorId as number, startedAt: startedAt as string, meterStartWh: meterStartWh as number };
    const key = naturalKey(base);
    if (seenInFile.has(key) || findDuplicate(base)) {
      results.push({ index, outcome: 'skipped_duplicate', reason: 'same station, outlet, start time and start meter already recorded' });
      return;
    }
    seenInFile.add(key);

    const tx: ChargerTransaction = {
      id: `${batchId}-${index}`,
      stationId: input.stationId,
      connectorId: connectorId as number,
      transactionId,
      idTag: raw?.idTag ? String(raw.idTag).slice(0, 40) : undefined,
      startedAt: startedAt as string,
      stoppedAt: stoppedAt || undefined,
      meterStartWh: meterStartWh as number,
      meterStopWh: meterStopWh ?? undefined,
      status: stoppedAt && meterStopWh !== null ? 'COMPLETED' : 'IN_PROGRESS',
      stopReason: raw?.stopReason ? String(raw.stopReason).slice(0, 40) : undefined,
      source: 'IMPORT',
      originalSource: input.originalSource,
      importBatchId: batchId,
      importedAt: now,
      recordedAt: now,
    };
    finalizeDerived(tx);
    // Imported rows missing a stop are kept as incomplete history, never closed by guesswork.
    if (!(stoppedAt && meterStopWh !== null)) tx.status = 'IN_PROGRESS';
    pending.push(tx);
    results.push({ index, outcome: 'inserted', id: tx.id });
  });

  const summary = {
    batchId: input.dryRun ? null : batchId,
    dryRun: input.dryRun,
    total: input.rows.length,
    inserted: results.filter((r) => r.outcome === 'inserted').length,
    skipped: results.filter((r) => r.outcome === 'skipped_duplicate').length,
    rejected: results.filter((r) => r.outcome === 'rejected').length,
    results,
  };

  if (!input.dryRun && pending.length > 0) {
    for (const tx of pending) {
      TRANSACTIONS.set(tx.id, tx);
      persistToCloud('tx', tx.id, tx);
    }
    const batch: ChargerImportBatch = {
      id: batchId,
      createdAt: now,
      label: (input.label || 'Historical import').slice(0, 80),
      originalSource: input.originalSource,
      inserted: summary.inserted,
      skipped: summary.skipped,
      rejected: summary.rejected,
    };
    BATCHES.set(batchId, batch);
    persistToCloud('batch', batchId, batch);
    saveAll();
  }
  if (!input.dryRun) {
    auditLog(
      `import batch=${batchId} source="${input.originalSource}" inserted=${summary.inserted} skipped=${summary.skipped} rejected=${summary.rejected}`
    );
    for (const r of results) {
      if (r.outcome !== 'inserted') auditLog(`  row ${r.index} ${r.outcome}: ${r.reason || ''}`);
    }
  }
  return summary;
}

export function rollbackImportBatch(batchId: string): { removed: number } | null {
  const batch = BATCHES.get(batchId);
  if (!batch || batch.rolledBackAt) return null;
  let removed = 0;
  for (const [id, t] of Array.from(TRANSACTIONS.entries())) {
    if (t.importBatchId === batchId && t.source === 'IMPORT') {
      TRANSACTIONS.delete(id);
      persistToCloud('tx', id, null, true);
      removed++;
    }
  }
  batch.rolledBackAt = new Date().toISOString();
  persistToCloud('batch', batch.id, batch);
  saveAll();
  auditLog(`rollback batch=${batchId} removed=${removed}`);
  return { removed };
}

// ---------- Reporting ----------

export function listChargerTransactions(limit = 200): ChargerTransaction[] {
  return Array.from(TRANSACTIONS.values())
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .slice(0, limit);
}

export function listImportBatches(): ChargerImportBatch[] {
  return Array.from(BATCHES.values()).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export interface OutletMeterSummary {
  key: string;
  stationId: string;
  connectorId: number;
  label: string;
  liveSessions: number;
  liveKwh: number;
  importedSessions: number;
  importedKwh: number;
  openSessions: number;
  firstMeterStartKwh: number | null;
  latestMeterKwh: number | null;
  /** Energy the meter advanced between consecutive records that no record explains. */
  unexplainedKwh: number;
  gaps: Array<{ afterAt: string; beforeAt: string; kwh: number }>;
}

export function buildOutletMeterSummary(): OutletMeterSummary[] {
  const groups = new Map<string, ChargerTransaction[]>();
  for (const t of TRANSACTIONS.values()) {
    const key = `${t.stationId}:${t.connectorId}`;
    const list = groups.get(key) || [];
    list.push(t);
    groups.set(key, list);
  }
  const out: OutletMeterSummary[] = [];
  for (const [key, list] of groups) {
    const sorted = [...list].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
    const live = sorted.filter((t) => t.source !== 'IMPORT');
    const imported = sorted.filter((t) => t.source === 'IMPORT');
    const gaps: OutletMeterSummary['gaps'] = [];
    let unexplained = 0;
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      if (prev.meterStopWh === undefined) continue;
      const diff = cur.meterStartWh - prev.meterStopWh;
      // Tolerance of 10 Wh for meter rounding between sessions.
      if (diff > 10) {
        gaps.push({ afterAt: prev.stoppedAt || prev.startedAt, beforeAt: cur.startedAt, kwh: round3(diff / 1000) });
        unexplained += diff;
      }
    }
    const completedWithEnergy = (t: ChargerTransaction) => t.energyKwh !== undefined;
    const last = sorted[sorted.length - 1];
    out.push({
      key,
      stationId: sorted[0].stationId,
      connectorId: sorted[0].connectorId,
      label: connectorLabel(sorted[0].connectorId),
      liveSessions: live.filter(completedWithEnergy).length,
      liveKwh: round3(live.reduce((s, t) => s + (t.energyKwh || 0), 0)),
      importedSessions: imported.filter(completedWithEnergy).length,
      importedKwh: round3(imported.reduce((s, t) => s + (t.energyKwh || 0), 0)),
      openSessions: sorted.filter((t) => t.status === 'IN_PROGRESS' && t.source !== 'IMPORT').length,
      firstMeterStartKwh: round3(sorted[0].meterStartWh / 1000),
      latestMeterKwh: round3(((last.meterStopWh ?? last.meterStartWh) as number) / 1000),
      unexplainedKwh: round3(unexplained / 1000),
      gaps: gaps.slice(-10),
    });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

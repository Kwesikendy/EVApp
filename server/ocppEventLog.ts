import fs from 'fs';
import os from 'os';
import path from 'path';
import type { OcppMessage } from '../src/types';
import { getLedgerSqlPools } from './chargingLedger';

/**
 * Persistent OCPP message & WebSocket disconnect log (last 500 events).
 * Stored in Hostinger MySQL / Postgres (`wilpower_ocpp_events`) + atomic disk fallback
 * so OCPP frames and exact WebSocket disconnect reasons survive Render restarts.
 */

export interface PersistentOcppEvent {
  id: string;
  timestamp: string;
  chargeBoxId: string;
  direction: 'INCOMING' | 'OUTGOING' | 'SYSTEM';
  action: string;
  messageTypeId?: 2 | 3 | 4;
  uniqueId?: string;
  payload: Record<string, any>;
}

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'xcharge-data')
  : process.cwd().includes('hbuilds')
  ? path.join(os.homedir(), '.wilpower-data')
  : path.join(process.cwd(), 'data');
const EVENTS_FILE = path.join(DATA_DIR, 'ocpp-events.json');
const MAX_EVENTS = 200;

let EVENTS: PersistentOcppEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function readDisk(): PersistentOcppEvent[] {
  try {
    if (!fs.existsSync(EVENTS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(EVENTS_FILE, 'utf-8'));
    return Array.isArray(parsed) ? parsed.slice(0, MAX_EVENTS) : [];
  } catch {
    return [];
  }
}

function writeDiskAsync(): void {
  const snapshot = JSON.stringify(EVENTS.slice(0, MAX_EVENTS));
  const tmp = `${EVENTS_FILE}.tmp`;
  void fs.promises
    .mkdir(DATA_DIR, { recursive: true })
    .then(() => fs.promises.writeFile(tmp, snapshot, 'utf-8'))
    .then(() => fs.promises.rename(tmp, EVENTS_FILE))
    .catch(() => {});
}

function flushToCloud(): void {
  writeDiskAsync();
  const { mysql, pg } = getLedgerSqlPools();
  const payload = JSON.stringify(EVENTS.slice(0, MAX_EVENTS));
  if (mysql) {
    void mysql
      .query(
        `INSERT INTO wilpower_ocpp_events (id, data)
         VALUES ('latest', ?)
         ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = CURRENT_TIMESTAMP`,
        [payload]
      )
      .catch(() => {});
  } else if (pg) {
    void pg
      .query(
        `INSERT INTO wilpower_ocpp_events (id, data, updated_at)
         VALUES ('latest', $1::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [payload]
      )
      .catch(() => {});
  }
}

function scheduleFlush(immediate = false): void {
  if (immediate) {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    flushToCloud();
    return;
  }
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushToCloud();
  }, 10000);
}

EVENTS = readDisk();

export async function initOcppEventLogStore(): Promise<PersistentOcppEvent[]> {
  const { mysql, pg } = getLedgerSqlPools();
  try {
    if (mysql) {
      await mysql.query(`
        CREATE TABLE IF NOT EXISTS wilpower_ocpp_events (
          id VARCHAR(64) PRIMARY KEY,
          data LONGTEXT NOT NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
      const [rows] = (await mysql.query("SELECT data FROM wilpower_ocpp_events WHERE id = 'latest'")) as any;
      const raw = rows?.[0]?.data;
      if (raw) {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (Array.isArray(parsed) && parsed.length > 0) {
          EVENTS = parsed.slice(0, MAX_EVENTS);
        }
      }
    } else if (pg) {
      await pg.query(`
        CREATE TABLE IF NOT EXISTS wilpower_ocpp_events (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      const res = await pg.query("SELECT data FROM wilpower_ocpp_events WHERE id = 'latest'");
      const parsed = res.rows?.[0]?.data;
      if (Array.isArray(parsed) && parsed.length > 0) {
        EVENTS = parsed.slice(0, MAX_EVENTS);
      }
    }
    console.log(`[OCPP Event Log] Loaded ${EVENTS.length} persisted OCPP & connection events.`);
  } catch (err: any) {
    console.warn('[OCPP Event Log] Cloud init warning:', err?.message || err);
  }
  return EVENTS;
}

export function appendPersistentOcppEvent(
  event: PersistentOcppEvent,
  immediate = false
): void {
  // Keep high-frequency MeterValues & Heartbeat telemetry in memory only (OCPP_LOGS) so
  // long charging sessions never flood MySQL or stall the Node event loop with ~800 KB writes.
  // Persist ALL lifecycle, disconnect, transaction, command, status, and fault events permanently!
  if (event.action === 'Heartbeat' || event.action === 'MeterValues') return;

  EVENTS.unshift(event);
  if (EVENTS.length > MAX_EVENTS) {
    EVENTS.length = MAX_EVENTS;
  }
  scheduleFlush(immediate);
}

export function getPersistentOcppEvents(limit = 150): PersistentOcppEvent[] {
  return EVENTS.slice(0, limit);
}

export function toOcppMessages(limit = 80): OcppMessage[] {
  return EVENTS.slice(0, limit).map((e) => ({
    id: e.id,
    timestamp: e.timestamp,
    chargeBoxId: e.chargeBoxId,
    direction: e.direction === 'OUTGOING' ? 'OUTGOING' : 'INCOMING',
    action: e.action as any,
    messageTypeId: e.messageTypeId ?? 2,
    uniqueId: e.uniqueId,
    payload: e.payload,
  }));
}

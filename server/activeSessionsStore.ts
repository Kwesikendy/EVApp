import fs from 'fs';
import os from 'os';
import path from 'path';
import type { ActiveTelemetrySession } from '../src/types';
import { getLedgerSqlPools } from './chargingLedger';

/**
 * Persists live ACTIVE_SESSIONS to Hostinger MySQL / Postgres + atomic disk fallback
 * so a server restart or Render redeploy NEVER wipes an ongoing charging session
 * or hides the driver's Stop Charging button.
 */

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'xcharge-data')
  : process.cwd().includes('hbuilds')
  ? path.join(os.homedir(), '.wilpower-data')
  : path.join(process.cwd(), 'data');
const ACTIVE_FILE = path.join(DATA_DIR, 'active-sessions.json');

// Ignore stale sessions older than 8 hours on boot
const MAX_SESSION_AGE_MS = 8 * 60 * 60 * 1000;

let lastCloudSyncAt = new Map<string, number>();

function writeDiskSnapshot(sessions: ActiveTelemetrySession[]): void {
  const payload = JSON.stringify(sessions);
  const tmp = `${ACTIVE_FILE}.tmp`;
  void fs.promises
    .mkdir(DATA_DIR, { recursive: true })
    .then(() => fs.promises.writeFile(tmp, payload, 'utf-8'))
    .then(() => fs.promises.rename(tmp, ACTIVE_FILE))
    .catch((err: any) => {
      console.warn('[Active Sessions] Disk save warning:', err?.message || err);
    });
}

function readDiskSnapshot(): ActiveTelemetrySession[] {
  try {
    if (!fs.existsSync(ACTIVE_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(ACTIVE_FILE, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function initActiveSessionsStore(): Promise<ActiveTelemetrySession[]> {
  const loaded = new Map<string, ActiveTelemetrySession>();
  const now = Date.now();

  for (const s of readDiskSnapshot()) {
    if (s?.sessionId && s.status === 'Charging' && now - (s.startTime || 0) < MAX_SESSION_AGE_MS) {
      loaded.set(s.sessionId, s);
    }
  }

  const { mysql, pg } = getLedgerSqlPools();
  try {
    if (mysql) {
      await mysql.query(`
        CREATE TABLE IF NOT EXISTS wilpower_active_sessions (
          id VARCHAR(128) PRIMARY KEY,
          data LONGTEXT NOT NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
      const [rows] = (await mysql.query('SELECT id, data FROM wilpower_active_sessions')) as any;
      for (const row of rows || []) {
        const s = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        if (s?.sessionId && s.status === 'Charging' && now - (s.startTime || 0) < MAX_SESSION_AGE_MS) {
          loaded.set(s.sessionId, s);
        } else if (row?.id) {
          void mysql.query('DELETE FROM wilpower_active_sessions WHERE id = ?', [row.id]).catch(() => {});
        }
      }
    } else if (pg) {
      await pg.query(`
        CREATE TABLE IF NOT EXISTS wilpower_active_sessions (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      const res = await pg.query('SELECT id, data FROM wilpower_active_sessions');
      for (const row of res.rows || []) {
        const s = row.data as ActiveTelemetrySession;
        if (s?.sessionId && s.status === 'Charging' && now - (s.startTime || 0) < MAX_SESSION_AGE_MS) {
          loaded.set(s.sessionId, s);
        }
      }
    }
    const list = Array.from(loaded.values());
    if (list.length > 0) {
      console.log(`[Active Sessions] Restored ${list.length} live charging session(s) across server restart.`);
    }
    return list;
  } catch (err: any) {
    console.warn('[Active Sessions] Cloud init warning:', err?.message || err);
    return Array.from(loaded.values());
  }
}

export function persistActiveSession(
  session: ActiveTelemetrySession,
  allActive: ActiveTelemetrySession[],
  forceImmediate = false
): void {
  const now = Date.now();
  const prev = lastCloudSyncAt.get(session.sessionId) || 0;
  if (!forceImmediate && now - prev < 15000) return;
  lastCloudSyncAt.set(session.sessionId, now);

  writeDiskSnapshot(allActive);

  const { mysql, pg } = getLedgerSqlPools();
  const json = JSON.stringify(session);
  if (mysql) {
    void mysql
      .query(
        `INSERT INTO wilpower_active_sessions (id, data)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = CURRENT_TIMESTAMP`,
        [session.sessionId, json]
      )
      .catch((err: any) => console.warn('[Active Sessions] MySQL upsert warning:', err?.message || err));
  } else if (pg) {
    void pg
      .query(
        `INSERT INTO wilpower_active_sessions (id, data, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [session.sessionId, json]
      )
      .catch((err: any) => console.warn('[Active Sessions] Postgres upsert warning:', err?.message || err));
  }
}

export function removePersistedActiveSession(
  sessionId: string,
  allRemaining: ActiveTelemetrySession[]
): void {
  lastCloudSyncAt.delete(sessionId);
  writeDiskSnapshot(allRemaining);

  const { mysql, pg } = getLedgerSqlPools();
  if (mysql) {
    void mysql
      .query('DELETE FROM wilpower_active_sessions WHERE id = ?', [sessionId])
      .catch((err: any) => console.warn('[Active Sessions] MySQL delete warning:', err?.message || err));
  } else if (pg) {
    void pg
      .query('DELETE FROM wilpower_active_sessions WHERE id = $1', [sessionId])
      .catch((err: any) => console.warn('[Active Sessions] Postgres delete warning:', err?.message || err));
  }
}

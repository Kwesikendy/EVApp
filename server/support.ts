import fs from 'fs';
import os from 'os';
import path from 'path';
import { Pool } from 'pg';
import mysql from 'mysql2/promise';
import { normalizeGhanaPhoneNumber } from './auth';

export type TicketCategory =
  | 'Charging Issue'
  | 'Wallet & Payment'
  | 'Account & App'
  | 'Station Hardware'
  | 'General Inquiry';

export type TicketStatus = 'open' | 'answered' | 'resolved';

export interface SupportMessage {
  id: string;
  sender: 'driver' | 'admin';
  senderName: string;
  body: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  driverPhone: string;
  driverName: string;
  driverEmail?: string;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  messages: SupportMessage[];
  hasUnreadAdminReply: boolean;
  hasUnreadDriverReply: boolean;
  createdAt: string;
  updatedAt: string;
}

const VALID_CATEGORIES: TicketCategory[] = [
  'Charging Issue',
  'Wallet & Payment',
  'Account & App',
  'Station Hardware',
  'General Inquiry',
];

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'xcharge-data')
  : process.cwd().includes('hbuilds')
  ? path.join(os.homedir(), '.wilpower-data')
  : path.join(process.cwd(), 'data');
const TICKETS_FILE = path.join(DATA_DIR, 'support-tickets.json');

const TICKETS_DB = new Map<string, SupportTicket>();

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
      mysqlPool = mysql.createPool({ uri: url, waitForConnections: true, connectionLimit: 1, connectTimeout: 8000 });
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
        connectionLimit: 1,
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
      max: 4,
      idleTimeoutMillis: 30_000,
    });
    pgPool.on('error', (err) => {
      console.error('[Wilpower Support DB] Postgres pool error:', err.message);
    });
  }
  return pgPool;
}

function loadTicketsFromDisk(): void {
  try {
    if (!fs.existsSync(TICKETS_FILE)) return;
    const raw = fs.readFileSync(TICKETS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && item.id) {
          TICKETS_DB.set(item.id, item as SupportTicket);
        }
      }
    }
  } catch (err: any) {
    console.warn('[Wilpower Support DB] Could not read local tickets file:', err?.message || err);
  }
}

loadTicketsFromDisk();

function saveTicketsToDisk(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const list = Array.from(TICKETS_DB.values());
    fs.writeFileSync(TICKETS_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch (err: any) {
    console.error('[Wilpower Support DB] Failed to persist local tickets:', err?.message || err);
  }
}

function syncTicketToCloudDb(ticket: SupportTicket): void {
  if (mysqlReady && mysqlPool) {
    const pool = mysqlPool;
    void (async () => {
      try {
        await pool.query(
          `INSERT INTO wilpower_support_tickets (id, driver_phone, status, data)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE driver_phone = VALUES(driver_phone), status = VALUES(status), data = VALUES(data), updated_at = CURRENT_TIMESTAMP`,
          [ticket.id, ticket.driverPhone, ticket.status, JSON.stringify(ticket)]
        );
      } catch (err: any) {
        console.error('[Wilpower Support DB] MySQL upsert failed:', ticket.id, err?.message || err);
      }
    })();
    return;
  }

  if (pgReady && pgPool) {
    const pool = pgPool;
    void (async () => {
      try {
        await pool.query(
          `INSERT INTO wilpower_support_tickets (id, driver_phone, status, data, updated_at)
           VALUES ($1, $2, $3, $4::jsonb, NOW())
           ON CONFLICT (id)
           DO UPDATE SET driver_phone = EXCLUDED.driver_phone, status = EXCLUDED.status, data = EXCLUDED.data, updated_at = NOW()`,
          [ticket.id, ticket.driverPhone, ticket.status, JSON.stringify(ticket)]
        );
      } catch (err: any) {
        console.error('[Wilpower Support DB] Postgres upsert failed:', ticket.id, err?.message || err);
      }
    })();
  }
}

export async function initSupportStore(): Promise<void> {
  const mPool = ensureMysqlPool();
  if (mPool) {
    try {
      await mPool.query(`
        CREATE TABLE IF NOT EXISTS wilpower_support_tickets (
          id VARCHAR(64) PRIMARY KEY,
          driver_phone VARCHAR(32) NOT NULL,
          status VARCHAR(24) NOT NULL DEFAULT 'open',
          data LONGTEXT NOT NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
      `);
      const [rows] = await mPool.query<any[]>('SELECT id, data FROM wilpower_support_tickets');
      let loaded = 0;
      for (const row of rows) {
        try {
          const t = (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) as SupportTicket;
          if (t && t.id) {
            TICKETS_DB.set(t.id, t);
            loaded++;
          }
        } catch {
          // skip malformed row
        }
      }
      mysqlReady = true;
      if (retryTimer) {
        clearInterval(retryTimer);
        retryTimer = null;
      }
      console.log(`[Wilpower Support DB] Connected to Hostinger MySQL (${loaded} support tickets loaded).`);
      return;
    } catch (err: any) {
      console.error('[Wilpower Support DB] MySQL init failed:', err?.message || err);
      try {
        await mPool.end();
      } catch {}
      mysqlPool = null;
      if (!retryTimer) {
        retryTimer = setInterval(() => {
          if (!mysqlReady && !pgReady) {
            void initSupportStore();
          }
        }, 30_000);
      }
    }
  }

  const pPool = ensurePgPool();
  if (!pPool) return;
  try {
    await pPool.query(`
      CREATE TABLE IF NOT EXISTS wilpower_support_tickets (
        id TEXT PRIMARY KEY,
        driver_phone TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const result = await pPool.query('SELECT id, data FROM wilpower_support_tickets');
    let loaded = 0;
    for (const row of result.rows) {
      const t = row.data as SupportTicket;
      if (t && t.id) {
        TICKETS_DB.set(t.id, t);
        loaded++;
      }
    }
    pgReady = true;
    console.log(`[Wilpower Support DB] Connected to Postgres (${loaded} support tickets loaded).`);
  } catch (err: any) {
    console.error('[Wilpower Support DB] Postgres init failed:', err?.message || err);
  }
}

function generateTicketId(): string {
  const now = new Date();
  const stamp = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `TKT-${stamp}-${rand}`;
}

export function createSupportTicket(params: {
  driverPhone: string;
  driverName?: string;
  driverEmail?: string;
  category?: string;
  subject: string;
  message: string;
}): SupportTicket {
  const normalizedPhone = normalizeGhanaPhoneNumber(params.driverPhone);
  const category = VALID_CATEGORIES.includes(params.category as TicketCategory)
    ? (params.category as TicketCategory)
    : 'General Inquiry';
  const subject = String(params.subject || '').trim().slice(0, 140);
  const body = String(params.message || '').trim().slice(0, 2000);
  const driverName = String(params.driverName || '').trim().slice(0, 100) || 'Wilpower Driver';
  const driverEmail = params.driverEmail ? String(params.driverEmail).trim().slice(0, 160) : undefined;
  const now = new Date().toISOString();

  let id = generateTicketId();
  while (TICKETS_DB.has(id)) {
    id = generateTicketId();
  }

  const ticket: SupportTicket = {
    id,
    driverPhone: normalizedPhone,
    driverName,
    driverEmail,
    category,
    subject,
    status: 'open',
    messages: [
      {
        id: `msg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        sender: 'driver',
        senderName: driverName,
        body,
        createdAt: now,
      },
    ],
    hasUnreadAdminReply: false,
    hasUnreadDriverReply: true,
    createdAt: now,
    updatedAt: now,
  };

  TICKETS_DB.set(ticket.id, ticket);
  saveTicketsToDisk();
  syncTicketToCloudDb(ticket);
  return ticket;
}

export function getDriverTickets(phoneNumber: string): SupportTicket[] {
  const normalized = normalizeGhanaPhoneNumber(phoneNumber);
  return Array.from(TICKETS_DB.values())
    .filter((t) => t.driverPhone === normalized)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export function getAllSupportTickets(): SupportTicket[] {
  const statusWeight: Record<TicketStatus, number> = { open: 0, answered: 1, resolved: 2 };
  return Array.from(TICKETS_DB.values()).sort((a, b) => {
    if (a.hasUnreadDriverReply !== b.hasUnreadDriverReply) {
      return a.hasUnreadDriverReply ? -1 : 1;
    }
    if (statusWeight[a.status] !== statusWeight[b.status]) {
      return statusWeight[a.status] - statusWeight[b.status];
    }
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

export function addDriverFollowUp(
  ticketId: string,
  driverPhone: string,
  driverName: string,
  body: string
): SupportTicket | null {
  const ticket = TICKETS_DB.get(ticketId);
  if (!ticket) return null;

  const normalized = normalizeGhanaPhoneNumber(driverPhone);
  if (ticket.driverPhone !== normalized) return null;

  const trimmed = String(body || '').trim().slice(0, 2000);
  if (!trimmed) return null;

  const now = new Date().toISOString();
  ticket.messages.push({
    id: `msg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    sender: 'driver',
    senderName: String(driverName || ticket.driverName || 'Wilpower Driver').trim().slice(0, 100),
    body: trimmed,
    createdAt: now,
  });
  ticket.status = 'open';
  ticket.hasUnreadDriverReply = true;
  ticket.hasUnreadAdminReply = false;
  ticket.updatedAt = now;

  TICKETS_DB.set(ticket.id, ticket);
  saveTicketsToDisk();
  syncTicketToCloudDb(ticket);
  return ticket;
}

export function markDriverReadTicket(ticketId: string, driverPhone: string): SupportTicket | null {
  const ticket = TICKETS_DB.get(ticketId);
  if (!ticket) return null;

  const normalized = normalizeGhanaPhoneNumber(driverPhone);
  if (ticket.driverPhone !== normalized) return null;

  if (ticket.hasUnreadAdminReply) {
    ticket.hasUnreadAdminReply = false;
    TICKETS_DB.set(ticket.id, ticket);
    saveTicketsToDisk();
    syncTicketToCloudDb(ticket);
  }
  return ticket;
}

export function addAdminReply(
  ticketId: string,
  adminName: string,
  body: string,
  nextStatus: TicketStatus = 'answered'
): SupportTicket | null {
  const ticket = TICKETS_DB.get(ticketId);
  if (!ticket) return null;

  const trimmed = String(body || '').trim().slice(0, 2000);
  if (!trimmed) return null;

  const now = new Date().toISOString();
  ticket.messages.push({
    id: `msg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    sender: 'admin',
    senderName: String(adminName || 'Wilpower Support').trim().slice(0, 100),
    body: trimmed,
    createdAt: now,
  });
  ticket.status = nextStatus === 'resolved' ? 'resolved' : 'answered';
  ticket.hasUnreadAdminReply = true;
  ticket.hasUnreadDriverReply = false;
  ticket.updatedAt = now;

  TICKETS_DB.set(ticket.id, ticket);
  saveTicketsToDisk();
  syncTicketToCloudDb(ticket);
  return ticket;
}

export function updateTicketStatus(ticketId: string, status: TicketStatus): SupportTicket | null {
  const ticket = TICKETS_DB.get(ticketId);
  if (!ticket) return null;
  if (!['open', 'answered', 'resolved'].includes(status)) return null;

  ticket.status = status;
  if (status === 'resolved') {
    ticket.hasUnreadDriverReply = false;
  }
  ticket.updatedAt = new Date().toISOString();

  TICKETS_DB.set(ticket.id, ticket);
  saveTicketsToDisk();
  syncTicketToCloudDb(ticket);
  return ticket;
}

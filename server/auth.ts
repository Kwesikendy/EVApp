import { Pool } from 'pg';
import mysql from 'mysql2/promise';

/**
 * Authentication and SMS OTP Engine with Moolre Gateway Integration
 * Supports live Moolre SMS dispatch and Postgres (Supabase/Render) + local JSON persistence.
 */

interface OtpRecord {
  code: string;
  expiresAt: number;
  attempts: number;
}

// In-memory OTP storage with automatic expiry
const OTP_STORE = new Map<string, OtpRecord>();

export interface WalletTransaction {
  id: string;
  timestamp: string;
  amount: number;
  type: 'TOPUP' | 'CHARGE_SETTLEMENT' | 'PREAUTH_HOLD' | 'PREAUTH_RELEASE' | 'ADMIN_REFUND' | 'PAYSTACK_REFUND';
  status: 'SUCCESS' | 'RELEASED' | 'PENDING' | 'FAILED';
  provider: 'MOMO' | 'CARD';
  reference: string;
  description: string;
  kwhDelivered?: number;
  stationName?: string;
}

export function extractTransactionKwh(tx: WalletTransaction): number {
  if (typeof tx.kwhDelivered === 'number' && Number.isFinite(tx.kwhDelivered) && tx.kwhDelivered > 0) {
    return Number(tx.kwhDelivered.toFixed(2));
  }
  const match = String(tx.description || '').match(/(\d+(?:\.\d+)?)\s*kWh/i);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) return Number(parsed.toFixed(2));
  }
  return 0;
}

// User persistence model
export interface UserProfile {
  id: string;
  phoneNumber: string;
  paymentPhoneNumber?: string;
  displayName: string;
  email?: string;
  avatarUrl?: string;
  ghanaCardId?: string;
  targetChargeLimit?: number;
  smsReceiptsEnabled?: boolean;
  walletBalance: number;
  heldEscrow: number;
  customTariffPerKwh?: number;
  defaultPaymentMethod: 'MTN_MOMO' | 'TELECEL_CASH' | 'MASTERCARD';
  registeredVehicles: {
    id: string;
    make: string;
    model: string;
    year: number;
    batteryCapacityKwh: number;
    connectorType: string;
    licensePlate: string;
    isDefault: boolean;
  }[];
  transactions?: WalletTransaction[];
  createdAt: string;
  updatedAt: string;
}

import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

const SEED_FILE = path.join(process.cwd(), 'data', 'users.json');
const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'xcharge-data')
  : process.cwd().includes('hbuilds')
  ? path.join(os.homedir(), '.wilpower-data')
  : path.join(process.cwd(), 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const OTP_FILE = path.join(DATA_DIR, 'otps.json');

/**
 * Deterministic 6-digit OTP generation using HMAC-SHA256 based on phone number and time window.
 * Guarantees 100% reliable verification across stateless serverless lambdas (Vercel),
 * container recycles, multi-instance clusters, and cold starts without requiring a shared database.
 */
export function getDeterministicOtp(phone: string, windowOffset: number = 0): string {
  const normalized = normalizeGhanaPhoneNumber(phone);
  // 5-minute time window
  const window = Math.floor(Date.now() / (5 * 60 * 1000)) + windowOffset;
  const secretRaw = process.env.OTP_SECRET || process.env.MOOLRE_VAS_KEY || 'xcharge-auth-stateless-hmac-seed-2025-accra-gh';
  const secret = secretRaw.replace(/^["']|["']$/g, '').trim();

  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(`otp:${normalized}:${window}`);
  const hash = hmac.digest('hex');

  // Extract a 6-digit number between 100000 and 999999
  const intVal = (parseInt(hash.substring(0, 8), 16) % 900000) + 100000;
  return intVal.toString();
}

function saveOtpToStorage(normalized: string, record: OtpRecord): void {
  OTP_STORE.set(normalized, record);
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    let map: Record<string, OtpRecord> = {};
    if (fs.existsSync(OTP_FILE)) {
      try {
        map = JSON.parse(fs.readFileSync(OTP_FILE, 'utf-8'));
      } catch {}
    }
    map[normalized] = record;
    fs.writeFileSync(OTP_FILE, JSON.stringify(map), 'utf-8');
  } catch {}
}

function getOtpFromStorage(normalized: string): OtpRecord | undefined {
  const mem = OTP_STORE.get(normalized);
  if (mem) return mem;
  try {
    if (fs.existsSync(OTP_FILE)) {
      const map: Record<string, OtpRecord> = JSON.parse(fs.readFileSync(OTP_FILE, 'utf-8'));
      if (map[normalized]) {
        OTP_STORE.set(normalized, map[normalized]);
        return map[normalized];
      }
    }
  } catch {}
  return undefined;
}

function loadUsersFromDisk(): Map<string, UserProfile> {
  const map = new Map<string, UserProfile>();

  try {
    const fileToRead = fs.existsSync(USERS_FILE)
      ? USERS_FILE
      : (fs.existsSync(SEED_FILE) ? SEED_FILE : null);

    if (fileToRead) {
      const content = fs.readFileSync(fileToRead, 'utf-8');
      const records: UserProfile[] = JSON.parse(content);
      if (Array.isArray(records)) {
        for (const user of records) {
          if (user && user.phoneNumber) {
            if (/^Driver \d{4}$/.test(user.displayName || '')) {
              user.displayName = 'Wilpower Driver';
            }
            if (Array.isArray(user.registeredVehicles)) {
              user.registeredVehicles = user.registeredVehicles.filter(
                (v: any) => !/^(GX \d{4} - 24|GW 4821 - 24)$/.test(String(v?.licensePlate || '').trim())
              );
            }
            map.set(normalizeGhanaPhoneNumber(user.phoneNumber), user);
          }
        }
      }
    }
  } catch (err) {
    console.warn('[XCharge DB] Could not read users.json, using defaults:', err);
  }

  return map;
}

let pgPool: Pool | null = null;
let pgReady = false;
let mysqlPool: mysql.Pool | null = null;
let mysqlReady = false;
let lastDbError: string | null = null;
let dbRetryTimer: ReturnType<typeof setInterval> | null = null;

function cleanEnv(val?: string): string {
  return (val || '').replace(/^["']|["']$/g, '').trim();
}

function getDatabaseUrl(): string {
  return cleanEnv(process.env.DATABASE_URL);
}

function ensureMysqlPool(): mysql.Pool | null {
  const url = getDatabaseUrl();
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
  const url = getDatabaseUrl();
  if (!url || !/^postgres(ql)?:\/\//i.test(url)) return null;
  if (!pgPool) {
    pgPool = new Pool({
      connectionString: url,
      ssl: url.includes('localhost') || url.includes('127.0.0.1') ? false : { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 30_000,
    });
    pgPool.on('error', (err) => {
      console.error('[Wilpower DB] Postgres pool error:', err.message);
    });
  }
  return pgPool;
}

/**
 * Repair any corrupted negative prepaid wallet balance or orphaned unheld settlements
 * (e.g., hardware test sessions mistakenly settled before strict escrow guards were added).
 * Returns true if the user record was repaired and should be persisted back to the DB.
 */
export function sanitizeUserWallet(user: UserProfile): boolean {
  let changed = false;

  if (!Number.isFinite(user.heldEscrow) || (user.heldEscrow || 0) < 0) {
    user.heldEscrow = 0;
    changed = true;
  }

  const bal = Number(user.walletBalance);
  const txs = Array.isArray(user.transactions) ? user.transactions : [];
  const holdCount = txs.filter((t) => t.type === 'PREAUTH_HOLD').length;
  const settleCount = txs.filter((t) => t.type === 'CHARGE_SETTLEMENT' || t.type === 'PREAUTH_RELEASE').length;

  // Case 1: Negative balance caused by orphaned settlements with zero matching PREAUTH_HOLD
  if (!Number.isFinite(bal) || bal < 0) {
    if (holdCount === 0 && settleCount > 0) {
      const cleanTxs = txs.filter(
        (t) => t.type !== 'CHARGE_SETTLEMENT' && t.type !== 'PREAUTH_RELEASE'
      );
      const legitimateTopups = cleanTxs
        .filter((t) => t.type === 'TOPUP' && t.status === 'SUCCESS')
        .reduce((sum, t) => sum + Math.max(0, Number(t.amount) || 0), 0);
      user.transactions = cleanTxs;
      user.walletBalance = Math.max(0, +legitimateTopups.toFixed(2));
      user.heldEscrow = 0;
      user.updatedAt = new Date().toISOString();
      console.warn(
        `[Wilpower DB] Repaired orphaned settlements for ${user.phoneNumber}: restored wallet to GH₵ ${user.walletBalance.toFixed(2)}`
      );
      return true;
    }

    user.walletBalance = 0;
    user.updatedAt = new Date().toISOString();
    console.warn(`[Wilpower DB] Clamped negative wallet balance to GH₵ 0.00 for ${user.phoneNumber}`);
    changed = true;
  }

  return changed;
}

/**
 * Initialize external database persistence (Hostinger MySQL or Supabase/Render Postgres).
 * Hydrates USERS_DB on server startup so accounts, vehicles, and GH₵ wallets survive redeploys.
 */
export async function initUserStore(): Promise<void> {
  // 1. Try Hostinger MySQL (MYSQL_HOST/USER/PASSWORD/DATABASE or DATABASE_URL=mysql://...)
  const mPool = ensureMysqlPool();
  if (mPool) {
    try {
      await mPool.query(`
        CREATE TABLE IF NOT EXISTS wilpower_users (
          phone_number VARCHAR(32) PRIMARY KEY,
          data LONGTEXT NOT NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
      `);
      const [rows] = await mPool.query<any[]>('SELECT phone_number, data FROM wilpower_users');
      let loaded = 0;
      const repaired: UserProfile[] = [];
      for (const row of rows) {
        try {
          const user = (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) as UserProfile;
          if (user && user.phoneNumber) {
            if (sanitizeUserWallet(user)) {
              repaired.push(user);
            }
            USERS_DB.set(normalizeGhanaPhoneNumber(user.phoneNumber), user);
            loaded++;
          }
        } catch {
          // skip malformed row
        }
      }
      mysqlReady = true;
      lastDbError = null;
      if (dbRetryTimer) {
        clearInterval(dbRetryTimer);
        dbRetryTimer = null;
      }
      if (repaired.length > 0) {
        syncUsersToCloudDb(repaired);
      }
      console.log(`[Wilpower DB] Connected to Hostinger MySQL (${loaded} driver accounts loaded, ${repaired.length} repaired).`);
      return;
    } catch (err: any) {
      lastDbError = String(err?.message || err || 'MySQL connection failed');
      console.error('[Wilpower DB] MySQL init failed (falling back):', lastDbError);
      try {
        await mPool.end();
      } catch {}
      mysqlPool = null;
      if (!dbRetryTimer) {
        dbRetryTimer = setInterval(() => {
          if (!mysqlReady && !pgReady) {
            void initUserStore();
          }
        }, 30_000);
      }
    }
  }

  // 2. Try Postgres (DATABASE_URL=postgresql://...)
  const pool = ensurePgPool();
  if (!pool) {
    console.log('[Wilpower DB] No cloud DB configured; using local disk store:', USERS_FILE);
    return;
  }
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS wilpower_users (
        phone_number TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const result = await pool.query('SELECT phone_number, data FROM wilpower_users');
    let loaded = 0;
    const repaired: UserProfile[] = [];
    for (const row of result.rows) {
      const user = row.data as UserProfile;
      if (user && user.phoneNumber) {
        if (sanitizeUserWallet(user)) {
          repaired.push(user);
        }
        const key = normalizeGhanaPhoneNumber(user.phoneNumber);
        USERS_DB.set(key, user);
        loaded++;
      }
    }
    pgReady = true;
    if (repaired.length > 0) {
      syncUsersToCloudDb(repaired);
    }
    console.log(`[Wilpower DB] Connected to Postgres (${loaded} driver accounts loaded, ${repaired.length} repaired).`);
  } catch (err: any) {
    console.error('[Wilpower DB] Postgres init failed (falling back to local disk):', err?.message || err);
  }
}

export function getActiveDatabaseMode(): 'mysql' | 'postgres' | 'local-json' {
  if (mysqlReady) return 'mysql';
  if (pgReady) return 'postgres';
  return 'local-json';
}

export function getLastDatabaseError(): string | null {
  return lastDbError;
}

export function isPostgresActive(): boolean {
  return pgReady;
}

function syncUsersToCloudDb(users: UserProfile[]): void {
  if (mysqlReady && mysqlPool) {
    const pool = mysqlPool;
    void (async () => {
      for (const user of users) {
        if (!user?.phoneNumber) continue;
        const key = normalizeGhanaPhoneNumber(user.phoneNumber);
        try {
          await pool.query(
            `INSERT INTO wilpower_users (phone_number, data)
             VALUES (?, ?)
             ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = CURRENT_TIMESTAMP`,
            [key, JSON.stringify(user)]
          );
        } catch (err: any) {
          console.error('[Wilpower DB] Failed to upsert user to MySQL:', key, err?.message || err);
        }
      }
    })();
    return;
  }

  if (pgReady && pgPool) {
    const pool = pgPool;
    void (async () => {
      for (const user of users) {
        if (!user?.phoneNumber) continue;
        const key = normalizeGhanaPhoneNumber(user.phoneNumber);
        try {
          await pool.query(
            `INSERT INTO wilpower_users (phone_number, data, updated_at)
             VALUES ($1, $2::jsonb, NOW())
             ON CONFLICT (phone_number)
             DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
            [key, JSON.stringify(user)]
          );
        } catch (err: any) {
          console.error('[Wilpower DB] Failed to upsert user to Postgres:', key, err?.message || err);
        }
      }
    })();
  }
}

export function saveUsersToDisk(): void {
  const list = Array.from(USERS_DB.values());
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(USERS_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch (err) {
    console.error('[XCharge DB] Failed to persist users to disk:', err);
  }
  syncUsersToCloudDb(list);
}

// User persistent database loaded from disk
const USERS_DB = loadUsersFromDisk();

/**
 * Standardize Ghanaian phone number format to +233XXXXXXXXX
 */
export function normalizeGhanaPhoneNumber(rawPhone: string): string {
  if (!rawPhone) return '';
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.startsWith('2330') && digits.length === 13) {
    return `+233${digits.substring(4)}`;
  }
  if (digits.startsWith('233') && digits.length === 12) {
    return `+${digits}`;
  }
  if (digits.startsWith('0') && digits.length === 10) {
    return `+233${digits.substring(1)}`;
  }
  if (digits.length === 9) {
    return `+233${digits}`;
  }
  return rawPhone.trim();
}

// Always read Moolre VAS key strictly from server environment variables (never hardcoded in source)
export const PRODUCTION_MOOLRE_SENDER_ID = 'Wilpower';

// Dedicated Google Play Store Reviewer test account (does not affect real driver SMS OTP)
const PLAY_REVIEWER_PHONE = normalizeGhanaPhoneNumber(process.env.PLAY_REVIEWER_PHONE || '+233550000100');
const PLAY_REVIEWER_OTP = (process.env.PLAY_REVIEWER_OTP || '246810').trim();

/**
 * Send OTP via Moolre Ghana Messaging API (https://api.moolre.com/open/sms/send) or dev sandbox
 */
export async function sendOtp(
  phoneNumber: string,
  mode?: 'login' | 'signup'
): Promise<{ success: boolean; message?: string; error?: string; code?: string; devCode?: string }> {
  const normalized = normalizeGhanaPhoneNumber(phoneNumber);

  // Google Play reviewer test account skips external SMS delivery
  if (PLAY_REVIEWER_PHONE && normalized === PLAY_REVIEWER_PHONE) {
    saveOtpToStorage(normalized, {
      code: PLAY_REVIEWER_OTP,
      expiresAt: Date.now() + 60 * 60 * 1000,
      attempts: 0,
    });
    return {
      success: true,
      message: `Verification code ready for ${normalized}`,
    };
  }

  // Enforce account creation before login (do not auto-register unregistered numbers on Sign in)
  if (mode === 'login' && !USERS_DB.has(normalized)) {
    return {
      success: false,
      code: 'ACCOUNT_NOT_FOUND',
      error: 'No Wilpower account found for this phone number. Please create a profile first.',
    };
  }
  
  // Generate deterministic 6-digit code for the current 5-minute window
  const code = getDeterministicOtp(normalized, 0);
  const expiresAt = Date.now() + 15 * 60 * 1000; // 15 minutes validity

  saveOtpToStorage(normalized, {
    code,
    expiresAt,
    attempts: 0,
  });

  const moolreVasKey = (process.env.MOOLRE_VAS_KEY || process.env.MOOLRE_API_KEY || '').replace(/^["']|["']$/g, '').trim();
  const moolreSenderId = (process.env.MOOLRE_SENDER_ID || PRODUCTION_MOOLRE_SENDER_ID).replace(/^["']|["']$/g, '').trim();
  const rawRecipient = normalized.startsWith('+') ? normalized.substring(1) : normalized;

  // If live Moolre API/VAS key is configured, dispatch live SMS via Moolre
  if (moolreVasKey) {
    try {
      const messageText = `Your Wilpower EV code is ${code}. Valid for 5 minutes.`;

      async function dispatchMoolre(sender: string) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        try {
          const postRes = await fetch('https://api.moolre.com/open/sms/send', {
            method: 'POST',
            headers: {
              'X-API-VASKEY': moolreVasKey,
              'Content-Type': 'application/json',
              'Accept': 'application/json',
            },
            body: JSON.stringify({
              type: 1,
              senderid: sender,
              messages: [{ recipient: rawRecipient, message: messageText }],
            }),
            signal: controller.signal,
          });
          const postData = await postRes.json().catch(() => null);
          if (postData && postData.status === 1) return postData;

          const url = new URL('https://api.moolre.com/open/sms/send');
          url.searchParams.append('type', '1');
          url.searchParams.append('senderid', sender);
          url.searchParams.append('recipient', rawRecipient);
          url.searchParams.append('message', messageText);
          const getRes = await fetch(url.toString(), {
            method: 'GET',
            headers: { 'X-API-VASKEY': moolreVasKey, 'Accept': 'application/json' },
            signal: controller.signal,
          });
          return await getRes.json().catch(() => postData);
        } finally {
          clearTimeout(timeoutId);
        }
      }

      let data = await dispatchMoolre(moolreSenderId);
      console.log(`[Moolre SMS Gateway] Dispatched to ${normalized} (sender=${moolreSenderId}):`, data);

      if (data && data.code === 'ASMS07' && moolreSenderId !== 'Business_Ad') {
        data = await dispatchMoolre('Business_Ad');
        console.log(`[Moolre SMS Gateway Retry] Dispatched to ${normalized}:`, data);
      }

      if (data && data.status === 1) {
        return {
          success: true,
          message: `Verification SMS sent via Wilpower to ${normalized}`,
        };
      }

      // Moolre error reporting (e.g. AIN11 Authentication Error, ASMS06 bundle exhausted)
      console.warn(`[Moolre SMS Gateway Notice]:`, data);
      return {
        success: false,
        error: data?.message || 'SMS delivery failed. Please try again.',
        code: data?.code || 'SMS_ERROR',
      };
    } catch (err: any) {
      console.error('[Moolre SMS Gateway Error]', err);
      return {
        success: false,
        error: `SMS gateway unavailable: ${err.message}`,
      };
    }
  }

  return {
    success: false,
    error: 'SMS gateway is not configured.',
  };
}

export interface VerifyOtpMetadata {
  displayName?: string;
  email?: string;
  paymentPhoneNumber?: string;
  selectedEv?: string;
  vehicleName?: string;
  batteryCapacityKwh?: number;
  connectorType?: 'GB/T' | 'CCS2' | 'Type2' | 'CHAdeMO';
  selectedGateway?: string;
  vehiclePlate?: string;
}

/**
 * Verify OTP code with optional driver registration metadata
 */
export function verifyOtp(
  phoneNumber: string,
  inputCode: string,
  metadata?: VerifyOtpMetadata,
  mode?: 'login' | 'signup'
): { success: boolean; error?: string; code?: string; user?: UserProfile } {
  const normalized = normalizeGhanaPhoneNumber(phoneNumber);
  const trimmedCode = (inputCode || '').trim();
  const record = getOtpFromStorage(normalized);

  // Check 1: Deterministic OTP verification across sliding time windows
  // (current 5 min, previous 5 min, previous 10 min, previous 15 min, next 5 min for clock skew)
  const codeNow = getDeterministicOtp(normalized, 0);
  const codePrev = getDeterministicOtp(normalized, -1);
  const codePrev2 = getDeterministicOtp(normalized, -2);
  const codePrev3 = getDeterministicOtp(normalized, -3);
  const codeNext = getDeterministicOtp(normalized, 1);
  const isDeterministicMatch =
    trimmedCode === codeNow ||
    trimmedCode === codePrev ||
    trimmedCode === codePrev2 ||
    trimmedCode === codePrev3 ||
    trimmedCode === codeNext;

  // Check 2: In-memory or disk record match
  const isRecordMatch = record && record.code === trimmedCode && Date.now() <= record.expiresAt;

  // Check 3: Dedicated Google Play Store reviewer test account
  const isPlayReviewer = Boolean(PLAY_REVIEWER_PHONE && normalized === PLAY_REVIEWER_PHONE && trimmedCode === PLAY_REVIEWER_OTP);

  if (!isDeterministicMatch && !isRecordMatch && !isPlayReviewer) {
    if (record) {
      record.attempts = (record.attempts || 0) + 1;
      if (record.attempts >= 5) {
        OTP_STORE.delete(normalized);
        return { success: false, error: 'Too many incorrect attempts. Please request a new code.' };
      }
      return { success: false, error: `Invalid verification code. ${5 - record.attempts} attempts remaining.` };
    }
    return { success: false, error: 'Invalid verification code. Please check the code in your SMS and try again.' };
  }

  // Success - consume OTP
  OTP_STORE.delete(normalized);

  // Retrieve or create driver profile
  let user = USERS_DB.get(normalized);
  if (!user) {
    if (mode === 'login' && !isPlayReviewer) {
      return {
        success: false,
        code: 'ACCOUNT_NOT_FOUND',
        error: 'No Wilpower account found for this phone number. Please create a profile first.',
      };
    }
    if (!isPlayReviewer && !metadata?.displayName?.trim()) {
      return {
        success: false,
        code: 'PROFILE_REQUIRED',
        error: 'Please create a profile with your full name before signing in.',
      };
    }
    const rawVehicleName = (metadata?.vehicleName || '').trim();
    const vehicleParts = rawVehicleName ? rawVehicleName.split(/\s+/) : [];
    const make = vehicleParts.length > 0 ? vehicleParts[0] : 'EV';
    const model = vehicleParts.length > 1 ? vehicleParts.slice(1).join(' ') : rawVehicleName ? 'EV' : 'Vehicle';
    const batteryCapacityKwh =
      typeof metadata?.batteryCapacityKwh === 'number' && Number.isFinite(metadata.batteryCapacityKwh) && metadata.batteryCapacityKwh > 0
        ? metadata.batteryCapacityKwh
        : 60.5;
    const validConnectors = ['GB/T', 'CCS2', 'Type2', 'CHAdeMO'] as const;
    const connectorType: 'GB/T' | 'CCS2' | 'Type2' | 'CHAdeMO' =
      metadata?.connectorType && (validConnectors as readonly string[]).includes(metadata.connectorType)
        ? metadata.connectorType
        : 'GB/T';

    let defaultPayment: 'MTN_MOMO' | 'TELECEL_CASH' | 'MASTERCARD' = 'MTN_MOMO';
    if (metadata?.selectedGateway === 'telecel') {
      defaultPayment = 'TELECEL_CASH';
    } else if (metadata?.selectedGateway === 'card') {
      defaultPayment = 'MASTERCARD';
    }

    const hasVehicleInfo = Boolean(rawVehicleName || metadata?.vehiclePlate?.trim());

    const normalizedPaymentPhone = metadata?.paymentPhoneNumber?.trim()
      ? normalizeGhanaPhoneNumber(metadata.paymentPhoneNumber.trim())
      : normalized;

    user = {
      id: `usr-gh-${Date.now().toString(36)}`,
      phoneNumber: normalized,
      paymentPhoneNumber: normalizedPaymentPhone,
      displayName: metadata?.displayName || (isPlayReviewer ? 'Play Store Reviewer' : 'Account Holder'),
      email: metadata?.email || (isPlayReviewer ? 'reviewer@wilpowerevhub.com' : ''),
      walletBalance: 0.00,
      heldEscrow: 0.00,
      defaultPaymentMethod: defaultPayment,
      registeredVehicles: hasVehicleInfo
        ? [
            {
              id: `veh-${Date.now().toString(36)}`,
              make,
              model,
              year: new Date().getFullYear(),
              batteryCapacityKwh,
              connectorType,
              licensePlate: metadata?.vehiclePlate?.trim() || '',
              isDefault: true,
            },
          ]
        : [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    USERS_DB.set(normalized, user);
    saveUsersToDisk();
  } else if (metadata && (metadata.displayName || metadata.email || metadata.vehicleName || metadata.vehiclePlate)) {
    if (metadata.displayName && metadata.displayName !== 'Wilpower Driver') {
      user.displayName = metadata.displayName;
    }
    if (metadata.email) user.email = metadata.email;
    if ((metadata.vehicleName || metadata.vehiclePlate) && (!user.registeredVehicles || user.registeredVehicles.length === 0)) {
      const rawVehicleName = (metadata.vehicleName || '').trim();
      const vehicleParts = rawVehicleName ? rawVehicleName.split(/\s+/) : [];
      const validConnectors = ['GB/T', 'CCS2', 'Type2', 'CHAdeMO'] as const;
      const connectorType: 'GB/T' | 'CCS2' | 'Type2' | 'CHAdeMO' =
        metadata.connectorType && (validConnectors as readonly string[]).includes(metadata.connectorType)
          ? metadata.connectorType
          : 'GB/T';
      user.registeredVehicles = [
        {
          id: `veh-${Date.now().toString(36)}`,
          make: vehicleParts.length > 0 ? vehicleParts[0] : 'EV',
          model: vehicleParts.length > 1 ? vehicleParts.slice(1).join(' ') : rawVehicleName ? 'EV' : 'Driver Vehicle',
          year: new Date().getFullYear(),
          batteryCapacityKwh:
            typeof metadata.batteryCapacityKwh === 'number' && Number.isFinite(metadata.batteryCapacityKwh) && metadata.batteryCapacityKwh > 0
              ? metadata.batteryCapacityKwh
              : 60.5,
          connectorType,
          licensePlate: metadata.vehiclePlate?.trim() || '',
          isDefault: true,
        },
      ];
    }
    user.updatedAt = new Date().toISOString();
    USERS_DB.set(normalized, user);
    saveUsersToDisk();
  }

  return { success: true, user };
}

export function getUserProfile(phoneNumber: string): UserProfile | undefined {
  const normalized = normalizeGhanaPhoneNumber(phoneNumber);
  return USERS_DB.get(normalized);
}

export function setUserWalletBalance(
  phoneNumber: string,
  newBalance: number,
  note = 'Admin balance adjustment'
): UserProfile | undefined {
  const norm = normalizeGhanaPhoneNumber(phoneNumber);
  const user = USERS_DB.get(norm);
  if (!user) return undefined;
  user.walletBalance = Math.max(0, +Number(newBalance).toFixed(2));
  user.heldEscrow = 0;
  user.updatedAt = new Date().toISOString();
  if (!user.transactions) user.transactions = [];
  user.transactions.unshift({
    id: `adj-${Date.now()}`,
    timestamp: new Date().toISOString(),
    amount: user.walletBalance,
    type: 'TOPUP',
    status: 'SUCCESS',
    provider: 'MOMO',
    reference: `ADMIN-ADJ-${Date.now().toString(36).toUpperCase()}`,
    description: note,
  });
  if (user.transactions.length > 500) user.transactions.splice(500);
  saveUsersToDisk();
  return user;
}

export function getAllUsers(): UserProfile[] {
  return Array.from(USERS_DB.values()).sort(
    (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
  );
}

export function updateUserProfile(phoneNumber: string, updates: Partial<UserProfile>): UserProfile | null {
  const normalized = normalizeGhanaPhoneNumber(phoneNumber);
  const existing = USERS_DB.get(normalized);
  if (!existing) return null;

  const updated: UserProfile = {
    ...existing,
    ...updates,
    updatedAt: new Date().toISOString(),
  };
  USERS_DB.set(normalized, updated);
  saveUsersToDisk();
  return updated;
}

/**
 * Retrieve driver wallet with real-time balance and ledger history
 */
export function getUserWallet(phoneNumber?: string): {
  userId: string;
  currency: 'GHS';
  availableBalance: number;
  heldBalance: number;
  momoProvider: 'MTN' | 'TELECEL' | 'CARD';
  phoneNumber: string;
  transactions: WalletTransaction[];
} {
  const norm = phoneNumber ? normalizeGhanaPhoneNumber(phoneNumber) : '';
  const user = norm ? USERS_DB.get(norm) : undefined;
  if (!user) {
    return {
      userId: norm ? `usr-gh-${norm.replace(/\D/g, '')}` : 'guest',
      currency: 'GHS',
      availableBalance: 0,
      heldBalance: 0,
      momoProvider: 'MTN',
      phoneNumber: norm,
      transactions: [],
    };
  }

  const defaultProvider = user.defaultPaymentMethod === 'TELECEL_CASH'
    ? 'TELECEL'
    : user.defaultPaymentMethod === 'MASTERCARD'
    ? 'CARD'
    : 'MTN';

  if (user.walletBalance < 0 || !Number.isFinite(user.walletBalance)) {
    sanitizeUserWallet(user);
  }
  return {
    userId: user.id,
    currency: 'GHS',
    availableBalance: Math.max(0, Number(user.walletBalance || 0)),
    heldBalance: Math.max(0, Number(user.heldEscrow || 0)),
    momoProvider: defaultProvider,
    phoneNumber: user.phoneNumber,
    transactions: user.transactions || [],
  };
}

/**
 * Find a registered account by its primary login phone OR its saved payment phone number.
 */
export function findUserByAccountOrPaymentPhone(rawPhone: string): UserProfile | undefined {
  const norm = normalizeGhanaPhoneNumber(rawPhone);
  const direct = USERS_DB.get(norm);
  if (direct) return direct;
  for (const user of USERS_DB.values()) {
    if (user.paymentPhoneNumber && normalizeGhanaPhoneNumber(user.paymentPhoneNumber) === norm) {
      return user;
    }
  }
  return undefined;
}

/**
 * Top up an existing registered driver wallet with instant persistence and audit log entry.
 * NEVER auto-creates ghost "Wilpower Driver" accounts for unregistered phone numbers.
 */
export function creditUserWallet(
  phoneNumber: string,
  amount: number,
  description: string,
  reference: string,
  provider: 'MOMO' | 'CARD',
  accountPhoneNumber?: string
): UserProfile {
  const safeAmount = Math.max(0, +Number(amount || 0).toFixed(2));
  const user =
    (accountPhoneNumber ? USERS_DB.get(normalizeGhanaPhoneNumber(accountPhoneNumber)) : undefined) ||
    findUserByAccountOrPaymentPhone(phoneNumber);

  if (!user) {
    throw new Error(
      `No registered Wilpower account found for ${normalizeGhanaPhoneNumber(accountPhoneNumber || phoneNumber)}. Payments can only be credited to an existing registered account.`
    );
  }

  if (!user.transactions) user.transactions = [];
  if (reference && user.transactions.some((t) => t.reference === reference && t.type === 'TOPUP')) {
    return user;
  }

  const baseBalance = Math.max(0, Number(user.walletBalance || 0));
  user.walletBalance = +(baseBalance + safeAmount).toFixed(2);
  user.updatedAt = new Date().toISOString();

  user.transactions.unshift({
    id: `tx-${Date.now()}`,
    timestamp: new Date().toISOString(),
    amount: safeAmount,
    type: 'TOPUP',
    status: 'SUCCESS',
    provider,
    reference,
    description,
  });

  if (user.transactions.length > 500) user.transactions.pop();
  saveUsersToDisk();
  return user;
}

/**
 * Issue an audited admin refund back into a driver's Wilpower wallet (e.g. for a charging issue).
 * Recorded as type 'ADMIN_REFUND' (never disguised as a Paystack TOPUP) so revenue & deposits reconcile cleanly.
 */
export function issueWalletRefundToUser(
  phoneNumber: string,
  amountGhs: number,
  reason: string,
  reference: string,
  stationName?: string
): UserProfile {
  const safeAmount = Math.max(0, +Number(amountGhs || 0).toFixed(2));
  if (safeAmount <= 0) {
    throw new Error('Refund amount must be greater than GH₵ 0.00.');
  }
  const norm = normalizeGhanaPhoneNumber(phoneNumber);
  const user = USERS_DB.get(norm) || findUserByAccountOrPaymentPhone(phoneNumber);
  if (!user) {
    throw new Error(`No registered Wilpower account found for ${norm}.`);
  }
  if (!user.transactions) user.transactions = [];
  if (reference && user.transactions.some((t) => t.reference === reference && t.type === 'ADMIN_REFUND')) {
    return user;
  }

  const baseBalance = Math.max(0, Number(user.walletBalance || 0));
  user.walletBalance = +(baseBalance + safeAmount).toFixed(2);
  user.updatedAt = new Date().toISOString();

  user.transactions.unshift({
    id: `rfd-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toISOString(),
    amount: safeAmount,
    type: 'ADMIN_REFUND',
    status: 'SUCCESS',
    provider: user.defaultPaymentMethod === 'MASTERCARD' ? 'CARD' : 'MOMO',
    reference,
    description: `Refund: ${reason}`,
    stationName,
  });

  if (user.transactions.length > 500) user.transactions.splice(500);
  saveUsersToDisk();
  return user;
}

/**
 * Deduct funds from a driver's available Wilpower wallet after issuing a Paystack refund back to their MoMo / Card.
 * Refuses to deduct more than the driver's available balance so spent energy cannot be double-claimed.
 */
export function debitUserWalletForPaystackRefund(
  phoneNumber: string,
  amountGhs: number,
  reason: string,
  reference: string
): UserProfile {
  const safeAmount = Math.max(0, +Number(amountGhs || 0).toFixed(2));
  if (safeAmount <= 0) {
    throw new Error('Refund amount must be greater than GH₵ 0.00.');
  }
  const norm = normalizeGhanaPhoneNumber(phoneNumber);
  const user = USERS_DB.get(norm) || findUserByAccountOrPaymentPhone(phoneNumber);
  if (!user) {
    throw new Error(`No registered Wilpower account found for ${norm}.`);
  }
  if (!user.transactions) user.transactions = [];
  if (reference && user.transactions.some((t) => t.reference === reference && t.type === 'PAYSTACK_REFUND')) {
    return user;
  }

  const baseBalance = Math.max(0, Number(user.walletBalance || 0));
  if (safeAmount > baseBalance + 0.001) {
    throw new Error(
      `Cannot reverse GH₵ ${safeAmount.toFixed(2)} to MoMo/Card because the driver only has GH₵ ${baseBalance.toFixed(2)} available in their wallet.`
    );
  }
  user.walletBalance = Math.max(0, +(baseBalance - safeAmount).toFixed(2));
  user.updatedAt = new Date().toISOString();

  user.transactions.unshift({
    id: `psrfd-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toISOString(),
    amount: safeAmount,
    type: 'PAYSTACK_REFUND',
    status: 'SUCCESS',
    provider: user.defaultPaymentMethod === 'MASTERCARD' ? 'CARD' : 'MOMO',
    reference,
    description: `Refunded to MoMo / Card: ${reason}`,
  });

  if (user.transactions.length > 500) user.transactions.splice(500);
  saveUsersToDisk();
  return user;
}

/**
 * Place security pre-authorization hold on driver wallet when session starts
 */
export function holdUserEscrow(
  phoneNumber: string,
  holdAmount: number,
  stationName: string
): { success: boolean; availableBalance: number; heldEscrow: number; error?: string } {
  if (!phoneNumber || !phoneNumber.trim()) {
    return {
      success: false,
      availableBalance: 0,
      heldEscrow: 0,
      error: 'Please sign in with your registered phone number before starting a session.',
    };
  }
  const safeHold = Math.max(0, +Number(holdAmount || 0).toFixed(2));
  const norm = normalizeGhanaPhoneNumber(phoneNumber);
  const user = USERS_DB.get(norm);
  if (!user) {
    return {
      success: false,
      availableBalance: 0,
      heldEscrow: 0,
      error: 'Driver account not found. Please sign in with your registered profile first.',
    };
  }

  const currentBal = Math.max(0, Number(user.walletBalance || 0));
  if (safeHold <= 0 || currentBal < safeHold) {
    return {
      success: false,
      availableBalance: currentBal,
      heldEscrow: Math.max(0, Number(user.heldEscrow || 0)),
      error: `Insufficient wallet balance for pre-auth hold. Required: GH₵ ${safeHold.toFixed(2)}, Available: GH₵ ${currentBal.toFixed(2)}`,
    };
  }

  user.walletBalance = Math.max(0, +(currentBal - safeHold).toFixed(2));
  user.heldEscrow = +(Math.max(0, Number(user.heldEscrow || 0)) + safeHold).toFixed(2);
  user.updatedAt = new Date().toISOString();

  if (!user.transactions) user.transactions = [];
  user.transactions.unshift({
    id: `hold-${Date.now()}`,
    timestamp: new Date().toISOString(),
    amount: safeHold,
    type: 'PREAUTH_HOLD',
    status: 'SUCCESS',
    provider: user.defaultPaymentMethod === 'MASTERCARD' ? 'CARD' : 'MOMO',
    reference: `PREAUTH-${Date.now()}`,
    description: `Security hold of GH₵ ${safeHold.toFixed(2)} at ${stationName}`,
  });

  if (user.transactions.length > 500) user.transactions.pop();
  saveUsersToDisk();

  return {
    success: true,
    availableBalance: user.walletBalance,
    heldEscrow: user.heldEscrow,
  };
}

/**
 * Settle actual charging session costs against escrow hold and release unspent balance
 */
export function settleAndReleaseEscrow(
  phoneNumber: string,
  actualCost: number,
  holdAmount: number,
  sessionDetails: { sessionId: string; kwhDelivered: number; stationName?: string }
): { success: boolean; availableBalance: number; heldEscrow: number; user?: UserProfile; error?: string } {
  if (!phoneNumber || !phoneNumber.trim()) {
    return {
      success: false,
      availableBalance: 0,
      heldEscrow: 0,
      error: 'No driver phone linked to this session.',
    };
  }

  const norm = normalizeGhanaPhoneNumber(phoneNumber);
  const user = USERS_DB.get(norm);
  if (!user) {
    return {
      success: false,
      availableBalance: 0,
      heldEscrow: 0,
      error: 'No registered driver wallet matched for session settlement.',
    };
  }

  // Strict guard: never settle/deduct from a driver who has no active escrow hold
  const currentHeld = Math.max(0, Number(user.heldEscrow || 0));
  if (currentHeld <= 0) {
    return {
      success: false,
      availableBalance: Math.max(0, Number(user.walletBalance || 0)),
      heldEscrow: 0,
      user,
      error: 'No active escrow hold on this account; skipping settlement.',
    };
  }

  // Idempotency guard: never settle the same session twice
  const stmtRef = `STMT-${sessionDetails.sessionId}`;
  if ((user.transactions || []).some((t) => t.reference === stmtRef)) {
    return {
      success: true,
      availableBalance: Math.max(0, Number(user.walletBalance || 0)),
      heldEscrow: currentHeld,
      user,
    };
  }

  const effectiveHold = Math.min(currentHeld, Math.max(0, +Number(holdAmount || 0).toFixed(2)));
  const safeCost = Math.max(0, +Number(actualCost || 0).toFixed(2));
  const currentBal = Math.max(0, Number(user.walletBalance || 0));

  // Release preauth hold
  user.heldEscrow = Math.max(0, +(currentHeld - effectiveHold).toFixed(2));

  // Settle difference and strictly enforce prepaid floor (>= GH₵ 0.00)
  const refund = +(effectiveHold - safeCost).toFixed(2);
  if (refund >= 0) {
    user.walletBalance = +(currentBal + refund).toFixed(2);
  } else {
    user.walletBalance = Math.max(0, +(currentBal - (safeCost - effectiveHold)).toFixed(2));
  }
  user.updatedAt = new Date().toISOString();

  if (!user.transactions) user.transactions = [];
  if (refund > 0) {
    user.transactions.unshift({
      id: `rel-${Date.now()}`,
      timestamp: new Date().toISOString(),
      amount: refund,
      type: 'PREAUTH_RELEASE',
      status: 'RELEASED',
      provider: user.defaultPaymentMethod === 'MASTERCARD' ? 'CARD' : 'MOMO',
      reference: `REL-${Date.now()}`,
      description: `Unused hold returned: GH₵ ${refund.toFixed(2)} (from GH₵ ${effectiveHold.toFixed(2)} hold)`,
    });
  }

  user.transactions.unshift({
    id: `settle-${Date.now()}`,
    timestamp: new Date().toISOString(),
    amount: safeCost,
    type: 'CHARGE_SETTLEMENT',
    status: 'SUCCESS',
    provider: user.defaultPaymentMethod === 'MASTERCARD' ? 'CARD' : 'MOMO',
    reference: stmtRef,
    description: `Settlement: ${sessionDetails.kwhDelivered.toFixed(2)} kWh consumed (GH₵ ${safeCost.toFixed(2)})`,
    kwhDelivered: Number(Math.max(0, sessionDetails.kwhDelivered).toFixed(2)),
    stationName: sessionDetails.stationName,
  });

  if (user.transactions.length > 500) user.transactions.splice(500);
  saveUsersToDisk();

  return {
    success: true,
    availableBalance: user.walletBalance,
    heldEscrow: user.heldEscrow,
    user,
  };
}


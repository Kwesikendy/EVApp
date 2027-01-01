var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// server.ts
var server_exports = {};
__export(server_exports, {
  IDLE_FEE_PER_MIN_GHS: () => IDLE_FEE_PER_MIN_GHS,
  IDLE_GRACE_MINUTES: () => IDLE_GRACE_MINUTES,
  MAX_IDLE_FEE_GHS: () => MAX_IDLE_FEE_GHS,
  default: () => server_default
});
module.exports = __toCommonJS(server_exports);
var import_config = require("dotenv/config");
var import_http = __toESM(require("http"), 1);
var import_express = __toESM(require("express"), 1);
var import_path10 = __toESM(require("path"), 1);
var import_fs10 = __toESM(require("fs"), 1);

// server/auth.ts
var import_pg = require("pg");
var import_promise = __toESM(require("mysql2/promise"), 1);
var import_fs = __toESM(require("fs"), 1);
var import_path = __toESM(require("path"), 1);
var import_os = __toESM(require("os"), 1);
var import_crypto = __toESM(require("crypto"), 1);
var OTP_STORE = /* @__PURE__ */ new Map();
function extractTransactionKwh(tx) {
  if (typeof tx.kwhDelivered === "number" && Number.isFinite(tx.kwhDelivered) && tx.kwhDelivered > 0) {
    return Number(tx.kwhDelivered.toFixed(2));
  }
  const match = String(tx.description || "").match(/(\d+(?:\.\d+)?)\s*kWh/i);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) return Number(parsed.toFixed(2));
  }
  return 0;
}
var SEED_FILE = import_path.default.join(process.cwd(), "data", "users.json");
var DATA_DIR = process.env.VERCEL ? import_path.default.join("/tmp", "xcharge-data") : process.cwd().includes("hbuilds") ? import_path.default.join(import_os.default.homedir(), ".wilpower-data") : import_path.default.join(process.cwd(), "data");
var USERS_FILE = import_path.default.join(DATA_DIR, "users.json");
var OTP_FILE = import_path.default.join(DATA_DIR, "otps.json");
function getDeterministicOtp(phone, windowOffset = 0) {
  const normalized = normalizeGhanaPhoneNumber(phone);
  const window = Math.floor(Date.now() / (5 * 60 * 1e3)) + windowOffset;
  const secretRaw = process.env.OTP_SECRET || process.env.MOOLRE_VAS_KEY || "xcharge-auth-stateless-hmac-seed-2025-accra-gh";
  const secret = secretRaw.replace(/^["']|["']$/g, "").trim();
  const hmac = import_crypto.default.createHmac("sha256", secret);
  hmac.update(`otp:${normalized}:${window}`);
  const hash = hmac.digest("hex");
  const intVal = parseInt(hash.substring(0, 8), 16) % 9e5 + 1e5;
  return intVal.toString();
}
function saveOtpToStorage(normalized, record) {
  OTP_STORE.set(normalized, record);
  try {
    if (!import_fs.default.existsSync(DATA_DIR)) {
      import_fs.default.mkdirSync(DATA_DIR, { recursive: true });
    }
    let map = {};
    if (import_fs.default.existsSync(OTP_FILE)) {
      try {
        map = JSON.parse(import_fs.default.readFileSync(OTP_FILE, "utf-8"));
      } catch {
      }
    }
    map[normalized] = record;
    import_fs.default.writeFileSync(OTP_FILE, JSON.stringify(map), "utf-8");
  } catch {
  }
}
function getOtpFromStorage(normalized) {
  const mem = OTP_STORE.get(normalized);
  if (mem) return mem;
  try {
    if (import_fs.default.existsSync(OTP_FILE)) {
      const map = JSON.parse(import_fs.default.readFileSync(OTP_FILE, "utf-8"));
      if (map[normalized]) {
        OTP_STORE.set(normalized, map[normalized]);
        return map[normalized];
      }
    }
  } catch {
  }
  return void 0;
}
function loadUsersFromDisk() {
  const map = /* @__PURE__ */ new Map();
  try {
    const fileToRead = import_fs.default.existsSync(USERS_FILE) ? USERS_FILE : import_fs.default.existsSync(SEED_FILE) ? SEED_FILE : null;
    if (fileToRead) {
      const content = import_fs.default.readFileSync(fileToRead, "utf-8");
      const records = JSON.parse(content);
      if (Array.isArray(records)) {
        for (const user of records) {
          if (user && user.phoneNumber) {
            if (/^Driver \d{4}$/.test(user.displayName || "")) {
              user.displayName = "Wilpower Driver";
            }
            if (Array.isArray(user.registeredVehicles)) {
              user.registeredVehicles = user.registeredVehicles.filter(
                (v) => !/^(GX \d{4} - 24|GW 4821 - 24)$/.test(String(v?.licensePlate || "").trim())
              );
            }
            map.set(normalizeGhanaPhoneNumber(user.phoneNumber), user);
          }
        }
      }
    }
  } catch (err) {
    console.warn("[XCharge DB] Could not read users.json, using defaults:", err);
  }
  return map;
}
var pgPool = null;
var pgReady = false;
var mysqlPool = null;
var mysqlReady = false;
var lastDbError = null;
var dbRetryTimer = null;
function cleanEnv(val) {
  return (val || "").replace(/^["']|["']$/g, "").trim();
}
function getDatabaseUrl() {
  return cleanEnv(process.env.DATABASE_URL);
}
function ensureMysqlPool() {
  const url = getDatabaseUrl();
  const host = cleanEnv(process.env.MYSQL_HOST);
  const user = cleanEnv(process.env.MYSQL_USER);
  const password = cleanEnv(process.env.MYSQL_PASSWORD);
  const database = cleanEnv(process.env.MYSQL_DATABASE);
  const port = Number(cleanEnv(process.env.MYSQL_PORT) || "3306");
  if (url && /^mysql:\/\//i.test(url)) {
    if (!mysqlPool) {
      mysqlPool = import_promise.default.createPool({ uri: url, waitForConnections: true, connectionLimit: 2, connectTimeout: 8e3 });
    }
    return mysqlPool;
  }
  if (host && user && database) {
    if (!mysqlPool) {
      mysqlPool = import_promise.default.createPool({
        host,
        port: Number.isFinite(port) ? port : 3306,
        user,
        password,
        database,
        waitForConnections: true,
        connectionLimit: 2,
        connectTimeout: 8e3
      });
    }
    return mysqlPool;
  }
  return null;
}
function ensurePgPool() {
  const url = getDatabaseUrl();
  if (!url || !/^postgres(ql)?:\/\//i.test(url)) return null;
  if (!pgPool) {
    pgPool = new import_pg.Pool({
      connectionString: url,
      ssl: url.includes("localhost") || url.includes("127.0.0.1") ? false : { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 3e4
    });
    pgPool.on("error", (err) => {
      console.error("[Wilpower DB] Postgres pool error:", err.message);
    });
  }
  return pgPool;
}
function sanitizeUserWallet(user) {
  let changed = false;
  if (!Number.isFinite(user.heldEscrow) || (user.heldEscrow || 0) < 0) {
    user.heldEscrow = 0;
    changed = true;
  }
  const bal = Number(user.walletBalance);
  const txs = Array.isArray(user.transactions) ? user.transactions : [];
  const holdCount = txs.filter((t) => t.type === "PREAUTH_HOLD").length;
  const settleCount = txs.filter((t) => t.type === "CHARGE_SETTLEMENT" || t.type === "PREAUTH_RELEASE").length;
  if (!Number.isFinite(bal) || bal < 0) {
    if (holdCount === 0 && settleCount > 0) {
      const cleanTxs = txs.filter(
        (t) => t.type !== "CHARGE_SETTLEMENT" && t.type !== "PREAUTH_RELEASE"
      );
      const legitimateTopups = cleanTxs.filter((t) => t.type === "TOPUP" && t.status === "SUCCESS").reduce((sum, t) => sum + Math.max(0, Number(t.amount) || 0), 0);
      user.transactions = cleanTxs;
      user.walletBalance = Math.max(0, +legitimateTopups.toFixed(2));
      user.heldEscrow = 0;
      user.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      console.warn(
        `[Wilpower DB] Repaired orphaned settlements for ${user.phoneNumber}: restored wallet to GH\u20B5 ${user.walletBalance.toFixed(2)}`
      );
      return true;
    }
    user.walletBalance = 0;
    user.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    console.warn(`[Wilpower DB] Clamped negative wallet balance to GH\u20B5 0.00 for ${user.phoneNumber}`);
    changed = true;
  }
  return changed;
}
async function initUserStore() {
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
      const [rows] = await mPool.query("SELECT phone_number, data FROM wilpower_users");
      let loaded = 0;
      const repaired = [];
      for (const row of rows) {
        try {
          const user = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
          if (user && user.phoneNumber) {
            if (sanitizeUserWallet(user)) {
              repaired.push(user);
            }
            USERS_DB.set(normalizeGhanaPhoneNumber(user.phoneNumber), user);
            loaded++;
          }
        } catch {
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
    } catch (err) {
      lastDbError = String(err?.message || err || "MySQL connection failed");
      console.error("[Wilpower DB] MySQL init failed (falling back):", lastDbError);
      try {
        await mPool.end();
      } catch {
      }
      mysqlPool = null;
      if (!dbRetryTimer) {
        dbRetryTimer = setInterval(() => {
          if (!mysqlReady && !pgReady) {
            void initUserStore();
          }
        }, 3e4);
      }
    }
  }
  const pool = ensurePgPool();
  if (!pool) {
    console.log("[Wilpower DB] No cloud DB configured; using local disk store:", USERS_FILE);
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
    const result = await pool.query("SELECT phone_number, data FROM wilpower_users");
    let loaded = 0;
    const repaired = [];
    for (const row of result.rows) {
      const user = row.data;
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
  } catch (err) {
    console.error("[Wilpower DB] Postgres init failed (falling back to local disk):", err?.message || err);
  }
}
function getActiveDatabaseMode() {
  if (mysqlReady) return "mysql";
  if (pgReady) return "postgres";
  return "local-json";
}
function syncUsersToCloudDb(users) {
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
        } catch (err) {
          console.error("[Wilpower DB] Failed to upsert user to MySQL:", key, err?.message || err);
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
        } catch (err) {
          console.error("[Wilpower DB] Failed to upsert user to Postgres:", key, err?.message || err);
        }
      }
    })();
  }
}
function saveUsersToDisk() {
  const list = Array.from(USERS_DB.values());
  try {
    if (!import_fs.default.existsSync(DATA_DIR)) {
      import_fs.default.mkdirSync(DATA_DIR, { recursive: true });
    }
    import_fs.default.writeFileSync(USERS_FILE, JSON.stringify(list, null, 2), "utf-8");
  } catch (err) {
    console.error("[XCharge DB] Failed to persist users to disk:", err);
  }
  syncUsersToCloudDb(list);
}
var USERS_DB = loadUsersFromDisk();
function normalizeGhanaPhoneNumber(rawPhone) {
  if (!rawPhone) return "";
  const digits = rawPhone.replace(/\D/g, "");
  if (digits.startsWith("2330") && digits.length === 13) {
    return `+233${digits.substring(4)}`;
  }
  if (digits.startsWith("233") && digits.length === 12) {
    return `+${digits}`;
  }
  if (digits.startsWith("0") && digits.length === 10) {
    return `+233${digits.substring(1)}`;
  }
  if (digits.length === 9) {
    return `+233${digits}`;
  }
  return rawPhone.trim();
}
var PRODUCTION_MOOLRE_SENDER_ID = "Wilpower";
var PLAY_REVIEWER_PHONE = normalizeGhanaPhoneNumber(process.env.PLAY_REVIEWER_PHONE || "+233550000100");
var PLAY_REVIEWER_OTP = (process.env.PLAY_REVIEWER_OTP || "246810").trim();
async function sendOtp(phoneNumber, mode) {
  const normalized = normalizeGhanaPhoneNumber(phoneNumber);
  if (PLAY_REVIEWER_PHONE && normalized === PLAY_REVIEWER_PHONE) {
    saveOtpToStorage(normalized, {
      code: PLAY_REVIEWER_OTP,
      expiresAt: Date.now() + 60 * 60 * 1e3,
      attempts: 0
    });
    return {
      success: true,
      message: `Verification code ready for ${normalized}`
    };
  }
  if (mode === "login" && !USERS_DB.has(normalized)) {
    return {
      success: false,
      code: "ACCOUNT_NOT_FOUND",
      error: "No Wilpower account found for this phone number. Please create a profile first."
    };
  }
  const code = getDeterministicOtp(normalized, 0);
  const expiresAt = Date.now() + 15 * 60 * 1e3;
  saveOtpToStorage(normalized, {
    code,
    expiresAt,
    attempts: 0
  });
  const moolreVasKey = (process.env.MOOLRE_VAS_KEY || process.env.MOOLRE_API_KEY || "").replace(/^["']|["']$/g, "").trim();
  const moolreSenderId = (process.env.MOOLRE_SENDER_ID || PRODUCTION_MOOLRE_SENDER_ID).replace(/^["']|["']$/g, "").trim();
  const rawRecipient = normalized.startsWith("+") ? normalized.substring(1) : normalized;
  if (moolreVasKey) {
    try {
      const messageText = `Your Wilpower EV code is ${code}. Valid for 5 minutes.`;
      async function dispatchMoolre(sender) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8e3);
        try {
          const postRes = await fetch("https://api.moolre.com/open/sms/send", {
            method: "POST",
            headers: {
              "X-API-VASKEY": moolreVasKey,
              "Content-Type": "application/json",
              "Accept": "application/json"
            },
            body: JSON.stringify({
              type: 1,
              senderid: sender,
              messages: [{ recipient: rawRecipient, message: messageText }]
            }),
            signal: controller.signal
          });
          const postData = await postRes.json().catch(() => null);
          if (postData && postData.status === 1) return postData;
          const url = new URL("https://api.moolre.com/open/sms/send");
          url.searchParams.append("type", "1");
          url.searchParams.append("senderid", sender);
          url.searchParams.append("recipient", rawRecipient);
          url.searchParams.append("message", messageText);
          const getRes = await fetch(url.toString(), {
            method: "GET",
            headers: { "X-API-VASKEY": moolreVasKey, "Accept": "application/json" },
            signal: controller.signal
          });
          return await getRes.json().catch(() => postData);
        } finally {
          clearTimeout(timeoutId);
        }
      }
      let data = await dispatchMoolre(moolreSenderId);
      console.log(`[Moolre SMS Gateway] Dispatched to ${normalized} (sender=${moolreSenderId}):`, data);
      if (data && data.code === "ASMS07" && moolreSenderId !== "Business_Ad") {
        data = await dispatchMoolre("Business_Ad");
        console.log(`[Moolre SMS Gateway Retry] Dispatched to ${normalized}:`, data);
      }
      if (data && data.status === 1) {
        return {
          success: true,
          message: `Verification SMS sent via Wilpower to ${normalized}`
        };
      }
      console.warn(`[Moolre SMS Gateway Notice]:`, data);
      return {
        success: false,
        error: data?.message || "SMS delivery failed. Please try again.",
        code: data?.code || "SMS_ERROR"
      };
    } catch (err) {
      console.error("[Moolre SMS Gateway Error]", err);
      return {
        success: false,
        error: `SMS gateway unavailable: ${err.message}`
      };
    }
  }
  return {
    success: false,
    error: "SMS gateway is not configured."
  };
}
function verifyOtp(phoneNumber, inputCode, metadata, mode) {
  const normalized = normalizeGhanaPhoneNumber(phoneNumber);
  const trimmedCode = (inputCode || "").trim();
  const record = getOtpFromStorage(normalized);
  const codeNow = getDeterministicOtp(normalized, 0);
  const codePrev = getDeterministicOtp(normalized, -1);
  const codePrev2 = getDeterministicOtp(normalized, -2);
  const codePrev3 = getDeterministicOtp(normalized, -3);
  const codeNext = getDeterministicOtp(normalized, 1);
  const isDeterministicMatch = trimmedCode === codeNow || trimmedCode === codePrev || trimmedCode === codePrev2 || trimmedCode === codePrev3 || trimmedCode === codeNext;
  const isRecordMatch = record && record.code === trimmedCode && Date.now() <= record.expiresAt;
  const isPlayReviewer = Boolean(PLAY_REVIEWER_PHONE && normalized === PLAY_REVIEWER_PHONE && trimmedCode === PLAY_REVIEWER_OTP);
  if (!isDeterministicMatch && !isRecordMatch && !isPlayReviewer) {
    if (record) {
      record.attempts = (record.attempts || 0) + 1;
      if (record.attempts >= 5) {
        OTP_STORE.delete(normalized);
        return { success: false, error: "Too many incorrect attempts. Please request a new code." };
      }
      return { success: false, error: `Invalid verification code. ${5 - record.attempts} attempts remaining.` };
    }
    return { success: false, error: "Invalid verification code. Please check the code in your SMS and try again." };
  }
  OTP_STORE.delete(normalized);
  let user = USERS_DB.get(normalized);
  if (!user) {
    if (mode === "login" && !isPlayReviewer) {
      return {
        success: false,
        code: "ACCOUNT_NOT_FOUND",
        error: "No Wilpower account found for this phone number. Please create a profile first."
      };
    }
    if (!isPlayReviewer && !metadata?.displayName?.trim()) {
      return {
        success: false,
        code: "PROFILE_REQUIRED",
        error: "Please create a profile with your full name before signing in."
      };
    }
    const rawVehicleName = (metadata?.vehicleName || "").trim();
    const vehicleParts = rawVehicleName ? rawVehicleName.split(/\s+/) : [];
    const make = vehicleParts.length > 0 ? vehicleParts[0] : "EV";
    const model = vehicleParts.length > 1 ? vehicleParts.slice(1).join(" ") : rawVehicleName ? "EV" : "Vehicle";
    const batteryCapacityKwh = typeof metadata?.batteryCapacityKwh === "number" && Number.isFinite(metadata.batteryCapacityKwh) && metadata.batteryCapacityKwh > 0 ? metadata.batteryCapacityKwh : 60.5;
    const validConnectors = ["GB/T", "CCS2", "Type2", "CHAdeMO"];
    const connectorType = metadata?.connectorType && validConnectors.includes(metadata.connectorType) ? metadata.connectorType : "GB/T";
    let defaultPayment = "MTN_MOMO";
    if (metadata?.selectedGateway === "telecel") {
      defaultPayment = "TELECEL_CASH";
    } else if (metadata?.selectedGateway === "card") {
      defaultPayment = "MASTERCARD";
    }
    const hasVehicleInfo = Boolean(rawVehicleName || metadata?.vehiclePlate?.trim());
    const normalizedPaymentPhone = metadata?.paymentPhoneNumber?.trim() ? normalizeGhanaPhoneNumber(metadata.paymentPhoneNumber.trim()) : normalized;
    user = {
      id: `usr-gh-${Date.now().toString(36)}`,
      phoneNumber: normalized,
      paymentPhoneNumber: normalizedPaymentPhone,
      displayName: metadata?.displayName || (isPlayReviewer ? "Play Store Reviewer" : "Account Holder"),
      email: metadata?.email || (isPlayReviewer ? "reviewer@wilpowerevhub.com" : ""),
      walletBalance: 0,
      heldEscrow: 0,
      defaultPaymentMethod: defaultPayment,
      registeredVehicles: hasVehicleInfo ? [
        {
          id: `veh-${Date.now().toString(36)}`,
          make,
          model,
          year: (/* @__PURE__ */ new Date()).getFullYear(),
          batteryCapacityKwh,
          connectorType,
          licensePlate: metadata?.vehiclePlate?.trim() || "",
          isDefault: true
        }
      ] : [],
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    USERS_DB.set(normalized, user);
    saveUsersToDisk();
  } else if (metadata && (metadata.displayName || metadata.email || metadata.vehicleName || metadata.vehiclePlate)) {
    if (metadata.displayName && metadata.displayName !== "Wilpower Driver") {
      user.displayName = metadata.displayName;
    }
    if (metadata.email) user.email = metadata.email;
    if ((metadata.vehicleName || metadata.vehiclePlate) && (!user.registeredVehicles || user.registeredVehicles.length === 0)) {
      const rawVehicleName = (metadata.vehicleName || "").trim();
      const vehicleParts = rawVehicleName ? rawVehicleName.split(/\s+/) : [];
      const validConnectors = ["GB/T", "CCS2", "Type2", "CHAdeMO"];
      const connectorType = metadata.connectorType && validConnectors.includes(metadata.connectorType) ? metadata.connectorType : "GB/T";
      user.registeredVehicles = [
        {
          id: `veh-${Date.now().toString(36)}`,
          make: vehicleParts.length > 0 ? vehicleParts[0] : "EV",
          model: vehicleParts.length > 1 ? vehicleParts.slice(1).join(" ") : rawVehicleName ? "EV" : "Driver Vehicle",
          year: (/* @__PURE__ */ new Date()).getFullYear(),
          batteryCapacityKwh: typeof metadata.batteryCapacityKwh === "number" && Number.isFinite(metadata.batteryCapacityKwh) && metadata.batteryCapacityKwh > 0 ? metadata.batteryCapacityKwh : 60.5,
          connectorType,
          licensePlate: metadata.vehiclePlate?.trim() || "",
          isDefault: true
        }
      ];
    }
    user.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    USERS_DB.set(normalized, user);
    saveUsersToDisk();
  }
  return { success: true, user };
}
function getUserProfile(phoneNumber) {
  const normalized = normalizeGhanaPhoneNumber(phoneNumber);
  return USERS_DB.get(normalized);
}
function setUserWalletBalance(phoneNumber, newBalance, note = "Admin balance adjustment") {
  const norm = normalizeGhanaPhoneNumber(phoneNumber);
  const user = USERS_DB.get(norm);
  if (!user) return void 0;
  user.walletBalance = Math.max(0, +Number(newBalance).toFixed(2));
  user.heldEscrow = 0;
  user.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  if (!user.transactions) user.transactions = [];
  user.transactions.unshift({
    id: `adj-${Date.now()}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    amount: user.walletBalance,
    type: "TOPUP",
    status: "SUCCESS",
    provider: "MOMO",
    reference: `ADMIN-ADJ-${Date.now().toString(36).toUpperCase()}`,
    description: note
  });
  if (user.transactions.length > 500) user.transactions.splice(500);
  saveUsersToDisk();
  return user;
}
function getAllUsers() {
  return Array.from(USERS_DB.values()).sort(
    (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
  );
}
function updateUserProfile(phoneNumber, updates) {
  const normalized = normalizeGhanaPhoneNumber(phoneNumber);
  const existing = USERS_DB.get(normalized);
  if (!existing) return null;
  const updated = {
    ...existing,
    ...updates,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  USERS_DB.set(normalized, updated);
  saveUsersToDisk();
  return updated;
}
function getUserWallet(phoneNumber) {
  const norm = phoneNumber ? normalizeGhanaPhoneNumber(phoneNumber) : "";
  const user = norm ? USERS_DB.get(norm) : void 0;
  if (!user) {
    return {
      userId: norm ? `usr-gh-${norm.replace(/\D/g, "")}` : "guest",
      currency: "GHS",
      availableBalance: 0,
      heldBalance: 0,
      momoProvider: "MTN",
      phoneNumber: norm,
      transactions: []
    };
  }
  const defaultProvider = user.defaultPaymentMethod === "TELECEL_CASH" ? "TELECEL" : user.defaultPaymentMethod === "MASTERCARD" ? "CARD" : "MTN";
  if (user.walletBalance < 0 || !Number.isFinite(user.walletBalance)) {
    sanitizeUserWallet(user);
  }
  return {
    userId: user.id,
    currency: "GHS",
    availableBalance: Math.max(0, Number(user.walletBalance || 0)),
    heldBalance: Math.max(0, Number(user.heldEscrow || 0)),
    momoProvider: defaultProvider,
    phoneNumber: user.phoneNumber,
    transactions: user.transactions || []
  };
}
function findUserByAccountOrPaymentPhone(rawPhone) {
  const norm = normalizeGhanaPhoneNumber(rawPhone);
  const direct = USERS_DB.get(norm);
  if (direct) return direct;
  for (const user of USERS_DB.values()) {
    if (user.paymentPhoneNumber && normalizeGhanaPhoneNumber(user.paymentPhoneNumber) === norm) {
      return user;
    }
  }
  return void 0;
}
function creditUserWallet(phoneNumber, amount, description, reference, provider, accountPhoneNumber) {
  const safeAmount = Math.max(0, +Number(amount || 0).toFixed(2));
  const user = (accountPhoneNumber ? USERS_DB.get(normalizeGhanaPhoneNumber(accountPhoneNumber)) : void 0) || findUserByAccountOrPaymentPhone(phoneNumber);
  if (!user) {
    throw new Error(
      `No registered Wilpower account found for ${normalizeGhanaPhoneNumber(accountPhoneNumber || phoneNumber)}. Payments can only be credited to an existing registered account.`
    );
  }
  if (!user.transactions) user.transactions = [];
  if (reference && user.transactions.some((t) => t.reference === reference && t.type === "TOPUP")) {
    return user;
  }
  const baseBalance = Math.max(0, Number(user.walletBalance || 0));
  user.walletBalance = +(baseBalance + safeAmount).toFixed(2);
  user.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  user.transactions.unshift({
    id: `tx-${Date.now()}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    amount: safeAmount,
    type: "TOPUP",
    status: "SUCCESS",
    provider,
    reference,
    description
  });
  if (user.transactions.length > 500) user.transactions.pop();
  saveUsersToDisk();
  return user;
}
function issueWalletRefundToUser(phoneNumber, amountGhs, reason, reference, stationName) {
  const safeAmount = Math.max(0, +Number(amountGhs || 0).toFixed(2));
  if (safeAmount <= 0) {
    throw new Error("Refund amount must be greater than GH\u20B5 0.00.");
  }
  const norm = normalizeGhanaPhoneNumber(phoneNumber);
  const user = USERS_DB.get(norm) || findUserByAccountOrPaymentPhone(phoneNumber);
  if (!user) {
    throw new Error(`No registered Wilpower account found for ${norm}.`);
  }
  if (!user.transactions) user.transactions = [];
  if (reference && user.transactions.some((t) => t.reference === reference && t.type === "ADMIN_REFUND")) {
    return user;
  }
  const baseBalance = Math.max(0, Number(user.walletBalance || 0));
  user.walletBalance = +(baseBalance + safeAmount).toFixed(2);
  user.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  user.transactions.unshift({
    id: `rfd-${Date.now()}-${Math.floor(Math.random() * 1e3)}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    amount: safeAmount,
    type: "ADMIN_REFUND",
    status: "SUCCESS",
    provider: user.defaultPaymentMethod === "MASTERCARD" ? "CARD" : "MOMO",
    reference,
    description: `Refund: ${reason}`,
    stationName
  });
  if (user.transactions.length > 500) user.transactions.splice(500);
  saveUsersToDisk();
  return user;
}
function debitUserWalletForPaystackRefund(phoneNumber, amountGhs, reason, reference) {
  const safeAmount = Math.max(0, +Number(amountGhs || 0).toFixed(2));
  if (safeAmount <= 0) {
    throw new Error("Refund amount must be greater than GH\u20B5 0.00.");
  }
  const norm = normalizeGhanaPhoneNumber(phoneNumber);
  const user = USERS_DB.get(norm) || findUserByAccountOrPaymentPhone(phoneNumber);
  if (!user) {
    throw new Error(`No registered Wilpower account found for ${norm}.`);
  }
  if (!user.transactions) user.transactions = [];
  if (reference && user.transactions.some((t) => t.reference === reference && t.type === "PAYSTACK_REFUND")) {
    return user;
  }
  const baseBalance = Math.max(0, Number(user.walletBalance || 0));
  if (safeAmount > baseBalance + 1e-3) {
    throw new Error(
      `Cannot reverse GH\u20B5 ${safeAmount.toFixed(2)} to MoMo/Card because the driver only has GH\u20B5 ${baseBalance.toFixed(2)} available in their wallet.`
    );
  }
  user.walletBalance = Math.max(0, +(baseBalance - safeAmount).toFixed(2));
  user.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  user.transactions.unshift({
    id: `psrfd-${Date.now()}-${Math.floor(Math.random() * 1e3)}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    amount: safeAmount,
    type: "PAYSTACK_REFUND",
    status: "SUCCESS",
    provider: user.defaultPaymentMethod === "MASTERCARD" ? "CARD" : "MOMO",
    reference,
    description: `Refunded to MoMo / Card: ${reason}`
  });
  if (user.transactions.length > 500) user.transactions.splice(500);
  saveUsersToDisk();
  return user;
}
function holdUserEscrow(phoneNumber, holdAmount, stationName) {
  if (!phoneNumber || !phoneNumber.trim()) {
    return {
      success: false,
      availableBalance: 0,
      heldEscrow: 0,
      error: "Please sign in with your registered phone number before starting a session."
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
      error: "Driver account not found. Please sign in with your registered profile first."
    };
  }
  const currentBal = Math.max(0, Number(user.walletBalance || 0));
  if (safeHold <= 0 || currentBal < safeHold) {
    return {
      success: false,
      availableBalance: currentBal,
      heldEscrow: Math.max(0, Number(user.heldEscrow || 0)),
      error: `Insufficient wallet balance for pre-auth hold. Required: GH\u20B5 ${safeHold.toFixed(2)}, Available: GH\u20B5 ${currentBal.toFixed(2)}`
    };
  }
  user.walletBalance = Math.max(0, +(currentBal - safeHold).toFixed(2));
  user.heldEscrow = +(Math.max(0, Number(user.heldEscrow || 0)) + safeHold).toFixed(2);
  user.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  if (!user.transactions) user.transactions = [];
  user.transactions.unshift({
    id: `hold-${Date.now()}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    amount: safeHold,
    type: "PREAUTH_HOLD",
    status: "SUCCESS",
    provider: user.defaultPaymentMethod === "MASTERCARD" ? "CARD" : "MOMO",
    reference: `PREAUTH-${Date.now()}`,
    description: `Security hold of GH\u20B5 ${safeHold.toFixed(2)} at ${stationName}`
  });
  if (user.transactions.length > 500) user.transactions.pop();
  saveUsersToDisk();
  return {
    success: true,
    availableBalance: user.walletBalance,
    heldEscrow: user.heldEscrow
  };
}
function settleAndReleaseEscrow(phoneNumber, actualCost, holdAmount, sessionDetails) {
  if (!phoneNumber || !phoneNumber.trim()) {
    return {
      success: false,
      availableBalance: 0,
      heldEscrow: 0,
      error: "No driver phone linked to this session."
    };
  }
  const norm = normalizeGhanaPhoneNumber(phoneNumber);
  const user = USERS_DB.get(norm);
  if (!user) {
    return {
      success: false,
      availableBalance: 0,
      heldEscrow: 0,
      error: "No registered driver wallet matched for session settlement."
    };
  }
  const currentHeld = Math.max(0, Number(user.heldEscrow || 0));
  if (currentHeld <= 0) {
    return {
      success: false,
      availableBalance: Math.max(0, Number(user.walletBalance || 0)),
      heldEscrow: 0,
      user,
      error: "No active escrow hold on this account; skipping settlement."
    };
  }
  const stmtRef = `STMT-${sessionDetails.sessionId}`;
  if ((user.transactions || []).some((t) => t.reference === stmtRef)) {
    return {
      success: true,
      availableBalance: Math.max(0, Number(user.walletBalance || 0)),
      heldEscrow: currentHeld,
      user
    };
  }
  const effectiveHold = Math.min(currentHeld, Math.max(0, +Number(holdAmount || 0).toFixed(2)));
  const safeCost = Math.max(0, +Number(actualCost || 0).toFixed(2));
  const currentBal = Math.max(0, Number(user.walletBalance || 0));
  user.heldEscrow = Math.max(0, +(currentHeld - effectiveHold).toFixed(2));
  const refund = +(effectiveHold - safeCost).toFixed(2);
  if (refund >= 0) {
    user.walletBalance = +(currentBal + refund).toFixed(2);
  } else {
    user.walletBalance = Math.max(0, +(currentBal - (safeCost - effectiveHold)).toFixed(2));
  }
  user.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  if (!user.transactions) user.transactions = [];
  if (refund > 0) {
    user.transactions.unshift({
      id: `rel-${Date.now()}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      amount: refund,
      type: "PREAUTH_RELEASE",
      status: "RELEASED",
      provider: user.defaultPaymentMethod === "MASTERCARD" ? "CARD" : "MOMO",
      reference: `REL-${Date.now()}`,
      description: `Unused hold returned: GH\u20B5 ${refund.toFixed(2)} (from GH\u20B5 ${effectiveHold.toFixed(2)} hold)`
    });
  }
  user.transactions.unshift({
    id: `settle-${Date.now()}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    amount: safeCost,
    type: "CHARGE_SETTLEMENT",
    status: "SUCCESS",
    provider: user.defaultPaymentMethod === "MASTERCARD" ? "CARD" : "MOMO",
    reference: stmtRef,
    description: `Settlement: ${sessionDetails.kwhDelivered.toFixed(2)} kWh consumed (GH\u20B5 ${safeCost.toFixed(2)})`,
    kwhDelivered: Number(Math.max(0, sessionDetails.kwhDelivered).toFixed(2)),
    stationName: sessionDetails.stationName
  });
  if (user.transactions.length > 500) user.transactions.splice(500);
  saveUsersToDisk();
  return {
    success: true,
    availableBalance: user.walletBalance,
    heldEscrow: user.heldEscrow,
    user
  };
}

// server/momo.ts
var PENDING_MOMO_TX = /* @__PURE__ */ new Map();
async function initiateMomoPayment(params) {
  const { amount, provider = "MTN", phoneNumber } = params;
  const normalized = normalizeGhanaPhoneNumber(phoneNumber);
  const prov = provider.toUpperCase() === "TELECEL" ? "TELECEL" : provider.toUpperCase() === "CARD" ? "CARD" : "MTN";
  const txId = `momo-req-${Date.now()}`;
  const networkRef = `GH-${prov}-${Math.floor(1e5 + Math.random() * 9e5)}`;
  const merchant = "CHARGELINK GH LTD";
  const ussdPrompt = prov === "MTN" ? `Authorize payment of GHS ${amount.toFixed(2)} to ${merchant}? Ref: ${networkRef}. Enter Mobile Money (*170#) PIN:` : prov === "TELECEL" ? `Authorize payment of GHS ${amount.toFixed(2)} to ${merchant}? Ref: ${networkRef}. Enter Telecel Cash (*110#) PIN:` : `Authorize payment of GHS ${amount.toFixed(2)} via Mastercard 3D Secure?`;
  const txRecord = {
    id: txId,
    transactionId: txId,
    networkReference: networkRef,
    phoneNumber: normalized,
    amount,
    currency: "GHS",
    provider: prov,
    status: "PENDING",
    merchantName: merchant,
    description: `${prov} MoMo Top-Up (${normalized})`,
    ussdPrompt,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  PENDING_MOMO_TX.set(txId, txRecord);
  const moolreVasKey = process.env.MOOLRE_VAS_KEY;
  if (moolreVasKey) {
    try {
      console.log(`[MoMo Switch] Forwarding live payment request to Moolre gateway for ${normalized} (GHS ${amount})`);
    } catch (err) {
      console.warn("[MoMo Switch] Gateway dispatch notice:", err.message);
    }
  }
  return {
    success: true,
    transactionId: txId,
    status: "PENDING",
    amount,
    currency: "GHS",
    provider: prov,
    phoneNumber: normalized,
    networkReference: networkRef,
    merchantName: merchant,
    ussdPrompt,
    timeoutSeconds: 60,
    timestamp: txRecord.createdAt
  };
}
function confirmMomoPayment(params) {
  const { transactionId, amount, provider = "MTN", phoneNumber } = params;
  const normalized = normalizeGhanaPhoneNumber(phoneNumber);
  const prov = provider.toUpperCase() === "TELECEL" ? "TELECEL" : provider.toUpperCase() === "CARD" ? "CARD" : "MTN";
  const approvalCode = `${prov}-AUTH-${Math.floor(1e7 + Math.random() * 9e7)}`;
  const graTaxInvoice = `GRA-ELEV-EXEMPT-${Math.floor(1e4 + Math.random() * 9e4)}`;
  let tx = PENDING_MOMO_TX.get(transactionId);
  if (!tx) {
    tx = {
      id: transactionId || `tx-${Date.now()}`,
      transactionId: transactionId || `tx-${Date.now()}`,
      networkReference: `GH-${prov}-${Math.floor(1e5 + Math.random() * 9e5)}`,
      phoneNumber: normalized,
      amount,
      currency: "GHS",
      provider: prov,
      status: "SUCCESS",
      merchantName: "CHARGELINK GH LTD",
      description: `${prov} MoMo Top-Up (${normalized}) \xB7 Approved`,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  tx.status = "SUCCESS";
  tx.approvalCode = approvalCode;
  tx.graTaxInvoice = graTaxInvoice;
  tx.completedAt = (/* @__PURE__ */ new Date()).toISOString();
  PENDING_MOMO_TX.delete(transactionId);
  const updatedUser = creditUserWallet(
    normalized,
    amount,
    `${prov} MoMo Top-Up (${normalized}) \xB7 Approved`,
    approvalCode,
    prov === "CARD" ? "CARD" : "MOMO"
  );
  return {
    success: true,
    status: "SUCCESS",
    approvalCode,
    graTaxInvoice,
    settledAmount: amount,
    currency: "GHS",
    transaction: tx,
    walletBalance: updatedUser ? updatedUser.walletBalance : amount
  };
}
function handleMomoWebhook(payload) {
  console.log("[MoMo Webhook] Incoming callback received:", payload);
  const phone = payload.phoneNumber || payload.customerPhone || payload.recipient;
  const amount = parseFloat(payload.amount || payload.value || "0");
  const txId = payload.transactionId || payload.reference || payload.orderId;
  const status = (payload.status || "success").toLowerCase();
  if (!phone || isNaN(amount) || amount <= 0) {
    return { success: false, message: "Invalid webhook payload parameters" };
  }
  const normalized = normalizeGhanaPhoneNumber(phone);
  if (status === "success" || status === "completed" || status === "approved") {
    creditUserWallet(
      normalized,
      amount,
      `Webhook Top-Up Settlement (${payload.provider || "MoMo"})`,
      txId || `WH-${Date.now()}`,
      "MOMO"
    );
    return { success: true, message: `Successfully credited GH\u20B5 ${amount.toFixed(2)} to ${normalized}`, transactionId: txId };
  }
  return { success: false, message: `Payment status ${status} does not require crediting.` };
}

// server/chargingLedger.ts
var import_fs2 = __toESM(require("fs"), 1);
var import_os2 = __toESM(require("os"), 1);
var import_path2 = __toESM(require("path"), 1);
var import_pg2 = require("pg");
var import_promise2 = __toESM(require("mysql2/promise"), 1);
var DATA_DIR2 = process.env.VERCEL ? import_path2.default.join("/tmp", "xcharge-data") : process.cwd().includes("hbuilds") ? import_path2.default.join(import_os2.default.homedir(), ".wilpower-data") : import_path2.default.join(process.cwd(), "data");
var LEDGER_FILE = import_path2.default.join(DATA_DIR2, "charging-ledger.json");
var CHARGING_RECORDS = /* @__PURE__ */ new Map();
function cleanEnv2(val) {
  return (val || "").replace(/^["']|["']$/g, "").trim();
}
var mysqlPool2 = null;
var mysqlReady2 = false;
var pgPool2 = null;
var pgReady2 = false;
var retryTimer = null;
function ensureMysqlPool2() {
  const url = cleanEnv2(process.env.DATABASE_URL);
  const host = cleanEnv2(process.env.MYSQL_HOST);
  const user = cleanEnv2(process.env.MYSQL_USER);
  const password = cleanEnv2(process.env.MYSQL_PASSWORD);
  const database = cleanEnv2(process.env.MYSQL_DATABASE);
  const port = Number(cleanEnv2(process.env.MYSQL_PORT) || "3306");
  if (url && /^mysql:\/\//i.test(url)) {
    if (!mysqlPool2) {
      mysqlPool2 = import_promise2.default.createPool({ uri: url, waitForConnections: true, connectionLimit: 2, connectTimeout: 8e3 });
    }
    return mysqlPool2;
  }
  if (host && user && database) {
    if (!mysqlPool2) {
      mysqlPool2 = import_promise2.default.createPool({
        host,
        port: Number.isFinite(port) ? port : 3306,
        user,
        password,
        database,
        waitForConnections: true,
        connectionLimit: 2,
        connectTimeout: 8e3
      });
    }
    return mysqlPool2;
  }
  return null;
}
function ensurePgPool2() {
  const url = cleanEnv2(process.env.DATABASE_URL);
  if (!url || !/^postgres(ql)?:\/\//i.test(url)) return null;
  if (!pgPool2) {
    pgPool2 = new import_pg2.Pool({
      connectionString: url,
      ssl: url.includes("localhost") || url.includes("127.0.0.1") ? false : { rejectUnauthorized: false }
    });
  }
  return pgPool2;
}
function loadFromDisk() {
  try {
    if (!import_fs2.default.existsSync(LEDGER_FILE)) return;
    const raw = import_fs2.default.readFileSync(LEDGER_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const rec of parsed) {
        if (rec && rec.id) {
          CHARGING_RECORDS.set(rec.id, rec);
        }
      }
    }
  } catch (err) {
    console.warn("[Charging Ledger] Disk load warning:", err?.message || err);
  }
}
function saveToDisk() {
  try {
    if (!import_fs2.default.existsSync(DATA_DIR2)) {
      import_fs2.default.mkdirSync(DATA_DIR2, { recursive: true });
    }
    const list = Array.from(CHARGING_RECORDS.values()).sort(
      (a, b) => new Date(b.endedAt).getTime() - new Date(a.endedAt).getTime()
    );
    const tmp = `${LEDGER_FILE}.tmp`;
    import_fs2.default.writeFileSync(tmp, JSON.stringify(list, null, 2), "utf-8");
    import_fs2.default.renameSync(tmp, LEDGER_FILE);
  } catch (err) {
    console.warn("[Charging Ledger] Disk save warning:", err?.message || err);
  }
}
function persistRecordToCloud(rec) {
  if (mysqlReady2 && mysqlPool2) {
    const pool = mysqlPool2;
    void pool.query(
      `INSERT INTO wilpower_charging_records (id, data)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = CURRENT_TIMESTAMP`,
      [rec.id, JSON.stringify(rec)]
    ).catch((err) => {
      console.error("[Charging Ledger] MySQL upsert failed:", err?.message || err);
    });
    return;
  }
  if (pgReady2 && pgPool2) {
    const pool = pgPool2;
    void pool.query(
      `INSERT INTO wilpower_charging_records (id, data, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [rec.id, JSON.stringify(rec)]
    ).catch((err) => {
      console.error("[Charging Ledger] Postgres upsert failed:", err?.message || err);
    });
  }
}
loadFromDisk();
function getLedgerSqlPools() {
  return {
    mysql: mysqlReady2 ? mysqlPool2 : null,
    pg: pgReady2 ? pgPool2 : null
  };
}
async function initChargingLedgerStore(existingUsers = []) {
  const mPool = ensureMysqlPool2();
  if (mPool) {
    try {
      await mPool.query(`
        CREATE TABLE IF NOT EXISTS wilpower_charging_records (
          id VARCHAR(128) PRIMARY KEY,
          data LONGTEXT NOT NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
      const [rows] = await mPool.query("SELECT id, data FROM wilpower_charging_records");
      let loaded = 0;
      for (const row of rows || []) {
        const rec = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
        if (rec && rec.id) {
          CHARGING_RECORDS.set(rec.id, rec);
          loaded++;
        }
      }
      mysqlReady2 = true;
      if (retryTimer) {
        clearInterval(retryTimer);
        retryTimer = null;
      }
      console.log(`[Charging Ledger] Connected to MySQL (${loaded} charging revenue records loaded).`);
    } catch (err) {
      console.warn("[Charging Ledger] MySQL init failed (using disk fallback):", err?.message || err);
      try {
        await mPool.end();
      } catch {
      }
      mysqlPool2 = null;
      if (!retryTimer) {
        retryTimer = setInterval(() => {
          if (!mysqlReady2 && !pgReady2) {
            void initChargingLedgerStore();
          }
        }, 3e4);
      }
    }
  } else {
    const pPool = ensurePgPool2();
    if (pPool) {
      try {
        await pPool.query(`
          CREATE TABLE IF NOT EXISTS wilpower_charging_records (
            id TEXT PRIMARY KEY,
            data JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
        const res = await pPool.query("SELECT id, data FROM wilpower_charging_records");
        for (const row of res.rows) {
          const rec = row.data;
          if (rec && rec.id) {
            CHARGING_RECORDS.set(rec.id, rec);
          }
        }
        pgReady2 = true;
      } catch (err) {
        console.warn("[Charging Ledger] Postgres init failed:", err?.message || err);
      }
    }
  }
  let sanitizedLegacy = 0;
  for (const [key, rec] of Array.from(CHARGING_RECORDS.entries())) {
    let dirty = false;
    const normName = rec.stationId === "CL-KSI-002" || /Station 2/i.test(rec.stationName || "") ? "Wilpower Station 2" : "Wilpower Station 1";
    if (rec.stationName !== normName) {
      rec.stationName = normName;
      dirty = true;
    }
    if (rec.reference === "STMT-ses-1797881186727") {
      if (rec.kwhDelivered !== 0 || rec.tariffPerKwh !== 5) {
        rec.kwhDelivered = 0;
        rec.tariffPerKwh = 5;
        rec.chargerKwh = void 0;
        dirty = true;
      }
    } else if (rec.reference === "STMT-ses-1797879958575" || rec.kwhDelivered > 50 && rec.amountGhs > 0 && rec.amountGhs / rec.kwhDelivered < 1) {
      const fixedKwh = Number((rec.amountGhs / 5).toFixed(2));
      if (rec.kwhDelivered !== fixedKwh || rec.tariffPerKwh !== 5) {
        rec.kwhDelivered = fixedKwh;
        rec.tariffPerKwh = 5;
        rec.chargerKwh = void 0;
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
        if (tx.type !== "CHARGE_SETTLEMENT") continue;
        const stableId = `tx-${tx.reference || tx.id}`;
        if (CHARGING_RECORDS.has(stableId)) continue;
        const duplicate = Array.from(CHARGING_RECORDS.values()).some(
          (r) => tx.reference && r.reference === tx.reference || r.id === tx.id
        );
        if (duplicate) continue;
        const rawKwh = extractTransactionKwh(tx);
        const amount = Number(tx.amount || 0);
        if (amount <= 0 && rawKwh <= 0 || /^STMT-rejected-/i.test(tx.reference || "")) continue;
        const kwh = tx.reference === "STMT-ses-1797881186727" ? 0 : tx.reference === "STMT-ses-1797879958575" || rawKwh > 50 && amount > 0 && amount / rawKwh < 1 ? Number((amount / 5).toFixed(2)) : rawKwh;
        const rec = {
          id: stableId,
          sessionId: tx.reference || tx.id,
          reference: tx.reference || tx.id,
          stationId: tx.stationName?.includes("Station 2") ? "CL-KSI-002" : "CL-KSI-001",
          stationName: tx.stationName?.includes("Station 2") ? "Wilpower Station 2" : "Wilpower Station 1",
          connectorId: 0,
          connectorLabel: "Not recorded",
          source: "APP_WALLET",
          driverName: u.displayName || u.phoneNumber,
          driverPhone: u.phoneNumber,
          kwhDelivered: Number(kwh.toFixed(3)),
          tariffPerKwh: kwh > 0 ? Number((amount / kwh).toFixed(2)) : 5,
          amountGhs: Number(amount.toFixed(2)),
          heldAmountGhs: Number(amount.toFixed(2)),
          refundedAmountGhs: 0,
          stopReason: "Remote",
          startedAt: tx.timestamp,
          endedAt: tx.timestamp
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
function recordCompletedChargingSession(params) {
  const { session, actualCost, refundedAmount, driverName } = params;
  if ((session.kwhDelivered || 0) <= 0 && actualCost <= 0) {
    return null;
  }
  const id = `chg-${session.sessionId}`;
  if (CHARGING_RECORDS.has(id)) {
    return CHARGING_RECORDS.get(id);
  }
  const source = session.isFleetSession ? "FLEET" : session.driverPhone ? "APP_WALLET" : "HARDWARE_LOCAL";
  const endedAt = (/* @__PURE__ */ new Date()).toISOString();
  const startedAt = session.startTime ? new Date(session.startTime).toISOString() : endedAt;
  const reference = `STMT-${session.sessionId}`;
  const rec = {
    id,
    sessionId: session.sessionId,
    transactionId: session.transactionId,
    reference,
    stationId: session.stationId || "CL-KSI-001",
    stationName: session.stationName || (session.stationId === "CL-KSI-002" ? "Wilpower Station 2" : "Wilpower Station 1"),
    connectorId: session.connectorId || 1,
    connectorLabel: session.connectorLabel || (session.connectorId === 2 ? "Outlet B" : "Outlet A"),
    source,
    driverName: driverName || (source === "HARDWARE_LOCAL" ? `Direct Charger (${session.idTag || "RFID"})` : source === "FLEET" ? `Fleet (${session.fleetVin || "Vehicle"})` : session.driverPhone || "Driver"),
    driverPhone: session.driverPhone ? normalizeGhanaPhoneNumber(session.driverPhone) : "",
    idTag: session.idTag,
    kwhDelivered: Number((session.kwhDelivered || 0).toFixed(3)),
    tariffPerKwh: Number((session.tariffPerKwh || 5).toFixed(2)),
    amountGhs: Number(Math.max(0, actualCost).toFixed(2)),
    heldAmountGhs: Number(Math.max(0, session.preauthHoldAmount || 0).toFixed(2)),
    refundedAmountGhs: Number(Math.max(0, refundedAmount || 0).toFixed(2)),
    stopReason: String(session.stopReason || "Remote"),
    startedAt,
    endedAt
  };
  CHARGING_RECORDS.set(rec.id, rec);
  saveToDisk();
  persistRecordToCloud(rec);
  return rec;
}
function energyOf(r) {
  return typeof r.chargerKwh === "number" ? r.chargerKwh : r.kwhDelivered;
}
function attachChargerReading(p) {
  if (!(p.meterStopWh >= p.meterStartWh)) return false;
  const cutoff = Date.now() - 6 * 60 * 60 * 1e3;
  let match;
  for (const r of CHARGING_RECORDS.values()) {
    if (r.stationId !== p.stationId || r.transactionId !== p.transactionId) continue;
    if (p.connectorId !== void 0 && r.connectorId !== p.connectorId) continue;
    if (new Date(r.endedAt).getTime() < cutoff) continue;
    if (!match || new Date(r.endedAt) > new Date(match.endedAt)) match = r;
  }
  if (!match) return false;
  const candidateKwh = Number(((p.meterStopWh - p.meterStartWh) / 1e3).toFixed(3));
  const durSec = Math.max(
    10,
    Math.round((new Date(match.endedAt).getTime() - new Date(match.startedAt).getTime()) / 1e3)
  );
  const maxPossibleKwh = Number((160 * durSec / 3600 * 1.25 + 0.5).toFixed(3));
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
function getAllChargingRecords() {
  return Array.from(CHARGING_RECORDS.values()).sort(
    (a, b) => new Date(b.endedAt).getTime() - new Date(a.endedAt).getTime()
  );
}
function getPeriodStartMs(period, nowMs) {
  const now = new Date(nowMs);
  if (period === "today") {
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  }
  if (period === "7d") {
    return nowMs - 7 * 24 * 60 * 60 * 1e3;
  }
  if (period === "30d") {
    return nowMs - 30 * 24 * 60 * 60 * 1e3;
  }
  return 0;
}
function buildChargingRevenueDashboard(allUsers, activeSessions, period = "all", connectedStationIds = [], refundRecords = []) {
  const nowMs = Date.now();
  const todayStartMs = getPeriodStartMs("today", nowMs);
  const weekStartMs = getPeriodStartMs("7d", nowMs);
  const monthStartMs = getPeriodStartMs("30d", nowMs);
  const selectedStartMs = getPeriodStartMs(period, nowMs);
  const recordsMap = /* @__PURE__ */ new Map();
  for (const r of getAllChargingRecords()) {
    recordsMap.set(r.id, r);
  }
  for (const u of allUsers) {
    for (const tx of u.transactions || []) {
      if (tx.type !== "CHARGE_SETTLEMENT") continue;
      const already = Array.from(recordsMap.values()).some(
        (r) => r.id === `tx-${tx.reference || tx.id}` || tx.reference && r.reference === tx.reference || tx.reference && r.sessionId && tx.reference.includes(r.sessionId)
      );
      if (already) continue;
      const rawKwh = extractTransactionKwh(tx);
      const amt = Number(tx.amount || 0);
      if (amt <= 0 && rawKwh <= 0 || /^STMT-rejected-/i.test(tx.reference || "")) continue;
      const kwh = tx.reference === "STMT-ses-1797881186727" ? 0 : tx.reference === "STMT-ses-1797879958575" || rawKwh > 50 && amt > 0 && amt / rawKwh < 1 ? Number((amt / 5).toFixed(2)) : rawKwh;
      const id = `tx-${tx.reference || tx.id}`;
      recordsMap.set(id, {
        id,
        sessionId: tx.reference || tx.id,
        reference: tx.reference || tx.id,
        stationId: tx.stationName?.includes("Station 2") ? "CL-KSI-002" : "CL-KSI-001",
        stationName: tx.stationName?.includes("Station 2") ? "Wilpower Station 2" : "Wilpower Station 1",
        connectorId: 0,
        connectorLabel: "Not recorded",
        source: "APP_WALLET",
        driverName: u.displayName || u.phoneNumber,
        driverPhone: u.phoneNumber,
        kwhDelivered: Number(kwh.toFixed(3)),
        tariffPerKwh: kwh > 0 ? Number((amt / kwh).toFixed(2)) : 5,
        amountGhs: Number(amt.toFixed(2)),
        heldAmountGhs: Number(amt.toFixed(2)),
        refundedAmountGhs: 0,
        stopReason: "Remote",
        startedAt: tx.timestamp,
        endedAt: tx.timestamp
      });
    }
  }
  const allRecords = Array.from(recordsMap.values()).filter((r) => (r.amountGhs > 0 || energyOf(r) > 0) && !/^STMT-rejected-/i.test(r.reference || "")).sort((a, b) => new Date(b.endedAt).getTime() - new Date(a.endedAt).getTime());
  const filterByStart = (startMs) => startMs === 0 ? allRecords : allRecords.filter((r) => new Date(r.endedAt).getTime() >= startMs);
  const summarize = (list) => {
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
      avgKwh: sessions > 0 ? Number((kwhDelivered / sessions).toFixed(2)) : 0
    };
  };
  const periodRecords = filterByStart(selectedStartMs);
  const allTimeSummary = summarize(allRecords);
  const periodSummary = summarize(periodRecords);
  const todaySummary = summarize(filterByStart(todayStartMs));
  const weekSummary = summarize(filterByStart(weekStartMs));
  const monthSummary = summarize(filterByStart(monthStartMs));
  const isAdminTopupTx = (t) => /^ADMIN-(ADJ|CREDIT)/i.test(String(t.reference || "")) || /admin (balance|credit|adjustment|recovery)/i.test(String(t.description || ""));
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
  const userNameMap = /* @__PURE__ */ new Map();
  for (const u of allUsers) {
    const key = normalizeGhanaPhoneNumber(u.phoneNumber);
    userNameMap.set(key, u);
    totalCustomerAvailableGhs += Math.max(0, Number(u.walletBalance || 0));
    totalCustomerHeldGhs += Math.max(0, Number(u.heldEscrow || 0));
    for (const tx of u.transactions || []) {
      const txMs = new Date(tx.timestamp).getTime();
      const inPeriod = selectedStartMs === 0 || txMs >= selectedStartMs;
      if (tx.type === "TOPUP" && tx.status !== "FAILED") {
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
      } else if (tx.type === "ADMIN_REFUND" && tx.status !== "FAILED") {
        const amt = Number(tx.amount || 0);
        adminWalletRefundsGhs += amt;
        if (inPeriod) periodAdminWalletRefundsGhs += amt;
      } else if (tx.type === "PAYSTACK_REFUND" && tx.status !== "FAILED") {
        const amt = Number(tx.amount || 0);
        paystackReversalsGhs += amt;
        if (inPeriod) periodPaystackReversalsGhs += amt;
      }
    }
  }
  const refundedByRecordId = /* @__PURE__ */ new Map();
  const refundedBySessionId = /* @__PURE__ */ new Map();
  for (const rf of refundRecords) {
    if (rf.refundType !== "WALLET_REFUND") continue;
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
  const stationAgg = /* @__PURE__ */ new Map();
  for (const r of periodRecords) {
    const key = r.stationId || "CL-KSI-001";
    const cur = stationAgg.get(key) || {
      stationId: key,
      stationName: r.stationName,
      revenueGhs: 0,
      kwhDelivered: 0,
      sessions: 0
    };
    cur.revenueGhs = Number((cur.revenueGhs + r.amountGhs).toFixed(2));
    cur.kwhDelivered = Number((cur.kwhDelivered + energyOf(r)).toFixed(2));
    cur.sessions += 1;
    stationAgg.set(key, cur);
  }
  const outletAgg = /* @__PURE__ */ new Map();
  for (const r of periodRecords) {
    const key = `${r.stationId}:${r.connectorId}`;
    const cur = outletAgg.get(key) || {
      key,
      stationId: r.stationId,
      stationName: r.stationName,
      connectorId: r.connectorId,
      connectorLabel: r.connectorLabel || (r.connectorId === 2 ? "Outlet B" : r.connectorId === 1 ? "Outlet A" : "Not recorded"),
      revenueGhs: 0,
      billedKwh: 0,
      dispensedKwh: 0,
      sessions: 0
    };
    cur.revenueGhs = Number((cur.revenueGhs + r.amountGhs).toFixed(2));
    cur.billedKwh = Number((cur.billedKwh + r.kwhDelivered).toFixed(3));
    cur.dispensedKwh = Number((cur.dispensedKwh + energyOf(r)).toFixed(3));
    cur.sessions += 1;
    outletAgg.set(key, cur);
  }
  const byOutlet = Array.from(outletAgg.values()).sort((a, b) => a.key.localeCompare(b.key));
  const byStation = Array.from(stationAgg.values()).sort((a, b) => b.revenueGhs - a.revenueGhs);
  const sourceAgg = {
    APP_WALLET: { revenueGhs: 0, kwhDelivered: 0, sessions: 0 },
    HARDWARE_LOCAL: { revenueGhs: 0, kwhDelivered: 0, sessions: 0 },
    FLEET: { revenueGhs: 0, kwhDelivered: 0, sessions: 0 }
  };
  for (const r of periodRecords) {
    const bucket = sourceAgg[r.source] || sourceAgg.APP_WALLET;
    bucket.revenueGhs = Number((bucket.revenueGhs + r.amountGhs).toFixed(2));
    bucket.kwhDelivered = Number((bucket.kwhDelivered + energyOf(r)).toFixed(2));
    bucket.sessions += 1;
  }
  const dailyMap = /* @__PURE__ */ new Map();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(nowMs - i * 24 * 60 * 60 * 1e3);
    const isoDay = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-GB", { month: "short", day: "numeric" });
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
  const driverAgg = /* @__PURE__ */ new Map();
  for (const u of allUsers) {
    const key = normalizeGhanaPhoneNumber(u.phoneNumber);
    const deposits = (u.transactions || []).filter((t) => t.type === "TOPUP").reduce((s, t) => s + Number(t.amount || 0), 0);
    driverAgg.set(key, {
      driverKey: key,
      driverName: u.displayName || u.phoneNumber,
      driverPhone: u.phoneNumber,
      sessions: 0,
      kwhDelivered: 0,
      chargingRevenueGhs: 0,
      walletDepositsGhs: Number(deposits.toFixed(2)),
      walletBalanceGhs: Number((u.walletBalance || 0).toFixed(2))
    });
  }
  for (const r of periodRecords) {
    const key = r.driverPhone ? normalizeGhanaPhoneNumber(r.driverPhone) : `local:${r.idTag || "RFID"}`;
    const existing = driverAgg.get(key) || {
      driverKey: key,
      driverName: r.driverName,
      driverPhone: r.driverPhone || "Direct Charger",
      sessions: 0,
      kwhDelivered: 0,
      chargingRevenueGhs: 0,
      walletDepositsGhs: 0,
      walletBalanceGhs: 0
    };
    existing.sessions += 1;
    existing.kwhDelivered = Number((existing.kwhDelivered + energyOf(r)).toFixed(2));
    existing.chargingRevenueGhs = Number((existing.chargingRevenueGhs + r.amountGhs).toFixed(2));
    if (!existing.lastChargedAt || new Date(r.endedAt) > new Date(existing.lastChargedAt)) {
      existing.lastChargedAt = r.endedAt;
    }
    driverAgg.set(key, existing);
  }
  const byDriver = Array.from(driverAgg.values()).filter((d) => d.chargingRevenueGhs > 0 || d.walletDepositsGhs > 0 || d.walletBalanceGhs > 0).sort((a, b) => b.chargingRevenueGhs - a.chargingRevenueGhs || b.walletDepositsGhs - a.walletDepositsGhs);
  const activePhoneSet = new Set(
    activeSessions.map((s) => s.driverPhone ? normalizeGhanaPhoneNumber(s.driverPhone) : "").filter(Boolean)
  );
  const allTimeSpentByPhone = /* @__PURE__ */ new Map();
  for (const r of allRecords) {
    if (!r.driverPhone) continue;
    const k = normalizeGhanaPhoneNumber(r.driverPhone);
    allTimeSpentByPhone.set(k, Number(((allTimeSpentByPhone.get(k) || 0) + Number(r.amountGhs || 0)).toFixed(2)));
  }
  const walletHolders = allUsers.map((u) => {
    const key = normalizeGhanaPhoneNumber(u.phoneNumber);
    const availableGhs = Number(Math.max(0, Number(u.walletBalance || 0)).toFixed(2));
    const heldEscrowGhs = Number(Math.max(0, Number(u.heldEscrow || 0)).toFixed(2));
    const totalLeftGhs = Number((availableGhs + heldEscrowGhs).toFixed(2));
    const txs = Array.isArray(u.transactions) ? u.transactions : [];
    const topups = txs.filter((t) => t.type === "TOPUP" && t.status !== "FAILED");
    const isAdminTx = (t) => /^ADMIN-(ADJ|CREDIT)/i.test(String(t.reference || "")) || /admin (balance|credit|adjustment|recovery)/i.test(String(t.description || ""));
    const adminCreditsGhs = Number(
      topups.filter(isAdminTx).reduce((s, t) => s + Number(t.amount || 0), 0).toFixed(2)
    );
    const paystackDepositsGhs = Number(
      topups.filter((t) => !isAdminTx(t)).reduce((s, t) => s + Number(t.amount || 0), 0).toFixed(2)
    );
    const totalDepositsGhs = Number((paystackDepositsGhs + adminCreditsGhs).toFixed(2));
    const walletRefundsGhs = Number(
      txs.filter((t) => t.type === "ADMIN_REFUND" && t.status !== "FAILED").reduce((s, t) => s + Number(t.amount || 0), 0).toFixed(2)
    );
    const paystackReversalsUserGhs = Number(
      txs.filter((t) => t.type === "PAYSTACK_REFUND" && t.status !== "FAILED").reduce((s, t) => s + Number(t.amount || 0), 0).toFixed(2)
    );
    const txSpent = txs.filter((t) => t.type === "CHARGE_SETTLEMENT" && !/^STMT-rejected-/i.test(t.reference || "")).reduce((s, t) => s + Number(t.amount || 0), 0);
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
      lastUpdatedAt: u.updatedAt || u.createdAt
    };
  }).filter((h) => h.totalLeftGhs > 0).sort((a, b) => b.totalLeftGhs - a.totalLeftGhs);
  let totalRefundedToWalletsGhs = 0;
  const moneyTrail = [];
  for (const u of allUsers) {
    const name = u.displayName || u.phoneNumber;
    for (const tx of u.transactions || []) {
      const amt = Number(tx.amount || 0);
      if (tx.type === "TOPUP") {
        const isAdminCr = isAdminTopupTx(tx);
        moneyTrail.push({
          id: tx.id,
          timestamp: tx.timestamp,
          driverName: name,
          driverPhone: u.phoneNumber,
          eventType: "DEPOSIT",
          direction: "IN",
          routeLabel: isAdminCr ? "Admin Credit -> Driver Wallet" : "Paystack -> Driver Wallet",
          amountGhs: Number(amt.toFixed(2)),
          reference: tx.reference,
          detail: tx.description || (isAdminCr ? "Admin wallet credit" : "Wallet deposit")
        });
      } else if (tx.type === "ADMIN_REFUND") {
        totalRefundedToWalletsGhs += amt;
        moneyTrail.push({
          id: tx.id,
          timestamp: tx.timestamp,
          driverName: name,
          driverPhone: u.phoneNumber,
          eventType: "REFUND_RETURNED",
          direction: "REFUND",
          routeLabel: "Admin Refund -> Driver Wallet",
          amountGhs: Number(amt.toFixed(2)),
          reference: tx.reference,
          detail: tx.description || "Admin wallet refund"
        });
      } else if (tx.type === "PAYSTACK_REFUND") {
        moneyTrail.push({
          id: tx.id,
          timestamp: tx.timestamp,
          driverName: name,
          driverPhone: u.phoneNumber,
          eventType: "REFUND_RETURNED",
          direction: "REFUND",
          routeLabel: "Driver Wallet -> Paystack MoMo / Card",
          amountGhs: Number(amt.toFixed(2)),
          reference: tx.reference,
          detail: tx.description || "Refunded to MoMo / Card via Paystack"
        });
      } else if (tx.type === "PREAUTH_HOLD") {
        moneyTrail.push({
          id: tx.id,
          timestamp: tx.timestamp,
          driverName: name,
          driverPhone: u.phoneNumber,
          eventType: "ESCROW_HOLD",
          direction: "HOLD",
          routeLabel: "Driver Wallet -> Reserved for Charge",
          amountGhs: Number(amt.toFixed(2)),
          reference: tx.reference,
          detail: tx.description || "Reserved for charging session"
        });
      } else if (tx.type === "CHARGE_SETTLEMENT") {
        if (amt <= 0 && /^STMT-rejected-/i.test(tx.reference || "")) continue;
        moneyTrail.push({
          id: tx.id,
          timestamp: tx.timestamp,
          driverName: name,
          driverPhone: u.phoneNumber,
          eventType: "CHARGING_PAID",
          direction: "OUT",
          routeLabel: "Reserved Hold -> Wilpower Charging Revenue",
          amountGhs: Number(amt.toFixed(2)),
          reference: tx.reference,
          detail: tx.description || "Paid for EV charging"
        });
      } else if (tx.type === "PREAUTH_RELEASE" || tx.type === "REFUND") {
        let netRefund = amt;
        if (tx.type === "PREAUTH_RELEASE" && /Release of GH/i.test(tx.description || "")) {
          const relMs = new Date(tx.timestamp).getTime();
          const pairedSettle = (u.transactions || []).find(
            (other) => other.type === "CHARGE_SETTLEMENT" && Math.abs(new Date(other.timestamp).getTime() - relMs) <= 5e3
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
            eventType: "REFUND_RETURNED",
            direction: "REFUND",
            routeLabel: "Unused Hold -> Returned to Driver Wallet",
            amountGhs: Number(netRefund.toFixed(2)),
            reference: tx.reference,
            detail: tx.type === "PREAUTH_RELEASE" && /Release of GH/i.test(tx.description || "") ? `Unused hold returned: GH\u20B5 ${netRefund.toFixed(2)}` : tx.description || "Unused balance returned"
          });
        }
      }
    }
  }
  moneyTrail.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const connectedSet = new Set(connectedStationIds);
  const activeEscrowSessions = activeSessions.map((ses) => {
    const matchedUser = ses.driverPhone ? userNameMap.get(normalizeGhanaPhoneNumber(ses.driverPhone)) : void 0;
    return {
      sessionId: ses.sessionId,
      stationId: ses.stationId,
      stationName: ses.stationName || (ses.stationId === "CL-KSI-002" ? "Wilpower Station 2" : "Wilpower Station 1"),
      connectorId: ses.connectorId,
      connectorLabel: ses.connectorLabel || (ses.connectorId === 2 ? "Outlet B" : "Outlet A"),
      driverName: matchedUser?.displayName || ses.driverPhone || `Direct (${ses.idTag || "RFID"})`,
      driverPhone: ses.driverPhone || "",
      kwhDelivered: Number((ses.kwhDelivered || 0).toFixed(3)),
      targetKwh: ses.targetKwh,
      accruedCost: Number((ses.accruedCost || 0).toFixed(2)),
      preauthHoldAmount: Number((ses.preauthHoldAmount || 0).toFixed(2)),
      elapsedSeconds: ses.elapsedSeconds || 0,
      isMachineConnected: connectedSet.has(ses.stationId)
    };
  });
  return {
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    period,
    summary: periodSummary,
    windows: {
      today: todaySummary,
      last7Days: weekSummary,
      last30Days: monthSummary,
      allTime: allTimeSummary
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
      activeSessionsCount: activeSessions.length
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
      )
    }))
  };
}

// server/chargerLedger.ts
var import_fs3 = __toESM(require("fs"), 1);
var import_os3 = __toESM(require("os"), 1);
var import_path3 = __toESM(require("path"), 1);
var DATA_DIR3 = process.env.VERCEL ? import_path3.default.join("/tmp", "xcharge-data") : process.cwd().includes("hbuilds") ? import_path3.default.join(import_os3.default.homedir(), ".wilpower-data") : import_path3.default.join(process.cwd(), "data");
var TX_FILE = import_path3.default.join(DATA_DIR3, "charger-transactions.json");
var BATCH_FILE = import_path3.default.join(DATA_DIR3, "charger-import-batches.json");
var AUDIT_FILE = import_path3.default.join(DATA_DIR3, "charger-import-audit.log");
var TRANSACTIONS = /* @__PURE__ */ new Map();
var BATCHES = /* @__PURE__ */ new Map();
function readJsonArray(file) {
  try {
    if (!import_fs3.default.existsSync(file)) return [];
    const parsed = JSON.parse(import_fs3.default.readFileSync(file, "utf-8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn("[Charger Ledger] Disk load warning:", err?.message || err);
    return [];
  }
}
function writeJson(file, value) {
  try {
    if (!import_fs3.default.existsSync(DATA_DIR3)) import_fs3.default.mkdirSync(DATA_DIR3, { recursive: true });
    const tmp = `${file}.tmp`;
    import_fs3.default.writeFileSync(tmp, JSON.stringify(value, null, 2), "utf-8");
    import_fs3.default.renameSync(tmp, file);
  } catch (err) {
    console.warn("[Charger Ledger] Disk save warning:", err?.message || err);
  }
}
function saveAll() {
  writeJson(TX_FILE, Array.from(TRANSACTIONS.values()));
  writeJson(BATCH_FILE, Array.from(BATCHES.values()));
}
function auditLog(line) {
  try {
    if (!import_fs3.default.existsSync(DATA_DIR3)) import_fs3.default.mkdirSync(DATA_DIR3, { recursive: true });
    import_fs3.default.appendFileSync(AUDIT_FILE, `${(/* @__PURE__ */ new Date()).toISOString()} ${line}
`, "utf-8");
  } catch {
  }
}
for (const t of readJsonArray(TX_FILE)) {
  if (t?.id) TRANSACTIONS.set(t.id, t);
}
for (const b of readJsonArray(BATCH_FILE)) {
  if (b?.id) BATCHES.set(b.id, b);
}
function persistToCloud(kind, id, data, deleted = false) {
  const { mysql: mysql4, pg } = getLedgerSqlPools();
  const table = kind === "tx" ? "wilpower_charger_transactions" : "wilpower_charger_import_batches";
  if (mysql4) {
    const q = deleted ? mysql4.query(`DELETE FROM ${table} WHERE id = ?`, [id]) : mysql4.query(
      `INSERT INTO ${table} (id, data) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = CURRENT_TIMESTAMP`,
      [id, JSON.stringify(data)]
    );
    void q.catch((err) => console.error("[Charger Ledger] MySQL write failed:", err?.message || err));
    return;
  }
  if (pg) {
    const q = deleted ? pg.query(`DELETE FROM ${table} WHERE id = $1`, [id]) : pg.query(
      `INSERT INTO ${table} (id, data, updated_at) VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [id, JSON.stringify(data)]
    );
    void q.catch((err) => console.error("[Charger Ledger] Postgres write failed:", err?.message || err));
  }
}
async function initChargerLedgerStore() {
  const { mysql: mysql4, pg } = getLedgerSqlPools();
  try {
    if (mysql4) {
      for (const table of ["wilpower_charger_transactions", "wilpower_charger_import_batches"]) {
        await mysql4.query(`
          CREATE TABLE IF NOT EXISTS ${table} (
            id VARCHAR(190) PRIMARY KEY,
            data LONGTEXT NOT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `);
      }
      const [txRows] = await mysql4.query("SELECT id, data FROM wilpower_charger_transactions");
      for (const row of txRows || []) {
        const rec = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
        if (rec?.id) TRANSACTIONS.set(rec.id, rec);
      }
      const [bRows] = await mysql4.query("SELECT id, data FROM wilpower_charger_import_batches");
      for (const row of bRows || []) {
        const rec = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
        if (rec?.id) BATCHES.set(rec.id, rec);
      }
    } else if (pg) {
      for (const table of ["wilpower_charger_transactions", "wilpower_charger_import_batches"]) {
        await pg.query(`
          CREATE TABLE IF NOT EXISTS ${table} (
            id TEXT PRIMARY KEY,
            data JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
      }
      const tx = await pg.query("SELECT id, data FROM wilpower_charger_transactions");
      for (const row of tx.rows) if (row.data?.id) TRANSACTIONS.set(row.data.id, row.data);
      const b = await pg.query("SELECT id, data FROM wilpower_charger_import_batches");
      for (const row of b.rows) if (row.data?.id) BATCHES.set(row.data.id, row.data);
    }
    console.log(`[Charger Ledger] Loaded ${TRANSACTIONS.size} charger transaction records.`);
  } catch (err) {
    console.warn("[Charger Ledger] Cloud init failed (using disk copy):", err?.message || err);
  }
}
function connectorLabel(connectorId) {
  if (connectorId === 1) return "Outlet A";
  if (connectorId === 2) return "Outlet B";
  return connectorId > 0 ? `Outlet ${connectorId}` : "Not recorded";
}
function round3(n) {
  return Number(n.toFixed(3));
}
function finalizeDerived(t) {
  if (t.meterStopWh !== void 0 && t.meterStopWh >= t.meterStartWh) {
    t.energyKwh = round3((t.meterStopWh - t.meterStartWh) / 1e3);
  }
  if (t.stoppedAt) {
    const s = Date.parse(t.startedAt);
    const e = Date.parse(t.stoppedAt);
    if (Number.isFinite(s) && Number.isFinite(e) && e >= s) {
      t.durationSeconds = Math.round((e - s) / 1e3);
    }
  }
}
function naturalKey(t) {
  const ts = Date.parse(t.startedAt);
  const bucket = Number.isFinite(ts) ? Math.floor(ts / 1e3) : t.startedAt;
  return `${t.stationId}|${t.connectorId}|${bucket}|${Math.round(t.meterStartWh)}`;
}
function findDuplicate(candidate) {
  const key = naturalKey(candidate);
  for (const t of TRANSACTIONS.values()) {
    if (naturalKey(t) === key) return t;
  }
  return void 0;
}
function recordChargerStart(p) {
  const startedAt = p.startedAt && Number.isFinite(Date.parse(p.startedAt)) ? new Date(p.startedAt).toISOString() : (/* @__PURE__ */ new Date()).toISOString();
  const candidate = { stationId: p.stationId, connectorId: p.connectorId, startedAt, meterStartWh: p.meterStartWh };
  const existing = findDuplicate(candidate);
  if (existing) return existing;
  const t = {
    id: `ctx-${p.stationId}-${p.connectorId}-${p.transactionId}-${Date.parse(startedAt)}`,
    stationId: p.stationId,
    connectorId: p.connectorId,
    transactionId: p.transactionId,
    idTag: p.idTag,
    startedAt,
    meterStartWh: Math.round(p.meterStartWh),
    status: "IN_PROGRESS",
    source: p.replay ? "OFFLINE_REPLAY" : "LIVE_OCPP",
    recordedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  TRANSACTIONS.set(t.id, t);
  saveAll();
  persistToCloud("tx", t.id, t);
  return t;
}
function findOpenByTransaction(stationId, transactionId, connectorId) {
  let best;
  for (const t of TRANSACTIONS.values()) {
    if (t.stationId !== stationId || t.transactionId !== transactionId || t.status !== "IN_PROGRESS") continue;
    if (connectorId !== void 0 && t.connectorId !== connectorId) continue;
    if (!best || Date.parse(t.startedAt) > Date.parse(best.startedAt)) best = t;
  }
  return best;
}
function anchorChargerStartMeter(p) {
  if (p.transactionId === void 0) return;
  const open = findOpenByTransaction(p.stationId, p.transactionId, p.connectorId);
  if (!open || open.meterStartWh !== 0 || p.lifetimeWh <= 5e3) return;
  open.meterStartWh = Math.round(p.lifetimeWh);
  saveAll();
  persistToCloud("tx", open.id, open);
}
function recordChargerStop(p) {
  const open = findOpenByTransaction(p.stationId, p.transactionId, p.connectorId);
  if (!open) return null;
  open.meterStopWh = Math.round(p.meterStopWh);
  open.stoppedAt = p.stoppedAt && Number.isFinite(Date.parse(p.stoppedAt)) ? new Date(p.stoppedAt).toISOString() : (/* @__PURE__ */ new Date()).toISOString();
  open.stopReason = p.reason || "Local";
  open.status = "COMPLETED";
  finalizeDerived(open);
  saveAll();
  persistToCloud("tx", open.id, open);
  return open;
}
function getHighestRecordedTransactionId() {
  let max = 0;
  for (const t of TRANSACTIONS.values()) {
    if (t.source !== "IMPORT" && t.transactionId && t.transactionId > max) max = t.transactionId;
  }
  return max;
}
function parseTimestamp(v) {
  if (v === void 0 || v === null || v === "") return null;
  const ms = typeof v === "number" ? v < 1e12 ? v * 1e3 : v : Date.parse(String(v));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
function toWh(v, unit, fieldName) {
  if (v === void 0 || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  const u = (unit || "").toLowerCase();
  if (u === "kwh") return Math.round(n * 1e3);
  if (u === "wh") return Math.round(n);
  void fieldName;
  return null;
}
function resolveConnector(raw) {
  const v = raw.connectorId ?? raw.connector ?? raw.gun ?? raw.outlet;
  if (v === void 0 || v === null) return null;
  const s = String(v).trim().toUpperCase();
  if (s === "A" || s === "OUTLET A" || s === "GUN A") return 1;
  if (s === "B" || s === "OUTLET B" || s === "GUN B") return 2;
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? n : null;
}
function importHistoricalChargerRecords(input) {
  const results = [];
  const batchId = `imp-${Date.now().toString(36)}`;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const pending = [];
  const seenInFile = /* @__PURE__ */ new Set();
  input.rows.forEach((raw, index) => {
    const connectorId = resolveConnector(raw || {});
    const startedAt = parseTimestamp(raw?.startedAt ?? raw?.startTime ?? raw?.start);
    const stoppedAt = parseTimestamp(raw?.stoppedAt ?? raw?.endTime ?? raw?.stopTime ?? raw?.end);
    const meterStartWh = toWh(raw?.meterStart ?? raw?.startMeter, input.meterUnit, "meterStart");
    const meterStopWh = toWh(raw?.meterStop ?? raw?.endMeter ?? raw?.stopMeter, input.meterUnit, "meterStop");
    const txIdRaw = raw?.transactionId ?? raw?.orderId ?? raw?.serial;
    const transactionId = Number.isFinite(Number(txIdRaw)) && txIdRaw !== "" && txIdRaw !== null && txIdRaw !== void 0 ? Number(txIdRaw) : void 0;
    const problems = [];
    if (connectorId === null) problems.push("connector not identifiable");
    if (!startedAt) problems.push("start time missing or invalid");
    if (meterStartWh === null) problems.push("start meter missing or invalid");
    if (stoppedAt && startedAt && Date.parse(stoppedAt) < Date.parse(startedAt)) problems.push("stop time is before start time");
    if (meterStopWh !== null && meterStartWh !== null && meterStopWh < meterStartWh) problems.push("stop meter is below start meter");
    if (problems.length) {
      results.push({ index, outcome: "rejected", reason: problems.join("; ") });
      return;
    }
    const base = { stationId: input.stationId, connectorId, startedAt, meterStartWh };
    const key = naturalKey(base);
    if (seenInFile.has(key) || findDuplicate(base)) {
      results.push({ index, outcome: "skipped_duplicate", reason: "same station, outlet, start time and start meter already recorded" });
      return;
    }
    seenInFile.add(key);
    const tx = {
      id: `${batchId}-${index}`,
      stationId: input.stationId,
      connectorId,
      transactionId,
      idTag: raw?.idTag ? String(raw.idTag).slice(0, 40) : void 0,
      startedAt,
      stoppedAt: stoppedAt || void 0,
      meterStartWh,
      meterStopWh: meterStopWh ?? void 0,
      status: stoppedAt && meterStopWh !== null ? "COMPLETED" : "IN_PROGRESS",
      stopReason: raw?.stopReason ? String(raw.stopReason).slice(0, 40) : void 0,
      source: "IMPORT",
      originalSource: input.originalSource,
      importBatchId: batchId,
      importedAt: now,
      recordedAt: now
    };
    finalizeDerived(tx);
    if (!(stoppedAt && meterStopWh !== null)) tx.status = "IN_PROGRESS";
    pending.push(tx);
    results.push({ index, outcome: "inserted", id: tx.id });
  });
  const summary = {
    batchId: input.dryRun ? null : batchId,
    dryRun: input.dryRun,
    total: input.rows.length,
    inserted: results.filter((r) => r.outcome === "inserted").length,
    skipped: results.filter((r) => r.outcome === "skipped_duplicate").length,
    rejected: results.filter((r) => r.outcome === "rejected").length,
    results
  };
  if (!input.dryRun && pending.length > 0) {
    for (const tx of pending) {
      TRANSACTIONS.set(tx.id, tx);
      persistToCloud("tx", tx.id, tx);
    }
    const batch = {
      id: batchId,
      createdAt: now,
      label: (input.label || "Historical import").slice(0, 80),
      originalSource: input.originalSource,
      inserted: summary.inserted,
      skipped: summary.skipped,
      rejected: summary.rejected
    };
    BATCHES.set(batchId, batch);
    persistToCloud("batch", batchId, batch);
    saveAll();
  }
  if (!input.dryRun) {
    auditLog(
      `import batch=${batchId} source="${input.originalSource}" inserted=${summary.inserted} skipped=${summary.skipped} rejected=${summary.rejected}`
    );
    for (const r of results) {
      if (r.outcome !== "inserted") auditLog(`  row ${r.index} ${r.outcome}: ${r.reason || ""}`);
    }
  }
  return summary;
}
function rollbackImportBatch(batchId) {
  const batch = BATCHES.get(batchId);
  if (!batch || batch.rolledBackAt) return null;
  let removed = 0;
  for (const [id, t] of Array.from(TRANSACTIONS.entries())) {
    if (t.importBatchId === batchId && t.source === "IMPORT") {
      TRANSACTIONS.delete(id);
      persistToCloud("tx", id, null, true);
      removed++;
    }
  }
  batch.rolledBackAt = (/* @__PURE__ */ new Date()).toISOString();
  persistToCloud("batch", batch.id, batch);
  saveAll();
  auditLog(`rollback batch=${batchId} removed=${removed}`);
  return { removed };
}
function listChargerTransactions(limit = 200) {
  return Array.from(TRANSACTIONS.values()).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)).slice(0, limit);
}
function listImportBatches() {
  return Array.from(BATCHES.values()).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}
function buildOutletMeterSummary() {
  const groups = /* @__PURE__ */ new Map();
  for (const t of TRANSACTIONS.values()) {
    const key = `${t.stationId}:${t.connectorId}`;
    const list = groups.get(key) || [];
    list.push(t);
    groups.set(key, list);
  }
  const out = [];
  for (const [key, list] of groups) {
    const sorted = [...list].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
    const live = sorted.filter((t) => t.source !== "IMPORT");
    const imported = sorted.filter((t) => t.source === "IMPORT");
    const gaps = [];
    let unexplained = 0;
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      if (prev.meterStopWh === void 0) continue;
      const diff = cur.meterStartWh - prev.meterStopWh;
      if (diff > 10) {
        gaps.push({ afterAt: prev.stoppedAt || prev.startedAt, beforeAt: cur.startedAt, kwh: round3(diff / 1e3) });
        unexplained += diff;
      }
    }
    const completedWithEnergy = (t) => t.energyKwh !== void 0;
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
      openSessions: sorted.filter((t) => t.status === "IN_PROGRESS" && t.source !== "IMPORT").length,
      firstMeterStartKwh: round3(sorted[0].meterStartWh / 1e3),
      latestMeterKwh: round3((last.meterStopWh ?? last.meterStartWh) / 1e3),
      unexplainedKwh: round3(unexplained / 1e3),
      gaps: gaps.slice(-10)
    });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

// server/activeSessionsStore.ts
var import_fs4 = __toESM(require("fs"), 1);
var import_os4 = __toESM(require("os"), 1);
var import_path4 = __toESM(require("path"), 1);
var DATA_DIR4 = process.env.VERCEL ? import_path4.default.join("/tmp", "xcharge-data") : process.cwd().includes("hbuilds") ? import_path4.default.join(import_os4.default.homedir(), ".wilpower-data") : import_path4.default.join(process.cwd(), "data");
var ACTIVE_FILE = import_path4.default.join(DATA_DIR4, "active-sessions.json");
var MAX_SESSION_AGE_MS = 8 * 60 * 60 * 1e3;
var lastCloudSyncAt = /* @__PURE__ */ new Map();
function writeDiskSnapshot(sessions) {
  const payload = JSON.stringify(sessions);
  const tmp = `${ACTIVE_FILE}.tmp`;
  void import_fs4.default.promises.mkdir(DATA_DIR4, { recursive: true }).then(() => import_fs4.default.promises.writeFile(tmp, payload, "utf-8")).then(() => import_fs4.default.promises.rename(tmp, ACTIVE_FILE)).catch((err) => {
    console.warn("[Active Sessions] Disk save warning:", err?.message || err);
  });
}
function readDiskSnapshot() {
  try {
    if (!import_fs4.default.existsSync(ACTIVE_FILE)) return [];
    const parsed = JSON.parse(import_fs4.default.readFileSync(ACTIVE_FILE, "utf-8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
async function initActiveSessionsStore() {
  const loaded = /* @__PURE__ */ new Map();
  const now = Date.now();
  for (const s of readDiskSnapshot()) {
    if (s?.sessionId && s.status === "Charging" && now - (s.startTime || 0) < MAX_SESSION_AGE_MS) {
      loaded.set(s.sessionId, s);
    }
  }
  const { mysql: mysql4, pg } = getLedgerSqlPools();
  try {
    if (mysql4) {
      await mysql4.query(`
        CREATE TABLE IF NOT EXISTS wilpower_active_sessions (
          id VARCHAR(128) PRIMARY KEY,
          data LONGTEXT NOT NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
      const [rows] = await mysql4.query("SELECT id, data FROM wilpower_active_sessions");
      for (const row of rows || []) {
        const s = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
        if (s?.sessionId && s.status === "Charging" && now - (s.startTime || 0) < MAX_SESSION_AGE_MS) {
          loaded.set(s.sessionId, s);
        } else if (row?.id) {
          void mysql4.query("DELETE FROM wilpower_active_sessions WHERE id = ?", [row.id]).catch(() => {
          });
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
      const res = await pg.query("SELECT id, data FROM wilpower_active_sessions");
      for (const row of res.rows || []) {
        const s = row.data;
        if (s?.sessionId && s.status === "Charging" && now - (s.startTime || 0) < MAX_SESSION_AGE_MS) {
          loaded.set(s.sessionId, s);
        }
      }
    }
    const list = Array.from(loaded.values());
    if (list.length > 0) {
      console.log(`[Active Sessions] Restored ${list.length} live charging session(s) across server restart.`);
    }
    return list;
  } catch (err) {
    console.warn("[Active Sessions] Cloud init warning:", err?.message || err);
    return Array.from(loaded.values());
  }
}
function persistActiveSession(session, allActive, forceImmediate = false) {
  const now = Date.now();
  const prev = lastCloudSyncAt.get(session.sessionId) || 0;
  if (!forceImmediate && now - prev < 15e3) return;
  lastCloudSyncAt.set(session.sessionId, now);
  writeDiskSnapshot(allActive);
  const { mysql: mysql4, pg } = getLedgerSqlPools();
  const json = JSON.stringify(session);
  if (mysql4) {
    void mysql4.query(
      `INSERT INTO wilpower_active_sessions (id, data)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = CURRENT_TIMESTAMP`,
      [session.sessionId, json]
    ).catch((err) => console.warn("[Active Sessions] MySQL upsert warning:", err?.message || err));
  } else if (pg) {
    void pg.query(
      `INSERT INTO wilpower_active_sessions (id, data, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [session.sessionId, json]
    ).catch((err) => console.warn("[Active Sessions] Postgres upsert warning:", err?.message || err));
  }
}
function removePersistedActiveSession(sessionId, allRemaining) {
  lastCloudSyncAt.delete(sessionId);
  writeDiskSnapshot(allRemaining);
  const { mysql: mysql4, pg } = getLedgerSqlPools();
  if (mysql4) {
    void mysql4.query("DELETE FROM wilpower_active_sessions WHERE id = ?", [sessionId]).catch((err) => console.warn("[Active Sessions] MySQL delete warning:", err?.message || err));
  } else if (pg) {
    void pg.query("DELETE FROM wilpower_active_sessions WHERE id = $1", [sessionId]).catch((err) => console.warn("[Active Sessions] Postgres delete warning:", err?.message || err));
  }
}

// server/ocppEventLog.ts
var import_fs5 = __toESM(require("fs"), 1);
var import_os5 = __toESM(require("os"), 1);
var import_path5 = __toESM(require("path"), 1);
var DATA_DIR5 = process.env.VERCEL ? import_path5.default.join("/tmp", "xcharge-data") : process.cwd().includes("hbuilds") ? import_path5.default.join(import_os5.default.homedir(), ".wilpower-data") : import_path5.default.join(process.cwd(), "data");
var EVENTS_FILE = import_path5.default.join(DATA_DIR5, "ocpp-events.json");
var MAX_EVENTS = 200;
var EVENTS = [];
var flushTimer = null;
function readDisk() {
  try {
    if (!import_fs5.default.existsSync(EVENTS_FILE)) return [];
    const parsed = JSON.parse(import_fs5.default.readFileSync(EVENTS_FILE, "utf-8"));
    return Array.isArray(parsed) ? parsed.slice(0, MAX_EVENTS) : [];
  } catch {
    return [];
  }
}
function writeDiskAsync() {
  const snapshot = JSON.stringify(EVENTS.slice(0, MAX_EVENTS));
  const tmp = `${EVENTS_FILE}.tmp`;
  void import_fs5.default.promises.mkdir(DATA_DIR5, { recursive: true }).then(() => import_fs5.default.promises.writeFile(tmp, snapshot, "utf-8")).then(() => import_fs5.default.promises.rename(tmp, EVENTS_FILE)).catch(() => {
  });
}
function flushToCloud() {
  writeDiskAsync();
  const { mysql: mysql4, pg } = getLedgerSqlPools();
  const payload = JSON.stringify(EVENTS.slice(0, MAX_EVENTS));
  if (mysql4) {
    void mysql4.query(
      `INSERT INTO wilpower_ocpp_events (id, data)
         VALUES ('latest', ?)
         ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = CURRENT_TIMESTAMP`,
      [payload]
    ).catch(() => {
    });
  } else if (pg) {
    void pg.query(
      `INSERT INTO wilpower_ocpp_events (id, data, updated_at)
         VALUES ('latest', $1::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [payload]
    ).catch(() => {
    });
  }
}
function scheduleFlush(immediate = false) {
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
  }, 1e4);
}
EVENTS = readDisk();
async function initOcppEventLogStore() {
  const { mysql: mysql4, pg } = getLedgerSqlPools();
  try {
    if (mysql4) {
      await mysql4.query(`
        CREATE TABLE IF NOT EXISTS wilpower_ocpp_events (
          id VARCHAR(64) PRIMARY KEY,
          data LONGTEXT NOT NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
      const [rows] = await mysql4.query("SELECT data FROM wilpower_ocpp_events WHERE id = 'latest'");
      const raw = rows?.[0]?.data;
      if (raw) {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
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
  } catch (err) {
    console.warn("[OCPP Event Log] Cloud init warning:", err?.message || err);
  }
  return EVENTS;
}
function appendPersistentOcppEvent(event, immediate = false) {
  if (event.action === "Heartbeat" || event.action === "MeterValues") return;
  EVENTS.unshift(event);
  if (EVENTS.length > MAX_EVENTS) {
    EVENTS.length = MAX_EVENTS;
  }
  scheduleFlush(immediate);
}
function getPersistentOcppEvents(limit = 150) {
  return EVENTS.slice(0, limit);
}
function toOcppMessages(limit = 80) {
  return EVENTS.slice(0, limit).map((e) => ({
    id: e.id,
    timestamp: e.timestamp,
    chargeBoxId: e.chargeBoxId,
    direction: e.direction === "OUTGOING" ? "OUTGOING" : "INCOMING",
    action: e.action,
    messageTypeId: e.messageTypeId ?? 2,
    uniqueId: e.uniqueId,
    payload: e.payload
  }));
}

// server/support.ts
var import_fs6 = __toESM(require("fs"), 1);
var import_os6 = __toESM(require("os"), 1);
var import_path6 = __toESM(require("path"), 1);
var import_pg3 = require("pg");
var import_promise3 = __toESM(require("mysql2/promise"), 1);
var VALID_CATEGORIES = [
  "Charging Issue",
  "Wallet & Payment",
  "Account & App",
  "Station Hardware",
  "General Inquiry"
];
var DATA_DIR6 = process.env.VERCEL ? import_path6.default.join("/tmp", "xcharge-data") : process.cwd().includes("hbuilds") ? import_path6.default.join(import_os6.default.homedir(), ".wilpower-data") : import_path6.default.join(process.cwd(), "data");
var TICKETS_FILE = import_path6.default.join(DATA_DIR6, "support-tickets.json");
var TICKETS_DB = /* @__PURE__ */ new Map();
function cleanEnv3(val) {
  return (val || "").replace(/^["']|["']$/g, "").trim();
}
var mysqlPool3 = null;
var mysqlReady3 = false;
var pgPool3 = null;
var pgReady3 = false;
var retryTimer2 = null;
function ensureMysqlPool3() {
  const url = cleanEnv3(process.env.DATABASE_URL);
  const host = cleanEnv3(process.env.MYSQL_HOST);
  const user = cleanEnv3(process.env.MYSQL_USER);
  const password = cleanEnv3(process.env.MYSQL_PASSWORD);
  const database = cleanEnv3(process.env.MYSQL_DATABASE);
  const port = Number(cleanEnv3(process.env.MYSQL_PORT) || "3306");
  if (url && /^mysql:\/\//i.test(url)) {
    if (!mysqlPool3) {
      mysqlPool3 = import_promise3.default.createPool({ uri: url, waitForConnections: true, connectionLimit: 1, connectTimeout: 8e3 });
    }
    return mysqlPool3;
  }
  if (host && user && database) {
    if (!mysqlPool3) {
      mysqlPool3 = import_promise3.default.createPool({
        host,
        port: Number.isFinite(port) ? port : 3306,
        user,
        password,
        database,
        waitForConnections: true,
        connectionLimit: 1,
        connectTimeout: 8e3
      });
    }
    return mysqlPool3;
  }
  return null;
}
function ensurePgPool3() {
  const url = cleanEnv3(process.env.DATABASE_URL);
  if (!url || !/^postgres(ql)?:\/\//i.test(url)) return null;
  if (!pgPool3) {
    pgPool3 = new import_pg3.Pool({
      connectionString: url,
      ssl: url.includes("localhost") || url.includes("127.0.0.1") ? false : { rejectUnauthorized: false },
      max: 4,
      idleTimeoutMillis: 3e4
    });
    pgPool3.on("error", (err) => {
      console.error("[Wilpower Support DB] Postgres pool error:", err.message);
    });
  }
  return pgPool3;
}
function loadTicketsFromDisk() {
  try {
    if (!import_fs6.default.existsSync(TICKETS_FILE)) return;
    const raw = import_fs6.default.readFileSync(TICKETS_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && item.id) {
          TICKETS_DB.set(item.id, item);
        }
      }
    }
  } catch (err) {
    console.warn("[Wilpower Support DB] Could not read local tickets file:", err?.message || err);
  }
}
loadTicketsFromDisk();
function saveTicketsToDisk() {
  try {
    if (!import_fs6.default.existsSync(DATA_DIR6)) {
      import_fs6.default.mkdirSync(DATA_DIR6, { recursive: true });
    }
    const list = Array.from(TICKETS_DB.values());
    import_fs6.default.writeFileSync(TICKETS_FILE, JSON.stringify(list, null, 2), "utf-8");
  } catch (err) {
    console.error("[Wilpower Support DB] Failed to persist local tickets:", err?.message || err);
  }
}
function syncTicketToCloudDb(ticket) {
  if (mysqlReady3 && mysqlPool3) {
    const pool = mysqlPool3;
    void (async () => {
      try {
        await pool.query(
          `INSERT INTO wilpower_support_tickets (id, driver_phone, status, data)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE driver_phone = VALUES(driver_phone), status = VALUES(status), data = VALUES(data), updated_at = CURRENT_TIMESTAMP`,
          [ticket.id, ticket.driverPhone, ticket.status, JSON.stringify(ticket)]
        );
      } catch (err) {
        console.error("[Wilpower Support DB] MySQL upsert failed:", ticket.id, err?.message || err);
      }
    })();
    return;
  }
  if (pgReady3 && pgPool3) {
    const pool = pgPool3;
    void (async () => {
      try {
        await pool.query(
          `INSERT INTO wilpower_support_tickets (id, driver_phone, status, data, updated_at)
           VALUES ($1, $2, $3, $4::jsonb, NOW())
           ON CONFLICT (id)
           DO UPDATE SET driver_phone = EXCLUDED.driver_phone, status = EXCLUDED.status, data = EXCLUDED.data, updated_at = NOW()`,
          [ticket.id, ticket.driverPhone, ticket.status, JSON.stringify(ticket)]
        );
      } catch (err) {
        console.error("[Wilpower Support DB] Postgres upsert failed:", ticket.id, err?.message || err);
      }
    })();
  }
}
async function initSupportStore() {
  const mPool = ensureMysqlPool3();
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
      const [rows] = await mPool.query("SELECT id, data FROM wilpower_support_tickets");
      let loaded = 0;
      for (const row of rows) {
        try {
          const t = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
          if (t && t.id) {
            TICKETS_DB.set(t.id, t);
            loaded++;
          }
        } catch {
        }
      }
      mysqlReady3 = true;
      if (retryTimer2) {
        clearInterval(retryTimer2);
        retryTimer2 = null;
      }
      console.log(`[Wilpower Support DB] Connected to Hostinger MySQL (${loaded} support tickets loaded).`);
      return;
    } catch (err) {
      console.error("[Wilpower Support DB] MySQL init failed:", err?.message || err);
      try {
        await mPool.end();
      } catch {
      }
      mysqlPool3 = null;
      if (!retryTimer2) {
        retryTimer2 = setInterval(() => {
          if (!mysqlReady3 && !pgReady3) {
            void initSupportStore();
          }
        }, 3e4);
      }
    }
  }
  const pPool = ensurePgPool3();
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
    const result = await pPool.query("SELECT id, data FROM wilpower_support_tickets");
    let loaded = 0;
    for (const row of result.rows) {
      const t = row.data;
      if (t && t.id) {
        TICKETS_DB.set(t.id, t);
        loaded++;
      }
    }
    pgReady3 = true;
    console.log(`[Wilpower Support DB] Connected to Postgres (${loaded} support tickets loaded).`);
  } catch (err) {
    console.error("[Wilpower Support DB] Postgres init failed:", err?.message || err);
  }
}
function generateTicketId() {
  const now = /* @__PURE__ */ new Date();
  const stamp = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, "0")}${String(
    now.getDate()
  ).padStart(2, "0")}`;
  const rand = Math.floor(1e3 + Math.random() * 9e3);
  return `TKT-${stamp}-${rand}`;
}
function createSupportTicket(params) {
  const normalizedPhone = normalizeGhanaPhoneNumber(params.driverPhone);
  const category = VALID_CATEGORIES.includes(params.category) ? params.category : "General Inquiry";
  const subject = String(params.subject || "").trim().slice(0, 140);
  const body = String(params.message || "").trim().slice(0, 2e3);
  const driverName = String(params.driverName || "").trim().slice(0, 100) || "Wilpower Driver";
  const driverEmail = params.driverEmail ? String(params.driverEmail).trim().slice(0, 160) : void 0;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  let id = generateTicketId();
  while (TICKETS_DB.has(id)) {
    id = generateTicketId();
  }
  const ticket = {
    id,
    driverPhone: normalizedPhone,
    driverName,
    driverEmail,
    category,
    subject,
    status: "open",
    messages: [
      {
        id: `msg-${Date.now()}-${Math.floor(Math.random() * 1e3)}`,
        sender: "driver",
        senderName: driverName,
        body,
        createdAt: now
      }
    ],
    hasUnreadAdminReply: false,
    hasUnreadDriverReply: true,
    createdAt: now,
    updatedAt: now
  };
  TICKETS_DB.set(ticket.id, ticket);
  saveTicketsToDisk();
  syncTicketToCloudDb(ticket);
  return ticket;
}
function getDriverTickets(phoneNumber) {
  const normalized = normalizeGhanaPhoneNumber(phoneNumber);
  return Array.from(TICKETS_DB.values()).filter((t) => t.driverPhone === normalized).sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}
function getAllSupportTickets() {
  const statusWeight = { open: 0, answered: 1, resolved: 2 };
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
function addDriverFollowUp(ticketId, driverPhone, driverName, body) {
  const ticket = TICKETS_DB.get(ticketId);
  if (!ticket) return null;
  const normalized = normalizeGhanaPhoneNumber(driverPhone);
  if (ticket.driverPhone !== normalized) return null;
  const trimmed = String(body || "").trim().slice(0, 2e3);
  if (!trimmed) return null;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  ticket.messages.push({
    id: `msg-${Date.now()}-${Math.floor(Math.random() * 1e3)}`,
    sender: "driver",
    senderName: String(driverName || ticket.driverName || "Wilpower Driver").trim().slice(0, 100),
    body: trimmed,
    createdAt: now
  });
  ticket.status = "open";
  ticket.hasUnreadDriverReply = true;
  ticket.hasUnreadAdminReply = false;
  ticket.updatedAt = now;
  TICKETS_DB.set(ticket.id, ticket);
  saveTicketsToDisk();
  syncTicketToCloudDb(ticket);
  return ticket;
}
function markDriverReadTicket(ticketId, driverPhone) {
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
function addAdminReply(ticketId, adminName, body, nextStatus = "answered") {
  const ticket = TICKETS_DB.get(ticketId);
  if (!ticket) return null;
  const trimmed = String(body || "").trim().slice(0, 2e3);
  if (!trimmed) return null;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  ticket.messages.push({
    id: `msg-${Date.now()}-${Math.floor(Math.random() * 1e3)}`,
    sender: "admin",
    senderName: String(adminName || "Wilpower Support").trim().slice(0, 100),
    body: trimmed,
    createdAt: now
  });
  ticket.status = nextStatus === "resolved" ? "resolved" : "answered";
  ticket.hasUnreadAdminReply = true;
  ticket.hasUnreadDriverReply = false;
  ticket.updatedAt = now;
  TICKETS_DB.set(ticket.id, ticket);
  saveTicketsToDisk();
  syncTicketToCloudDb(ticket);
  return ticket;
}
function updateTicketStatus(ticketId, status) {
  const ticket = TICKETS_DB.get(ticketId);
  if (!ticket) return null;
  if (!["open", "answered", "resolved"].includes(status)) return null;
  ticket.status = status;
  if (status === "resolved") {
    ticket.hasUnreadDriverReply = false;
  }
  ticket.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  TICKETS_DB.set(ticket.id, ticket);
  saveTicketsToDisk();
  syncTicketToCloudDb(ticket);
  return ticket;
}

// server/paystack.ts
var import_crypto2 = __toESM(require("crypto"), 1);
var PAYSTACK_API_URL = "https://api.paystack.co";
function secretKey() {
  return (process.env.PAYSTACK_SECRET_KEY || "").replace(/^['"]|['"]$/g, "").trim();
}
function parseMetadata(value) {
  if (!value) return {};
  if (typeof value === "object") return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}
async function paystackRequest(path11, init) {
  const key = secretKey();
  if (!key) throw new Error("PAYSTACK_SECRET_KEY is not configured on the server.");
  const response = await fetch(`${PAYSTACK_API_URL}${path11}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...init.headers || {}
    }
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.status) {
    throw new Error(payload?.message || `Paystack request failed with status ${response.status}.`);
  }
  return payload.data;
}
var SANDBOX_PAYSTACK_TX = /* @__PURE__ */ new Map();
async function initializePaystackTransaction(params) {
  const normalizedPaymentPhone = normalizeGhanaPhoneNumber(params.phoneNumber);
  const normalizedAccountPhone = normalizeGhanaPhoneNumber(params.accountPhoneNumber || params.phoneNumber);
  const amountInPesewas = Math.round(params.amount * 100);
  if (!Number.isFinite(amountInPesewas) || amountInPesewas <= 0) throw new Error("Invalid payment amount.");
  const profile = getUserProfile(normalizedAccountPhone) || findUserByAccountOrPaymentPhone(normalizedPaymentPhone);
  if (!profile) {
    throw new Error("No registered Wilpower account found. Please sign in with your registered account first.");
  }
  const resolvedAccountPhone = profile.phoneNumber;
  const email = params.email || profile.email || `${resolvedAccountPhone.replace(/\D/g, "")}@wilpowerevhub.com`;
  const reference = `WP-${Date.now()}-${import_crypto2.default.randomBytes(4).toString("hex")}`;
  if (!secretKey()) {
    const simRef = `SIM-${reference}`;
    SANDBOX_PAYSTACK_TX.set(simRef, {
      reference: simRef,
      status: "success",
      amount: amountInPesewas,
      currency: "GHS",
      channel: "mobile_money",
      metadata: {
        purpose: "wallet_topup",
        accountPhoneNumber: resolvedAccountPhone,
        phoneNumber: resolvedAccountPhone,
        paymentPhoneNumber: normalizedPaymentPhone,
        amountGhs: Number(params.amount.toFixed(2)),
        displayName: params.displayName || profile.displayName || void 0
      },
      customer: { email, phone: normalizedPaymentPhone }
    });
    const separator = params.callbackUrl.includes("?") ? "&" : "?";
    const authUrl = `${params.callbackUrl}${separator}reference=${encodeURIComponent(simRef)}`;
    return {
      authorization_url: authUrl,
      authorizationUrl: authUrl,
      access_code: `sim_access_${Date.now()}`,
      reference: simRef
    };
  }
  const result = await paystackRequest("/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email,
      amount: String(amountInPesewas),
      currency: "GHS",
      reference,
      callback_url: params.callbackUrl,
      channels: params.channels || ["mobile_money", "card"],
      metadata: {
        purpose: "wallet_topup",
        accountPhoneNumber: resolvedAccountPhone,
        phoneNumber: resolvedAccountPhone,
        paymentPhoneNumber: normalizedPaymentPhone,
        amountGhs: Number(params.amount.toFixed(2)),
        displayName: params.displayName || profile.displayName || void 0
      }
    })
  });
  return {
    ...result,
    authorization_url: result.authorization_url,
    authorizationUrl: result.authorization_url
  };
}
async function verifyPaystackTransaction(reference) {
  const trimmed = reference.trim();
  if (!trimmed) throw new Error("A Paystack transaction reference is required.");
  if (SANDBOX_PAYSTACK_TX.has(trimmed)) {
    return SANDBOX_PAYSTACK_TX.get(trimmed);
  }
  return paystackRequest(`/transaction/verify/${encodeURIComponent(trimmed)}`, { method: "GET" });
}
function isPaystackSignatureValid(rawBody, signature) {
  const key = secretKey();
  if (!key || !signature) return false;
  const expected = import_crypto2.default.createHmac("sha512", key).update(rawBody).digest("hex");
  const left = Buffer.from(expected);
  const right = Buffer.from(signature);
  return left.length === right.length && import_crypto2.default.timingSafeEqual(left, right);
}
function settlePaystackTransaction(transaction) {
  const metadata = parseMetadata(transaction.metadata);
  const rawAccountPhone = metadata.accountPhoneNumber || metadata.phoneNumber || transaction.customer?.phone || "";
  const rawPaymentPhone = metadata.paymentPhoneNumber || transaction.customer?.phone || rawAccountPhone;
  const accountPhone = normalizeGhanaPhoneNumber(String(rawAccountPhone));
  const paymentPhone = normalizeGhanaPhoneNumber(String(rawPaymentPhone));
  const amountGhs = Number(transaction.amount) / 100;
  const expectedAmount = Number(metadata.amountGhs);
  if (transaction.status !== "success") throw new Error(`Payment is not successful. Current status: ${transaction.status || "unknown"}.`);
  if (transaction.currency !== "GHS") throw new Error("Payment currency mismatch. Expected GHS.");
  if (!/^\+233\d{9}$/.test(accountPhone)) throw new Error("The payment transaction does not contain a valid Ghana phone number.");
  if (Number.isFinite(expectedAmount) && expectedAmount > 0 && Math.round(expectedAmount * 100) !== Number(transaction.amount)) {
    throw new Error("Payment amount mismatch. Wallet was not credited.");
  }
  const existingUser = getUserProfile(accountPhone) || findUserByAccountOrPaymentPhone(paymentPhone);
  if (!existingUser) {
    throw new Error("No registered Wilpower account matches this payment. Please contact support with your payment reference.");
  }
  const existingTransaction = existingUser.transactions?.find((item) => item.reference === transaction.reference);
  if (existingTransaction) {
    return {
      success: true,
      alreadyCredited: true,
      amount: amountGhs,
      reference: transaction.reference,
      wallet: getUserWallet(existingUser.phoneNumber),
      user: existingUser
    };
  }
  const provider = transaction.channel === "card" ? "CARD" : "MOMO";
  const channelLabel = transaction.channel === "card" ? "Card" : "Mobile Money";
  const paidFromNote = paymentPhone && paymentPhone !== existingUser.phoneNumber ? ` via ${paymentPhone}` : "";
  const user = creditUserWallet(
    existingUser.phoneNumber,
    amountGhs,
    `Wallet top-up (${channelLabel}${paidFromNote})`,
    transaction.reference,
    provider,
    existingUser.phoneNumber
  );
  return {
    success: true,
    alreadyCredited: false,
    amount: amountGhs,
    reference: transaction.reference,
    wallet: getUserWallet(existingUser.phoneNumber),
    user
  };
}
async function createPaystackRefund(params) {
  const ref = String(params.transactionReference || "").trim();
  const amountInPesewas = Math.round(Number(params.amountGhs || 0) * 100);
  if (!ref) throw new Error("Paystack transaction reference is required.");
  if (!Number.isFinite(amountInPesewas) || amountInPesewas <= 0) {
    throw new Error("Refund amount must be greater than GH\u20B5 0.00.");
  }
  if (!secretKey() || ref.startsWith("SIM-")) {
    return {
      refundId: `SIM-RFD-${Date.now()}`,
      status: "processed",
      amountGhs: Number((amountInPesewas / 100).toFixed(2)),
      transactionReference: ref
    };
  }
  const data = await paystackRequest("/refund", {
    method: "POST",
    body: JSON.stringify({
      transaction: ref,
      amount: amountInPesewas,
      currency: "GHS",
      customer_note: params.customerNote.slice(0, 180),
      merchant_note: params.merchantNote.slice(0, 180)
    })
  });
  return {
    refundId: String(data?.id ?? `PS-RFD-${Date.now()}`),
    status: String(data?.status || "pending"),
    amountGhs: Number((amountInPesewas / 100).toFixed(2)),
    transactionReference: ref
  };
}

// server/refunds.ts
var import_fs7 = __toESM(require("fs"), 1);
var import_path7 = __toESM(require("path"), 1);
var DATA_DIR7 = import_path7.default.join(process.cwd(), "data");
var REFUNDS_FILE = import_path7.default.join(DATA_DIR7, "refunds.json");
var REFUNDS_MAP = /* @__PURE__ */ new Map();
function saveToDisk2() {
  try {
    if (!import_fs7.default.existsSync(DATA_DIR7)) {
      import_fs7.default.mkdirSync(DATA_DIR7, { recursive: true });
    }
    const payload = JSON.stringify(Array.from(REFUNDS_MAP.values()), null, 2);
    const tmp = `${REFUNDS_FILE}.tmp`;
    import_fs7.default.writeFileSync(tmp, payload, "utf8");
    import_fs7.default.renameSync(tmp, REFUNDS_FILE);
  } catch (err) {
    console.warn("[Refunds] Disk save warning:", err?.message || err);
  }
}
function loadFromDisk2() {
  try {
    if (!import_fs7.default.existsSync(REFUNDS_FILE)) return;
    const raw = import_fs7.default.readFileSync(REFUNDS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item?.id) REFUNDS_MAP.set(item.id, item);
      }
    }
  } catch (err) {
    console.warn("[Refunds] Disk load warning:", err?.message || err);
  }
}
function persistRefundToCloud(rec) {
  const { mysql: mysql4, pg } = getLedgerSqlPools();
  const payload = JSON.stringify(rec);
  if (mysql4) {
    void mysql4.query(
      "INSERT INTO wilpower_refunds (id, data, updated_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = NOW()",
      [rec.id, payload]
    ).catch((err) => console.warn("[Refunds] MySQL upsert warning:", err?.message || err));
  } else if (pg) {
    void pg.query(
      "INSERT INTO wilpower_refunds (id, data, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()",
      [rec.id, payload]
    ).catch((err) => console.warn("[Refunds] Postgres upsert warning:", err?.message || err));
  }
}
async function initRefundsStore() {
  loadFromDisk2();
  const { mysql: mysql4, pg } = getLedgerSqlPools();
  try {
    if (mysql4) {
      await mysql4.query(`
        CREATE TABLE IF NOT EXISTS wilpower_refunds (
          id VARCHAR(96) PRIMARY KEY,
          data LONGTEXT NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
      const [rows] = await mysql4.query("SELECT id, data FROM wilpower_refunds");
      let loaded = 0;
      for (const row of rows || []) {
        try {
          const parsed = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
          if (parsed?.id) {
            REFUNDS_MAP.set(parsed.id, parsed);
            loaded++;
          }
        } catch {
        }
      }
      console.log(`[Refunds] Loaded ${loaded} admin refund record(s) from Hostinger MySQL.`);
      saveToDisk2();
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
      const result = await pg.query("SELECT id, data FROM wilpower_refunds");
      for (const row of result.rows) {
        const parsed = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
        if (parsed?.id) REFUNDS_MAP.set(parsed.id, parsed);
      }
      saveToDisk2();
    }
  } catch (err) {
    console.warn("[Refunds] Cloud DB init warning (using disk fallback):", err?.message || err);
  }
}
function recordAdminRefund(input) {
  const rec = {
    ...input,
    id: input.id || `rfd-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    timestamp: input.timestamp || (/* @__PURE__ */ new Date()).toISOString(),
    driverPhone: normalizeGhanaPhoneNumber(input.driverPhone),
    amountGhs: Number(Math.max(0, Number(input.amountGhs || 0)).toFixed(2))
  };
  REFUNDS_MAP.set(rec.id, rec);
  saveToDisk2();
  persistRefundToCloud(rec);
  return rec;
}
function getAllAdminRefunds() {
  return Array.from(REFUNDS_MAP.values()).sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
}
function getRefundedAmountForRecord(recordId, sessionId) {
  if (!recordId && !sessionId) return 0;
  let total = 0;
  for (const r of REFUNDS_MAP.values()) {
    if (r.refundType !== "WALLET_REFUND") continue;
    const matchRecord = Boolean(recordId && r.sourceRecordId && r.sourceRecordId === recordId);
    const matchSession = Boolean(sessionId && r.sourceSessionId && r.sourceSessionId === sessionId);
    if (matchRecord || matchSession) {
      total += Number(r.amountGhs || 0);
    }
  }
  return Number(total.toFixed(2));
}
function getRefundedAmountForPaystackRef(paystackReference) {
  if (!paystackReference) return 0;
  let total = 0;
  for (const r of REFUNDS_MAP.values()) {
    if (r.refundType !== "PAYSTACK_REVERSAL") continue;
    if (r.paystackReference === paystackReference) {
      total += Number(r.amountGhs || 0);
    }
  }
  return Number(total.toFixed(2));
}
function getRefundSummary() {
  const all = getAllAdminRefunds();
  const walletRefundsTotalGhs = Number(
    all.filter((r) => r.refundType === "WALLET_REFUND").reduce((s, r) => s + Number(r.amountGhs || 0), 0).toFixed(2)
  );
  const paystackReversalsTotalGhs = Number(
    all.filter((r) => r.refundType === "PAYSTACK_REVERSAL").reduce((s, r) => s + Number(r.amountGhs || 0), 0).toFixed(2)
  );
  return {
    count: all.length,
    walletRefundsTotalGhs,
    paystackReversalsTotalGhs,
    totalRefundedGhs: Number((walletRefundsTotalGhs + paystackReversalsTotalGhs).toFixed(2))
  };
}

// server/stationTariffs.ts
var import_fs8 = __toESM(require("fs"), 1);
var import_path8 = __toESM(require("path"), 1);
var DATA_DIR8 = import_path8.default.join(process.cwd(), "data");
var TARIFFS_FILE = import_path8.default.join(DATA_DIR8, "station-tariffs.json");
var TARIFF_STATE = {
  stations: {},
  updatedAt: (/* @__PURE__ */ new Date()).toISOString()
};
function saveToDisk3() {
  try {
    if (!import_fs8.default.existsSync(DATA_DIR8)) {
      import_fs8.default.mkdirSync(DATA_DIR8, { recursive: true });
    }
    const tmp = `${TARIFFS_FILE}.tmp`;
    import_fs8.default.writeFileSync(tmp, JSON.stringify(TARIFF_STATE, null, 2), "utf8");
    import_fs8.default.renameSync(tmp, TARIFFS_FILE);
  } catch (err) {
    console.warn("[Station Tariffs] Disk save warning:", err?.message || err);
  }
}
function loadFromDisk3() {
  try {
    if (!import_fs8.default.existsSync(TARIFFS_FILE)) return;
    const raw = import_fs8.default.readFileSync(TARIFFS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && parsed.stations) {
      TARIFF_STATE = parsed;
    }
  } catch (err) {
    console.warn("[Station Tariffs] Disk load warning:", err?.message || err);
  }
}
function persistToCloud2() {
  const { mysql: mysql4, pg } = getLedgerSqlPools();
  const payload = JSON.stringify(TARIFF_STATE);
  if (mysql4) {
    void mysql4.query(
      "INSERT INTO wilpower_station_tariffs (id, data, updated_at) VALUES ('current', ?, NOW()) ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = NOW()",
      [payload]
    ).catch((err) => console.warn("[Station Tariffs] MySQL upsert warning:", err?.message || err));
  } else if (pg) {
    void pg.query(
      "INSERT INTO wilpower_station_tariffs (id, data, updated_at) VALUES ('current', $1::jsonb, NOW()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()",
      [payload]
    ).catch((err) => console.warn("[Station Tariffs] Postgres upsert warning:", err?.message || err));
  }
}
function applyPersistedTariffsToStations(stations) {
  for (const st of stations) {
    const entry = TARIFF_STATE.stations[st.stationId];
    const fallbackRate = TARIFF_STATE.defaultTariffPerKwh;
    st.connectors = st.connectors.map((c) => {
      const connOverride = entry?.connectors?.[String(c.connectorId)];
      const resolved = typeof connOverride === "number" && Number.isFinite(connOverride) && connOverride > 0 ? connOverride : typeof entry?.tariffPerKwh === "number" && Number.isFinite(entry.tariffPerKwh) && entry.tariffPerKwh > 0 ? entry.tariffPerKwh : typeof fallbackRate === "number" && Number.isFinite(fallbackRate) && fallbackRate > 0 ? fallbackRate : c.tariffPerKwh;
      const rounded = Number(resolved.toFixed(2));
      return {
        ...c,
        tariffPerKwh: rounded,
        tariffGhsPerKwh: rounded
      };
    });
  }
}
async function initStationTariffsStore(stations) {
  loadFromDisk3();
  const { mysql: mysql4, pg } = getLedgerSqlPools();
  try {
    if (mysql4) {
      await mysql4.query(`
        CREATE TABLE IF NOT EXISTS wilpower_station_tariffs (
          id VARCHAR(64) PRIMARY KEY,
          data LONGTEXT NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
      const [rows] = await mysql4.query(
        "SELECT data FROM wilpower_station_tariffs WHERE id = 'current'"
      );
      if (rows && rows.length > 0) {
        const parsed = typeof rows[0].data === "string" ? JSON.parse(rows[0].data) : rows[0].data;
        if (parsed && typeof parsed === "object" && parsed.stations) {
          TARIFF_STATE = parsed;
          saveToDisk3();
          console.log(
            `[Station Tariffs] Restored persisted tariffs from Hostinger MySQL (${Object.keys(TARIFF_STATE.stations).length} station(s)).`
          );
        }
      }
    } else if (pg) {
      await pg.query(`
        CREATE TABLE IF NOT EXISTS wilpower_station_tariffs (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      const res = await pg.query("SELECT data FROM wilpower_station_tariffs WHERE id = 'current'");
      if (res.rows.length > 0) {
        const parsed = typeof res.rows[0].data === "string" ? JSON.parse(res.rows[0].data) : res.rows[0].data;
        if (parsed && typeof parsed === "object" && parsed.stations) {
          TARIFF_STATE = parsed;
          saveToDisk3();
        }
      }
    }
  } catch (err) {
    console.warn("[Station Tariffs] Cloud DB init warning (using disk fallback):", err?.message || err);
  }
  applyPersistedTariffsToStations(stations);
}
function saveStationTariff(station, tariffPerKwh, connectorId, updatedBy = "Admin") {
  const rounded = Number(tariffPerKwh.toFixed(2));
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const prev = TARIFF_STATE.stations[station.stationId];
  const nextConnectors = { ...prev?.connectors || {} };
  if (connectorId !== void 0) {
    nextConnectors[String(connectorId)] = rounded;
  } else {
    for (const c of station.connectors) {
      nextConnectors[String(c.connectorId)] = rounded;
    }
  }
  const entry = {
    stationId: station.stationId,
    tariffPerKwh: connectorId === void 0 ? rounded : prev?.tariffPerKwh ?? rounded,
    connectors: nextConnectors,
    updatedAt: nowIso,
    updatedBy
  };
  TARIFF_STATE.stations[station.stationId] = entry;
  TARIFF_STATE.updatedAt = nowIso;
  TARIFF_STATE.updatedBy = updatedBy;
  applyPersistedTariffsToStations([station]);
  saveToDisk3();
  persistToCloud2();
  return entry;
}
function saveAllStationsTariff(stations, tariffPerKwh, updatedBy = "Admin") {
  const rounded = Number(tariffPerKwh.toFixed(2));
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  TARIFF_STATE.defaultTariffPerKwh = rounded;
  TARIFF_STATE.updatedAt = nowIso;
  TARIFF_STATE.updatedBy = updatedBy;
  for (const st of stations) {
    const connMap = {};
    for (const c of st.connectors) {
      connMap[String(c.connectorId)] = rounded;
    }
    TARIFF_STATE.stations[st.stationId] = {
      stationId: st.stationId,
      tariffPerKwh: rounded,
      connectors: connMap,
      updatedAt: nowIso,
      updatedBy
    };
  }
  applyPersistedTariffsToStations(stations);
  saveToDisk3();
  persistToCloud2();
  return TARIFF_STATE;
}
function getStationTariffsSnapshot() {
  return TARIFF_STATE;
}

// server/admin.ts
var import_crypto3 = __toESM(require("crypto"), 1);
var import_fs9 = __toESM(require("fs"), 1);
var import_path9 = __toESM(require("path"), 1);
var ADMIN_COOKIE = "wilpower_admin_session";
var SESSION_TTL_SECONDS = 60 * 60 * 8;
var DEFAULT_ADMIN_EMAIL = "admin@wilpower.local";
var DEFAULT_ADMIN_PASSWORD = "WilpowerLocalAdmin!2026";
var ADMIN_DATA_DIR = process.env.VERCEL ? import_path9.default.join("/tmp", "xcharge-data") : import_path9.default.join(process.cwd(), "data");
var ADMIN_PASSWORD_FILE = import_path9.default.join(ADMIN_DATA_DIR, "admin-password.json");
function isProduction() {
  return process.env.NODE_ENV === "production" || process.env.VERCEL === "1";
}
function sessionSecret() {
  return process.env.WILPOWER_ADMIN_SESSION_SECRET || process.env.OTP_SECRET || "wilpower-local-admin-session-secret-change-me";
}
function cleanEnv4(value, fallback) {
  const cleaned = (value || "").replace(/^["']|["']$/g, "").trim();
  return cleaned || fallback;
}
function configuredCredentials() {
  return {
    email: cleanEnv4(process.env.WILPOWER_ADMIN_EMAIL, DEFAULT_ADMIN_EMAIL).toLowerCase(),
    password: cleanEnv4(process.env.WILPOWER_ADMIN_PASSWORD, DEFAULT_ADMIN_PASSWORD),
    displayName: cleanEnv4(process.env.WILPOWER_ADMIN_NAME, "Wilpower Administrator"),
    role: cleanEnv4(process.env.WILPOWER_ADMIN_ROLE, "super_admin")
  };
}
function readPasswordOverride() {
  try {
    if (!import_fs9.default.existsSync(ADMIN_PASSWORD_FILE)) return null;
    const value = JSON.parse(import_fs9.default.readFileSync(ADMIN_PASSWORD_FILE, "utf8"));
    return value?.salt && value?.hash ? value : null;
  } catch {
    return null;
  }
}
function hashPassword(password, salt = import_crypto3.default.randomBytes(16).toString("hex")) {
  return {
    salt,
    hash: import_crypto3.default.scryptSync(password, salt, 64).toString("hex")
  };
}
function passwordMatches(password) {
  const trimmed = password.trim();
  const override = readPasswordOverride();
  if (override) {
    const candidate = Buffer.from(hashPassword(password, override.salt).hash, "hex");
    const expected = Buffer.from(override.hash, "hex");
    if (candidate.length === expected.length && import_crypto3.default.timingSafeEqual(candidate, expected)) {
      return true;
    }
  }
  if (safeEqual(password, configuredCredentials().password) || safeEqual(trimmed, configuredCredentials().password)) {
    return true;
  }
  if (safeEqual(password, DEFAULT_ADMIN_PASSWORD) || safeEqual(trimmed, DEFAULT_ADMIN_PASSWORD)) {
    return true;
  }
  return false;
}
function hasConfiguredPasswordOverride() {
  return Boolean(readPasswordOverride() || process.env.WILPOWER_ADMIN_PASSWORD);
}
function savePasswordOverride(password) {
  const hashed = hashPassword(password);
  try {
    if (!import_fs9.default.existsSync(ADMIN_DATA_DIR)) import_fs9.default.mkdirSync(ADMIN_DATA_DIR, { recursive: true });
    import_fs9.default.writeFileSync(ADMIN_PASSWORD_FILE, JSON.stringify({ ...hashed, changedAt: (/* @__PURE__ */ new Date()).toISOString() }, null, 2), "utf8");
    return true;
  } catch (error) {
    console.error("[Admin Auth] Could not persist password change:", error);
    return false;
  }
}
function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && import_crypto3.default.timingSafeEqual(leftBuffer, rightBuffer);
}
function encode(value) {
  return Buffer.from(value).toString("base64url");
}
function decode(value) {
  return Buffer.from(value, "base64url").toString("utf8");
}
function sign(value) {
  return import_crypto3.default.createHmac("sha256", sessionSecret()).update(value).digest("base64url");
}
function authenticateAdmin(email, password) {
  const credentials = configuredCredentials();
  const normalizedEmail = email.trim().toLowerCase();
  const validEmails = /* @__PURE__ */ new Set([
    credentials.email,
    DEFAULT_ADMIN_EMAIL,
    "admin@wilpower.energy"
  ]);
  if (!validEmails.has(normalizedEmail) || !passwordMatches(password)) return null;
  return {
    id: "admin-primary",
    email: normalizedEmail,
    displayName: credentials.displayName,
    role: credentials.role,
    mustChangePassword: false
  };
}
function changeAdminPassword(admin, currentPassword, newPassword) {
  if (!admin?.email || newPassword.length < 12 || !passwordMatches(currentPassword)) return null;
  if (!savePasswordOverride(newPassword)) return null;
  return { ...admin, mustChangePassword: false };
}
function issueAdminSession(identity) {
  const payload = encode(JSON.stringify({ ...identity, exp: Date.now() + SESSION_TTL_SECONDS * 1e3 }));
  return payload + "." + sign(payload);
}
function readAdminSession(req) {
  const cookieHeader = req.headers.cookie || "";
  const cookie = cookieHeader.split(";").map((part) => part.trim()).find((part) => part.startsWith(ADMIN_COOKIE + "="));
  const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : "";
  const token = cookie ? cookie.slice(ADMIN_COOKIE.length + 1) : bearer;
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !safeEqual(signature, sign(payload))) return null;
  try {
    const parsed = JSON.parse(decode(payload));
    if (!parsed.exp || parsed.exp < Date.now() || !parsed.email || !parsed.role) return null;
    return { id: parsed.id, email: parsed.email, displayName: parsed.displayName, role: parsed.role, mustChangePassword: parsed.mustChangePassword === true };
  } catch {
    return null;
  }
}
function setAdminCookie(res, token) {
  const secure = isProduction() ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${ADMIN_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secure}`);
}
function clearAdminCookie(res) {
  res.setHeader("Set-Cookie", `${ADMIN_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}
function requireAdmin(req, res, next) {
  const admin = readAdminSession(req);
  if (!admin) {
    res.status(401).json({ error: "Admin authentication required." });
    return;
  }
  req.admin = admin;
  next();
}
function requireAdminRole(...roles) {
  return (req, res, next) => {
    const admin = req.admin || readAdminSession(req);
    if (!admin) {
      res.status(401).json({ error: "Admin authentication required." });
      return;
    }
    if (!roles.includes(admin.role) && admin.role !== "super_admin") {
      res.status(403).json({ error: "Your admin role cannot perform this action." });
      return;
    }
    next();
  };
}
function adminDevelopmentInfo() {
  const credentials = configuredCredentials();
  return {
    localCredentialsEnabled: !isProduction(),
    defaultCredentialsEnabled: !hasConfiguredPasswordOverride(),
    email: credentials.email
  };
}

// server/ocpp16.ts
var import_crypto4 = __toESM(require("crypto"), 1);
var MAXPOWER_VCP160_COMMISSIONING = {
  stationId: "CL-KSI-001",
  internalId: "st-01",
  stationName: "Wilpower Station 1",
  locationAddress: "Opoku Bandoh Plaza, Asokwa Newroad, Eastern Bypass, Kumasi",
  chargeBoxId: "CL-KSI-001",
  factoryPileNumber: "19046744073709551615",
  vendor: "MaxPower",
  model: "VCP160 Dual-Gun DC Fast Charger (160kW)",
  firmwareVersion: "MP-VCP160-OCPP16J-v2.4.8",
  serialNumber: "MP160-GH-KSI-2026001",
  meterType: "DC-DIN-4Q-160KW",
  ocppProtocol: "OCPP 1.6 Edition 2 (OCPP-J JSON over WebSocket)",
  subprotocol: "ocpp1.6",
  adminPassword: "1",
  defaultPort: 5173,
  networkMode: "2.Ethernet (4G/LAN)",
  networkModeNote: "Choose Ethernet when using 4G card or network cable. Available network model: 1.WIFI, 2.Ethnet",
  outlets: [
    {
      connectorId: 1,
      hmiTab: "Outlet A",
      type: "GB/T",
      maxPowerKw: 160,
      tariffGhsPerKwh: 5
    },
    {
      connectorId: 2,
      hmiTab: "Outlet B",
      type: "GB/T",
      maxPowerKw: 160,
      tariffGhsPerKwh: 5
    }
  ],
  steps: [
    {
      step: 1,
      title: "Click Menu on Main HMI",
      instruction: 'On the charger touchscreen (showing Outlet A & Outlet B telemetry: Charging voltage V, Charging current A, Charge capacity kWh, Charging time min, Remaining time min, Amount of consumption, Card balance, Current electricity price /kWh, and Pile ID 19046744073709551615), tap the bottom-left "Menu" button.'
    },
    {
      step: 2,
      title: "Click System administrator",
      instruction: 'In the Menu grid (Charge record, Alarm record, Version information, Customer service hotline, Card inquiry, Auxiliary power, Module status, System administrator), tap "System administrator".'
    },
    {
      step: 3,
      title: "Enter password 1, and click OK",
      instruction: 'When prompted "Please enter the administrator password", enter password "1" using the on-screen keypad and tap "OK".'
    },
    {
      step: 4,
      title: "Click OCPP setup",
      instruction: 'Inside the System administrator menu (Charge record, Alarm record, Electricity price setting, System setting, Basic setup, Card management, Network setup, Parameter setting, Insulation detection, Module setting, Record debugging, OCPP setup), tap the bottom-right "OCPP setup" tile.'
    },
    {
      step: 5,
      title: "Set the OCPP URL and stake number on this page",
      instruction: 'Set OCPP connection to "Enable", enter the CSMS WebSocket URL in "URL setting", set port to 5173 (or 443 for TLS), set pile number (stake number) to "CL-KSI-001" (or keep factory ID "19046744073709551615"), and select Network mode "Ethernet" (used for both 4G SIM card and LAN cable). Verify Login status turns ONLINE.'
    }
  ]
};
function createDefaultOcpp16Config() {
  return [
    {
      key: "AllowOfflineTxForUnknownId",
      readonly: false,
      value: "true",
      description: "Allow offline authorization for unknown RFID/idTags when cellular backhaul drops"
    },
    {
      key: "AuthorizationCacheEnabled",
      readonly: false,
      value: "true",
      description: "Enable local authorization cache inside Charge Point"
    },
    {
      key: "AuthorizeRemoteTxRequests",
      readonly: false,
      value: "true",
      description: "Whether a remote request to start a transaction needs prior Authorize.req"
    },
    {
      key: "ClockAlignedDataInterval",
      readonly: false,
      value: "900",
      description: "Size (in seconds) of clock-aligned data interval (15 min)"
    },
    {
      key: "ConnectionTimeOut",
      readonly: false,
      value: "60",
      description: "Interval (in seconds) from RemoteStartTransaction until EV cable must be plugged in"
    },
    {
      key: "GetConfigurationMaxKeys",
      readonly: true,
      value: "50",
      description: "Maximum number of keys requested in a single GetConfiguration.req"
    },
    {
      key: "HeartbeatInterval",
      readonly: false,
      value: "60",
      description: "Interval (in seconds) of inactivity between Heartbeat.req PDUs"
    },
    {
      key: "LocalAuthorizeOffline",
      readonly: false,
      value: "true",
      description: "Whether the Charge Point starts a transaction offline for locally authorized idTags"
    },
    {
      key: "LocalPreAuthorize",
      readonly: false,
      value: "true",
      description: "Start transaction immediately using Local Authorization List before CSMS response"
    },
    {
      key: "MeterValuesAlignedData",
      readonly: false,
      value: "Energy.Active.Import.Register,Power.Active.Import",
      description: "Clock-aligned measurands reported in MeterValues.req"
    },
    {
      key: "MeterValuesSampledData",
      readonly: false,
      value: "Energy.Active.Import.Register,Power.Active.Import,Voltage,Current.Import,SoC,Temperature",
      description: "Sampled measurands included in every MeterValues.req during charging"
    },
    {
      key: "MeterValueSampleInterval",
      readonly: false,
      value: "5",
      description: "Interval between sampling of metering data (in seconds)"
    },
    {
      key: "MinimumStatusDuration",
      readonly: false,
      value: "2",
      description: "Minimum duration (seconds) a ConnectorStatus must be stable before StatusNotification.req"
    },
    {
      key: "NumberOfConnectors",
      readonly: true,
      value: "2",
      description: "Number of physical charging outlets (Outlet A: GB/T, Outlet B: GB/T)"
    },
    {
      key: "ResetRetries",
      readonly: false,
      value: "3",
      description: "Number of times to retry an unsuccessful Charge Point reset"
    },
    {
      key: "StopTransactionOnEVSideDisconnect",
      readonly: false,
      value: "true",
      description: "Automatically stop transaction when EV disconnects cable"
    },
    {
      key: "StopTransactionOnInvalidId",
      readonly: false,
      value: "true",
      description: "Stop ongoing transaction if Central System returns non-Accepted in StartTransaction.conf"
    },
    {
      key: "SupportedFeatureProfiles",
      readonly: true,
      value: "Core,FirmwareManagement,LocalAuthListManagement,Reservation,SmartCharging,RemoteTrigger",
      description: "Supported OCPP 1.6 Edition 2 Feature Profiles"
    },
    {
      key: "TransactionMessageAttempts",
      readonly: false,
      value: "3",
      description: "How often Charge Point attempts to submit Start/StopTransaction PDUs"
    },
    {
      key: "TransactionMessageRetryInterval",
      readonly: false,
      value: "30",
      description: "How long (seconds) Charge Point waits before resubmitting transaction PDUs"
    },
    {
      key: "UnlockConnectorOnEVSideDisconnect",
      readonly: false,
      value: "true",
      description: "Unlock physical connector lock when EV unplugs cable at vehicle side"
    },
    {
      key: "WebSocketPingInterval",
      readonly: false,
      value: "45",
      description: "Interval (seconds) between RFC 6455 WebSocket ping frames"
    },
    {
      key: "LocalAuthListEnabled",
      readonly: false,
      value: "true",
      description: "Whether the Local Authorization List is enabled"
    },
    {
      key: "ChargeProfileMaxStackLevel",
      readonly: true,
      value: "5",
      description: "Max allowed stackLevel for a SmartCharging ChargingProfile"
    },
    {
      key: "ChargingScheduleAllowedChargingRateUnit",
      readonly: true,
      value: "Current,Power",
      description: "Supported units for SmartCharging schedules (A or W)"
    },
    {
      key: "MaxChargingProfilesInstalled",
      readonly: true,
      value: "10",
      description: "Maximum number of ChargingProfiles installed at any time"
    },
    // MaxPower VCP160 Vendor-Specific Keys
    {
      key: "MaxPower.PileNumber",
      readonly: false,
      value: "CL-KSI-001",
      description: "MaxPower HMI Stake/Pile Number (supports CL-KSI-001 or 19046744073709551615)"
    },
    {
      key: "MaxPower.ElectricityPriceGhsPerKwh",
      readonly: false,
      value: "5.00",
      description: "Current electricity price displayed on charger HMI (GH\u20B5 / kWh)"
    },
    {
      key: "MaxPower.NetworkMode",
      readonly: false,
      value: "2.Ethernet (4G/LAN)",
      description: "Selected HMI Network Mode (1.WIFI or 2.Ethernet for 4G SIM / LAN cable)"
    }
  ];
}
var Ocpp16Engine = class {
  constructor(ctx) {
    this.configKeys = createDefaultOcpp16Config();
    this.reservations = [];
    this.chargingProfiles = [
      {
        chargingProfileId: 1,
        stackLevel: 0,
        chargingProfilePurpose: "ChargePointMaxProfile",
        chargingProfileKind: "Absolute",
        chargingSchedule: {
          chargingRateUnit: "W",
          chargingSchedulePeriod: [
            {
              startPeriod: 0,
              limit: 16e4,
              // 160 kW MaxPower VCP160 total cabinet limit
              numberPhases: 3
            }
          ]
        }
      }
    ];
    this.localAuthListVersion = 4;
    this.localAuthList = [
      {
        idTag: "VID-GH-8842-A",
        idTagInfo: { status: "Accepted", expiryDate: "2028-12-31T23:59:59.000Z", parentIdTag: "WILPOWER-GH" }
      },
      {
        idTag: "USER-RFID-991",
        idTagInfo: { status: "Accepted", expiryDate: "2028-12-31T23:59:59.000Z", parentIdTag: "WILPOWER-GH" }
      },
      {
        idTag: "RFID-KOFI-001",
        idTagInfo: { status: "Accepted", expiryDate: "2028-12-31T23:59:59.000Z", parentIdTag: "WILPOWER-GH" }
      },
      {
        idTag: "19046744073709551615",
        idTagInfo: { status: "Accepted", expiryDate: "2028-12-31T23:59:59.000Z", parentIdTag: "MAXPOWER-VCP160" }
      }
    ];
    this.nextTransactionId = 98420;
    /** Which outlet each transaction belongs to, so Stop/Meter frames never cross over between guns. */
    this.txMeta = /* @__PURE__ */ new Map();
    /** Last known lifetime meter reading (Wh) per station:connector, used to detect unanchored 0-start frames. */
    this.lastKnownMeterWh = /* @__PURE__ */ new Map();
    this.nextReservationId = 501;
    this.diagnosticsStatus = "Idle";
    this.firmwareStatus = "Idle";
    this.sockets = /* @__PURE__ */ new Map();
    this.realHardwareMap = /* @__PURE__ */ new Map();
    this.lastTransactionByConnector = /* @__PURE__ */ new Map();
    this.stoppedTransactionIds = /* @__PURE__ */ new Map();
    this.lastLiveMeterValuesAt = /* @__PURE__ */ new Map();
    this.pendingRemoteStops = /* @__PURE__ */ new Map();
    this.offlineGraceTimers = /* @__PURE__ */ new Map();
    this.pingIntervals = /* @__PURE__ */ new Map();
    this.pendingCalls = /* @__PURE__ */ new Map();
    this.ctx = ctx;
    this.startHeartbeatWatchdog(95e3);
  }
  getLastKnownMeterWh(chargeBoxId, connectorId) {
    return this.lastKnownMeterWh.get(`${this.normalizeChargeBoxId(chargeBoxId)}:${connectorId}`);
  }
  restoreActiveSessionMeta(session) {
    const boxId = this.normalizeChargeBoxId(session.stationId);
    const connId = session.connectorId || 1;
    if (session.transactionId) {
      this.txMeta.set(session.transactionId, {
        connectorId: connId,
        meterStartWh: session.meterStartWh || 0,
        replay: false
      });
      this.lastTransactionByConnector.set(`${boxId}:${connId}`, session.transactionId);
      if (session.transactionId > this.nextTransactionId) {
        this.nextTransactionId = session.transactionId;
      }
    }
    const station = this.findStation(boxId);
    const conn = station?.connectors.find((c) => c.connectorId === connId);
    if (conn) {
      conn.status = "Charging";
      conn.errorCode = "NoError";
    }
  }
  seedTransactionCounter(highestSeen) {
    if (Number.isFinite(highestSeen) && highestSeen > this.nextTransactionId) {
      this.nextTransactionId = highestSeen;
    }
  }
  markTransactionStopped(rawChargeBoxId, transactionId) {
    if (!transactionId || !Number.isFinite(transactionId)) return;
    const id = this.normalizeChargeBoxId(rawChargeBoxId);
    const now = Date.now();
    this.stoppedTransactionIds.set(`${id}:${transactionId}`, now);
    if (this.stoppedTransactionIds.size > 400) {
      for (const [k, ts] of this.stoppedTransactionIds.entries()) {
        if (now - ts > 24 * 60 * 60 * 1e3) this.stoppedTransactionIds.delete(k);
      }
    }
  }
  isTransactionStopped(rawChargeBoxId, transactionId) {
    if (!transactionId || !Number.isFinite(transactionId)) return false;
    const id = this.normalizeChargeBoxId(rawChargeBoxId);
    const ts = this.stoppedTransactionIds.get(`${id}:${transactionId}`);
    if (!ts) return false;
    if (Date.now() - ts > 24 * 60 * 60 * 1e3) {
      this.stoppedTransactionIds.delete(`${id}:${transactionId}`);
      return false;
    }
    return true;
  }
  getLastLiveMeterValuesAt(rawChargeBoxId, connectorId) {
    const id = this.normalizeChargeBoxId(rawChargeBoxId);
    return this.lastLiveMeterValuesAt.get(`${id}:${connectorId}`) || 0;
  }
  queueRemoteStop(rawChargeBoxId, transactionId) {
    const id = this.normalizeChargeBoxId(rawChargeBoxId);
    const list = this.pendingRemoteStops.get(id) || [];
    if (!list.some((item) => item.transactionId === transactionId)) {
      list.push({ transactionId, queuedAt: Date.now() });
      this.pendingRemoteStops.set(id, list);
    }
  }
  hasPendingRemoteStop(rawChargeBoxId) {
    const id = this.normalizeChargeBoxId(rawChargeBoxId);
    return (this.pendingRemoteStops.get(id)?.length || 0) > 0;
  }
  flushPendingRemoteStops(chargeBoxId) {
    const list = this.pendingRemoteStops.get(chargeBoxId);
    if (!list || list.length === 0) return;
    this.pendingRemoteStops.delete(chargeBoxId);
    for (const item of list) {
      if (Date.now() - item.queuedAt > 30 * 60 * 1e3) continue;
      console.log(`[OCPP Queue] Charger ${chargeBoxId} reconnected! Delivering queued RemoteStopTransaction (tx=${item.transactionId}).`);
      this.dispatchCentralSystemCommand(chargeBoxId, "RemoteStopTransaction", {
        transactionId: item.transactionId
      }).catch((err) => {
        console.warn("[OCPP Queue] Queued RemoteStop failed:", err?.message || err);
      });
    }
  }
  getLastTransactionId(rawChargeBoxId, connectorId) {
    const id = this.normalizeChargeBoxId(rawChargeBoxId);
    if (connectorId !== void 0) {
      const exact = this.lastTransactionByConnector.get(`${id}:${connectorId}`);
      if (exact) return exact;
      const lastMv = this.rh(id).lastMeterValues;
      if (lastMv && lastMv.connectorId === connectorId && lastMv.transactionId) {
        return lastMv.transactionId;
      }
      const lastStart = this.rh(id).lastStartTransaction;
      if (lastStart && lastStart.connectorId === connectorId && lastStart.transactionId) {
        return lastStart.transactionId;
      }
      return void 0;
    }
    for (const [k, v] of this.lastTransactionByConnector.entries()) {
      if (k.startsWith(`${id}:`)) return v;
    }
    return this.rh(id).lastStartTransaction?.transactionId ?? this.rh(id).lastMeterValues?.transactionId;
  }
  /** Per-charger real hardware telemetry (one record per chargeBoxId). */
  rh(rawChargeBoxId) {
    const id = this.normalizeChargeBoxId(rawChargeBoxId);
    let t = this.realHardwareMap.get(id);
    if (!t) {
      const st = this.ctx.getStations().find((s) => s.stationId === id);
      t = {
        hasRealConnection: false,
        socketCount: 0,
        chargeBoxId: id,
        pileNumber: st?.pileNumber || id,
        remoteAddress: null,
        subprotocol: null,
        connectedAt: null,
        lastSeenAt: null,
        vendor: null,
        model: null,
        firmwareVersion: null,
        serialNumber: null,
        meterType: null,
        lastBootNotification: null,
        lastHeartbeat: null,
        lastStatusNotification: null,
        lastMeterValues: null,
        lastStartTransaction: null,
        lastStopTransaction: null,
        realHardwareLogs: []
      };
      this.realHardwareMap.set(id, t);
    }
    return t;
  }
  getRealHardwareSnapshot(chargeBoxId = "CL-KSI-001") {
    const t = this.rh(chargeBoxId);
    return {
      ...t,
      socketCount: this.sockets.has(t.chargeBoxId) ? 1 : 0,
      realHardwareLogs: t.realHardwareLogs.slice(0, 30)
    };
  }
  getAllRealHardwareSnapshots() {
    const out = {};
    for (const st of this.ctx.getStations()) {
      out[st.stationId] = this.getRealHardwareSnapshot(st.stationId);
    }
    return out;
  }
  startHeartbeatWatchdog(timeoutMs = 95e3) {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.watchdogTimer = setInterval(() => {
      this.checkHeartbeatTimeout(timeoutMs);
    }, 1e4);
  }
  checkHeartbeatTimeout(timeoutMs = 95e3) {
    for (const t of this.realHardwareMap.values()) {
      const station = this.findStation(t.chargeBoxId);
      const liveSock = this.sockets.get(t.chargeBoxId);
      if (!t.hasRealConnection && !station?.isOnline && !liveSock) continue;
      const last = t.lastSeenAt || t.lastHeartbeat || liveSock?.connectedAt;
      if (!last) continue;
      const elapsed = Date.now() - new Date(last).getTime();
      if (elapsed <= timeoutMs) continue;
      console.warn(
        `[OCPP Watchdog] Charger ${t.chargeBoxId} sent no real OCPP messages for ${Math.round(elapsed / 1e3)}s (> ${Math.round(timeoutMs / 1e3)}s). Marking OFFLINE.`
      );
      t.hasRealConnection = false;
      t.socketCount = 0;
      if (liveSock && !liveSock.socket.destroyed) {
        liveSock.socket.__wpDisconnectReason = "OCPP_HEARTBEAT_TIMEOUT";
        try {
          liveSock.socket.destroy();
        } catch {
        }
      }
      this.sockets.delete(t.chargeBoxId);
      if (station) {
        station.isOnline = false;
      }
      this.ctx.onSocketLifecycleEvent?.({
        type: "WS_DISCONNECTED",
        chargeBoxId: t.chargeBoxId,
        remoteAddress: t.remoteAddress || "unknown",
        reason: "OCPP_HEARTBEAT_TIMEOUT"
      });
    }
  }
  normalizeChargeBoxId(rawId) {
    const cleaned = decodeURIComponent(String(rawId || "").trim());
    if (!cleaned || cleaned === "19046744073709551615") {
      return "CL-KSI-001";
    }
    const stations = this.ctx.getStations();
    const matched = stations.find(
      (s) => s.stationId.toLowerCase() === cleaned.toLowerCase() || s.id.toLowerCase() === cleaned.toLowerCase() || s.pileNumber && s.pileNumber === cleaned
    );
    return matched ? matched.stationId : cleaned;
  }
  findStation(chargeBoxIdOrStationId) {
    const normalized = this.normalizeChargeBoxId(chargeBoxIdOrStationId);
    const stations = this.ctx.getStations();
    return stations.find(
      (s) => s.stationId === normalized || s.id === chargeBoxIdOrStationId || s.pileNumber === chargeBoxIdOrStationId
    ) || (chargeBoxIdOrStationId ? void 0 : stations[0]);
  }
  allocateTransactionId() {
    this.nextTransactionId += 1;
    return this.nextTransactionId;
  }
  getConfigurationKeys(requestedKeys) {
    if (!requestedKeys || requestedKeys.length === 0) {
      return { configurationKey: [...this.configKeys], unknownKey: [] };
    }
    const configurationKey = [];
    const unknownKey = [];
    for (const k of requestedKeys) {
      const found = this.configKeys.find((item) => item.key.toLowerCase() === k.toLowerCase());
      if (found) {
        configurationKey.push(found);
      } else {
        unknownKey.push(k);
      }
    }
    return { configurationKey, unknownKey };
  }
  changeConfigurationKey(key, value) {
    const found = this.configKeys.find((item) => item.key.toLowerCase() === key.toLowerCase());
    if (!found) {
      return "NotSupported";
    }
    if (found.readonly) {
      return "Rejected";
    }
    found.value = String(value);
    return "Accepted";
  }
  getReservations() {
    return this.reservations;
  }
  getChargingProfiles() {
    return this.chargingProfiles;
  }
  getConnectedChargePoints() {
    return Array.from(this.sockets.values()).map((s) => ({
      chargeBoxId: s.chargeBoxId,
      pileNumber: s.pileNumber,
      remoteAddress: s.remoteAddress,
      connectedAt: s.connectedAt,
      lastSeenAt: s.lastSeenAt,
      subprotocol: s.subprotocol
    }));
  }
  getStatusSnapshot(hostHeader, chargeBoxId = "CL-KSI-001") {
    const host = hostHeader || "localhost:5173";
    const isSecure = host.includes(".vercel.app") || host.includes(".run.app");
    const wsScheme = isSecure ? "wss" : "ws";
    const station = this.findStation(chargeBoxId);
    return {
      protocol: "OCPP 1.6 Edition 2 (OCPP-J)",
      subprotocol: "ocpp1.6",
      supportedFeatureProfiles: [
        "Core",
        "FirmwareManagement",
        "LocalAuthListManagement",
        "Reservation",
        "SmartCharging",
        "RemoteTrigger"
      ],
      websocketEndpoints: {
        primary: `${wsScheme}://${host}/ocpp/1.6/CL-KSI-001`,
        factoryPileAlias: `${wsScheme}://${host}/ocpp/1.6/19046744073709551615`,
        shortPath: `${wsScheme}://${host}/ocpp/CL-KSI-001`,
        byStation: Object.fromEntries(
          this.ctx.getStations().map((s) => [s.stationId, `${wsScheme}://${host}/ocpp/1.6/${s.stationId}`])
        )
      },
      commissioning: MAXPOWER_VCP160_COMMISSIONING,
      greenwoodStation: station,
      connectedSockets: this.getConnectedChargePoints(),
      realHardware: this.getRealHardwareSnapshot(chargeBoxId),
      realHardwareByBox: this.getAllRealHardwareSnapshots(),
      allStations: this.ctx.getStations(),
      activeSession: this.ctx.getActiveSession(),
      configurationKeys: this.configKeys,
      reservations: this.reservations,
      chargingProfiles: this.chargingProfiles,
      localAuthListVersion: this.localAuthListVersion,
      diagnosticsStatus: this.diagnosticsStatus,
      firmwareStatus: this.firmwareStatus,
      recentFrames: this.ctx.getLogs().slice(0, 25)
    };
  }
  // ==========================================
  // 4. HANDLE CHARGE POINT -> CENTRAL SYSTEM (SECTION 4)
  // ==========================================
  handleChargePointCall(rawChargeBoxId, action, payload = {}, uniqueId = `msg-${Date.now()}`, isRealHardware = false, remoteAddress) {
    const chargeBoxId = this.normalizeChargeBoxId(rawChargeBoxId);
    const station = this.findStation(chargeBoxId);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    if (station && isRealHardware) {
      station.isOnline = true;
      station.lastHeartbeat = nowIso;
    }
    const rhw = this.rh(chargeBoxId);
    if (isRealHardware) {
      rhw.hasRealConnection = true;
      rhw.lastSeenAt = nowIso;
      if (remoteAddress) rhw.remoteAddress = remoteAddress;
      rhw.realHardwareLogs.unshift({
        id: `rh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowIso,
        action,
        direction: "INCOMING",
        payload,
        remoteAddress: remoteAddress || "127.0.0.1",
        uniqueId
      });
      if (rhw.realHardwareLogs.length > 50) {
        rhw.realHardwareLogs.pop();
      }
    }
    this.ctx.pushLog(chargeBoxId, "INCOMING", action, payload, 2, uniqueId);
    let responsePayload = {};
    switch (action) {
      case "BootNotification": {
        if (station) {
          station.vendor = payload.chargePointVendor || station.vendor || "MaxPower";
          station.model = payload.chargePointModel || station.model || "VCP160";
          station.firmwareVersion = payload.firmwareVersion || station.firmwareVersion || "MP-VCP160-OCPP16J-v2.4.8";
          station.serialNumber = payload.chargePointSerialNumber || station.serialNumber || "MP160-GH-KSI-2026001";
          station.meterType = payload.meterType || station.meterType || "DC-DIN-4Q-160KW";
          station.isOnline = true;
          station.lastHeartbeat = nowIso;
          station.connectors.forEach((c) => {
            if (c.status === "Unavailable") {
              c.status = "Available";
              c.errorCode = "NoError";
            }
          });
        }
        if (isRealHardware) {
          rhw.lastBootNotification = {
            receivedAt: nowIso,
            chargePointVendor: payload.chargePointVendor,
            chargePointModel: payload.chargePointModel,
            chargePointSerialNumber: payload.chargePointSerialNumber,
            firmwareVersion: payload.firmwareVersion,
            meterType: payload.meterType,
            rawPayload: payload
          };
          if (payload.chargePointVendor) rhw.vendor = payload.chargePointVendor;
          if (payload.chargePointModel) rhw.model = payload.chargePointModel;
          if (payload.firmwareVersion) rhw.firmwareVersion = payload.firmwareVersion;
          if (payload.chargePointSerialNumber) rhw.serialNumber = payload.chargePointSerialNumber;
          if (payload.meterType) rhw.meterType = payload.meterType;
        }
        const heartbeatKey = this.configKeys.find((k) => k.key === "HeartbeatInterval");
        const intervalSec = heartbeatKey ? parseInt(heartbeatKey.value, 10) || 60 : 60;
        responsePayload = {
          status: "Accepted",
          currentTime: nowIso,
          interval: intervalSec
        };
        break;
      }
      case "Heartbeat": {
        if (station && isRealHardware) {
          station.isOnline = true;
          station.lastHeartbeat = nowIso;
        }
        if (isRealHardware) {
          rhw.lastHeartbeat = nowIso;
        }
        responsePayload = {
          currentTime: nowIso
        };
        break;
      }
      case "Authorize": {
        const idTag = String(payload.idTag || "VID-GH-8842-A");
        const entry = this.localAuthList.find((e) => e.idTag === idTag);
        responsePayload = {
          idTagInfo: entry ? entry.idTagInfo : {
            status: "Accepted",
            expiryDate: new Date(Date.now() + 365 * 24 * 3600 * 1e3).toISOString(),
            parentIdTag: "WILPOWER-GH"
          }
        };
        break;
      }
      case "StatusNotification": {
        const connectorId = Number(payload.connectorId ?? 1);
        const status = payload.status || "Available";
        const errorCode = payload.errorCode || "NoError";
        if (station) {
          if (connectorId === 0) {
            station.isOnline = status !== "Unavailable";
            if (status === "Faulted" || status === "Unavailable") {
              station.connectors.forEach((c) => {
                c.status = status;
                c.errorCode = errorCode;
              });
            } else if (status === "Available") {
              station.connectors.forEach((c) => {
                if (c.status === "Faulted" || c.status === "Unavailable") {
                  c.status = "Available";
                  c.errorCode = "NoError";
                }
              });
            }
          } else {
            const conn = station.connectors.find((c) => c.connectorId === connectorId || c.id === connectorId);
            if (conn) {
              conn.status = status;
              conn.errorCode = errorCode;
              if (status === "Available" || status === "Faulted" || status === "Unavailable") {
                conn.currentPowerKw = 0;
              }
              if (payload.info) conn.info = String(payload.info);
            }
            if (isRealHardware && (status === "Available" || status === "Faulted" || status === "Unavailable")) {
              const stale = this.ctx.getActiveSession(chargeBoxId, connectorId);
              if (stale && stale.status === "Charging" && this.ctx.onRemoteStopSession) {
                const lastLiveMvAt = this.getLastLiveMeterValuesAt(chargeBoxId, connectorId);
                const msSinceLiveMv = lastLiveMvAt > 0 ? Date.now() - lastLiveMvAt : Infinity;
                const elapsedSec = stale.elapsedSeconds || Math.round((Date.now() - (stale.startTime || Date.now())) / 1e3);
                const shouldClose = status === "Faulted" || status === "Unavailable" || elapsedSec >= 15 && msSinceLiveMv > 15e3 || elapsedSec >= 20 && (stale.currentPowerKw || 0) <= 0.1;
                if (shouldClose) {
                  console.warn(
                    `[OCPP Status Sync] Closing stale session ${stale.sessionId} (tx=${stale.transactionId}) on ${chargeBoxId} Outlet ${connectorId} after hardware reported ${status}.`
                  );
                  this.markTransactionStopped(chargeBoxId, stale.transactionId);
                  this.lastLiveMeterValuesAt.delete(`${chargeBoxId}:${connectorId}`);
                  this.ctx.onRemoteStopSession({
                    chargeBoxId,
                    connectorId,
                    transactionId: stale.transactionId,
                    idTag: stale.idTag,
                    reason: status === "Faulted" ? "Other" : "PowerLoss",
                    meterStopWh: stale.meterStopWh
                  });
                  this.lastTransactionByConnector.delete(`${chargeBoxId}:${connectorId}`);
                }
              }
            }
          }
        }
        if (isRealHardware) {
          rhw.lastStatusNotification = {
            receivedAt: nowIso,
            connectorId,
            status,
            errorCode,
            info: payload.info ? String(payload.info) : void 0,
            rawPayload: payload
          };
        }
        responsePayload = {};
        break;
      }
      case "StartTransaction": {
        const connectorId = Number(payload.connectorId || 1);
        const idTag = String(payload.idTag || "VID-GH-8842-A");
        const meterStartWh = Number(payload.meterStart || 0);
        const transactionId = this.allocateTransactionId();
        const startTsMs = payload.timestamp ? Date.parse(String(payload.timestamp)) : NaN;
        const startAgeMs = Number.isFinite(startTsMs) ? Date.now() - startTsMs : 0;
        const appSessionWaiting = this.ctx.getActiveSession(chargeBoxId, connectorId);
        const isReplayStart = isRealHardware && !appSessionWaiting && startAgeMs > 15 * 60 * 1e3 && startAgeMs < 400 * 24 * 60 * 60 * 1e3;
        if (isReplayStart) {
          this.txMeta.set(transactionId, { connectorId, meterStartWh, replay: true });
          this.ctx.onChargerTransactionEvent?.({
            type: "START",
            chargeBoxId,
            connectorId,
            transactionId,
            idTag,
            meterWh: meterStartWh,
            timestamp: payload.timestamp,
            replay: true
          });
          responsePayload = {
            transactionId,
            idTagInfo: { status: "Accepted", parentIdTag: "WILPOWER-GH" }
          };
          break;
        }
        if (station) {
          const conn = station.connectors.find((c) => c.connectorId === connectorId || c.id === connectorId) || station.connectors[0];
          if (conn) {
            conn.status = "Charging";
            conn.errorCode = "NoError";
            conn.reservedByIdTag = void 0;
            conn.reservationId = void 0;
            conn.reservationExpiryDate = void 0;
          }
          if (payload.reservationId) {
            const res = this.reservations.find((r) => r.reservationId === Number(payload.reservationId));
            if (res) res.status = "Used";
          }
          if (this.ctx.onRemoteStartSession) {
            const session = this.ctx.onRemoteStartSession({
              station,
              connectorId: conn ? conn.connectorId : 1,
              idTag,
              transactionId
            });
            session.meterStartWh = meterStartWh;
            session.meterStopWh = meterStartWh;
            session.isRealHardware = isRealHardware;
            this.lastTransactionByConnector.set(`${chargeBoxId}:${conn ? conn.connectorId : connectorId}`, transactionId);
            this.ctx.onMeterValuesUpdate?.(session);
          }
        }
        if (isRealHardware && meterStartWh > 0) {
          this.lastKnownMeterWh.set(`${chargeBoxId}:${connectorId}`, Math.round(meterStartWh));
        }
        this.txMeta.set(transactionId, { connectorId, meterStartWh, replay: false });
        if (isRealHardware) {
          rhw.lastStartTransaction = {
            receivedAt: nowIso,
            transactionId,
            connectorId,
            idTag,
            meterStartWh
          };
          this.ctx.onChargerTransactionEvent?.({
            type: "START",
            chargeBoxId,
            connectorId,
            transactionId,
            idTag,
            meterWh: meterStartWh,
            timestamp: payload.timestamp,
            replay: false
          });
        }
        responsePayload = {
          transactionId,
          idTagInfo: {
            status: "Accepted",
            expiryDate: new Date(Date.now() + 864e5).toISOString(),
            parentIdTag: "WILPOWER-GH"
          }
        };
        break;
      }
      case "MeterValues": {
        const mvConnectorId = Number(payload.connectorId ?? 0) || void 0;
        const mvTransactionId = payload.transactionId ? Number(payload.transactionId) : void 0;
        if (isRealHardware && mvTransactionId && mvConnectorId) {
          this.lastTransactionByConnector.set(`${chargeBoxId}:${mvConnectorId}`, mvTransactionId);
        }
        let active = this.ctx.getActiveSession(chargeBoxId, mvConnectorId, mvTransactionId);
        if (active && isRealHardware && mvTransactionId && active.transactionId !== mvTransactionId) {
          active.transactionId = mvTransactionId;
          const existingMeta = this.txMeta.get(mvTransactionId);
          if (!existingMeta) {
            this.txMeta.set(mvTransactionId, {
              connectorId: mvConnectorId ?? active.connectorId,
              meterStartWh: active.meterStartWh || 0,
              replay: false
            });
          }
        }
        let sampledVoltageV;
        let sampledCurrentA;
        let sampledPowerKw;
        let sampledSoc;
        let sampledEnergyKwh;
        let sampledTempC;
        if (Array.isArray(payload.meterValue)) {
          for (const mv of payload.meterValue) {
            const samples = Array.isArray(mv.sampledValue) ? mv.sampledValue : [];
            for (const sv of samples) {
              const val = parseFloat(sv.value);
              if (isNaN(val)) continue;
              const measurand = String(sv.measurand || "Energy.Active.Import.Register");
              const unit = String(sv.unit || "");
              const location = String(sv.location || "");
              const phase = String(sv.phase || "");
              const isOutletSample = !location || location === "Outlet";
              if (measurand === "Energy.Active.Import.Register" && isOutletSample) {
                const valWh = unit.toLowerCase() === "kwh" ? val * 1e3 : val;
                if (isRealHardware && mvTransactionId !== void 0) {
                  this.ctx.onChargerTransactionEvent?.({
                    type: "METER",
                    chargeBoxId,
                    connectorId: mvConnectorId,
                    transactionId: mvTransactionId,
                    meterWh: valWh,
                    replay: false
                  });
                }
                if (isRealHardware && valWh > 0 && mvConnectorId) {
                  this.lastKnownMeterWh.set(`${chargeBoxId}:${mvConnectorId}`, Math.round(valWh));
                }
                if (active) {
                  const connMaxKw = station?.connectors.find((c) => c.connectorId === (mvConnectorId ?? active.connectorId))?.maxPowerKw || 160;
                  const elapsedSec = Math.max(
                    5,
                    active.elapsedSeconds || Math.round((Date.now() - (active.startTime || Date.now())) / 1e3)
                  );
                  const maxPossibleWh = Math.max(2e3, Math.round(connMaxKw * 1e3 * elapsedSec / 3600 * 1.25));
                  if ((active.meterStartWh === void 0 || active.meterStartWh === 0) && valWh > maxPossibleWh) {
                    active.meterStartWh = Math.round(valWh);
                    const meta = mvTransactionId !== void 0 ? this.txMeta.get(mvTransactionId) : void 0;
                    if (meta && meta.meterStartWh === 0) {
                      meta.meterStartWh = Math.round(valWh);
                    }
                  }
                  const startWh = active.meterStartWh || 0;
                  const deltaWh = Math.max(0, valWh - startWh);
                  const sessionKwh = Number((deltaWh / 1e3).toFixed(3));
                  active.kwhDelivered = sessionKwh;
                  active.meterStopWh = Math.round(valWh);
                  const rate = active.tariffPerKwh || 5;
                  active.accruedCost = Number((active.kwhDelivered * rate).toFixed(2));
                  sampledEnergyKwh = sessionKwh;
                } else {
                  const startWh = rhw.lastStartTransaction?.meterStartWh ?? 0;
                  sampledEnergyKwh = Number((Math.max(0, valWh - startWh) / 1e3).toFixed(3));
                }
              } else if (measurand === "Power.Active.Import" && isOutletSample && !phase) {
                const kw = unit.toLowerCase() === "kw" ? val : val / 1e3;
                sampledPowerKw = Number(Math.max(0, kw).toFixed(1));
                if (active) active.currentPowerKw = sampledPowerKw;
              } else if (measurand === "Voltage" && isOutletSample && !phase) {
                sampledVoltageV = Number(val.toFixed(1));
                if (active) active.voltageV = sampledVoltageV;
              } else if (measurand === "Current.Import" && isOutletSample && !phase) {
                sampledCurrentA = Number(val.toFixed(1));
                if (active) active.currentA = sampledCurrentA;
              } else if (measurand === "SoC") {
                sampledSoc = Math.min(100, Math.max(0, Number(val.toFixed(1))));
                if (active) active.currentSocPercent = sampledSoc;
              } else if (measurand === "Temperature") {
                sampledTempC = Number(val.toFixed(1));
                if (active) active.temperatureC = sampledTempC;
              }
            }
          }
        }
        if (!active && isRealHardware && station && mvConnectorId && mvTransactionId && (sampledPowerKw !== void 0 && sampledPowerKw > 0.5 || sampledCurrentA !== void 0 && sampledCurrentA > 1) && this.ctx.onRemoteStartSession) {
          const existingMeta = this.txMeta.get(mvTransactionId);
          const ledgerRec = this.ctx.lookupChargerTransaction?.(chargeBoxId, mvConnectorId, mvTransactionId);
          const alreadyStopped = this.isTransactionStopped(chargeBoxId, mvTransactionId) || rhw.lastStopTransaction?.transactionId === mvTransactionId || ledgerRec?.status === "STOPPED";
          const isResidualDischarge = sampledVoltageV !== void 0 && sampledVoltageV < 50;
          const connObj = station.connectors.find((c) => c.connectorId === mvConnectorId);
          const connIdleLowPower = (connObj?.status === "Available" || connObj?.status === "Faulted" || connObj?.status === "Unavailable") && (sampledPowerKw ?? 0) < 2;
          if (alreadyStopped || isResidualDischarge || connIdleLowPower) {
            console.log(
              `[OCPP MeterValues Guard] Ignored trailing/post-stop MeterValues for ${chargeBoxId} Outlet ${mvConnectorId} tx=${mvTransactionId} (stopped=${alreadyStopped}, V=${sampledVoltageV ?? "n/a"}, kW=${sampledPowerKw ?? "n/a"}, status=${connObj?.status || "n/a"}).`
            );
          } else {
            const lastStart = rhw.lastStartTransaction && (rhw.lastStartTransaction.transactionId === mvTransactionId || rhw.lastStartTransaction.connectorId === mvConnectorId) ? rhw.lastStartTransaction : void 0;
            const recoveredIdTag = ledgerRec?.idTag || lastStart?.idTag || "RECOVERED";
            const recoveredStartWh = existingMeta?.meterStartWh || ledgerRec?.meterStartWh || lastStart?.meterStartWh || 0;
            active = this.ctx.onRemoteStartSession({
              station,
              connectorId: mvConnectorId,
              idTag: recoveredIdTag,
              transactionId: mvTransactionId
            });
            active.isRealHardware = true;
            if (recoveredStartWh > 0 && (!active.meterStartWh || active.meterStartWh === 0)) {
              active.meterStartWh = recoveredStartWh;
            }
            if (sampledPowerKw !== void 0) active.currentPowerKw = sampledPowerKw;
            if (sampledVoltageV !== void 0) active.voltageV = sampledVoltageV;
            if (sampledCurrentA !== void 0) active.currentA = sampledCurrentA;
            if (sampledSoc !== void 0) active.currentSocPercent = sampledSoc;
            if (sampledTempC !== void 0) active.temperatureC = sampledTempC;
            const rawOutletWh = (() => {
              if (!Array.isArray(payload.meterValue)) return void 0;
              for (const mv of payload.meterValue) {
                for (const sv of Array.isArray(mv.sampledValue) ? mv.sampledValue : []) {
                  const loc = String(sv.location || "");
                  if (String(sv.measurand || "Energy.Active.Import.Register") === "Energy.Active.Import.Register" && (!loc || loc === "Outlet")) {
                    const v = parseFloat(sv.value);
                    if (!isNaN(v)) return String(sv.unit || "").toLowerCase() === "kwh" ? v * 1e3 : v;
                  }
                }
              }
              return void 0;
            })();
            if (rawOutletWh !== void 0 && active.meterStartWh && active.meterStartWh > 0 && rawOutletWh >= active.meterStartWh) {
              active.kwhDelivered = Number(((rawOutletWh - active.meterStartWh) / 1e3).toFixed(3));
              active.meterStopWh = Math.round(rawOutletWh);
              active.accruedCost = Number((active.kwhDelivered * (active.tariffPerKwh || 5)).toFixed(2));
            }
            this.lastTransactionByConnector.set(`${chargeBoxId}:${mvConnectorId}`, mvTransactionId);
            this.txMeta.set(mvTransactionId, {
              connectorId: mvConnectorId,
              meterStartWh: active.meterStartWh || 0,
              replay: false
            });
          }
        }
        if (active && isRealHardware && mvConnectorId && (sampledPowerKw ?? 0) > 0.5 && (sampledVoltageV === void 0 || sampledVoltageV >= 50)) {
          this.lastLiveMeterValuesAt.set(`${chargeBoxId}:${mvConnectorId}`, Date.now());
        }
        if (active) {
          if (station && mvConnectorId) {
            const conn = station.connectors.find((c) => c.connectorId === mvConnectorId);
            if (conn && sampledPowerKw !== void 0) {
              conn.currentPowerKw = sampledPowerKw;
            }
          }
          if (active.targetKwh && active.currentPowerKw > 0) {
            const remainingKwh = Math.max(0, active.targetKwh - active.kwhDelivered);
            active.remainingMinutes = Math.max(1, Math.round(remainingKwh / active.currentPowerKw * 60));
          }
          active.meterValuesLog.push({
            timestamp: nowIso,
            soc: Math.round((active.currentSocPercent || 0) * 10) / 10,
            powerKw: Math.round((active.currentPowerKw || 0) * 10) / 10,
            kwhTotal: Math.round((active.kwhDelivered || 0) * 1e3) / 1e3
          });
          if (active.meterValuesLog.length > 40) active.meterValuesLog.shift();
          this.ctx.onMeterValuesUpdate?.(active);
        }
        if (isRealHardware) {
          rhw.lastMeterValues = {
            receivedAt: nowIso,
            connectorId: mvConnectorId ?? 1,
            transactionId: mvTransactionId,
            voltageV: sampledVoltageV ?? active?.voltageV,
            currentA: sampledCurrentA ?? active?.currentA,
            powerKw: sampledPowerKw ?? active?.currentPowerKw,
            socPercent: sampledSoc ?? active?.currentSocPercent,
            energyKwh: sampledEnergyKwh ?? active?.kwhDelivered,
            temperatureC: sampledTempC ?? active?.temperatureC
          };
        }
        responsePayload = {};
        break;
      }
      case "StopTransaction": {
        const reason = payload.reason || "Local";
        const meterStopWh = payload.meterStop !== void 0 ? Number(payload.meterStop) : void 0;
        const txId = payload.transactionId !== void 0 ? Number(payload.transactionId) : void 0;
        const stopMeta = txId !== void 0 ? this.txMeta.get(txId) : void 0;
        if (isRealHardware && meterStopWh && meterStopWh > 0 && stopMeta?.connectorId) {
          this.lastKnownMeterWh.set(`${chargeBoxId}:${stopMeta.connectorId}`, Math.round(meterStopWh));
        }
        const isReplayStop = Boolean(stopMeta?.replay);
        if (txId !== void 0) {
          this.markTransactionStopped(chargeBoxId, txId);
        }
        if (!isReplayStop && stopMeta?.connectorId) {
          this.lastLiveMeterValuesAt.delete(`${chargeBoxId}:${stopMeta.connectorId}`);
          const tracked = this.lastTransactionByConnector.get(`${chargeBoxId}:${stopMeta.connectorId}`);
          if (tracked === txId) {
            this.lastTransactionByConnector.delete(`${chargeBoxId}:${stopMeta.connectorId}`);
          }
          if (rhw.lastMeterValues?.transactionId === txId) {
            rhw.lastMeterValues = null;
          }
          if (rhw.lastStartTransaction?.transactionId === txId) {
            rhw.lastStartTransaction = null;
          }
        }
        if (!isReplayStop && this.ctx.onRemoteStopSession) {
          this.ctx.onRemoteStopSession({
            chargeBoxId,
            connectorId: stopMeta?.connectorId,
            transactionId: txId,
            idTag: payload.idTag ? String(payload.idTag) : void 0,
            reason,
            meterStopWh
          });
        }
        if (isRealHardware && txId !== void 0 && meterStopWh !== void 0) {
          this.ctx.onChargerTransactionEvent?.({
            type: "STOP",
            chargeBoxId,
            connectorId: stopMeta?.connectorId,
            transactionId: txId,
            meterWh: meterStopWh,
            timestamp: payload.timestamp,
            reason: String(reason || "Local"),
            replay: isReplayStop
          });
        }
        if (isRealHardware) {
          const meterStop = meterStopWh ?? 0;
          const startWh = stopMeta?.meterStartWh ?? rhw.lastStartTransaction?.meterStartWh ?? 0;
          const energyKwh = Math.max(0, (meterStop - startWh) / 1e3);
          const rate = station?.connectors?.[0]?.tariffPerKwh ?? 5;
          rhw.lastStopTransaction = {
            receivedAt: nowIso,
            transactionId: txId || 1,
            meterStopWh: meterStop,
            reason: String(reason || "Local"),
            totalEnergyKwh: Number(energyKwh.toFixed(3)),
            totalCostGhs: Number((energyKwh * rate).toFixed(2))
          };
        }
        responsePayload = {
          idTagInfo: {
            status: "Accepted"
          }
        };
        break;
      }
      case "DiagnosticsStatusNotification": {
        this.diagnosticsStatus = payload.status || "Uploaded";
        responsePayload = {};
        break;
      }
      case "FirmwareStatusNotification": {
        this.firmwareStatus = payload.status || "Installed";
        responsePayload = {};
        break;
      }
      case "DataTransfer": {
        responsePayload = {
          status: "Accepted",
          data: JSON.stringify({
            receivedAt: nowIso,
            vendorId: payload.vendorId || "MaxPower",
            messageId: payload.messageId || "HMISync"
          })
        };
        break;
      }
      default: {
        responsePayload = { status: "Accepted" };
        break;
      }
    }
    this.ctx.pushLog(chargeBoxId, "OUTGOING", action, responsePayload, 3, uniqueId);
    return [3, uniqueId, responsePayload];
  }
  // ==========================================
  // 5. HANDLE CENTRAL SYSTEM -> CHARGE POINT (SECTION 5)
  // ==========================================
  async dispatchCentralSystemCommand(rawChargeBoxId, action, payload = {}) {
    const chargeBoxId = this.normalizeChargeBoxId(rawChargeBoxId);
    const station = this.findStation(chargeBoxId);
    const uniqueId = `csms-${Date.now()}-${Math.floor(Math.random() * 1e3)}`;
    this.ctx.pushLog(chargeBoxId, "OUTGOING", action, payload, 2, uniqueId);
    const connected = this.sockets.get(chargeBoxId);
    if (connected && !connected.socket.destroyed) {
      try {
        const frameStr = JSON.stringify([2, uniqueId, action, payload]);
        const rhwOut = this.rh(chargeBoxId);
        rhwOut.realHardwareLogs.unshift({
          id: `rh-out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: (/* @__PURE__ */ new Date()).toISOString(),
          action,
          direction: "OUTGOING",
          payload,
          remoteAddress: connected.remoteAddress,
          uniqueId
        });
        if (rhwOut.realHardwareLogs.length > 50) rhwOut.realHardwareLogs.pop();
        sendWebSocketTextFrame(connected.socket, frameStr);
        const wsResponse = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            this.pendingCalls.delete(uniqueId);
            reject(new Error("Charge Point WebSocket response timeout"));
          }, 1e4);
          this.pendingCalls.set(uniqueId, {
            action,
            chargeBoxId,
            resolve,
            reject,
            timer
          });
        });
        this.ctx.pushLog(chargeBoxId, "INCOMING", action, wsResponse, 3, uniqueId);
        return {
          uniqueId,
          chargeBoxId,
          action,
          requestPayload: payload,
          responsePayload: wsResponse,
          deliveredViaWebSocket: true
        };
      } catch (err) {
        console.warn(
          `[OCPP Command] Real hardware command ${action} on ${chargeBoxId} did not receive a timely response: ${err?.message || "timeout"}`
        );
        return {
          uniqueId,
          chargeBoxId,
          action,
          requestPayload: payload,
          responsePayload: { status: "Timeout" },
          deliveredViaWebSocket: false
        };
      }
    }
    const hasRealActiveSession = (this.ctx.getAllActiveSessions?.() || []).some(
      (s) => this.normalizeChargeBoxId(s.stationId) === chargeBoxId && s.status === "Charging" && s.isRealHardware
    );
    if (hasRealActiveSession) {
      return {
        uniqueId,
        chargeBoxId,
        action,
        requestPayload: payload,
        responsePayload: { status: "Offline" },
        deliveredViaWebSocket: false
      };
    }
    let responsePayload = { status: "Accepted" };
    switch (action) {
      case "RemoteStartTransaction": {
        const connectorId = Number(payload.connectorId || 1);
        const idTag = String(payload.idTag || "VID-GH-8842-A");
        const transactionId = this.allocateTransactionId();
        if (station && this.ctx.onRemoteStartSession) {
          this.ctx.onRemoteStartSession({
            station,
            connectorId,
            idTag,
            transactionId
          });
        }
        responsePayload = { status: "Accepted", transactionId };
        break;
      }
      case "RemoteStopTransaction": {
        if (this.ctx.onRemoteStopSession) {
          this.ctx.onRemoteStopSession({ chargeBoxId, transactionId: payload.transactionId ? Number(payload.transactionId) : void 0, reason: "Remote" });
        }
        responsePayload = { status: "Accepted" };
        break;
      }
      case "ChangeAvailability": {
        const connectorId = Number(payload.connectorId ?? 0);
        const availType = payload.type === "Inoperative" ? "Unavailable" : "Available";
        if (station) {
          if (connectorId === 0) {
            station.isOnline = availType === "Available";
            station.connectors.forEach((c) => {
              if (c.status !== "Charging") c.status = availType;
            });
          } else {
            const conn = station.connectors.find((c) => c.connectorId === connectorId || c.id === connectorId);
            if (conn && conn.status !== "Charging") {
              conn.status = availType;
            }
          }
        }
        responsePayload = { status: "Accepted" };
        break;
      }
      case "GetConfiguration": {
        const keys = Array.isArray(payload.key) ? payload.key : void 0;
        responsePayload = this.getConfigurationKeys(keys);
        break;
      }
      case "ChangeConfiguration": {
        const status = this.changeConfigurationKey(String(payload.key || ""), String(payload.value ?? ""));
        responsePayload = { status };
        break;
      }
      case "ClearCache": {
        responsePayload = { status: "Accepted" };
        break;
      }
      case "UnlockConnector": {
        const connectorId = Number(payload.connectorId || 1);
        const active = this.ctx.getActiveSession();
        if (active && active.stationId === chargeBoxId && active.connectorId === connectorId && this.ctx.onRemoteStopSession) {
          this.ctx.onRemoteStopSession({ chargeBoxId, connectorId, transactionId: active.transactionId, reason: "UnlockCommand" });
        }
        if (station) {
          const conn = station.connectors.find((c) => c.connectorId === connectorId || c.id === connectorId);
          if (conn) {
            conn.status = "Available";
            conn.errorCode = "NoError";
            conn.currentPowerKw = 0;
          }
        }
        responsePayload = { status: "Unlocked" };
        break;
      }
      case "Reset": {
        const resetType = payload.type === "Hard" ? "Hard" : "Soft";
        if (this.ctx.getActiveSession(chargeBoxId) && this.ctx.onRemoteStopSession) {
          this.ctx.onRemoteStopSession({ chargeBoxId, reason: resetType === "Hard" ? "HardReset" : "SoftReset" });
        }
        if (station && this.sockets.has(chargeBoxId)) {
          station.isOnline = true;
          station.lastHeartbeat = (/* @__PURE__ */ new Date()).toISOString();
          station.connectors.forEach((c) => {
            c.status = "Available";
            c.errorCode = "NoError";
            c.currentPowerKw = 0;
          });
        }
        responsePayload = { status: "Accepted" };
        break;
      }
      case "TriggerMessage": {
        const requestedMessage = String(payload.requestedMessage || "StatusNotification");
        const connectorId = Number(payload.connectorId || 1);
        responsePayload = { status: "Accepted" };
        this.ctx.pushLog(chargeBoxId, "INCOMING", action, responsePayload, 3, uniqueId);
        if (requestedMessage === "Heartbeat") {
          this.handleChargePointCall(chargeBoxId, "Heartbeat", {});
        } else if (requestedMessage === "BootNotification") {
          this.handleChargePointCall(chargeBoxId, "BootNotification", {
            chargePointVendor: station?.vendor || "MaxPower",
            chargePointModel: station?.model || "VCP160",
            chargePointSerialNumber: station?.serialNumber || "MP160-GH-KSI-2026001",
            firmwareVersion: station?.firmwareVersion || "MP-VCP160-OCPP16J-v2.4.8"
          });
        } else if (requestedMessage === "MeterValues") {
          const active = this.ctx.getActiveSession();
          this.handleChargePointCall(chargeBoxId, "MeterValues", {
            connectorId,
            transactionId: active?.transactionId || this.nextTransactionId,
            meterValue: [
              {
                timestamp: (/* @__PURE__ */ new Date()).toISOString(),
                sampledValue: [
                  {
                    value: String(active?.kwhDelivered ?? 0),
                    measurand: "Energy.Active.Import.Register",
                    unit: "kWh"
                  },
                  {
                    value: String(active?.currentPowerKw ?? 0),
                    measurand: "Power.Active.Import",
                    unit: "kW"
                  },
                  {
                    value: String(active?.voltageV ?? 0),
                    measurand: "Voltage",
                    unit: "V"
                  },
                  {
                    value: String(active?.currentA ?? 0),
                    measurand: "Current.Import",
                    unit: "A"
                  }
                ]
              }
            ]
          });
        } else {
          const conn = station?.connectors.find((c) => c.connectorId === connectorId || c.id === connectorId);
          this.handleChargePointCall(chargeBoxId, "StatusNotification", {
            connectorId,
            status: conn?.status || "Available",
            errorCode: conn?.errorCode || "NoError",
            timestamp: (/* @__PURE__ */ new Date()).toISOString()
          });
        }
        return {
          uniqueId,
          chargeBoxId,
          action,
          requestPayload: payload,
          responsePayload,
          deliveredViaWebSocket: false
        };
      }
      case "ReserveNow": {
        const connectorId = Number(payload.connectorId || 1);
        const idTag = String(payload.idTag || "VID-GH-8842-A");
        const reservationId = Number(payload.reservationId || ++this.nextReservationId);
        const expiryDate = payload.expiryDate || new Date(Date.now() + 30 * 60 * 1e3).toISOString();
        if (!station) {
          responsePayload = { status: "Rejected" };
          break;
        }
        const conn = station.connectors.find((c) => c.connectorId === connectorId || c.id === connectorId) || station.connectors[0];
        if (!conn) {
          responsePayload = { status: "Rejected" };
          break;
        }
        if (conn.status === "Faulted") {
          responsePayload = { status: "Faulted" };
          break;
        }
        if (conn.status === "Unavailable") {
          responsePayload = { status: "Unavailable" };
          break;
        }
        if (conn.status === "Charging" || conn.status === "Preparing") {
          responsePayload = { status: "Occupied" };
          break;
        }
        conn.status = "Reserved";
        conn.reservedByIdTag = idTag;
        conn.reservationId = reservationId;
        conn.reservationExpiryDate = expiryDate;
        const existingIdx = this.reservations.findIndex((r) => r.reservationId === reservationId);
        const resRecord = {
          reservationId,
          stationId: station.stationId,
          chargeBoxId: station.stationId,
          connectorId: conn.connectorId,
          connectorLabel: conn.label || (conn.connectorId === 1 ? "Outlet A" : "Outlet B"),
          idTag,
          expiryDate,
          status: "Active"
        };
        if (existingIdx >= 0) {
          this.reservations[existingIdx] = resRecord;
        } else {
          this.reservations.unshift(resRecord);
        }
        responsePayload = { status: "Accepted", reservationId, expiryDate };
        break;
      }
      case "CancelReservation": {
        const reservationId = Number(payload.reservationId);
        const res = this.reservations.find((r) => r.reservationId === reservationId && r.status === "Active");
        if (!res) {
          responsePayload = { status: "Rejected" };
          break;
        }
        res.status = "Cancelled";
        const targetStation = this.findStation(res.chargeBoxId);
        const conn = targetStation?.connectors.find((c) => c.connectorId === res.connectorId);
        if (conn && conn.status === "Reserved") {
          conn.status = "Available";
          conn.reservedByIdTag = void 0;
          conn.reservationId = void 0;
          conn.reservationExpiryDate = void 0;
        }
        responsePayload = { status: "Accepted" };
        break;
      }
      case "SetChargingProfile": {
        const csChargingProfiles = payload.csChargingProfiles || {
          chargingProfileId: this.chargingProfiles.length + 1,
          stackLevel: 1,
          chargingProfilePurpose: "TxDefaultProfile",
          chargingProfileKind: "Absolute",
          chargingSchedule: {
            chargingRateUnit: "W",
            chargingSchedulePeriod: [
              {
                startPeriod: 0,
                limit: Number(payload.limitWatts || 8e4),
                numberPhases: 3
              }
            ]
          }
        };
        const existingIdx = this.chargingProfiles.findIndex(
          (p) => p.chargingProfileId === csChargingProfiles.chargingProfileId
        );
        if (existingIdx >= 0) {
          this.chargingProfiles[existingIdx] = csChargingProfiles;
        } else {
          this.chargingProfiles.push(csChargingProfiles);
        }
        const active = this.ctx.getActiveSession();
        const newLimitW = csChargingProfiles.chargingSchedule?.chargingSchedulePeriod?.[0]?.limit;
        if (active && newLimitW && newLimitW > 0) {
          const newKw = csChargingProfiles.chargingSchedule.chargingRateUnit === "W" ? newLimitW / 1e3 : newLimitW * active.voltageV / 1e3;
          active.currentPowerKw = Number(Math.min(160, newKw).toFixed(1));
          active.currentA = Number((active.currentPowerKw * 1e3 / active.voltageV).toFixed(1));
        }
        responsePayload = { status: "Accepted" };
        break;
      }
      case "ClearChargingProfile": {
        const profileId = payload.id ? Number(payload.id) : void 0;
        if (profileId !== void 0) {
          this.chargingProfiles = this.chargingProfiles.filter((p) => p.chargingProfileId !== profileId);
        } else {
          this.chargingProfiles = this.chargingProfiles.slice(0, 1);
        }
        responsePayload = { status: "Accepted" };
        break;
      }
      case "GetCompositeSchedule": {
        const duration = Number(payload.duration || 3600);
        const connectorId = Number(payload.connectorId ?? 0);
        const activeLimit = this.chargingProfiles[this.chargingProfiles.length - 1]?.chargingSchedule?.chargingSchedulePeriod?.[0]?.limit || 16e4;
        responsePayload = {
          status: "Accepted",
          connectorId,
          scheduleStart: (/* @__PURE__ */ new Date()).toISOString(),
          chargingSchedule: {
            duration,
            chargingRateUnit: payload.chargingRateUnit || "W",
            chargingSchedulePeriod: [
              {
                startPeriod: 0,
                limit: activeLimit,
                numberPhases: 3
              }
            ]
          }
        };
        break;
      }
      case "GetLocalListVersion": {
        responsePayload = { listVersion: this.localAuthListVersion };
        break;
      }
      case "SendLocalList": {
        this.localAuthListVersion = Number(payload.listVersion || this.localAuthListVersion + 1);
        if (Array.isArray(payload.localAuthorizationList)) {
          for (const item of payload.localAuthorizationList) {
            if (item && item.idTag) {
              const idx = this.localAuthList.findIndex((e) => e.idTag === item.idTag);
              if (idx >= 0) {
                this.localAuthList[idx] = item;
              } else {
                this.localAuthList.push(item);
              }
            }
          }
        }
        responsePayload = { status: "Accepted" };
        break;
      }
      case "GetDiagnostics": {
        this.diagnosticsStatus = "Uploaded";
        responsePayload = { fileName: `diag-${chargeBoxId}-${Date.now()}.log` };
        break;
      }
      case "UpdateFirmware": {
        this.firmwareStatus = "Installed";
        responsePayload = {};
        break;
      }
      default: {
        responsePayload = { status: "Accepted" };
        break;
      }
    }
    this.ctx.pushLog(chargeBoxId, "INCOMING", action, responsePayload, 3, uniqueId);
    return {
      uniqueId,
      chargeBoxId,
      action,
      requestPayload: payload,
      responsePayload,
      deliveredViaWebSocket: false
    };
  }
  // ==========================================
  // 6. WEBSOCKET CONNECTION LIFECYCLE
  // ==========================================
  registerWebSocketConnection(rawChargeBoxId, socket, remoteAddress, subprotocol) {
    const chargeBoxId = this.normalizeChargeBoxId(rawChargeBoxId);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const existingGrace = this.offlineGraceTimers.get(chargeBoxId);
    if (existingGrace) {
      clearTimeout(existingGrace);
      this.offlineGraceTimers.delete(chargeBoxId);
    }
    const prevPing = this.pingIntervals.get(chargeBoxId);
    if (prevPing) {
      clearInterval(prevPing);
      this.pingIntervals.delete(chargeBoxId);
    }
    try {
      socket.setKeepAlive?.(true, 15e3);
    } catch {
    }
    const prevSocket = this.sockets.get(chargeBoxId);
    const wasSuperseded = Boolean(prevSocket && prevSocket.socket !== socket && !prevSocket.socket.destroyed);
    if (wasSuperseded && prevSocket) {
      prevSocket.socket.__wpDisconnectReason = "SUPERSEDED_BY_NEW_CONNECTION";
      try {
        prevSocket.socket.destroy();
      } catch {
      }
    }
    const record = {
      chargeBoxId,
      pileNumber: rawChargeBoxId,
      remoteAddress,
      connectedAt: nowIso,
      lastSeenAt: nowIso,
      subprotocol,
      socket
    };
    this.sockets.set(chargeBoxId, record);
    const telemetry = this.rh(chargeBoxId);
    telemetry.hasRealConnection = true;
    telemetry.remoteAddress = remoteAddress;
    telemetry.subprotocol = subprotocol;
    telemetry.connectedAt = nowIso;
    telemetry.lastSeenAt = nowIso;
    telemetry.socketCount = 1;
    const station = this.findStation(chargeBoxId);
    if (station) {
      station.isOnline = true;
      station.lastHeartbeat = nowIso;
    }
    socket.__wpLastActivityMs = Date.now();
    const pingTimer = setInterval(() => {
      if (socket.destroyed) {
        clearInterval(pingTimer);
        return;
      }
      const lastAct = Number(socket.__wpLastActivityMs || Date.now());
      if (Date.now() - lastAct > 35e3) {
        console.warn(
          `[OCPP Socket] ${chargeBoxId} had no PONG/data for ${Math.round((Date.now() - lastAct) / 1e3)}s. Closing dead socket.`
        );
        socket.__wpDisconnectReason = "PING_PONG_TIMEOUT";
        clearInterval(pingTimer);
        try {
          socket.destroy();
        } catch {
        }
        return;
      }
      try {
        sendWebSocketFrame(socket, 9, Buffer.from("wp-ping"));
      } catch {
      }
    }, 15e3);
    this.pingIntervals.set(chargeBoxId, pingTimer);
    const activeForBox = (this.ctx.getAllActiveSessions?.() || []).filter(
      (s) => this.normalizeChargeBoxId(s.stationId) === chargeBoxId && s.status === "Charging"
    );
    for (const ses of activeForBox) {
      this.restoreActiveSessionMeta(ses);
    }
    this.ctx.onSocketLifecycleEvent?.({
      type: "WS_CONNECTED",
      chargeBoxId,
      remoteAddress,
      subprotocol,
      reason: wasSuperseded ? "RECONNECTED_REPLACED_PREVIOUS" : "CONNECTED",
      hadActiveSessions: activeForBox.length
    });
    setTimeout(() => {
      if (this.sockets.get(chargeBoxId)?.socket === socket && !socket.destroyed) {
        this.flushPendingRemoteStops(chargeBoxId);
        for (const ses of activeForBox) {
          this.dispatchCentralSystemCommand(chargeBoxId, "TriggerMessage", {
            requestedMessage: "MeterValues",
            connectorId: ses.connectorId
          }).catch(() => {
          });
        }
      }
    }, 900);
    const connectedAtMs = Date.now();
    socket.on("close", (hadError) => {
      const closeReason = socket.__wpDisconnectReason || (hadError ? "SOCKET_CLOSED_WITH_ERROR" : "REMOTE_OR_PROXY_CLOSED");
      const closeCode = socket.__wpCloseCode;
      const durationSeconds = Math.max(0, Math.round((Date.now() - connectedAtMs) / 1e3));
      const activeCount = (this.ctx.getAllActiveSessions?.() || []).filter(
        (s) => this.normalizeChargeBoxId(s.stationId) === chargeBoxId && s.status === "Charging"
      ).length;
      this.ctx.onSocketLifecycleEvent?.({
        type: "WS_DISCONNECTED",
        chargeBoxId,
        remoteAddress,
        reason: closeReason,
        closeCode,
        durationSeconds,
        hadActiveSessions: activeCount
      });
      const current = this.sockets.get(chargeBoxId);
      if (current && current.socket === socket) {
        this.sockets.delete(chargeBoxId);
        const pt = this.pingIntervals.get(chargeBoxId);
        if (pt) {
          clearInterval(pt);
          this.pingIntervals.delete(chargeBoxId);
        }
        telemetry.socketCount = 0;
        const graceMs = activeCount > 0 ? 15e3 : 1e4;
        const graceTimer = setTimeout(() => {
          this.offlineGraceTimers.delete(chargeBoxId);
          const stillDisconnected = !this.sockets.has(chargeBoxId);
          if (stillDisconnected) {
            telemetry.hasRealConnection = false;
            const target = this.findStation(chargeBoxId);
            if (target) {
              target.isOnline = false;
            }
            this.ctx.onSocketLifecycleEvent?.({
              type: "WS_DISCONNECTED",
              chargeBoxId,
              remoteAddress,
              reason: "STATION_MARKED_OFFLINE",
              hadActiveSessions: activeCount
            });
          }
        }, graceMs);
        this.offlineGraceTimers.set(chargeBoxId, graceTimer);
      }
    });
  }
  touchSocketActivity(rawChargeBoxId, isOcppFrame = false) {
    const chargeBoxId = this.normalizeChargeBoxId(rawChargeBoxId);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const sock = this.sockets.get(chargeBoxId);
    if (sock) {
      sock.socket.__wpLastActivityMs = Date.now();
      if (isOcppFrame) sock.lastSeenAt = nowIso;
    }
    if (!isOcppFrame) return;
    const t = this.rh(chargeBoxId);
    t.hasRealConnection = true;
    t.lastSeenAt = nowIso;
    const station = this.findStation(chargeBoxId);
    if (station) {
      station.isOnline = true;
      station.lastHeartbeat = nowIso;
    }
  }
  handleRawWebSocketText(rawChargeBoxId, text, socket) {
    const chargeBoxId = this.normalizeChargeBoxId(rawChargeBoxId);
    const sockRecord = this.sockets.get(chargeBoxId);
    if (sockRecord) {
      sockRecord.lastSeenAt = (/* @__PURE__ */ new Date()).toISOString();
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      const errFrame = JSON.stringify([
        4,
        "0",
        "FormationViolation",
        "Invalid JSON payload in OCPP 1.6J frame",
        {}
      ]);
      sendWebSocketTextFrame(socket, errFrame);
      return;
    }
    if (!Array.isArray(parsed) || parsed.length < 3) {
      const errFrame = JSON.stringify([
        4,
        "0",
        "ProtocolError",
        "OCPP-J frame must be a JSON array [MessageTypeId, UniqueId, ...]",
        {}
      ]);
      sendWebSocketTextFrame(socket, errFrame);
      return;
    }
    const messageTypeId = Number(parsed[0]);
    const uniqueId = String(parsed[1]);
    if (messageTypeId === 2) {
      const action = String(parsed[2]);
      const payload = parsed[3] && typeof parsed[3] === "object" ? parsed[3] : {};
      const reply = this.handleChargePointCall(chargeBoxId, action, payload, uniqueId, true, sockRecord?.remoteAddress);
      sendWebSocketTextFrame(socket, JSON.stringify(reply));
    } else if (messageTypeId === 3) {
      const payload = parsed[2] && typeof parsed[2] === "object" ? parsed[2] : {};
      const pending = this.pendingCalls.get(uniqueId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingCalls.delete(uniqueId);
        pending.resolve(payload);
      }
    } else if (messageTypeId === 4) {
      const errorCode = String(parsed[2] || "GenericError");
      const errorDesc = String(parsed[3] || "");
      const pending = this.pendingCalls.get(uniqueId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingCalls.delete(uniqueId);
        pending.reject(new Error(`${errorCode}: ${errorDesc}`));
      }
    }
  }
};
var WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
function sendWebSocketFrame(socket, opcode, payloadBuf) {
  if (socket.destroyed) return;
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 128 | opcode & 15;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 128 | opcode & 15;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 128 | opcode & 15;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  socket.write(Buffer.concat([header, payloadBuf]));
}
function sendWebSocketTextFrame(socket, text) {
  sendWebSocketFrame(socket, 1, Buffer.from(text, "utf8"));
}
function attachOcpp16WebSocketServer(httpServer, engine) {
  httpServer.on("upgrade", (req, socket, head) => {
    const rawUrl = req.url || "/";
    const pathname = rawUrl.split("?")[0].replace(/\/+/g, "/");
    let chargeBoxId = null;
    const match16 = pathname.match(/^\/ocpp\/1\.6\/([^/]+)(?:\/.*)?$/i);
    const matchOcpp = pathname.match(/^\/ocpp\/([^/]+)(?:\/.*)?$/i);
    const matchRoot = pathname.match(/^\/(CL-[A-Z]+-\d+|19046744073709551615)(?:\/.*)?$/i);
    if (match16) {
      chargeBoxId = match16[1];
    } else if (matchOcpp && matchOcpp[1].toLowerCase() !== "1.6") {
      chargeBoxId = matchOcpp[1];
    } else if (matchRoot) {
      chargeBoxId = matchRoot[1];
    } else if (pathname === "/ocpp/1.6" || pathname === "/ocpp/1.6/" || pathname === "/ocpp" || pathname === "/ocpp/") {
      chargeBoxId = "CL-KSI-001";
    }
    if (!chargeBoxId) {
      return;
    }
    const wsKey = req.headers["sec-websocket-key"];
    if (!wsKey || typeof wsKey !== "string") {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }
    const acceptKey = import_crypto4.default.createHash("sha1").update(wsKey + WS_MAGIC_GUID).digest("base64");
    const requestedProtocols = String(req.headers["sec-websocket-protocol"] || "").split(",").map((s) => s.trim()).filter(Boolean);
    const selectedSubprotocol = requestedProtocols.find((p) => p.toLowerCase() === "ocpp1.6") || requestedProtocols[0] || "";
    const responseHeaders = [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${acceptKey}`,
      ...selectedSubprotocol ? [`Sec-WebSocket-Protocol: ${selectedSubprotocol}`] : [],
      "\r\n"
    ];
    socket.write(responseHeaders.join("\r\n"));
    const forwardedFor = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    const remoteAddress = forwardedFor || req.socket.remoteAddress || "127.0.0.1";
    engine.registerWebSocketConnection(chargeBoxId, socket, remoteAddress, selectedSubprotocol || "ocpp1.6");
    let buffer = head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
    let fragmentedChunks = [];
    let fragmentedOpcode = 0;
    const processBuffer = () => {
      while (buffer.length >= 2) {
        const firstByte = buffer[0];
        const secondByte = buffer[1];
        const fin = (firstByte & 128) !== 0;
        const opcode = firstByte & 15;
        const isMasked = (secondByte & 128) !== 0;
        let payloadLen = secondByte & 127;
        let offset = 2;
        if (payloadLen === 126) {
          if (buffer.length < 4) return;
          payloadLen = buffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buffer.length < 10) return;
          payloadLen = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        const maskLen = isMasked ? 4 : 0;
        if (buffer.length < offset + maskLen + payloadLen) {
          return;
        }
        const maskKey = isMasked ? buffer.subarray(offset, offset + 4) : null;
        offset += maskLen;
        const payload = Buffer.from(buffer.subarray(offset, offset + payloadLen));
        buffer = buffer.subarray(offset + payloadLen);
        if (isMasked && maskKey) {
          for (let i = 0; i < payload.length; i++) {
            payload[i] ^= maskKey[i % 4];
          }
        }
        const isOcppDataFrame = opcode === 1 || opcode === 2 || opcode === 0;
        engine.touchSocketActivity(chargeBoxId, isOcppDataFrame);
        if (opcode === 8) {
          const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
          const textReason = payload.length > 2 ? payload.subarray(2).toString("utf8").slice(0, 120) : "";
          socket.__wpCloseCode = code;
          socket.__wpDisconnectReason = textReason ? `WS_CLOSE_${code}: ${textReason}` : `WS_CLOSE_${code}`;
          sendWebSocketFrame(socket, 8, Buffer.alloc(0));
          socket.end();
          return;
        } else if (opcode === 9) {
          sendWebSocketFrame(socket, 10, payload);
        } else if (opcode === 10) {
        } else if (opcode === 1 || opcode === 2) {
          if (fin) {
            if (opcode === 1) {
              engine.handleRawWebSocketText(chargeBoxId, payload.toString("utf8"), socket);
            }
          } else {
            fragmentedOpcode = opcode;
            fragmentedChunks = [payload];
          }
        } else if (opcode === 0 && fragmentedChunks.length > 0) {
          fragmentedChunks.push(payload);
          if (fin) {
            const full = Buffer.concat(fragmentedChunks);
            fragmentedChunks = [];
            if (fragmentedOpcode === 1) {
              engine.handleRawWebSocketText(chargeBoxId, full.toString("utf8"), socket);
            }
            fragmentedOpcode = 0;
          }
        }
      }
    };
    if (buffer.length > 0) {
      processBuffer();
    }
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      processBuffer();
    });
    socket.on("error", (err) => {
      socket.__wpDisconnectReason = `TCP_ERROR: ${err?.code || err?.message || "unknown"}`;
      socket.destroy();
    });
  });
}

// server.ts
var app = (0, import_express.default)();
app.disable("x-powered-by");
var PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 5173;
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=(self), camera=(self), microphone=()");
  next();
});
var RATE_BUCKETS = /* @__PURE__ */ new Map();
function rateLimitRoute(maxRequests, windowMs) {
  return (req, res, next) => {
    const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown").split(",")[0].trim();
    const key = `${req.path}:${ip}`;
    const now = Date.now();
    const entry = RATE_BUCKETS.get(key);
    if (!entry || now > entry.resetAt) {
      RATE_BUCKETS.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > maxRequests) {
      res.status(429).json({ error: "Too many requests. Please wait a moment and try again." });
      return;
    }
    next();
  };
}
app.use("/api/auth", rateLimitRoute(30, 10 * 60 * 1e3));
app.use("/api/admin/auth/login", rateLimitRoute(15, 15 * 60 * 1e3));
app.use("/api/support/tickets", (req, res, next) => {
  if (req.method === "POST") return rateLimitRoute(20, 15 * 60 * 1e3)(req, res, next);
  next();
});
app.use(
  import_express.default.json({
    limit: "50mb",
    verify: (req, _res, buffer) => {
      req.rawBody = Buffer.from(buffer);
    }
  })
);
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.header(
    "Access-Control-Allow-Headers",
    "Origin, X-Requested-With, Content-Type, Accept, Authorization"
  );
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});
app.use((req, _res, next) => {
  if (process.env.VERCEL && !req.url.startsWith("/api") && !req.url.startsWith("/electric")) {
    req.url = "/api" + req.url;
  }
  next();
});
var publicDir = import_path10.default.join(process.cwd(), "public");
app.use(import_express.default.static(publicDir));
app.get(
  [
    "/electric_vehicle_charging.mp4",
    "/electric%20vehical%20charging.mp4",
    "/electric vehical charging.mp4"
  ],
  (_req, res) => {
    const candidateFiles = [
      import_path10.default.join(publicDir, "electric_vehicle_charging.mp4"),
      import_path10.default.join(publicDir, "electric vehical charging.mp4")
    ];
    for (const file of candidateFiles) {
      if (import_fs10.default.existsSync(file)) {
        return res.sendFile(file);
      }
    }
    res.status(404).json({ error: "Video file not found on server" });
  }
);
app.post("/api/upload-video", import_express.default.raw({ type: "*/*", limit: "100mb" }), (req, res) => {
  try {
    const target1 = import_path10.default.join(publicDir, "electric_vehicle_charging.mp4");
    const target2 = import_path10.default.join(publicDir, "electric vehical charging.mp4");
    import_fs10.default.writeFileSync(target1, req.body);
    import_fs10.default.writeFileSync(target2, req.body);
    res.json({ success: true, url: "/electric_vehicle_charging.mp4" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
var IDLE_GRACE_MINUTES = 5;
var IDLE_FEE_PER_MIN_GHS = 0.5;
var MAX_IDLE_FEE_GHS = 10;
var STATIONS = [
  {
    id: "st-01",
    stationId: "CL-KSI-001",
    chargeBoxId: "CL-KSI-001",
    pileNumber: "19046744073709551615",
    name: "Wilpower Station 1",
    imageUrl: "/stations/station-a.jpg?v=3",
    operator: "ChargeLink GH",
    address: "Opoku Bandoh Plaza, Asokwa Newroad, Eastern Bypass, Kumasi",
    latitude: 6.6697479,
    longitude: -1.5995679,
    isOnline: false,
    ocppVersion: "1.6J",
    lastHeartbeat: (/* @__PURE__ */ new Date()).toISOString(),
    vendor: "MaxPower",
    model: "VCP160 Dual-Gun DC Fast Charger (160kW)",
    firmwareVersion: "MP-VCP160-OCPP16J-v2.4.8",
    serialNumber: "MP160-GH-KSI-2026001",
    meterType: "DC-DIN-4Q-160KW",
    networkMode: "2.Ethernet (4G/LAN)",
    rating: 5,
    amenities: [
      "Event Center",
      "Parking Bay",
      "Security",
      "24/7 Operation",
      "Opoku Bandoh Plaza",
      "OCPP 1.6J Live"
    ],
    connectors: [
      {
        id: 101,
        connectorId: 1,
        label: "Outlet A",
        imageUrl: "/stations/station1-outlet-a.jpg?v=3",
        type: "GB/T",
        maxPowerKw: 160,
        currentPowerKw: 0,
        status: "Available",
        errorCode: "NoError",
        tariffPerKwh: 5,
        tariffGhsPerKwh: 5,
        tariffCurrency: "GHS"
      },
      {
        id: 102,
        connectorId: 2,
        label: "Outlet B",
        imageUrl: "/stations/station1-outlet-b.jpg?v=3",
        type: "GB/T",
        maxPowerKw: 160,
        currentPowerKw: 0,
        status: "Available",
        errorCode: "NoError",
        tariffPerKwh: 5,
        tariffGhsPerKwh: 5,
        tariffCurrency: "GHS"
      }
    ]
  },
  {
    id: "st-02",
    stationId: "CL-KSI-002",
    chargeBoxId: "CL-KSI-002",
    pileNumber: "CL-KSI-002",
    name: "Wilpower Station 2",
    imageUrl: "/stations/station2-40kw.jpg?v=3",
    operator: "ChargeLink GH",
    address: "Opoku Bandoh Plaza, Asokwa Newroad, Eastern Bypass, Kumasi",
    latitude: 6.6697479,
    longitude: -1.5995679,
    isOnline: false,
    ocppVersion: "1.6J",
    vendor: "MaxPower",
    model: "DC Fast Charger (40kW)",
    firmwareVersion: "Awaiting BootNotification",
    serialNumber: "Awaiting BootNotification",
    meterType: "DC-40KW",
    networkMode: "2.Ethernet (4G/LAN)",
    rating: 5,
    amenities: [
      "Event Center",
      "Parking Bay",
      "Security",
      "24/7 Operation",
      "Opoku Bandoh Plaza",
      "OCPP 1.6J Live"
    ],
    connectors: [
      {
        id: 201,
        connectorId: 1,
        label: "Outlet A",
        type: "GB/T",
        maxPowerKw: 40,
        currentPowerKw: 0,
        status: "Available",
        errorCode: "NoError",
        tariffPerKwh: 5,
        tariffGhsPerKwh: 5,
        tariffCurrency: "GHS"
      }
    ]
  }
];
var USER_WALLET = {
  userId: "usr-xcharge-77",
  currency: "GHS",
  availableBalance: 145.5,
  heldBalance: 0,
  momoProvider: "MTN",
  phoneNumber: "+233 24 981 4421",
  transactions: [
    {
      id: "tx-001",
      timestamp: new Date(Date.now() - 864e5 * 2).toISOString(),
      amount: 100,
      type: "TOPUP",
      status: "SUCCESS",
      provider: "MOMO",
      reference: "MOMO-GH-998241",
      description: "MTN Mobile Money Top-Up (+233 24 981 4421)"
    },
    {
      id: "tx-002",
      timestamp: new Date(Date.now() - 864e5).toISOString(),
      amount: 58.8,
      type: "CHARGE_SETTLEMENT",
      status: "SUCCESS",
      provider: "MOMO",
      reference: "SES-XC-0921",
      description: "Charging Settlement: 14.0 kWh delivered @ Greenwood Event Center"
    }
  ]
};
var FLEET_ACCOUNT = {
  id: "flt-corp-01",
  companyName: "Apex Logistics & Express EV Fleet",
  fleetCode: "APEX-EV-ACCRA",
  billingAccountNo: "CORP-XC-88402",
  creditLimit: 5e3,
  currentUtilization: 1420.5,
  vehicles: [
    {
      vin: "1FTFW1ED8NFA02941",
      licensePlate: "GT-4491-24",
      model: "E-Transit Cargo 350",
      make: "Ford",
      batteryCapacityKwh: 68,
      assignedDriver: "Kwame Mensah",
      driverPhone: "+233 50 123 4567"
    },
    {
      vin: "7SAYGDEE4PF889120",
      licensePlate: "GW-8920-23",
      model: "Model Y Long Range",
      make: "Tesla",
      batteryCapacityKwh: 78.1,
      assignedDriver: "Ama Osei",
      driverPhone: "+233 24 555 7890"
    },
    {
      vin: "LGX1C23D8M1093847",
      licensePlate: "GN-1002-24",
      model: "T3 Commercial Van",
      make: "BYD",
      batteryCapacityKwh: 44.9,
      assignedDriver: "Kofi Boateng",
      driverPhone: "+233 20 888 1122"
    }
  ]
};
var ACTIVE_SESSIONS = /* @__PURE__ */ new Map();
var STATION_OFFLINE_SINCE = /* @__PURE__ */ new Map();
function isSessionStationOnline(session) {
  if (!session.isRealHardware) return true;
  const st = STATIONS.find((s) => s.stationId === session.stationId);
  return Boolean(st?.isOnline);
}
function getLiveOnlineActiveSessions() {
  return Array.from(ACTIVE_SESSIONS.values()).filter(
    (s) => s.status === "Charging" && isSessionStationOnline(s)
  );
}
var ACTIVE_SESSION = null;
var SSE_CLIENTS = /* @__PURE__ */ new Set();
var lastSseBroadcastMs = 0;
var pendingSseTimer = null;
function broadcastLiveUpdate(reason = "update") {
  if (SSE_CLIENTS.size === 0) return;
  const now = Date.now();
  const sendNow = () => {
    lastSseBroadcastMs = Date.now();
    const frame = `event: update
data: ${JSON.stringify({ reason, ts: lastSseBroadcastMs })}

`;
    for (const client of Array.from(SSE_CLIENTS)) {
      try {
        client.res.write(frame);
      } catch {
        SSE_CLIENTS.delete(client);
      }
    }
  };
  if (now - lastSseBroadcastMs >= 250) {
    if (pendingSseTimer) {
      clearTimeout(pendingSseTimer);
      pendingSseTimer = null;
    }
    sendNow();
  } else if (!pendingSseTimer) {
    pendingSseTimer = setTimeout(() => {
      pendingSseTimer = null;
      sendNow();
    }, 250);
  }
}
function computeSessionEtaMinutes(session) {
  const powerKw = Number(session.currentPowerKw || 0);
  if (powerKw <= 0.5) return 0;
  if (session.targetKwh && session.targetKwh > 0) {
    const remKwh2 = Math.max(0, session.targetKwh - (session.kwhDelivered || 0));
    return remKwh2 <= 0.05 ? 1 : Math.min(600, Math.max(1, Math.round(remKwh2 / powerKw * 60)));
  }
  const rate = session.tariffPerKwh || 5;
  const profile = session.driverPhone ? getUserProfile(session.driverPhone) : void 0;
  const batteryKwh = Number(profile?.registeredVehicles?.[0]?.batteryCapacityKwh || 65);
  let batteryRemKwh = Infinity;
  if (session.currentSocPercent > 0) {
    const targetSoc = 100;
    batteryRemKwh = Math.max(0, (targetSoc - session.currentSocPercent) / 100 * batteryKwh);
  }
  let walletRemKwh = Infinity;
  if (!session.isFleetSession && session.preauthHoldAmount > 0) {
    const remGhs = Math.max(0, session.preauthHoldAmount - (session.accruedCost || 0));
    walletRemKwh = remGhs / rate;
  }
  const remKwh = Math.min(batteryRemKwh, walletRemKwh);
  if (!Number.isFinite(remKwh)) return 0;
  return remKwh <= 0.05 ? 1 : Math.min(600, Math.max(1, Math.round(remKwh / powerKw * 60)));
}
function sessionMapKey(stationId, connectorId) {
  return `${stationId}:${connectorId}`;
}
function syncPrimaryActiveSession() {
  const iter = ACTIVE_SESSIONS.values().next();
  ACTIVE_SESSION = iter.done ? null : iter.value;
}
function putActiveSession(session, forcePersist = true) {
  ACTIVE_SESSIONS.set(sessionMapKey(session.stationId, session.connectorId), session);
  ACTIVE_SESSION = session;
  persistActiveSession(session, Array.from(ACTIVE_SESSIONS.values()), forcePersist);
}
function deleteActiveSession(session) {
  if (!session) return;
  ACTIVE_SESSIONS.delete(sessionMapKey(session.stationId, session.connectorId));
  syncPrimaryActiveSession();
  removePersistedActiveSession(session.sessionId, Array.from(ACTIVE_SESSIONS.values()));
}
function findActiveSession(opts = {}) {
  const all = Array.from(ACTIVE_SESSIONS.values());
  if (all.length === 0) return null;
  if (opts.strict) {
    const boxId = opts.chargeBoxId || opts.stationId;
    if (opts.transactionId !== void 0) {
      const byTx = all.find(
        (ses) => ses.transactionId === opts.transactionId && (!boxId || ses.stationId === boxId || ses.chargeBoxId === boxId) && (opts.connectorId === void 0 || ses.connectorId === opts.connectorId)
      );
      if (byTx) return byTx;
    }
    if (boxId && opts.connectorId !== void 0) {
      return ACTIVE_SESSIONS.get(sessionMapKey(boxId, opts.connectorId)) || null;
    }
    return null;
  }
  if (opts.sessionId) {
    const byId = all.find((ses) => ses.sessionId === opts.sessionId);
    if (byId) return byId;
  }
  if (opts.transactionId !== void 0) {
    const byTx = all.find((ses) => ses.transactionId === opts.transactionId);
    if (byTx) return byTx;
  }
  const targetBox = opts.chargeBoxId || opts.stationId;
  if (targetBox && opts.connectorId !== void 0) {
    const exact = ACTIVE_SESSIONS.get(sessionMapKey(targetBox, opts.connectorId));
    if (exact) return exact;
  }
  if (opts.phoneNumber) {
    const norm = normalizeGhanaPhoneNumber(opts.phoneNumber);
    const byDriver = all.find(
      (ses) => ses.driverPhone && normalizeGhanaPhoneNumber(ses.driverPhone) === norm
    );
    if (byDriver) return byDriver;
  }
  if (targetBox) {
    const byBox = all.find((ses) => ses.stationId === targetBox || ses.chargeBoxId === targetBox);
    if (byBox) return byBox;
  }
  return all[0] || null;
}
function sanitizeOcppIdTag(driverPhone, rawTag) {
  const phoneDigits = String(driverPhone || "").replace(/\D/g, "");
  if (phoneDigits.length >= 9) {
    return `WP${phoneDigits.slice(-9)}`;
  }
  const cleaned = String(rawTag || "WILPOWER01").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 20);
  return cleaned || "WILPOWER01";
}
function finalizeAndSettleSession(session, reason, meterStopWh) {
  const finished = { ...session };
  const rate = finished.tariffPerKwh || 5;
  const stationObj = STATIONS.find((st) => st.stationId === finished.stationId);
  const connObj = stationObj?.connectors.find((c) => c.connectorId === finished.connectorId);
  const maxPowerKw = connObj?.maxPowerKw || 160;
  const durationSec = Math.max(
    10,
    finished.elapsedSeconds || Math.round((Date.now() - (finished.startTime || Date.now())) / 1e3)
  );
  const maxPhysicallyPossibleKwh = Number((maxPowerKw * durationSec / 3600 * 1.25 + 0.5).toFixed(3));
  if (meterStopWh !== void 0 && finished.meterStartWh !== void 0 && meterStopWh >= finished.meterStartWh) {
    const deltaKwh = Math.max(0, (meterStopWh - finished.meterStartWh) / 1e3);
    const isUnanchoredLifetimeOdometer = finished.meterStartWh === 0 && deltaKwh > maxPhysicallyPossibleKwh;
    if (isUnanchoredLifetimeOdometer) {
      console.warn(
        `[OCPP Metering Guard] Ignored unanchored lifetime reading on ${finished.stationId} Outlet ${finished.connectorId}: ${deltaKwh.toFixed(2)} kWh in ${durationSec}s (physical max ${maxPhysicallyPossibleKwh.toFixed(2)} kWh). Keeping ${(finished.kwhDelivered || 0).toFixed(3)} kWh.`
      );
      finished.meterStartWh = meterStopWh;
      finished.meterStopWh = meterStopWh;
    } else if (deltaKwh > 0 || finished.isRealHardware) {
      finished.kwhDelivered = Number(deltaKwh.toFixed(3));
      finished.accruedCost = Number((finished.kwhDelivered * rate).toFixed(2));
      finished.meterStopWh = meterStopWh;
    }
  }
  const cappedCost = !finished.isFleetSession && finished.preauthHoldAmount > 0 ? Number(Math.min(finished.accruedCost, finished.preauthHoldAmount).toFixed(2)) : Number(finished.accruedCost.toFixed(2));
  finished.accruedCost = cappedCost;
  finished.stopReason = reason;
  finished.status = "Completed";
  const station = STATIONS.find((st) => st.stationId === finished.stationId);
  const connector = station?.connectors.find((c) => c.connectorId === finished.connectorId);
  if (connector) {
    connector.status = "Available";
    connector.errorCode = "NoError";
    connector.currentPowerKw = 0;
  }
  let refundedAmount = 0;
  const driverPhone = finished.driverPhone || "";
  if (driverPhone && !finished.isFleetSession && finished.preauthHoldAmount > 0) {
    refundedAmount = Number(Math.max(0, finished.preauthHoldAmount - cappedCost).toFixed(2));
    settleAndReleaseEscrow(driverPhone, cappedCost, finished.preauthHoldAmount, {
      sessionId: finished.sessionId,
      kwhDelivered: finished.kwhDelivered,
      stationName: station?.name || finished.stationName
    });
  } else if (finished.isFleetSession) {
    FLEET_ACCOUNT.currentUtilization += cappedCost;
  }
  const driverProfile = driverPhone ? getUserProfile(driverPhone) : void 0;
  recordCompletedChargingSession({
    session: finished,
    actualCost: cappedCost,
    refundedAmount,
    driverName: driverProfile?.displayName
  });
  if (finished.isRealHardware && finished.transactionId) {
    const openLedger = lookupChargerTransaction(finished.stationId, finished.connectorId, finished.transactionId);
    if (openLedger?.status === "IN_PROGRESS") {
      recordChargerStop({
        stationId: finished.stationId,
        connectorId: finished.connectorId,
        transactionId: finished.transactionId,
        meterStopWh: finished.meterStopWh ?? finished.meterStartWh ?? 0,
        stoppedAt: (/* @__PURE__ */ new Date()).toISOString(),
        reason: String(reason)
      });
    }
  }
  ocpp16Engine.markTransactionStopped(finished.stationId, finished.transactionId);
  deleteActiveSession(session);
  broadcastLiveUpdate("session_settled");
  return { session: finished, actualCost: cappedCost, refundedAmount };
}
async function sendVerifiedRemoteStop(stationId, connectorId, preferredTxId) {
  const otherConnectorTxIds = /* @__PURE__ */ new Set();
  if (connectorId !== void 0) {
    for (const ses of ACTIVE_SESSIONS.values()) {
      if (ses.stationId === stationId && ses.connectorId !== connectorId && ses.transactionId) {
        otherConnectorTxIds.add(ses.transactionId);
      }
    }
  }
  const candidates = [];
  const lastKnown = ocpp16Engine.getLastTransactionId(stationId, connectorId);
  if (lastKnown !== void 0 && lastKnown > 0 && !otherConnectorTxIds.has(lastKnown)) {
    candidates.push(lastKnown);
  }
  if (preferredTxId !== void 0 && preferredTxId > 0 && !otherConnectorTxIds.has(preferredTxId) && !candidates.includes(preferredTxId)) {
    candidates.push(preferredTxId);
  }
  if (candidates.length === 0) {
    console.warn(
      `[OCPP RemoteStop] No isolated transactionId found for ${stationId} Outlet ${connectorId ?? "?"}; refusing to guess so other guns remain untouched.`
    );
    return { accepted: false, deliveredViaWebSocket: false, usedTxId: 0, status: "NoMatchingTransaction" };
  }
  let deliveredAny = false;
  let lastStatus;
  let usedTxId = candidates[0];
  for (const txId of candidates) {
    usedTxId = txId;
    try {
      const cmd = await ocpp16Engine.dispatchCentralSystemCommand(
        stationId,
        "RemoteStopTransaction",
        { transactionId: txId }
      );
      if (cmd.deliveredViaWebSocket) {
        deliveredAny = true;
        lastStatus = String(cmd.responsePayload?.status || "");
        if (lastStatus === "Accepted") {
          return { accepted: true, deliveredViaWebSocket: true, usedTxId: txId, status: "Accepted" };
        }
        console.warn(
          `[OCPP RemoteStop] Charger ${stationId} Outlet ${connectorId ?? "?"} returned status="${lastStatus}" for transactionId=${txId}; trying fallback if available.`
        );
      }
    } catch (err) {
      console.warn(`[OCPP RemoteStop] Dispatch error for tx=${txId}:`, err?.message || err);
    }
  }
  return { accepted: false, deliveredViaWebSocket: deliveredAny, usedTxId, status: lastStatus };
}
function absorbMidSessionTopUp(session, explicitAddedGhs) {
  if (!session || session.status !== "Charging" || session.isFleetSession || !session.driverPhone) {
    return { extended: false, addedGhs: 0 };
  }
  const user = getUserProfile(session.driverPhone);
  if (!user) return { extended: false, addedGhs: 0 };
  const available = Number(Math.max(0, Number(user.walletBalance || 0)).toFixed(2));
  if (available < 0.01) return { extended: false, addedGhs: 0 };
  const hasFixedTarget = Boolean(
    session.targetKwh && session.targetKwh > 0 || session.targetCostGhs && session.targetCostGhs > 0
  );
  let toAbsorb = 0;
  if (!hasFixedTarget) {
    toAbsorb = available;
  } else if (explicitAddedGhs && explicitAddedGhs > 0) {
    toAbsorb = Number(Math.min(available, explicitAddedGhs).toFixed(2));
  }
  if (toAbsorb < 0.01) return { extended: false, addedGhs: 0 };
  const holdRes = holdUserEscrow(
    session.driverPhone,
    toAbsorb,
    `${session.stationName || "Wilpower"} (Mid-session top-up)`
  );
  if (!holdRes.success) return { extended: false, addedGhs: 0 };
  session.preauthHoldAmount = Number(((session.preauthHoldAmount || 0) + toAbsorb).toFixed(2));
  if (hasFixedTarget) {
    const rate = session.tariffPerKwh || 5;
    const prevCost = session.targetCostGhs && session.targetCostGhs > 0 ? session.targetCostGhs : Number(((session.targetKwh || 0) * rate).toFixed(2));
    session.targetCostGhs = Number((prevCost + toAbsorb).toFixed(2));
    session.targetKwh = Number((session.targetCostGhs / rate).toFixed(2));
  }
  if (session.accruedCost < session.preauthHoldAmount && (!session.targetKwh || session.kwhDelivered < session.targetKwh)) {
    session.autoStopTriggered = false;
  }
  session.remainingMinutes = computeSessionEtaMinutes(session);
  session.cardBalanceGhs = Number(
    Math.max(0, holdRes.availableBalance + holdRes.heldEscrow - (session.accruedCost || 0)).toFixed(2)
  );
  persistActiveSession(session, Array.from(ACTIVE_SESSIONS.values()), true);
  broadcastLiveUpdate("mid_session_topup");
  console.log(
    `[Mid-Session Top-Up] Extended ${session.sessionId} for ${session.driverPhone} by +GH\u20B5 ${toAbsorb.toFixed(2)} (new hold ceiling: GH\u20B5 ${session.preauthHoldAmount.toFixed(2)}).`
  );
  return { extended: true, addedGhs: toAbsorb };
}
function syncActiveSessionsForDriverWallet(phoneNumber, explicitAddedGhs) {
  if (!phoneNumber) return { extended: false, addedGhs: 0, session: null };
  const norm = normalizeGhanaPhoneNumber(phoneNumber);
  for (const ses of Array.from(ACTIVE_SESSIONS.values())) {
    if (ses.status === "Charging" && !ses.isFleetSession && ses.driverPhone && normalizeGhanaPhoneNumber(ses.driverPhone) === norm) {
      const res = absorbMidSessionTopUp(ses, explicitAddedGhs);
      return { extended: res.extended, addedGhs: res.addedGhs, session: ses };
    }
  }
  return { extended: false, addedGhs: 0, session: null };
}
function checkAndTriggerTargetAutoStop(session) {
  if (!session || session.status !== "Charging") return;
  absorbMidSessionTopUp(session);
  const hitKwhTarget = Boolean(
    session.targetKwh && session.targetKwh > 0 && session.kwhDelivered >= session.targetKwh
  );
  const hitCostTarget = Boolean(
    session.targetCostGhs && session.targetCostGhs > 0 && session.accruedCost >= session.targetCostGhs
  );
  const hitHoldCeiling = Boolean(
    session.driverPhone && !session.isFleetSession && session.preauthHoldAmount > 0 && session.accruedCost >= session.preauthHoldAmount
  );
  if (!hitKwhTarget && !hitCostTarget && !hitHoldCeiling) return;
  const hasRealSocket = ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === session.stationId);
  if (session.autoStopTriggered) {
    if (hasRealSocket && session.isRealHardware && session.elapsedSeconds % 6 === 0) {
      void sendVerifiedRemoteStop(session.stationId, session.connectorId, session.transactionId);
    }
    return;
  }
  session.autoStopTriggered = true;
  const txId = ocpp16Engine.getLastTransactionId(session.stationId, session.connectorId) || session.transactionId || 1;
  if (hasRealSocket) {
    console.log(
      `[OCPP Auto-Stop] Target reached on ${session.stationId} Outlet ${session.connectorId} (${session.kwhDelivered} kWh / GH\u20B5 ${session.accruedCost}). Sending verified RemoteStopTransaction (tx=${txId}).`
    );
    void sendVerifiedRemoteStop(session.stationId, session.connectorId, session.transactionId).then((res) => {
      if (!res.accepted && res.usedTxId > 0) {
        ocpp16Engine.queueRemoteStop(session.stationId, res.usedTxId);
      }
    });
    const sessionIdSnap = session.sessionId;
    const checkFallbackClose = () => {
      const stillOpen = findActiveSession({ sessionId: sessionIdSnap, strict: true });
      if (!stillOpen || !stillOpen.autoStopTriggered) return;
      const anchor = REAL_METER_ANCHORS.get(sessionIdSnap);
      const stObj = STATIONS.find((s) => s.stationId === stillOpen.stationId);
      const connObj = stObj?.connectors.find((c) => c.connectorId === stillOpen.connectorId);
      const connectorStillBusy = Boolean(
        connObj && (connObj.status === "Charging" || connObj.status === "Finishing" || connObj.status === "SuspendedEV")
      );
      const recentLivePower = anchor && Date.now() - anchor.atMs < 75e3 && stillOpen.currentPowerKw > 0.1 || stObj?.isOnline && connectorStillBusy && stillOpen.currentPowerKw > 0.1;
      if (recentLivePower) {
        void sendVerifiedRemoteStop(stillOpen.stationId, stillOpen.connectorId, stillOpen.transactionId);
        setTimeout(checkFallbackClose, 15e3);
        return;
      }
      finalizeAndSettleSession(stillOpen, "Remote");
    };
    setTimeout(checkFallbackClose, 45e3);
  } else if (session.isRealHardware) {
    ocpp16Engine.queueRemoteStop(session.stationId, txId);
    finalizeAndSettleSession(session, "Remote");
  } else {
    finalizeAndSettleSession(session, "Remote");
  }
}
var OCPP_LOGS = [
  {
    id: "ocpp-05",
    timestamp: new Date(Date.now() - 15e3).toISOString(),
    chargeBoxId: "CL-KSI-001",
    direction: "INCOMING",
    action: "Heartbeat",
    messageTypeId: 2,
    uniqueId: "hb-1002",
    payload: {
      chargeBoxId: "CL-KSI-001",
      pileNumber: "19046744073709551615"
    }
  },
  {
    id: "ocpp-04",
    timestamp: new Date(Date.now() - 12e4).toISOString(),
    chargeBoxId: "CL-KSI-001",
    direction: "INCOMING",
    action: "StatusNotification",
    messageTypeId: 2,
    uniqueId: "stat-1002",
    payload: {
      connectorId: 2,
      connectorLabel: "Outlet B",
      errorCode: "NoError",
      status: "Available",
      info: "MaxPower VCP160 Outlet B (GB/T 160kW) Ready",
      timestamp: new Date(Date.now() - 12e4).toISOString()
    }
  },
  {
    id: "ocpp-03",
    timestamp: new Date(Date.now() - 125e3).toISOString(),
    chargeBoxId: "CL-KSI-001",
    direction: "INCOMING",
    action: "StatusNotification",
    messageTypeId: 2,
    uniqueId: "stat-1001",
    payload: {
      connectorId: 1,
      connectorLabel: "Outlet A",
      errorCode: "NoError",
      status: "Available",
      info: "MaxPower VCP160 Outlet A (GB/T 160kW) Ready",
      timestamp: new Date(Date.now() - 125e3).toISOString()
    }
  },
  {
    id: "ocpp-02",
    timestamp: new Date(Date.now() - 359e4).toISOString(),
    chargeBoxId: "CL-KSI-001",
    direction: "OUTGOING",
    action: "BootNotification",
    messageTypeId: 3,
    uniqueId: "boot-1001",
    payload: {
      status: "Accepted",
      currentTime: new Date(Date.now() - 359e4).toISOString(),
      interval: 60
    }
  },
  {
    id: "ocpp-01",
    timestamp: new Date(Date.now() - 36e5).toISOString(),
    chargeBoxId: "CL-KSI-001",
    direction: "INCOMING",
    action: "BootNotification",
    messageTypeId: 2,
    uniqueId: "boot-1001",
    payload: {
      chargePointVendor: "MaxPower",
      chargePointModel: "VCP160",
      chargePointSerialNumber: "MP160-GH-KSI-2026001",
      firmwareVersion: "MP-VCP160-OCPP16J-v2.4.8",
      chargeBoxId: "CL-KSI-001",
      pileNumber: "19046744073709551615",
      meterType: "DC-DIN-4Q-160KW",
      location: "Greenwood Event Center, Kumasi"
    }
  }
];
var SIMULATION_SPEED = 1;
var REAL_METER_ANCHORS = /* @__PURE__ */ new Map();
var ORPHAN_HOLD_FIRST_SEEN = /* @__PURE__ */ new Map();
function lookupChargerTransaction(stationId, connectorId, transactionId) {
  const recent = listChargerTransactions(120);
  const byTx = transactionId !== void 0 ? recent.find((t) => t.stationId === stationId && t.transactionId === transactionId) : void 0;
  const match = byTx || recent.find(
    (t) => t.stationId === stationId && t.connectorId === connectorId && t.status === "IN_PROGRESS"
  );
  return match ? { idTag: match.idTag, meterStartWh: match.meterStartWh, status: match.status } : void 0;
}
var ocpp16Engine = new Ocpp16Engine({
  getStations: () => STATIONS,
  getActiveSession: (chargeBoxId, connectorId, transactionId) => chargeBoxId === void 0 && connectorId === void 0 && transactionId === void 0 ? ACTIVE_SESSION : findActiveSession({ chargeBoxId, connectorId, transactionId, strict: true }),
  lookupChargerTransaction: (stationId, connectorId, transactionId) => {
    const recent = listChargerTransactions(120);
    const byTx = transactionId !== void 0 ? recent.find((t) => t.stationId === stationId && t.transactionId === transactionId) : void 0;
    const match = byTx || recent.find(
      (t) => t.stationId === stationId && t.connectorId === connectorId && t.status === "IN_PROGRESS"
    );
    return match ? { idTag: match.idTag, meterStartWh: match.meterStartWh, status: match.status } : void 0;
  },
  onChargerTransactionEvent: (ev) => {
    const stationId = ev.chargeBoxId;
    try {
      if (ev.type === "START" && ev.transactionId !== void 0) {
        recordChargerStart({
          stationId,
          connectorId: ev.connectorId ?? 1,
          transactionId: ev.transactionId,
          idTag: ev.idTag,
          meterStartWh: ev.meterWh,
          startedAt: ev.timestamp,
          replay: ev.replay
        });
      } else if (ev.type === "METER") {
        anchorChargerStartMeter({
          stationId,
          connectorId: ev.connectorId,
          transactionId: ev.transactionId,
          lifetimeWh: ev.meterWh
        });
      } else if (ev.type === "STOP" && ev.transactionId !== void 0) {
        const closed = recordChargerStop({
          stationId,
          connectorId: ev.connectorId,
          transactionId: ev.transactionId,
          meterStopWh: ev.meterWh,
          stoppedAt: ev.timestamp,
          reason: ev.reason
        });
        if (closed && !ev.replay && closed.meterStopWh !== void 0) {
          attachChargerReading({
            stationId,
            connectorId: closed.connectorId,
            transactionId: ev.transactionId,
            meterStartWh: closed.meterStartWh,
            meterStopWh: closed.meterStopWh
          });
        }
      }
    } catch (err) {
      console.warn("[Charger Ledger] event capture warning:", err?.message || err);
    }
  },
  getAllActiveSessions: () => Array.from(ACTIVE_SESSIONS.values()),
  setActiveSession: (session) => {
    if (session) {
      putActiveSession(session);
    } else {
      ACTIVE_SESSIONS.clear();
      ACTIVE_SESSION = null;
    }
  },
  onMeterValuesUpdate: (session) => {
    REAL_METER_ANCHORS.set(session.sessionId, {
      kwh: session.kwhDelivered,
      soc: session.currentSocPercent || 0,
      atMs: Date.now()
    });
    absorbMidSessionTopUp(session);
    session.remainingMinutes = computeSessionEtaMinutes(session);
    persistActiveSession(session, Array.from(ACTIVE_SESSIONS.values()), false);
    checkAndTriggerTargetAutoStop(session);
    broadcastLiveUpdate("meter_values");
  },
  getLogs: () => OCPP_LOGS,
  pushLog: (chargeBoxId, direction, action, payload, messageTypeId = 2, uniqueId) => {
    const msg = {
      id: `ocpp-${Date.now()}-${Math.floor(Math.random() * 1e3)}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      chargeBoxId,
      direction,
      action,
      messageTypeId,
      uniqueId,
      payload
    };
    OCPP_LOGS.unshift(msg);
    if (OCPP_LOGS.length > 150) OCPP_LOGS.pop();
    const urgent = action === "StartTransaction" || action === "StopTransaction" || action === "RemoteStartTransaction" || action === "RemoteStopTransaction" || action === "BootNotification" || action === "StatusNotification" && payload?.status === "Faulted";
    appendPersistentOcppEvent(
      {
        id: msg.id,
        timestamp: msg.timestamp,
        chargeBoxId,
        direction,
        action: String(action),
        messageTypeId,
        uniqueId,
        payload
      },
      urgent
    );
    if (action !== "Heartbeat") {
      broadcastLiveUpdate(`ocpp_${action}`);
    }
    return msg;
  },
  onSocketLifecycleEvent: (ev) => {
    const id = `ws-${Date.now()}-${Math.floor(Math.random() * 1e3)}`;
    const ts = (/* @__PURE__ */ new Date()).toISOString();
    const payload = {
      remoteAddress: ev.remoteAddress,
      reason: ev.reason,
      closeCode: ev.closeCode,
      durationSeconds: ev.durationSeconds,
      hadActiveSessions: ev.hadActiveSessions,
      subprotocol: ev.subprotocol
    };
    OCPP_LOGS.unshift({
      id,
      timestamp: ts,
      chargeBoxId: ev.chargeBoxId,
      direction: "INCOMING",
      action: ev.type,
      messageTypeId: 2,
      payload
    });
    if (OCPP_LOGS.length > 150) OCPP_LOGS.pop();
    appendPersistentOcppEvent(
      {
        id,
        timestamp: ts,
        chargeBoxId: ev.chargeBoxId,
        direction: "SYSTEM",
        action: ev.type,
        payload
      },
      true
    );
    console.log(
      `[OCPP Socket] ${ev.type} ${ev.chargeBoxId} (${ev.remoteAddress}) reason=${ev.reason || "n/a"} dur=${ev.durationSeconds ?? 0}s active=${ev.hadActiveSessions ?? 0}`
    );
    if (ev.type === "WS_CONNECTED") {
      STATION_OFFLINE_SINCE.delete(ev.chargeBoxId);
    } else if (ev.type === "WS_DISCONNECTED") {
      if (ev.reason === "OCPP_HEARTBEAT_TIMEOUT") {
        STATION_OFFLINE_SINCE.set(ev.chargeBoxId, Date.now());
        for (const ses of Array.from(ACTIVE_SESSIONS.values())) {
          if (ses.stationId === ev.chargeBoxId && ses.isRealHardware) {
            console.warn(
              `[Offline Session Guard] Settling session ${ses.sessionId} (tx=${ses.transactionId}) on offline ${ev.chargeBoxId} Outlet ${ses.connectorId} after OCPP_HEARTBEAT_TIMEOUT.`
            );
            REAL_METER_ANCHORS.delete(ses.sessionId);
            finalizeAndSettleSession(ses, "PowerLoss", ses.meterStopWh);
          }
        }
      } else if (ev.reason === "STATION_MARKED_OFFLINE") {
        if (!STATION_OFFLINE_SINCE.has(ev.chargeBoxId)) {
          STATION_OFFLINE_SINCE.set(ev.chargeBoxId, Date.now());
        }
      }
    }
    broadcastLiveUpdate(ev.type.toLowerCase());
  },
  onRemoteStartSession: ({ station, connectorId, idTag, transactionId }) => {
    const connector = station.connectors.find((c) => c.connectorId === connectorId || c.id === connectorId) || station.connectors[0];
    connector.status = "Charging";
    connector.errorCode = "NoError";
    connector.currentPowerKw = Math.min(connector.maxPowerKw, 120);
    connector.reservedByIdTag = void 0;
    connector.reservationId = void 0;
    connector.reservationExpiryDate = void 0;
    const existing = findActiveSession({
      stationId: station.stationId,
      connectorId: connector.connectorId
    });
    if (existing && existing.stationId === station.stationId && existing.connectorId === connector.connectorId) {
      existing.transactionId = transactionId;
      existing.idTag = idTag || existing.idTag;
      existing.status = "Charging";
      persistActiveSession(existing, Array.from(ACTIVE_SESSIONS.values()), true);
      return existing;
    }
    const wpTagMatch = String(idTag || "").match(/^WP(\d{9})$/i);
    const driverPhone = wpTagMatch ? `+233${wpTagMatch[1]}` : "";
    const recoveredProfile = driverPhone ? getUserProfile(driverPhone) : void 0;
    const recoveredHold = Number((recoveredProfile?.heldEscrow || 0).toFixed(2));
    const wallet = getUserWallet(driverPhone);
    const hasRealSocket = ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === station.stationId);
    const voltageV = hasRealSocket ? 0 : 400.4;
    const currentPowerKw = hasRealSocket ? 0 : Math.min(connector.maxPowerKw, 120);
    const currentA = voltageV > 0 ? Number((currentPowerKw * 1e3 / voltageV).toFixed(1)) : 0;
    const meterStartWh = hasRealSocket ? 0 : 142500;
    const stationRate = connector.tariffPerKwh || 5;
    const effectiveTariff = Number(
      (recoveredProfile?.customTariffPerKwh && recoveredProfile.customTariffPerKwh > 0 ? Math.min(recoveredProfile.customTariffPerKwh, stationRate) : stationRate).toFixed(2)
    );
    const created = {
      sessionId: `ses-${Date.now()}`,
      transactionId,
      stationId: station.stationId,
      stationName: station.name,
      chargeBoxId: station.stationId,
      connectorId: connector.connectorId,
      connectorLabel: connector.label || (connector.connectorId === 1 ? "Outlet A" : "Outlet B"),
      connectorType: connector.type,
      idTag,
      userId: driverPhone,
      driverPhone,
      isFleetSession: false,
      isRealHardware: hasRealSocket,
      startTime: Date.now(),
      elapsedSeconds: 0,
      remainingMinutes: 24,
      currentSocPercent: hasRealSocket ? 0 : 28,
      targetSocPercent: recoveredProfile?.targetChargeLimit || 85,
      currentPowerKw,
      voltageV,
      currentA,
      kwhDelivered: hasRealSocket ? 0 : 0.05,
      meterStartWh,
      meterStopWh: hasRealSocket ? 0 : meterStartWh + 50,
      temperatureC: 34.5,
      accruedCost: hasRealSocket ? 0 : Number((0.05 * effectiveTariff).toFixed(2)),
      tariffPerKwh: effectiveTariff,
      cardBalanceGhs: Number((wallet.availableBalance + wallet.heldBalance).toFixed(2)),
      currency: "GHS",
      preauthHoldAmount: recoveredHold,
      status: "Charging",
      meterValuesLog: [
        {
          timestamp: (/* @__PURE__ */ new Date()).toISOString(),
          soc: hasRealSocket ? 0 : 28,
          powerKw: currentPowerKw,
          kwhTotal: hasRealSocket ? 0 : 0.05
        }
      ]
    };
    putActiveSession(created);
    return created;
  },
  onRemoteStopSession: ({ chargeBoxId, connectorId, transactionId, idTag, reason, meterStopWh }) => {
    const target = findActiveSession({ chargeBoxId, connectorId, transactionId, strict: true });
    if (!target) {
      const m = String(idTag || "").match(/^WP(\d{9})$/);
      if (m) {
        const phone = `+233${m[1]}`;
        const u = getUserProfile(phone);
        const hasOtherLiveSession = Array.from(ACTIVE_SESSIONS.values()).some(
          (s) => s.driverPhone && normalizeGhanaPhoneNumber(s.driverPhone) === phone
        );
        if (u && (u.heldEscrow || 0) > 0 && !hasOtherLiveSession) {
          settleAndReleaseEscrow(phone, 0, u.heldEscrow, {
            sessionId: `fault-release-${transactionId || Date.now()}`,
            kwhDelivered: 0,
            stationName: chargeBoxId === "CL-KSI-002" ? "Wilpower Station 2" : "Wilpower Station 1"
          });
          console.log(`[Escrow Guard] Released stuck GH\u20B5 ${u.heldEscrow.toFixed(2)} hold for ${phone} after unmatched StopTransaction (${reason}).`);
        }
      }
      return { session: null, totalCostGhs: 0 };
    }
    REAL_METER_ANCHORS.delete(target.sessionId);
    const result = finalizeAndSettleSession(target, reason, meterStopWh);
    return { session: result.session, totalCostGhs: result.actualCost };
  }
});
setInterval(() => {
  for (const session of Array.from(ACTIVE_SESSIONS.values())) {
    if (session.status !== "Charging") continue;
    const isRealHardwareSession = Boolean(session.isRealHardware) || ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === session.stationId);
    const currentStation = STATIONS.find((st) => st.stationId === session.stationId);
    if (isRealHardwareSession && currentStation && !currentStation.isOnline) {
      const offlineSince = STATION_OFFLINE_SINCE.get(session.stationId) || Date.now();
      if (!STATION_OFFLINE_SINCE.has(session.stationId)) {
        STATION_OFFLINE_SINCE.set(session.stationId, offlineSince);
      }
      if (Date.now() - offlineSince >= 3e4) {
        console.warn(
          `[Offline Session Guard] Auto-settling session ${session.sessionId} (tx=${session.transactionId}) on offline ${session.stationId} Outlet ${session.connectorId} after >30s offline.`
        );
        REAL_METER_ANCHORS.delete(session.sessionId);
        finalizeAndSettleSession(session, "PowerLoss", session.meterStopWh);
      }
      continue;
    }
    session.elapsedSeconds += 1;
    const connector = currentStation?.connectors.find((c) => c.connectorId === session.connectorId);
    const rate = session.tariffPerKwh || connector?.tariffPerKwh || 5;
    session.tariffPerKwh = rate;
    if (!isRealHardwareSession) {
      if (session.currentSocPercent > 80) {
        const taperRatio = Math.max(0.25, (100 - session.currentSocPercent) / 20);
        session.currentPowerKw = Math.round(session.currentPowerKw * taperRatio * 10) / 10;
      }
      const kwhAdded = session.currentPowerKw / 3600 * SIMULATION_SPEED;
      session.kwhDelivered = +(session.kwhDelivered + kwhAdded).toFixed(4);
      session.meterStopWh = Math.round((session.meterStartWh || 142500) + session.kwhDelivered * 1e3);
      session.voltageV = +(401.2 + Math.sin(session.elapsedSeconds / 2) * 1.8).toFixed(1);
      session.currentA = +(session.currentPowerKw * 1e3 / session.voltageV).toFixed(1);
      session.temperatureC = +(34.2 + Math.min(9.5, session.elapsedSeconds * 0.03) + Math.sin(session.elapsedSeconds / 4) * 0.4).toFixed(1);
      const targetCapacity = 75;
      const socIncrement = kwhAdded / targetCapacity * 100;
      if (session.currentSocPercent < session.targetSocPercent) {
        session.currentSocPercent = Math.min(
          session.targetSocPercent,
          +(session.currentSocPercent + socIncrement).toFixed(2)
        );
      }
      session.accruedCost = +(session.kwhDelivered * rate).toFixed(2);
    } else if (session.currentPowerKw > 0.5) {
      const anchor = REAL_METER_ANCHORS.get(session.sessionId);
      const baseKwh = anchor ? anchor.kwh : session.kwhDelivered;
      const secsSinceAnchor = anchor ? Math.min(12, Math.max(0, (Date.now() - anchor.atMs) / 1e3)) : 1;
      const addedSinceAnchor = session.currentPowerKw * secsSinceAnchor / 3600;
      const estimatedKwh = Number((baseKwh + addedSinceAnchor).toFixed(3));
      const boundedKwh = session.targetKwh ? Math.min(session.targetKwh, estimatedKwh) : estimatedKwh;
      if (boundedKwh > session.kwhDelivered) {
        session.kwhDelivered = boundedKwh;
        session.accruedCost = Number((session.kwhDelivered * rate).toFixed(2));
      }
      if (anchor && anchor.soc > 0 && anchor.soc < 100) {
        const driverProf = session.driverPhone ? getUserProfile(session.driverPhone) : void 0;
        const batteryKwh = Number(driverProf?.registeredVehicles?.[0]?.batteryCapacityKwh || 65);
        const estimatedSoc = Math.min(100, Number((anchor.soc + addedSinceAnchor / batteryKwh * 100).toFixed(2)));
        if (estimatedSoc > session.currentSocPercent) {
          session.currentSocPercent = estimatedSoc;
        }
      }
    }
    absorbMidSessionTopUp(session);
    session.remainingMinutes = computeSessionEtaMinutes(session);
    const driverWallet = session.driverPhone ? getUserWallet(session.driverPhone) : { availableBalance: 0, heldBalance: 0 };
    session.cardBalanceGhs = Number(
      Math.max(0, driverWallet.availableBalance + driverWallet.heldBalance - session.accruedCost).toFixed(2)
    );
    checkAndTriggerTargetAutoStop(session);
    if (!isRealHardwareSession && session.elapsedSeconds % 3 === 0) {
      session.meterValuesLog.push({
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        soc: Math.round(session.currentSocPercent * 10) / 10,
        powerKw: Math.round(session.currentPowerKw * 10) / 10,
        kwhTotal: Math.round(session.kwhDelivered * 1e3) / 1e3
      });
      if (session.meterValuesLog.length > 30) {
        session.meterValuesLog.shift();
      }
    }
  }
  if (Math.floor(Date.now() / 1e3) % 15 === 0) {
    const checkNowMs = Date.now();
    for (const ses of Array.from(ACTIVE_SESSIONS.values())) {
      if (!ses.isRealHardware) continue;
      const st = STATIONS.find((s) => s.stationId === ses.stationId);
      const conn = st?.connectors.find((c) => c.connectorId === ses.connectorId);
      const ledgerRec = ses.transactionId ? lookupChargerTransaction(ses.stationId, ses.connectorId, ses.transactionId) : void 0;
      if (ledgerRec?.status === "STOPPED") {
        console.warn(
          `[Phantom Session Guard] Purging already-stopped session ${ses.sessionId} (tx=${ses.transactionId}) on ${ses.stationId} Outlet ${ses.connectorId}.`
        );
        ocpp16Engine.markTransactionStopped(ses.stationId, ses.transactionId);
        REAL_METER_ANCHORS.delete(ses.sessionId);
        if (conn) {
          conn.status = "Available";
          conn.currentPowerKw = 0;
        }
        deleteActiveSession(ses);
        broadcastLiveUpdate("phantom_session_purged");
        continue;
      }
      if (st?.isOnline) {
        const lastAnchorMs = REAL_METER_ANCHORS.get(ses.sessionId)?.atMs || ocpp16Engine.getLastLiveMeterValuesAt(ses.stationId, ses.connectorId) || ses.startTime;
        const silenceMs = checkNowMs - lastAnchorMs;
        const connIdle = conn?.status === "Available" || conn?.status === "Faulted" || conn?.status === "Unavailable";
        if (connIdle && silenceMs > 45e3 || silenceMs > 18e4) {
          console.warn(
            `[Stale Session Guard] Closing stale hardware session ${ses.sessionId} (tx=${ses.transactionId}) on ${ses.stationId} Outlet ${ses.connectorId} (conn=${conn?.status}, silent=${Math.round(silenceMs / 1e3)}s).`
          );
          REAL_METER_ANCHORS.delete(ses.sessionId);
          finalizeAndSettleSession(ses, conn?.status === "Faulted" ? "Other" : "PowerLoss", ses.meterStopWh);
          continue;
        }
      }
    }
    const activePhones = new Set(
      Array.from(ACTIVE_SESSIONS.values()).map((s) => s.driverPhone ? normalizeGhanaPhoneNumber(s.driverPhone) : "").filter(Boolean)
    );
    const openChargerTxTags = new Set(
      listChargerTransactions(60).filter((t) => t.status === "IN_PROGRESS" && t.idTag && STATIONS.some((st) => st.stationId === t.stationId && st.isOnline)).map((t) => String(t.idTag))
    );
    const anyChargerActivelyCharging = STATIONS.some(
      (st) => st.connectors.some(
        (c) => c.status === "Charging" || c.status === "SuspendedEV" || c.status === "SuspendedEVSE" || c.status === "Finishing"
      )
    );
    const nowMs = Date.now();
    for (const u of getAllUsers()) {
      const phone = normalizeGhanaPhoneNumber(u.phoneNumber);
      const userIdTag = sanitizeOcppIdTag(phone);
      const hasOpenChargerTx = openChargerTxTags.has(userIdTag);
      const hasLiveSession = activePhones.has(phone);
      if ((u.heldEscrow || 0) > 0 && !hasLiveSession && !hasOpenChargerTx) {
        const firstSeen = ORPHAN_HOLD_FIRST_SEEN.get(phone);
        if (!firstSeen) {
          ORPHAN_HOLD_FIRST_SEEN.set(phone, nowMs);
        } else if (nowMs - firstSeen >= 12e4) {
          const stuckAmt = u.heldEscrow;
          settleAndReleaseEscrow(phone, 0, stuckAmt, {
            sessionId: `auto-release-${nowMs}`,
            kwhDelivered: 0,
            stationName: "Wilpower Station 1"
          });
          ORPHAN_HOLD_FIRST_SEEN.delete(phone);
          console.log(
            `[Escrow Guard] Verified zero active/open charger transactions for ${phone} (>120s). Returned orphaned GH\u20B5 ${stuckAmt.toFixed(2)} hold.`
          );
        }
      } else {
        ORPHAN_HOLD_FIRST_SEEN.delete(phone);
      }
    }
  }
}, 1e3);
app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "xcharge-ev-backend",
    citrineOsBridge: "CONNECTED",
    ocppVersion: "OCPP 1.6J Edition 2 / 2.0.1",
    activeSessions: getLiveOnlineActiveSessions().length,
    greenwoodStatus: STATIONS[0]?.isOnline ? "ONLINE" : "OFFLINE",
    database: getActiveDatabaseMode()
  });
});
app.get("/api/admin/auth/config", (_req, res) => {
  res.json(adminDevelopmentInfo());
});
app.post("/api/admin/auth/login", (req, res) => {
  const { email, password } = req.body || {};
  const admin = authenticateAdmin(String(email || ""), String(password || ""));
  if (!admin) {
    res.status(401).json({ success: false, error: "Invalid administrator credentials." });
    return;
  }
  setAdminCookie(res, issueAdminSession(admin));
  res.json({ success: true, admin });
});
app.post("/api/admin/auth/change-password", requireAdmin, (req, res) => {
  const admin = readAdminSession(req);
  const currentPassword = String(req.body?.currentPassword || "");
  const newPassword = String(req.body?.newPassword || "");
  if (!admin) {
    res.status(401).json({ error: "Admin authentication required." });
    return;
  }
  if (newPassword.length < 12) {
    res.status(400).json({ error: "New password must be at least 12 characters." });
    return;
  }
  const updatedAdmin = changeAdminPassword(admin, currentPassword, newPassword);
  if (!updatedAdmin) {
    res.status(400).json({ error: "Current password is incorrect or the new password could not be saved." });
    return;
  }
  setAdminCookie(res, issueAdminSession(updatedAdmin));
  res.json({ success: true, admin: updatedAdmin });
});
app.get("/api/admin/auth/me", requireAdmin, (req, res) => {
  res.json({ authenticated: true, admin: readAdminSession(req) });
});
app.post("/api/admin/auth/logout", (_req, res) => {
  clearAdminCookie(res);
  res.json({ success: true });
});
app.get("/api/admin/overview", requireAdmin, (req, res) => {
  const connectors = STATIONS.flatMap((station) => station.connectors);
  const availableConnectors = STATIONS.filter((station) => station.isOnline).flatMap((station) => station.connectors).filter((connector) => connector.status === "Available").length;
  const allActiveSessions = getLiveOnlineActiveSessions();
  const activeSessions = allActiveSessions.length;
  const sessionCost = Number(
    allActiveSessions.reduce((sum, s) => sum + Number(s.accruedCost || 0), 0).toFixed(2)
  );
  const liveKwhDelivered = Number(
    allActiveSessions.reduce((sum, s) => sum + Number(s.kwhDelivered || 0), 0).toFixed(2)
  );
  const allUsers = getAllUsers();
  const userNameByPhone = /* @__PURE__ */ new Map();
  for (const u of allUsers) {
    if (u.phoneNumber) {
      userNameByPhone.set(normalizeGhanaPhoneNumber(u.phoneNumber), u.displayName || u.phoneNumber);
    }
  }
  const activeSessionsList = allActiveSessions.map((s) => {
    const normPhone = s.driverPhone ? normalizeGhanaPhoneNumber(s.driverPhone) : "";
    return {
      sessionId: s.sessionId,
      transactionId: s.transactionId,
      stationId: s.stationId,
      stationName: s.stationName || (s.stationId === "CL-KSI-002" ? "Wilpower Station 2" : "Wilpower Station 1"),
      connectorId: s.connectorId,
      connectorLabel: s.connectorLabel || `Outlet ${s.connectorId === 2 ? "B" : "A"}`,
      driverPhone: normPhone || s.driverPhone || "",
      driverName: normPhone && userNameByPhone.get(normPhone) || s.idTag || "Guest / RFID",
      currentPowerKw: Number((s.currentPowerKw || 0).toFixed(1)),
      kwhDelivered: Number((s.kwhDelivered || 0).toFixed(2)),
      currentSocPercent: Math.round(s.currentSocPercent || 0),
      accruedCost: Number((s.accruedCost || 0).toFixed(2)),
      preauthHoldAmount: Number((s.preauthHoldAmount || 0).toFixed(2)),
      elapsedSeconds: s.elapsedSeconds || 0,
      remainingMinutes: s.remainingMinutes || 0,
      status: s.status
    };
  });
  const recentChargingHistory = allUsers.flatMap(
    (u) => (u.transactions || []).filter((t) => t.type === "CHARGE_SETTLEMENT").map((t) => ({
      id: t.id,
      timestamp: t.timestamp,
      driverName: u.displayName || u.phoneNumber,
      driverPhone: u.phoneNumber,
      kwhDelivered: extractTransactionKwh(t),
      amountGhs: Number(t.amount || 0),
      stationName: t.stationName || "Greenwood Event Center",
      reference: t.reference,
      description: t.description
    }))
  ).sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const recentPaymentHistory = allUsers.flatMap(
    (u) => (u.transactions || []).filter((t) => t.type === "TOPUP").map((t) => ({
      id: t.id,
      timestamp: t.timestamp,
      driverName: u.displayName || u.phoneNumber,
      driverPhone: u.phoneNumber,
      paymentPhoneNumber: u.paymentPhoneNumber || u.phoneNumber,
      amountGhs: Number(t.amount || 0),
      provider: t.provider || "MOMO",
      status: t.status || "SUCCESS",
      reference: t.reference,
      description: t.description
    }))
  ).sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const totalKwhDispensed = Number(
    (recentChargingHistory.reduce((sum, item) => sum + item.kwhDelivered, 0) + (ACTIVE_SESSION?.kwhDelivered || 0)).toFixed(2)
  );
  const totalRevenueGhs = Number(
    recentChargingHistory.reduce((sum, item) => sum + item.amountGhs, 0).toFixed(2)
  );
  const totalTopupsGhs = Number(
    recentPaymentHistory.reduce((sum, item) => sum + item.amountGhs, 0).toFixed(2)
  );
  res.json({
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    stations: {
      total: STATIONS.length,
      online: STATIONS.filter((station) => station.isOnline).length,
      offline: STATIONS.filter((station) => !station.isOnline).length
    },
    connectors: {
      total: connectors.length,
      available: availableConnectors,
      occupied: connectors.length - availableConnectors
    },
    energy: (() => {
      const rev = buildChargingRevenueDashboard(allUsers, getLiveOnlineActiveSessions(), "all", [], getAllAdminRefunds());
      return {
        totalKwhDispensed: Number((rev.windows.allTime.kwhDelivered + rev.reconciliation.liveAccruingKwh).toFixed(2)),
        totalCompletedSessions: rev.windows.allTime.sessions,
        totalRevenueGhs: rev.windows.allTime.revenueGhs,
        todayRevenueGhs: rev.windows.today.revenueGhs,
        totalTopupsGhs: rev.reconciliation.totalWalletDepositsGhs,
        totalPaymentsCount: rev.reconciliation.totalDepositsCount,
        unspentCustomerBalancesGhs: rev.reconciliation.unspentCustomerBalancesGhs
      };
    })(),
    recentChargingHistory: recentChargingHistory.slice(0, 15),
    recentPaymentHistory: recentPaymentHistory.slice(0, 15),
    sessions: {
      active: activeSessions,
      currentCost: sessionCost,
      kwhDelivered: liveKwhDelivered,
      activeSession: allActiveSessions[0] || null,
      activeSessionsList
    },
    network: {
      health: "ok",
      citrineOsBridge: "CONNECTED",
      ocppVersion: "OCPP 1.6J Edition 2",
      connectedSockets: ocpp16Engine.getConnectedChargePoints().length
    },
    commissioning: MAXPOWER_VCP160_COMMISSIONING,
    ocppStatus: ocpp16Engine.getStatusSnapshot(req.get("host"), typeof req.query.chargeBoxId === "string" ? req.query.chargeBoxId : void 0),
    alerts: OCPP_LOGS.filter(
      (log) => log.action === "StatusNotification" && log.payload?.status === "Faulted"
    ).slice(0, 8)
  });
});
app.get("/api/admin/revenue", requireAdmin, (req, res) => {
  const rawPeriod = String(req.query.period || "all").toLowerCase();
  const period = rawPeriod === "today" || rawPeriod === "7d" || rawPeriod === "30d" ? rawPeriod : "all";
  const connectedIds = ocpp16Engine.getConnectedChargePoints().map((cp) => cp.chargeBoxId);
  const payload = buildChargingRevenueDashboard(
    getAllUsers(),
    getLiveOnlineActiveSessions(),
    period,
    connectedIds,
    getAllAdminRefunds()
  );
  res.json({
    ...payload,
    charger: {
      outlets: buildOutletMeterSummary(),
      recent: listChargerTransactions(120),
      batches: listImportBatches()
    },
    refunds: getAllAdminRefunds().slice(0, 120),
    refundSummary: getRefundSummary()
  });
});
app.get("/api/admin/refunds", requireAdmin, (_req, res) => {
  res.json({
    refunds: getAllAdminRefunds().slice(0, 200),
    summary: getRefundSummary()
  });
});
app.post(
  "/api/admin/refunds/wallet",
  requireAdminRole("super_admin", "network_operator", "finance_manager"),
  (req, res) => {
    const admin = readAdminSession(req);
    const rawPhone = typeof req.body?.phoneNumber === "string" ? req.body.phoneNumber.trim() : "";
    const amountGhs = Number(req.body?.amountGhs ?? req.body?.amount);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 180) : "";
    const recordId = typeof req.body?.recordId === "string" ? req.body.recordId.trim() : void 0;
    const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId.trim() : void 0;
    const stationName = typeof req.body?.stationName === "string" ? req.body.stationName.trim() : void 0;
    if (!rawPhone) {
      return res.status(400).json({ error: "Driver phone number is required." });
    }
    if (!Number.isFinite(amountGhs) || amountGhs <= 0 || amountGhs > 5e4) {
      return res.status(400).json({ error: "Enter a valid refund amount between GH\u20B5 0.01 and GH\u20B5 50,000." });
    }
    if (reason.length < 4) {
      return res.status(400).json({ error: "Please enter a short reason for this refund (at least 4 characters)." });
    }
    const user = getUserProfile(rawPhone);
    if (!user) {
      return res.status(404).json({ error: "Customer account not found." });
    }
    const safeAmt = Number(amountGhs.toFixed(2));
    let resolvedStation = stationName;
    if (recordId || sessionId) {
      const matchedRec = getAllChargingRecords().find(
        (r) => recordId && r.id === recordId || sessionId && (r.sessionId === sessionId || r.reference === sessionId)
      );
      const matchedTx = !matchedRec ? (user.transactions || []).find(
        (t) => t.type === "CHARGE_SETTLEMENT" && (recordId && (t.id === recordId || `tx-${t.reference || t.id}` === recordId) || sessionId && (t.reference === sessionId || t.id === sessionId))
      ) : void 0;
      const originalAmount = matchedRec ? Number(matchedRec.amountGhs || 0) : matchedTx ? Number(matchedTx.amount || 0) : void 0;
      if (originalAmount !== void 0 && originalAmount > 0) {
        const alreadyRefunded = getRefundedAmountForRecord(
          matchedRec?.id || recordId,
          matchedRec?.sessionId || sessionId
        );
        const remainingRefundable = Number(Math.max(0, originalAmount - alreadyRefunded).toFixed(2));
        if (remainingRefundable <= 0) {
          return res.status(409).json({
            error: `This charging session (GH\u20B5 ${originalAmount.toFixed(2)}) has already been fully refunded.`
          });
        }
        if (safeAmt > remainingRefundable + 1e-3) {
          return res.status(400).json({
            error: `Maximum refundable amount for this session is GH\u20B5 ${remainingRefundable.toFixed(2)} (already refunded GH\u20B5 ${alreadyRefunded.toFixed(2)} of GH\u20B5 ${originalAmount.toFixed(2)}).`
          });
        }
      }
      if (!resolvedStation) {
        resolvedStation = matchedRec?.stationName || matchedTx?.stationName;
      }
    }
    try {
      const refCode = `RFD-WLT-${Date.now().toString(36).toUpperCase()}`;
      const updatedUser = issueWalletRefundToUser(
        user.phoneNumber,
        safeAmt,
        reason,
        refCode,
        resolvedStation
      );
      const refundRecord = recordAdminRefund({
        refundType: "WALLET_REFUND",
        driverPhone: updatedUser.phoneNumber,
        driverName: updatedUser.displayName || updatedUser.phoneNumber,
        amountGhs: safeAmt,
        reason,
        sourceRecordId: recordId,
        sourceSessionId: sessionId,
        stationName: resolvedStation,
        adminName: admin?.displayName || "Admin",
        adminEmail: admin?.email || "admin@wilpowerevhub.com",
        status: "COMPLETED"
      });
      syncActiveSessionsForDriverWallet(updatedUser.phoneNumber, safeAmt);
      broadcastLiveUpdate("admin_refund");
      return res.json({
        success: true,
        refund: refundRecord,
        user: updatedUser,
        message: `Refunded GH\u20B5 ${safeAmt.toFixed(2)} to ${updatedUser.displayName || updatedUser.phoneNumber}'s Wilpower wallet.`
      });
    } catch (err) {
      return res.status(400).json({ error: err?.message || "Unable to process wallet refund." });
    }
  }
);
app.post(
  "/api/admin/refunds/paystack",
  requireAdminRole("super_admin", "network_operator", "finance_manager"),
  async (req, res) => {
    const admin = readAdminSession(req);
    const rawPhone = typeof req.body?.phoneNumber === "string" ? req.body.phoneNumber.trim() : "";
    const paystackReference = typeof req.body?.paystackReference === "string" ? req.body.paystackReference.trim() : "";
    const amountGhs = Number(req.body?.amountGhs ?? req.body?.amount);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 180) : "";
    if (!rawPhone || !paystackReference) {
      return res.status(400).json({ error: "Driver phone number and Paystack payment reference are required." });
    }
    if (!Number.isFinite(amountGhs) || amountGhs <= 0 || amountGhs > 5e4) {
      return res.status(400).json({ error: "Enter a valid refund amount between GH\u20B5 0.01 and GH\u20B5 50,000." });
    }
    if (reason.length < 4) {
      return res.status(400).json({ error: "Please enter a short reason for this Paystack refund." });
    }
    const user = getUserProfile(rawPhone);
    if (!user) {
      return res.status(404).json({ error: "Customer account not found." });
    }
    const safeAmt = Number(amountGhs.toFixed(2));
    const origTopup = (user.transactions || []).find(
      (t) => t.type === "TOPUP" && t.reference === paystackReference
    );
    if (!origTopup) {
      return res.status(404).json({ error: "Original Paystack deposit was not found on this customer account." });
    }
    if (/^ADMIN-(ADJ|CREDIT)/i.test(paystackReference)) {
      return res.status(400).json({
        error: "Manual admin credits cannot be reversed via Paystack. Adjust the wallet balance instead."
      });
    }
    const alreadyReversed = getRefundedAmountForPaystackRef(paystackReference);
    const maxForTopup = Number(Math.max(0, Number(origTopup.amount || 0) - alreadyReversed).toFixed(2));
    if (maxForTopup <= 0) {
      return res.status(409).json({ error: "This Paystack payment has already been fully refunded." });
    }
    if (safeAmt > maxForTopup + 1e-3) {
      return res.status(400).json({
        error: `Maximum Paystack refund for this deposit is GH\u20B5 ${maxForTopup.toFixed(2)}.`
      });
    }
    const availableWallet = Number(Math.max(0, Number(user.walletBalance || 0)).toFixed(2));
    if (safeAmt > availableWallet + 1e-3) {
      return res.status(400).json({
        error: `Driver only has GH\u20B5 ${availableWallet.toFixed(2)} available in their wallet. You can only reverse up to GH\u20B5 ${availableWallet.toFixed(2)} back to MoMo/Card (or refund a disputed charging session to their wallet first).`
      });
    }
    try {
      const psRes = await createPaystackRefund({
        transactionReference: paystackReference,
        amountGhs: safeAmt,
        customerNote: `Wilpower Refund: ${reason}`,
        merchantNote: `Admin ${admin?.email || "admin"} refunded ${user.phoneNumber}: ${reason}`
      });
      const refCode = `RFD-PS-${psRes.refundId}`;
      const updatedUser = debitUserWalletForPaystackRefund(
        user.phoneNumber,
        safeAmt,
        `${reason} (Ref: ${paystackReference})`,
        refCode
      );
      const refundRecord = recordAdminRefund({
        refundType: "PAYSTACK_REVERSAL",
        driverPhone: updatedUser.phoneNumber,
        driverName: updatedUser.displayName || updatedUser.phoneNumber,
        amountGhs: safeAmt,
        reason,
        paystackReference,
        paystackRefundId: psRes.refundId,
        adminName: admin?.displayName || "Admin",
        adminEmail: admin?.email || "admin@wilpowerevhub.com",
        status: psRes.status === "processed" ? "COMPLETED" : "PENDING_PAYSTACK"
      });
      broadcastLiveUpdate("admin_refund");
      return res.json({
        success: true,
        refund: refundRecord,
        paystack: psRes,
        user: updatedUser,
        message: `Submitted Paystack refund of GH\u20B5 ${safeAmt.toFixed(2)} back to MoMo / Card (Paystack Refund #${psRes.refundId}) and deducted from driver wallet.`
      });
    } catch (err) {
      return res.status(502).json({
        error: err?.message || "Paystack declined the refund request. Driver wallet was not changed."
      });
    }
  }
);
app.post("/api/admin/charger-ledger/import", requireAdmin, (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
  const stationId = typeof req.body?.stationId === "string" ? req.body.stationId.trim() : "";
  const meterUnit = req.body?.meterUnit === "Wh" ? "Wh" : req.body?.meterUnit === "kWh" ? "kWh" : null;
  const originalSource = typeof req.body?.originalSource === "string" ? req.body.originalSource.trim().slice(0, 120) : "";
  if (!rows || rows.length === 0 || rows.length > 5e3) {
    res.status(400).json({ error: "Provide between 1 and 5000 rows." });
    return;
  }
  if (!STATIONS.some((st) => st.stationId === stationId)) {
    res.status(400).json({ error: "Choose a valid station." });
    return;
  }
  if (!meterUnit) {
    res.status(400).json({ error: "State whether the meter columns are in kWh or Wh." });
    return;
  }
  if (!originalSource) {
    res.status(400).json({ error: "Say where these records came from." });
    return;
  }
  const result = importHistoricalChargerRecords({
    rows,
    stationId,
    meterUnit,
    originalSource,
    label: typeof req.body?.label === "string" ? req.body.label : void 0,
    dryRun: req.body?.dryRun !== false
  });
  res.json(result);
});
app.post("/api/admin/charger-ledger/rollback", requireAdmin, (req, res) => {
  const batchId = typeof req.body?.batchId === "string" ? req.body.batchId.trim() : "";
  const result = batchId ? rollbackImportBatch(batchId) : null;
  if (!result) {
    res.status(404).json({ error: "Import batch not found or already rolled back." });
    return;
  }
  res.json({ success: true, ...result });
});
app.post("/api/admin/charger-ledger/probe", requireAdmin, async (req, res) => {
  const stationId = typeof req.body?.stationId === "string" ? req.body.stationId.trim() : "CL-KSI-001";
  const connected = ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === stationId);
  if (!connected) {
    res.status(409).json({ error: "This charger is not connected right now." });
    return;
  }
  try {
    const result = await ocpp16Engine.dispatchCentralSystemCommand(stationId, "GetConfiguration", {});
    res.json({ success: true, response: result.responsePayload });
  } catch (err) {
    res.status(500).json({ error: err?.message || "Charger did not answer." });
  }
});
app.post("/api/admin/sessions/force-stop", requireAdmin, async (req, res) => {
  const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId.trim() : "";
  const stationId = typeof req.body?.stationId === "string" ? req.body.stationId.trim() : "";
  const connectorId = req.body?.connectorId !== void 0 ? Number(req.body.connectorId) : void 0;
  const target = findActiveSession({
    sessionId: sessionId || void 0,
    stationId: stationId || void 0,
    connectorId
  });
  if (!target) {
    res.status(404).json({ error: "Active session not found." });
    return;
  }
  const txId = target.transactionId || ocpp16Engine.getLastTransactionId(target.stationId, target.connectorId) || 1;
  const hasRealSocket = ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === target.stationId);
  let deliveredViaWebSocket = false;
  if (hasRealSocket) {
    try {
      const cmd = await ocpp16Engine.dispatchCentralSystemCommand(
        target.stationId,
        "RemoteStopTransaction",
        { transactionId: txId }
      );
      deliveredViaWebSocket = cmd.deliveredViaWebSocket;
    } catch {
    }
  }
  if (!deliveredViaWebSocket) {
    ocpp16Engine.queueRemoteStop(target.stationId, txId);
  }
  const settled = finalizeAndSettleSession(target, "Remote");
  broadcastLiveUpdate("session_started");
  res.json({
    success: true,
    deliveredViaWebSocket,
    queuedForReconnect: !deliveredViaWebSocket,
    actualCost: settled.actualCost,
    refundedAmount: settled.refundedAmount,
    message: deliveredViaWebSocket ? `Stopped ${target.stationName} (${target.connectorLabel}). Charged GH\u20B5 ${settled.actualCost.toFixed(2)}, returned GH\u20B5 ${settled.refundedAmount.toFixed(2)}.` : `Session settled (GH\u20B5 ${settled.actualCost.toFixed(2)} charged, GH\u20B5 ${settled.refundedAmount.toFixed(2)} returned). Stop command queued for charger reconnect.`
  });
});
app.get("/api/admin/stations", requireAdmin, (_req, res) => {
  res.json(STATIONS);
});
app.put("/api/admin/stations/:stationId/tariff", requireAdminRole("super_admin", "network_operator"), (req, res) => {
  const rawId = decodeURIComponent(req.params.stationId || "");
  const nextTariff = Number(req.body?.tariffPerKwh);
  const connectorId = req.body?.connectorId !== void 0 ? Number(req.body.connectorId) : void 0;
  if (!Number.isFinite(nextTariff) || nextTariff <= 0 || nextTariff > 100) {
    res.status(400).json({ error: "Enter a valid tariff in GH\u20B5/kWh (between 0.01 and 100)." });
    return;
  }
  const station = STATIONS.find((st) => st.id === rawId || st.stationId === rawId);
  if (!station) {
    res.status(404).json({ error: "Station not found." });
    return;
  }
  const rounded = Number(nextTariff.toFixed(2));
  const admin = readAdminSession(req);
  saveStationTariff(station, rounded, connectorId, admin?.displayName || "Admin");
  for (const ses of ACTIVE_SESSIONS.values()) {
    if (ses.stationId === station.stationId && (connectorId === void 0 || ses.connectorId === connectorId) && rounded < (ses.tariffPerKwh || 5)) {
      ses.tariffPerKwh = rounded;
      ses.accruedCost = Number(((ses.kwhDelivered || 0) * rounded).toFixed(2));
      persistActiveSession(ses, Array.from(ACTIVE_SESSIONS.values()), true);
    }
  }
  try {
    ocpp16Engine.changeConfigurationKey("MaxPower.ElectricityPriceGhsPerKwh", rounded.toFixed(2));
  } catch {
  }
  broadcastLiveUpdate("tariff_updated");
  res.json({ success: true, station, stations: STATIONS, tariffPerKwh: rounded });
});
app.put("/api/admin/tariffs/all", requireAdminRole("super_admin", "network_operator"), (req, res) => {
  const nextTariff = Number(req.body?.tariffPerKwh);
  if (!Number.isFinite(nextTariff) || nextTariff <= 0 || nextTariff > 100) {
    res.status(400).json({ error: "Enter a valid tariff in GH\u20B5/kWh (between 0.01 and 100)." });
    return;
  }
  const rounded = Number(nextTariff.toFixed(2));
  const admin = readAdminSession(req);
  saveAllStationsTariff(STATIONS, rounded, admin?.displayName || "Admin");
  for (const ses of ACTIVE_SESSIONS.values()) {
    if (rounded < (ses.tariffPerKwh || 5)) {
      ses.tariffPerKwh = rounded;
      ses.accruedCost = Number(((ses.kwhDelivered || 0) * rounded).toFixed(2));
      persistActiveSession(ses, Array.from(ACTIVE_SESSIONS.values()), true);
    }
  }
  try {
    ocpp16Engine.changeConfigurationKey("MaxPower.ElectricityPriceGhsPerKwh", rounded.toFixed(2));
  } catch {
  }
  broadcastLiveUpdate("tariff_updated");
  res.json({
    success: true,
    tariffPerKwh: rounded,
    stations: STATIONS,
    message: `All stations updated to GH\u20B5 ${rounded.toFixed(2)}/kWh and saved to database.`
  });
});
app.get("/api/admin/customers", requireAdmin, (_req, res) => {
  const customers = getAllUsers().map((u) => {
    const txs = Array.isArray(u.transactions) ? u.transactions : [];
    const chargingTxs = txs.filter((t) => t.type === "CHARGE_SETTLEMENT");
    const paymentTxs = txs.filter((t) => t.type === "TOPUP");
    const totalSpentGhs = chargingTxs.reduce((sum, t) => sum + Number(t.amount || 0), 0);
    const totalTopupsGhs = paymentTxs.reduce((sum, t) => sum + Number(t.amount || 0), 0);
    const totalKwhCharged = chargingTxs.reduce((sum, t) => sum + extractTransactionKwh(t), 0);
    return {
      ...u,
      chargingCount: chargingTxs.length,
      paymentCount: paymentTxs.length,
      totalSpentGhs: Number(totalSpentGhs.toFixed(2)),
      totalTopupsGhs: Number(totalTopupsGhs.toFixed(2)),
      totalKwhCharged: Number(totalKwhCharged.toFixed(2)),
      transactions: txs
    };
  });
  res.json(customers);
});
app.put("/api/admin/customers/:phone/balance", requireAdminRole("super_admin", "network_operator", "finance_manager"), (req, res) => {
  const rawPhone = decodeURIComponent(req.params.phone || "");
  const balance = Number(req.body?.balance);
  if (!Number.isFinite(balance) || balance < 0 || balance > 5e4) {
    return res.status(400).json({ error: "Enter a valid non-negative Ghana Cedi balance." });
  }
  const note = typeof req.body?.note === "string" && req.body.note.trim() ? req.body.note.trim().slice(0, 180) : `Admin set wallet balance to GH\u20B5 ${balance.toFixed(2)}`;
  const updated = setUserWalletBalance(rawPhone, balance, note);
  if (!updated) {
    return res.status(404).json({ error: "Customer account not found." });
  }
  return res.json({
    success: true,
    user: updated,
    message: `Set ${updated.displayName || updated.phoneNumber}'s wallet balance to GH\u20B5 ${balance.toFixed(2)}.`
  });
});
app.post("/api/admin/customers/:phone/credit", requireAdminRole("super_admin", "network_operator", "finance_manager"), (req, res) => {
  const rawPhone = decodeURIComponent(req.params.phone || "");
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 5e4) {
    return res.status(400).json({ error: "Enter a valid Ghana Cedi amount between GH\u20B5 0.01 and GH\u20B5 50,000." });
  }
  const reference = typeof req.body?.reference === "string" && req.body.reference.trim() ? req.body.reference.trim().slice(0, 120) : `ADMIN-CREDIT-${Date.now().toString(36).toUpperCase()}`;
  const note = typeof req.body?.note === "string" && req.body.note.trim() ? req.body.note.trim().slice(0, 180) : `Admin wallet recovery / credit (${reference})`;
  const updated = creditUserWallet(rawPhone, Number(amount.toFixed(2)), note, reference, "MOMO");
  syncActiveSessionsForDriverWallet(updated.phoneNumber, Number(amount.toFixed(2)));
  return res.json({
    success: true,
    user: updated,
    message: `Credited GH\u20B5 ${amount.toFixed(2)} to ${updated.displayName || updated.phoneNumber}.`
  });
});
app.put("/api/admin/customers/:phone/tariff", requireAdminRole("super_admin", "network_operator"), (req, res) => {
  const phone = decodeURIComponent(req.params.phone || "");
  const rawRate = req.body?.customTariffPerKwh;
  const parsed = rawRate === null || rawRate === "" || rawRate === void 0 ? void 0 : Number(rawRate);
  if (parsed !== void 0 && (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100)) {
    res.status(400).json({ error: "Custom tariff must be between 0.01 and 100 GH\u20B5/kWh, or cleared." });
    return;
  }
  const updated = updateUserProfile(phone, {
    customTariffPerKwh: parsed !== void 0 ? Number(parsed.toFixed(2)) : void 0
  });
  if (!updated) {
    res.status(404).json({ error: "Customer account not found." });
    return;
  }
  res.json({ success: true, customer: updated });
});
app.get("/api/support/tickets", (req, res) => {
  const phone = typeof req.query.phoneNumber === "string" ? req.query.phoneNumber.trim() : typeof req.query.phone === "string" ? req.query.phone.trim() : "";
  if (!phone) {
    res.status(400).json({ error: "Registered phone number is required." });
    return;
  }
  const tickets = getDriverTickets(phone);
  res.json({ tickets });
});
app.post("/api/support/tickets", (req, res) => {
  const { phoneNumber, driverName, driverEmail, category, subject, message } = req.body || {};
  const rawPhone = typeof phoneNumber === "string" ? phoneNumber.trim() : "";
  const cleanSubject = typeof subject === "string" ? subject.trim() : "";
  const cleanMessage = typeof message === "string" ? message.trim() : "";
  if (!rawPhone) {
    res.status(400).json({ error: "Please sign in with your phone number to submit a ticket." });
    return;
  }
  if (!cleanSubject || cleanSubject.length < 3) {
    res.status(400).json({ error: "Please enter a short subject for your support ticket." });
    return;
  }
  if (!cleanMessage || cleanMessage.length < 5) {
    res.status(400).json({ error: "Please describe your issue so our team can assist you." });
    return;
  }
  const profile = getUserProfile(rawPhone);
  const ticket = createSupportTicket({
    driverPhone: rawPhone,
    driverName: driverName || profile?.displayName || "Wilpower Driver",
    driverEmail: driverEmail || profile?.email || void 0,
    category,
    subject: cleanSubject,
    message: cleanMessage
  });
  res.status(201).json({ success: true, ticket });
});
app.post("/api/support/tickets/:id/reply", (req, res) => {
  const { phoneNumber, driverName, message } = req.body || {};
  const rawPhone = typeof phoneNumber === "string" ? phoneNumber.trim() : "";
  const cleanMessage = typeof message === "string" ? message.trim() : "";
  if (!rawPhone || !cleanMessage) {
    res.status(400).json({ error: "Phone number and reply message are required." });
    return;
  }
  const updated = addDriverFollowUp(req.params.id, rawPhone, driverName || "", cleanMessage);
  if (!updated) {
    res.status(404).json({ error: "Support ticket not found for this account." });
    return;
  }
  res.json({ success: true, ticket: updated });
});
app.post("/api/support/tickets/:id/read", (req, res) => {
  const rawPhone = typeof req.body?.phoneNumber === "string" ? req.body.phoneNumber.trim() : "";
  if (!rawPhone) {
    res.status(400).json({ error: "Phone number is required." });
    return;
  }
  const updated = markDriverReadTicket(req.params.id, rawPhone);
  if (!updated) {
    res.status(404).json({ error: "Support ticket not found." });
    return;
  }
  res.json({ success: true, ticket: updated });
});
app.get("/api/admin/support/tickets", requireAdmin, (_req, res) => {
  const tickets = getAllSupportTickets();
  res.json({
    tickets,
    summary: {
      total: tickets.length,
      open: tickets.filter((t) => t.status === "open").length,
      answered: tickets.filter((t) => t.status === "answered").length,
      resolved: tickets.filter((t) => t.status === "resolved").length,
      unread: tickets.filter((t) => t.hasUnreadDriverReply).length
    }
  });
});
app.post("/api/admin/support/tickets/:id/reply", requireAdmin, (req, res) => {
  const admin = req.admin;
  const cleanMessage = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  const nextStatus = req.body?.status === "resolved" ? "resolved" : "answered";
  if (!cleanMessage) {
    res.status(400).json({ error: "Reply message cannot be empty." });
    return;
  }
  const updated = addAdminReply(
    req.params.id,
    admin?.displayName || "Wilpower Support",
    cleanMessage,
    nextStatus
  );
  if (!updated) {
    res.status(404).json({ error: "Support ticket not found." });
    return;
  }
  res.json({ success: true, ticket: updated });
});
app.patch("/api/admin/support/tickets/:id/status", requireAdmin, (req, res) => {
  const status = req.body?.status;
  if (!["open", "answered", "resolved"].includes(status)) {
    res.status(400).json({ error: "Status must be open, answered, or resolved." });
    return;
  }
  const updated = updateTicketStatus(req.params.id, status);
  if (!updated) {
    res.status(404).json({ error: "Support ticket not found." });
    return;
  }
  res.json({ success: true, ticket: updated });
});
app.get("/api/admin/ocpp/logs", requireAdmin, (_req, res) => {
  const persisted = getPersistentOcppEvents(150);
  res.json(persisted.length > 0 ? persisted : OCPP_LOGS);
});
app.post("/api/admin/ocpp/command", requireAdmin, async (req, res) => {
  try {
    const { chargeBoxId = "CL-KSI-001", action, payload = {} } = req.body || {};
    if (!action) {
      res.status(400).json({ error: "OCPP 1.6 action is required" });
      return;
    }
    const result = await ocpp16Engine.dispatchCentralSystemCommand(
      chargeBoxId,
      action,
      payload
    );
    res.json({
      success: true,
      ...result,
      stations: STATIONS,
      activeSession: ACTIVE_SESSION
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.get("/api/live/stream", (req, res) => {
  req.socket?.setTimeout?.(0);
  res.setTimeout?.(0);
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
  const client = { res };
  SSE_CLIENTS.add(client);
  res.write(`event: connected
data: ${JSON.stringify({ ok: true, ts: Date.now() })}

`);
  const keepAlive = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch {
      clearInterval(keepAlive);
      SSE_CLIENTS.delete(client);
    }
  }, 15e3);
  req.on("close", () => {
    clearInterval(keepAlive);
    SSE_CLIENTS.delete(client);
  });
});
app.get("/api/stations", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const { lat, lng, type } = req.query;
  let results = [...STATIONS];
  if (type) {
    results = results.filter(
      (s) => s.connectors.some((c) => c.type.toLowerCase() === type.toLowerCase())
    );
  }
  if (lat && lng) {
    const uLat = parseFloat(lat);
    const uLng = parseFloat(lng);
    results = results.map((st) => {
      const R = 6371;
      const dLat = (st.latitude - uLat) * Math.PI / 180;
      const dLng = (st.longitude - uLng) * Math.PI / 180;
      const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(uLat * Math.PI / 180) * Math.cos(st.latitude * Math.PI / 180) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      return {
        ...st,
        distanceKm: Math.round(R * c * 10) / 10
      };
    });
    results.sort((a, b) => (a.distanceKm || 0) - (b.distanceKm || 0));
  }
  const rawCallerPhone = typeof req.query.phoneNumber === "string" ? req.query.phoneNumber.trim() : typeof req.query.phone === "string" ? req.query.phone.trim() : "";
  const callerNorm = rawCallerPhone ? normalizeGhanaPhoneNumber(rawCallerPhone) : "";
  const isAdminCaller = Boolean(readAdminSession(req));
  const normalizeStationAvailability = (st) => {
    if (st.isOnline) {
      return {
        ...st,
        connectors: st.connectors.map((c) => {
          const ses = ACTIVE_SESSIONS.get(sessionMapKey(st.stationId, c.connectorId));
          if (!ses) return c;
          const ownerNorm = ses.driverPhone ? normalizeGhanaPhoneNumber(ses.driverPhone) : "";
          const isOwner = isAdminCaller || Boolean(callerNorm && ownerNorm && callerNorm === ownerNorm);
          const etaMins = ses.remainingMinutes || computeSessionEtaMinutes(ses) || null;
          return {
            ...c,
            status: "Charging",
            currentPowerKw: ses.currentPowerKw || c.currentPowerKw || 0,
            activeInfo: {
              isOwner,
              estimatedMinutesRemaining: etaMins,
              currentSocPercent: Math.round(ses.currentSocPercent || 0)
            }
          };
        })
      };
    }
    return {
      ...st,
      connectors: st.connectors.map((c) => ({
        ...c,
        status: "Unavailable",
        currentPowerKw: 0
      }))
    };
  };
  res.json(results.map(normalizeStationAvailability));
});
app.get("/api/stations/:id", (req, res) => {
  const station = STATIONS.find(
    (s) => s.id === req.params.id || s.stationId === req.params.id || s.pileNumber === req.params.id
  );
  if (!station) {
    res.status(404).json({ error: "Station not found" });
    return;
  }
  res.json(
    station.isOnline ? station : {
      ...station,
      connectors: station.connectors.map((c) => ({
        ...c,
        status: "Unavailable",
        currentPowerKw: 0
      }))
    }
  );
});
app.post("/api/stations", requireAdminRole("network_operator"), (req, res) => {
  const { name, stationId, operator, address, latitude, longitude, connectors, amenities } = req.body;
  if (!name || !latitude || !longitude) {
    res.status(400).json({ error: "Name, latitude, and longitude are required." });
    return;
  }
  const newId = `st-${Date.now()}`;
  const generatedStationId = stationId || `EV-ST-${Math.floor(100 + Math.random() * 900)}`;
  const formattedConnectors = connectors && connectors.length > 0 ? connectors.map((c, index) => ({
    id: Date.now() + index,
    connectorId: c.connectorId || index + 1,
    label: c.label || `Outlet ${index === 0 ? "A" : "B"}`,
    type: c.type || "GB/T",
    maxPowerKw: Number(c.maxPowerKw) || 160,
    currentPowerKw: 0,
    status: c.status || "Available",
    errorCode: "NoError",
    tariffPerKwh: Number(c.tariffPerKwh) || getStationTariffsSnapshot().defaultTariffPerKwh || 5,
    tariffGhsPerKwh: Number(c.tariffPerKwh) || getStationTariffsSnapshot().defaultTariffPerKwh || 5,
    tariffCurrency: c.tariffCurrency || "GHS"
  })) : [
    {
      id: Date.now(),
      connectorId: 1,
      label: "Outlet A",
      type: "GB/T",
      maxPowerKw: 160,
      currentPowerKw: 0,
      status: "Available",
      errorCode: "NoError",
      tariffPerKwh: 5,
      tariffGhsPerKwh: 5,
      tariffCurrency: "GHS"
    },
    {
      id: Date.now() + 1,
      connectorId: 2,
      label: "Outlet B",
      type: "GB/T",
      maxPowerKw: 160,
      currentPowerKw: 0,
      status: "Available",
      errorCode: "NoError",
      tariffPerKwh: 5,
      tariffGhsPerKwh: 5,
      tariffCurrency: "GHS"
    }
  ];
  const newStation = {
    id: newId,
    stationId: generatedStationId,
    chargeBoxId: generatedStationId,
    name,
    operator: operator || "ChargeLink GH Network",
    address: address || "Main Highway Plaza",
    latitude: parseFloat(latitude),
    longitude: parseFloat(longitude),
    isOnline: true,
    ocppVersion: "1.6J",
    lastHeartbeat: (/* @__PURE__ */ new Date()).toISOString(),
    rating: 5,
    amenities: amenities && amenities.length > 0 ? amenities : ["Restrooms", "24/7 Security", "Convenience Store"],
    connectors: formattedConnectors
  };
  STATIONS.unshift(newStation);
  res.status(201).json({ success: true, station: newStation });
});
app.put("/api/stations/:id", requireAdminRole("network_operator"), (req, res) => {
  const index = STATIONS.findIndex((s) => s.id === req.params.id || s.stationId === req.params.id);
  if (index === -1) {
    res.status(404).json({ error: "Station not found" });
    return;
  }
  const existing = STATIONS[index];
  const { name, operator, address, latitude, longitude, isOnline, amenities, connectors } = req.body;
  STATIONS[index] = {
    ...existing,
    name: name ?? existing.name,
    operator: operator ?? existing.operator,
    address: address ?? existing.address,
    latitude: latitude ? parseFloat(latitude) : existing.latitude,
    longitude: longitude ? parseFloat(longitude) : existing.longitude,
    isOnline: isOnline !== void 0 ? Boolean(isOnline) : existing.isOnline,
    amenities: amenities ?? existing.amenities,
    connectors: connectors ?? existing.connectors
  };
  res.json({ success: true, station: STATIONS[index] });
});
app.delete("/api/stations/:id", requireAdminRole("network_operator"), (req, res) => {
  const index = STATIONS.findIndex((s) => s.id === req.params.id || s.stationId === req.params.id);
  if (index === -1) {
    res.status(404).json({ error: "Station not found" });
    return;
  }
  const deleted = STATIONS.splice(index, 1)[0];
  res.json({ success: true, deletedStationId: deleted.id });
});
app.get("/api/wallet", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const phone = req.query.phoneNumber || req.query.phone;
  const wallet = getUserWallet(phone);
  res.json(wallet);
});
app.post("/api/wallet/topup", (req, res) => {
  const { amount, provider = "MOMO", phone } = req.body;
  const targetPhone = typeof phone === "string" ? phone.trim() : "";
  if (!targetPhone) {
    res.status(400).json({ error: "Registered phone number is required" });
    return;
  }
  const numAmount = parseFloat(amount);
  if (isNaN(numAmount) || numAmount <= 0) {
    res.status(400).json({ error: "Invalid top-up amount" });
    return;
  }
  const prov = provider.toUpperCase() === "CARD" ? "CARD" : "MOMO";
  const ref = `TOPUP-GH-${Math.floor(1e5 + Math.random() * 9e5)}`;
  const desc = `${provider || "MTN MoMo"} Top-up (${targetPhone})`;
  creditUserWallet(targetPhone, numAmount, desc, ref, prov);
  syncActiveSessionsForDriverWallet(targetPhone, numAmount);
  const updatedWallet = getUserWallet(targetPhone);
  res.json({
    success: true,
    wallet: updatedWallet,
    transaction: updatedWallet.transactions[0]
  });
});
app.post("/api/wallet/momo-initiate", async (req, res) => {
  try {
    const { amount, provider = "MTN", phone } = req.body;
    const targetPhone = typeof phone === "string" ? phone.trim() : "";
    if (!targetPhone) {
      res.status(400).json({ error: "Registered phone number is required" });
      return;
    }
    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      res.status(400).json({ error: "Invalid payment amount" });
      return;
    }
    const result = await initiateMomoPayment({
      amount: numAmount,
      provider,
      phoneNumber: targetPhone
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});
app.post("/api/wallet/momo-confirm", (req, res) => {
  try {
    const { transactionId, amount, provider = "MTN", phone, pin } = req.body;
    const targetPhone = typeof phone === "string" ? phone.trim() : "";
    if (!targetPhone) {
      res.status(400).json({ error: "Registered phone number is required" });
      return;
    }
    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      res.status(400).json({ error: "Invalid payment amount" });
      return;
    }
    const result = confirmMomoPayment({
      transactionId,
      amount: numAmount,
      provider,
      phoneNumber: targetPhone,
      pin
    });
    syncActiveSessionsForDriverWallet(targetPhone, numAmount);
    const updatedWallet = getUserWallet(targetPhone);
    res.json({
      ...result,
      wallet: updatedWallet
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});
app.post("/api/wallet/paystack-initialize", async (req, res) => {
  try {
    const { amount, phone, paymentPhone, accountPhone, email, displayName, channels } = req.body || {};
    const targetPhone = typeof phone === "string" ? phone.trim() : "";
    if (!targetPhone) {
      res.status(400).json({ error: "Registered phone number is required" });
      return;
    }
    const numAmount = parseFloat(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      res.status(400).json({ success: false, error: "Invalid payment amount." });
      return;
    }
    const configuredBaseUrl = (process.env.APP_URL || "").replace(/\/$/, "");
    const requestOrigin = `${req.protocol}://${req.get("host")}`.replace(/\/$/, "");
    const callbackUrl = process.env.PAYSTACK_CALLBACK_URL || `${configuredBaseUrl || requestOrigin}/payments/paystack/callback`;
    const checkout = await initializePaystackTransaction({
      amount: numAmount,
      phoneNumber: typeof paymentPhone === "string" && paymentPhone.trim() || targetPhone,
      accountPhoneNumber: typeof accountPhone === "string" && accountPhone.trim() || targetPhone,
      email,
      displayName,
      callbackUrl,
      channels
    });
    res.json({ success: true, ...checkout, authorization_url: checkout.authorization_url, authorizationUrl: checkout.authorization_url });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message || "Could not initialize Paystack payment." });
  }
});
app.get("/api/wallet/paystack-verify", async (req, res) => {
  try {
    const reference = String(req.query.reference || "").trim();
    if (!reference) {
      res.status(400).json({ success: false, error: "Missing Paystack transaction reference." });
      return;
    }
    const transaction = await verifyPaystackTransaction(reference);
    const settled = settlePaystackTransaction(transaction);
    const ext = settled.user ? syncActiveSessionsForDriverWallet(settled.user.phoneNumber, settled.amount) : { extended: false, addedGhs: 0, session: null };
    res.json({
      ...settled,
      wallet: settled.user ? getUserWallet(settled.user.phoneNumber) : settled.wallet,
      extendedActiveSession: ext.extended,
      extendedAmountGhs: ext.addedGhs,
      activeSession: ext.session
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message || "Could not verify Paystack payment." });
  }
});
app.post("/api/paystack/webhook", (req, res) => {
  const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
  const signature = String(req.headers["x-paystack-signature"] || "");
  if (!isPaystackSignatureValid(rawBody, signature)) {
    res.status(401).json({ success: false, error: "Invalid Paystack signature." });
    return;
  }
  try {
    const event = req.body || {};
    if (event.event === "charge.success" && event.data) {
      const settled = settlePaystackTransaction(event.data);
      if (settled.user) {
        syncActiveSessionsForDriverWallet(settled.user.phoneNumber, settled.amount);
      }
    }
    res.status(200).json({ received: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message || "Paystack webhook processing failed." });
  }
});
app.post("/api/momo/webhook", (req, res) => {
  try {
    const result = handleMomoWebhook(req.body);
    if (req.body?.phoneNumber || req.body?.phone) {
      syncActiveSessionsForDriverWallet(String(req.body.phoneNumber || req.body.phone), Number(req.body?.amount || 0) || void 0);
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});
app.get("/api/fleet", (_req, res) => {
  res.json(FLEET_ACCOUNT);
});
app.get("/api/session/active", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const isAdminCaller = Boolean(readAdminSession(req));
  const phone = typeof req.query.phoneNumber === "string" ? req.query.phoneNumber.trim() : typeof req.query.phone === "string" ? req.query.phone.trim() : "";
  let driverSession = null;
  const onlineAll = getLiveOnlineActiveSessions();
  if (phone) {
    const norm = normalizeGhanaPhoneNumber(phone);
    driverSession = onlineAll.find((ses) => ses.driverPhone && normalizeGhanaPhoneNumber(ses.driverPhone) === norm) || null;
  } else if (isAdminCaller) {
    driverSession = onlineAll[0] || null;
  }
  res.json({
    session: driverSession,
    sessions: isAdminCaller ? onlineAll : driverSession ? [driverSession] : []
  });
});
app.get("/api/ocpp/status", (req, res) => {
  res.json(ocpp16Engine.getStatusSnapshot(req.get("host"), typeof req.query.chargeBoxId === "string" ? req.query.chargeBoxId : void 0));
});
app.get("/api/ocpp/config", (req, res) => {
  const keysParam = req.query.key ? String(req.query.key).split(",") : void 0;
  res.json(ocpp16Engine.getConfigurationKeys(keysParam));
});
app.post("/api/ocpp/config", (req, res) => {
  const { key, value, chargeBoxId = "CL-KSI-001" } = req.body || {};
  if (!key || value === void 0) {
    res.status(400).json({ error: "Configuration key and value are required" });
    return;
  }
  const status = ocpp16Engine.changeConfigurationKey(String(key), String(value));
  OCPP_LOGS.unshift({
    id: `cfg-${Date.now()}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    chargeBoxId,
    direction: "OUTGOING",
    action: "ChangeConfiguration",
    messageTypeId: 2,
    uniqueId: `cfg-${Date.now()}`,
    payload: { key, value, status }
  });
  res.json({
    success: status === "Accepted",
    status,
    configurationKeys: ocpp16Engine.getConfigurationKeys().configurationKey
  });
});
app.post("/api/ocpp/frame", (req, res) => {
  const {
    chargeBoxId = "CL-KSI-001",
    action,
    payload = {},
    uniqueId = `cp-${Date.now()}`,
    frame
  } = req.body || {};
  let resolvedAction = action;
  let resolvedPayload = payload;
  let resolvedUniqueId = uniqueId;
  if (Array.isArray(frame) && frame.length >= 3 && Number(frame[0]) === 2) {
    resolvedUniqueId = String(frame[1]);
    resolvedAction = String(frame[2]);
    resolvedPayload = frame[3] || {};
  }
  if (!resolvedAction) {
    res.status(400).json({ error: "OCPP 1.6 action or [2, id, action, payload] frame is required" });
    return;
  }
  const callResult = ocpp16Engine.handleChargePointCall(
    chargeBoxId,
    resolvedAction,
    resolvedPayload,
    resolvedUniqueId
  );
  res.json({
    success: true,
    chargeBoxId: ocpp16Engine.normalizeChargeBoxId(chargeBoxId),
    requestFrame: [2, resolvedUniqueId, resolvedAction, resolvedPayload],
    responseFrame: callResult,
    activeSession: ACTIVE_SESSION,
    station: ocpp16Engine.findStation(chargeBoxId)
  });
});
app.post("/api/ocpp/command", async (req, res) => {
  try {
    const { chargeBoxId = "CL-KSI-001", action, payload = {} } = req.body || {};
    if (!action) {
      res.status(400).json({ error: "OCPP 1.6 action is required" });
      return;
    }
    const result = await ocpp16Engine.dispatchCentralSystemCommand(
      chargeBoxId,
      action,
      payload
    );
    res.json({
      success: true,
      ...result,
      activeSession: ACTIVE_SESSION,
      station: ocpp16Engine.findStation(chargeBoxId)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.post("/api/ocpp/reserve", async (req, res) => {
  try {
    const {
      stationId = "CL-KSI-001",
      connectorId = 1,
      idTag = "VID-GH-8842-A",
      durationMinutes = 30
    } = req.body || {};
    const expiryDate = new Date(Date.now() + Number(durationMinutes) * 60 * 1e3).toISOString();
    const result = await ocpp16Engine.dispatchCentralSystemCommand(stationId, "ReserveNow", {
      connectorId: Number(connectorId),
      idTag,
      expiryDate
    });
    res.json({
      success: result.responsePayload.status === "Accepted",
      ...result.responsePayload,
      reservations: ocpp16Engine.getReservations(),
      station: ocpp16Engine.findStation(stationId)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.post("/api/ocpp/cancel-reservation", async (req, res) => {
  try {
    const { stationId = "CL-KSI-001", reservationId } = req.body || {};
    const result = await ocpp16Engine.dispatchCentralSystemCommand(
      stationId,
      "CancelReservation",
      { reservationId: Number(reservationId) }
    );
    res.json({
      success: result.responsePayload.status === "Accepted",
      ...result.responsePayload,
      reservations: ocpp16Engine.getReservations(),
      station: ocpp16Engine.findStation(stationId)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.post("/api/ocpp/unlock", async (req, res) => {
  try {
    const { stationId = "CL-KSI-001", connectorId = 1 } = req.body || {};
    const result = await ocpp16Engine.dispatchCentralSystemCommand(stationId, "UnlockConnector", {
      connectorId: Number(connectorId)
    });
    res.json({
      success: result.responsePayload.status === "Unlocked",
      ...result.responsePayload,
      station: ocpp16Engine.findStation(stationId),
      activeSession: ACTIVE_SESSION
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.post(["/api/ocpp/remote-start", "/api/charge/start"], async (req, res) => {
  const {
    stationId,
    connectorId,
    targetKwh: rawTargetKwh,
    targetAmountGhs: rawTargetAmountGhs,
    isFleet,
    vin,
    preauthHoldAmount,
    phoneNumber,
    idTag
  } = req.body || {};
  const driverPhone = typeof phoneNumber === "string" ? phoneNumber.trim() : "";
  const station = STATIONS.find(
    (st) => st.stationId === stationId || st.id === stationId || st.pileNumber === stationId
  ) || STATIONS[0];
  if (!station) {
    res.status(404).json({ error: "Station not found" });
    return;
  }
  if (!station.isOnline) {
    res.status(409).json({
      error: `${station.name} is currently offline and unavailable for charging.`
    });
    return;
  }
  const startableStatuses = /* @__PURE__ */ new Set(["Available", "Preparing", "Reserved"]);
  const connector = station.connectors.find((c) => c.connectorId === Number(connectorId) || c.id === Number(connectorId)) || station.connectors.find((c) => startableStatuses.has(c.status)) || station.connectors[0];
  if (!connector) {
    res.status(404).json({ error: "Outlet not found" });
    return;
  }
  const existingOnConnector = ACTIVE_SESSIONS.get(sessionMapKey(station.stationId, connector.connectorId));
  if (existingOnConnector) {
    res.status(409).json({
      error: `${connector.label || `Outlet ${connector.connectorId}`} on ${station.name} is already in use.`
    });
    return;
  }
  if (!startableStatuses.has(connector.status)) {
    res.status(400).json({
      error: `${connector.label || `Outlet ${connector.connectorId}`} is currently ${connector.status}.`
    });
    return;
  }
  const userProfile = driverPhone ? getUserProfile(driverPhone) : void 0;
  const effectiveTariff = Number(
    (userProfile?.customTariffPerKwh && userProfile.customTariffPerKwh > 0 ? Math.min(userProfile.customTariffPerKwh, connector.tariffPerKwh || 5) : connector.tariffPerKwh || 5).toFixed(2)
  );
  let targetKwh;
  let targetCostGhs = 0;
  let effectiveHoldAmount = 0;
  if (!isFleet) {
    const preWallet = getUserWallet(driverPhone);
    const parsedKwh = Number(rawTargetKwh);
    const parsedAmount = Number(rawTargetAmountGhs);
    if (Number.isFinite(parsedKwh) && parsedKwh > 0) {
      targetKwh = Number(Math.min(250, Math.max(0.5, parsedKwh)).toFixed(2));
      targetCostGhs = Number((targetKwh * effectiveTariff).toFixed(2));
      effectiveHoldAmount = targetCostGhs;
    } else if (Number.isFinite(parsedAmount) && parsedAmount > 0) {
      targetCostGhs = Number(Math.max(2.5, parsedAmount).toFixed(2));
      targetKwh = Number((targetCostGhs / effectiveTariff).toFixed(2));
      effectiveHoldAmount = targetCostGhs;
    } else {
      const minStart = 5;
      if (preWallet.availableBalance < minStart) {
        res.status(402).json({
          error: `Minimum GH\u20B5 ${minStart.toFixed(2)} wallet balance required to start charging. Available: GH\u20B5 ${preWallet.availableBalance.toFixed(2)}.`,
          required: minStart,
          available: preWallet.availableBalance,
          shortfall: Number(Math.max(0, minStart - preWallet.availableBalance).toFixed(2)),
          message: `Please top up at least GH\u20B5 ${minStart.toFixed(2)} via Mobile Money or Card to start charging.`
        });
        return;
      }
      effectiveHoldAmount = Number(preWallet.availableBalance.toFixed(2));
      targetCostGhs = 0;
      targetKwh = void 0;
    }
    if (preWallet.availableBalance < effectiveHoldAmount) {
      const shortfall = Number((effectiveHoldAmount - preWallet.availableBalance).toFixed(2));
      res.status(402).json({
        error: `You selected ${targetKwh?.toFixed(2)} kWh (GH\u20B5 ${effectiveHoldAmount.toFixed(2)}), but your wallet balance is GH\u20B5 ${preWallet.availableBalance.toFixed(2)}. Top up GH\u20B5 ${shortfall.toFixed(2)} to start.`,
        required: effectiveHoldAmount,
        available: preWallet.availableBalance,
        shortfall,
        message: `Top up GH\u20B5 ${shortfall.toFixed(2)} to charge ${targetKwh?.toFixed(2)} kWh.`
      });
      return;
    }
    const holdRes = holdUserEscrow(
      driverPhone,
      effectiveHoldAmount,
      targetKwh && targetKwh > 0 ? `${station.name} (${targetKwh.toFixed(2)} kWh target)` : `${station.name} (Pay-as-you-go)`
    );
    if (!holdRes.success) {
      res.status(402).json({
        error: holdRes.error || "Insufficient wallet balance for this charging amount.",
        required: effectiveHoldAmount,
        available: holdRes.availableBalance,
        shortfall: Number(Math.max(0, effectiveHoldAmount - holdRes.availableBalance).toFixed(2)),
        message: "Please top up your wallet before starting."
      });
      return;
    }
  } else if (Number.isFinite(Number(rawTargetKwh)) && Number(rawTargetKwh) > 0) {
    targetKwh = Number(Math.min(250, Math.max(0.5, Number(rawTargetKwh))).toFixed(2));
    targetCostGhs = Number((targetKwh * effectiveTariff).toFixed(2));
  }
  const transactionId = ocpp16Engine.allocateTransactionId();
  const resolvedIdTag = isFleet ? sanitizeOcppIdTag("", `FLEET${vin || "01"}`) : sanitizeOcppIdTag(driverPhone, idTag);
  const hasRealSocket = ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === station.stationId);
  const currentWallet = getUserWallet(driverPhone);
  const meterStartWh = hasRealSocket ? 0 : 142500;
  const newSession = {
    sessionId: `ses-${Date.now()}`,
    transactionId,
    stationId: station.stationId,
    stationName: station.name,
    chargeBoxId: station.stationId,
    connectorId: connector.connectorId,
    connectorLabel: connector.label || (connector.connectorId === 1 ? "Outlet A" : "Outlet B"),
    connectorType: connector.type,
    idTag: resolvedIdTag,
    userId: driverPhone,
    driverPhone,
    isFleetSession: !!isFleet,
    isRealHardware: hasRealSocket,
    fleetVin: vin || (isFleet ? FLEET_ACCOUNT.vehicles[0].vin : void 0),
    startTime: Date.now(),
    elapsedSeconds: 0,
    remainingMinutes: targetKwh && connector.maxPowerKw > 0 ? Math.max(1, Math.round(targetKwh / Math.min(connector.maxPowerKw, 60) * 60)) : 20,
    currentSocPercent: hasRealSocket ? 0 : isFleet ? 32 : 28,
    targetSocPercent: userProfile?.targetChargeLimit || 85,
    currentPowerKw: hasRealSocket ? 0 : Math.min(connector.maxPowerKw, 120),
    voltageV: hasRealSocket ? 0 : 400.2,
    currentA: hasRealSocket ? 0 : +(Math.min(connector.maxPowerKw, 120) * 1e3 / 400.2).toFixed(1),
    kwhDelivered: 0,
    meterStartWh,
    meterStopWh: meterStartWh,
    temperatureC: 34.5,
    accruedCost: 0,
    tariffPerKwh: effectiveTariff,
    cardBalanceGhs: Number((currentWallet.availableBalance + currentWallet.heldBalance).toFixed(2)),
    currency: "GHS",
    preauthHoldAmount: isFleet ? 0 : effectiveHoldAmount,
    targetKwh,
    targetCostGhs,
    autoStopTriggered: false,
    status: "Charging",
    meterValuesLog: [
      {
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        soc: hasRealSocket ? 0 : isFleet ? 32 : 28,
        powerKw: hasRealSocket ? 0 : Math.min(connector.maxPowerKw, 120),
        kwhTotal: 0
      }
    ]
  };
  putActiveSession(newSession);
  let deliveredViaWebSocket = false;
  if (hasRealSocket) {
    try {
      const wsCmd = await ocpp16Engine.dispatchCentralSystemCommand(
        station.stationId,
        "RemoteStartTransaction",
        {
          connectorId: connector.connectorId,
          idTag: resolvedIdTag
        }
      );
      deliveredViaWebSocket = wsCmd.deliveredViaWebSocket;
      const accepted = wsCmd.deliveredViaWebSocket && wsCmd.responsePayload?.status === "Accepted";
      if (!accepted) {
        deleteActiveSession(newSession);
        if (!isFleet && effectiveHoldAmount > 0) {
          settleAndReleaseEscrow(driverPhone, 0, effectiveHoldAmount, {
            sessionId: `rejected-${Date.now()}`,
            kwhDelivered: 0,
            stationName: station.name
          });
        }
        res.status(409).json({
          error: wsCmd.responsePayload?.status === "Rejected" ? `The charger did not start on ${connector.label || `Outlet ${connector.connectorId}`}. Make sure the charging cable is firmly plugged into your car and try again.` : `The charger at ${station.name} did not respond in time. Please check the cable connection and try again.`,
          wallet: getUserWallet(driverPhone)
        });
        return;
      }
    } catch (err) {
      console.warn("[OCPP RemoteStart] WebSocket dispatch error:", err?.message || err);
      deleteActiveSession(newSession);
      if (!isFleet && effectiveHoldAmount > 0) {
        settleAndReleaseEscrow(driverPhone, 0, effectiveHoldAmount, {
          sessionId: `err-${Date.now()}`,
          kwhDelivered: 0,
          stationName: station.name
        });
      }
      res.status(502).json({
        error: "Could not communicate with the charger right now. Your wallet hold has been returned.",
        wallet: getUserWallet(driverPhone)
      });
      return;
    }
  } else {
    OCPP_LOGS.unshift({
      id: `ocpp-start-${Date.now()}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      chargeBoxId: station.stationId,
      direction: "OUTGOING",
      action: "RemoteStartTransaction",
      messageTypeId: 2,
      uniqueId: `rst-${transactionId}`,
      payload: { connectorId: connector.connectorId, idTag: resolvedIdTag }
    });
  }
  connector.status = "Charging";
  connector.errorCode = "NoError";
  connector.reservedByIdTag = void 0;
  connector.reservationId = void 0;
  connector.reservationExpiryDate = void 0;
  res.json({
    success: true,
    deliveredViaWebSocket,
    message: targetKwh ? `Charging started on ${newSession.connectorLabel || "Outlet"} (target ${targetKwh} kWh \xB7 GH\u20B5 ${targetCostGhs.toFixed(2)}).` : `Charging started on ${newSession.connectorLabel || "Outlet"}. Pay-as-you-go active (wallet GH\u20B5 ${effectiveHoldAmount.toFixed(2)}).`,
    session: newSession,
    wallet: getUserWallet(driverPhone)
  });
});
app.post(["/api/ocpp/remote-stop", "/api/charge/stop"], async (req, res) => {
  const stopReason = req.body?.reason || "Remote";
  const reqSessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId.trim() : "";
  const reqStationId = typeof req.body?.stationId === "string" ? req.body.stationId.trim() : "";
  const reqConnectorId = req.body?.connectorId !== void 0 ? Number(req.body.connectorId) : void 0;
  const reqPhone = typeof req.body?.phoneNumber === "string" ? req.body.phoneNumber.trim() : "";
  const isAdminCaller = Boolean(readAdminSession(req));
  const callerNorm = reqPhone ? normalizeGhanaPhoneNumber(reqPhone) : "";
  const allOpen = Array.from(ACTIVE_SESSIONS.values());
  let activeMatch = null;
  if (reqSessionId) {
    activeMatch = allOpen.find((ses) => ses.sessionId === reqSessionId) || null;
  } else if (reqStationId && reqConnectorId !== void 0) {
    const resolvedBox = STATIONS.find(
      (st) => st.stationId === reqStationId || st.id === reqStationId || st.pileNumber === reqStationId
    )?.stationId || reqStationId;
    activeMatch = ACTIVE_SESSIONS.get(sessionMapKey(resolvedBox, reqConnectorId)) || null;
  } else if (callerNorm) {
    activeMatch = allOpen.find((ses) => ses.driverPhone && normalizeGhanaPhoneNumber(ses.driverPhone) === callerNorm) || null;
  }
  if (activeMatch && !isAdminCaller) {
    const ownerNorm = activeMatch.driverPhone ? normalizeGhanaPhoneNumber(activeMatch.driverPhone) : "";
    if (!ownerNorm || !callerNorm || ownerNorm !== callerNorm) {
      res.status(403).json({
        error: "Only the driver who started this charging session or an administrator can stop it."
      });
      return;
    }
  }
  if (!activeMatch) {
    if (!isAdminCaller) {
      res.status(403).json({
        error: "Only the driver who started this charging session or an administrator can stop it."
      });
      return;
    }
    if (reqStationId) {
      const targetStation = STATIONS.find(
        (st) => st.stationId === reqStationId || st.id === reqStationId || st.pileNumber === reqStationId
      );
      if (targetStation) {
        const hasSocket = ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === targetStation.stationId);
        let deliveredViaWebSocket2 = false;
        const txId = ocpp16Engine.getLastTransactionId(targetStation.stationId, reqConnectorId) || 1;
        if (hasSocket) {
          try {
            const cmd = await ocpp16Engine.dispatchCentralSystemCommand(
              targetStation.stationId,
              "RemoteStopTransaction",
              { transactionId: txId }
            );
            deliveredViaWebSocket2 = cmd.deliveredViaWebSocket;
          } catch {
          }
        }
        if (!deliveredViaWebSocket2) {
          ocpp16Engine.queueRemoteStop(targetStation.stationId, txId);
        }
        const conn = targetStation.connectors.find((c) => c.connectorId === reqConnectorId);
        if (conn) {
          conn.status = "Available";
          conn.currentPowerKw = 0;
        }
        res.json({
          success: true,
          deliveredViaWebSocket: deliveredViaWebSocket2,
          queuedForReconnect: !deliveredViaWebSocket2,
          message: deliveredViaWebSocket2 ? "Stop command sent to the charger." : "Stop command queued. The charger will stop immediately on reconnect.",
          wallet: getUserWallet(reqPhone)
        });
        return;
      }
    }
    res.status(400).json({ error: "No active session to stop" });
    return;
  }
  let deliveredViaWebSocket = false;
  const station = STATIONS.find((st) => st.stationId === activeMatch.stationId);
  const hasRealSocket = Boolean(
    station && ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === station.stationId)
  );
  const stopTxId = (station ? ocpp16Engine.getLastTransactionId(station.stationId, activeMatch.connectorId) : void 0) || activeMatch.transactionId;
  let stopAccepted = false;
  if (hasRealSocket && station) {
    const stopRes = await sendVerifiedRemoteStop(
      station.stationId,
      activeMatch.connectorId,
      activeMatch.transactionId
    );
    deliveredViaWebSocket = stopRes.deliveredViaWebSocket;
    stopAccepted = stopRes.accepted;
    if (!stopAccepted && stopRes.usedTxId > 0) {
      ocpp16Engine.queueRemoteStop(station.stationId, stopRes.usedTxId);
    }
  } else if (station && activeMatch.isRealHardware && stopTxId && stopTxId > 0) {
    ocpp16Engine.queueRemoteStop(station.stationId, stopTxId);
  }
  const settled = finalizeAndSettleSession(activeMatch, stopReason);
  const driverPhone = reqPhone || settled.session.driverPhone || "";
  const currentWallet = getUserWallet(driverPhone);
  res.json({
    success: true,
    deliveredViaWebSocket,
    actualCost: settled.actualCost,
    refundedAmount: settled.refundedAmount,
    message: settled.refundedAmount > 0 ? `Charging stopped. Charged GH\u20B5 ${settled.actualCost.toFixed(2)} (${settled.session.kwhDelivered.toFixed(2)} kWh) and returned GH\u20B5 ${settled.refundedAmount.toFixed(2)} to your wallet.` : `Charging stopped. Total charged: GH\u20B5 ${settled.actualCost.toFixed(2)} (${settled.session.kwhDelivered.toFixed(2)} kWh).`,
    completedSession: settled.session,
    wallet: currentWallet
  });
});
app.get("/api/ocpp/logs", (_req, res) => {
  res.json(OCPP_LOGS);
});
app.post("/api/ocpp/inject-event", (req, res) => {
  const { action, payload, direction = "INCOMING", chargeBoxId = "CL-KSI-001" } = req.body || {};
  if (direction === "INCOMING" && action) {
    const reply = ocpp16Engine.handleChargePointCall(
      chargeBoxId,
      action,
      payload || {}
    );
    res.json({
      success: true,
      message: OCPP_LOGS[0],
      responseFrame: reply,
      station: ocpp16Engine.findStation(chargeBoxId),
      activeSession: ACTIVE_SESSION
    });
    return;
  }
  const msg = {
    id: `sim-${Date.now()}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    chargeBoxId,
    direction,
    action,
    payload: payload || {}
  };
  OCPP_LOGS.unshift(msg);
  if (action === "StatusNotification" && payload?.connectorId) {
    const connId = Number(payload.connectorId);
    STATIONS.forEach((s) => {
      s.connectors.forEach((c) => {
        if (c.connectorId === connId && payload.status) {
          c.status = payload.status;
          if (payload.errorCode) c.errorCode = payload.errorCode;
        }
      });
    });
  }
  res.json({ success: true, message: msg });
});
app.get("/api/simulator/status", (_req, res) => {
  res.json({
    simulationSpeed: SIMULATION_SPEED,
    activeSession: ACTIVE_SESSION,
    totalStations: STATIONS.length,
    availableStations: STATIONS.filter(
      (s) => s.isOnline && s.connectors.some((c) => c.status === "Available")
    ).length,
    recentOcppPackets: OCPP_LOGS.slice(0, 10)
  });
});
app.post("/api/simulator/start", (req, res) => {
  const {
    stationId = STATIONS[0]?.stationId || "CL-KSI-001",
    connectorId = 1,
    initialSoc = 24,
    targetSoc = 85,
    powerKw = 160,
    speedMultiplier = 1,
    isFleet = false
  } = req.body;
  SIMULATION_SPEED = Math.max(1, Math.min(20, Number(speedMultiplier) || 1));
  const station = STATIONS.find((s) => s.stationId === stationId || s.id === stationId) || STATIONS[0];
  const connector = station.connectors.find((c) => c.connectorId === Number(connectorId)) || station.connectors[0];
  connector.status = "Charging";
  connector.errorCode = "NoError";
  connector.currentPowerKw = Number(powerKw) || connector.maxPowerKw;
  const currentVoltage = 400.8;
  const currentAmps = +(connector.currentPowerKw * 1e3 / currentVoltage).toFixed(1);
  const transactionId = ocpp16Engine.allocateTransactionId();
  const meterStartWh = 142500;
  const simSession = {
    sessionId: `sim-ses-${Date.now()}`,
    transactionId,
    stationId: station.stationId,
    stationName: station.name,
    chargeBoxId: station.stationId,
    connectorId: connector.connectorId,
    connectorLabel: connector.label || (connector.connectorId === 1 ? "Outlet A" : "Outlet B"),
    connectorType: connector.type,
    idTag: "VID-GH-8842-A",
    userId: "usr-gh-001",
    isFleetSession: !!isFleet,
    fleetVin: isFleet ? FLEET_ACCOUNT.vehicles[0].vin : void 0,
    startTime: Date.now(),
    elapsedSeconds: 0,
    remainingMinutes: 22,
    currentSocPercent: Number(initialSoc) || 24,
    targetSocPercent: Number(targetSoc) || 85,
    currentPowerKw: connector.currentPowerKw,
    voltageV: currentVoltage,
    currentA: currentAmps,
    kwhDelivered: 0.01,
    meterStartWh,
    meterStopWh: meterStartWh + 10,
    temperatureC: 34.5,
    accruedCost: 0.05,
    tariffPerKwh: connector.tariffPerKwh,
    cardBalanceGhs: 145.5,
    currency: "GHS",
    preauthHoldAmount: 25,
    status: "Charging",
    meterValuesLog: [
      {
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        soc: Number(initialSoc) || 24,
        powerKw: connector.currentPowerKw,
        kwhTotal: 0.01
      }
    ]
  };
  putActiveSession(simSession);
  OCPP_LOGS.unshift({
    id: `sim-start-${Date.now()}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    chargeBoxId: station.stationId,
    direction: "INCOMING",
    action: "StartTransaction",
    messageTypeId: 2,
    uniqueId: `sim-${transactionId}`,
    payload: {
      station: station.name,
      stationId: station.stationId,
      connectorId: connector.connectorId,
      connectorLabel: ACTIVE_SESSION.connectorLabel,
      transactionId,
      meterStart: meterStartWh,
      maxPowerKw: connector.maxPowerKw,
      simulationSpeed: `${SIMULATION_SPEED}x`
    }
  });
  res.json({
    success: true,
    message: `Simulation initiated at ${station.name} (${ACTIVE_SESSION.connectorLabel} \xB7 ${connector.maxPowerKw} kW) at ${SIMULATION_SPEED}x speed`,
    session: ACTIVE_SESSION,
    simulationSpeed: SIMULATION_SPEED
  });
});
app.post("/api/simulator/speed", (req, res) => {
  const { multiplier } = req.body;
  const val = Number(multiplier);
  if (!isNaN(val) && val >= 1 && val <= 50) {
    SIMULATION_SPEED = val;
    res.json({ success: true, simulationSpeed: SIMULATION_SPEED });
  } else {
    res.status(400).json({ error: "Multiplier must be a number between 1 and 50" });
  }
});
app.post("/api/simulator/power", (req, res) => {
  const { powerKw } = req.body;
  const val = Number(powerKw);
  if (ACTIVE_SESSION && !isNaN(val) && val > 0) {
    ACTIVE_SESSION.currentPowerKw = val;
    ACTIVE_SESSION.currentA = +(val * 1e3 / ACTIVE_SESSION.voltageV).toFixed(1);
    res.json({ success: true, currentPowerKw: val, currentA: ACTIVE_SESSION.currentA });
  } else {
    res.status(400).json({ error: "No active session or invalid powerKw" });
  }
});
app.post("/api/simulator/stop", (_req, res) => {
  if (!ACTIVE_SESSION) {
    res.status(400).json({ error: "No active session to stop" });
    return;
  }
  const finished = { ...ACTIVE_SESSION };
  const station = STATIONS.find((s) => s.stationId === finished.stationId);
  const connector = station?.connectors.find((c) => c.connectorId === finished.connectorId);
  if (connector) {
    connector.status = "Available";
    connector.errorCode = "NoError";
    connector.currentPowerKw = 0;
  }
  deleteActiveSession(finished);
  OCPP_LOGS.unshift({
    id: `sim-stop-${Date.now()}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    chargeBoxId: finished.stationId,
    direction: "INCOMING",
    action: "StopTransaction",
    messageTypeId: 2,
    uniqueId: `sim-stop-${finished.transactionId || 98421}`,
    payload: {
      transactionId: finished.transactionId || 98421,
      kwhDelivered: finished.kwhDelivered.toFixed(3),
      finalSoc: finished.currentSocPercent.toFixed(1),
      accruedCost: finished.accruedCost.toFixed(2),
      durationSeconds: finished.elapsedSeconds,
      reason: "Local"
    }
  });
  res.json({
    success: true,
    message: "Simulation session stopped and connector returned to Available.",
    session: finished
  });
});
app.post("/api/auth/send-otp", async (req, res) => {
  try {
    const { phoneNumber, mode } = req.body;
    if (!phoneNumber) {
      return res.status(400).json({ success: false, error: "Phone number is required" });
    }
    const authMode = mode === "login" || mode === "signup" ? mode : void 0;
    const result = await sendOtp(phoneNumber, authMode);
    if (!result.success && result.code === "ACCOUNT_NOT_FOUND") {
      return res.status(404).json(result);
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});
app.post("/api/auth/verify-otp", (req, res) => {
  try {
    const { phoneNumber, code, metadata, mode } = req.body;
    if (!phoneNumber || !code) {
      return res.status(400).json({ success: false, error: "Phone number and verification code are required" });
    }
    const authMode = mode === "login" || mode === "signup" ? mode : void 0;
    const result = verifyOtp(phoneNumber, code, metadata, authMode);
    if (!result.success) {
      return res.status(400).json(result);
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});
app.post("/api/user/delete-request", (req, res) => {
  const rawPhone = typeof req.body?.phoneNumber === "string" ? req.body.phoneNumber.trim() : "";
  if (!rawPhone) {
    return res.status(400).json({ success: false, error: "Registered phone number is required." });
  }
  const normalizedPhone = normalizeGhanaPhoneNumber(rawPhone);
  const reference = `DEL-${Date.now().toString(36).toUpperCase()}`;
  console.log("[Account Deletion Request]", {
    reference,
    phoneNumber: normalizedPhone,
    email: typeof req.body?.email === "string" ? req.body.email.trim().slice(0, 160) : void 0,
    reason: typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : void 0,
    requestedAt: (/* @__PURE__ */ new Date()).toISOString()
  });
  return res.json({
    success: true,
    reference,
    message: "Your Wilpower account deletion request has been logged and will be processed within 7 business days."
  });
});
app.get("/api/user/profile", (req, res) => {
  const phone = typeof req.query.phoneNumber === "string" ? req.query.phoneNumber.trim() : "";
  if (!phone) {
    return res.status(400).json({ error: "Phone number is required" });
  }
  const profile = getUserProfile(phone);
  if (!profile) {
    return res.status(404).json({ error: "User profile not found" });
  }
  res.json(profile);
});
app.put("/api/user/profile", (req, res) => {
  const phone = req.body.phoneNumber;
  if (!phone) {
    return res.status(400).json({ error: "Phone number required" });
  }
  const allowedUpdates = {
    displayName: typeof req.body.displayName === "string" ? req.body.displayName.trim().slice(0, 120) : void 0,
    email: typeof req.body.email === "string" ? req.body.email.trim().slice(0, 160) : void 0,
    paymentPhoneNumber: typeof req.body.paymentPhoneNumber === "string" && req.body.paymentPhoneNumber.trim() ? normalizeGhanaPhoneNumber(req.body.paymentPhoneNumber.trim()) : void 0,
    avatarUrl: typeof req.body.avatarUrl === "string" ? req.body.avatarUrl.slice(0, 45e4) : void 0,
    ghanaCardId: typeof req.body.ghanaCardId === "string" ? req.body.ghanaCardId.trim().slice(0, 80) : void 0,
    targetChargeLimit: Number.isFinite(Number(req.body.targetChargeLimit)) ? Math.min(100, Math.max(50, Number(req.body.targetChargeLimit))) : void 0,
    smsReceiptsEnabled: typeof req.body.smsReceiptsEnabled === "boolean" ? req.body.smsReceiptsEnabled : void 0,
    defaultPaymentMethod: ["MTN_MOMO", "TELECEL_CASH", "MASTERCARD"].includes(
      req.body.defaultPaymentMethod
    ) ? req.body.defaultPaymentMethod : void 0,
    registeredVehicles: Array.isArray(req.body.registeredVehicles) ? req.body.registeredVehicles : void 0
  };
  const updated = updateUserProfile(
    phone,
    Object.fromEntries(Object.entries(allowedUpdates).filter(([, value]) => value !== void 0))
  );
  if (!updated) {
    return res.status(404).json({ error: "User not found" });
  }
  res.json(updated);
});
async function hydrateAllStores() {
  await Promise.allSettled([
    initUserStore().catch((err) => console.warn("[Startup] initUserStore warning:", err?.message || err)),
    initSupportStore().catch((err) => console.warn("[Startup] supportStore:", err?.message || err))
  ]);
  try {
    await initChargingLedgerStore(getAllUsers());
  } catch (err) {
    console.warn("[Startup] chargingLedger:", err?.message || err);
  }
  await Promise.allSettled([
    initChargerLedgerStore().then(() => {
      ocpp16Engine.seedTransactionCounter(getHighestRecordedTransactionId());
    }).catch((e) => console.warn("[Startup] chargerLedger:", e?.message || e)).then(
      () => initActiveSessionsStore().then((restoredSessions) => {
        const validSessions = [];
        for (const ses of restoredSessions) {
          const ledgerRec = ses.transactionId ? lookupChargerTransaction(ses.stationId, ses.connectorId, ses.transactionId) : void 0;
          if (ledgerRec?.status === "STOPPED") {
            console.warn(
              `[Startup] Purging already-stopped persisted session ${ses.sessionId} (tx=${ses.transactionId}) on ${ses.stationId} Outlet ${ses.connectorId}.`
            );
            ocpp16Engine.markTransactionStopped(ses.stationId, ses.transactionId);
            removePersistedActiveSession(ses.sessionId, validSessions);
            continue;
          }
          validSessions.push(ses);
          ACTIVE_SESSIONS.set(sessionMapKey(ses.stationId, ses.connectorId), ses);
          ocpp16Engine.restoreActiveSessionMeta(ses);
        }
        syncPrimaryActiveSession();
      }).catch((e) => console.warn("[Startup] activeSessions:", e?.message || e))
    ),
    initOcppEventLogStore().then(() => {
      const persistedLogs = toOcppMessages(120);
      if (persistedLogs.length > 0) {
        OCPP_LOGS.splice(0, OCPP_LOGS.length, ...persistedLogs);
      }
    }).catch((e) => console.warn("[Startup] ocppEventLog:", e?.message || e)),
    initRefundsStore().catch((e) => console.warn("[Startup] refundsStore:", e?.message || e)),
    initStationTariffsStore(STATIONS).then(() => {
      const primaryRate = STATIONS[0]?.connectors?.[0]?.tariffPerKwh;
      if (primaryRate && primaryRate > 0) {
        ocpp16Engine.changeConfigurationKey("MaxPower.ElectricityPriceGhsPerKwh", primaryRate.toFixed(2));
      }
    }).catch((e) => console.warn("[Startup] stationTariffs:", e?.message || e))
  ]);
}
async function startServer() {
  let hydrated = false;
  const hydratePromise = hydrateAllStores().then(() => {
    hydrated = true;
  });
  await Promise.race([
    hydratePromise,
    new Promise((resolve) => setTimeout(resolve, 1e4))
  ]);
  if (!hydrated) {
    console.warn("[Startup] Store hydration exceeded 10s; binding HTTP port now while hydration finishes in background.");
  }
  const httpServer = import_http.default.createServer(app);
  httpServer.requestTimeout = 0;
  httpServer.keepAliveTimeout = 65e3;
  httpServer.headersTimeout = 66e3;
  app.get("/sitemap.xml", (_req, res) => {
    const file = import_path10.default.join(publicDir, "sitemap.xml");
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    if (import_fs10.default.existsSync(file)) {
      return res.sendFile(file);
    }
    const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    return res.send(
      `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://wilpowerevhub.com/</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>
  <url><loc>https://wilpowerevhub.com/terms</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.5</priority></url>
  <url><loc>https://wilpowerevhub.com/privacy</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.5</priority></url>
  <url><loc>https://wilpowerevhub.com/delete-account</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.3</priority></url>
</urlset>
`
    );
  });
  app.get("/robots.txt", (_req, res) => {
    const file = import_path10.default.join(publicDir, "robots.txt");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    if (import_fs10.default.existsSync(file)) {
      return res.sendFile(file);
    }
    return res.send(
      `User-agent: *
Allow: /
Disallow: /admin
Disallow: /api/

Sitemap: https://wilpowerevhub.com/sitemap.xml
`
    );
  });
  app.get("/google:token.html", (req, res, next) => {
    const expected = String(process.env.GOOGLE_SITE_VERIFICATION || "").trim();
    const requestedFile = `google${String(req.params.token || "")}.html`;
    if (expected && (expected === requestedFile || `google${expected}.html` === requestedFile)) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.send(`google-site-verification: ${requestedFile}`);
    }
    next();
  });
  attachOcpp16WebSocketServer(httpServer, ocpp16Engine);
  const isBundledProd = process.env.NODE_ENV === "production" || Boolean(process.argv[1] && /(?:^|[\\/])server\.(?:js|cjs)$/.test(process.argv[1]));
  if (!isBundledProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: { server: httpServer } },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const entryDir = process.argv[1] ? import_path10.default.dirname(import_path10.default.resolve(process.argv[1])) : process.cwd();
    const candidateDistPaths = [
      import_path10.default.join(entryDir, "dist"),
      import_path10.default.resolve(entryDir, "..", "dist"),
      import_path10.default.resolve(entryDir, "..", "public_html"),
      import_path10.default.resolve(entryDir, "..", "public"),
      import_path10.default.join(process.cwd(), "dist"),
      import_path10.default.resolve(process.cwd(), "..", "dist")
    ];
    const distPath = candidateDistPaths.find((p) => import_fs10.default.existsSync(import_path10.default.join(p, "index.html"))) || candidateDistPaths[0];
    app.use(import_express.default.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(import_path10.default.join(distPath, "index.html"));
    });
  }
  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`[XCharge Server] Running on http://0.0.0.0:${PORT}`);
    console.log(
      `[OCPP 1.6J CSMS] WebSocket endpoint ready at ws://0.0.0.0:${PORT}/ocpp/1.6/CL-KSI-001 (or /19046744073709551615)`
    );
  });
}
if (!process.env.VERCEL) {
  startServer();
}
var server_default = app;
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  IDLE_FEE_PER_MIN_GHS,
  IDLE_GRACE_MINUTES,
  MAX_IDLE_FEE_GHS
});
//# sourceMappingURL=server.cjs.map

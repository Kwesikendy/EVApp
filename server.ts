import 'dotenv/config';
import http from 'http';
import express from 'express';
import path from 'path';
import fs from 'fs';
import type {
  ChargingStation,
  Connector,
  ActiveTelemetrySession,
  UserWallet,
  FleetAccount,
  OcppMessage,
  OcppAction,
  OcppStopReason,
} from './src/types';
import {
  sendOtp,
  getActiveDatabaseMode,
  getLastDatabaseError,
  initUserStore,
  verifyOtp,
  getUserProfile,
  getAllUsers,
  updateUserProfile,
  normalizeGhanaPhoneNumber,
  getUserWallet,
  creditUserWallet,
  issueWalletRefundToUser,
  debitUserWalletForPaystackRefund,
  setUserWalletBalance,
  holdUserEscrow,
  settleAndReleaseEscrow,
  extractTransactionKwh,
} from './server/auth';
import { initiateMomoPayment, confirmMomoPayment, handleMomoWebhook } from './server/momo';
import {
  initChargingLedgerStore,
  attachChargerReading,
  recordCompletedChargingSession,
  getAllChargingRecords,
  buildChargingRevenueDashboard,
  type RevenuePeriod,
} from './server/chargingLedger';
import {
  anchorChargerStartMeter,
  buildOutletMeterSummary,
  getHighestRecordedTransactionId,
  importHistoricalChargerRecords,
  initChargerLedgerStore,
  listChargerTransactions,
  listImportBatches,
  recordChargerStart,
  recordChargerStop,
  rollbackImportBatch,
} from './server/chargerLedger';
import {
  initActiveSessionsStore,
  persistActiveSession,
  removePersistedActiveSession,
} from './server/activeSessionsStore';
import {
  appendPersistentOcppEvent,
  getPersistentOcppEvents,
  initOcppEventLogStore,
  toOcppMessages,
} from './server/ocppEventLog';
import {
  initSupportStore,
  createSupportTicket,
  getDriverTickets,
  getAllSupportTickets,
  addDriverFollowUp,
  markDriverReadTicket,
  addAdminReply,
  updateTicketStatus,
  type TicketStatus,
} from './server/support';
import {
  initializePaystackTransaction,
  isPaystackSignatureValid,
  settlePaystackTransaction,
  verifyPaystackTransaction,
  createPaystackRefund,
} from './server/paystack';
import {
  initRefundsStore,
  recordAdminRefund,
  getAllAdminRefunds,
  getRefundedAmountForRecord,
  getRefundedAmountForPaystackRef,
  getRefundSummary,
} from './server/refunds';
import {
  initStationTariffsStore,
  saveStationTariff,
  saveAllStationsTariff,
  getStationTariffsSnapshot,
} from './server/stationTariffs';
import {
  adminDevelopmentInfo,
  authenticateAdmin,
  changeAdminPassword,
  clearAdminCookie,
  issueAdminSession,
  readAdminSession,
  requireAdmin,
  requireAdminRole,
  setAdminCookie,
} from './server/admin';
import {
  Ocpp16Engine,
  attachOcpp16WebSocketServer,
  MAXPOWER_VCP160_COMMISSIONING,
} from './server/ocpp16';

const app = express();
app.disable('x-powered-by');
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 5173;

// Security headers (defense-in-depth against XSS, MIME sniffing, clickjacking)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
  next();
});

// Lightweight IP rate limiter for sensitive auth & ticket routes
const RATE_BUCKETS = new Map<string, { count: number; resetAt: number }>();
function rateLimitRoute(maxRequests: number, windowMs: number) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
      .split(',')[0]
      .trim();
    const key = `${req.path}:${ip}`;
    const now = Date.now();
    const entry = RATE_BUCKETS.get(key);
    if (!entry || now > entry.resetAt) {
      RATE_BUCKETS.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    next();
  };
}
app.use('/api/auth', rateLimitRoute(30, 10 * 60 * 1000));
app.use('/api/admin/auth/login', rateLimitRoute(15, 15 * 60 * 1000));
app.use('/api/support/tickets', (req, res, next) => {
  if (req.method === 'POST') return rateLimitRoute(20, 15 * 60 * 1000)(req, res, next);
  next();
});

app.use(
  express.json({
    limit: '50mb',
    verify: (req, _res, buffer) => {
      (req as any).rawBody = Buffer.from(buffer);
    },
  })
);

// Permissive CORS middleware for mobile APKs and external devices
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header(
    'Access-Control-Allow-Headers',
    'Origin, X-Requested-With, Content-Type, Accept, Authorization'
  );
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Ensure /api prefix is preserved if Vercel serverless strips it
app.use((req, _res, next) => {
  if (process.env.VERCEL && !req.url.startsWith('/api') && !req.url.startsWith('/electric')) {
    req.url = '/api' + req.url;
  }
  next();
});

// Serve static assets from /public folder with full MIME type and byte-range support
const publicDir = path.join(process.cwd(), 'public');
app.use(express.static(publicDir));

// Explicit high-performance video streaming handler
app.get(
  [
    '/electric_vehicle_charging.mp4',
    '/electric%20vehical%20charging.mp4',
    '/electric vehical charging.mp4',
  ],
  (_req, res) => {
    const candidateFiles = [
      path.join(publicDir, 'electric_vehicle_charging.mp4'),
      path.join(publicDir, 'electric vehical charging.mp4'),
    ];
    for (const file of candidateFiles) {
      if (fs.existsSync(file)) {
        return res.sendFile(file);
      }
    }
    res.status(404).json({ error: 'Video file not found on server' });
  }
);

// Video upload endpoint allowing client to replace/upload custom splash video directly
app.post('/api/upload-video', express.raw({ type: '*/*', limit: '100mb' }), (req, res) => {
  try {
    const target1 = path.join(publicDir, 'electric_vehicle_charging.mp4');
    const target2 = path.join(publicDir, 'electric vehical charging.mp4');
    fs.writeFileSync(target1, req.body);
    fs.writeFileSync(target2, req.body);
    res.json({ success: true, url: '/electric_vehicle_charging.mp4' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// ChargeLink GH — Idle Fee Policy (applies to all stations uniformly)
// ────────────────────────────────────────────────────────────────────────────
export const IDLE_GRACE_MINUTES = 5; // Free grace period after session ends
export const IDLE_FEE_PER_MIN_GHS = 0.50; // GH₵ 0.50 per minute after grace
export const MAX_IDLE_FEE_GHS = 10.00; // Maximum idle overstay cap

// In-memory persistent state representing PostgreSQL / PostGIS database & CitrineOS CSMS state
// ChargeLink GH: Greenwood Event Center — Kumasi, Ashanti Region
// Hardware: MaxPower VCP160 | OCPP 1.6J Edition 2 | 2 charging guns (Outlet A & Outlet B) | 160kW shared
const STATIONS: ChargingStation[] = [
  {
    id: 'st-01',
    stationId: 'CL-KSI-001',
    chargeBoxId: 'CL-KSI-001',
    pileNumber: '19046744073709551615',
    name: 'Wilpower Station 1',
    imageUrl: '/stations/station-a.jpg?v=3',
    operator: 'ChargeLink GH',
    address: 'Opoku Bandoh Plaza, Asokwa Newroad, Eastern Bypass, Kumasi',
    latitude: 6.6697479,
    longitude: -1.5995679,
    isOnline: false,
    ocppVersion: '1.6J',
    lastHeartbeat: new Date().toISOString(),
    vendor: 'MaxPower',
    model: 'VCP160 Dual-Gun DC Fast Charger (160kW)',
    firmwareVersion: 'MP-VCP160-OCPP16J-v2.4.8',
    serialNumber: 'MP160-GH-KSI-2026001',
    meterType: 'DC-DIN-4Q-160KW',
    networkMode: '2.Ethernet (4G/LAN)',
    rating: 5.0,
    amenities: [
      'Event Center',
      'Parking Bay',
      'Security',
      '24/7 Operation',
      'Opoku Bandoh Plaza',
      'OCPP 1.6J Live',
    ],
    connectors: [
      {
        id: 101,
        connectorId: 1,
        label: 'Outlet A',
        imageUrl: '/stations/station1-outlet-a.jpg?v=3',
        type: 'GB/T',
        maxPowerKw: 160,
        currentPowerKw: 0,
        status: 'Available',
        errorCode: 'NoError',
        tariffPerKwh: 5.00,
        tariffGhsPerKwh: 5.00,
        tariffCurrency: 'GHS',
      },
      {
        id: 102,
        connectorId: 2,
        label: 'Outlet B',
        imageUrl: '/stations/station1-outlet-b.jpg?v=3',
        type: 'GB/T',
        maxPowerKw: 160,
        currentPowerKw: 0,
        status: 'Available',
        errorCode: 'NoError',
        tariffPerKwh: 5.00,
        tariffGhsPerKwh: 5.00,
        tariffCurrency: 'GHS',
      },
    ],
  },
  {
    id: 'st-02',
    stationId: 'CL-KSI-002',
    chargeBoxId: 'CL-KSI-002',
    pileNumber: 'CL-KSI-002',
    name: 'Wilpower Station 2',
    imageUrl: '/stations/station2-40kw.jpg?v=3',
    operator: 'ChargeLink GH',
    address: 'Opoku Bandoh Plaza, Asokwa Newroad, Eastern Bypass, Kumasi',
    latitude: 6.6697479,
    longitude: -1.5995679,
    isOnline: false,
    ocppVersion: '1.6J',
    vendor: 'MaxPower',
    model: 'DC Fast Charger (40kW)',
    firmwareVersion: 'Awaiting BootNotification',
    serialNumber: 'Awaiting BootNotification',
    meterType: 'DC-40KW',
    networkMode: '2.Ethernet (4G/LAN)',
    rating: 5.0,
    amenities: [
      'Event Center',
      'Parking Bay',
      'Security',
      '24/7 Operation',
      'Opoku Bandoh Plaza',
      'OCPP 1.6J Live',
    ],
    connectors: [
      {
        id: 201,
        connectorId: 1,
        label: 'Outlet A',
        type: 'GB/T',
        maxPowerKw: 40,
        currentPowerKw: 0,
        status: 'Available',
        errorCode: 'NoError',
        tariffPerKwh: 5.00,
        tariffGhsPerKwh: 5.00,
        tariffCurrency: 'GHS',
      },
    ],
  },
];

// User Wallet with Split Wallets & Mobile Money Pre-Auth
let USER_WALLET: UserWallet = {
  userId: 'usr-xcharge-77',
  currency: 'GHS',
  availableBalance: 145.50,
  heldBalance: 0.00,
  momoProvider: 'MTN',
  phoneNumber: '+233 24 981 4421',
  transactions: [
    {
      id: 'tx-001',
      timestamp: new Date(Date.now() - 86400000 * 2).toISOString(),
      amount: 100.00,
      type: 'TOPUP',
      status: 'SUCCESS',
      provider: 'MOMO',
      reference: 'MOMO-GH-998241',
      description: 'MTN Mobile Money Top-Up (+233 24 981 4421)',
    },
    {
      id: 'tx-002',
      timestamp: new Date(Date.now() - 86400000).toISOString(),
      amount: 58.80,
      type: 'CHARGE_SETTLEMENT',
      status: 'SUCCESS',
      provider: 'MOMO',
      reference: 'SES-XC-0921',
      description: 'Charging Settlement: 14.0 kWh delivered @ Greenwood Event Center',
    },
  ],
};

// Corporate Fleet Account with VINs
const FLEET_ACCOUNT: FleetAccount = {
  id: 'flt-corp-01',
  companyName: 'Apex Logistics & Express EV Fleet',
  fleetCode: 'APEX-EV-ACCRA',
  billingAccountNo: 'CORP-XC-88402',
  creditLimit: 5000.00,
  currentUtilization: 1420.50,
  vehicles: [
    {
      vin: '1FTFW1ED8NFA02941',
      licensePlate: 'GT-4491-24',
      model: 'E-Transit Cargo 350',
      make: 'Ford',
      batteryCapacityKwh: 68,
      assignedDriver: 'Kwame Mensah',
      driverPhone: '+233 50 123 4567',
    },
    {
      vin: '7SAYGDEE4PF889120',
      licensePlate: 'GW-8920-23',
      model: 'Model Y Long Range',
      make: 'Tesla',
      batteryCapacityKwh: 78.1,
      assignedDriver: 'Ama Osei',
      driverPhone: '+233 24 555 7890',
    },
    {
      vin: 'LGX1C23D8M1093847',
      licensePlate: 'GN-1002-24',
      model: 'T3 Commercial Van',
      make: 'BYD',
      batteryCapacityKwh: 44.9,
      assignedDriver: 'Kofi Boateng',
      driverPhone: '+233 20 888 1122',
    },
  ],
};

// Active Session state (supports concurrent sessions across Station 1 Outlet A/B & Station 2)
const ACTIVE_SESSIONS = new Map<string, ActiveTelemetrySession>();
const STATION_OFFLINE_SINCE = new Map<string, number>();

function isSessionStationOnline(session: ActiveTelemetrySession): boolean {
  if (!session.isRealHardware) return true;
  const st = STATIONS.find((s) => s.stationId === session.stationId);
  return Boolean(st?.isOnline);
}

function getLiveOnlineActiveSessions(): ActiveTelemetrySession[] {
  return Array.from(ACTIVE_SESSIONS.values()).filter(
    (s) => s.status === 'Charging' && isSessionStationOnline(s)
  );
}
let ACTIVE_SESSION: ActiveTelemetrySession | null = null;

// Real-time Server-Sent Events (SSE) clients for instant sub-second UI updates
const SSE_CLIENTS = new Set<{ res: express.Response }>();
let lastSseBroadcastMs = 0;
let pendingSseTimer: ReturnType<typeof setTimeout> | null = null;

function broadcastLiveUpdate(reason = 'update'): void {
  if (SSE_CLIENTS.size === 0) return;
  const now = Date.now();
  const sendNow = () => {
    lastSseBroadcastMs = Date.now();
    const frame = `event: update\ndata: ${JSON.stringify({ reason, ts: lastSseBroadcastMs })}\n\n`;
    for (const client of Array.from(SSE_CLIENTS)) {
      try {
        client.res.write(frame);
      } catch {
        SSE_CLIENTS.delete(client);
      }
    }
  };
  // Coalesce bursts within 250ms so every hardware change appears in <0.25s without flooding mobile browsers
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

function computeSessionEtaMinutes(session: ActiveTelemetrySession): number {
  const powerKw = Number(session.currentPowerKw || 0);
  if (powerKw <= 0.5) return 0;

  // Explicit kWh target
  if (session.targetKwh && session.targetKwh > 0) {
    const remKwh = Math.max(0, session.targetKwh - (session.kwhDelivered || 0));
    return remKwh <= 0.05 ? 1 : Math.min(600, Math.max(1, Math.round((remKwh / powerKw) * 60)));
  }

  // Pay-as-you-go: estimate time left to reach 100% full battery (or wallet balance limit if sooner)
  const rate = session.tariffPerKwh || 5.0;
  const profile = session.driverPhone ? getUserProfile(session.driverPhone) : undefined;
  const batteryKwh = Number(profile?.registeredVehicles?.[0]?.batteryCapacityKwh || 65);

  let batteryRemKwh = Infinity;
  if (session.currentSocPercent > 0) {
    const targetSoc = 100;
    batteryRemKwh = Math.max(0, ((targetSoc - session.currentSocPercent) / 100) * batteryKwh);
  }

  let walletRemKwh = Infinity;
  if (!session.isFleetSession && session.preauthHoldAmount > 0) {
    const remGhs = Math.max(0, session.preauthHoldAmount - (session.accruedCost || 0));
    walletRemKwh = remGhs / rate;
  }

  const remKwh = Math.min(batteryRemKwh, walletRemKwh);
  if (!Number.isFinite(remKwh)) return 0;
  return remKwh <= 0.05 ? 1 : Math.min(600, Math.max(1, Math.round((remKwh / powerKw) * 60)));
}

function sessionMapKey(stationId: string, connectorId: number): string {
  return `${stationId}:${connectorId}`;
}

function syncPrimaryActiveSession(): void {
  const iter = ACTIVE_SESSIONS.values().next();
  ACTIVE_SESSION = iter.done ? null : iter.value;
}

function putActiveSession(session: ActiveTelemetrySession, forcePersist = true): void {
  ACTIVE_SESSIONS.set(sessionMapKey(session.stationId, session.connectorId), session);
  ACTIVE_SESSION = session;
  persistActiveSession(session, Array.from(ACTIVE_SESSIONS.values()), forcePersist);
}

function deleteActiveSession(session: ActiveTelemetrySession | null | undefined): void {
  if (!session) return;
  ACTIVE_SESSIONS.delete(sessionMapKey(session.stationId, session.connectorId));
  syncPrimaryActiveSession();
  removePersistedActiveSession(session.sessionId, Array.from(ACTIVE_SESSIONS.values()));
}

function findActiveSession(opts: {
  chargeBoxId?: string;
  stationId?: string;
  connectorId?: number;
  transactionId?: number;
  phoneNumber?: string;
  sessionId?: string;
  /** Charger-originated lookups must never fall back to a different outlet or station. */
  strict?: boolean;
} = {}): ActiveTelemetrySession | null {
  const all = Array.from(ACTIVE_SESSIONS.values());
  if (all.length === 0) return null;
  if (opts.strict) {
    const boxId = opts.chargeBoxId || opts.stationId;
    if (opts.transactionId !== undefined) {
      const byTx = all.find(
        (ses) =>
          ses.transactionId === opts.transactionId &&
          (!boxId || ses.stationId === boxId || ses.chargeBoxId === boxId) &&
          (opts.connectorId === undefined || ses.connectorId === opts.connectorId)
      );
      if (byTx) return byTx;
    }
    if (boxId && opts.connectorId !== undefined) {
      return ACTIVE_SESSIONS.get(sessionMapKey(boxId, opts.connectorId)) || null;
    }
    return null;
  }
  if (opts.sessionId) {
    const byId = all.find((ses) => ses.sessionId === opts.sessionId);
    if (byId) return byId;
  }
  if (opts.transactionId !== undefined) {
    const byTx = all.find((ses) => ses.transactionId === opts.transactionId);
    if (byTx) return byTx;
  }
  const targetBox = opts.chargeBoxId || opts.stationId;
  if (targetBox && opts.connectorId !== undefined) {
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

function sanitizeOcppIdTag(driverPhone: string, rawTag?: string): string {
  const phoneDigits = String(driverPhone || '').replace(/\D/g, '');
  if (phoneDigits.length >= 9) {
    return `WP${phoneDigits.slice(-9)}`;
  }
  const cleaned = String(rawTag || 'WILPOWER01').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 20);
  return cleaned || 'WILPOWER01';
}

function finalizeAndSettleSession(
  session: ActiveTelemetrySession,
  reason: OcppStopReason,
  meterStopWh?: number
): { session: ActiveTelemetrySession; actualCost: number; refundedAmount: number } {
  const finished: ActiveTelemetrySession = { ...session };
  const rate = finished.tariffPerKwh || 5.0;
  const stationObj = STATIONS.find((st) => st.stationId === finished.stationId);
  const connObj = stationObj?.connectors.find((c) => c.connectorId === finished.connectorId);
  const maxPowerKw = connObj?.maxPowerKw || 160;
  const durationSec = Math.max(
    10,
    finished.elapsedSeconds || Math.round((Date.now() - (finished.startTime || Date.now())) / 1000)
  );
  const maxPhysicallyPossibleKwh = Number((((maxPowerKw * durationSec) / 3600) * 1.25 + 0.5).toFixed(3));

  if (meterStopWh !== undefined && finished.meterStartWh !== undefined && meterStopWh >= finished.meterStartWh) {
    const deltaKwh = Math.max(0, (meterStopWh - finished.meterStartWh) / 1000);
    const isUnanchoredLifetimeOdometer =
      finished.meterStartWh === 0 && deltaKwh > maxPhysicallyPossibleKwh;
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
  // Never charge a driver more than their selected/held target budget
  const cappedCost =
    !finished.isFleetSession && finished.preauthHoldAmount > 0
      ? Number(Math.min(finished.accruedCost, finished.preauthHoldAmount).toFixed(2))
      : Number(finished.accruedCost.toFixed(2));
  finished.accruedCost = cappedCost;
  finished.stopReason = reason;
  finished.status = 'Completed';

  const station = STATIONS.find((st) => st.stationId === finished.stationId);
  const connector = station?.connectors.find((c) => c.connectorId === finished.connectorId);
  if (connector) {
    connector.status = 'Available';
    connector.errorCode = 'NoError';
    connector.currentPowerKw = 0;
  }

  let refundedAmount = 0;
  const driverPhone = finished.driverPhone || '';
  if (driverPhone && !finished.isFleetSession && finished.preauthHoldAmount > 0) {
    refundedAmount = Number(Math.max(0, finished.preauthHoldAmount - cappedCost).toFixed(2));
    settleAndReleaseEscrow(driverPhone, cappedCost, finished.preauthHoldAmount, {
      sessionId: finished.sessionId,
      kwhDelivered: finished.kwhDelivered,
      stationName: station?.name || finished.stationName,
    });
  } else if (finished.isFleetSession) {
    FLEET_ACCOUNT.currentUtilization += cappedCost;
  }

  const driverProfile = driverPhone ? getUserProfile(driverPhone) : undefined;
  recordCompletedChargingSession({
    session: finished,
    actualCost: cappedCost,
    refundedAmount,
    driverName: driverProfile?.displayName,
  });

  if (finished.isRealHardware && finished.transactionId) {
    const openLedger = lookupChargerTransaction(finished.stationId, finished.connectorId, finished.transactionId);
    if (openLedger?.status === 'IN_PROGRESS') {
      recordChargerStop({
        stationId: finished.stationId,
        connectorId: finished.connectorId,
        transactionId: finished.transactionId,
        meterStopWh: finished.meterStopWh ?? finished.meterStartWh ?? 0,
        stoppedAt: new Date().toISOString(),
        reason: String(reason),
      });
    }
  }
  ocpp16Engine.markTransactionStopped(finished.stationId, finished.transactionId);
  deleteActiveSession(session);
  broadcastLiveUpdate('session_settled');
  return { session: finished, actualCost: cappedCost, refundedAmount };
}

async function sendVerifiedRemoteStop(
  stationId: string,
  connectorId: number | undefined,
  preferredTxId?: number
): Promise<{ accepted: boolean; deliveredViaWebSocket: boolean; usedTxId: number; status?: string }> {
  // Cross-gun safety barrier: NEVER allow stopping one gun (e.g. Outlet A) to dispatch
  // a transactionId belonging to another actively charging gun (e.g. Outlet B) on the same station!
  const otherConnectorTxIds = new Set<number>();
  if (connectorId !== undefined) {
    for (const ses of ACTIVE_SESSIONS.values()) {
      if (ses.stationId === stationId && ses.connectorId !== connectorId && ses.transactionId) {
        otherConnectorTxIds.add(ses.transactionId);
      }
    }
  }

  const candidates: number[] = [];
  const lastKnown = ocpp16Engine.getLastTransactionId(stationId, connectorId);
  // Prefer the charger's own confirmed transactionId for THIS exact connector first!
  if (lastKnown !== undefined && lastKnown > 0 && !otherConnectorTxIds.has(lastKnown)) {
    candidates.push(lastKnown);
  }
  if (
    preferredTxId !== undefined &&
    preferredTxId > 0 &&
    !otherConnectorTxIds.has(preferredTxId) &&
    !candidates.includes(preferredTxId)
  ) {
    candidates.push(preferredTxId);
  }
  if (candidates.length === 0) {
    console.warn(
      `[OCPP RemoteStop] No isolated transactionId found for ${stationId} Outlet ${connectorId ?? '?'}; refusing to guess so other guns remain untouched.`
    );
    return { accepted: false, deliveredViaWebSocket: false, usedTxId: 0, status: 'NoMatchingTransaction' };
  }

  let deliveredAny = false;
  let lastStatus: string | undefined;
  let usedTxId = candidates[0];

  for (const txId of candidates) {
    usedTxId = txId;
    try {
      const cmd = await ocpp16Engine.dispatchCentralSystemCommand(
        stationId,
        'RemoteStopTransaction',
        { transactionId: txId }
      );
      if (cmd.deliveredViaWebSocket) {
        deliveredAny = true;
        lastStatus = String(cmd.responsePayload?.status || '');
        if (lastStatus === 'Accepted') {
          return { accepted: true, deliveredViaWebSocket: true, usedTxId: txId, status: 'Accepted' };
        }
        console.warn(
          `[OCPP RemoteStop] Charger ${stationId} Outlet ${connectorId ?? '?'} returned status="${lastStatus}" for transactionId=${txId}; trying fallback if available.`
        );
      }
    } catch (err: any) {
      console.warn(`[OCPP RemoteStop] Dispatch error for tx=${txId}:`, err?.message || err);
    }
  }

  return { accepted: false, deliveredViaWebSocket: deliveredAny, usedTxId, status: lastStatus };
}

function absorbMidSessionTopUp(
  session: ActiveTelemetrySession,
  explicitAddedGhs?: number
): { extended: boolean; addedGhs: number } {
  if (!session || session.status !== 'Charging' || session.isFleetSession || !session.driverPhone) {
    return { extended: false, addedGhs: 0 };
  }
  const user = getUserProfile(session.driverPhone);
  if (!user) return { extended: false, addedGhs: 0 };
  const available = Number(Math.max(0, Number(user.walletBalance || 0)).toFixed(2));
  if (available < 0.01) return { extended: false, addedGhs: 0 };

  const hasFixedTarget = Boolean(
    (session.targetKwh && session.targetKwh > 0) || (session.targetCostGhs && session.targetCostGhs > 0)
  );
  // In Pay-As-You-Go mode, automatically sweep any new wallet balance into the active session hold
  // so topping up mid-charge seamlessly extends the session without pausing or stopping.
  // In fixed-target mode, only sweep an explicit mid-session top-up amount so pre-existing wallet savings stay untouched.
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
    `${session.stationName || 'Wilpower'} (Mid-session top-up)`
  );
  if (!holdRes.success) return { extended: false, addedGhs: 0 };

  session.preauthHoldAmount = Number(((session.preauthHoldAmount || 0) + toAbsorb).toFixed(2));
  if (hasFixedTarget) {
    const rate = session.tariffPerKwh || 5.0;
    const prevCost =
      session.targetCostGhs && session.targetCostGhs > 0
        ? session.targetCostGhs
        : Number(((session.targetKwh || 0) * rate).toFixed(2));
    session.targetCostGhs = Number((prevCost + toAbsorb).toFixed(2));
    session.targetKwh = Number((session.targetCostGhs / rate).toFixed(2));
  }
  if (
    session.accruedCost < session.preauthHoldAmount &&
    (!session.targetKwh || session.kwhDelivered < session.targetKwh)
  ) {
    session.autoStopTriggered = false;
  }
  session.remainingMinutes = computeSessionEtaMinutes(session);
  session.cardBalanceGhs = Number(
    Math.max(0, holdRes.availableBalance + holdRes.heldEscrow - (session.accruedCost || 0)).toFixed(2)
  );
  persistActiveSession(session, Array.from(ACTIVE_SESSIONS.values()), true);
  broadcastLiveUpdate('mid_session_topup');
  console.log(
    `[Mid-Session Top-Up] Extended ${session.sessionId} for ${session.driverPhone} by +GH₵ ${toAbsorb.toFixed(2)} (new hold ceiling: GH₵ ${session.preauthHoldAmount.toFixed(2)}).`
  );
  return { extended: true, addedGhs: toAbsorb };
}

function syncActiveSessionsForDriverWallet(
  phoneNumber: string,
  explicitAddedGhs?: number
): { extended: boolean; addedGhs: number; session: ActiveTelemetrySession | null } {
  if (!phoneNumber) return { extended: false, addedGhs: 0, session: null };
  const norm = normalizeGhanaPhoneNumber(phoneNumber);
  for (const ses of Array.from(ACTIVE_SESSIONS.values())) {
    if (
      ses.status === 'Charging' &&
      !ses.isFleetSession &&
      ses.driverPhone &&
      normalizeGhanaPhoneNumber(ses.driverPhone) === norm
    ) {
      const res = absorbMidSessionTopUp(ses, explicitAddedGhs);
      return { extended: res.extended, addedGhs: res.addedGhs, session: ses };
    }
  }
  return { extended: false, addedGhs: 0, session: null };
}

function checkAndTriggerTargetAutoStop(session: ActiveTelemetrySession): void {
  if (!session || session.status !== 'Charging') return;
  absorbMidSessionTopUp(session);
  const hitKwhTarget = Boolean(
    session.targetKwh && session.targetKwh > 0 && session.kwhDelivered >= session.targetKwh
  );
  const hitCostTarget = Boolean(
    session.targetCostGhs && session.targetCostGhs > 0 && session.accruedCost >= session.targetCostGhs
  );
  const hitHoldCeiling = Boolean(
    session.driverPhone &&
      !session.isFleetSession &&
      session.preauthHoldAmount > 0 &&
      session.accruedCost >= session.preauthHoldAmount
  );

  if (!hitKwhTarget && !hitCostTarget && !hitHoldCeiling) return;

  const hasRealSocket = ocpp16Engine
    .getConnectedChargePoints()
    .some((cp) => cp.chargeBoxId === session.stationId);

  // If already triggered, allow periodic retries (every 6s) if the physical charger is still delivering power!
  if (session.autoStopTriggered) {
    if (hasRealSocket && session.isRealHardware && session.elapsedSeconds % 6 === 0) {
      void sendVerifiedRemoteStop(session.stationId, session.connectorId, session.transactionId);
    }
    return;
  }
  session.autoStopTriggered = true;

  const txId =
    ocpp16Engine.getLastTransactionId(session.stationId, session.connectorId) ||
    session.transactionId ||
    1;

  if (hasRealSocket) {
    console.log(
      `[OCPP Auto-Stop] Target reached on ${session.stationId} Outlet ${session.connectorId} (${session.kwhDelivered} kWh / GH₵ ${session.accruedCost}). Sending verified RemoteStopTransaction (tx=${txId}).`
    );
    void sendVerifiedRemoteStop(session.stationId, session.connectorId, session.transactionId).then((res) => {
      if (!res.accepted && res.usedTxId > 0) {
        ocpp16Engine.queueRemoteStop(session.stationId, res.usedTxId);
      }
    });
    // Wait for the charger's real StopTransaction! MaxPower sends MeterValues every 30s, so check a 75s window
    // and never close the driver's Charging screen while the physical gun is still delivering power or balancing near 99%.
    const sessionIdSnap = session.sessionId;
    const checkFallbackClose = () => {
      const stillOpen = findActiveSession({ sessionId: sessionIdSnap, strict: true });
      if (!stillOpen || !stillOpen.autoStopTriggered) return;
      const anchor = REAL_METER_ANCHORS.get(sessionIdSnap);
      const stObj = STATIONS.find((s) => s.stationId === stillOpen.stationId);
      const connObj = stObj?.connectors.find((c) => c.connectorId === stillOpen.connectorId);
      const connectorStillBusy = Boolean(
        connObj && (connObj.status === 'Charging' || connObj.status === 'Finishing' || connObj.status === 'SuspendedEV')
      );
      const recentLivePower =
        (anchor && Date.now() - anchor.atMs < 75_000 && stillOpen.currentPowerKw > 0.1) ||
        (stObj?.isOnline && connectorStillBusy && stillOpen.currentPowerKw > 0.1);
      if (recentLivePower) {
        void sendVerifiedRemoteStop(stillOpen.stationId, stillOpen.connectorId, stillOpen.transactionId);
        setTimeout(checkFallbackClose, 15_000);
        return;
      }
      finalizeAndSettleSession(stillOpen, 'Remote');
    };
    setTimeout(checkFallbackClose, 45_000);
  } else if (session.isRealHardware) {
    ocpp16Engine.queueRemoteStop(session.stationId, txId);
    finalizeAndSettleSession(session, 'Remote');
  } else {
    finalizeAndSettleSession(session, 'Remote');
  }
}

// Real-time OCPP 1.6 Edition 2 Messages Audit Trail
// ChargeLink GH — MaxPower VCP160 @ Greenwood Event Center, Kumasi
const OCPP_LOGS: OcppMessage[] = [
  {
    id: 'ocpp-05',
    timestamp: new Date(Date.now() - 15000).toISOString(),
    chargeBoxId: 'CL-KSI-001',
    direction: 'INCOMING',
    action: 'Heartbeat',
    messageTypeId: 2,
    uniqueId: 'hb-1002',
    payload: {
      chargeBoxId: 'CL-KSI-001',
      pileNumber: '19046744073709551615',
    },
  },
  {
    id: 'ocpp-04',
    timestamp: new Date(Date.now() - 120000).toISOString(),
    chargeBoxId: 'CL-KSI-001',
    direction: 'INCOMING',
    action: 'StatusNotification',
    messageTypeId: 2,
    uniqueId: 'stat-1002',
    payload: {
      connectorId: 2,
      connectorLabel: 'Outlet B',
      errorCode: 'NoError',
      status: 'Available',
      info: 'MaxPower VCP160 Outlet B (GB/T 160kW) Ready',
      timestamp: new Date(Date.now() - 120000).toISOString(),
    },
  },
  {
    id: 'ocpp-03',
    timestamp: new Date(Date.now() - 125000).toISOString(),
    chargeBoxId: 'CL-KSI-001',
    direction: 'INCOMING',
    action: 'StatusNotification',
    messageTypeId: 2,
    uniqueId: 'stat-1001',
    payload: {
      connectorId: 1,
      connectorLabel: 'Outlet A',
      errorCode: 'NoError',
      status: 'Available',
      info: 'MaxPower VCP160 Outlet A (GB/T 160kW) Ready',
      timestamp: new Date(Date.now() - 125000).toISOString(),
    },
  },
  {
    id: 'ocpp-02',
    timestamp: new Date(Date.now() - 3590000).toISOString(),
    chargeBoxId: 'CL-KSI-001',
    direction: 'OUTGOING',
    action: 'BootNotification',
    messageTypeId: 3,
    uniqueId: 'boot-1001',
    payload: {
      status: 'Accepted',
      currentTime: new Date(Date.now() - 3590000).toISOString(),
      interval: 60,
    },
  },
  {
    id: 'ocpp-01',
    timestamp: new Date(Date.now() - 3600000).toISOString(),
    chargeBoxId: 'CL-KSI-001',
    direction: 'INCOMING',
    action: 'BootNotification',
    messageTypeId: 2,
    uniqueId: 'boot-1001',
    payload: {
      chargePointVendor: 'MaxPower',
      chargePointModel: 'VCP160',
      chargePointSerialNumber: 'MP160-GH-KSI-2026001',
      firmwareVersion: 'MP-VCP160-OCPP16J-v2.4.8',
      chargeBoxId: 'CL-KSI-001',
      pileNumber: '19046744073709551615',
      meterType: 'DC-DIN-4Q-160KW',
      location: 'Greenwood Event Center, Kumasi',
    },
  },
];

// Simulation multiplier for testing (1x = real-time, 5x = rapid, 10x = demo turbo)
let SIMULATION_SPEED = 1;

// Tracks the latest real hardware MeterValues anchor per active session for smooth 1s interpolation
const REAL_METER_ANCHORS = new Map<string, { kwh: number; soc: number; atMs: number }>();
// Tracks any user whose heldEscrow > 0 has no active session, so orphaned holds auto-refund cleanly
const ORPHAN_HOLD_FIRST_SEEN = new Map<string, number>();

// Instantiate OCPP 1.6 Edition 2 Central System Engine
function lookupChargerTransaction(
  stationId: string,
  connectorId: number,
  transactionId?: number
): { idTag?: string; meterStartWh?: number; status?: string } | undefined {
  const recent = listChargerTransactions(120);
  const byTx =
    transactionId !== undefined
      ? recent.find((t) => t.stationId === stationId && t.transactionId === transactionId)
      : undefined;
  const match =
    byTx ||
    recent.find(
      (t) =>
        t.stationId === stationId &&
        t.connectorId === connectorId &&
        t.status === 'IN_PROGRESS'
    );
  return match ? { idTag: match.idTag, meterStartWh: match.meterStartWh, status: match.status } : undefined;
}

const ocpp16Engine = new Ocpp16Engine({
  getStations: () => STATIONS,
  getActiveSession: (chargeBoxId, connectorId, transactionId) =>
    chargeBoxId === undefined && connectorId === undefined && transactionId === undefined
      ? ACTIVE_SESSION
      : findActiveSession({ chargeBoxId, connectorId, transactionId, strict: true }),
  lookupChargerTransaction: (stationId, connectorId, transactionId) => {
    const recent = listChargerTransactions(120);
    const byTx =
      transactionId !== undefined
        ? recent.find((t) => t.stationId === stationId && t.transactionId === transactionId)
        : undefined;
    const match =
      byTx ||
      recent.find(
        (t) =>
          t.stationId === stationId &&
          t.connectorId === connectorId &&
          t.status === 'IN_PROGRESS'
      );
    return match ? { idTag: match.idTag, meterStartWh: match.meterStartWh, status: match.status } : undefined;
  },
  onChargerTransactionEvent: (ev) => {
    const stationId = ev.chargeBoxId;
    try {
      if (ev.type === 'START' && ev.transactionId !== undefined) {
        recordChargerStart({
          stationId,
          connectorId: ev.connectorId ?? 1,
          transactionId: ev.transactionId,
          idTag: ev.idTag,
          meterStartWh: ev.meterWh,
          startedAt: ev.timestamp,
          replay: ev.replay,
        });
      } else if (ev.type === 'METER') {
        anchorChargerStartMeter({
          stationId,
          connectorId: ev.connectorId,
          transactionId: ev.transactionId,
          lifetimeWh: ev.meterWh,
        });
      } else if (ev.type === 'STOP' && ev.transactionId !== undefined) {
        const closed = recordChargerStop({
          stationId,
          connectorId: ev.connectorId,
          transactionId: ev.transactionId,
          meterStopWh: ev.meterWh,
          stoppedAt: ev.timestamp,
          reason: ev.reason,
        });
        if (closed && !ev.replay && closed.meterStopWh !== undefined) {
          attachChargerReading({
            stationId,
            connectorId: closed.connectorId,
            transactionId: ev.transactionId,
            meterStartWh: closed.meterStartWh,
            meterStopWh: closed.meterStopWh,
          });
        }
      }
    } catch (err: any) {
      console.warn('[Charger Ledger] event capture warning:', err?.message || err);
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
      atMs: Date.now(),
    });
    absorbMidSessionTopUp(session);
    session.remainingMinutes = computeSessionEtaMinutes(session);
    persistActiveSession(session, Array.from(ACTIVE_SESSIONS.values()), false);
    checkAndTriggerTargetAutoStop(session);
    broadcastLiveUpdate('meter_values');
  },
  getLogs: () => OCPP_LOGS,
  pushLog: (chargeBoxId, direction, action, payload, messageTypeId = 2, uniqueId) => {
    const msg: OcppMessage = {
      id: `ocpp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString(),
      chargeBoxId,
      direction,
      action,
      messageTypeId,
      uniqueId,
      payload,
    };
    OCPP_LOGS.unshift(msg);
    if (OCPP_LOGS.length > 150) OCPP_LOGS.pop();
    const urgent =
      action === 'StartTransaction' ||
      action === 'StopTransaction' ||
      action === 'RemoteStartTransaction' ||
      action === 'RemoteStopTransaction' ||
      action === 'BootNotification' ||
      (action === 'StatusNotification' && payload?.status === 'Faulted');
    appendPersistentOcppEvent(
      {
        id: msg.id,
        timestamp: msg.timestamp,
        chargeBoxId,
        direction,
        action: String(action),
        messageTypeId,
        uniqueId,
        payload,
      },
      urgent
    );
    if (action !== 'Heartbeat') {
      broadcastLiveUpdate(`ocpp_${action}`);
    }
    return msg;
  },
  onSocketLifecycleEvent: (ev) => {
    const id = `ws-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ts = new Date().toISOString();
    const payload = {
      remoteAddress: ev.remoteAddress,
      reason: ev.reason,
      closeCode: ev.closeCode,
      durationSeconds: ev.durationSeconds,
      hadActiveSessions: ev.hadActiveSessions,
      subprotocol: ev.subprotocol,
    };
    OCPP_LOGS.unshift({
      id,
      timestamp: ts,
      chargeBoxId: ev.chargeBoxId,
      direction: 'INCOMING',
      action: ev.type as any,
      messageTypeId: 2,
      payload,
    });
    if (OCPP_LOGS.length > 150) OCPP_LOGS.pop();
    appendPersistentOcppEvent(
      {
        id,
        timestamp: ts,
        chargeBoxId: ev.chargeBoxId,
        direction: 'SYSTEM',
        action: ev.type,
        payload,
      },
      true
    );
    console.log(
      `[OCPP Socket] ${ev.type} ${ev.chargeBoxId} (${ev.remoteAddress}) reason=${ev.reason || 'n/a'} dur=${ev.durationSeconds ?? 0}s active=${ev.hadActiveSessions ?? 0}`
    );
    if (ev.type === 'WS_CONNECTED') {
      STATION_OFFLINE_SINCE.delete(ev.chargeBoxId);
    } else if (ev.type === 'WS_DISCONNECTED') {
      if (ev.reason === 'OCPP_HEARTBEAT_TIMEOUT') {
        STATION_OFFLINE_SINCE.set(ev.chargeBoxId, Date.now());
        // Charger sent zero OCPP frames for >95s (power outage / dead charger):
        // settle any active hardware sessions on this offline station immediately so they
        // never stay "Live Charging" while the station shows Offline.
        for (const ses of Array.from(ACTIVE_SESSIONS.values())) {
          if (ses.stationId === ev.chargeBoxId && ses.isRealHardware) {
            console.warn(
              `[Offline Session Guard] Settling session ${ses.sessionId} (tx=${ses.transactionId}) on offline ${ev.chargeBoxId} Outlet ${ses.connectorId} after OCPP_HEARTBEAT_TIMEOUT.`
            );
            REAL_METER_ANCHORS.delete(ses.sessionId);
            finalizeAndSettleSession(ses, 'PowerLoss', ses.meterStopWh);
          }
        }
      } else if (ev.reason === 'STATION_MARKED_OFFLINE') {
        if (!STATION_OFFLINE_SINCE.has(ev.chargeBoxId)) {
          STATION_OFFLINE_SINCE.set(ev.chargeBoxId, Date.now());
        }
      }
    }
    broadcastLiveUpdate(ev.type.toLowerCase());
  },
  onRemoteStartSession: ({ station, connectorId, idTag, transactionId }) => {
    const connector =
      station.connectors.find((c) => c.connectorId === connectorId || c.id === connectorId) ||
      station.connectors[0];
    connector.status = 'Charging';
    connector.errorCode = 'NoError';
    connector.currentPowerKw = Math.min(connector.maxPowerKw, 120);
    connector.reservedByIdTag = undefined;
    connector.reservationId = undefined;
    connector.reservationExpiryDate = undefined;

    // If an app-initiated session is already waiting on this exact station + connector,
    // bind the physical charger's real OCPP transactionId without wiping driverPhone/targetKwh/escrow.
    const existing = findActiveSession({
      stationId: station.stationId,
      connectorId: connector.connectorId,
    });
    if (existing && existing.stationId === station.stationId && existing.connectorId === connector.connectorId) {
      existing.transactionId = transactionId;
      existing.idTag = idTag || existing.idTag;
      existing.status = 'Charging';
      persistActiveSession(existing, Array.from(ACTIVE_SESSIONS.values()), true);
      return existing;
    }

    // Recover driver identity & active escrow hold from sanitized OCPP idTag (WP<9-digit-phone>)
    // so a restarted server or MeterValues recovery NEVER disconnects the driver from their live session!
    const wpTagMatch = String(idTag || '').match(/^WP(\d{9})$/i);
    const driverPhone = wpTagMatch ? `+233${wpTagMatch[1]}` : '';
    const recoveredProfile = driverPhone ? getUserProfile(driverPhone) : undefined;
    const recoveredHold = Number((recoveredProfile?.heldEscrow || 0).toFixed(2));
    const wallet = getUserWallet(driverPhone);
    const hasRealSocket = ocpp16Engine
      .getConnectedChargePoints()
      .some((cp) => cp.chargeBoxId === station.stationId);
    const voltageV = hasRealSocket ? 0 : 400.4;
    const currentPowerKw = hasRealSocket ? 0 : Math.min(connector.maxPowerKw, 120);
    const currentA = voltageV > 0 ? Number(((currentPowerKw * 1000) / voltageV).toFixed(1)) : 0;
    const meterStartWh = hasRealSocket ? 0 : 142500;
    const stationRate = connector.tariffPerKwh || 5.0;
    const effectiveTariff = Number(
      (recoveredProfile?.customTariffPerKwh && recoveredProfile.customTariffPerKwh > 0
        ? Math.min(recoveredProfile.customTariffPerKwh, stationRate)
        : stationRate
      ).toFixed(2)
    );

    const created: ActiveTelemetrySession = {
      sessionId: `ses-${Date.now()}`,
      transactionId,
      stationId: station.stationId,
      stationName: station.name,
      chargeBoxId: station.stationId,
      connectorId: connector.connectorId,
      connectorLabel: connector.label || (connector.connectorId === 1 ? 'Outlet A' : 'Outlet B'),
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
      currency: 'GHS',
      preauthHoldAmount: recoveredHold,
      status: 'Charging',
      meterValuesLog: [
        {
          timestamp: new Date().toISOString(),
          soc: hasRealSocket ? 0 : 28,
          powerKw: currentPowerKw,
          kwhTotal: hasRealSocket ? 0 : 0.05,
        },
      ],
    };
    putActiveSession(created);
    return created;
  },
  onRemoteStopSession: ({ chargeBoxId, connectorId, transactionId, idTag, reason, meterStopWh }) => {
    const target = findActiveSession({ chargeBoxId, connectorId, transactionId, strict: true });
    if (!target) {
      // If a charger faulted or stopped a session whose in-memory state was missing, release any stuck escrow for idTag
      const m = String(idTag || '').match(/^WP(\d{9})$/);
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
            stationName: chargeBoxId === 'CL-KSI-002' ? 'Wilpower Station 2' : 'Wilpower Station 1',
          });
          console.log(`[Escrow Guard] Released stuck GH₵ ${u.heldEscrow.toFixed(2)} hold for ${phone} after unmatched StopTransaction (${reason}).`);
        }
      }
      return { session: null, totalCostGhs: 0 };
    }
    REAL_METER_ANCHORS.delete(target.sessionId);
    const result = finalizeAndSettleSession(target, reason, meterStopWh);
    return { session: result.session, totalCostGhs: result.actualCost };
  },
});

// Background session ticker: updates simulated sessions and monitors real hardware target limits
setInterval(() => {
  for (const session of Array.from(ACTIVE_SESSIONS.values())) {
    if (session.status !== 'Charging') continue;
    // elapsedSeconds increments below only when station is online

    const isRealHardwareSession =
      Boolean(session.isRealHardware) ||
      ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === session.stationId);

    const currentStation = STATIONS.find((st) => st.stationId === session.stationId);
    // If a real-hardware station is currently OFFLINE (power outage / dead connection),
    // NEVER increment elapsed time or kWh; settle cleanly once offline > 30s so no ghost session stays live.
    if (isRealHardwareSession && currentStation && !currentStation.isOnline) {
      const offlineSince = STATION_OFFLINE_SINCE.get(session.stationId) || Date.now();
      if (!STATION_OFFLINE_SINCE.has(session.stationId)) {
        STATION_OFFLINE_SINCE.set(session.stationId, offlineSince);
      }
      if (Date.now() - offlineSince >= 30_000) {
        console.warn(
          `[Offline Session Guard] Auto-settling session ${session.sessionId} (tx=${session.transactionId}) on offline ${session.stationId} Outlet ${session.connectorId} after >30s offline.`
        );
        REAL_METER_ANCHORS.delete(session.sessionId);
        finalizeAndSettleSession(session, 'PowerLoss', session.meterStopWh);
      }
      continue;
    }
    session.elapsedSeconds += 1;
    const connector = currentStation?.connectors.find((c) => c.connectorId === session.connectorId);
    const rate = session.tariffPerKwh || connector?.tariffPerKwh || 5.0;
    session.tariffPerKwh = rate;

    // ONLY synthesize power/voltage/current/kWh when NO physical OCPP charger WebSocket is attached
    if (!isRealHardwareSession) {
      if (session.currentSocPercent > 80) {
        const taperRatio = Math.max(0.25, (100 - session.currentSocPercent) / 20);
        session.currentPowerKw = Math.round(session.currentPowerKw * taperRatio * 10) / 10;
      }
      const kwhAdded = (session.currentPowerKw / 3600) * SIMULATION_SPEED;
      session.kwhDelivered = +(session.kwhDelivered + kwhAdded).toFixed(4);
      session.meterStopWh = Math.round((session.meterStartWh || 142500) + session.kwhDelivered * 1000);
      session.voltageV = +(401.2 + Math.sin(session.elapsedSeconds / 2) * 1.8).toFixed(1);
      session.currentA = +((session.currentPowerKw * 1000) / session.voltageV).toFixed(1);
      session.temperatureC = +(
        34.2 +
        Math.min(9.5, session.elapsedSeconds * 0.03) +
        Math.sin(session.elapsedSeconds / 4) * 0.4
      ).toFixed(1);

      const targetCapacity = 75;
      const socIncrement = (kwhAdded / targetCapacity) * 100;
      if (session.currentSocPercent < session.targetSocPercent) {
        session.currentSocPercent = Math.min(
          session.targetSocPercent,
          +(session.currentSocPercent + socIncrement).toFixed(2)
        );
      }
      session.accruedCost = +(session.kwhDelivered * rate).toFixed(2);
    } else if (session.currentPowerKw > 0.5) {
      // Smooth 1-second power-based interpolation between 10s hardware MeterValues packets
      // Strictly capped to max 12s since last real MeterValues anchor so it never drifts from the physical DC meter
      const anchor = REAL_METER_ANCHORS.get(session.sessionId);
      const baseKwh = anchor ? anchor.kwh : session.kwhDelivered;
      const secsSinceAnchor = anchor ? Math.min(12, Math.max(0, (Date.now() - anchor.atMs) / 1000)) : 1;
      const addedSinceAnchor = (session.currentPowerKw * secsSinceAnchor) / 3600;
      const estimatedKwh = Number((baseKwh + addedSinceAnchor).toFixed(3));
      const boundedKwh = session.targetKwh ? Math.min(session.targetKwh, estimatedKwh) : estimatedKwh;
      if (boundedKwh > session.kwhDelivered) {
        session.kwhDelivered = boundedKwh;
        session.accruedCost = Number((session.kwhDelivered * rate).toFixed(2));
      }
      if (anchor && anchor.soc > 0 && anchor.soc < 100) {
        const driverProf = session.driverPhone ? getUserProfile(session.driverPhone) : undefined;
        const batteryKwh = Number(driverProf?.registeredVehicles?.[0]?.batteryCapacityKwh || 65);
        const estimatedSoc = Math.min(100, Number((anchor.soc + (addedSinceAnchor / batteryKwh) * 100).toFixed(2)));
        if (estimatedSoc > session.currentSocPercent) {
          session.currentSocPercent = estimatedSoc;
        }
      }
    }

    // Estimate remaining minutes accurately (car battery target OR wallet balance limit)
    absorbMidSessionTopUp(session);
    session.remainingMinutes = computeSessionEtaMinutes(session);

    const driverWallet = session.driverPhone
      ? getUserWallet(session.driverPhone)
      : { availableBalance: 0, heldBalance: 0 };
    session.cardBalanceGhs = Number(
      Math.max(0, driverWallet.availableBalance + driverWallet.heldBalance - session.accruedCost).toFixed(2)
    );

    // Automatically stop physical or simulated charger when chosen target kWh / budget is reached
    checkAndTriggerTargetAutoStop(session);

    // Simulated periodic MeterValues log (only when no physical charger is sending real frames)
    if (!isRealHardwareSession && session.elapsedSeconds % 3 === 0) {
      session.meterValuesLog.push({
        timestamp: new Date().toISOString(),
        soc: Math.round(session.currentSocPercent * 10) / 10,
        powerKw: Math.round(session.currentPowerKw * 10) / 10,
        kwhTotal: Math.round(session.kwhDelivered * 1000) / 1000,
      });
      if (session.meterValuesLog.length > 30) {
        session.meterValuesLog.shift();
      }
    }
  }

  // Every 15 seconds, verify actual charger & transaction status before releasing any orphaned heldEscrow
  // Every 15 seconds, clean up dead/phantom hardware sessions AND verify before releasing orphaned heldEscrow
  if (Math.floor(Date.now() / 1000) % 15 === 0) {
    const checkNowMs = Date.now();
    for (const ses of Array.from(ACTIVE_SESSIONS.values())) {
      if (!ses.isRealHardware) continue;
      const st = STATIONS.find((s) => s.stationId === ses.stationId);
      const conn = st?.connectors.find((c) => c.connectorId === ses.connectorId);
      // 1. If chargerLedger already recorded StopTransaction for this exact transactionId,
      //    discard the phantom duplicate immediately WITHOUT double-billing!
      const ledgerRec = ses.transactionId
        ? lookupChargerTransaction(ses.stationId, ses.connectorId, ses.transactionId)
        : undefined;
      if (ledgerRec?.status === 'STOPPED') {
        console.warn(
          `[Phantom Session Guard] Purging already-stopped session ${ses.sessionId} (tx=${ses.transactionId}) on ${ses.stationId} Outlet ${ses.connectorId}.`
        );
        ocpp16Engine.markTransactionStopped(ses.stationId, ses.transactionId);
        REAL_METER_ANCHORS.delete(ses.sessionId);
        if (conn) {
          conn.status = 'Available';
          conn.currentPowerKw = 0;
        }
        deleteActiveSession(ses);
        broadcastLiveUpdate('phantom_session_purged');
        continue;
      }
      // 2. If station is online, check for stale telemetry (connector idle or >3 min with zero MeterValues)
      if (st?.isOnline) {
        const lastAnchorMs =
          REAL_METER_ANCHORS.get(ses.sessionId)?.atMs ||
          ocpp16Engine.getLastLiveMeterValuesAt(ses.stationId, ses.connectorId) ||
          ses.startTime;
        const silenceMs = checkNowMs - lastAnchorMs;
        const connIdle = conn?.status === 'Available' || conn?.status === 'Faulted' || conn?.status === 'Unavailable';
        if ((connIdle && silenceMs > 45_000) || silenceMs > 180_000) {
          console.warn(
            `[Stale Session Guard] Closing stale hardware session ${ses.sessionId} (tx=${ses.transactionId}) on ${ses.stationId} Outlet ${ses.connectorId} (conn=${conn?.status}, silent=${Math.round(silenceMs / 1000)}s).`
          );
          REAL_METER_ANCHORS.delete(ses.sessionId);
          finalizeAndSettleSession(ses, conn?.status === 'Faulted' ? 'Other' : 'PowerLoss', ses.meterStopWh);
          continue;
        }
      }
    }
    const activePhones = new Set(
      Array.from(ACTIVE_SESSIONS.values())
        .map((s) => (s.driverPhone ? normalizeGhanaPhoneNumber(s.driverPhone) : ''))
        .filter(Boolean)
    );
    const openChargerTxTags = new Set(
      listChargerTransactions(60)
        .filter((t) => t.status === 'IN_PROGRESS' && t.idTag && STATIONS.some((st) => st.stationId === t.stationId && st.isOnline))
        .map((t) => String(t.idTag))
    );
    const anyChargerActivelyCharging = STATIONS.some((st) =>
      st.connectors.some(
        (c) =>
          c.status === 'Charging' ||
          c.status === 'SuspendedEV' ||
          c.status === 'SuspendedEVSE' ||
          c.status === 'Finishing'
      )
    );
    const nowMs = Date.now();
    for (const u of getAllUsers()) {
      const phone = normalizeGhanaPhoneNumber(u.phoneNumber);
      const userIdTag = sanitizeOcppIdTag(phone);
      const hasOpenChargerTx = openChargerTxTags.has(userIdTag);
      const hasLiveSession = activePhones.has(phone);
      // NEVER release escrow while a live session or open charger transaction exists for this driver
      if ((u.heldEscrow || 0) > 0 && !hasLiveSession && !hasOpenChargerTx) {
        const firstSeen = ORPHAN_HOLD_FIRST_SEEN.get(phone);
        if (!firstSeen) {
          ORPHAN_HOLD_FIRST_SEEN.set(phone, nowMs);
        } else if (nowMs - firstSeen >= 120_000) {
          const stuckAmt = u.heldEscrow;
          settleAndReleaseEscrow(phone, 0, stuckAmt, {
            sessionId: `auto-release-${nowMs}`,
            kwhDelivered: 0,
            stationName: 'Wilpower Station 1',
          });
          ORPHAN_HOLD_FIRST_SEEN.delete(phone);
          console.log(
            `[Escrow Guard] Verified zero active/open charger transactions for ${phone} (>120s). Returned orphaned GH₵ ${stuckAmt.toFixed(2)} hold.`
          );
        }
      } else {
        ORPHAN_HOLD_FIRST_SEEN.delete(phone);
      }
    }
  }
}, 1000);

// --- API ROUTES ---

// Health
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'xcharge-ev-backend',
    citrineOsBridge: 'CONNECTED',
    ocppVersion: 'OCPP 1.6J Edition 2 / 2.0.1',
    activeSessions: getLiveOnlineActiveSessions().length,
    greenwoodStatus: STATIONS[0]?.isOnline ? 'ONLINE' : 'OFFLINE',
    database: getActiveDatabaseMode(),
  });
});

// --- ISOLATED WILPOWER ADMIN PORTAL ---
app.get('/api/admin/auth/config', (_req, res) => {
  res.json(adminDevelopmentInfo());
});

app.post('/api/admin/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  const admin = authenticateAdmin(String(email || ''), String(password || ''));
  if (!admin) {
    res.status(401).json({ success: false, error: 'Invalid administrator credentials.' });
    return;
  }
  setAdminCookie(res, issueAdminSession(admin));
  res.json({ success: true, admin });
});

app.post('/api/admin/auth/change-password', requireAdmin, (req, res) => {
  const admin = readAdminSession(req);
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (!admin) {
    res.status(401).json({ error: 'Admin authentication required.' });
    return;
  }
  if (newPassword.length < 12) {
    res.status(400).json({ error: 'New password must be at least 12 characters.' });
    return;
  }
  const updatedAdmin = changeAdminPassword(admin, currentPassword, newPassword);
  if (!updatedAdmin) {
    res.status(400).json({ error: 'Current password is incorrect or the new password could not be saved.' });
    return;
  }
  setAdminCookie(res, issueAdminSession(updatedAdmin));
  res.json({ success: true, admin: updatedAdmin });
});

app.get('/api/admin/auth/me', requireAdmin, (req, res) => {
  res.json({ authenticated: true, admin: readAdminSession(req) });
});

app.post('/api/admin/auth/logout', (_req, res) => {
  clearAdminCookie(res);
  res.json({ success: true });
});

app.get('/api/admin/overview', requireAdmin, (req, res) => {
  const connectors = STATIONS.flatMap((station) => station.connectors);
  const availableConnectors = STATIONS.filter((station) => station.isOnline)
    .flatMap((station) => station.connectors)
    .filter((connector) => connector.status === 'Available').length;
  const allActiveSessions = getLiveOnlineActiveSessions();
  const activeSessions = allActiveSessions.length;
  const sessionCost = Number(
    allActiveSessions.reduce((sum, s) => sum + Number(s.accruedCost || 0), 0).toFixed(2)
  );
  const liveKwhDelivered = Number(
    allActiveSessions.reduce((sum, s) => sum + Number(s.kwhDelivered || 0), 0).toFixed(2)
  );
  const allUsers = getAllUsers();
  const userNameByPhone = new Map<string, string>();
  for (const u of allUsers) {
    if (u.phoneNumber) {
      userNameByPhone.set(normalizeGhanaPhoneNumber(u.phoneNumber), u.displayName || u.phoneNumber);
    }
  }
  const activeSessionsList = allActiveSessions.map((s) => {
    const normPhone = s.driverPhone ? normalizeGhanaPhoneNumber(s.driverPhone) : '';
    return {
      sessionId: s.sessionId,
      transactionId: s.transactionId,
      stationId: s.stationId,
      stationName: s.stationName || (s.stationId === 'CL-KSI-002' ? 'Wilpower Station 2' : 'Wilpower Station 1'),
      connectorId: s.connectorId,
      connectorLabel: s.connectorLabel || `Outlet ${s.connectorId === 2 ? 'B' : 'A'}`,
      driverPhone: normPhone || s.driverPhone || '',
      driverName: (normPhone && userNameByPhone.get(normPhone)) || s.idTag || 'Guest / RFID',
      currentPowerKw: Number((s.currentPowerKw || 0).toFixed(1)),
      kwhDelivered: Number((s.kwhDelivered || 0).toFixed(2)),
      currentSocPercent: Math.round(s.currentSocPercent || 0),
      accruedCost: Number((s.accruedCost || 0).toFixed(2)),
      preauthHoldAmount: Number((s.preauthHoldAmount || 0).toFixed(2)),
      elapsedSeconds: s.elapsedSeconds || 0,
      remainingMinutes: s.remainingMinutes || 0,
      status: s.status,
    };
  });
  const recentChargingHistory = allUsers
    .flatMap((u) =>
      (u.transactions || [])
        .filter((t) => t.type === 'CHARGE_SETTLEMENT')
        .map((t) => ({
          id: t.id,
          timestamp: t.timestamp,
          driverName: u.displayName || u.phoneNumber,
          driverPhone: u.phoneNumber,
          kwhDelivered: extractTransactionKwh(t),
          amountGhs: Number(t.amount || 0),
          stationName: t.stationName || 'Greenwood Event Center',
          reference: t.reference,
          description: t.description,
        }))
    )
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const recentPaymentHistory = allUsers
    .flatMap((u) =>
      (u.transactions || [])
        .filter((t) => t.type === 'TOPUP')
        .map((t) => ({
          id: t.id,
          timestamp: t.timestamp,
          driverName: u.displayName || u.phoneNumber,
          driverPhone: u.phoneNumber,
          paymentPhoneNumber: u.paymentPhoneNumber || u.phoneNumber,
          amountGhs: Number(t.amount || 0),
          provider: t.provider || 'MOMO',
          status: t.status || 'SUCCESS',
          reference: t.reference,
          description: t.description,
        }))
    )
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const totalKwhDispensed = Number(
    (
      recentChargingHistory.reduce((sum, item) => sum + item.kwhDelivered, 0) +
      (ACTIVE_SESSION?.kwhDelivered || 0)
    ).toFixed(2)
  );
  const totalRevenueGhs = Number(
    recentChargingHistory.reduce((sum, item) => sum + item.amountGhs, 0).toFixed(2)
  );
  const totalTopupsGhs = Number(
    recentPaymentHistory.reduce((sum, item) => sum + item.amountGhs, 0).toFixed(2)
  );

  res.json({
    generatedAt: new Date().toISOString(),
    stations: {
      total: STATIONS.length,
      online: STATIONS.filter((station) => station.isOnline).length,
      offline: STATIONS.filter((station) => !station.isOnline).length,
    },
    connectors: {
      total: connectors.length,
      available: availableConnectors,
      occupied: connectors.length - availableConnectors,
    },
    energy: (() => {
      const rev = buildChargingRevenueDashboard(allUsers, getLiveOnlineActiveSessions(), 'all', [], getAllAdminRefunds());
      return {
        totalKwhDispensed: Number((rev.windows.allTime.kwhDelivered + rev.reconciliation.liveAccruingKwh).toFixed(2)),
        totalCompletedSessions: rev.windows.allTime.sessions,
        totalRevenueGhs: rev.windows.allTime.revenueGhs,
        todayRevenueGhs: rev.windows.today.revenueGhs,
        totalTopupsGhs: rev.reconciliation.totalWalletDepositsGhs,
        totalPaymentsCount: rev.reconciliation.totalDepositsCount,
        unspentCustomerBalancesGhs: rev.reconciliation.unspentCustomerBalancesGhs,
      };
    })(),
    recentChargingHistory: recentChargingHistory.slice(0, 15),
    recentPaymentHistory: recentPaymentHistory.slice(0, 15),
    sessions: {
      active: activeSessions,
      currentCost: sessionCost,
      kwhDelivered: liveKwhDelivered,
      activeSession: allActiveSessions[0] || null,
      activeSessionsList,
    },
    network: {
      health: 'ok',
      citrineOsBridge: 'CONNECTED',
      ocppVersion: 'OCPP 1.6J Edition 2',
      connectedSockets: ocpp16Engine.getConnectedChargePoints().length,
    },
    commissioning: MAXPOWER_VCP160_COMMISSIONING,
    ocppStatus: ocpp16Engine.getStatusSnapshot(req.get('host'), typeof req.query.chargeBoxId === 'string' ? req.query.chargeBoxId : undefined),
    alerts: OCPP_LOGS.filter(
      (log) => log.action === 'StatusNotification' && log.payload?.status === 'Faulted'
    ).slice(0, 8),
  });
});

app.get('/api/admin/revenue', requireAdmin, (req, res) => {
  const rawPeriod = String(req.query.period || 'all').toLowerCase();
  const period: RevenuePeriod =
    rawPeriod === 'today' || rawPeriod === '7d' || rawPeriod === '30d' ? rawPeriod : 'all';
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
      batches: listImportBatches(),
    },
    refunds: getAllAdminRefunds().slice(0, 120),
    refundSummary: getRefundSummary(),
  });
});

// ==========================================
// ADMIN REFUND SYSTEM (WALLET REFUND + PAYSTACK MOMO/CARD REVERSAL)
// ==========================================
app.get('/api/admin/refunds', requireAdmin, (_req, res) => {
  res.json({
    refunds: getAllAdminRefunds().slice(0, 200),
    summary: getRefundSummary(),
  });
});

app.post(
  '/api/admin/refunds/wallet',
  requireAdminRole('super_admin', 'network_operator', 'finance_manager'),
  (req, res) => {
    const admin = readAdminSession(req);
    const rawPhone = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber.trim() : '';
    const amountGhs = Number(req.body?.amountGhs ?? req.body?.amount);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 180) : '';
    const recordId = typeof req.body?.recordId === 'string' ? req.body.recordId.trim() : undefined;
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : undefined;
    const stationName = typeof req.body?.stationName === 'string' ? req.body.stationName.trim() : undefined;

    if (!rawPhone) {
      return res.status(400).json({ error: 'Driver phone number is required.' });
    }
    if (!Number.isFinite(amountGhs) || amountGhs <= 0 || amountGhs > 50000) {
      return res.status(400).json({ error: 'Enter a valid refund amount between GH₵ 0.01 and GH₵ 50,000.' });
    }
    if (reason.length < 4) {
      return res.status(400).json({ error: 'Please enter a short reason for this refund (at least 4 characters).' });
    }

    const user = getUserProfile(rawPhone);
    if (!user) {
      return res.status(404).json({ error: 'Customer account not found.' });
    }

    const safeAmt = Number(amountGhs.toFixed(2));
    let resolvedStation = stationName;

    // If refunding a specific charging session/record, enforce strict <= 100% cap to prevent double/over-refunding
    if (recordId || sessionId) {
      const matchedRec = getAllChargingRecords().find(
        (r) =>
          (recordId && r.id === recordId) ||
          (sessionId && (r.sessionId === sessionId || r.reference === sessionId))
      );
      const matchedTx = !matchedRec
        ? (user.transactions || []).find(
            (t) =>
              t.type === 'CHARGE_SETTLEMENT' &&
              ((recordId && (t.id === recordId || `tx-${t.reference || t.id}` === recordId)) ||
                (sessionId && (t.reference === sessionId || t.id === sessionId)))
          )
        : undefined;
      const originalAmount = matchedRec
        ? Number(matchedRec.amountGhs || 0)
        : matchedTx
        ? Number(matchedTx.amount || 0)
        : undefined;
      if (originalAmount !== undefined && originalAmount > 0) {
        const alreadyRefunded = getRefundedAmountForRecord(
          matchedRec?.id || recordId,
          matchedRec?.sessionId || sessionId
        );
        const remainingRefundable = Number(Math.max(0, originalAmount - alreadyRefunded).toFixed(2));
        if (remainingRefundable <= 0) {
          return res.status(409).json({
            error: `This charging session (GH₵ ${originalAmount.toFixed(2)}) has already been fully refunded.`,
          });
        }
        if (safeAmt > remainingRefundable + 0.001) {
          return res.status(400).json({
            error: `Maximum refundable amount for this session is GH₵ ${remainingRefundable.toFixed(2)} (already refunded GH₵ ${alreadyRefunded.toFixed(2)} of GH₵ ${originalAmount.toFixed(2)}).`,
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
        refundType: 'WALLET_REFUND',
        driverPhone: updatedUser.phoneNumber,
        driverName: updatedUser.displayName || updatedUser.phoneNumber,
        amountGhs: safeAmt,
        reason,
        sourceRecordId: recordId,
        sourceSessionId: sessionId,
        stationName: resolvedStation,
        adminName: admin?.displayName || 'Admin',
        adminEmail: admin?.email || 'admin@wilpowerevhub.com',
        status: 'COMPLETED',
      });
      syncActiveSessionsForDriverWallet(updatedUser.phoneNumber, safeAmt);
      broadcastLiveUpdate('admin_refund');
      return res.json({
        success: true,
        refund: refundRecord,
        user: updatedUser,
        message: `Refunded GH₵ ${safeAmt.toFixed(2)} to ${updatedUser.displayName || updatedUser.phoneNumber}'s Wilpower wallet.`,
      });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Unable to process wallet refund.' });
    }
  }
);

app.post(
  '/api/admin/refunds/paystack',
  requireAdminRole('super_admin', 'network_operator', 'finance_manager'),
  async (req, res) => {
    const admin = readAdminSession(req);
    const rawPhone = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber.trim() : '';
    const paystackReference =
      typeof req.body?.paystackReference === 'string' ? req.body.paystackReference.trim() : '';
    const amountGhs = Number(req.body?.amountGhs ?? req.body?.amount);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 180) : '';

    if (!rawPhone || !paystackReference) {
      return res.status(400).json({ error: 'Driver phone number and Paystack payment reference are required.' });
    }
    if (!Number.isFinite(amountGhs) || amountGhs <= 0 || amountGhs > 50000) {
      return res.status(400).json({ error: 'Enter a valid refund amount between GH₵ 0.01 and GH₵ 50,000.' });
    }
    if (reason.length < 4) {
      return res.status(400).json({ error: 'Please enter a short reason for this Paystack refund.' });
    }

    const user = getUserProfile(rawPhone);
    if (!user) {
      return res.status(404).json({ error: 'Customer account not found.' });
    }

    const safeAmt = Number(amountGhs.toFixed(2));
    const origTopup = (user.transactions || []).find(
      (t) => t.type === 'TOPUP' && t.reference === paystackReference
    );
    if (!origTopup) {
      return res.status(404).json({ error: 'Original Paystack deposit was not found on this customer account.' });
    }
    if (/^ADMIN-(ADJ|CREDIT)/i.test(paystackReference)) {
      return res.status(400).json({
        error: 'Manual admin credits cannot be reversed via Paystack. Adjust the wallet balance instead.',
      });
    }

    const alreadyReversed = getRefundedAmountForPaystackRef(paystackReference);
    const maxForTopup = Number(Math.max(0, Number(origTopup.amount || 0) - alreadyReversed).toFixed(2));
    if (maxForTopup <= 0) {
      return res.status(409).json({ error: 'This Paystack payment has already been fully refunded.' });
    }
    if (safeAmt > maxForTopup + 0.001) {
      return res.status(400).json({
        error: `Maximum Paystack refund for this deposit is GH₵ ${maxForTopup.toFixed(2)}.`,
      });
    }

    const availableWallet = Number(Math.max(0, Number(user.walletBalance || 0)).toFixed(2));
    if (safeAmt > availableWallet + 0.001) {
      return res.status(400).json({
        error: `Driver only has GH₵ ${availableWallet.toFixed(2)} available in their wallet. You can only reverse up to GH₵ ${availableWallet.toFixed(2)} back to MoMo/Card (or refund a disputed charging session to their wallet first).`,
      });
    }

    try {
      const psRes = await createPaystackRefund({
        transactionReference: paystackReference,
        amountGhs: safeAmt,
        customerNote: `Wilpower Refund: ${reason}`,
        merchantNote: `Admin ${admin?.email || 'admin'} refunded ${user.phoneNumber}: ${reason}`,
      });
      const refCode = `RFD-PS-${psRes.refundId}`;
      const updatedUser = debitUserWalletForPaystackRefund(
        user.phoneNumber,
        safeAmt,
        `${reason} (Ref: ${paystackReference})`,
        refCode
      );
      const refundRecord = recordAdminRefund({
        refundType: 'PAYSTACK_REVERSAL',
        driverPhone: updatedUser.phoneNumber,
        driverName: updatedUser.displayName || updatedUser.phoneNumber,
        amountGhs: safeAmt,
        reason,
        paystackReference,
        paystackRefundId: psRes.refundId,
        adminName: admin?.displayName || 'Admin',
        adminEmail: admin?.email || 'admin@wilpowerevhub.com',
        status: psRes.status === 'processed' ? 'COMPLETED' : 'PENDING_PAYSTACK',
      });
      broadcastLiveUpdate('admin_refund');
      return res.json({
        success: true,
        refund: refundRecord,
        paystack: psRes,
        user: updatedUser,
        message: `Submitted Paystack refund of GH₵ ${safeAmt.toFixed(2)} back to MoMo / Card (Paystack Refund #${psRes.refundId}) and deducted from driver wallet.`,
      });
    } catch (err: any) {
      return res.status(502).json({
        error: err?.message || 'Paystack declined the refund request. Driver wallet was not changed.',
      });
    }
  }
);


// Historical import: display-only records from an authorized source. Never touches wallets or SMS.
app.post('/api/admin/charger-ledger/import', requireAdmin, (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
  const stationId = typeof req.body?.stationId === 'string' ? req.body.stationId.trim() : '';
  const meterUnit = req.body?.meterUnit === 'Wh' ? 'Wh' : req.body?.meterUnit === 'kWh' ? 'kWh' : null;
  const originalSource = typeof req.body?.originalSource === 'string' ? req.body.originalSource.trim().slice(0, 120) : '';
  if (!rows || rows.length === 0 || rows.length > 5000) {
    res.status(400).json({ error: 'Provide between 1 and 5000 rows.' });
    return;
  }
  if (!STATIONS.some((st) => st.stationId === stationId)) {
    res.status(400).json({ error: 'Choose a valid station.' });
    return;
  }
  if (!meterUnit) {
    res.status(400).json({ error: 'State whether the meter columns are in kWh or Wh.' });
    return;
  }
  if (!originalSource) {
    res.status(400).json({ error: 'Say where these records came from.' });
    return;
  }
  const result = importHistoricalChargerRecords({
    rows,
    stationId,
    meterUnit,
    originalSource,
    label: typeof req.body?.label === 'string' ? req.body.label : undefined,
    dryRun: req.body?.dryRun !== false,
  });
  res.json(result);
});

app.post('/api/admin/charger-ledger/rollback', requireAdmin, (req, res) => {
  const batchId = typeof req.body?.batchId === 'string' ? req.body.batchId.trim() : '';
  const result = batchId ? rollbackImportBatch(batchId) : null;
  if (!result) {
    res.status(404).json({ error: 'Import batch not found or already rolled back.' });
    return;
  }
  res.json({ success: true, ...result });
});

// Read-only: asks the charger which settings and features its firmware reports. Changes nothing.
app.post('/api/admin/charger-ledger/probe', requireAdmin, async (req, res) => {
  const stationId = typeof req.body?.stationId === 'string' ? req.body.stationId.trim() : 'CL-KSI-001';
  const connected = ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === stationId);
  if (!connected) {
    res.status(409).json({ error: 'This charger is not connected right now.' });
    return;
  }
  try {
    const result = await ocpp16Engine.dispatchCentralSystemCommand(stationId, 'GetConfiguration', {});
    res.json({ success: true, response: result.responsePayload });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Charger did not answer.' });
  }
});

app.post('/api/admin/sessions/force-stop', requireAdmin, async (req, res) => {
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
  const stationId = typeof req.body?.stationId === 'string' ? req.body.stationId.trim() : '';
  const connectorId = req.body?.connectorId !== undefined ? Number(req.body.connectorId) : undefined;

  const target = findActiveSession({
    sessionId: sessionId || undefined,
    stationId: stationId || undefined,
    connectorId,
  });
  if (!target) {
    res.status(404).json({ error: 'Active session not found.' });
    return;
  }

  const txId =
    target.transactionId ||
    ocpp16Engine.getLastTransactionId(target.stationId, target.connectorId) ||
    1;
  const hasRealSocket = ocpp16Engine
    .getConnectedChargePoints()
    .some((cp) => cp.chargeBoxId === target.stationId);

  let deliveredViaWebSocket = false;
  if (hasRealSocket) {
    try {
      const cmd = await ocpp16Engine.dispatchCentralSystemCommand(
        target.stationId,
        'RemoteStopTransaction',
        { transactionId: txId }
      );
      deliveredViaWebSocket = cmd.deliveredViaWebSocket;
    } catch {}
  }
  if (!deliveredViaWebSocket) {
    ocpp16Engine.queueRemoteStop(target.stationId, txId);
  }

  const settled = finalizeAndSettleSession(target, 'Remote');
  broadcastLiveUpdate('session_started');
  res.json({
    success: true,
    deliveredViaWebSocket,
    queuedForReconnect: !deliveredViaWebSocket,
    actualCost: settled.actualCost,
    refundedAmount: settled.refundedAmount,
    message: deliveredViaWebSocket
      ? `Stopped ${target.stationName} (${target.connectorLabel}). Charged GH₵ ${settled.actualCost.toFixed(2)}, returned GH₵ ${settled.refundedAmount.toFixed(2)}.`
      : `Session settled (GH₵ ${settled.actualCost.toFixed(2)} charged, GH₵ ${settled.refundedAmount.toFixed(2)} returned). Stop command queued for charger reconnect.`,
  });
});

app.get('/api/admin/stations', requireAdmin, (_req, res) => {
  res.json(STATIONS);
});

app.put('/api/admin/stations/:stationId/tariff', requireAdminRole('super_admin', 'network_operator'), (req, res) => {
  const rawId = decodeURIComponent(req.params.stationId || '');
  const nextTariff = Number(req.body?.tariffPerKwh);
  const connectorId = req.body?.connectorId !== undefined ? Number(req.body.connectorId) : undefined;
  if (!Number.isFinite(nextTariff) || nextTariff <= 0 || nextTariff > 100) {
    res.status(400).json({ error: 'Enter a valid tariff in GH₵/kWh (between 0.01 and 100).' });
    return;
  }
  const station = STATIONS.find((st) => st.id === rawId || st.stationId === rawId);
  if (!station) {
    res.status(404).json({ error: 'Station not found.' });
    return;
  }
  const rounded = Number(nextTariff.toFixed(2));
  const admin = readAdminSession(req);
  saveStationTariff(station, rounded, connectorId, admin?.displayName || 'Admin');
  // If price was lowered (e.g. promo discount), immediately apply lower rate to active sessions on this station
  for (const ses of ACTIVE_SESSIONS.values()) {
    if (
      ses.stationId === station.stationId &&
      (connectorId === undefined || ses.connectorId === connectorId) &&
      rounded < (ses.tariffPerKwh || 5.0)
    ) {
      ses.tariffPerKwh = rounded;
      ses.accruedCost = Number(((ses.kwhDelivered || 0) * rounded).toFixed(2));
      persistActiveSession(ses, Array.from(ACTIVE_SESSIONS.values()), true);
    }
  }
  try {
    ocpp16Engine.changeConfigurationKey('MaxPower.ElectricityPriceGhsPerKwh', rounded.toFixed(2));
  } catch {}
  broadcastLiveUpdate('tariff_updated');
  res.json({ success: true, station, stations: STATIONS, tariffPerKwh: rounded });
});

app.put('/api/admin/tariffs/all', requireAdminRole('super_admin', 'network_operator'), (req, res) => {
  const nextTariff = Number(req.body?.tariffPerKwh);
  if (!Number.isFinite(nextTariff) || nextTariff <= 0 || nextTariff > 100) {
    res.status(400).json({ error: 'Enter a valid tariff in GH₵/kWh (between 0.01 and 100).' });
    return;
  }
  const rounded = Number(nextTariff.toFixed(2));
  const admin = readAdminSession(req);
  saveAllStationsTariff(STATIONS, rounded, admin?.displayName || 'Admin');
  // If lowering price (e.g. holiday promo), apply immediately to active sessions too
  for (const ses of ACTIVE_SESSIONS.values()) {
    if (rounded < (ses.tariffPerKwh || 5.0)) {
      ses.tariffPerKwh = rounded;
      ses.accruedCost = Number(((ses.kwhDelivered || 0) * rounded).toFixed(2));
      persistActiveSession(ses, Array.from(ACTIVE_SESSIONS.values()), true);
    }
  }
  try {
    ocpp16Engine.changeConfigurationKey('MaxPower.ElectricityPriceGhsPerKwh', rounded.toFixed(2));
  } catch {}
  broadcastLiveUpdate('tariff_updated');
  res.json({
    success: true,
    tariffPerKwh: rounded,
    stations: STATIONS,
    message: `All stations updated to GH₵ ${rounded.toFixed(2)}/kWh and saved to database.`,
  });
});

app.get('/api/admin/customers', requireAdmin, (_req, res) => {
  const customers = getAllUsers().map((u) => {
    const txs = Array.isArray(u.transactions) ? u.transactions : [];
    const chargingTxs = txs.filter((t) => t.type === 'CHARGE_SETTLEMENT');
    const paymentTxs = txs.filter((t) => t.type === 'TOPUP');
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
      transactions: txs,
    };
  });
  res.json(customers);
});

app.put('/api/admin/customers/:phone/balance', requireAdminRole('super_admin', 'network_operator', 'finance_manager'), (req, res) => {
  const rawPhone = decodeURIComponent(req.params.phone || '');
  const balance = Number(req.body?.balance);
  if (!Number.isFinite(balance) || balance < 0 || balance > 50000) {
    return res.status(400).json({ error: 'Enter a valid non-negative Ghana Cedi balance.' });
  }
  const note =
    typeof req.body?.note === 'string' && req.body.note.trim()
      ? req.body.note.trim().slice(0, 180)
      : `Admin set wallet balance to GH₵ ${balance.toFixed(2)}`;
  const updated = setUserWalletBalance(rawPhone, balance, note);
  if (!updated) {
    return res.status(404).json({ error: 'Customer account not found.' });
  }
  return res.json({
    success: true,
    user: updated,
    message: `Set ${updated.displayName || updated.phoneNumber}'s wallet balance to GH₵ ${balance.toFixed(2)}.`,
  });
});

app.post('/api/admin/customers/:phone/credit', requireAdminRole('super_admin', 'network_operator', 'finance_manager'), (req, res) => {
  const rawPhone = decodeURIComponent(req.params.phone || '');
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 50000) {
    return res.status(400).json({ error: 'Enter a valid Ghana Cedi amount between GH₵ 0.01 and GH₵ 50,000.' });
  }
  const reference =
    typeof req.body?.reference === 'string' && req.body.reference.trim()
      ? req.body.reference.trim().slice(0, 120)
      : `ADMIN-CREDIT-${Date.now().toString(36).toUpperCase()}`;
  const note =
    typeof req.body?.note === 'string' && req.body.note.trim()
      ? req.body.note.trim().slice(0, 180)
      : `Admin wallet recovery / credit (${reference})`;
  const updated = creditUserWallet(rawPhone, Number(amount.toFixed(2)), note, reference, 'MOMO');
  syncActiveSessionsForDriverWallet(updated.phoneNumber, Number(amount.toFixed(2)));
  return res.json({
    success: true,
    user: updated,
    message: `Credited GH₵ ${amount.toFixed(2)} to ${updated.displayName || updated.phoneNumber}.`,
  });
});

app.put('/api/admin/customers/:phone/tariff', requireAdminRole('super_admin', 'network_operator'), (req, res) => {
  const phone = decodeURIComponent(req.params.phone || '');
  const rawRate = req.body?.customTariffPerKwh;
  const parsed = rawRate === null || rawRate === '' || rawRate === undefined ? undefined : Number(rawRate);
  if (parsed !== undefined && (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100)) {
    res.status(400).json({ error: 'Custom tariff must be between 0.01 and 100 GH₵/kWh, or cleared.' });
    return;
  }
  const updated = updateUserProfile(phone, {
    customTariffPerKwh: parsed !== undefined ? Number(parsed.toFixed(2)) : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: 'Customer account not found.' });
    return;
  }
  res.json({ success: true, customer: updated });
});

// --- SUPPORT TICKETING SYSTEM (DRIVER + ADMIN TWO-WAY REPLIES) ---
app.get('/api/support/tickets', (req, res) => {
  const phone = typeof req.query.phoneNumber === 'string'
    ? req.query.phoneNumber.trim()
    : typeof req.query.phone === 'string'
    ? req.query.phone.trim()
    : '';
  if (!phone) {
    res.status(400).json({ error: 'Registered phone number is required.' });
    return;
  }
  const tickets = getDriverTickets(phone);
  res.json({ tickets });
});

app.post('/api/support/tickets', (req, res) => {
  const { phoneNumber, driverName, driverEmail, category, subject, message } = req.body || {};
  const rawPhone = typeof phoneNumber === 'string' ? phoneNumber.trim() : '';
  const cleanSubject = typeof subject === 'string' ? subject.trim() : '';
  const cleanMessage = typeof message === 'string' ? message.trim() : '';
  if (!rawPhone) {
    res.status(400).json({ error: 'Please sign in with your phone number to submit a ticket.' });
    return;
  }
  if (!cleanSubject || cleanSubject.length < 3) {
    res.status(400).json({ error: 'Please enter a short subject for your support ticket.' });
    return;
  }
  if (!cleanMessage || cleanMessage.length < 5) {
    res.status(400).json({ error: 'Please describe your issue so our team can assist you.' });
    return;
  }
  const profile = getUserProfile(rawPhone);
  const ticket = createSupportTicket({
    driverPhone: rawPhone,
    driverName: driverName || profile?.displayName || 'Wilpower Driver',
    driverEmail: driverEmail || profile?.email || undefined,
    category,
    subject: cleanSubject,
    message: cleanMessage,
  });
  res.status(201).json({ success: true, ticket });
});

app.post('/api/support/tickets/:id/reply', (req, res) => {
  const { phoneNumber, driverName, message } = req.body || {};
  const rawPhone = typeof phoneNumber === 'string' ? phoneNumber.trim() : '';
  const cleanMessage = typeof message === 'string' ? message.trim() : '';
  if (!rawPhone || !cleanMessage) {
    res.status(400).json({ error: 'Phone number and reply message are required.' });
    return;
  }
  const updated = addDriverFollowUp(req.params.id, rawPhone, driverName || '', cleanMessage);
  if (!updated) {
    res.status(404).json({ error: 'Support ticket not found for this account.' });
    return;
  }
  res.json({ success: true, ticket: updated });
});

app.post('/api/support/tickets/:id/read', (req, res) => {
  const rawPhone = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber.trim() : '';
  if (!rawPhone) {
    res.status(400).json({ error: 'Phone number is required.' });
    return;
  }
  const updated = markDriverReadTicket(req.params.id, rawPhone);
  if (!updated) {
    res.status(404).json({ error: 'Support ticket not found.' });
    return;
  }
  res.json({ success: true, ticket: updated });
});

app.get('/api/admin/support/tickets', requireAdmin, (_req, res) => {
  const tickets = getAllSupportTickets();
  res.json({
    tickets,
    summary: {
      total: tickets.length,
      open: tickets.filter((t) => t.status === 'open').length,
      answered: tickets.filter((t) => t.status === 'answered').length,
      resolved: tickets.filter((t) => t.status === 'resolved').length,
      unread: tickets.filter((t) => t.hasUnreadDriverReply).length,
    },
  });
});

app.post('/api/admin/support/tickets/:id/reply', requireAdmin, (req, res) => {
  const admin = (req as any).admin;
  const cleanMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const nextStatus = (req.body?.status === 'resolved' ? 'resolved' : 'answered') as TicketStatus;
  if (!cleanMessage) {
    res.status(400).json({ error: 'Reply message cannot be empty.' });
    return;
  }
  const updated = addAdminReply(
    req.params.id,
    admin?.displayName || 'Wilpower Support',
    cleanMessage,
    nextStatus
  );
  if (!updated) {
    res.status(404).json({ error: 'Support ticket not found.' });
    return;
  }
  res.json({ success: true, ticket: updated });
});

app.patch('/api/admin/support/tickets/:id/status', requireAdmin, (req, res) => {
  const status = req.body?.status as TicketStatus;
  if (!['open', 'answered', 'resolved'].includes(status)) {
    res.status(400).json({ error: 'Status must be open, answered, or resolved.' });
    return;
  }
  const updated = updateTicketStatus(req.params.id, status);
  if (!updated) {
    res.status(404).json({ error: 'Support ticket not found.' });
    return;
  }
  res.json({ success: true, ticket: updated });
});

app.get('/api/admin/ocpp/logs', requireAdmin, (_req, res) => {
  const persisted = getPersistentOcppEvents(150);
  res.json(persisted.length > 0 ? persisted : OCPP_LOGS);
});

app.post('/api/admin/ocpp/command', requireAdmin, async (req, res) => {
  try {
    const { chargeBoxId = 'CL-KSI-001', action, payload = {} } = req.body || {};
    if (!action) {
      res.status(400).json({ error: 'OCPP 1.6 action is required' });
      return;
    }
    const result = await ocpp16Engine.dispatchCentralSystemCommand(
      chargeBoxId,
      action as OcppAction,
      payload
    );
    res.json({
      success: true,
      ...result,
      stations: STATIONS,
      activeSession: ACTIVE_SESSION,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Real-time Server-Sent Events stream for instant status/session/wallet refreshes
app.get('/api/live/stream', (req, res) => {
  req.socket?.setTimeout?.(0);
  res.setTimeout?.(0);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const client = { res };
  SSE_CLIENTS.add(client);
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
      SSE_CLIENTS.delete(client);
    }
  }, 15000);

  req.on('close', () => {
    clearInterval(keepAlive);
    SSE_CLIENTS.delete(client);
  });
});

// Stations list (Supports geospatial proximity + per-connector ownership & ETA without leaking PII)
app.get('/api/stations', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { lat, lng, type } = req.query;
  let results = [...STATIONS];

  if (type) {
    results = results.filter((s) =>
      s.connectors.some((c) => c.type.toLowerCase() === (type as string).toLowerCase())
    );
  }

  // Calculate distance if lat and lng provided
  if (lat && lng) {
    const uLat = parseFloat(lat as string);
    const uLng = parseFloat(lng as string);
    results = results.map((st) => {
      // Haversine formula
      const R = 6371; // km
      const dLat = ((st.latitude - uLat) * Math.PI) / 180;
      const dLng = ((st.longitude - uLng) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((uLat * Math.PI) / 180) *
          Math.cos((st.latitude * Math.PI) / 180) *
          Math.sin(dLng / 2) *
          Math.sin(dLng / 2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      return {
        ...st,
        distanceKm: Math.round(R * c * 10) / 10,
      };
    });
    results.sort((a, b) => (a.distanceKm || 0) - (b.distanceKm || 0));
  }

  const rawCallerPhone =
    typeof req.query.phoneNumber === 'string'
      ? req.query.phoneNumber.trim()
      : typeof req.query.phone === 'string'
        ? req.query.phone.trim()
        : '';
  const callerNorm = rawCallerPhone ? normalizeGhanaPhoneNumber(rawCallerPhone) : '';
  const isAdminCaller = Boolean(readAdminSession(req));

  const normalizeStationAvailability = (st: (typeof STATIONS)[number]) => {
    if (st.isOnline) {
      return {
        ...st,
        connectors: st.connectors.map((c) => {
          const ses = ACTIVE_SESSIONS.get(sessionMapKey(st.stationId, c.connectorId));
          if (!ses) return c;
          const ownerNorm = ses.driverPhone ? normalizeGhanaPhoneNumber(ses.driverPhone) : '';
          const isOwner = isAdminCaller || Boolean(callerNorm && ownerNorm && callerNorm === ownerNorm);
          const etaMins = ses.remainingMinutes || computeSessionEtaMinutes(ses) || null;
          return {
            ...c,
            status: 'Charging' as const,
            currentPowerKw: ses.currentPowerKw || c.currentPowerKw || 0,
            activeInfo: {
              isOwner,
              estimatedMinutesRemaining: etaMins,
              currentSocPercent: Math.round(ses.currentSocPercent || 0),
            },
          };
        }),
      };
    }
    return {
      ...st,
      connectors: st.connectors.map((c) => ({
        ...c,
        status: 'Unavailable' as const,
        currentPowerKw: 0,
      })),
    };
  };

  res.json(results.map(normalizeStationAvailability));
});

// Get single station
app.get('/api/stations/:id', (req, res) => {
  const station = STATIONS.find(
    (s) =>
      s.id === req.params.id ||
      s.stationId === req.params.id ||
      s.pileNumber === req.params.id
  );
  if (!station) {
    res.status(404).json({ error: 'Station not found' });
    return;
  }
  res.json(
    station.isOnline
      ? station
      : {
          ...station,
          connectors: station.connectors.map((c) => ({
            ...c,
            status: 'Unavailable' as const,
            currentPowerKw: 0,
          })),
        }
  );
});

// Admin: Create new charging station
app.post('/api/stations', requireAdminRole('network_operator'), (req, res) => {
  const { name, stationId, operator, address, latitude, longitude, connectors, amenities } = req.body;
  if (!name || !latitude || !longitude) {
    res.status(400).json({ error: 'Name, latitude, and longitude are required.' });
    return;
  }

  const newId = `st-${Date.now()}`;
  const generatedStationId = stationId || `EV-ST-${Math.floor(100 + Math.random() * 900)}`;

  const formattedConnectors: Connector[] =
    connectors && connectors.length > 0
      ? connectors.map((c: any, index: number) => ({
          id: Date.now() + index,
          connectorId: c.connectorId || index + 1,
          label: c.label || `Outlet ${index === 0 ? 'A' : 'B'}`,
          type: c.type || 'GB/T',
          maxPowerKw: Number(c.maxPowerKw) || 160,
          currentPowerKw: 0,
          status: (c.status || 'Available') as any,
          errorCode: 'NoError',
          tariffPerKwh: Number(c.tariffPerKwh) || getStationTariffsSnapshot().defaultTariffPerKwh || 5.00,
          tariffGhsPerKwh: Number(c.tariffPerKwh) || getStationTariffsSnapshot().defaultTariffPerKwh || 5.00,
          tariffCurrency: c.tariffCurrency || 'GHS',
        }))
      : [
          {
            id: Date.now(),
            connectorId: 1,
            label: 'Outlet A',
            type: 'GB/T',
            maxPowerKw: 160,
            currentPowerKw: 0,
            status: 'Available',
            errorCode: 'NoError',
            tariffPerKwh: 5.00,
            tariffGhsPerKwh: 5.00,
            tariffCurrency: 'GHS',
          },
          {
            id: Date.now() + 1,
            connectorId: 2,
            label: 'Outlet B',
            type: 'GB/T',
            maxPowerKw: 160,
            currentPowerKw: 0,
            status: 'Available',
            errorCode: 'NoError',
            tariffPerKwh: 5.00,
            tariffGhsPerKwh: 5.00,
            tariffCurrency: 'GHS',
          },
        ];

  const newStation: ChargingStation = {
    id: newId,
    stationId: generatedStationId,
    chargeBoxId: generatedStationId,
    name,
    operator: operator || 'ChargeLink GH Network',
    address: address || 'Main Highway Plaza',
    latitude: parseFloat(latitude),
    longitude: parseFloat(longitude),
    isOnline: true,
    ocppVersion: '1.6J',
    lastHeartbeat: new Date().toISOString(),
    rating: 5.0,
    amenities:
      amenities && amenities.length > 0
        ? amenities
        : ['Restrooms', '24/7 Security', 'Convenience Store'],
    connectors: formattedConnectors,
  };

  STATIONS.unshift(newStation);
  res.status(201).json({ success: true, station: newStation });
});

// Admin: Update station
app.put('/api/stations/:id', requireAdminRole('network_operator'), (req, res) => {
  const index = STATIONS.findIndex((s) => s.id === req.params.id || s.stationId === req.params.id);
  if (index === -1) {
    res.status(404).json({ error: 'Station not found' });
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
    isOnline: isOnline !== undefined ? Boolean(isOnline) : existing.isOnline,
    amenities: amenities ?? existing.amenities,
    connectors: connectors ?? existing.connectors,
  };

  res.json({ success: true, station: STATIONS[index] });
});

// Admin: Delete station
app.delete('/api/stations/:id', requireAdminRole('network_operator'), (req, res) => {
  const index = STATIONS.findIndex((s) => s.id === req.params.id || s.stationId === req.params.id);
  if (index === -1) {
    res.status(404).json({ error: 'Station not found' });
    return;
  }
  const deleted = STATIONS.splice(index, 1)[0];
  res.json({ success: true, deletedStationId: deleted.id });
});

// Get Wallet (Returns driver-specific persistent wallet)
app.get('/api/wallet', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const phone = (req.query.phoneNumber as string) || (req.query.phone as string);
  const wallet = getUserWallet(phone);
  res.json(wallet);
});

// Mobile Money / Card Top-up
app.post('/api/wallet/topup', (req, res) => {
  const { amount, provider = 'MOMO', phone } = req.body;
  const targetPhone = typeof phone === 'string' ? phone.trim() : '';
  if (!targetPhone) {
    res.status(400).json({ error: 'Registered phone number is required' });
    return;
  }
  const numAmount = parseFloat(amount);
  if (isNaN(numAmount) || numAmount <= 0) {
    res.status(400).json({ error: 'Invalid top-up amount' });
    return;
  }

  const prov = (provider.toUpperCase() === 'CARD' ? 'CARD' : 'MOMO') as 'MOMO' | 'CARD';
  const ref = `TOPUP-GH-${Math.floor(100000 + Math.random() * 900000)}`;
  const desc = `${provider || 'MTN MoMo'} Top-up (${targetPhone})`;
  creditUserWallet(targetPhone, numAmount, desc, ref, prov);
  syncActiveSessionsForDriverWallet(targetPhone, numAmount);
  const updatedWallet = getUserWallet(targetPhone);

  res.json({
    success: true,
    wallet: updatedWallet,
    transaction: updatedWallet.transactions[0],
  });
});

// Interactive Real-Time Ghana Mobile Money USSD Push Initiation
app.post('/api/wallet/momo-initiate', async (req, res) => {
  try {
    const { amount, provider = 'MTN', phone } = req.body;
    const targetPhone = typeof phone === 'string' ? phone.trim() : '';
  if (!targetPhone) {
    res.status(400).json({ error: 'Registered phone number is required' });
    return;
  }
    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      res.status(400).json({ error: 'Invalid payment amount' });
      return;
    }

    const result = await initiateMomoPayment({
      amount: numAmount,
      provider,
      phoneNumber: targetPhone,
    });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Interactive Real-Time Ghana Mobile Money Confirmation & Settlement
app.post('/api/wallet/momo-confirm', (req, res) => {
  try {
    const { transactionId, amount, provider = 'MTN', phone, pin } = req.body;
    const targetPhone = typeof phone === 'string' ? phone.trim() : '';
  if (!targetPhone) {
    res.status(400).json({ error: 'Registered phone number is required' });
    return;
  }
    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      res.status(400).json({ error: 'Invalid payment amount' });
      return;
    }

    const result = confirmMomoPayment({
      transactionId,
      amount: numAmount,
      provider,
      phoneNumber: targetPhone,
      pin,
    });
    syncActiveSessionsForDriverWallet(targetPhone, numAmount);
    const updatedWallet = getUserWallet(targetPhone);

    res.json({
      ...result,
      wallet: updatedWallet,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Paystack hosted checkout initialization. The secret key never reaches the browser.
app.post('/api/wallet/paystack-initialize', async (req, res) => {
  try {
    const { amount, phone, paymentPhone, accountPhone, email, displayName, channels } = req.body || {};
    const targetPhone = typeof phone === 'string' ? phone.trim() : '';
  if (!targetPhone) {
    res.status(400).json({ error: 'Registered phone number is required' });
    return;
  }
    const numAmount = parseFloat(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      res.status(400).json({ success: false, error: 'Invalid payment amount.' });
      return;
    }
    const configuredBaseUrl = (process.env.APP_URL || '').replace(/\/$/, '');
    const requestOrigin = `${req.protocol}://${req.get('host')}`.replace(/\/$/, '');
    const callbackUrl =
      process.env.PAYSTACK_CALLBACK_URL ||
      `${configuredBaseUrl || requestOrigin}/payments/paystack/callback`;
    const checkout = await initializePaystackTransaction({
      amount: numAmount,
      phoneNumber: (typeof paymentPhone === 'string' && paymentPhone.trim()) || targetPhone,
      accountPhoneNumber: (typeof accountPhone === 'string' && accountPhone.trim()) || targetPhone,
      email,
      displayName,
      callbackUrl,
      channels,
    });
    res.json({ success: true, ...checkout, authorization_url: checkout.authorization_url, authorizationUrl: checkout.authorization_url });
  } catch (err: any) {
    res
      .status(500)
      .json({ success: false, error: err.message || 'Could not initialize Paystack payment.' });
  }
});

// Callback verification is kept server-side and settles the wallet idempotently.
app.get('/api/wallet/paystack-verify', async (req, res) => {
  try {
    const reference = String(req.query.reference || '').trim();
    if (!reference) {
      res.status(400).json({ success: false, error: 'Missing Paystack transaction reference.' });
      return;
    }
    const transaction = await verifyPaystackTransaction(reference);
    const settled = settlePaystackTransaction(transaction);
    const ext = settled.user
      ? syncActiveSessionsForDriverWallet(settled.user.phoneNumber, settled.amount)
      : { extended: false, addedGhs: 0, session: null };
    res.json({
      ...settled,
      wallet: settled.user ? getUserWallet(settled.user.phoneNumber) : settled.wallet,
      extendedActiveSession: ext.extended,
      extendedAmountGhs: ext.addedGhs,
      activeSession: ext.session,
    });
  } catch (err: any) {
    res
      .status(400)
      .json({ success: false, error: err.message || 'Could not verify Paystack payment.' });
  }
});

// Paystack webhook. Signature validation uses the exact JSON bytes captured above.
app.post('/api/paystack/webhook', (req, res) => {
  const rawBody = (req as any).rawBody || Buffer.from(JSON.stringify(req.body || {}));
  const signature = String(req.headers['x-paystack-signature'] || '');
  if (!isPaystackSignatureValid(rawBody, signature)) {
    res.status(401).json({ success: false, error: 'Invalid Paystack signature.' });
    return;
  }
  try {
    const event = req.body || {};
    if (event.event === 'charge.success' && event.data) {
      const settled = settlePaystackTransaction(event.data);
      if (settled.user) {
        syncActiveSessionsForDriverWallet(settled.user.phoneNumber, settled.amount);
      }
    }
    res.status(200).json({ received: true });
  } catch (err: any) {
    res
      .status(500)
      .json({ success: false, error: err.message || 'Paystack webhook processing failed.' });
  }
});

// Asynchronous Ghana Mobile Money Webhook Endpoint
app.post('/api/momo/webhook', (req, res) => {
  try {
    const result = handleMomoWebhook(req.body);
    if (req.body?.phoneNumber || req.body?.phone) {
      syncActiveSessionsForDriverWallet(String(req.body.phoneNumber || req.body.phone), Number(req.body?.amount || 0) || undefined);
    }
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Fleet Accounts
app.get('/api/fleet', (_req, res) => {
  res.json(FLEET_ACCOUNT);
});

// Active Session (scoped to requesting driver when phoneNumber is provided, plus all active sessions)
app.get('/api/session/active', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const isAdminCaller = Boolean(readAdminSession(req));
  const phone =
    typeof req.query.phoneNumber === 'string'
      ? req.query.phoneNumber.trim()
      : typeof req.query.phone === 'string'
        ? req.query.phone.trim()
        : '';
  let driverSession: ActiveTelemetrySession | null = null;
  const onlineAll = getLiveOnlineActiveSessions();
  if (phone) {
    const norm = normalizeGhanaPhoneNumber(phone);
    driverSession =
      onlineAll.find((ses) => ses.driverPhone && normalizeGhanaPhoneNumber(ses.driverPhone) === norm) || null;
  } else if (isAdminCaller) {
    driverSession = onlineAll[0] || null;
  }
  res.json({
    session: driverSession,
    sessions: isAdminCaller ? onlineAll : driverSession ? [driverSession] : [],
  });
});

// ==========================================
// OCPP 1.6 EDITION 2 CENTRAL SYSTEM ENDPOINTS
// ==========================================

// Full OCPP 1.6 Edition 2 Status, Commissioning Guide, Configuration Keys, Reservations & Frames
app.get('/api/ocpp/status', (req, res) => {
  res.json(ocpp16Engine.getStatusSnapshot(req.get('host'), typeof req.query.chargeBoxId === 'string' ? req.query.chargeBoxId : undefined));
});

// Get or Update OCPP 1.6 Standard Configuration Keys (Section 9)
app.get('/api/ocpp/config', (req, res) => {
  const keysParam = req.query.key ? String(req.query.key).split(',') : undefined;
  res.json(ocpp16Engine.getConfigurationKeys(keysParam));
});

app.post('/api/ocpp/config', (req, res) => {
  const { key, value, chargeBoxId = 'CL-KSI-001' } = req.body || {};
  if (!key || value === undefined) {
    res.status(400).json({ error: 'Configuration key and value are required' });
    return;
  }
  const status = ocpp16Engine.changeConfigurationKey(String(key), String(value));
  OCPP_LOGS.unshift({
    id: `cfg-${Date.now()}`,
    timestamp: new Date().toISOString(),
    chargeBoxId,
    direction: 'OUTGOING',
    action: 'ChangeConfiguration',
    messageTypeId: 2,
    uniqueId: `cfg-${Date.now()}`,
    payload: { key, value, status },
  });
  res.json({
    success: status === 'Accepted',
    status,
    configurationKeys: ocpp16Engine.getConfigurationKeys().configurationKey,
  });
});

// Receive or simulate any Charge Point -> CSMS OCPP 1.6J frame ([2, UniqueId, Action, Payload])
app.post('/api/ocpp/frame', (req, res) => {
  const {
    chargeBoxId = 'CL-KSI-001',
    action,
    payload = {},
    uniqueId = `cp-${Date.now()}`,
    frame,
  } = req.body || {};

  let resolvedAction = action as OcppAction;
  let resolvedPayload = payload;
  let resolvedUniqueId = uniqueId;

  if (Array.isArray(frame) && frame.length >= 3 && Number(frame[0]) === 2) {
    resolvedUniqueId = String(frame[1]);
    resolvedAction = String(frame[2]) as OcppAction;
    resolvedPayload = frame[3] || {};
  }

  if (!resolvedAction) {
    res.status(400).json({ error: 'OCPP 1.6 action or [2, id, action, payload] frame is required' });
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
    station: ocpp16Engine.findStation(chargeBoxId),
  });
});

// Dispatch any Central System -> Charge Point OCPP 1.6J operation (Section 5)
app.post('/api/ocpp/command', async (req, res) => {
  try {
    const { chargeBoxId = 'CL-KSI-001', action, payload = {} } = req.body || {};
    if (!action) {
      res.status(400).json({ error: 'OCPP 1.6 action is required' });
      return;
    }
    const result = await ocpp16Engine.dispatchCentralSystemCommand(
      chargeBoxId,
      action as OcppAction,
      payload
    );
    res.json({
      success: true,
      ...result,
      activeSession: ACTIVE_SESSION,
      station: ocpp16Engine.findStation(chargeBoxId),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// OCPP 1.6 ReserveNow (Connector Reservation)
app.post('/api/ocpp/reserve', async (req, res) => {
  try {
    const {
      stationId = 'CL-KSI-001',
      connectorId = 1,
      idTag = 'VID-GH-8842-A',
      durationMinutes = 30,
    } = req.body || {};
    const expiryDate = new Date(Date.now() + Number(durationMinutes) * 60 * 1000).toISOString();
    const result = await ocpp16Engine.dispatchCentralSystemCommand(stationId, 'ReserveNow', {
      connectorId: Number(connectorId),
      idTag,
      expiryDate,
    });
    res.json({
      success: result.responsePayload.status === 'Accepted',
      ...result.responsePayload,
      reservations: ocpp16Engine.getReservations(),
      station: ocpp16Engine.findStation(stationId),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// OCPP 1.6 CancelReservation
app.post('/api/ocpp/cancel-reservation', async (req, res) => {
  try {
    const { stationId = 'CL-KSI-001', reservationId } = req.body || {};
    const result = await ocpp16Engine.dispatchCentralSystemCommand(
      stationId,
      'CancelReservation',
      { reservationId: Number(reservationId) }
    );
    res.json({
      success: result.responsePayload.status === 'Accepted',
      ...result.responsePayload,
      reservations: ocpp16Engine.getReservations(),
      station: ocpp16Engine.findStation(stationId),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// OCPP 1.6 UnlockConnector
app.post('/api/ocpp/unlock', async (req, res) => {
  try {
    const { stationId = 'CL-KSI-001', connectorId = 1 } = req.body || {};
    const result = await ocpp16Engine.dispatchCentralSystemCommand(stationId, 'UnlockConnector', {
      connectorId: Number(connectorId),
    });
    res.json({
      success: result.responsePayload.status === 'Unlocked',
      ...result.responsePayload,
      station: ocpp16Engine.findStation(stationId),
      activeSession: ACTIVE_SESSION,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// OCPP Remote Start Transaction with Driver-Chosen Energy (kWh) & Exact Price Reservation
app.post(['/api/ocpp/remote-start', '/api/charge/start'], async (req, res) => {
  const {
    stationId,
    connectorId,
    targetKwh: rawTargetKwh,
    targetAmountGhs: rawTargetAmountGhs,
    isFleet,
    vin,
    preauthHoldAmount,
    phoneNumber,
    idTag,
  } = req.body || {};
  const driverPhone = typeof phoneNumber === 'string' ? phoneNumber.trim() : '';

  const station =
    STATIONS.find(
      (st) => st.stationId === stationId || st.id === stationId || st.pileNumber === stationId
    ) || STATIONS[0];
  if (!station) {
    res.status(404).json({ error: 'Station not found' });
    return;
  }

  if (!station.isOnline) {
    res.status(409).json({
      error: `${station.name} is currently offline and unavailable for charging.`,
    });
    return;
  }

  // OCPP 1.6J: 'Preparing' means the EV cable is physically plugged in and ready for RemoteStartTransaction
  const startableStatuses = new Set(['Available', 'Preparing', 'Reserved']);
  const connector =
    station.connectors.find((c) => c.connectorId === Number(connectorId) || c.id === Number(connectorId)) ||
    station.connectors.find((c) => startableStatuses.has(c.status)) ||
    station.connectors[0];
  if (!connector) {
    res.status(404).json({ error: 'Outlet not found' });
    return;
  }

  const existingOnConnector = ACTIVE_SESSIONS.get(sessionMapKey(station.stationId, connector.connectorId));
  if (existingOnConnector) {
    res.status(409).json({
      error: `${connector.label || `Outlet ${connector.connectorId}`} on ${station.name} is already in use.`,
    });
    return;
  }

  if (!startableStatuses.has(connector.status)) {
    res.status(400).json({
      error: `${connector.label || `Outlet ${connector.connectorId}`} is currently ${connector.status}.`,
    });
    return;
  }

  const userProfile = driverPhone ? getUserProfile(driverPhone) : undefined;
  const effectiveTariff = Number(
    (userProfile?.customTariffPerKwh && userProfile.customTariffPerKwh > 0
      ? Math.min(userProfile.customTariffPerKwh, connector.tariffPerKwh || 5.0)
      : connector.tariffPerKwh || 5.0
    ).toFixed(2)
  );

  // Resolve exact driver-requested energy (kWh) and exact Ghana Cedi hold so we NEVER deduct the whole wallet
  let targetKwh: number | undefined;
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
      // True Pay-As-You-Go mode: require min GH₵ 5.00, authorize up to the driver's full available wallet balance,
      // deduct live as energy is consumed, and settle ONLY what they actually spent when they tap Stop Charging.
      const minStart = 5;
      if (preWallet.availableBalance < minStart) {
        res.status(402).json({
          error: `Minimum GH₵ ${minStart.toFixed(2)} wallet balance required to start charging. Available: GH₵ ${preWallet.availableBalance.toFixed(2)}.`,
          required: minStart,
          available: preWallet.availableBalance,
          shortfall: Number(Math.max(0, minStart - preWallet.availableBalance).toFixed(2)),
          message: `Please top up at least GH₵ ${minStart.toFixed(2)} via Mobile Money or Card to start charging.`,
        });
        return;
      }
      effectiveHoldAmount = Number(preWallet.availableBalance.toFixed(2));
      targetCostGhs = 0;
      targetKwh = undefined;
    }

    if (preWallet.availableBalance < effectiveHoldAmount) {
      const shortfall = Number((effectiveHoldAmount - preWallet.availableBalance).toFixed(2));
      res.status(402).json({
        error: `You selected ${targetKwh?.toFixed(2)} kWh (GH₵ ${effectiveHoldAmount.toFixed(2)}), but your wallet balance is GH₵ ${preWallet.availableBalance.toFixed(2)}. Top up GH₵ ${shortfall.toFixed(2)} to start.`,
        required: effectiveHoldAmount,
        available: preWallet.availableBalance,
        shortfall,
        message: `Top up GH₵ ${shortfall.toFixed(2)} to charge ${targetKwh?.toFixed(2)} kWh.`,
      });
      return;
    }

    const holdRes = holdUserEscrow(
      driverPhone,
      effectiveHoldAmount,
      targetKwh && targetKwh > 0
        ? `${station.name} (${targetKwh.toFixed(2)} kWh target)`
        : `${station.name} (Pay-as-you-go)`
    );
    if (!holdRes.success) {
      res.status(402).json({
        error: holdRes.error || 'Insufficient wallet balance for this charging amount.',
        required: effectiveHoldAmount,
        available: holdRes.availableBalance,
        shortfall: Number(Math.max(0, effectiveHoldAmount - holdRes.availableBalance).toFixed(2)),
        message: 'Please top up your wallet before starting.',
      });
      return;
    }
  } else if (Number.isFinite(Number(rawTargetKwh)) && Number(rawTargetKwh) > 0) {
    targetKwh = Number(Math.min(250, Math.max(0.5, Number(rawTargetKwh))).toFixed(2));
    targetCostGhs = Number((targetKwh * effectiveTariff).toFixed(2));
  }

  const transactionId = ocpp16Engine.allocateTransactionId();
  const resolvedIdTag = isFleet
    ? sanitizeOcppIdTag('', `FLEET${vin || '01'}`)
    : sanitizeOcppIdTag(driverPhone, idTag);
  const hasRealSocket = ocpp16Engine
    .getConnectedChargePoints()
    .some((cp) => cp.chargeBoxId === station.stationId);
  const currentWallet = getUserWallet(driverPhone);
  const meterStartWh = hasRealSocket ? 0 : 142500;

  const newSession: ActiveTelemetrySession = {
    sessionId: `ses-${Date.now()}`,
    transactionId,
    stationId: station.stationId,
    stationName: station.name,
    chargeBoxId: station.stationId,
    connectorId: connector.connectorId,
    connectorLabel: connector.label || (connector.connectorId === 1 ? 'Outlet A' : 'Outlet B'),
    connectorType: connector.type,
    idTag: resolvedIdTag,
    userId: driverPhone,
    driverPhone,
    isFleetSession: !!isFleet,
    isRealHardware: hasRealSocket,
    fleetVin: vin || (isFleet ? FLEET_ACCOUNT.vehicles[0].vin : undefined),
    startTime: Date.now(),
    elapsedSeconds: 0,
    remainingMinutes:
      targetKwh && connector.maxPowerKw > 0
        ? Math.max(1, Math.round((targetKwh / Math.min(connector.maxPowerKw, 60)) * 60))
        : 20,
    currentSocPercent: hasRealSocket ? 0 : isFleet ? 32 : 28,
    targetSocPercent: userProfile?.targetChargeLimit || 85,
    currentPowerKw: hasRealSocket ? 0 : Math.min(connector.maxPowerKw, 120),
    voltageV: hasRealSocket ? 0 : 400.2,
    currentA: hasRealSocket ? 0 : +((Math.min(connector.maxPowerKw, 120) * 1000) / 400.2).toFixed(1),
    kwhDelivered: 0,
    meterStartWh,
    meterStopWh: meterStartWh,
    temperatureC: 34.5,
    accruedCost: 0,
    tariffPerKwh: effectiveTariff,
    cardBalanceGhs: Number((currentWallet.availableBalance + currentWallet.heldBalance).toFixed(2)),
    currency: 'GHS',
    preauthHoldAmount: isFleet ? 0 : effectiveHoldAmount,
    targetKwh,
    targetCostGhs,
    autoStopTriggered: false,
    status: 'Charging',
    meterValuesLog: [
      {
        timestamp: new Date().toISOString(),
        soc: hasRealSocket ? 0 : isFleet ? 32 : 28,
        powerKw: hasRealSocket ? 0 : Math.min(connector.maxPowerKw, 120),
        kwhTotal: 0,
      },
    ],
  };

  // Register BEFORE dispatching RemoteStartTransaction so an immediate StartTransaction binds to this driver's session
  putActiveSession(newSession);

  let deliveredViaWebSocket = false;
  if (hasRealSocket) {
    try {
      const wsCmd = await ocpp16Engine.dispatchCentralSystemCommand(
        station.stationId,
        'RemoteStartTransaction',
        {
          connectorId: connector.connectorId,
          idTag: resolvedIdTag,
        }
      );
      deliveredViaWebSocket = wsCmd.deliveredViaWebSocket;
      const accepted = wsCmd.deliveredViaWebSocket && wsCmd.responsePayload?.status === 'Accepted';
      if (!accepted) {
        deleteActiveSession(newSession);
        if (!isFleet && effectiveHoldAmount > 0) {
          settleAndReleaseEscrow(driverPhone, 0, effectiveHoldAmount, {
            sessionId: `rejected-${Date.now()}`,
            kwhDelivered: 0,
            stationName: station.name,
          });
        }
        res.status(409).json({
          error:
            wsCmd.responsePayload?.status === 'Rejected'
              ? `The charger did not start on ${connector.label || `Outlet ${connector.connectorId}`}. Make sure the charging cable is firmly plugged into your car and try again.`
              : `The charger at ${station.name} did not respond in time. Please check the cable connection and try again.`,
          wallet: getUserWallet(driverPhone),
        });
        return;
      }
    } catch (err: any) {
      console.warn('[OCPP RemoteStart] WebSocket dispatch error:', err?.message || err);
      deleteActiveSession(newSession);
      if (!isFleet && effectiveHoldAmount > 0) {
        settleAndReleaseEscrow(driverPhone, 0, effectiveHoldAmount, {
          sessionId: `err-${Date.now()}`,
          kwhDelivered: 0,
          stationName: station.name,
        });
      }
      res.status(502).json({
        error: 'Could not communicate with the charger right now. Your wallet hold has been returned.',
        wallet: getUserWallet(driverPhone),
      });
      return;
    }
  } else {
    OCPP_LOGS.unshift({
      id: `ocpp-start-${Date.now()}`,
      timestamp: new Date().toISOString(),
      chargeBoxId: station.stationId,
      direction: 'OUTGOING',
      action: 'RemoteStartTransaction',
      messageTypeId: 2,
      uniqueId: `rst-${transactionId}`,
      payload: { connectorId: connector.connectorId, idTag: resolvedIdTag },
    });
  }

  connector.status = 'Charging';
  connector.errorCode = 'NoError';
  connector.reservedByIdTag = undefined;
  connector.reservationId = undefined;
  connector.reservationExpiryDate = undefined;

  res.json({
    success: true,
    deliveredViaWebSocket,
    message: targetKwh
      ? `Charging started on ${newSession.connectorLabel || 'Outlet'} (target ${targetKwh} kWh · GH₵ ${targetCostGhs.toFixed(2)}).`
      : `Charging started on ${newSession.connectorLabel || 'Outlet'}. Pay-as-you-go active (wallet GH₵ ${effectiveHoldAmount.toFixed(2)}).`,
    session: newSession,
    wallet: getUserWallet(driverPhone),
  });
});

// OCPP Remote Stop Transaction with Real Hardware Stop + Immediate Unused Balance Refund
app.post(['/api/ocpp/remote-stop', '/api/charge/stop'], async (req, res) => {
  const stopReason: OcppStopReason = (req.body?.reason as OcppStopReason) || 'Remote';
  const reqSessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
  const reqStationId = typeof req.body?.stationId === 'string' ? req.body.stationId.trim() : '';
  const reqConnectorId = req.body?.connectorId !== undefined ? Number(req.body.connectorId) : undefined;
  const reqPhone = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber.trim() : '';

  const isAdminCaller = Boolean(readAdminSession(req));
  const callerNorm = reqPhone ? normalizeGhanaPhoneNumber(reqPhone) : '';

  // STRICT per-session / per-outlet lookup: NEVER fall back to another gun on the same station!
  const allOpen = Array.from(ACTIVE_SESSIONS.values());
  let activeMatch: ActiveTelemetrySession | null = null;
  if (reqSessionId) {
    activeMatch = allOpen.find((ses) => ses.sessionId === reqSessionId) || null;
  } else if (reqStationId && reqConnectorId !== undefined) {
    const resolvedBox =
      STATIONS.find(
        (st) => st.stationId === reqStationId || st.id === reqStationId || st.pileNumber === reqStationId
      )?.stationId || reqStationId;
    activeMatch = ACTIVE_SESSIONS.get(sessionMapKey(resolvedBox, reqConnectorId)) || null;
  } else if (callerNorm) {
    activeMatch =
      allOpen.find((ses) => ses.driverPhone && normalizeGhanaPhoneNumber(ses.driverPhone) === callerNorm) || null;
  }

  // Strict authorization: ONLY the driver who started this charging session or an admin may stop it
  if (activeMatch && !isAdminCaller) {
    const ownerNorm = activeMatch.driverPhone ? normalizeGhanaPhoneNumber(activeMatch.driverPhone) : '';
    if (!ownerNorm || !callerNorm || ownerNorm !== callerNorm) {
      res.status(403).json({
        error: 'Only the driver who started this charging session or an administrator can stop it.',
      });
      return;
    }
  }

  // Only admins may force-stop an untracked physical charger gun when no driver session matches
  if (!activeMatch) {
    if (!isAdminCaller) {
      res.status(403).json({
        error: 'Only the driver who started this charging session or an administrator can stop it.',
      });
      return;
    }
    if (reqStationId) {
      const targetStation = STATIONS.find(
        (st) => st.stationId === reqStationId || st.id === reqStationId || st.pileNumber === reqStationId
      );
      if (targetStation) {
        const hasSocket = ocpp16Engine
          .getConnectedChargePoints()
          .some((cp) => cp.chargeBoxId === targetStation.stationId);
        let deliveredViaWebSocket = false;
        const txId = ocpp16Engine.getLastTransactionId(targetStation.stationId, reqConnectorId) || 1;
        if (hasSocket) {
          try {
            const cmd = await ocpp16Engine.dispatchCentralSystemCommand(
              targetStation.stationId,
              'RemoteStopTransaction',
              { transactionId: txId }
            );
            deliveredViaWebSocket = cmd.deliveredViaWebSocket;
          } catch {}
        }
        if (!deliveredViaWebSocket) {
          ocpp16Engine.queueRemoteStop(targetStation.stationId, txId);
        }
        const conn = targetStation.connectors.find((c) => c.connectorId === reqConnectorId);
        if (conn) {
          conn.status = 'Available';
          conn.currentPowerKw = 0;
        }
        res.json({
          success: true,
          deliveredViaWebSocket,
          queuedForReconnect: !deliveredViaWebSocket,
          message: deliveredViaWebSocket
            ? 'Stop command sent to the charger.'
            : 'Stop command queued. The charger will stop immediately on reconnect.',
          wallet: getUserWallet(reqPhone),
        });
        return;
      }
    }
    res.status(400).json({ error: 'No active session to stop' });
    return;
  }

  let deliveredViaWebSocket = false;
  const station = STATIONS.find((st) => st.stationId === activeMatch.stationId);
  const hasRealSocket = Boolean(
    station &&
      ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === station.stationId)
  );

  // Send REAL OCPP 1.6J RemoteStopTransaction over live WebSocket to the physical charger
  // If the charger briefly disconnected over 4G, queue the stop so it executes the instant it reconnects!
  const stopTxId =
    (station ? ocpp16Engine.getLastTransactionId(station.stationId, activeMatch.connectorId) : undefined) ||
    activeMatch.transactionId;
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
  const driverPhone = reqPhone || settled.session.driverPhone || '';
  const currentWallet = getUserWallet(driverPhone);

  res.json({
    success: true,
    deliveredViaWebSocket,
    actualCost: settled.actualCost,
    refundedAmount: settled.refundedAmount,
    message:
      settled.refundedAmount > 0
        ? `Charging stopped. Charged GH₵ ${settled.actualCost.toFixed(2)} (${settled.session.kwhDelivered.toFixed(2)} kWh) and returned GH₵ ${settled.refundedAmount.toFixed(2)} to your wallet.`
        : `Charging stopped. Total charged: GH₵ ${settled.actualCost.toFixed(2)} (${settled.session.kwhDelivered.toFixed(2)} kWh).`,
    completedSession: settled.session,
    wallet: currentWallet,
  });
});

// OCPP Audit Logs
app.get('/api/ocpp/logs', (_req, res) => {
  res.json(OCPP_LOGS);
});

// Inject simulated hardware event (Task 4 test runner + OCPP 1.6J Virtual HMI)
app.post('/api/ocpp/inject-event', (req, res) => {
  const { action, payload, direction = 'INCOMING', chargeBoxId = 'CL-KSI-001' } = req.body || {};

  if (direction === 'INCOMING' && action) {
    const reply = ocpp16Engine.handleChargePointCall(
      chargeBoxId,
      action as OcppAction,
      payload || {}
    );
    res.json({
      success: true,
      message: OCPP_LOGS[0],
      responseFrame: reply,
      station: ocpp16Engine.findStation(chargeBoxId),
      activeSession: ACTIVE_SESSION,
    });
    return;
  }

  const msg: OcppMessage = {
    id: `sim-${Date.now()}`,
    timestamp: new Date().toISOString(),
    chargeBoxId,
    direction,
    action,
    payload: payload || {},
  };
  OCPP_LOGS.unshift(msg);

  if (action === 'StatusNotification' && payload?.connectorId) {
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

// --- HARDWARE SIMULATION ENGINE ENDPOINTS ---

// Simulator Status & Diagnostics
app.get('/api/simulator/status', (_req, res) => {
  res.json({
    simulationSpeed: SIMULATION_SPEED,
    activeSession: ACTIVE_SESSION,
    totalStations: STATIONS.length,
    availableStations: STATIONS.filter(
      (s) => s.isOnline && s.connectors.some((c) => c.status === 'Available')
    ).length,
    recentOcppPackets: OCPP_LOGS.slice(0, 10),
  });
});

// Start Simulated Session directly (with optional speed, initial SoC, target SoC, power)
app.post('/api/simulator/start', (req, res) => {
  const {
    stationId = STATIONS[0]?.stationId || 'CL-KSI-001',
    connectorId = 1,
    initialSoc = 24,
    targetSoc = 85,
    powerKw = 160,
    speedMultiplier = 1,
    isFleet = false,
  } = req.body;

  SIMULATION_SPEED = Math.max(1, Math.min(20, Number(speedMultiplier) || 1));

  const station =
    STATIONS.find((s) => s.stationId === stationId || s.id === stationId) || STATIONS[0];
  const connector =
    station.connectors.find((c) => c.connectorId === Number(connectorId)) || station.connectors[0];

  connector.status = 'Charging';
  connector.errorCode = 'NoError';
  connector.currentPowerKw = Number(powerKw) || connector.maxPowerKw;

  const currentVoltage = 400.8;
  const currentAmps = +((connector.currentPowerKw * 1000) / currentVoltage).toFixed(1);
  const transactionId = ocpp16Engine.allocateTransactionId();
  const meterStartWh = 142500;

  const simSession: ActiveTelemetrySession = {
    sessionId: `sim-ses-${Date.now()}`,
    transactionId,
    stationId: station.stationId,
    stationName: station.name,
    chargeBoxId: station.stationId,
    connectorId: connector.connectorId,
    connectorLabel: connector.label || (connector.connectorId === 1 ? 'Outlet A' : 'Outlet B'),
    connectorType: connector.type,
    idTag: 'VID-GH-8842-A',
    userId: 'usr-gh-001',
    isFleetSession: !!isFleet,
    fleetVin: isFleet ? FLEET_ACCOUNT.vehicles[0].vin : undefined,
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
    currency: 'GHS',
    preauthHoldAmount: 25.00,
    status: 'Charging',
    meterValuesLog: [
      {
        timestamp: new Date().toISOString(),
        soc: Number(initialSoc) || 24,
        powerKw: connector.currentPowerKw,
        kwhTotal: 0.01,
      },
    ],
  };
  putActiveSession(simSession);

  OCPP_LOGS.unshift({
    id: `sim-start-${Date.now()}`,
    timestamp: new Date().toISOString(),
    chargeBoxId: station.stationId,
    direction: 'INCOMING',
    action: 'StartTransaction',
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
      simulationSpeed: `${SIMULATION_SPEED}x`,
    },
  });

  res.json({
    success: true,
    message: `Simulation initiated at ${station.name} (${ACTIVE_SESSION.connectorLabel} · ${connector.maxPowerKw} kW) at ${SIMULATION_SPEED}x speed`,
    session: ACTIVE_SESSION,
    simulationSpeed: SIMULATION_SPEED,
  });
});

// Adjust Simulation Speed (1x, 5x, 10x, etc.)
app.post('/api/simulator/speed', (req, res) => {
  const { multiplier } = req.body;
  const val = Number(multiplier);
  if (!isNaN(val) && val >= 1 && val <= 50) {
    SIMULATION_SPEED = val;
    res.json({ success: true, simulationSpeed: SIMULATION_SPEED });
  } else {
    res.status(400).json({ error: 'Multiplier must be a number between 1 and 50' });
  }
});

// Adjust Charging Power / Speed (e.g. 50kW, 150kW, 240kW)
app.post('/api/simulator/power', (req, res) => {
  const { powerKw } = req.body;
  const val = Number(powerKw);
  if (ACTIVE_SESSION && !isNaN(val) && val > 0) {
    ACTIVE_SESSION.currentPowerKw = val;
    ACTIVE_SESSION.currentA = +((val * 1000) / ACTIVE_SESSION.voltageV).toFixed(1);
    res.json({ success: true, currentPowerKw: val, currentA: ACTIVE_SESSION.currentA });
  } else {
    res.status(400).json({ error: 'No active session or invalid powerKw' });
  }
});

// Stop simulated session
app.post('/api/simulator/stop', (_req, res) => {
  if (!ACTIVE_SESSION) {
    res.status(400).json({ error: 'No active session to stop' });
    return;
  }

  const finished = { ...ACTIVE_SESSION };
  const station = STATIONS.find((s) => s.stationId === finished.stationId);
  const connector = station?.connectors.find((c) => c.connectorId === finished.connectorId);
  if (connector) {
    connector.status = 'Available';
    connector.errorCode = 'NoError';
    connector.currentPowerKw = 0;
  }

  deleteActiveSession(finished);

  OCPP_LOGS.unshift({
    id: `sim-stop-${Date.now()}`,
    timestamp: new Date().toISOString(),
    chargeBoxId: finished.stationId,
    direction: 'INCOMING',
    action: 'StopTransaction',
    messageTypeId: 2,
    uniqueId: `sim-stop-${finished.transactionId || 98421}`,
    payload: {
      transactionId: finished.transactionId || 98421,
      kwhDelivered: finished.kwhDelivered.toFixed(3),
      finalSoc: finished.currentSocPercent.toFixed(1),
      accruedCost: finished.accruedCost.toFixed(2),
      durationSeconds: finished.elapsedSeconds,
      reason: 'Local',
    },
  });

  res.json({
    success: true,
    message: 'Simulation session stopped and connector returned to Available.',
    session: finished,
  });
});

// --- AUTHENTICATION & MOOLRE OTP ENDPOINTS ---

app.post('/api/auth/send-otp', async (req, res) => {
  try {
    const { phoneNumber, mode } = req.body;
    if (!phoneNumber) {
      return res.status(400).json({ success: false, error: 'Phone number is required' });
    }
    const authMode = mode === 'login' || mode === 'signup' ? mode : undefined;
    const result = await sendOtp(phoneNumber, authMode);
    if (!result.success && result.code === 'ACCOUNT_NOT_FOUND') {
      return res.status(404).json(result);
    }
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/auth/verify-otp', (req, res) => {
  try {
    const { phoneNumber, code, metadata, mode } = req.body;
    if (!phoneNumber || !code) {
      return res
        .status(400)
        .json({ success: false, error: 'Phone number and verification code are required' });
    }
    const authMode = mode === 'login' || mode === 'signup' ? mode : undefined;
    const result = verifyOtp(phoneNumber, code, metadata, authMode);
    if (!result.success) {
      return res.status(400).json(result);
    }
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/user/delete-request', (req, res) => {
  const rawPhone = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber.trim() : '';
  if (!rawPhone) {
    return res.status(400).json({ success: false, error: 'Registered phone number is required.' });
  }
  const normalizedPhone = normalizeGhanaPhoneNumber(rawPhone);
  const reference = `DEL-${Date.now().toString(36).toUpperCase()}`;
  console.log('[Account Deletion Request]', {
    reference,
    phoneNumber: normalizedPhone,
    email: typeof req.body?.email === 'string' ? req.body.email.trim().slice(0, 160) : undefined,
    reason: typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : undefined,
    requestedAt: new Date().toISOString(),
  });
  return res.json({
    success: true,
    reference,
    message: 'Your Wilpower account deletion request has been logged and will be processed within 7 business days.',
  });
});

app.get('/api/user/profile', (req, res) => {
  const phone = typeof req.query.phoneNumber === 'string' ? req.query.phoneNumber.trim() : '';
  if (!phone) {
    return res.status(400).json({ error: 'Phone number is required' });
  }
  const profile = getUserProfile(phone);
  if (!profile) {
    return res.status(404).json({ error: 'User profile not found' });
  }
  res.json(profile);
});

app.put('/api/user/profile', (req, res) => {
  const phone = req.body.phoneNumber;
  if (!phone) {
    return res.status(400).json({ error: 'Phone number required' });
  }
  const allowedUpdates = {
    displayName:
      typeof req.body.displayName === 'string'
        ? req.body.displayName.trim().slice(0, 120)
        : undefined,
    email: typeof req.body.email === 'string' ? req.body.email.trim().slice(0, 160) : undefined,
    paymentPhoneNumber:
      typeof req.body.paymentPhoneNumber === 'string' && req.body.paymentPhoneNumber.trim()
        ? normalizeGhanaPhoneNumber(req.body.paymentPhoneNumber.trim())
        : undefined,
    avatarUrl:
      typeof req.body.avatarUrl === 'string' ? req.body.avatarUrl.slice(0, 450_000) : undefined,
    ghanaCardId:
      typeof req.body.ghanaCardId === 'string'
        ? req.body.ghanaCardId.trim().slice(0, 80)
        : undefined,
    targetChargeLimit: Number.isFinite(Number(req.body.targetChargeLimit))
      ? Math.min(100, Math.max(50, Number(req.body.targetChargeLimit)))
      : undefined,
    smsReceiptsEnabled:
      typeof req.body.smsReceiptsEnabled === 'boolean' ? req.body.smsReceiptsEnabled : undefined,
    defaultPaymentMethod: ['MTN_MOMO', 'TELECEL_CASH', 'MASTERCARD'].includes(
      req.body.defaultPaymentMethod
    )
      ? req.body.defaultPaymentMethod
      : undefined,
    registeredVehicles: Array.isArray(req.body.registeredVehicles)
      ? req.body.registeredVehicles
      : undefined,
  };
  const updated = updateUserProfile(
    phone,
    Object.fromEntries(Object.entries(allowedUpdates).filter(([, value]) => value !== undefined))
  );
  if (!updated) {
    return res.status(404).json({ error: 'User not found' });
  }
  res.json(updated);
});

// --- VITE & SERVER STARTUP (WITH NATIVE RFC 6455 OCPP 1.6J WEBSOCKET INGRESS) ---
async function hydrateAllStores() {
  // Stage 1: Hydrate user accounts and support tickets concurrently
  await Promise.allSettled([
    initUserStore().catch((err: any) => console.warn('[Startup] initUserStore warning:', err?.message || err)),
    initSupportStore().catch((err: any) => console.warn('[Startup] supportStore:', err?.message || err)),
  ]);
  // Stage 2: Initialize the shared ledger MySQL/Postgres pool (depends on getAllUsers() for backfill)
  try {
    await initChargingLedgerStore(getAllUsers());
  } catch (err: any) {
    console.warn('[Startup] chargingLedger:', err?.message || err);
  }
  // Stage 3: Hydrate stores that share getLedgerSqlPools() (chargerLedger first so stopped phantom sessions are purged on boot)
  await Promise.allSettled([
    initChargerLedgerStore()
      .then(() => {
        ocpp16Engine.seedTransactionCounter(getHighestRecordedTransactionId());
      })
      .catch((e) => console.warn('[Startup] chargerLedger:', e?.message || e))
      .then(() =>
        initActiveSessionsStore()
          .then((restoredSessions) => {
            const validSessions: ActiveTelemetrySession[] = [];
            for (const ses of restoredSessions) {
              const ledgerRec = ses.transactionId
                ? lookupChargerTransaction(ses.stationId, ses.connectorId, ses.transactionId)
                : undefined;
              if (ledgerRec?.status === 'STOPPED') {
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
          })
          .catch((e) => console.warn('[Startup] activeSessions:', e?.message || e))
      ),
    initOcppEventLogStore()
      .then(() => {
        const persistedLogs = toOcppMessages(120);
        if (persistedLogs.length > 0) {
          OCPP_LOGS.splice(0, OCPP_LOGS.length, ...persistedLogs);
        }
      })
      .catch((e) => console.warn('[Startup] ocppEventLog:', e?.message || e)),
    initRefundsStore().catch((e) => console.warn('[Startup] refundsStore:', e?.message || e)),
    initStationTariffsStore(STATIONS)
      .then(() => {
        const primaryRate = STATIONS[0]?.connectors?.[0]?.tariffPerKwh;
        if (primaryRate && primaryRate > 0) {
          ocpp16Engine.changeConfigurationKey('MaxPower.ElectricityPriceGhsPerKwh', primaryRate.toFixed(2));
        }
      })
      .catch((e) => console.warn('[Startup] stationTariffs:', e?.message || e)),
  ]);
}

async function startServer() {
  // Never let a slow remote MySQL handshake stall Render's port-binding health check past 10s
  // (prevents zero-downtime deploy deadlocks when old & new containers share Hostinger MySQL limits).
  let hydrated = false;
  const hydratePromise = hydrateAllStores().then(() => {
    hydrated = true;
  });
  await Promise.race([
    hydratePromise,
    new Promise<void>((resolve) => setTimeout(resolve, 10_000)),
  ]);
  if (!hydrated) {
    console.warn('[Startup] Store hydration exceeded 10s; binding HTTP port now while hydration finishes in background.');
  }
  const httpServer = http.createServer(app);
  // Disable Node.js 24's 5-minute requestTimeout so long-lived SSE streams (/api/live/stream)
  // and multi-hour charging sessions are never aborted mid-session.
  httpServer.requestTimeout = 0;
  httpServer.keepAliveTimeout = 65000;
  httpServer.headersTimeout = 66000;

  // Serve Google Sitemap, robots.txt, and optional Google Search Console HTML verification file explicitly
  app.get('/sitemap.xml', (_req, res) => {
    const file = path.join(publicDir, 'sitemap.xml');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    if (fs.existsSync(file)) {
      return res.sendFile(file);
    }
    const today = new Date().toISOString().slice(0, 10);
    return res.send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        `  <url><loc>https://wilpowerevhub.com/</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>\n` +
        `  <url><loc>https://wilpowerevhub.com/terms</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.5</priority></url>\n` +
        `  <url><loc>https://wilpowerevhub.com/privacy</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.5</priority></url>\n` +
        `  <url><loc>https://wilpowerevhub.com/delete-account</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.3</priority></url>\n` +
        `</urlset>\n`
    );
  });

  app.get('/robots.txt', (_req, res) => {
    const file = path.join(publicDir, 'robots.txt');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    if (fs.existsSync(file)) {
      return res.sendFile(file);
    }
    return res.send(
      `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\n\nSitemap: https://wilpowerevhub.com/sitemap.xml\n`
    );
  });

  app.get('/google:token.html', (req, res, next) => {
    const expected = String(process.env.GOOGLE_SITE_VERIFICATION || '').trim();
    const requestedFile = `google${String(req.params.token || '')}.html`;
    if (expected && (expected === requestedFile || `google${expected}.html` === requestedFile)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(`google-site-verification: ${requestedFile}`);
    }
    next();
  });

  // Attach native OCPP 1.6J WebSocket server before Vite HMR so /ocpp/1.6/:chargeBoxId upgrades cleanly
  attachOcpp16WebSocketServer(httpServer, ocpp16Engine);

  const isBundledProd =
    process.env.NODE_ENV === 'production' ||
    Boolean(process.argv[1] && /(?:^|[\\/])server\.(?:js|cjs)$/.test(process.argv[1]));

  if (!isBundledProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: { server: httpServer } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const entryDir = process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : process.cwd();
    const candidateDistPaths = [
      path.join(entryDir, 'dist'),
      path.resolve(entryDir, '..', 'dist'),
      path.resolve(entryDir, '..', 'public_html'),
      path.resolve(entryDir, '..', 'public'),
      path.join(process.cwd(), 'dist'),
      path.resolve(process.cwd(), '..', 'dist'),
    ];
    const distPath =
      candidateDistPaths.find((p) => fs.existsSync(path.join(p, 'index.html'))) || candidateDistPaths[0];
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[XCharge Server] Running on http://0.0.0.0:${PORT}`);
    console.log(
      `[OCPP 1.6J CSMS] WebSocket endpoint ready at ws://0.0.0.0:${PORT}/ocpp/1.6/CL-KSI-001 (or /19046744073709551615)`
    );
  });
}

if (!process.env.VERCEL) {
  startServer();
}

export default app;

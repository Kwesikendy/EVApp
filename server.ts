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
  setUserWalletBalance,
  holdUserEscrow,
  settleAndReleaseEscrow,
  extractTransactionKwh,
} from './server/auth';
import { initiateMomoPayment, confirmMomoPayment, handleMomoWebhook } from './server/momo';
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
} from './server/paystack';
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
    name: 'Greenwood Event Center Station 1',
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
    name: 'Greenwood Event Center Station 2',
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

// Active Session state
let ACTIVE_SESSION: ActiveTelemetrySession | null = null;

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

// Instantiate OCPP 1.6 Edition 2 Central System Engine
const ocpp16Engine = new Ocpp16Engine({
  getStations: () => STATIONS,
  getActiveSession: () => ACTIVE_SESSION,
  setActiveSession: (session) => {
    ACTIVE_SESSION = session;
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
    if (OCPP_LOGS.length > 80) OCPP_LOGS.pop();
    return msg;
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
    // bind the physical charger's real OCPP transactionId without wiping driverPhone/escrow.
    if (
      ACTIVE_SESSION &&
      ACTIVE_SESSION.stationId === station.stationId &&
      ACTIVE_SESSION.connectorId === connector.connectorId
    ) {
      ACTIVE_SESSION.transactionId = transactionId;
      ACTIVE_SESSION.idTag = idTag || ACTIVE_SESSION.idTag;
      ACTIVE_SESSION.status = 'Charging';
      return ACTIVE_SESSION;
    }

    const driverPhone = '';
    const wallet = getUserWallet(driverPhone);
    const voltageV = 400.4;
    const currentA = Number(((connector.currentPowerKw * 1000) / voltageV).toFixed(1));
    const meterStartWh = 142500;

    ACTIVE_SESSION = {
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
      startTime: Date.now(),
      elapsedSeconds: 0,
      remainingMinutes: 24,
      currentSocPercent: 28,
      targetSocPercent: 85,
      currentPowerKw: connector.currentPowerKw,
      voltageV,
      currentA,
      kwhDelivered: 0.05,
      meterStartWh,
      meterStopWh: meterStartWh + 50,
      temperatureC: 34.5,
      accruedCost: Number((0.05 * connector.tariffPerKwh).toFixed(2)),
      tariffPerKwh: connector.tariffPerKwh,
      cardBalanceGhs: wallet.availableBalance,
      currency: 'GHS',
      preauthHoldAmount: 0,
      status: 'Charging',
      meterValuesLog: [
        {
          timestamp: new Date().toISOString(),
          soc: 28,
          powerKw: connector.currentPowerKw,
          kwhTotal: 0.05,
        },
      ],
    };
    return ACTIVE_SESSION;
  },
  onRemoteStopSession: ({ reason, meterStopWh }) => {
    if (!ACTIVE_SESSION) {
      return { session: null, totalCostGhs: 0 };
    }
    const finished = { ...ACTIVE_SESSION };
    if (meterStopWh !== undefined && finished.meterStartWh !== undefined) {
      const deltaKwh = Math.max(0, (meterStopWh - finished.meterStartWh) / 1000);
      if (deltaKwh > 0) {
        finished.kwhDelivered = Number(deltaKwh.toFixed(3));
        finished.accruedCost = Number((finished.kwhDelivered * (finished.tariffPerKwh || 5.00)).toFixed(2));
      }
      finished.meterStopWh = meterStopWh;
    }
    finished.stopReason = reason;
    finished.status = 'Completed';

    const station = STATIONS.find((s) => s.stationId === finished.stationId);
    const connector = station?.connectors.find((c) => c.connectorId === finished.connectorId);
    if (connector) {
      connector.status = 'Available';
      connector.errorCode = 'NoError';
      connector.currentPowerKw = 0;
    }

    const driverPhone = finished.driverPhone || '';
    if (driverPhone && !finished.isFleetSession && finished.preauthHoldAmount > 0) {
      settleAndReleaseEscrow(driverPhone, finished.accruedCost, finished.preauthHoldAmount, {
        sessionId: finished.sessionId,
        kwhDelivered: finished.kwhDelivered,
      });
    }

    ACTIVE_SESSION = null;
    return { session: finished, totalCostGhs: finished.accruedCost };
  },
});

// Background session ticker: increments kWh and calculates real-time electrical telemetry
setInterval(() => {
  if (ACTIVE_SESSION && ACTIVE_SESSION.status === 'Charging') {
    ACTIVE_SESSION.elapsedSeconds += 1;
    const isRealHardwareSession = ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === ACTIVE_SESSION?.stationId);
    let kwhAdded = 0;

    // Only simulate synthetic kWh delivery when NO physical OCPP charger WebSocket is attached
    if (!isRealHardwareSession) {
      if (ACTIVE_SESSION.currentSocPercent > 80) {
        const taperRatio = Math.max(0.25, (100 - ACTIVE_SESSION.currentSocPercent) / 20);
        ACTIVE_SESSION.currentPowerKw = Math.round(ACTIVE_SESSION.currentPowerKw * taperRatio * 10) / 10;
      }

      kwhAdded = (ACTIVE_SESSION.currentPowerKw / 3600) * SIMULATION_SPEED;
      ACTIVE_SESSION.kwhDelivered = +(ACTIVE_SESSION.kwhDelivered + kwhAdded).toFixed(4);
      ACTIVE_SESSION.meterStopWh = Math.round(
        (ACTIVE_SESSION.meterStartWh || 142500) + ACTIVE_SESSION.kwhDelivered * 1000
      );
    }

    // Dynamic electrical characteristics (400V architecture with slight AC-to-DC grid ripple)
    ACTIVE_SESSION.voltageV = +(401.2 + Math.sin(ACTIVE_SESSION.elapsedSeconds / 2) * 1.8).toFixed(1);
    ACTIVE_SESSION.currentA = +((ACTIVE_SESSION.currentPowerKw * 1000) / ACTIVE_SESSION.voltageV).toFixed(1);
    ACTIVE_SESSION.temperatureC = +(34.2 + Math.min(9.5, ACTIVE_SESSION.elapsedSeconds * 0.03) + Math.sin(ACTIVE_SESSION.elapsedSeconds / 4) * 0.4).toFixed(1);

    // Estimate battery SoC increase (assuming standard 75 kWh battery pack)
    const targetCapacity = 75; // kWh baseline
    const socIncrement = (kwhAdded / targetCapacity) * 100;
    if (ACTIVE_SESSION.currentSocPercent < ACTIVE_SESSION.targetSocPercent) {
      ACTIVE_SESSION.currentSocPercent = Math.min(
        ACTIVE_SESSION.targetSocPercent,
        +(ACTIVE_SESSION.currentSocPercent + socIncrement).toFixed(2)
      );
    }

    const remainingSoc = Math.max(0, ACTIVE_SESSION.targetSocPercent - ACTIVE_SESSION.currentSocPercent);
    const remainingKwh = (remainingSoc / 100) * targetCapacity;
    ACTIVE_SESSION.remainingMinutes =
      ACTIVE_SESSION.currentPowerKw > 0
        ? Math.max(1, Math.round((remainingKwh / ACTIVE_SESSION.currentPowerKw) * 60))
        : 0;

    // Accrued cost calculation — ChargeLink GH standard tariff: GH₵ 5.00/kWh
    const currentStation = STATIONS.find((s) => s.stationId === ACTIVE_SESSION?.stationId);
    const connector = currentStation?.connectors.find(
      (c) => c.connectorId === ACTIVE_SESSION?.connectorId
    );
    const rate = connector?.tariffPerKwh || ACTIVE_SESSION.tariffPerKwh || 5.00;
    ACTIVE_SESSION.tariffPerKwh = rate;
    ACTIVE_SESSION.accruedCost = +(ACTIVE_SESSION.kwhDelivered * rate).toFixed(2);

    const driverWallet = ACTIVE_SESSION.driverPhone ? getUserWallet(ACTIVE_SESSION.driverPhone) : { availableBalance: 0, heldBalance: 0 };
    ACTIVE_SESSION.cardBalanceGhs = Number(
      Math.max(0, driverWallet.availableBalance + driverWallet.heldBalance - ACTIVE_SESSION.accruedCost).toFixed(2)
    );

    // Auto-stop prepaid app session when driver's full prepaid balance + held escrow is consumed
    const totalPrepaidBudget = driverWallet.availableBalance + driverWallet.heldBalance;
    if (
      ACTIVE_SESSION.driverPhone &&
      !ACTIVE_SESSION.isFleetSession &&
      ACTIVE_SESSION.preauthHoldAmount > 0 &&
      totalPrepaidBudget > 0 &&
      ACTIVE_SESSION.accruedCost >= totalPrepaidBudget
    ) {
      const finished = { ...ACTIVE_SESSION, stopReason: 'DeAuthorized' as OcppStopReason, status: 'Completed' as const };
      if (connector) {
        connector.status = 'Available';
        connector.errorCode = 'NoError';
        connector.currentPowerKw = 0;
      }
      settleAndReleaseEscrow(ACTIVE_SESSION.driverPhone, totalPrepaidBudget, ACTIVE_SESSION.preauthHoldAmount, {
        sessionId: finished.sessionId,
        kwhDelivered: finished.kwhDelivered,
      });
      ACTIVE_SESSION = null;
      return;
    }

    // Add periodic MeterValue packet to telemetry log every 3 seconds
    if (ACTIVE_SESSION.elapsedSeconds % 3 === 0) {
      ACTIVE_SESSION.meterValuesLog.push({
        timestamp: new Date().toISOString(),
        soc: Math.round(ACTIVE_SESSION.currentSocPercent * 10) / 10,
        powerKw: Math.round(ACTIVE_SESSION.currentPowerKw * 10) / 10,
        kwhTotal: Math.round(ACTIVE_SESSION.kwhDelivered * 1000) / 1000,
      });
      if (ACTIVE_SESSION.meterValuesLog.length > 30) {
        ACTIVE_SESSION.meterValuesLog.shift();
      }

      // Append OCPP 1.6 Edition 2 MeterValues.req to CSMS OCPP audit log
      OCPP_LOGS.unshift({
        id: `mv-${Date.now()}`,
        timestamp: new Date().toISOString(),
        chargeBoxId: ACTIVE_SESSION.stationId,
        direction: 'INCOMING',
        action: 'MeterValues',
        messageTypeId: 2,
        uniqueId: `mv-${ACTIVE_SESSION.elapsedSeconds}`,
        payload: {
          connectorId: ACTIVE_SESSION.connectorId,
          connectorLabel:
            ACTIVE_SESSION.connectorLabel ||
            (ACTIVE_SESSION.connectorId === 1 ? 'Outlet A' : 'Outlet B'),
          transactionId: ACTIVE_SESSION.transactionId || 98421,
          meterValue: [
            {
              timestamp: new Date().toISOString(),
              sampledValue: [
                {
                  value: ACTIVE_SESSION.kwhDelivered.toFixed(3),
                  context: 'Sample.Periodic',
                  format: 'Raw',
                  measurand: 'Energy.Active.Import.Register',
                  location: 'Outlet',
                  unit: 'kWh',
                },
                {
                  value: ACTIVE_SESSION.currentPowerKw.toFixed(1),
                  context: 'Sample.Periodic',
                  format: 'Raw',
                  measurand: 'Power.Active.Import',
                  location: 'Outlet',
                  unit: 'kW',
                },
                {
                  value: ACTIVE_SESSION.currentSocPercent.toFixed(1),
                  context: 'Sample.Periodic',
                  format: 'Raw',
                  measurand: 'SoC',
                  location: 'EV',
                  unit: 'Percent',
                },
                {
                  value: ACTIVE_SESSION.voltageV.toString(),
                  context: 'Sample.Periodic',
                  format: 'Raw',
                  measurand: 'Voltage',
                  location: 'Outlet',
                  unit: 'V',
                },
                {
                  value: ACTIVE_SESSION.currentA.toString(),
                  context: 'Sample.Periodic',
                  format: 'Raw',
                  measurand: 'Current.Import',
                  location: 'Outlet',
                  unit: 'A',
                },
                {
                  value: (ACTIVE_SESSION.temperatureC || 35.0).toFixed(1),
                  context: 'Sample.Periodic',
                  format: 'Raw',
                  measurand: 'Temperature',
                  location: 'Body',
                  unit: 'Celsius',
                },
              ],
            },
          ],
        },
      });
      if (OCPP_LOGS.length > 80) OCPP_LOGS.pop();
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
    activeSessions: ACTIVE_SESSION ? 1 : 0,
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
  const activeSessions = ACTIVE_SESSION ? 1 : 0;
  const sessionCost = ACTIVE_SESSION?.accruedCost || 0;
  const allUsers = getAllUsers();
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
    energy: {
      totalKwhDispensed,
      totalCompletedSessions: recentChargingHistory.length,
      totalRevenueGhs,
      totalTopupsGhs,
      totalPaymentsCount: recentPaymentHistory.length,
    },
    recentChargingHistory: recentChargingHistory.slice(0, 15),
    recentPaymentHistory: recentPaymentHistory.slice(0, 15),
    sessions: {
      active: activeSessions,
      currentCost: sessionCost,
      kwhDelivered: ACTIVE_SESSION?.kwhDelivered || 0,
      activeSession: ACTIVE_SESSION,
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
  station.connectors = station.connectors.map((c) =>
    connectorId === undefined || c.connectorId === connectorId
      ? { ...c, tariffPerKwh: rounded, tariffGhsPerKwh: rounded }
      : c
  );
  try {
    ocpp16Engine.changeConfigurationKey('MaxPower.ElectricityPriceGhsPerKwh', rounded.toFixed(2));
  } catch {}
  res.json({ success: true, station, tariffPerKwh: rounded });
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
  res.json(OCPP_LOGS);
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

// Stations list (Supports geospatial proximity simulation)
app.get('/api/stations', (req, res) => {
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

  const normalizeStationAvailability = (st: (typeof STATIONS)[number]) =>
    st.isOnline
      ? st
      : {
          ...st,
          connectors: st.connectors.map((c) => ({
            ...c,
            status: 'Unavailable' as const,
            currentPowerKw: 0,
          })),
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
          tariffPerKwh: Number(c.tariffPerKwh) || 5.00,
          tariffGhsPerKwh: Number(c.tariffPerKwh) || 5.00,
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
    res.json(settlePaystackTransaction(transaction));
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
    if (event.event === 'charge.success' && event.data) settlePaystackTransaction(event.data);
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
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Fleet Accounts
app.get('/api/fleet', (_req, res) => {
  res.json(FLEET_ACCOUNT);
});

// Active Session
app.get('/api/session/active', (_req, res) => {
  res.json({ session: ACTIVE_SESSION });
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

// OCPP Remote Start Transaction with Dynamic Prepaid Escrow Hold (min GH₵ 5.00, up to GH₵ 25.00)
app.post(['/api/ocpp/remote-start', '/api/charge/start'], async (req, res) => {
  const { stationId, connectorId, isFleet, vin, preauthHoldAmount = 25, phoneNumber, idTag } = req.body;
  const driverPhone = typeof phoneNumber === 'string' ? phoneNumber.trim() : '';

  if (ACTIVE_SESSION) {
    res.status(400).json({ error: 'An active charging session is already in progress' });
    return;
  }

  const station = STATIONS.find(
    (s) => s.stationId === stationId || s.id === stationId || s.pileNumber === stationId
  ) || STATIONS[0];
  if (!station) {
    res.status(404).json({ error: 'Station not found' });
    return;
  }

  if (!station.isOnline) {
    res.status(409).json({
      error: `${station.name} (${station.stationId}) is currently offline and unavailable for charging.`,
    });
    return;
  }

  // OCPP 1.6J: 'Preparing' means the EV cable is physically plugged in and ready for RemoteStartTransaction!
  const startableStatuses = new Set(['Available', 'Preparing', 'Reserved']);
  const connector =
    station.connectors.find((c) => c.connectorId === Number(connectorId) || c.id === Number(connectorId)) ||
    station.connectors.find((c) => startableStatuses.has(c.status)) ||
    station.connectors[0];
  if (!connector) {
    res.status(404).json({ error: 'Connector not found' });
    return;
  }

  if (!startableStatuses.has(connector.status)) {
    res.status(400).json({ error: `Connector ${connector.connectorId} is currently ${connector.status}` });
    return;
  }

  // Dynamic prepaid escrow hold: minimum GH₵ 5.00 so any top-up >= GH₵ 5.00 starts charging right away
  const MIN_START_BALANCE = 5;
  const maxHold = Math.max(MIN_START_BALANCE, Number(preauthHoldAmount) || 25);
  let effectiveHoldAmount = 0;

  if (!isFleet) {
    const preWallet = getUserWallet(driverPhone);
    if (preWallet.availableBalance < MIN_START_BALANCE) {
      res.status(402).json({
        error: `Minimum GH₵ ${MIN_START_BALANCE.toFixed(2)} wallet balance required to start charging. Available: GH₵ ${preWallet.availableBalance.toFixed(2)}.`,
        required: MIN_START_BALANCE,
        available: preWallet.availableBalance,
        message: `Please top up at least GH₵ ${MIN_START_BALANCE.toFixed(2)} via Mobile Money or Card to start charging.`,
      });
      return;
    }

    effectiveHoldAmount = Number(Math.min(maxHold, preWallet.availableBalance).toFixed(2));
    const holdRes = holdUserEscrow(driverPhone, effectiveHoldAmount, station.name);
    if (!holdRes.success) {
      res.status(402).json({
        error: holdRes.error || 'Insufficient wallet balance for pre-authorization hold',
        required: MIN_START_BALANCE,
        available: holdRes.availableBalance,
        message: 'Please top up your wallet via Mobile Money or Card before unlocking.',
      });
      return;
    }
  }

  const transactionId = ocpp16Engine.allocateTransactionId();
  const resolvedIdTag = idTag || (isFleet ? `FLEET-VIN-${vin || 'GENERIC'}` : 'VID-GH-8842-A');
  const hasRealSocket = ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === station.stationId);
  const currentWallet = getUserWallet(driverPhone);
  const meterStartWh = hasRealSocket ? 0 : 142500;

  // Create active session BEFORE dispatching RemoteStartTransaction so an immediate
  // hardware StartTransaction callback binds its real transactionId to this driver's wallet.
  ACTIVE_SESSION = {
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
    fleetVin: vin || (isFleet ? FLEET_ACCOUNT.vehicles[0].vin : undefined),
    startTime: Date.now(),
    elapsedSeconds: 0,
    remainingMinutes: 24,
    currentSocPercent: isFleet ? 32 : 28,
    targetSocPercent: 85,
    currentPowerKw: hasRealSocket ? 0 : Math.min(connector.maxPowerKw, 120),
    voltageV: hasRealSocket ? 0 : 400.2,
    currentA: hasRealSocket ? 0 : +((Math.min(connector.maxPowerKw, 120) * 1000) / 400.2).toFixed(1),
    kwhDelivered: hasRealSocket ? 0 : 0.05,
    meterStartWh,
    meterStopWh: meterStartWh + (hasRealSocket ? 0 : 50),
    temperatureC: 34.5,
    accruedCost: hasRealSocket ? 0 : +(0.05 * connector.tariffPerKwh).toFixed(2),
    tariffPerKwh: connector.tariffPerKwh,
    cardBalanceGhs: currentWallet.availableBalance,
    currency: 'GHS',
    preauthHoldAmount: isFleet ? 0 : effectiveHoldAmount,
    status: 'Charging',
    meterValuesLog: [
      {
        timestamp: new Date().toISOString(),
        soc: isFleet ? 32 : 28,
        powerKw: hasRealSocket ? 0 : Math.min(connector.maxPowerKw, 120),
        kwhTotal: hasRealSocket ? 0 : 0.05,
      },
    ],
  };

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
      if (wsCmd.deliveredViaWebSocket && wsCmd.responsePayload?.status === 'Rejected') {
        ACTIVE_SESSION = null;
        if (!isFleet && effectiveHoldAmount > 0) {
          settleAndReleaseEscrow(driverPhone, 0, effectiveHoldAmount, {
            sessionId: `rejected-${Date.now()}`,
            kwhDelivered: 0,
            stationName: station.name,
          });
        }
        res.status(409).json({
          error: `The charger rejected RemoteStart on ${connector.label || `Outlet ${connector.connectorId}`}. Ensure the EV cable is firmly plugged in and try again.`,
        });
        return;
      }
    } catch (err: any) {
      console.warn('[OCPP RemoteStart] WebSocket dispatch warning:', err?.message || err);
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
    message: `${ACTIVE_SESSION?.connectorLabel || 'Connector'} (${connector.type}) started via OCPP 1.6J RemoteStartTransaction.`,
    session: ACTIVE_SESSION,
    wallet: getUserWallet(driverPhone),
  });
});

// OCPP Remote Stop Transaction with Real Hardware Stop + Escrow Settlement
app.post(['/api/ocpp/remote-stop', '/api/charge/stop'], async (req, res) => {
  const stopReason: OcppStopReason = (req.body?.reason as OcppStopReason) || 'Remote';
  const reqStationId = typeof req.body?.stationId === 'string' ? req.body.stationId.trim() : '';
  const reqConnectorId = req.body?.connectorId !== undefined ? Number(req.body.connectorId) : undefined;

  // Allow stopping a physical charger gun even if ACTIVE_SESSION wasn't created via app
  if (!ACTIVE_SESSION) {
    if (reqStationId) {
      const targetStation = STATIONS.find(
        (s) => s.stationId === reqStationId || s.id === reqStationId || s.pileNumber === reqStationId
      );
      if (targetStation) {
        const hasSocket = ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === targetStation.stationId);
        if (hasSocket) {
          try {
            await ocpp16Engine.dispatchCentralSystemCommand(targetStation.stationId, 'RemoteStopTransaction', {
              transactionId: 1,
            });
          } catch {}
          if (reqConnectorId) {
            try {
              await ocpp16Engine.dispatchCentralSystemCommand(targetStation.stationId, 'UnlockConnector', {
                connectorId: reqConnectorId,
              });
            } catch {}
          }
        }
        const conn = targetStation.connectors.find((c) => c.connectorId === reqConnectorId);
        if (conn) {
          conn.status = 'Available';
          conn.currentPowerKw = 0;
        }
        res.json({
          success: true,
          message: 'RemoteStopTransaction dispatched to charger.',
          wallet: getUserWallet(req.body?.phoneNumber),
        });
        return;
      }
    }
    res.status(400).json({ error: 'No active session to stop' });
    return;
  }

  const session = { ...ACTIVE_SESSION };
  session.stopReason = stopReason;
  const station = STATIONS.find((s) => s.stationId === session.stationId);
  const connector = station?.connectors.find((c) => c.connectorId === session.connectorId);

  // Send REAL OCPP 1.6J RemoteStopTransaction over live WebSocket if physical charger is connected
  if (station && ocpp16Engine.getConnectedChargePoints().some((cp) => cp.chargeBoxId === station.stationId)) {
    try {
      await ocpp16Engine.dispatchCentralSystemCommand(station.stationId, 'RemoteStopTransaction', {
        transactionId: session.transactionId || 1,
      });
    } catch (err: any) {
      console.warn('[OCPP RemoteStop] WebSocket dispatch warning:', err?.message || err);
    }
  }

  if (connector) {
    connector.status = 'Available';
    connector.errorCode = 'NoError';
    connector.currentPowerKw = 0;
  }

  const driverPhone = req.body.phoneNumber || session.driverPhone || '';

  // Financial reconciliation (idempotent & strictly guarded)
  if (!session.isFleetSession && driverPhone && session.preauthHoldAmount > 0) {
    const actualCost = Math.round(session.accruedCost * 100) / 100;
    const holdAmount = session.preauthHoldAmount;

    settleAndReleaseEscrow(driverPhone, actualCost, holdAmount, {
      sessionId: session.sessionId,
      kwhDelivered: session.kwhDelivered,
      stationName: station?.name || session.stationName,
    });
  } else if (session.isFleetSession) {
    FLEET_ACCOUNT.currentUtilization += session.accruedCost;
  }

  ACTIVE_SESSION = null;
  const currentWallet = getUserWallet(driverPhone);

  res.json({
    success: true,
    message: 'Session terminated via OCPP 1.6J StopTransaction. Connector unlatched and escrow settled.',
    completedSession: session,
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

  ACTIVE_SESSION = {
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

  ACTIVE_SESSION = null;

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
async function startServer() {
  await initUserStore();
  await initSupportStore();
  const httpServer = http.createServer(app);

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

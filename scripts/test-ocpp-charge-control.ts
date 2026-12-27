import assert from 'node:assert/strict';
import { Ocpp16Engine } from '../server/ocpp16';
import type { ActiveTelemetrySession, ChargingStation, OcppMessage } from '../src/types';

// Simulate the exact real MaxPower VCP160 hardware frames observed from CL-KSI-001 & CL-KSI-002
const stations: ChargingStation[] = [
  {
    id: 'st-01',
    stationId: 'CL-KSI-001',
    name: 'Greenwood Event Center Station 1',
    operator: 'Wilpower',
    address: 'Kumasi',
    latitude: 6.6697,
    longitude: -1.5996,
    isOnline: true,
    rating: 5,
    amenities: [],
    connectors: [
      {
        id: 101,
        connectorId: 1,
        label: 'Outlet A',
        type: 'GB/T',
        maxPowerKw: 160,
        status: 'Preparing',
        tariffPerKwh: 5.0,
      },
      {
        id: 102,
        connectorId: 2,
        label: 'Outlet B',
        type: 'GB/T',
        maxPowerKw: 160,
        status: 'Available',
        tariffPerKwh: 5.0,
      },
    ],
  },
];

let activeSession: ActiveTelemetrySession | null = {
  sessionId: 'ses-test-1',
  transactionId: 98440,
  stationId: 'CL-KSI-001',
  stationName: 'Greenwood Event Center Station 1',
  connectorId: 1,
  connectorLabel: 'Outlet A',
  connectorType: 'GB/T',
  idTag: 'WP595749197',
  userId: '+233595749197',
  driverPhone: '+233595749197',
  isFleetSession: false,
  isRealHardware: true,
  startTime: Date.now(),
  elapsedSeconds: 5,
  currentSocPercent: 0,
  targetSocPercent: 85,
  currentPowerKw: 0,
  voltageV: 0,
  currentA: 0,
  kwhDelivered: 0,
  meterStartWh: 0,
  meterStopWh: 0,
  accruedCost: 0,
  tariffPerKwh: 5.0,
  currency: 'GHS',
  preauthHoldAmount: 25.0, // Driver asked for 5.0 kWh = GH₵ 25.00
  targetKwh: 5.0,
  targetCostGhs: 25.0,
  autoStopTriggered: false,
  status: 'Charging',
  meterValuesLog: [],
};

let autoStopFiredCount = 0;
const logs: OcppMessage[] = [];

const engine = new Ocpp16Engine({
  getStations: () => stations,
  getActiveSession: () => activeSession,
  setActiveSession: (s) => {
    activeSession = s;
  },
  getLogs: () => logs,
  pushLog: (chargeBoxId, direction, action, payload, messageTypeId, uniqueId) => {
    const m: OcppMessage = {
      id: `m-${Date.now()}`,
      timestamp: new Date().toISOString(),
      chargeBoxId,
      direction,
      action,
      payload,
      messageTypeId,
      uniqueId,
    };
    logs.push(m);
    return m;
  },
  onRemoteStartSession: ({ transactionId }) => {
    if (!activeSession) {
      throw new Error('PHANTOM_RECONSTRUCTION_CALLED');
    }
    activeSession.transactionId = transactionId;
    return activeSession;
  },
  onRemoteStopSession: ({ transactionId }) => {
    if (activeSession && (!transactionId || activeSession.transactionId === transactionId)) {
      const stopped = activeSession;
      activeSession = null;
      return { session: stopped, totalCostGhs: stopped.accruedCost };
    }
    return { session: null, totalCostGhs: 0 };
  },
  onMeterValuesUpdate: (ses) => {
    if (ses.targetKwh && ses.kwhDelivered >= ses.targetKwh && !ses.autoStopTriggered) {
      ses.autoStopTriggered = true;
      autoStopFiredCount += 1;
    }
  },
});

// 1. Hardware sends StartTransaction with cumulative lifetime meterStart = 112037 Wh (real value observed on CL-KSI-001!)
const startConf = engine.handleChargePointCall(
  'CL-KSI-001',
  'StartTransaction',
  { connectorId: 1, idTag: 'WP595749197', meterStart: 112037, timestamp: new Date().toISOString() },
  'st-1',
  true
);
assert.equal(startConf[0], 3);
assert.equal(activeSession?.meterStartWh, 112037, 'meterStartWh must anchor to real hardware lifetime register');

// 2. Hardware sends real MaxPower MeterValues with Outlet + Inlet + EV samples (mid-session: +2.0 kWh = 114037 Wh)
engine.handleChargePointCall(
  'CL-KSI-001',
  'MeterValues',
  {
    connectorId: 1,
    transactionId: activeSession?.transactionId,
    meterValue: [
      {
        timestamp: new Date().toISOString(),
        sampledValue: [
          { value: '114037', measurand: 'Energy.Active.Import.Register', unit: 'Wh', location: 'Outlet' },
          { value: '881.3', measurand: 'Voltage', unit: 'V', location: 'Outlet' },
          { value: '45.5', measurand: 'Current.Import', unit: 'A', location: 'Outlet' },
          { value: '40099', measurand: 'Power.Active.Import', unit: 'W', location: 'Outlet' },
          { value: '42', measurand: 'SoC', unit: 'Percent', location: 'EV' },
          { value: '239.3', measurand: 'Voltage', unit: 'V', phase: 'L1-N', location: 'Inlet' },
          { value: '999.0', measurand: 'Voltage', unit: 'V', location: 'EV' },
          { value: '399.0', measurand: 'Current.Import', unit: 'A', location: 'EV' },
          { value: '35', measurand: 'Temperature', unit: 'Celsius', location: 'Body' },
        ],
      },
    ],
  },
  'mv-1',
  true
);

assert.equal(activeSession?.kwhDelivered, 2.0, 'Must subtract lifetime meterStartWh (114037 - 112037 = 2.0 kWh), NOT bill 114.037 kWh!');
assert.equal(activeSession?.accruedCost, 10.0, '2.0 kWh * GH₵ 5.00 must equal GH₵ 10.00');
assert.equal(activeSession?.voltageV, 881.3, 'Must preserve Outlet voltage (881.3 V), ignoring Inlet 239.3 V and EV 999.0 V');
assert.equal(activeSession?.currentA, 45.5, 'Must preserve Outlet current (45.5 A), ignoring EV ceiling 399.0 A');
assert.equal(activeSession?.currentPowerKw, 40.1, '40099 W must convert cleanly to 40.1 kW');
assert.equal(activeSession?.currentSocPercent, 42, 'SoC from EV must be 42%');
assert.equal(autoStopFiredCount, 0, 'Auto-stop must NOT fire at 2.0 kWh when target is 5.0 kWh');

// 3. Hardware sends MeterValues hitting driver's chosen 5.0 kWh target (112037 + 5050 = 117087 Wh)
engine.handleChargePointCall(
  'CL-KSI-001',
  'MeterValues',
  {
    connectorId: 1,
    transactionId: activeSession?.transactionId,
    meterValue: [
      {
        timestamp: new Date().toISOString(),
        sampledValue: [
          { value: '117087', measurand: 'Energy.Active.Import.Register', unit: 'Wh', location: 'Outlet' },
          { value: '40000', measurand: 'Power.Active.Import', unit: 'W', location: 'Outlet' },
        ],
      },
    ],
  },
  'mv-2',
  true
);

assert.equal(activeSession?.kwhDelivered, 5.05);
assert.equal(autoStopFiredCount, 1, 'Auto-stop MUST fire immediately when real hardware reaches chosen 5.0 kWh target!');
assert.equal(engine.getLastTransactionId('CL-KSI-001', 1), activeSession?.transactionId, 'Last transactionId must be tracked per connector');

// 4. Regression test: meterStart=0 and first MeterValues arrives at 38s with lifetime odometer 106,900 Wh
// Must anchor meterStartWh=106900 (0.000 kWh), NOT bill 106.90 kWh!
activeSession.meterStartWh = 0;
activeSession.meterStopWh = 0;
activeSession.kwhDelivered = 0;
activeSession.accruedCost = 0;
activeSession.elapsedSeconds = 38;
activeSession.autoStopTriggered = false;
engine.handleChargePointCall(
  'CL-KSI-001',
  'MeterValues',
  {
    connectorId: 1,
    transactionId: activeSession.transactionId,
    meterValue: [
      {
        timestamp: new Date().toISOString(),
        sampledValue: [
          { value: '106900', measurand: 'Energy.Active.Import.Register', unit: 'Wh', location: 'Outlet' },
          { value: '40000', measurand: 'Power.Active.Import', unit: 'W', location: 'Outlet' },
        ],
      },
    ],
  },
  'mv-odometer-anchor',
  true
);
assert.equal(activeSession.meterStartWh, 106900, 'Must anchor lifetime odometer even after 38s');
assert.equal(activeSession.kwhDelivered, 0, 'Anchored first reading must be 0 kWh, never 106.90 kWh');
assert.equal(activeSession.accruedCost, 0, 'Anchored first reading cost must be GH₵ 0.00');

// Next reading 500 Wh later must report exact 0.500 kWh = GH₵ 2.50
activeSession.elapsedSeconds = 65;
engine.handleChargePointCall(
  'CL-KSI-001',
  'MeterValues',
  {
    connectorId: 1,
    transactionId: activeSession.transactionId,
    meterValue: [
      {
        timestamp: new Date().toISOString(),
        sampledValue: [
          { value: '107400', measurand: 'Energy.Active.Import.Register', unit: 'Wh', location: 'Outlet' },
        ],
      },
    ],
  },
  'mv-odometer-delta',
  true
);
assert.equal(activeSession.kwhDelivered, 0.5, 'Exact consumption after anchor must be 0.500 kWh');
assert.equal(activeSession.accruedCost, 2.5, 'Exact cost for 0.500 kWh must be GH₵ 2.50');

// 5. Dual-gun isolation regression test on Station 1 (CL-KSI-001 Outlet A + Outlet B)
// Stopping Outlet A must NEVER return Outlet B's transactionId!
const txA = engine.getLastTransactionId('CL-KSI-001', 1);
assert.ok(txA && txA > 0, 'Outlet A must have its own transactionId');
engine.handleChargePointCall(
  'CL-KSI-001',
  'StartTransaction',
  {
    connectorId: 2,
    idTag: 'WP240000002',
    meterStart: 200000,
    timestamp: new Date().toISOString(),
  },
  'start-gun-b',
  true
);
const txB = engine.getLastTransactionId('CL-KSI-001', 2);
assert.ok(txB && txB !== txA, 'Outlet B must have a distinct transactionId from Outlet A');
assert.equal(engine.getLastTransactionId('CL-KSI-001', 1), txA, 'Outlet A transactionId must stay isolated from Outlet B');

// When Outlet A stops, querying Outlet A must return undefined (NEVER Outlet B's txB!)
engine.handleChargePointCall(
  'CL-KSI-001',
  'StopTransaction',
  {
    transactionId: txA,
    meterStop: 107400,
    reason: 'Remote',
    timestamp: new Date().toISOString(),
  },
  'stop-gun-a',
  true
);
assert.equal(
  engine.getLastTransactionId('CL-KSI-001', 1),
  undefined,
  'Stopped Outlet A must NEVER fall back to Outlet B transactionId!'
);
assert.equal(
  engine.getLastTransactionId('CL-KSI-001', 2),
  txB,
  'Outlet B transactionId must remain active and untouched when Outlet A stops'
);

// 6. Power-outage offline detection regression test:
// Raw WebSocket PONG (isOcppFrame=false) must NOT refresh OCPP lastSeenAt or mask a power outage!
const staleIso = new Date(Date.now() - 120_000).toISOString();
const rhInternal = (engine as any).realHardwareMap.get('CL-KSI-001');
rhInternal.lastSeenAt = staleIso;
rhInternal.lastHeartbeat = staleIso;
stations[0].lastHeartbeat = staleIso;
stations[0].isOnline = true;
engine.touchSocketActivity('CL-KSI-001', false); // simulated proxy PONG without OCPP frame
engine.checkHeartbeatTimeout(95_000);
assert.equal(stations[0].isOnline, false, 'Power outage with no OCPP Heartbeat for >95s MUST mark station OFFLINE even if proxy PONGs');

// 7. Trailing post-stop MeterValues regression test (reproduces CL-KSI-002 tx 98678):
// After StopTransaction for txA, a trailing MeterValues 700ms later (e.g. 10.8V, 111.5A, 1.2 kW)
// MUST NEVER reconstruct a phantom active session!
activeSession = null;
engine.handleChargePointCall(
  'CL-KSI-001',
  'MeterValues',
  {
    connectorId: 1,
    transactionId: txA,
    meterValue: [
      {
        timestamp: new Date().toISOString(),
        sampledValue: [
          { value: '102450', measurand: 'Energy.Active.Import.Register', unit: 'Wh', location: 'Outlet' },
          { value: '10.8', measurand: 'Voltage', unit: 'V', location: 'Outlet' },
          { value: '111.5', measurand: 'Current.Import', unit: 'A', location: 'Outlet' },
          { value: '1200', measurand: 'Power.Active.Import', unit: 'W', location: 'Outlet' },
        ],
      },
    ],
  },
  'mv-trailing-after-stop',
  true
);
assert.equal(activeSession, null, 'Trailing MeterValues after StopTransaction MUST NEVER resurrect a phantom session!');

// 8. StatusNotification(Available) must close a stale session even if frozen currentPowerKw > 0.1
activeSession = {
  sessionId: 'ses-stale-frozen',
  transactionId: 99901,
  stationId: 'CL-KSI-001',
  stationName: 'Wilpower Station 1',
  chargeBoxId: 'CL-KSI-001',
  connectorId: 1,
  connectorLabel: 'Outlet A',
  connectorType: 'GB/T',
  idTag: 'WP595749197',
  userId: '+233595749197',
  driverPhone: '+233595749197',
  isFleetSession: false,
  isRealHardware: true,
  startTime: Date.now() - 120_000,
  elapsedSeconds: 120,
  currentSocPercent: 31,
  targetSocPercent: 85,
  currentPowerKw: 1.2,
  voltageV: 10.8,
  currentA: 111.5,
  kwhDelivered: 1.5,
  meterStartWh: 100000,
  meterStopWh: 101500,
  accruedCost: 7.5,
  tariffPerKwh: 5.0,
  currency: 'GHS',
  preauthHoldAmount: 25.0,
  status: 'Charging',
  meterValuesLog: [],
};
engine.handleChargePointCall(
  'CL-KSI-001',
  'StatusNotification',
  { connectorId: 1, status: 'Available', errorCode: 'NoError' },
  'status-available-clears-stale',
  true
);
assert.equal(activeSession, null, 'StatusNotification(Available) with no recent live MeterValues must close stale session even if frozen power > 0.1 kW');
assert.equal(stations[0].connectors[0].currentPowerKw, 0, 'Connector power must reset to 0 kW when Available');

console.log('ALL REAL MAXPOWER OCPP 1.6J METERING, DUAL-GUN ISOLATION, POWER-OUTAGE & PHANTOM-SESSION TESTS PASSED!');
process.exit(0);

import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

// Keep test data out of the real data directory.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-charger-ledger-'));
process.chdir(tmp);

const { Ocpp16Engine } = await import('../server/ocpp16');
const ledger = await import('../server/chargerLedger');
const revenue = await import('../server/chargingLedger');

const stations: any[] = [
  {
    id: 'st-01',
    stationId: 'CL-KSI-001',
    name: 'Wilpower Station 1',
    operator: 'Wilpower',
    address: 'Kumasi',
    latitude: 6.6697,
    longitude: -1.5996,
    isOnline: true,
    rating: 5,
    amenities: [],
    connectors: [
      { id: 101, connectorId: 1, label: 'Outlet A', type: 'GB/T', maxPowerKw: 160, status: 'Available', tariffPerKwh: 5 },
      { id: 102, connectorId: 2, label: 'Outlet B', type: 'GB/T', maxPowerKw: 160, status: 'Available', tariffPerKwh: 5 },
    ],
  },
];

let liveStarts = 0;
let liveStops = 0;
const engine = new Ocpp16Engine({
  getStations: () => stations,
  getActiveSession: () => null,
  setActiveSession: () => {},
  getLogs: () => [],
  pushLog: (chargeBoxId: string, direction: any, action: any, payload: any) =>
    ({ id: 'x', timestamp: new Date().toISOString(), chargeBoxId, direction, action, messageTypeId: 2, payload } as any),
  onRemoteStartSession: (() => {
    liveStarts++;
    return { meterStartWh: 0, meterStopWh: 0 } as any;
  }) as any,
  onRemoteStopSession: (() => {
    liveStops++;
    return { session: null, totalCostGhs: 0 };
  }) as any,
  onChargerTransactionEvent: (ev) => {
    if (ev.type === 'START' && ev.transactionId !== undefined) {
      ledger.recordChargerStart({
        stationId: ev.chargeBoxId,
        connectorId: ev.connectorId ?? 1,
        transactionId: ev.transactionId,
        idTag: ev.idTag,
        meterStartWh: ev.meterWh,
        startedAt: ev.timestamp,
        replay: ev.replay,
      });
    } else if (ev.type === 'METER') {
      ledger.anchorChargerStartMeter({
        stationId: ev.chargeBoxId,
        connectorId: ev.connectorId,
        transactionId: ev.transactionId,
        lifetimeWh: ev.meterWh,
      });
    } else if (ev.type === 'STOP' && ev.transactionId !== undefined) {
      ledger.recordChargerStop({
        stationId: ev.chargeBoxId,
        connectorId: ev.connectorId,
        transactionId: ev.transactionId,
        meterStopWh: ev.meterWh,
        stoppedAt: ev.timestamp,
        reason: ev.reason,
      });
    }
  },
});

const call = (action: string, payload: any) =>
  engine.handleChargePointCall('CL-KSI-001', action as any, payload, `u-${Math.random()}`, true, '10.0.0.1') as any;

const now = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();

// 1. Outlet A and Outlet B transactions are tracked separately and never mix.
const startA = call('StartTransaction', { connectorId: 1, idTag: 'WP595749197', meterStart: 80522, timestamp: iso(now - 600000) });
const startB = call('StartTransaction', { connectorId: 2, idTag: 'WP550000100', meterStart: 114118, timestamp: iso(now - 500000) });
const txA = startA[2].transactionId as number;
const txB = startB[2].transactionId as number;
assert.notEqual(txA, txB);
assert.equal(liveStarts, 2, 'live starts open normal sessions');

call('StopTransaction', { transactionId: txB, meterStop: 114618, timestamp: iso(now - 200000), reason: 'Remote' });
call('StopTransaction', { transactionId: txA, meterStop: 85522, timestamp: iso(now - 100000), reason: 'Remote' });

let outlets = ledger.buildOutletMeterSummary();
const a = outlets.find((o) => o.connectorId === 1)!;
const b = outlets.find((o) => o.connectorId === 2)!;
assert.equal(a.liveKwh, 5, 'Outlet A energy comes from its own meter');
assert.equal(b.liveKwh, 0.5, 'Outlet B energy comes from its own meter');
assert.equal(a.label, 'Outlet A');
assert.equal(b.label, 'Outlet B');
assert.equal(a.firstMeterStartKwh, 80.522);
assert.equal(b.firstMeterStartKwh, 114.118);
console.log('ok: per-outlet energy from charger meters');

// 2. Meter reporting zero at start is re-anchored from the lifetime register.
const startZero = call('StartTransaction', { connectorId: 1, idTag: 'WP1', meterStart: 0, timestamp: iso(now - 90000) });
const txZero = startZero[2].transactionId as number;
call('MeterValues', {
  connectorId: 1,
  transactionId: txZero,
  meterValue: [{ timestamp: iso(now - 80000), sampledValue: [{ measurand: 'Energy.Active.Import.Register', unit: 'Wh', value: '85522', location: 'Outlet' }] }],
});
call('StopTransaction', { transactionId: txZero, meterStop: 86022, timestamp: iso(now - 60000), reason: 'Remote' });
outlets = ledger.buildOutletMeterSummary();
const a2 = outlets.find((o) => o.connectorId === 1)!;
assert.equal(a2.liveKwh, 5.5, 'zero start meter anchored to lifetime register');
assert.equal(a2.unexplainedKwh, 0, 'consecutive sessions on Outlet A are continuous');
console.log('ok: zero-start meter anchored, continuity holds');

// 3. Offline replay: recorded as history, never opens a live session.
const beforeStarts = liveStarts;
const beforeStops = liveStops;
const replayStart = call('StartTransaction', { connectorId: 2, idTag: 'OLD1', meterStart: 100000, timestamp: iso(now - 3 * 86400000) });
const replayTx = replayStart[2].transactionId as number;
assert.equal(liveStarts, beforeStarts, 'replayed start must not open a live session');
call('StopTransaction', { transactionId: replayTx, meterStop: 101250, timestamp: iso(now - 3 * 86400000 + 1800000), reason: 'EVDisconnected' });
assert.equal(liveStops, beforeStops, 'replayed stop must not settle anything');
const replayed = ledger.listChargerTransactions(50).find((t) => t.transactionId === replayTx)!;
assert.equal(replayed.source, 'OFFLINE_REPLAY');
assert.equal(replayed.energyKwh, 1.25);
assert.equal(replayed.durationSeconds, 1800);
console.log('ok: offline replay is history only');

// 4. Settled-first sessions get the charger's final reading attached without changing billing.
const rec: any = revenue.recordCompletedChargingSession({
  session: {
    sessionId: 'ses-1', transactionId: 555, stationId: 'CL-KSI-001', stationName: 'Wilpower Station 1', connectorId: 2,
    connectorLabel: 'Outlet B', driverPhone: '+233595749197', kwhDelivered: 4.9, tariffPerKwh: 5, accruedCost: 24.5,
    preauthHoldAmount: 25, startTime: now - 60000, isFleetSession: false, stopReason: 'Remote',
  } as any,
  actualCost: 24.5,
  refundedAmount: 0.5,
  driverName: 'Test',
});
assert.ok(rec);
assert.ok(revenue.attachChargerReading({ stationId: 'CL-KSI-001', connectorId: 2, transactionId: 555, meterStartWh: 114618, meterStopWh: 119650 }));
const attached = revenue.getAllChargingRecords().find((r) => r.sessionId === 'ses-1')!;
assert.equal(attached.chargerKwh, 5.032);
assert.equal(attached.kwhDelivered, 4.9, 'billed energy untouched');
assert.equal(attached.amountGhs, 24.5, 'billed amount untouched');
assert.equal(revenue.energyOf(attached), 5.032);
const dash: any = revenue.buildChargingRevenueDashboard([], [], 'all', []);
const outB = dash.byOutlet.find((o: any) => o.connectorId === 2);
assert.equal(outB.dispensedKwh, 5.032);
assert.equal(outB.billedKwh, 4.9);
console.log('ok: charger reading reconciled against billing, outlets segregated');

// 5. Historical import safeguards.
const rows = [
  { transactionId: 7001, connectorId: 'A', startedAt: '2026-01-10T08:00:00Z', stoppedAt: '2026-01-10T09:00:00Z', meterStart: 70.1, meterStop: 75.6, stopReason: 'Local' },
  { connectorId: 'B', startedAt: '2026-01-11T08:00:00Z', stoppedAt: '2026-01-11T08:30:00Z', meterStart: 100, meterStop: 102 },
  { connectorId: 'A', startedAt: 'garbage', meterStart: 1 },
  { connectorId: 'A', startedAt: '2026-01-12T08:00:00Z', stoppedAt: '2026-01-12T09:00:00Z', meterStart: 10, meterStop: 5 },
  { connectorId: 'A', startedAt: '2026-01-10T08:00:00Z', stoppedAt: '2026-01-10T09:00:00Z', meterStart: 70.1, meterStop: 75.6 },
];
const common = { stationId: 'CL-KSI-001', originalSource: 'Manufacturer export test fixture', meterUnit: 'kWh' as const };
const totalBefore = ledger.listChargerTransactions(1000).length;

const dry = ledger.importHistoricalChargerRecords({ ...common, rows, dryRun: true });
assert.equal(dry.inserted, 2);
assert.equal(dry.rejected, 2);
assert.equal(dry.skipped, 1);
assert.equal(ledger.listChargerTransactions(1000).length, totalBefore, 'dry run writes nothing');

const real = ledger.importHistoricalChargerRecords({ ...common, rows, dryRun: false });
assert.equal(real.inserted, 2);
assert.equal(ledger.listChargerTransactions(1000).length, totalBefore + 2);
const again = ledger.importHistoricalChargerRecords({ ...common, rows, dryRun: false });
assert.equal(again.inserted, 0, 'second import is idempotent');
assert.equal(again.skipped, 3);

const noUnit = ledger.importHistoricalChargerRecords({ ...common, meterUnit: undefined as any, rows: [rows[0]], dryRun: true });
assert.equal(noUnit.rejected, 1, 'undeclared meter unit is rejected, never guessed');

const imported = ledger.listChargerTransactions(1000).find((t) => t.transactionId === 7001)!;
assert.equal(imported.source, 'IMPORT');
assert.equal(imported.energyKwh, 5.5);
assert.equal(imported.meterStartWh, 70100);
assert.ok(imported.importedAt && imported.importBatchId);
assert.equal(revenue.getAllChargingRecords().length, 1, 'imports never create revenue records');
console.log('ok: import validation, dedupe, dry run, idempotency');

// 6. Rollback removes only the imported batch.
const rb = ledger.rollbackImportBatch(real.batchId!);
assert.equal(rb?.removed, 2);
assert.equal(ledger.listChargerTransactions(1000).length, totalBefore);
assert.equal(ledger.rollbackImportBatch(real.batchId!), null, 'cannot roll back twice');
assert.ok(ledger.listChargerTransactions(1000).some((t) => t.source === 'LIVE_OCPP'), 'live records survive rollback');
console.log('ok: rollback');

console.log('ALL CHARGER LEDGER, OUTLET RECONCILIATION AND HISTORICAL IMPORT TESTS PASSED!');
process.exit(0);

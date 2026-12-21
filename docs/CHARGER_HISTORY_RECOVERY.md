# Charger history recovery: YH-EVC-DC2V1

Status: investigated 21 Dec 2026. Nothing here was sent to the charger's old platform, and no setting on the charger was changed.

## Stage 1: What the system did before this work

| Question | Finding (from the code) |
| --- | --- |
| How does the charger talk to us? | OCPP 1.6J over a plain WebSocket at `/ocpp/1.6/<charger id>`, handled by our own engine in `server/ocpp16.ts`. We are the central system. |
| Messages handled | BootNotification, Heartbeat, StatusNotification, StartTransaction, StopTransaction, MeterValues, DataTransfer (acknowledged only), Diagnostics and Firmware status notifications. Commands we can send include GetConfiguration, GetDiagnostics, TriggerMessage, RemoteStart and RemoteStop. |
| Were Start/Stop/MeterValues stored? | No. They only fed the live session and the billing record. The raw charger readings were not kept. |
| Message log | Only the last 80 messages in memory, lost on every restart. |
| Transaction numbers | Restarted from 98420 on every restart, so numbers could repeat. |
| Two outlets | Supported, but see the faults below. |

Faults found and fixed:

1. **Readings could land on the wrong outlet.** When a charger message did not match a session exactly, the lookup fell back to any session on the same station, and then to any session anywhere. A reading for one gun could be applied to the other gun's session. Charger messages now only match their own outlet or transaction.
2. **Final energy was lost.** When a driver stopped from the app, the session was settled on the last 10 second reading. The charger's final StopTransaction arrived afterwards and was ignored, so energy dispensed was under-counted.
3. **Every old record was labelled Outlet A.** Records built from wallet history had no outlet, so they were all shown as Outlet A. They now say "Not recorded".
4. **Late transactions would have opened live sessions.** A charger replays transactions it stored while offline. We would have treated each as a new live charge.

## Stage 2: Can history be recovered?

| Source | Classification | Evidence |
| --- | --- | --- |
| OCPP download of past transactions | Not supported by the protocol | OCPP 1.6J has no command that returns a charger's stored transaction history. |
| Transactions the charger queued and never delivered | Supported and implemented | A charger must hold Start/Stop messages it could not deliver and send them on reconnect. We now capture these as history only. Whether any exist is unknown until the next reconnect. Anything it already delivered to the old platform is gone from its queue. |
| GetDiagnostics (log upload) | Needs the manufacturer | Standard command, but it needs an upload address we control and the manufacturer to confirm the log contains charge records. Not triggered. |
| DataTransfer vendor commands | Needs the manufacturer | The vendor id and message names are not documented to us. We will not guess. |
| Read charger settings | Supported and implemented | New "Read charger settings" button runs GetConfiguration, which only reads. It shows the settings and features this firmware reports. |
| YKC platform | Needs authorisation | The charger shows YKC as its operating platform (121.43.69.62:8767). YKC's own protocol stores completed orders on the platform. The records are most likely held under the account of whoever registered the charger. We have not contacted that address. |
| Charger screen or USB export | Needs physical access | Many DC chargers have an order history screen or a USB export. Not confirmed for this model. Looking at a history screen changes nothing. Do not factory reset, update firmware or change the platform settings. |
| Meter over Modbus (DJSF) | Not suitable | The meter sits on the charger's internal RS485 bus. Meters in this family give cumulative energy, not a list of sessions. Reaching it means opening the cabinet. |

The meter readings seen on the charger screen (Gun A 80.522, Gun B 114.118) are lifetime totals, not sessions. They are useful as a check: the new "Charger meter check" shows the meter value at our first recorded session on each outlet, and flags energy the meter counted that no record explains.

## Stage 3: What was added

- `server/chargerLedger.ts`: keeps the charger's own start and stop readings per outlet, in the same database as everything else. Records are marked Live, Sent late by charger, or Imported.
- Late transactions from the charger are recorded as history only. They never start a session, hold money or send messages.
- When the app settles first and the charger's final reading arrives later, the reading is attached to that charge. What the driver paid is never changed. The difference is shown.
- Admin, Revenue page:
  - Energy by outlet (Outlet A and Outlet B separate), dispensed against billed.
  - Charger meter check.
  - Charger records list.
  - Add past charging records: preview first, then import. Duplicates are skipped, bad rows are rejected with a reason, the meter unit must be stated, and each import can be removed again. Every import and rejection is written to `data/charger-import-audit.log`.
- Transaction numbers now continue from the highest recorded number after a restart.

## Stage 4: Verification

`scripts/test-charger-ledger.ts` covers per-outlet energy, a zero start meter, a late transaction, attaching the charger reading without changing billing, import validation, duplicate handling, preview, repeat import, rollback, and that imports create no revenue records. All pass. These use made-up records. No real historical record has been recovered.

## Stage 5: Result

1. Can history be recovered? Not through anything we can reach today.
2. Records found: none.
3. Method used: none yet. The capture of late transactions is waiting for the charger to send any.
4. Genuine records recovered: 0.
5. Incomplete records: not applicable.
6. What is needed: the YKC account owner or the seller to export orders for this charger, or the manufacturer to confirm a diagnostics or vendor command.
7. Built: everything in Stage 3.
8. Limits: no live charger was available from this environment, so the new capture has only been tested with simulated messages.

## What to ask the manufacturer or seller

> Charger model YH-EVC-DC2V1, hardware D2V3, software DC2_D_V3.11.15-9392, network card YH-4G-724UG, OCPP 1.6J.
> 1. Can the stored charging orders be exported, from the charger or from the YKC platform? In what format?
> 2. Does the firmware support GetDiagnostics, and what does the uploaded file contain?
> 3. Which DataTransfer vendor id and message names does it accept?
> 4. Does it hold completed orders in local memory, and for how many?
> 5. Which account on YKC holds this charger, and the pile or equipment number to search for? The screen shows equipment number 0.
> 6. Meter unit used in OCPP MeterValues and meterStart, and whether the lifetime register is cumulative from manufacture.

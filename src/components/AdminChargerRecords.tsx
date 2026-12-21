import React, { useMemo, useState } from 'react';

export interface OutletEnergyRow {
  key: string;
  stationId: string;
  stationName: string;
  connectorId: number;
  connectorLabel: string;
  revenueGhs: number;
  billedKwh: number;
  dispensedKwh: number;
  sessions: number;
}

export interface OutletMeterRow {
  key: string;
  stationId: string;
  connectorId: number;
  label: string;
  liveSessions: number;
  liveKwh: number;
  importedSessions: number;
  importedKwh: number;
  openSessions: number;
  firstMeterStartKwh: number | null;
  latestMeterKwh: number | null;
  unexplainedKwh: number;
  gaps: Array<{ afterAt: string; beforeAt: string; kwh: number }>;
}

export interface ChargerTxRow {
  id: string;
  stationId: string;
  connectorId: number;
  transactionId?: number;
  startedAt: string;
  stoppedAt?: string;
  meterStartWh: number;
  meterStopWh?: number;
  energyKwh?: number;
  durationSeconds?: number;
  status: 'IN_PROGRESS' | 'COMPLETED';
  stopReason?: string;
  source: 'LIVE_OCPP' | 'OFFLINE_REPLAY' | 'IMPORT';
  originalSource?: string;
  importBatchId?: string;
}

export interface ImportBatchRow {
  id: string;
  createdAt: string;
  label: string;
  originalSource: string;
  inserted: number;
  skipped: number;
  rejected: number;
  rolledBackAt?: string;
}

interface Props {
  byOutlet: OutletEnergyRow[];
  outlets: OutletMeterRow[];
  recent: ChargerTxRow[];
  batches: ImportBatchRow[];
  stations: Array<{ stationId: string; name: string }>;
  onChanged: () => void;
}

const outletName = (stationId: string, connectorId: number) => {
  const st = stationId === 'CL-KSI-002' ? 'Wilpower Station 2' : 'Wilpower Station 1';
  const out = connectorId === 1 ? 'Outlet A' : connectorId === 2 ? 'Outlet B' : connectorId > 0 ? `Outlet ${connectorId}` : 'Outlet not recorded';
  return `${st}, ${out}`;
};

const SOURCE_LABEL: Record<ChargerTxRow['source'], string> = {
  LIVE_OCPP: 'Live',
  OFFLINE_REPLAY: 'Sent late by charger',
  IMPORT: 'Imported',
};

function parseCsv(text: string): any[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const split = (line: string) => {
    const out: string[] = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (q && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = !q;
      } else if (ch === ',' && !q) {
        out.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const headers = split(lines[0]);
  return lines.slice(1).map((line) => {
    const cells = split(line);
    const row: Record<string, string> = {};
    headers.forEach((h, i) => {
      row[h] = cells[i] ?? '';
    });
    return row;
  });
}

function parseRows(text: string): any[] | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : Array.isArray(parsed?.rows) ? parsed.rows : null;
    }
    return parseCsv(trimmed);
  } catch {
    return null;
  }
}

export const AdminChargerRecords: React.FC<Props> = ({ byOutlet, outlets, recent, batches, stations, onChanged }) => {
  const [raw, setRaw] = useState('');
  const [stationId, setStationId] = useState(stations[0]?.stationId || 'CL-KSI-001');
  const [meterUnit, setMeterUnit] = useState<'kWh' | 'Wh'>('kWh');
  const [originalSource, setOriginalSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ inserted: number; skipped: number; rejected: number; problems: string[] } | null>(null);
  const [probe, setProbe] = useState<Array<{ key: string; value?: string }> | null>(null);

  const rows = useMemo(() => parseRows(raw), [raw]);

  const submit = async (dryRun: boolean) => {
    if (!rows || rows.length === 0) {
      setMessage('Paste a JSON list or a CSV with a header row first.');
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/charger-ledger/import', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows, stationId, meterUnit, originalSource, dryRun, label: originalSource }),
      });
      const out = await res.json();
      if (!res.ok) {
        setMessage(out?.error || 'Import was not accepted.');
        return;
      }
      const problems = (out.results || [])
        .filter((r: any) => r.outcome !== 'inserted')
        .slice(0, 8)
        .map((r: any) => `Row ${r.index + 1}: ${r.reason}`);
      setPreview({ inserted: out.inserted, skipped: out.skipped, rejected: out.rejected, problems });
      if (dryRun) {
        setMessage('Preview only. Nothing has been saved.');
      } else {
        setMessage(`Imported ${out.inserted} records.`);
        setRaw('');
        onChanged();
      }
    } catch {
      setMessage('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  };

  const rollback = async (batchId: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/admin/charger-ledger/rollback', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchId }),
      });
      const out = await res.json();
      setMessage(res.ok ? `Removed ${out.removed} imported records.` : out?.error || 'Could not roll back.');
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const readCharger = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/charger-ledger/probe', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationId }),
      });
      const out = await res.json();
      if (!res.ok) {
        setMessage(out?.error || 'Charger did not answer.');
        return;
      }
      setProbe(out?.response?.configurationKey || []);
    } catch {
      setMessage('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="wa-panel" style={{ marginTop: 18 }}>
        <div className="wa-panel-heading">
          <h3>Energy by outlet</h3>
          <small style={{ color: '#93a796' }}>Dispensed comes from the charger meter</small>
        </div>
        {byOutlet.length === 0 ? (
          <div className="wa-empty">
            <span>No charging sessions in this period.</span>
          </div>
        ) : (
          <div className="wa-ledger-table">
            <div className="wa-ledger-row wa-ledger-head wa-ledger-5">
              <span>Outlet</span>
              <span>Sessions</span>
              <span>Dispensed</span>
              <span>Billed</span>
              <span>Revenue</span>
            </div>
            {byOutlet.map((o) => {
              const diff = Number((o.dispensedKwh - o.billedKwh).toFixed(3));
              return (
                <div className="wa-ledger-row wa-ledger-5" key={o.key}>
                  <span>
                    <strong>{o.stationName}</strong>
                    <small>{o.connectorLabel}</small>
                  </span>
                  <span>{o.sessions}</span>
                  <span>
                    <strong>{o.dispensedKwh.toFixed(2)} kWh</strong>
                  </span>
                  <span>
                    {o.billedKwh.toFixed(2)} kWh
                    {Math.abs(diff) >= 0.01 && <small>{diff > 0 ? `+${diff.toFixed(2)} not billed` : `${diff.toFixed(2)} over-billed`}</small>}
                  </span>
                  <span className="is-lime">GH₵ {o.revenueGhs.toFixed(2)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="wa-panel" style={{ marginTop: 18 }}>
        <div className="wa-panel-heading">
          <h3>Charger meter check</h3>
          <small style={{ color: '#93a796' }}>All recorded sessions</small>
        </div>
        {outlets.length === 0 ? (
          <div className="wa-empty">
            <span>No charger transactions recorded yet. They appear after the next charge.</span>
          </div>
        ) : (
          <div className="wa-ledger-table">
            <div className="wa-ledger-row wa-ledger-head wa-ledger-5">
              <span>Outlet</span>
              <span>Meter now</span>
              <span>Recorded energy</span>
              <span>Imported</span>
              <span>Not explained</span>
            </div>
            {outlets.map((o) => (
              <div className="wa-ledger-row wa-ledger-5" key={o.key}>
                <span>
                  <strong>{outletName(o.stationId, o.connectorId)}</strong>
                  <small>{o.openSessions > 0 ? `${o.openSessions} open` : 'No open session'}</small>
                </span>
                <span>{o.latestMeterKwh === null ? '-' : `${o.latestMeterKwh.toFixed(3)} kWh`}</span>
                <span>
                  <strong>{o.liveKwh.toFixed(2)} kWh</strong>
                  <small>{o.liveSessions} sessions</small>
                </span>
                <span>
                  {o.importedKwh.toFixed(2)} kWh
                  <small>{o.importedSessions} sessions</small>
                </span>
                <span style={{ color: o.unexplainedKwh > 0.05 ? '#fbbf24' : undefined }}>
                  {o.unexplainedKwh.toFixed(2)} kWh
                  {o.gaps.length > 0 && <small>{o.gaps.length} gaps</small>}
                </span>
              </div>
            ))}
          </div>
        )}
        <p className="wa-ledger-note">
          Not explained is energy the meter counted between two recorded sessions that nothing accounts for, such as charging done
          at the machine while it was disconnected.
        </p>
      </div>

      <div className="wa-panel" style={{ marginTop: 18 }}>
        <div className="wa-panel-heading">
          <h3>Charger records</h3>
          <small style={{ color: '#93a796' }}>{recent.length} most recent</small>
        </div>
        {recent.length === 0 ? (
          <div className="wa-empty">
            <span>Nothing recorded yet.</span>
          </div>
        ) : (
          <div className="wa-ledger-table">
            <div className="wa-ledger-row wa-ledger-head wa-ledger-5">
              <span>Outlet</span>
              <span>Started</span>
              <span>Meter</span>
              <span>Energy</span>
              <span>Source</span>
            </div>
            {recent.slice(0, 40).map((t) => (
              <div className="wa-ledger-row wa-ledger-5" key={t.id}>
                <span>
                  <strong>{outletName(t.stationId, t.connectorId)}</strong>
                  <small>{t.transactionId ? `Transaction ${t.transactionId}` : 'No transaction number'}</small>
                </span>
                <span>
                  {new Date(t.startedAt).toLocaleString()}
                  <small>{t.durationSeconds !== undefined ? `${Math.round(t.durationSeconds / 60)} min` : t.status === 'IN_PROGRESS' ? 'Not closed' : ''}</small>
                </span>
                <span>
                  {(t.meterStartWh / 1000).toFixed(3)}
                  {t.meterStopWh !== undefined ? ` to ${(t.meterStopWh / 1000).toFixed(3)}` : ''}
                </span>
                <span>
                  <strong>{t.energyKwh !== undefined ? `${t.energyKwh.toFixed(3)} kWh` : 'Incomplete'}</strong>
                </span>
                <span>
                  {SOURCE_LABEL[t.source]}
                  {t.originalSource && <small>{t.originalSource}</small>}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="wa-panel" style={{ marginTop: 18 }}>
        <div className="wa-panel-heading">
          <h3>Add past charging records</h3>
        </div>
        <p className="wa-ledger-note" style={{ marginTop: 0 }}>
          For records you have received from the charger manufacturer or the previous platform owner. Imported records are shown
          here for reference only. They never touch wallets, payments or messages, and a batch can be removed again.
        </p>

        <div className="wa-ledger-form">
          <label>
            <span>Station</span>
            <select value={stationId} onChange={(e) => setStationId(e.target.value)}>
              {stations.map((s) => (
                <option key={s.stationId} value={s.stationId}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Meter columns are in</span>
            <select value={meterUnit} onChange={(e) => setMeterUnit(e.target.value as 'kWh' | 'Wh')}>
              <option value="kWh">kWh</option>
              <option value="Wh">Wh</option>
            </select>
          </label>
          <label className="is-wide">
            <span>Where did these records come from?</span>
            <input value={originalSource} onChange={(e) => setOriginalSource(e.target.value)} placeholder="For example: export from the manufacturer, 12 March" />
          </label>
          <label className="is-wide">
            <span>Records (CSV with a header row, or JSON)</span>
            <textarea
              value={raw}
              onChange={(e) => {
                setRaw(e.target.value);
                setPreview(null);
              }}
              rows={6}
              placeholder={'connector,startedAt,stoppedAt,meterStart,meterStop,transactionId\nA,2026-01-10T08:00:00Z,2026-01-10T09:00:00Z,70.100,75.600,7001'}
            />
          </label>
        </div>

        <div className="wa-ledger-actions">
          <button type="button" className="wa-btn-secondary wa-btn-sm" disabled={busy || !rows?.length || !originalSource.trim()} onClick={() => void submit(true)}>
            Preview
          </button>
          <button
            type="button"
            className="wa-btn-primary wa-btn-sm"
            disabled={busy || !preview || preview.inserted === 0}
            onClick={() => void submit(false)}
          >
            Import {preview ? preview.inserted : ''} records
          </button>
          <button type="button" className="wa-btn-secondary wa-btn-sm" disabled={busy} onClick={() => void readCharger()}>
            Read charger settings
          </button>
          {rows && <small style={{ color: '#93a796' }}>{rows.length} rows read</small>}
        </div>

        {message && <div className="wa-notice" style={{ marginTop: 12 }}><span>{message}</span></div>}
        {preview && (
          <div className="wa-ledger-note">
            {preview.inserted} new, {preview.skipped} already recorded, {preview.rejected} rejected.
            {preview.problems.map((p) => (
              <div key={p}>{p}</div>
            ))}
          </div>
        )}

        {probe && (
          <details className="wa-ledger-details" open>
            <summary>{probe.length} settings reported by the charger</summary>
            <div className="wa-ledger-kv">
              {probe.map((k) => (
                <div key={k.key}>
                  <span>{k.key}</span>
                  <strong>{k.value ?? 'not set'}</strong>
                </div>
              ))}
            </div>
          </details>
        )}

        {batches.length > 0 && (
          <div className="wa-ledger-table" style={{ marginTop: 14 }}>
            <div className="wa-ledger-row wa-ledger-head wa-ledger-4">
              <span>Import</span>
              <span>Added</span>
              <span>Skipped or rejected</span>
              <span />
            </div>
            {batches.map((b) => (
              <div className="wa-ledger-row wa-ledger-4" key={b.id}>
                <span>
                  <strong>{b.originalSource}</strong>
                  <small>{new Date(b.createdAt).toLocaleString()}</small>
                </span>
                <span>{b.inserted}</span>
                <span>{b.skipped + b.rejected}</span>
                <span>
                  {b.rolledBackAt ? (
                    <small>Removed</small>
                  ) : (
                    <button type="button" className="wa-btn-secondary wa-btn-sm" disabled={busy} onClick={() => void rollback(b.id)}>
                      Remove
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
};

export default AdminChargerRecords;

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import AdminChargerRecords, { ChargerTxRow, ImportBatchRow, OutletEnergyRow, OutletMeterRow } from './AdminChargerRecords';
import { BatteryCharging, Coins, Download, Plug, RefreshCw, Search, Square } from 'lucide-react';

type RevenuePeriod = 'today' | '7d' | '30d' | 'all';
type TrailFilter = 'ALL' | 'DEPOSIT' | 'CHARGING_PAID' | 'ESCROW_HOLD' | 'REFUND_RETURNED';

interface WindowSummary {
  revenueGhs: number;
  kwhDelivered: number;
  billedKwh?: number;
  sessions: number;
  avgRevenueGhs: number;
  avgKwh: number;
}

interface ChargingRevenueRecord {
  id: string;
  sessionId: string;
  transactionId?: number;
  reference: string;
  stationId: string;
  stationName: string;
  connectorId: number;
  connectorLabel: string;
  source: 'APP_WALLET' | 'HARDWARE_LOCAL' | 'FLEET';
  driverName: string;
  driverPhone: string;
  idTag?: string;
  kwhDelivered: number;
  tariffPerKwh: number;
  amountGhs: number;
  heldAmountGhs: number;
  refundedAmountGhs: number;
  stopReason: string;
  startedAt: string;
  endedAt: string;
  chargerKwh?: number;
}

interface ActiveEscrowSession {
  sessionId: string;
  stationId: string;
  stationName: string;
  connectorId: number;
  connectorLabel: string;
  driverName: string;
  driverPhone: string;
  kwhDelivered: number;
  targetKwh?: number;
  accruedCost: number;
  preauthHoldAmount: number;
  elapsedSeconds: number;
  isMachineConnected: boolean;
}

interface MoneyTrailEvent {
  id: string;
  timestamp: string;
  driverName: string;
  driverPhone: string;
  eventType: 'DEPOSIT' | 'ESCROW_HOLD' | 'CHARGING_PAID' | 'REFUND_RETURNED';
  direction: 'IN' | 'OUT' | 'HOLD' | 'REFUND';
  routeLabel: string;
  amountGhs: number;
  reference: string;
  detail: string;
}

interface RevenuePayload {
  generatedAt: string;
  period: RevenuePeriod;
  summary: WindowSummary;
  windows: {
    today: WindowSummary;
    last7Days: WindowSummary;
    last30Days: WindowSummary;
    allTime: WindowSummary;
  };
  reconciliation: {
    totalChargingRevenueGhs: number;
    periodChargingRevenueGhs: number;
    totalWalletDepositsGhs: number;
    periodWalletDepositsGhs: number;
    totalDepositsCount: number;
    unspentCustomerBalancesGhs: number;
    customerAvailableGhs: number;
    customerHeldEscrowGhs: number;
    totalRefundedToWalletsGhs?: number;
    liveAccruingGhs: number;
    liveAccruingKwh: number;
    activeSessionsCount: number;
  };
  activeEscrowSessions?: ActiveEscrowSession[];
  moneyTrail?: MoneyTrailEvent[];
  byStation: Array<{
    stationId: string;
    stationName: string;
    revenueGhs: number;
    kwhDelivered: number;
    sessions: number;
  }>;
  bySource: {
    APP_WALLET: { revenueGhs: number; kwhDelivered: number; sessions: number };
    HARDWARE_LOCAL: { revenueGhs: number; kwhDelivered: number; sessions: number };
    FLEET: { revenueGhs: number; kwhDelivered: number; sessions: number };
  };
  dailyTrend: Array<{
    date: string;
    label: string;
    revenueGhs: number;
    kwhDelivered: number;
    sessions: number;
  }>;
  byDriver: Array<{
    driverKey: string;
    driverName: string;
    driverPhone: string;
    sessions: number;
    kwhDelivered: number;
    chargingRevenueGhs: number;
    walletDepositsGhs: number;
    walletBalanceGhs: number;
    lastChargedAt?: string;
  }>;
  records: ChargingRevenueRecord[];
  byOutlet?: OutletEnergyRow[];
  charger?: {
    outlets: OutletMeterRow[];
    recent: ChargerTxRow[];
    batches: ImportBatchRow[];
  };
}

function formatGhs(amount: number): string {
  return `GH₵ ${Number(amount || 0).toFixed(2)}`;
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const PERIOD_OPTIONS: Array<{ id: RevenuePeriod; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 Days' },
  { id: '30d', label: '30 Days' },
  { id: 'all', label: 'All Time' },
];

export const AdminRevenueView: React.FC = () => {
  const [period, setPeriod] = useState<RevenuePeriod>('all');
  const [data, setData] = useState<RevenuePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [trailFilter, setTrailFilter] = useState<TrailFilter>('ALL');
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const fetchRevenue = useCallback(async (targetPeriod: RevenuePeriod) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/revenue?period=${encodeURIComponent(targetPeriod)}`, {
        credentials: 'include',
      });
      if (res.ok) {
        const json = (await res.json()) as RevenuePayload;
        setData(json);
      }
    } catch {
      // keep previous data visible on transient failure
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchRevenue(period);
    const id = window.setInterval(() => void fetchRevenue(period), 4_000);
    let es: EventSource | null = null;
    let t: number | null = null;
    try {
      es = new EventSource('/api/live/stream');
      es.addEventListener('update', () => {
        if (t !== null) return;
        t = window.setTimeout(() => {
          t = null;
          void fetchRevenue(period);
        }, 250);
      });
    } catch {}
    return () => {
      window.clearInterval(id);
      if (t !== null) window.clearTimeout(t);
      if (es) es.close();
    };
  }, [period, fetchRevenue]);

  const handleForceStop = async (ses: ActiveEscrowSession) => {
    setStoppingId(ses.sessionId);
    setStatusNote(null);
    try {
      const res = await fetch('/api/admin/sessions/force-stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          sessionId: ses.sessionId,
          stationId: ses.stationId,
          connectorId: ses.connectorId,
        }),
      });
      const out = await res.json();
      setStatusNote(out?.message || out?.error || 'Session updated.');
      await fetchRevenue(period);
    } catch {
      setStatusNote('Could not reach server to stop session.');
    } finally {
      setStoppingId(null);
    }
  };

  const filteredRecords = useMemo(() => {
    const list = data?.records || [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (r) =>
        r.driverName.toLowerCase().includes(q) ||
        r.driverPhone.toLowerCase().includes(q) ||
        r.stationName.toLowerCase().includes(q) ||
        r.reference.toLowerCase().includes(q)
    );
  }, [data?.records, search]);

  const filteredTrail = useMemo(() => {
    const list = data?.moneyTrail || [];
    return trailFilter === 'ALL' ? list : list.filter((e) => e.eventType === trailFilter);
  }, [data?.moneyTrail, trailFilter]);

  const exportCsv = () => {
    if (!filteredRecords.length) return;
    const headers = [
      'Ended At',
      'Reference',
      'Driver Name',
      'Driver Phone',
      'Source',
      'Station',
      'Outlet',
      'Energy dispensed (kWh)',
      'Energy billed (kWh)',
      'Rate (GHS/kWh)',
      'Paid for Charging (GHS)',
      'Reserved (GHS)',
      'Refunded (GHS)',
    ];
    const rows = filteredRecords.map((r) => [
      new Date(r.endedAt).toISOString(),
      r.reference,
      `"${(r.driverName || '').replace(/"/g, '""')}"`,
      r.driverPhone || '',
      r.source,
      `"${(r.stationName || '').replace(/"/g, '""')}"`,
      r.connectorLabel,
      (typeof r.chargerKwh === 'number' ? r.chargerKwh : r.kwhDelivered).toFixed(3),
      r.kwhDelivered.toFixed(3),
      r.tariffPerKwh.toFixed(2),
      r.amountGhs.toFixed(2),
      r.heldAmountGhs.toFixed(2),
      r.refundedAmountGhs.toFixed(2),
    ]);
    const csv = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wilpower-charging-revenue-${period}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const recon = data?.reconciliation;
  const summary = data?.summary;
  const maxDailyRev = Math.max(1, ...(data?.dailyTrend || []).map((d) => d.revenueGhs));
  const totalStationRev = Math.max(
    0.01,
    (data?.byStation || []).reduce((s, st) => s + st.revenueGhs, 0)
  );
  const utilizationPct =
    recon && recon.totalWalletDepositsGhs > 0
      ? Math.min(100, Math.round((recon.totalChargingRevenueGhs / recon.totalWalletDepositsGhs) * 100))
      : 0;

  return (
    <section className="wa-section">
      <div className="wa-page-heading">
        <div>
          <h1>Revenue and energy</h1>
          <p>
            What drivers paid, what is sitting in wallets, and how much energy each outlet gave out.
          </p>
        </div>

        <div className="wa-rev-toolbar">
          <div className="wa-history-tabs" role="tablist" aria-label="Revenue time window" style={{ marginBottom: 0 }}>
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={period === opt.id}
                className={period === opt.id ? 'is-active' : ''}
                onClick={() => setPeriod(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="wa-btn-secondary wa-btn-sm"
            onClick={() => void fetchRevenue(period)}
            title="Refresh"
          >
            <RefreshCw size={14} className={loading ? 'is-spinning' : ''} />
          </button>
          <button
            type="button"
            className="wa-btn-primary wa-btn-sm"
            onClick={exportCsv}
            disabled={!filteredRecords.length}
          >
            <Download size={14} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {statusNote && (
        <div className="wa-notice" style={{ marginBottom: 14 }}>
          <span>{statusNote}</span>
        </div>
      )}

      {/* 4 Core Financial Metrics */}
      <div className="wa-metric-grid">
        <article className="wa-metric">
          <div>
            <span>Paid for charging</span>
          </div>
          <strong className="wa-accent-text">{formatGhs(summary?.revenueGhs ?? 0)}</strong>
          <small>
            Today: {formatGhs(data?.windows.today.revenueGhs ?? 0)} ({summary?.sessions ?? 0} sessions)
          </small>
        </article>

        <article className="wa-metric wa-metric-blue">
          <div>
            <span>Wallet deposits</span>
          </div>
          <strong>
            {formatGhs(
              period === 'all'
                ? recon?.totalWalletDepositsGhs ?? 0
                : recon?.periodWalletDepositsGhs ?? 0
            )}
          </strong>
          <small>All time: {formatGhs(recon?.totalWalletDepositsGhs ?? 0)}</small>
        </article>

        <article className="wa-metric wa-metric-amber">
          <div>
            <span>Left in wallets</span>
          </div>
          <strong>{formatGhs(recon?.unspentCustomerBalancesGhs ?? 0)}</strong>
          <small>
            Available {formatGhs(recon?.customerAvailableGhs ?? 0)}, held now {formatGhs(recon?.customerHeldEscrowGhs ?? 0)}
          </small>
        </article>

        <article className="wa-metric wa-metric-purple">
          <div>
            <span>Energy dispensed</span>
          </div>
          <strong>{(summary?.kwhDelivered ?? 0).toFixed(2)} kWh</strong>
          <small>
            Billed {(summary?.billedKwh ?? summary?.kwhDelivered ?? 0).toFixed(2)} kWh, average {formatGhs(summary?.avgRevenueGhs ?? 0)} a session
          </small>
        </article>
      </div>

      {/* Active Charging Holds (shows live money held right now + emergency Stop & Settle) */}
      {data?.activeEscrowSessions && data.activeEscrowSessions.length > 0 && (
        <div className="wa-panel" style={{ marginTop: 18, borderColor: 'rgba(189, 242, 46, 0.35)' }}>
          <div className="wa-panel-heading">
            <div>
              <h3>Money Held in Active Charging ({data.activeEscrowSessions.length})</h3>
            </div>
            <strong className="wa-accent-text">{formatGhs(recon?.customerHeldEscrowGhs ?? 0)} held</strong>
          </div>

          <div className="wa-history-table">
            <div className="wa-history-row wa-history-head">
              <span>Driver &amp; Station</span>
              <span>Connection</span>
              <span>Energy &amp; Cost</span>
              <span>Reserved</span>
              <span>Action</span>
            </div>
            {data.activeEscrowSessions.map((ses) => (
              <div key={ses.sessionId} className="wa-history-row">
                <span>
                  <strong>{ses.driverName}</strong>
                  <small>
                    {ses.stationName} ({ses.connectorLabel})
                  </small>
                </span>
                <span>
                  <strong style={{ color: ses.isMachineConnected ? '#bdf22e' : '#fbbf24' }}>
                    {ses.isMachineConnected ? 'Connected' : 'Reconnecting'}
                  </strong>
                  <small>{Math.floor(ses.elapsedSeconds / 60)}m elapsed</small>
                </span>
                <span>
                  <strong>
                    {ses.kwhDelivered.toFixed(2)}
                    {ses.targetKwh ? ` / ${ses.targetKwh.toFixed(1)}` : ''} kWh
                  </strong>
                  <small>{formatGhs(ses.accruedCost)} accrued</small>
                </span>
                <span>
                  <strong>{formatGhs(ses.preauthHoldAmount)}</strong>
                  <small>Reserved</small>
                </span>
                <span>
                  <button
                    type="button"
                    className="wa-btn-secondary wa-btn-sm"
                    disabled={stoppingId === ses.sessionId}
                    onClick={() => void handleForceStop(ses)}
                    style={{ borderColor: 'rgba(248, 113, 113, 0.45)', color: '#fca5a5' }}
                  >
                    <Square size={12} />
                    <span>{stoppingId === ses.sessionId ? 'Stopping...' : 'Stop & Settle'}</span>
                  </button>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <AdminChargerRecords
        byOutlet={data?.byOutlet || []}
        outlets={data?.charger?.outlets || []}
        recent={data?.charger?.recent || []}
        batches={data?.charger?.batches || []}
        stations={[
          { stationId: 'CL-KSI-001', name: 'Wilpower Station 1' },
          { stationId: 'CL-KSI-002', name: 'Wilpower Station 2' },
        ]}
        onChanged={() => void fetchRevenue(period)}
      />

      {/* Where All the Money Goes (Reconciliation Summary) */}
      <div className="wa-panel wa-recon-panel" style={{ marginTop: 18 }}>
        <div className="wa-panel-heading">
          <h3>Where the money is</h3>
          <small style={{ color: '#93a796' }}>{utilizationPct}% of deposits spent</small>
        </div>

        <div className="wa-recon-formula">
          <div className="wa-recon-box">
            <small>Loaded by drivers</small>
            <strong>{formatGhs(recon?.totalWalletDepositsGhs ?? 0)}</strong>
            <span>All deposits</span>
          </div>
          <span className="wa-recon-op">=</span>
          <div className="wa-recon-box is-earned">
            <small>Paid for charging</small>
            <strong>{formatGhs(recon?.totalChargingRevenueGhs ?? 0)}</strong>
            <span>Charging revenue</span>
          </div>
          <span className="wa-recon-op">+</span>
          <div className="wa-recon-box">
            <small>Left in wallets</small>
            <strong>{formatGhs(recon?.unspentCustomerBalancesGhs ?? 0)}</strong>
            <span>Available plus held</span>
          </div>
        </div>

        <div className="wa-recon-sources">
          <span>
            From the app: <strong>{formatGhs(data?.bySource.APP_WALLET.revenueGhs ?? 0)}</strong>
          </span>
          <span>
            At the charger: <strong>{formatGhs(data?.bySource.HARDWARE_LOCAL.revenueGhs ?? 0)}</strong>
          </span>
          <span>
            Returned to wallets: <strong>{formatGhs(recon?.totalRefundedToWalletsGhs ?? 0)}</strong>
          </span>
        </div>
      </div>

      {/* Daily Revenue Chart + Station Breakdown */}
      <div className="wa-rev-charts-grid" style={{ marginTop: 18 }}>
        <div className="wa-panel">
          <div className="wa-panel-heading">
            <h3>Daily revenue, last 14 days</h3>
            <small style={{ color: '#93a796' }}>
              7 days {formatGhs(data?.windows.last7Days.revenueGhs ?? 0)}, 30 days {formatGhs(data?.windows.last30Days.revenueGhs ?? 0)}
            </small>
          </div>

          <div className="wa-rev-bars" role="img" aria-label="Daily charging revenue over the last 14 days">
            {(data?.dailyTrend || []).map((day) => {
              const heightPct = day.revenueGhs > 0 ? Math.max(8, Math.round((day.revenueGhs / maxDailyRev) * 100)) : 3;
              return (
                <div
                  key={day.date}
                  className="wa-rev-bar-col"
                  title={`${day.label}: ${formatGhs(day.revenueGhs)} (${day.kwhDelivered.toFixed(2)} kWh)`}
                >
                  <span className="wa-rev-bar-val">
                    {day.revenueGhs > 0 ? day.revenueGhs.toFixed(0) : ''}
                  </span>
                  <div className="wa-rev-bar-track">
                    <div
                      className={`wa-rev-bar-fill ${day.revenueGhs > 0 ? 'has-value' : ''}`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <small>{day.label.split(' ')[0]}</small>
                </div>
              );
            })}
          </div>
        </div>

        <div className="wa-panel">
          <div className="wa-panel-heading">
            <h3>Revenue by station</h3>
          </div>

          {!data?.byStation?.length ? (
            <div className="wa-empty">
              <Plug size={20} />
              <span>No completed charging revenue in this period yet.</span>
            </div>
          ) : (
            <div className="wa-rev-station-list">
              {data.byStation.map((st) => {
                const pct = Math.min(100, Math.round((st.revenueGhs / totalStationRev) * 100));
                return (
                  <div key={st.stationId} className="wa-rev-station-row">
                    <div className="wa-rev-station-top">
                      <div>
                        <strong>{st.stationName}</strong>
                        <small>
                          {st.sessions} {st.sessions === 1 ? 'session' : 'sessions'}, {st.kwhDelivered.toFixed(2)} kWh
                        </small>
                      </div>
                      <strong className="wa-accent-text">{formatGhs(st.revenueGhs)}</strong>
                    </div>
                    <div className="wa-rev-progress-track">
                      <div className="wa-rev-progress-fill" style={{ width: `${Math.max(4, pct)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Complete Money Flow Audit Trail */}
      <div className="wa-panel" style={{ marginTop: 18 }}>
        <div className="wa-panel-heading">
          <h3>Money movement</h3>
          <div className="wa-history-tabs" style={{ marginBottom: 0 }}>
            {(
              [
                { id: 'ALL', label: 'All' },
                { id: 'DEPOSIT', label: 'Deposits' },
                { id: 'CHARGING_PAID', label: 'Paid for charging' },
                { id: 'ESCROW_HOLD', label: 'Holds' },
                { id: 'REFUND_RETURNED', label: 'Refunds' },
              ] as Array<{ id: TrailFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={trailFilter === tab.id ? 'is-active' : ''}
                onClick={() => setTrailFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filteredTrail.length === 0 ? (
          <div className="wa-empty">
            <Coins size={20} />
            <span>No money movements match this filter yet.</span>
          </div>
        ) : (
          <div className="wa-history-table">
            <div className="wa-history-row wa-history-head">
              <span>Driver</span>
              <span>Route</span>
              <span>Details</span>
              <span>Amount</span>
              <span>Date</span>
            </div>
            {filteredTrail.slice(0, 60).map((ev) => (
              <div key={ev.id} className="wa-history-row">
                <span>
                  <strong>{ev.driverName}</strong>
                  <small>{ev.driverPhone}</small>
                </span>
                <span>
                  <strong>{ev.routeLabel}</strong>
                </span>
                <span>
                  <small>{ev.detail}</small>
                </span>
                <span className={ev.eventType === 'CHARGING_PAID' || ev.eventType === 'DEPOSIT' ? 'is-lime' : ''}>
                  <strong>
                    {ev.eventType === 'DEPOSIT' || ev.eventType === 'REFUND_RETURNED' ? '+' : ''}
                    {formatGhs(ev.amountGhs)}
                  </strong>
                </span>
                <span>
                  <small>{formatShortDate(ev.timestamp)}</small>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Per-Driver Charging Spend vs Wallet Deposits */}
      <div className="wa-panel" style={{ marginTop: 18 }}>
        <div className="wa-panel-heading">
          <h3>Drivers</h3>
          <small style={{ color: '#93a796' }}>{data?.byDriver?.length || 0} accounts</small>
        </div>

        {!data?.byDriver?.length ? (
          <div className="wa-empty">
            <Coins size={20} />
            <span>No driver wallet or charging activity yet.</span>
          </div>
        ) : (
          <div className="wa-history-table">
            <div className="wa-history-row wa-history-head">
              <span>Driver</span>
              <span>Paid for charging</span>
              <span>Energy</span>
              <span>Deposits</span>
              <span>Balance</span>
            </div>
            {data.byDriver.map((d) => (
              <div key={d.driverKey} className="wa-history-row">
                <span>
                  <strong>{d.driverName}</strong>
                  <small>{d.driverPhone}, {d.sessions} {d.sessions === 1 ? 'charge' : 'charges'}</small>
                </span>
                <span className="is-lime">
                  <strong>{formatGhs(d.chargingRevenueGhs)}</strong>
                </span>
                <span>
                  <strong>{d.kwhDelivered.toFixed(2)} kWh</strong>
                </span>
                <span>
                  <strong>{formatGhs(d.walletDepositsGhs)}</strong>
                </span>
                <span>
                  <strong>{formatGhs(d.walletBalanceGhs)}</strong>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Searchable Completed Charging Sales */}
      <div className="wa-panel" style={{ marginTop: 18 }}>
        <div className="wa-panel-heading">
          <h3>Completed charges ({filteredRecords.length})</h3>
          <div className="wa-search-box" style={{ minWidth: 220, maxWidth: 300 }}>
            <Search size={14} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search driver, station or reference"
            />
          </div>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="wa-empty">
            <BatteryCharging size={20} />
            <span>No completed charging sessions yet.</span>
          </div>
        ) : (
          <div className="wa-history-table">
            <div className="wa-history-row wa-history-head">
              <span>Driver</span>
              <span>Station</span>
              <span>Energy</span>
              <span>Paid</span>
              <span>Date</span>
            </div>
            {filteredRecords.map((r) => {
              const displayKwh = typeof r.chargerKwh === 'number' ? r.chargerKwh : r.kwhDelivered;
              const stationDisplay =
                r.stationId === 'CL-KSI-002' || /Station 2/i.test(r.stationName || '')
                  ? 'Wilpower Station 2'
                  : 'Wilpower Station 1';
              return (
                <div key={r.id} className="wa-history-row">
                  <span>
                    <strong>{r.driverName}</strong>
                    <small>
                      {r.driverPhone || r.idTag || 'Direct'}
                      {r.source === 'HARDWARE_LOCAL' ? ' · At charger' : r.source === 'FLEET' ? ' · Fleet' : ''}
                    </small>
                  </span>
                  <span>
                    <strong>{stationDisplay}</strong>
                    {r.connectorLabel && r.connectorLabel !== 'Not recorded' && (
                      <small>{r.connectorLabel}</small>
                    )}
                  </span>
                  <span>
                    <strong>{displayKwh.toFixed(2)} kWh</strong>
                    {typeof r.chargerKwh === 'number' && Math.abs(r.chargerKwh - r.kwhDelivered) >= 0.01 && (
                      <small>Billed {r.kwhDelivered.toFixed(2)} kWh</small>
                    )}
                  </span>
                  <span className="is-lime">
                    <strong>{formatGhs(r.amountGhs)}</strong>
                    {r.refundedAmountGhs > 0 && (
                      <small style={{ color: '#9bb09e' }}>Returned {formatGhs(r.refundedAmountGhs)}</small>
                    )}
                  </span>
                  <span>
                    <small>{formatShortDate(r.endedAt)}</small>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};

export default AdminRevenueView;

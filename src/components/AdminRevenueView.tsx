import React, { useCallback, useEffect, useMemo, useState } from 'react';
import AdminChargerRecords, { ChargerTxRow, ImportBatchRow, OutletEnergyRow, OutletMeterRow } from './AdminChargerRecords';
import { BatteryCharging, ChevronDown, ChevronUp, Coins, Download, Plug, RefreshCw, RotateCcw, Search, Square, X } from 'lucide-react';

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
  adminRefundedGhs?: number;
}

interface AdminRefundRow {
  id: string;
  timestamp: string;
  refundType: 'WALLET_REFUND' | 'PAYSTACK_REVERSAL';
  driverPhone: string;
  driverName: string;
  amountGhs: number;
  reason: string;
  sourceRecordId?: string;
  sourceSessionId?: string;
  stationName?: string;
  paystackReference?: string;
  paystackRefundId?: string;
  adminName: string;
  adminEmail: string;
  status: 'COMPLETED' | 'PENDING_PAYSTACK';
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

interface WalletHolderRow {
  driverPhone: string;
  driverName: string;
  availableGhs: number;
  heldEscrowGhs: number;
  totalLeftGhs: number;
  paystackDepositsGhs: number;
  adminCreditsGhs: number;
  walletRefundsGhs?: number;
  paystackReversalsGhs?: number;
  totalDepositsGhs: number;
  totalSpentGhs: number;
  expectedBalanceGhs: number;
  diffGhs: number;
  hasStuckHold: boolean;
  isChargingNow: boolean;
  lastUpdatedAt?: string;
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
    netChargingRevenueGhs?: number;
    periodNetChargingRevenueGhs?: number;
    adminWalletRefundsGhs?: number;
    periodAdminWalletRefundsGhs?: number;
    paystackReversalsGhs?: number;
    periodPaystackReversalsGhs?: number;
    totalPaystackDepositsGhs?: number;
    periodPaystackDepositsGhs?: number;
    totalAdminCreditsGhs?: number;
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
  refunds?: AdminRefundRow[];
  refundSummary?: {
    count: number;
    walletRefundsTotalGhs: number;
    paystackReversalsTotalGhs: number;
    totalRefundedGhs: number;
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
  walletHolders?: WalletHolderRow[];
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
  const [walletDropdownOpen, setWalletDropdownOpen] = useState(false);
  const [walletSearch, setWalletSearch] = useState('');
  const [walletFilter, setWalletFilter] = useState<'all' | 'anomalies' | 'held'>('all');
  const [refundModal, setRefundModal] = useState<{
    recordId?: string;
    sessionId?: string;
    stationName?: string;
    driverPhone: string;
    driverName: string;
    maxAmountGhs: number;
  } | null>(null);
  const [refundAmountInput, setRefundAmountInput] = useState('');
  const [refundReasonInput, setRefundReasonInput] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);

  const openChargeRefundModal = (r: ChargingRevenueRecord) => {
    const already = Number(r.adminRefundedGhs || 0);
    const remaining = Number(Math.max(0, r.amountGhs - already).toFixed(2));
    if (remaining <= 0) return;
    setRefundModal({
      recordId: r.id,
      sessionId: r.sessionId,
      stationName:
        r.stationId === 'CL-KSI-002' || /Station 2/i.test(r.stationName || '')
          ? 'Wilpower Station 2'
          : 'Wilpower Station 1',
      driverPhone: r.driverPhone,
      driverName: r.driverName,
      maxAmountGhs: remaining,
    });
    setRefundAmountInput(remaining.toFixed(2));
    setRefundReasonInput('');
    setRefundError(null);
  };

  const submitWalletRefund = async () => {
    if (!refundModal) return;
    const amt = parseFloat(refundAmountInput);
    const reason = refundReasonInput.trim();
    if (!Number.isFinite(amt) || amt <= 0) {
      setRefundError('Enter a valid Ghana Cedi amount greater than GH₵ 0.00.');
      return;
    }
    if (amt > refundModal.maxAmountGhs + 0.001) {
      setRefundError(`Amount cannot exceed GH₵ ${refundModal.maxAmountGhs.toFixed(2)}.`);
      return;
    }
    if (reason.length < 4) {
      setRefundError('Please enter a short reason for this refund.');
      return;
    }
    setRefundBusy(true);
    setRefundError(null);
    try {
      const res = await fetch('/api/admin/refunds/wallet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          phoneNumber: refundModal.driverPhone,
          amountGhs: Number(amt.toFixed(2)),
          reason,
          recordId: refundModal.recordId,
          sessionId: refundModal.sessionId,
          stationName: refundModal.stationName,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRefundError(json.error || 'Could not process refund.');
      } else {
        setStatusNote(json.message || `Refunded GH₵ ${amt.toFixed(2)} to ${refundModal.driverName}.`);
        setRefundModal(null);
        await fetchRevenue(period);
      }
    } catch {
      setRefundError('Network error while submitting refund.');
    } finally {
      setRefundBusy(false);
    }
  };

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

  const walletHolders = data?.walletHolders || [];
  const filteredWalletHolders = useMemo(() => {
    const q = walletSearch.trim().toLowerCase();
    return walletHolders.filter((h) => {
      if (walletFilter === 'held' && h.heldEscrowGhs <= 0) return false;
      if (
        walletFilter === 'anomalies' &&
        !(h.hasStuckHold || h.adminCreditsGhs > 0 || Math.abs(h.diffGhs) >= 0.05)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        h.driverName.toLowerCase().includes(q) ||
        h.driverPhone.toLowerCase().includes(q)
      );
    });
  }, [walletHolders, walletSearch, walletFilter]);

  const walletAnomalyCount = useMemo(
    () =>
      walletHolders.filter(
        (h) => h.hasStuckHold || h.adminCreditsGhs > 0 || Math.abs(h.diffGhs) >= 0.05
      ).length,
    [walletHolders]
  );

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
          <strong className="wa-accent-text">
            {formatGhs(
              (recon?.periodAdminWalletRefundsGhs ?? 0) > 0
                ? recon?.periodNetChargingRevenueGhs ?? summary?.revenueGhs ?? 0
                : summary?.revenueGhs ?? 0
            )}
          </strong>
          <small>
            {(recon?.periodAdminWalletRefundsGhs ?? 0) > 0
              ? `Gross ${formatGhs(summary?.revenueGhs ?? 0)} · Refunded ${formatGhs(recon?.periodAdminWalletRefundsGhs ?? 0)} (${summary?.sessions ?? 0} sessions)`
              : `Today: ${formatGhs(data?.windows.today.revenueGhs ?? 0)} (${summary?.sessions ?? 0} sessions)`}
          </small>
        </article>

        <article className="wa-metric wa-metric-blue">
          <div>
            <span>Paystack deposits</span>
          </div>
          <strong>
            {formatGhs(
              period === 'all'
                ? recon?.totalPaystackDepositsGhs ?? recon?.totalWalletDepositsGhs ?? 0
                : recon?.periodPaystackDepositsGhs ?? recon?.periodWalletDepositsGhs ?? 0
            )}
          </strong>
          <small>
            All time: {formatGhs(recon?.totalPaystackDepositsGhs ?? recon?.totalWalletDepositsGhs ?? 0)}
            {(recon?.totalAdminCreditsGhs ?? 0) > 0 ? ` · Admin credits ${formatGhs(recon?.totalAdminCreditsGhs ?? 0)}` : ''}
            {(recon?.paystackReversalsGhs ?? 0) > 0 ? ` · Reversed ${formatGhs(recon?.paystackReversalsGhs ?? 0)}` : ''}
          </small>
        </article>

        <article
          className="wa-metric wa-metric-amber"
          role="button"
          tabIndex={0}
          aria-expanded={walletDropdownOpen}
          onClick={() => setWalletDropdownOpen((open) => !open)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setWalletDropdownOpen((open) => !open);
            }
          }}
          style={{
            cursor: 'pointer',
            outline: walletDropdownOpen ? '1px solid rgba(245, 184, 107, 0.55)' : undefined,
          }}
          title="Click to inspect each driver's remaining wallet balance"
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span>Left in wallets</span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11,
                fontWeight: 700,
                opacity: 0.9,
              }}
            >
              {walletHolders.length} driver{walletHolders.length === 1 ? '' : 's'}
              {walletDropdownOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </span>
          </div>
          <strong>{formatGhs(recon?.unspentCustomerBalancesGhs ?? 0)}</strong>
          <small>
            Available {formatGhs(recon?.customerAvailableGhs ?? 0)}, held now {formatGhs(recon?.customerHeldEscrowGhs ?? 0)} · {walletDropdownOpen ? 'Hide breakdown' : 'Click to inspect'}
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

      {/* Expandable Driver Wallet Balance Breakdown ("Left in wallets" dropdown) */}
      {walletDropdownOpen && (
        <div className="wa-panel" style={{ marginTop: 16, borderColor: 'rgba(245, 184, 107, 0.35)' }}>
          <div className="wa-panel-heading" style={{ flexWrap: 'wrap', gap: 12 }}>
            <div>
              <h3>Left in Wallets by Driver ({walletHolders.length})</h3>
              <span style={{ fontSize: 12, opacity: 0.78 }}>
                Total {formatGhs(recon?.unspentCustomerBalancesGhs ?? 0)} (Available {formatGhs(recon?.customerAvailableGhs ?? 0)} + Held now {formatGhs(recon?.customerHeldEscrowGhs ?? 0)})
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div className="wa-history-tabs" style={{ marginBottom: 0 }}>
                <button
                  type="button"
                  className={walletFilter === 'all' ? 'is-active' : ''}
                  onClick={() => setWalletFilter('all')}
                >
                  All ({walletHolders.length})
                </button>
                <button
                  type="button"
                  className={walletFilter === 'anomalies' ? 'is-active' : ''}
                  onClick={() => setWalletFilter('anomalies')}
                >
                  Check / Admin ({walletAnomalyCount})
                </button>
                <button
                  type="button"
                  className={walletFilter === 'held' ? 'is-active' : ''}
                  onClick={() => setWalletFilter('held')}
                >
                  Held now ({walletHolders.filter((h) => h.heldEscrowGhs > 0).length})
                </button>
              </div>
              <div className="wa-search-box" style={{ minWidth: 190 }}>
                <Search size={14} />
                <input
                  type="text"
                  placeholder="Filter driver or phone..."
                  value={walletSearch}
                  onChange={(e) => setWalletSearch(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="wa-btn-secondary wa-btn-sm"
                onClick={() => setWalletDropdownOpen(false)}
              >
                Hide
              </button>
            </div>
          </div>

          {filteredWalletHolders.length === 0 ? (
            <div className="wa-empty-state is-compact">
              <span>No driver wallets match this filter.</span>
            </div>
          ) : (
            <div className="wa-history-table">
              <div className="wa-history-row wa-history-head">
                <span>Driver</span>
                <span>Available</span>
                <span>Held now</span>
                <span>Total left</span>
                <span>Deposits vs Spent Audit</span>
              </div>
              {filteredWalletHolders.map((h) => {
                const hasDiff = Math.abs(h.diffGhs) >= 0.05;
                return (
                  <div className="wa-history-row" key={h.driverPhone}>
                    <span className="wa-history-driver">
                      <strong>{h.driverName}</strong>
                      <small>
                        {h.driverPhone}
                        {h.isChargingNow ? ' · Charging now' : ''}
                        {h.hasStuckHold ? ' · Stuck hold' : ''}
                        {h.adminCreditsGhs > 0 ? ` · Admin credit ${formatGhs(h.adminCreditsGhs)}` : ''}
                      </small>
                    </span>
                    <span>{formatGhs(h.availableGhs)}</span>
                    <span>{h.heldEscrowGhs > 0 ? formatGhs(h.heldEscrowGhs) : 'GH₵ 0.00'}</span>
                    <span className="is-accent">
                      <strong>{formatGhs(h.totalLeftGhs)}</strong>
                    </span>
                    <span className="wa-history-time" style={{ textAlign: 'right' }}>
                      <div>
                        In {formatGhs(h.paystackDepositsGhs)}
                        {h.adminCreditsGhs > 0 ? ` + Admin ${formatGhs(h.adminCreditsGhs)}` : ''}
                        {(h.walletRefundsGhs ?? 0) > 0 ? ` + Refund ${formatGhs(h.walletRefundsGhs ?? 0)}` : ''} · Spent {formatGhs(h.totalSpentGhs)}
                        {(h.paystackReversalsGhs ?? 0) > 0 ? ` · Reversed ${formatGhs(h.paystackReversalsGhs ?? 0)}` : ''}
                      </div>
                      {hasDiff ? (
                        <small style={{ color: h.diffGhs > 0 ? '#f5b86b' : '#ff8175', fontWeight: 700 }}>
                          {h.diffGhs > 0 ? `+${formatGhs(h.diffGhs)} above recorded net` : `${formatGhs(h.diffGhs)} below recorded net`}
                        </small>
                      ) : (
                        <small style={{ opacity: 0.7 }}>Matches ledger</small>
                      )}
                    </span>
                  </div>
                );
              })}
              <div className="wa-history-row" style={{ borderTop: '1px solid rgba(255,255,255,0.12)', fontWeight: 700 }}>
                <span>
                  Shown subtotal ({filteredWalletHolders.length} driver{filteredWalletHolders.length === 1 ? '' : 's'})
                </span>
                <span>
                  {formatGhs(filteredWalletHolders.reduce((s, h) => s + h.availableGhs, 0))}
                </span>
                <span>
                  {formatGhs(filteredWalletHolders.reduce((s, h) => s + h.heldEscrowGhs, 0))}
                </span>
                <span className="is-accent">
                  <strong>{formatGhs(filteredWalletHolders.reduce((s, h) => s + h.totalLeftGhs, 0))}</strong>
                </span>
                <span className="wa-history-time" style={{ textAlign: 'right' }}>
                  Total in card: {formatGhs(recon?.unspentCustomerBalancesGhs ?? 0)}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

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
              <span>Date / Refund</span>
            </div>
            {filteredRecords.map((r) => {
              const displayKwh = typeof r.chargerKwh === 'number' ? r.chargerKwh : r.kwhDelivered;
              const stationDisplay =
                r.stationId === 'CL-KSI-002' || /Station 2/i.test(r.stationName || '')
                  ? 'Wilpower Station 2'
                  : 'Wilpower Station 1';
              const adminRefunded = Number(r.adminRefundedGhs || 0);
              const remainingRefundable = Number(Math.max(0, r.amountGhs - adminRefunded).toFixed(2));
              const canRefund = Boolean(r.driverPhone && r.amountGhs > 0 && remainingRefundable > 0);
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
                    {adminRefunded > 0 ? (
                      <small style={{ color: '#f5b86b' }}>Refunded {formatGhs(adminRefunded)}</small>
                    ) : r.refundedAmountGhs > 0 ? (
                      <small style={{ color: '#9bb09e' }}>Unused {formatGhs(r.refundedAmountGhs)}</small>
                    ) : null}
                  </span>
                  <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                    <small>{formatShortDate(r.endedAt)}</small>
                    {canRefund ? (
                      <button
                        type="button"
                        className="wa-btn-secondary wa-btn-sm"
                        style={{ padding: '4px 10px', fontSize: 11 }}
                        onClick={() => openChargeRefundModal(r)}
                      >
                        <RotateCcw size={11} />
                        <span>{adminRefunded > 0 ? `Refund (${formatGhs(remainingRefundable)} left)` : 'Refund'}</span>
                      </button>
                    ) : adminRefunded > 0 ? (
                      <small style={{ color: '#9bb09e', fontWeight: 700 }}>Fully refunded</small>
                    ) : null}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Admin Refunds Audit Trail */}
      <div className="wa-panel" style={{ marginTop: 18 }}>
        <div className="wa-panel-heading">
          <div>
            <h3>Admin Refunds Issued ({data?.refunds?.length ?? 0})</h3>
            <small style={{ color: '#93a796' }}>
              Wallet refunds: {formatGhs(data?.refundSummary?.walletRefundsTotalGhs ?? recon?.adminWalletRefundsGhs ?? 0)} · Paystack MoMo/Card reversals: {formatGhs(data?.refundSummary?.paystackReversalsTotalGhs ?? recon?.paystackReversalsGhs ?? 0)}
            </small>
          </div>
        </div>
        {!data?.refunds?.length ? (
          <div className="wa-empty">
            <RotateCcw size={20} />
            <span>No admin refunds have been issued yet. Use Refund on any completed charge above or in Customers.</span>
          </div>
        ) : (
          <div className="wa-history-table">
            <div className="wa-history-row wa-history-head">
              <span>Driver</span>
              <span>Refund Channel</span>
              <span>Reason</span>
              <span>Amount</span>
              <span>Issued By / Date</span>
            </div>
            {data.refunds.map((rf) => (
              <div key={rf.id} className="wa-history-row">
                <span>
                  <strong>{rf.driverName}</strong>
                  <small>{rf.driverPhone}</small>
                </span>
                <span>
                  <strong>{rf.refundType === 'PAYSTACK_REVERSAL' ? 'Paystack MoMo / Card' : 'Wilpower Wallet'}</strong>
                  <small>{rf.paystackRefundId ? `Ref #${rf.paystackRefundId}` : rf.stationName || 'Wallet credit'}</small>
                </span>
                <span>
                  <small>{rf.reason}</small>
                </span>
                <span style={{ color: '#f5b86b' }}>
                  <strong>{formatGhs(rf.amountGhs)}</strong>
                </span>
                <span>
                  <strong>{rf.adminName}</strong>
                  <small>{formatShortDate(rf.timestamp)}</small>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Issue Wallet Refund Modal */}
      {refundModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Issue refund to driver wallet"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1300,
            background: 'rgba(5, 10, 8, 0.78)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => !refundBusy && setRefundModal(null)}
        >
          <div
            className="wa-panel"
            style={{ width: '100%', maxWidth: 440, borderColor: 'rgba(189, 242, 46, 0.35)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="wa-panel-heading">
              <div>
                <h3>Issue Wallet Refund</h3>
                <small style={{ color: '#93a796' }}>
                  {refundModal.driverName} ({refundModal.driverPhone})
                </small>
              </div>
              <button
                type="button"
                className="wa-btn-secondary wa-btn-sm"
                onClick={() => !refundBusy && setRefundModal(null)}
                aria-label="Close refund dialog"
              >
                <X size={14} />
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                <span>Refund amount in GH₵ (max {formatGhs(refundModal.maxAmountGhs)})</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={refundModal.maxAmountGhs}
                  className="wa-input"
                  value={refundAmountInput}
                  onChange={(e) => setRefundAmountInput(e.target.value)}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                <span>Reason for refund (shown to driver &amp; logged in audit trail)</span>
                <input
                  type="text"
                  className="wa-input"
                  placeholder="e.g. Charger disconnected mid-session / billing dispute"
                  value={refundReasonInput}
                  onChange={(e) => setRefundReasonInput(e.target.value)}
                />
              </label>
              {refundError && (
                <div style={{ color: '#ff8175', fontSize: 12, fontWeight: 600 }}>{refundError}</div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button
                  type="button"
                  className="wa-btn-secondary"
                  disabled={refundBusy}
                  onClick={() => setRefundModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="wa-btn-primary"
                  disabled={refundBusy}
                  onClick={() => void submitWalletRefund()}
                >
                  <RotateCcw size={14} />
                  <span>{refundBusy ? 'Refunding...' : 'Confirm Refund'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export default AdminRevenueView;

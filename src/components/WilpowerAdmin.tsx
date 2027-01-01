import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BatteryCharging,
  Building2,
  CheckCircle2,
  ChevronRight,
  Copy,
  SlidersHorizontal,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  MapPin,
  Mail,
  Menu,
  MessageSquare,
  Plug,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  Server,
  ShieldCheck,
  Terminal,
  Unlock,
  Users,
  Search,
  Coins,
  Wrench,
  X,
} from 'lucide-react';
import { StationQrStickers } from './StationQrStickers';
import { AdminRevenueView } from './AdminRevenueView';

type AdminView = 'dashboard' | 'revenue' | 'stations' | 'customers' | 'support' | 'sessions' | 'diagnostics' | 'security';

interface AdminSupportMessage { id: string; sender: 'driver' | 'admin'; senderName: string; body: string; createdAt: string; }
interface AdminSupportTicket { id: string; driverPhone: string; driverName: string; driverEmail?: string; category: string; subject: string; status: 'open' | 'answered' | 'resolved'; messages: AdminSupportMessage[]; hasUnreadAdminReply: boolean; hasUnreadDriverReply: boolean; createdAt: string; updatedAt: string; }

interface CustomerTransaction { id: string; timestamp: string; amount: number; type: string; status: string; provider: string; reference: string; description: string; kwhDelivered?: number; stationName?: string; }
interface CustomerAccount { id: string; phoneNumber: string; paymentPhoneNumber?: string; displayName: string; email?: string; walletBalance: number; heldEscrow: number; customTariffPerKwh?: number; chargingCount: number; paymentCount?: number; totalSpentGhs: number; totalTopupsGhs?: number; totalKwhCharged?: number; registeredVehicles: Array<{ id: string; make: string; model: string; licensePlate: string; connectorType: string }>; transactions: CustomerTransaction[]; createdAt: string; updatedAt: string; }

interface AdminIdentity {
  id: string;
  email: string;
  displayName: string;
  role: 'super_admin' | 'network_operator' | 'finance_auditor';
}

interface Connector {
  connectorId: number;
  label?: string;
  type: 'CCS2' | 'GB/T' | 'Type2' | 'CHAdeMO';
  maxPowerKw: number;
  status: string;
  errorCode?: string;
  tariffPerKwh: number;
}

interface Station {
  id: string;
  stationId: string;
  pileNumber?: string;
  name: string;
  operator?: string;
  address: string;
  latitude: number;
  longitude: number;
  isOnline: boolean;
  ocppVersion?: string;
  vendor?: string;
  model?: string;
  firmwareVersion?: string;
  connectors: Connector[];
}

interface OcppLog {
  id: string;
  timestamp: string;
  chargeBoxId?: string;
  direction: 'INCOMING' | 'OUTGOING';
  action: string;
  messageTypeId?: number;
  uniqueId?: string;
  payload: Record<string, any>;
}

interface LiveAdminSessionItem {
  sessionId: string;
  transactionId?: number;
  stationId: string;
  stationName: string;
  connectorId: number;
  connectorLabel: string;
  driverPhone: string;
  driverName: string;
  currentPowerKw: number;
  kwhDelivered: number;
  currentSocPercent: number;
  accruedCost: number;
  preauthHoldAmount: number;
  elapsedSeconds: number;
  remainingMinutes: number;
  status: string;
}

interface OverviewPayload {
  generatedAt: string;
  stations: { total: number; online: number; offline: number };
  connectors: { total: number; available: number; occupied: number };
  sessions: {
    active: number;
    currentCost: number;
    kwhDelivered: number;
    activeSession?: any;
    activeSessionsList?: LiveAdminSessionItem[];
  };
  energy?: { totalKwhDispensed: number; totalCompletedSessions: number; totalRevenueGhs: number; todayRevenueGhs?: number; totalTopupsGhs?: number; totalPaymentsCount?: number; unspentCustomerBalancesGhs?: number };
  recentChargingHistory?: Array<{ id: string; timestamp: string; driverName: string; driverPhone: string; kwhDelivered: number; amountGhs: number; stationName: string; reference: string; description: string }>;
  recentPaymentHistory?: Array<{ id: string; timestamp: string; driverName: string; driverPhone: string; paymentPhoneNumber?: string; amountGhs: number; provider: string; status: string; reference: string; description: string }>;
  network: { health: string; citrineOsBridge: string; ocppVersion: string; connectedSockets?: number };
  alerts: OcppLog[];
}

function formatGhs(amount: number): string {
  return `GH₵ ${Number(amount || 0).toFixed(2)}`;
}

export function WilpowerAdmin() {
  const [admin, setAdmin] = useState<AdminIdentity | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [view, setView] = useState<AdminView>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [email, setEmail] = useState('admin@wilpower.gh');
  const [password, setPassword] = useState('');
  const [devHint, setDevHint] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [stations, setStations] = useState<Station[]>([]);
  const [logs, setLogs] = useState<OcppLog[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [customers, setCustomers] = useState<CustomerAccount[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerHistoryTab, setCustomerHistoryTab] = useState<'charging' | 'payments' | 'all'>('charging');
  const [selectedCustomerPhone, setSelectedCustomerPhone] = useState<string | null>(null);
  const [customerTariffInput, setCustomerTariffInput] = useState('');
  const [creditAmountInput, setCreditAmountInput] = useState('');
  const [creditRefInput, setCreditRefInput] = useState('');
  const [creditBusy, setCreditBusy] = useState(false);
  const [customerRefundModal, setCustomerRefundModal] = useState<{
    mode: 'wallet' | 'paystack';
    phoneNumber: string;
    driverName: string;
    maxAmountGhs: number;
    recordId?: string;
    sessionId?: string;
    stationName?: string;
    paystackReference?: string;
  } | null>(null);
  const [customerRefundAmount, setCustomerRefundAmount] = useState('');
  const [customerRefundReason, setCustomerRefundReason] = useState('');
  const [customerRefundBusy, setCustomerRefundBusy] = useState(false);
  const [customerRefundError, setCustomerRefundError] = useState<string | null>(null);
  const [stationTariffDrafts, setStationTariffDrafts] = useState<Record<string, string>>({});
  const [allStationsTariffDraft, setAllStationsTariffDraft] = useState<string>('');
  const [tariffBusy, setTariffBusy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [supportTickets, setSupportTickets] = useState<AdminSupportTicket[]>([]);
  const [ticketFilter, setTicketFilter] = useState<'all' | 'open' | 'answered' | 'resolved'>('all');
  const [ticketSearch, setTicketSearch] = useState('');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [adminReplyText, setAdminReplyText] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);

  const wsPrimaryUrl = `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ocpp/1.6/CL-KSI-001`;

  async function checkSession() {
    try {
      const [meRes, configRes] = await Promise.all([
        fetch('/api/admin/auth/me', { credentials: 'include' }),
        fetch('/api/admin/auth/config', { credentials: 'include' }),
      ]);
      if (configRes.ok) {
        const cfg = await configRes.json();
        if (cfg.defaultEmail) setEmail(cfg.defaultEmail);
        if (cfg.defaultPasswordHint) setDevHint(cfg.defaultPasswordHint);
      }
      if (meRes.ok) {
        const data = await meRes.json();
        setAdmin(data.admin || null);
      } else {
        setAdmin(null);
      }
    } catch {
      setAdmin(null);
    } finally {
      setBootstrapping(false);
    }
  }

  async function refreshOperations() {
    if (!admin) return;
    setRefreshing(true);
    try {
      const [overviewRes, stationsRes, logsRes, customersRes, ticketsRes] = await Promise.all([
        fetch('/api/admin/overview', { credentials: 'include' }),
        fetch('/api/admin/stations', { credentials: 'include' }),
        fetch('/api/admin/ocpp/logs', { credentials: 'include' }),
        fetch('/api/admin/customers', { credentials: 'include' }),
        fetch('/api/admin/support/tickets', { credentials: 'include' }),
      ]);
      if (overviewRes.status === 401) {
        setAdmin(null);
        return;
      }
      if (overviewRes.ok) setOverview(await overviewRes.json());
      if (stationsRes.ok) {
        const nextStations: Station[] = await stationsRes.json();
        setStations(nextStations);
        setAllStationsTariffDraft((prev) =>
          prev === '' && nextStations[0]?.connectors?.[0]?.tariffPerKwh
            ? String(nextStations[0].connectors[0].tariffPerKwh.toFixed(2))
            : prev
        );
        setStationTariffDrafts((prev) => {
          const next = { ...prev };
          for (const st of nextStations) {
            if (next[st.stationId] === undefined) {
              next[st.stationId] = String((st.connectors?.[0]?.tariffPerKwh ?? 5.0).toFixed(2));
            }
          }
          return next;
        });
      }
      if (customersRes.ok) {
        const nextCustomers: CustomerAccount[] = await customersRes.json();
        setCustomers(Array.isArray(nextCustomers) ? nextCustomers : []);
      }
      if (logsRes.ok) {
        const nextLogs = await logsRes.json();
        setLogs(Array.isArray(nextLogs) ? nextLogs.slice(0, 20) : []);
      }
      if (ticketsRes.ok) {
        const payload = await ticketsRes.json();
        setSupportTickets(Array.isArray(payload?.tickets) ? payload.tickets : []);
      }
    } catch {
      setNotice('Live CSMS telemetry is temporarily unreachable.');
    } finally {
      setRefreshing(false);
    }
  }

  async function dispatchAdminOcppCommand(action: string, payload: Record<string, any> = {}) {
    try {
      const res = await fetch('/api/ocpp/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chargeBoxId: 'CL-KSI-001',
          action,
          payload,
        }),
      });
      const data = await res.json();
      await refreshOperations();
      if (res.ok) {
        setNotice(`OCPP 1.6J [${action}] -> ${data?.responsePayload?.status || 'Accepted'}`);
      } else {
        setNotice(data.error || 'Command failed');
      }
    } catch {
      setNotice('Could not dispatch OCPP 1.6J command.');
    }
  }

  useEffect(() => {
    checkSession();
  }, []);

  useEffect(() => {
    if (!admin) return;
    refreshOperations();
    const timer = window.setInterval(refreshOperations, 3000);
    let es: EventSource | null = null;
    let t: number | null = null;
    try {
      es = new EventSource('/api/live/stream');
      es.addEventListener('update', () => {
        if (t !== null) return;
        t = window.setTimeout(() => { t = null; void refreshOperations(); }, 200);
      });
    } catch {}
    return () => { window.clearInterval(timer); if (t !== null) window.clearTimeout(t); if (es) es.close(); };
  }, [admin?.id]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/admin/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAuthError(data.error || 'Administrator login failed.');
        return;
      }
      setAdmin(data.admin);
      setPassword('');
    } catch {
      setAuthError('Could not connect to the Wilpower admin gateway.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/admin/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => undefined);
    setAdmin(null);
    setOverview(null);
  }

  async function handlePasswordUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword.length < 12) {
      setNotice('New administrator password must be at least 12 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setNotice('New password and confirmation do not match.');
      return;
    }
    setPasswordBusy(true);
    try {
      const res = await fetch('/api/admin/auth/change-password', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setNotice(data.error || 'Password could not be updated.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setDevHint(null);
      setNotice('Administrator password rotated and persisted.');
    } catch {
      setNotice('Could not reach the admin security service.');
    } finally {
      setPasswordBusy(false);
    }
  }

  async function updateStationTariff(stationId: string) {
    const val = parseFloat(stationTariffDrafts[stationId] || '');
    if (!Number.isFinite(val) || val <= 0 || val > 100) {
      setNotice('Enter a valid price between GH₵ 0.01 and GH₵ 100.00 per kWh.');
      return;
    }
    setTariffBusy(true);
    try {
      const res = await fetch(`/api/admin/stations/${encodeURIComponent(stationId)}/tariff`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ tariffPerKwh: val }),
      });
      const data = await res.json();
      if (!res.ok) { setNotice(data.error || 'Could not update station tariff.'); return; }
      if (Array.isArray(data.stations)) {
        const synced: Record<string, string> = {};
        for (const st of data.stations) {
          synced[st.stationId] = String((st.connectors?.[0]?.tariffPerKwh ?? val).toFixed(2));
        }
        setStationTariffDrafts(synced);
      }
      setNotice(`${stationId} tariff updated to ${formatGhs(val)}/kWh and saved to database.`);
      await refreshOperations();
    } catch {
      setNotice('Network error updating station tariff.');
    } finally {
      setTariffBusy(false);
    }
  }

  async function updateAllStationsTariff() {
    const val = parseFloat(allStationsTariffDraft || '');
    if (!Number.isFinite(val) || val <= 0 || val > 100) {
      setNotice('Enter a valid price between GH₵ 0.01 and GH₵ 100.00 per kWh.');
      return;
    }
    setTariffBusy(true);
    try {
      const res = await fetch('/api/admin/tariffs/all', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ tariffPerKwh: val }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error || 'Could not update network tariff.');
        return;
      }
      if (Array.isArray(data.stations)) {
        const synced: Record<string, string> = {};
        for (const st of data.stations) {
          synced[st.stationId] = String((st.connectors?.[0]?.tariffPerKwh ?? val).toFixed(2));
        }
        setStationTariffDrafts(synced);
      }
      setAllStationsTariffDraft(val.toFixed(2));
      setNotice(data.message || `All stations updated to ${formatGhs(val)}/kWh and saved permanently.`);
      await refreshOperations();
    } catch {
      setNotice('Network error updating all station tariffs.');
    } finally {
      setTariffBusy(false);
    }
  }

  async function updateCustomerTariff(phone: string, customRate: number | null) {
    setTariffBusy(true);
    try {
      const res = await fetch(`/api/admin/customers/${encodeURIComponent(phone)}/tariff`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ customTariffPerKwh: customRate }),
      });
      const data = await res.json();
      if (!res.ok) { setNotice(data.error || 'Could not update customer rate.'); return; }
      setNotice(customRate === null ? `Reset ${phone} to station default rate.` : `Set ${phone} custom rate to ${formatGhs(customRate)}/kWh.`);
      await refreshOperations();
    } catch {
      setNotice('Network error updating customer rate.');
    } finally {
      setTariffBusy(false);
    }
  }

  async function creditCustomerWallet(phone: string) {
    const parsed = parseFloat(creditAmountInput);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setNotice('Enter a valid Ghana Cedi (GH₵) credit amount (e.g. 20.00).');
      return;
    }
    setCreditBusy(true);
    try {
      const res = await fetch(`/api/admin/customers/${encodeURIComponent(phone)}/credit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          amount: parsed,
          reference: creditRefInput.trim() || undefined,
          note: creditRefInput.trim() ? `Payment recovery (${creditRefInput.trim()})` : 'Admin wallet credit',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error || 'Could not credit customer wallet.');
        return;
      }
      setCreditAmountInput('');
      setCreditRefInput('');
      setNotice(data.message || `Credited ${formatGhs(parsed)} to ${phone}.`);
      await refreshOperations();
    } catch {
      setNotice('Network error crediting customer wallet.');
    } finally {
      setCreditBusy(false);
    }
  }

  async function setCustomerExactBalance(phone: string) {
    const parsed = parseFloat(creditAmountInput);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setNotice('Enter a valid Ghana Cedi (GH₵) balance (e.g. 1.00 or 0.00).');
      return;
    }
    setCreditBusy(true);
    try {
      const res = await fetch(`/api/admin/customers/${encodeURIComponent(phone)}/balance`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          balance: parsed,
          note: creditRefInput.trim() || `Admin set balance to GH₵ ${parsed.toFixed(2)}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error || 'Could not update customer balance.');
        return;
      }
      setCreditAmountInput('');
      setCreditRefInput('');
      setNotice(data.message || `Set balance to ${formatGhs(parsed)}.`);
      await refreshOperations();
    } catch {
      setNotice('Network error updating customer balance.');
    } finally {
      setCreditBusy(false);
    }
  }

  async function submitCustomerRefund() {
    if (!customerRefundModal) return;
    const amt = parseFloat(customerRefundAmount);
    const reason = customerRefundReason.trim();
    if (!Number.isFinite(amt) || amt <= 0) {
      setCustomerRefundError('Enter a valid amount greater than GH₵ 0.00.');
      return;
    }
    if (amt > customerRefundModal.maxAmountGhs + 0.001) {
      setCustomerRefundError(`Amount cannot exceed GH₵ ${customerRefundModal.maxAmountGhs.toFixed(2)}.`);
      return;
    }
    if (reason.length < 4) {
      setCustomerRefundError('Please enter a short reason for this refund (at least 4 characters).');
      return;
    }
    setCustomerRefundBusy(true);
    setCustomerRefundError(null);
    try {
      const endpoint =
        customerRefundModal.mode === 'paystack'
          ? '/api/admin/refunds/paystack'
          : '/api/admin/refunds/wallet';
      const body =
        customerRefundModal.mode === 'paystack'
          ? {
              phoneNumber: customerRefundModal.phoneNumber,
              paystackReference: customerRefundModal.paystackReference,
              amountGhs: Number(amt.toFixed(2)),
              reason,
            }
          : {
              phoneNumber: customerRefundModal.phoneNumber,
              amountGhs: Number(amt.toFixed(2)),
              reason,
              recordId: customerRefundModal.recordId,
              sessionId: customerRefundModal.sessionId,
              stationName: customerRefundModal.stationName,
            };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCustomerRefundError(data.error || 'Could not process refund.');
        return;
      }
      setCustomerRefundModal(null);
      setCustomerRefundAmount('');
      setCustomerRefundReason('');
      setNotice(data.message || `Refund of ${formatGhs(amt)} completed.`);
      await refreshOperations();
    } catch {
      setCustomerRefundError('Network error while submitting refund.');
    } finally {
      setCustomerRefundBusy(false);
    }
  }

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) =>
      (c.displayName || '').toLowerCase().includes(q) ||
      (c.phoneNumber || '').toLowerCase().includes(q) ||
      (c.email || '').toLowerCase().includes(q) ||
      (c.registeredVehicles || []).some((v) => (v.licensePlate || '').toLowerCase().includes(q))
    );
  }, [customers, customerSearch]);

  const selectedCustomer = useMemo(() => {
    if (!customers.length) return null;
    return customers.find((c) => c.phoneNumber === selectedCustomerPhone) || filteredCustomers[0] || customers[0];
  }, [customers, filteredCustomers, selectedCustomerPhone]);

  const filteredTickets = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    return supportTickets.filter((t) => {
      if (ticketFilter !== 'all' && t.status !== ticketFilter) return false;
      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        (t.driverName || '').toLowerCase().includes(q) ||
        (t.driverPhone || '').toLowerCase().includes(q) ||
        (t.subject || '').toLowerCase().includes(q) ||
        (t.category || '').toLowerCase().includes(q)
      );
    });
  }, [supportTickets, ticketFilter, ticketSearch]);

  const selectedTicket = useMemo(() => {
    if (!supportTickets.length) return null;
    return supportTickets.find((t) => t.id === selectedTicketId) || filteredTickets[0] || supportTickets[0];
  }, [supportTickets, filteredTickets, selectedTicketId]);

  const openTicketsCount = useMemo(
    () => supportTickets.filter((t) => t.status === 'open' || t.hasUnreadDriverReply).length,
    [supportTickets]
  );

  async function handleSendAdminReply(ticketId: string, nextStatus: 'answered' | 'resolved' = 'answered') {
    const clean = adminReplyText.trim();
    if (!clean || replyBusy) return;
    setReplyBusy(true);
    try {
      const res = await fetch(`/api/admin/support/tickets/${encodeURIComponent(ticketId)}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ message: clean, status: nextStatus }),
      });
      const data = await res.json();
      if (res.ok && data?.ticket) {
        setSupportTickets((prev) => prev.map((t) => (t.id === ticketId ? data.ticket : t)));
        setAdminReplyText('');
        setNotice(`Reply sent on ticket ${ticketId}.`);
      } else {
        setNotice(data?.error || 'Could not send reply.');
      }
    } catch {
      setNotice('Network error sending reply.');
    } finally {
      setReplyBusy(false);
    }
  }

  async function handleUpdateTicketStatus(ticketId: string, nextStatus: 'open' | 'answered' | 'resolved') {
    try {
      const res = await fetch(`/api/admin/support/tickets/${encodeURIComponent(ticketId)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (res.ok && data?.ticket) {
        setSupportTickets((prev) => prev.map((t) => (t.id === ticketId ? data.ticket : t)));
        setNotice(`Ticket ${ticketId} marked ${nextStatus}.`);
      }
    } catch {
      setNotice('Could not update ticket status.');
    }
  }

  const navItems = useMemo(
    () => [
      { id: 'dashboard' as const, label: 'Dashboard', sub: 'Network overview', icon: LayoutDashboard },
      { id: 'revenue' as const, label: 'Revenue', sub: 'Charging sales & Paystack', icon: Coins },
      { id: 'stations' as const, label: 'Stations', sub: 'Commissioning & pricing', icon: Building2 },
      { id: 'customers' as const, label: 'Customers', sub: 'Accounts, history & rates', icon: Users },
      {
        id: 'support' as const,
        label: 'Support',
        sub: openTicketsCount > 0 ? `${openTicketsCount} awaiting reply` : 'Driver support inbox',
        icon: MessageSquare,
      },
      { id: 'sessions' as const, label: 'Sessions', sub: 'Live energy ledger', icon: Plug },
      { id: 'diagnostics' as const, label: 'OCPP 1.6J CSMS', sub: 'Commands & frames', icon: SlidersHorizontal },
      { id: 'security' as const, label: 'Security', sub: 'Credentials & access', icon: KeyRound },
    ],
    [openTicketsCount]
  );

  if (bootstrapping) {
    return (
      <div className="wa-loading">
        <div className="wa-loading-mark">W</div>
        <span>Verifying Wilpower Operations session...</span>
      </div>
    );
  }

  if (!admin) {
    return (
      <div className="wa-auth-shell">
        <div className="wa-auth-orbit" />
        <main className="wa-auth-panel">
          <div className="wa-brand-lockup">
            <img src="/willpower/WillPower_App_Icon_V3.png" alt="Wilpower" className="wa-brand-mark" style={{ objectFit: 'cover' }} />
            <div>
              <strong>Wilpower Operations</strong>
              <span>Restricted CSMS & Network Control Plane</span>
            </div>
          </div>

          <h1>Operator Sign In</h1>
          <p>
            Sign in to monitor Wilpower Station 1 and Wilpower Station 2, active charging sessions, and Ghana Cedi revenue.
          </p>

          <form onSubmit={handleLogin} className="wa-auth-form">
            <label>
              <span>Administrator Email</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                required
              />
            </label>

            <label>
              <span>Security Password</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter operator password"
                autoComplete="current-password"
                required
              />
            </label>

            {authError && (
              <div className="wa-error">
                <AlertTriangle size={15} />
                <span>{authError}</span>
              </div>
            )}

            <button type="submit" className="wa-primary-button" disabled={authBusy}>
              <Lock size={15} />
              <span>{authBusy ? 'Authenticating...' : 'Unlock Operations Console'}</span>
              <ArrowUpRight size={16} />
            </button>
          </form>

          {devHint && (
            <div className="wa-dev-note">
              <KeyRound size={14} />
              <span>
                Local dev credential active. Set <code>ADMIN_EMAIL</code> and <code>ADMIN_PASSWORD</code> in production.
              </span>
              <button type="button" className="wa-inline-button" onClick={() => setPassword(devHint)}>
                Fill dev password
              </button>
            </div>
          )}

          <a className="wa-back-link" href="/">
            <span>Return to driver application</span>
            <ChevronRight size={14} />
          </a>
        </main>
      </div>
    );
  }

  const totalConnectors = overview?.connectors.total ?? stations.reduce((sum, s) => sum + s.connectors.length, 0);
  const availableConnectors = overview?.connectors.available ?? 0;

  return (
    <div className="wa-app">
      <aside className={`wa-sidebar ${mobileMenuOpen ? 'is-open' : ''}`}>
        <div className="wa-sidebar-top">
          <div className="wa-brand-lockup">
            <img src="/willpower/WillPower_App_Icon_V3.png" alt="Wilpower" className="wa-brand-mark" style={{ objectFit: 'cover' }} />
            <div>
              <strong>Wilpower Ops</strong>
              <span>Operations</span>
            </div>
          </div>
          <button type="button" className="wa-close-button" onClick={() => setMobileMenuOpen(false)}>
            <X size={18} />
          </button>
        </div>


        <nav className="wa-nav" aria-label="Operations navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                type="button"
                key={item.id}
                className={view === item.id ? 'is-active' : ''}
                onClick={() => {
                  setView(item.id);
                  setMobileMenuOpen(false);
                }}
              >
                <Icon size={17} />
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.sub}</small>
                </span>
              </button>
            );
          })}
        </nav>

        <div className="wa-sidebar-bottom">
          <div className="wa-sidebar-note">
            <Radio size={15} />
            <div>
              <strong>Charger Network</strong>
              <span>{overview?.network.connectedSockets ?? 0} live</span>
            </div>
          </div>

          <div className="wa-admin-user">
            <div className="wa-admin-avatar">{admin.displayName.slice(0, 2).toUpperCase()}</div>
            <div>
              <strong>{admin.displayName}</strong>
              <span>{admin.email}</span>
            </div>
            <button type="button" onClick={handleLogout} title="Sign out of admin portal">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <div className="wa-main">
        <header className="wa-topbar">
          <button type="button" className="wa-menu-button" onClick={() => setMobileMenuOpen(true)}>
            <Menu size={18} />
          </button>

          <div>
            <h2>{navItems.find((item) => item.id === view)?.label}</h2>
          </div>

          <div className="wa-top-actions">
            <div className="wa-secure-chip">
              <span />
              Signed In
            </div>
            <button type="button" className="wa-refresh-button" onClick={refreshOperations} title="Refresh telemetry">
              <RefreshCw size={15} className={refreshing ? 'is-spinning' : ''} />
            </button>
          </div>
        </header>

        <main className="wa-content">
          {notice && (
            <div className="wa-notice">
              <AlertTriangle size={15} />
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice(null)}>
                <X size={14} />
              </button>
            </div>
          )}

          {view === 'dashboard' && (
            <section className="wa-section">
              <div className="wa-page-heading">
                <div>
                  <h1>Dashboard</h1>
                  <p>Live station status, active charging sessions, and Ghana Cedi revenue across Wilpower Station 1 and Wilpower Station 2.</p>
                </div>
                <div className="wa-page-status">
                  <span>Updated {overview?.generatedAt ? new Date(overview.generatedAt).toLocaleTimeString() : 'now'}</span>
                </div>
              </div>

              <div className="wa-metric-grid">
                <article className="wa-metric">
                  <div>
                    <span>REGISTERED HUBS</span>
                    <Building2 size={17} />
                  </div>
                  <strong>{overview?.stations.total ?? stations.length}</strong>
                  <small>{overview?.stations.online ?? 1} online · {overview?.stations.offline ?? 0} offline</small>
                </article>

                <article className="wa-metric wa-metric-blue">
                  <div>
                    <span>CONNECTOR READY RATE</span>
                    <Plug size={17} />
                  </div>
                  <strong>{availableConnectors} / {totalConnectors}</strong>
                  <small>Wilpower Station 1 (2) &amp; Station 2 (1)</small>
                </article>

                <article className="wa-metric wa-metric-amber" onClick={() => setView('sessions')} style={{ cursor: 'pointer' }}>
                  <div>
                    <span>ACTIVE SESSIONS</span>
                    <BatteryCharging size={17} />
                  </div>
                  <strong>{overview?.sessions.active ?? 0}</strong>
                  <small>
                    {(overview?.sessions.kwhDelivered ?? 0).toFixed(2)} kWh · {formatGhs(overview?.sessions.currentCost ?? 0)} live
                  </small>
                </article>

                <article className="wa-metric wa-metric-purple">
                  <div>
                    <span>PAID FOR CHARGING</span>
                    <Coins size={17} />
                  </div>
                  <strong className="wa-accent-text" onClick={() => setView('revenue')} style={{ cursor: 'pointer' }}>{formatGhs(overview?.energy?.totalRevenueGhs ?? 0)}</strong>
                  <small onClick={() => setView('revenue')} style={{ cursor: 'pointer' }}>{(overview?.energy?.totalKwhDispensed ?? 0).toFixed(2)} kWh · {overview?.energy?.totalCompletedSessions ?? 0} sessions · Open Revenue →</small>
                </article>
              </div>

              <div className="wa-dashboard-grid">
                <div className="wa-panel wa-network-panel">
                  <div className="wa-panel-heading">
                    <div>
                      <h3>Stations</h3>
                    </div>
                    <button type="button" className="wa-inline-button" onClick={() => setView('stations')}>
                      <span>Manage stations</span>
                      <ChevronRight size={14} />
                    </button>
                  </div>

                  <div className="wa-ledger-table">
                    {stations.map((station) => (
                      <div className="wa-ledger-row wa-ledger-4" key={station.id}>
                        <span>
                          <strong>{station.name}</strong>
                          <small>{station.connectors.length > 1 ? 'Two outlets' : 'One outlet'}</small>
                        </span>
                        <span>{station.isOnline ? 'Online' : 'Offline'}</span>
                        <span>
                          {station.connectors.map((c) => (
                            <small key={c.connectorId}>
                              {c.label || `Outlet ${c.connectorId}`}: {c.status}
                            </small>
                          ))}
                        </span>
                        <span />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="wa-panel wa-alert-panel">
                  <div className="wa-panel-heading">
                    <div>
                      <h3>Charger faults</h3>
                    </div>
                    <AlertTriangle size={17} />
                  </div>

                  {overview?.alerts?.length ? (
                    overview.alerts.map((alert) => (
                      <div className="wa-alert-row" key={alert.id}>
                        <AlertTriangle size={15} />
                        <div>
                          <strong>{alert.action}</strong>
                          <span>Connector {alert.payload?.connectorId} reported {alert.payload?.errorCode || 'Faulted'}</span>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="wa-empty-state">
                      <CheckCircle2 size={24} />
                      <strong>No faults</strong>
                      <span>All outlets are operating normally with no active faults.</span>
                    </div>
                  )}
                </div>
              </div>

              {(overview?.sessions.activeSessionsList?.length ?? 0) > 0 && (
                <div className="wa-panel" style={{ marginTop: 18 }}>
                  <div className="wa-panel-heading">
                    <div>
                      <h3>Live Charging Right Now ({overview?.sessions.activeSessionsList?.length})</h3>
                    </div>
                    <button type="button" className="wa-inline-button" onClick={() => setView('sessions')}>
                      <span>All live sessions</span>
                      <ChevronRight size={14} />
                    </button>
                  </div>
                  <div className="wa-history-table">
                    <div className="wa-history-row wa-history-head">
                      <span>Driver</span>
                      <span>Station &amp; Outlet</span>
                      <span>Live Usage</span>
                      <span>Accrued</span>
                      <span>Battery / Rate</span>
                    </div>
                    {overview!.sessions.activeSessionsList!.map((ses) => (
                      <div className="wa-history-row" key={ses.sessionId}>
                        <span className="wa-history-driver">
                          <strong>{ses.driverName}</strong>
                          <small>{ses.driverPhone || 'RFID / Direct'}</small>
                        </span>
                        <span>{ses.stationName} · {ses.connectorLabel}</span>
                        <span className="is-accent"><strong>{ses.kwhDelivered.toFixed(2)} kWh</strong></span>
                        <span><strong>{formatGhs(ses.accruedCost)}</strong></span>
                        <span className="wa-history-time">
                          {ses.currentSocPercent > 0 ? `${ses.currentSocPercent}% · ` : ''}{ses.currentPowerKw.toFixed(1)} kW
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="wa-panel" style={{ marginTop: 18 }}>
                <div className="wa-panel-heading">
                  <div>
                    <h3>Recent Charging History &amp; Kilowatts Charged</h3>
                  </div>
                  <button type="button" className="wa-inline-button" onClick={() => setView('customers')}>
                    <span>All customers</span>
                    <ChevronRight size={14} />
                  </button>
                </div>

                {!overview?.recentChargingHistory || overview.recentChargingHistory.length === 0 ? (
                  <div className="wa-empty">
                    <BatteryCharging size={20} />
                    <span>No completed driver charging sessions recorded yet.</span>
                  </div>
                ) : (
                  <div className="wa-history-table">
                    <div className="wa-history-row wa-history-head">
                      <span>Driver</span>
                      <span>Station</span>
                      <span>Energy (kWh)</span>
                      <span>Amount</span>
                      <span>Timestamp</span>
                    </div>
                    {overview.recentChargingHistory.map((item) => (
                      <div key={item.id} className="wa-history-row">
                        <span>
                          <strong>{item.driverName}</strong>
                          <small>{item.driverPhone}</small>
                        </span>
                        <span>
                          <strong>{item.stationName}</strong>
                          <small>{item.reference}</small>
                        </span>
                        <span className="is-lime"><strong>{item.kwhDelivered.toFixed(2)} kWh</strong></span>
                        <span><strong>{formatGhs(item.amountGhs)}</strong></span>
                        <span><small>{new Date(item.timestamp).toLocaleString()}</small></span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="wa-panel" style={{ marginTop: 18 }}>
                <div className="wa-panel-heading">
                  <div>
                    <span style={{ color: '#93a796', fontSize: 12 }}>{formatGhs(overview?.energy?.totalTopupsGhs ?? 0)} deposited in total</span>
                    <h3>Recent Payment &amp; Top-Up History</h3>
                  </div>
                  <button type="button" className="wa-inline-button" onClick={() => setView('customers')}>
                    <span>All customers</span>
                    <ChevronRight size={14} />
                  </button>
                </div>

                {!overview?.recentPaymentHistory || overview.recentPaymentHistory.length === 0 ? (
                  <div className="wa-empty">
                    <Coins size={20} />
                    <span>No wallet payments or top-ups recorded yet.</span>
                  </div>
                ) : (
                  <div className="wa-history-table">
                    <div className="wa-history-row wa-history-head">
                      <span>Customer</span>
                      <span>Channel &amp; Reference</span>
                      <span>Payment Phone</span>
                      <span>Amount</span>
                      <span>Timestamp</span>
                    </div>
                    {overview.recentPaymentHistory.map((item) => (
                      <div key={item.id} className="wa-history-row">
                        <span>
                          <strong>{item.driverName}</strong>
                          <small>{item.driverPhone}</small>
                        </span>
                        <span>
                          <strong>{item.provider === 'CARD' ? 'Bank Card' : 'Mobile Money'}</strong>
                          <small>{item.reference}</small>
                        </span>
                        <span><small>{item.paymentPhoneNumber || item.driverPhone}</small></span>
                        <span className="is-lime"><strong>+{formatGhs(item.amountGhs)}</strong></span>
                        <span><small>{new Date(item.timestamp).toLocaleString()}</small></span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {view === 'revenue' && <AdminRevenueView />}

          {view === 'stations' && (
            <section className="wa-section">
              <div className="wa-page-heading">
                <div>
                  <h1>Charge Points & Connectors.</h1>
                  <p>Live OCPP 1.6 Edition 2 status and the 5-step MaxPower VCP160 physical commissioning runbook.</p>
                </div>
                <button
                  type="button"
                  className="wa-primary-small"
                  onClick={() => dispatchAdminOcppCommand('TriggerMessage', { requestedMessage: 'StatusNotification', connectorId: 1 })}
                >
                  <RefreshCw size={15} />
                  <span>Poll StatusNotification</span>
                </button>
              </div>

              <div className="wa-panel" style={{ marginBottom: 14 }}>
                <div className="wa-panel-heading" style={{ flexWrap: 'wrap', gap: 12, marginBottom: 0 }}>
                  <div>
                    <h3>Set Charging Price for All Stations</h3>
                    <small style={{ color: '#93a796' }}>
                      Saved permanently in MySQL so every machine keeps this rate across restarts.
                    </small>
                  </div>
                  <div className="wa-tariff-inline" style={{ margin: 0 }}>
                    <input
                      type="number"
                      step="0.10"
                      min="0.10"
                      placeholder="e.g. 3.50"
                      value={allStationsTariffDraft}
                      onChange={(e) => setAllStationsTariffDraft(e.target.value)}
                      className="wa-input wa-input-sm"
                      aria-label="Network tariff GH₵ per kWh for all stations"
                    />
                    <button
                      type="button"
                      className="wa-btn-primary wa-btn-sm"
                      disabled={tariffBusy}
                      onClick={() => updateAllStationsTariff()}
                    >
                      <Coins size={13} />
                      <span>{tariffBusy ? 'Saving...' : 'Apply to All Stations'}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="wa-panel wa-table-panel">
                <div className="wa-station-table">
                  <div className="wa-table-row wa-table-head">
                    <span>Station / Pile ID</span>
                    <span>Status</span>
                    <span>Outlets</span>
                    <span>Remote OCPP 1.6J Actions</span>
                  </div>
                  {stations.map((station) => (
                    <div className="wa-table-row" key={station.id}>
                      <div className="wa-station-name">
                        <div className="wa-station-icon"><Plug size={16} /></div>
                        <span>
                          <strong>{station.name}</strong>
                          <small>{station.stationId} · Live price: {formatGhs(station.connectors?.[0]?.tariffPerKwh ?? 5)}/kWh · {station.address}</small>
                        </span>
                      </div>
                      <span className={`wa-state ${station.isOnline ? 'is-online' : 'is-offline'}`}>
                        <i />
                        {station.isOnline ? 'Online (1.6J)' : 'Offline'}
                      </span>
                      <span className="wa-connector-count">
                        {station.connectors.length === 1
                          ? `${station.connectors[0].maxPowerKw}kW ${station.connectors[0].type}: ${station.connectors[0].status}`
                          : station.connectors
                              .map((c) => `${c.label || `Gun ${c.connectorId}`} (${c.maxPowerKw}kW ${c.type}): ${c.status}`)
                              .join(' · ')}
                      </span>
                      <div className="wa-station-actions">
                        <div className="wa-tariff-inline">
                          <input
                            type="number"
                            step="0.10"
                            min="0.10"
                            value={stationTariffDrafts[station.stationId] ?? ''}
                            onChange={(e) => setStationTariffDrafts((prev) => ({ ...prev, [station.stationId]: e.target.value }))}
                            className="wa-input wa-input-sm"
                            aria-label="Tariff GH₵ per kWh"
                          />
                          <button
                            type="button"
                            className="wa-btn-primary wa-btn-sm"
                            disabled={tariffBusy}
                            onClick={() => updateStationTariff(station.stationId)}
                          >
                            <Coins size={13} />
                            <span>Set GH₵/kWh</span>
                          </button>
                        </div>
                        {station.connectors.length === 1 ? (
                          <button
                            type="button"
                            className="wa-btn-secondary wa-btn-sm"
                            onClick={() => dispatchAdminOcppCommand('UnlockConnector', { connectorId: station.connectors[0].connectorId })}
                          >
                            <Unlock size={13} />
                            <span>Unlock Gun</span>
                          </button>
                        ) : (
                          station.connectors.map((c) => {
                            const shortLabel = c.label ? c.label.replace(/^Outlet\s+/i, '') : String(c.connectorId);
                            return (
                              <button
                                key={c.connectorId}
                                type="button"
                                className="wa-btn-secondary wa-btn-sm"
                                onClick={() => dispatchAdminOcppCommand('UnlockConnector', { connectorId: c.connectorId })}
                              >
                                <Unlock size={13} />
                                <span>Unlock {shortLabel}</span>
                              </button>
                            );
                          })
                        )}
                        <button
                          type="button"
                          className="wa-btn-secondary wa-btn-sm"
                          onClick={() => dispatchAdminOcppCommand('Reset', { type: 'Soft' })}
                        >
                          <RefreshCw size={13} />
                          <span>Soft Reset</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="wa-panel wa-next-panel" style={{ marginTop: 16 }}>
                <div className="wa-panel-heading">
                  <div>
                    <h3>Physical Charger Setup Parameters</h3>
                  </div>
                  <Wrench size={17} />
                </div>

                <div className="wp-commissioning-layout" style={{ marginTop: 16 }}>
                  <img
                    src="/ocpp-commissioning-guide.jpeg"
                    alt="MaxPower VCP160 5-Step OCPP Setup"
                    className="wp-commissioning-image"
                  />
                  <div className="wp-step-list">
                    <div className="wp-step-item">
                      <span className="wp-step-badge">1</span>
                      <div>
                        <strong>Step 1: Click Menu</strong>
                        <p>On the main charger HMI (showing Outlet A & Outlet B voltage, current, capacity, time, price /kWh, and ID 19046744073709551615), tap <b>Menu</b>.</p>
                      </div>
                    </div>
                    <div className="wp-step-item">
                      <span className="wp-step-badge">2</span>
                      <div>
                        <strong>Step 2: Click System administrator</strong>
                        <p>Select <b>System administrator</b> (bottom-right tile of the Menu screen).</p>
                      </div>
                    </div>
                    <div className="wp-step-item">
                      <span className="wp-step-badge">3</span>
                      <div>
                        <strong>Step 3: Enter password 1, and click OK</strong>
                        <p>Enter administrator password <b>1</b> and tap <b>OK</b>.</p>
                      </div>
                    </div>
                    <div className="wp-step-item">
                      <span className="wp-step-badge">4</span>
                      <div>
                        <strong>Step 4: Click OCPP setup</strong>
                        <p>Tap the <b>OCPP setup</b> tile in the System administrator menu.</p>
                      </div>
                    </div>
                    <div className="wp-step-item">
                      <span className="wp-step-badge">5</span>
                      <div>
                        <strong>Step 5: Set OCPP URL and stake number</strong>
                        <p>
                          Set <b>OCPP connection</b> = <code>Enable</code>, <b>URL setting</b> = <code>{wsPrimaryUrl}</code>, <b>port</b> = <code>5173</code>, <b>pile number</b> = <code>CL-KSI-001</code> (or <code>19046744073709551615</code>), and <b>Network mode</b> = <code>2.Ethernet</code> (for 4G SIM or network cable).
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <StationQrStickers stations={stations} />
            </section>
          )}

          {view === 'customers' && (
            <section className="wa-section">
              <div className="wa-page-heading">
                <div>
                  <h1>Customer Accounts &amp; History.</h1>
                  <p>View registered drivers, inspect wallet balances and charging history, and set customer-specific GH₵/kWh pricing.</p>
                </div>
                <div className="wa-page-status">
                  <span>{customers.length} Registered {customers.length === 1 ? 'Account' : 'Accounts'}</span>
                </div>
              </div>

              <div className="wa-search-well">
                <Search size={16} />
                <input
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder="Search customers by name, phone (+233...), email, or vehicle plate..."
                />
              </div>

              <div className="wa-customers-grid">
                <div className="wa-panel">
                  <div className="wa-panel-heading">
                    <div>
                      <h3>Registered Drivers</h3>
                    </div>
                    <Users size={18} />
                  </div>

                  {filteredCustomers.length === 0 ? (
                    <div className="wa-empty-state">
                      <Users size={22} />
                      <strong>No customer accounts found</strong>
                      <span>New signups appear here automatically once drivers verify via OTP.</span>
                    </div>
                  ) : (
                    <div className="wa-customer-list">
                      {filteredCustomers.map((c) => {
                        const isSelected = selectedCustomer?.phoneNumber === c.phoneNumber;
                        return (
                          <button
                            key={c.phoneNumber}
                            type="button"
                            onClick={() => {
                              setSelectedCustomerPhone(c.phoneNumber);
                              setCustomerTariffInput(c.customTariffPerKwh !== undefined ? String(c.customTariffPerKwh) : '');
                            }}
                            className={`wa-customer-card ${isSelected ? 'is-selected' : ''}`}
                          >
                            <div className="wa-customer-meta">
                              <strong>{c.displayName || 'Wilpower Driver'}</strong>
                              <span>{c.phoneNumber}{c.email ? ` · ${c.email}` : ''}</span>
                              <small>
                                Wallet: {formatGhs(c.walletBalance)} · Top-ups: {formatGhs(c.totalTopupsGhs ?? 0)} · {(c.totalKwhCharged ?? 0).toFixed(2)} kWh · {c.chargingCount} {c.chargingCount === 1 ? 'session' : 'sessions'}
                                {c.customTariffPerKwh !== undefined ? ` · Custom rate: ${formatGhs(c.customTariffPerKwh)}/kWh` : ' · Standard rate'}
                              </small>
                            </div>
                            <ChevronRight size={16} />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="wa-panel">
                  <div className="wa-panel-heading">
                    <div>
                      <h3>{selectedCustomer ? selectedCustomer.displayName : 'Select a Customer'}</h3>
                    </div>
                    <Coins size={18} />
                  </div>

                  {!selectedCustomer ? (
                    <div className="wa-empty-state">
                      <Users size={22} />
                      <strong>No customer selected</strong>
                      <span>Select a customer on the left to inspect charging history and modify pricing.</span>
                    </div>
                  ) : (
                    <div className="wa-customer-detail">
                      <div className="wa-customer-stats">
                        <div className="wa-stat-tile">
                          <small>Wallet Balance</small>
                          <strong className="is-accent">{formatGhs(selectedCustomer.walletBalance)}</strong>
                        </div>
                        <div className="wa-stat-tile">
                          <small>Total kWh Charged</small>
                          <strong className="is-accent">{(selectedCustomer.totalKwhCharged ?? 0).toFixed(2)} kWh</strong>
                        </div>
                        <div className="wa-stat-tile">
                          <small>Charging Spend</small>
                          <strong>{formatGhs(selectedCustomer.totalSpentGhs)}</strong>
                        </div>
                        <div className="wa-stat-tile">
                          <small>Total Payments</small>
                          <strong className="is-accent">{formatGhs(selectedCustomer.totalTopupsGhs ?? 0)}</strong>
                        </div>
                        <div className="wa-stat-tile">
                          <small>Customer Rate</small>
                          <strong>
                            {selectedCustomer.customTariffPerKwh !== undefined ? `${formatGhs(selectedCustomer.customTariffPerKwh)}/kWh` : 'Station Default'}
                          </strong>
                        </div>
                      </div>

                      {(() => {
                        const liveForCustomer = (overview?.sessions.activeSessionsList || []).find(
                          (s) =>
                            s.driverPhone &&
                            selectedCustomer.phoneNumber &&
                            s.driverPhone.replace(/\D/g, '').slice(-9) ===
                              selectedCustomer.phoneNumber.replace(/\D/g, '').slice(-9)
                        );
                        if (!liveForCustomer) return null;
                        return (
                          <div className="wa-rate-box" style={{ borderColor: 'rgba(189, 242, 46, 0.45)' }}>
                            <div className="wa-rate-header">
                              <strong>Charging Live Now · {liveForCustomer.stationName} ({liveForCustomer.connectorLabel})</strong>
                              <span>
                                {liveForCustomer.kwhDelivered.toFixed(2)} kWh delivered · {formatGhs(liveForCustomer.accruedCost)} accrued · {liveForCustomer.currentPowerKw.toFixed(1)} kW
                                {liveForCustomer.currentSocPercent > 0 ? ` · ${liveForCustomer.currentSocPercent}% battery` : ''}
                              </span>
                            </div>
                          </div>
                        );
                      })()}

                      <div className="wa-info-well">
                        <div className="wa-info-row">
                          <span>Account Phone</span>
                          <strong>{selectedCustomer.phoneNumber}</strong>
                        </div>
                        <div className="wa-info-row">
                          <span>Payment Phone</span>
                          <strong>{selectedCustomer.paymentPhoneNumber || selectedCustomer.phoneNumber}</strong>
                        </div>
                        {selectedCustomer.email && (
                          <div className="wa-info-row">
                            <span>Email</span>
                            <strong>{selectedCustomer.email}</strong>
                          </div>
                        )}
                        <div className="wa-info-row">
                          <span>Vehicles</span>
                          <strong>
                            {selectedCustomer.registeredVehicles?.length
                              ? selectedCustomer.registeredVehicles.map((v) => `${v.make} ${v.model} (${v.licensePlate})`).join(', ')
                              : 'None registered'}
                          </strong>
                        </div>
                      </div>

                      <div className="wa-rate-box">
                        <div className="wa-rate-header">
                          <strong>Price Modification for {selectedCustomer.displayName}</strong>
                          <span>Override the GH₵/kWh rate applied to this driver&apos;s sessions.</span>
                        </div>
                        <div className="wa-rate-controls">
                          <input
                            type="number"
                            step="0.10"
                            min="0.10"
                            placeholder="e.g. 4.50"
                            value={customerTariffInput}
                            onChange={(e) => setCustomerTariffInput(e.target.value)}
                            className="wa-input"
                          />
                          <button
                            type="button"
                            className="wa-btn-primary"
                            disabled={tariffBusy}
                            onClick={() => {
                              const parsed = parseFloat(customerTariffInput);
                              if (!Number.isFinite(parsed) || parsed <= 0) {
                                setNotice('Enter a valid GH₵/kWh price (e.g. 4.50).');
                                return;
                              }
                              updateCustomerTariff(selectedCustomer.phoneNumber, parsed);
                            }}
                          >
                            <span>Save Custom Rate</span>
                          </button>
                          <button
                            type="button"
                            className="wa-btn-secondary"
                            disabled={tariffBusy}
                            onClick={() => {
                              setCustomerTariffInput('');
                              updateCustomerTariff(selectedCustomer.phoneNumber, null);
                            }}
                          >
                            <span>Reset to Default</span>
                          </button>
                        </div>
                      </div>

                      <div className="wa-rate-box">
                        <div className="wa-rate-header">
                          <strong>Wallet Credit &amp; Payment Recovery</strong>
                          <span>Credit GH₵ to {selectedCustomer.displayName}&apos;s wallet (saved permanently to MySQL with an official receipt).</span>
                        </div>
                        <div className="wa-rate-controls">
                          <input
                            type="number"
                            step="0.50"
                            min="0.50"
                            placeholder="GH₵ e.g. 20.00"
                            value={creditAmountInput}
                            onChange={(e) => setCreditAmountInput(e.target.value)}
                            className="wa-input"
                          />
                          <input
                            type="text"
                            placeholder="Paystack ref / note (optional)"
                            value={creditRefInput}
                            onChange={(e) => setCreditRefInput(e.target.value)}
                            className="wa-input"
                            style={{ flex: 1, minWidth: 160 }}
                          />
                          <button
                            type="button"
                            className="wa-btn-primary"
                            disabled={creditBusy}
                            onClick={() => creditCustomerWallet(selectedCustomer.phoneNumber)}
                          >
                            <span>{creditBusy ? 'Working...' : 'Credit Wallet'}</span>
                          </button>
                          <button
                            type="button"
                            className="wa-btn-secondary"
                            disabled={creditBusy}
                            onClick={() => setCustomerExactBalance(selectedCustomer.phoneNumber)}
                          >
                            <span>Set Exact Balance</span>
                          </button>
                          <button
                            type="button"
                            className="wa-btn-secondary"
                            disabled={creditBusy}
                            onClick={() => {
                              setCustomerRefundModal({
                                mode: 'wallet',
                                phoneNumber: selectedCustomer.phoneNumber,
                                driverName: selectedCustomer.displayName || selectedCustomer.phoneNumber,
                                maxAmountGhs: 5000,
                              });
                              setCustomerRefundAmount('');
                              setCustomerRefundReason('');
                              setCustomerRefundError(null);
                            }}
                          >
                            <RotateCcw size={13} />
                            <span>Issue Refund</span>
                          </button>
                        </div>
                      </div>

                      <div className="wa-tx-section">
                        {(() => {
                          const allTxs = selectedCustomer.transactions || [];
                          const chargingTxs = allTxs.filter((tx) => tx.type === 'CHARGE_SETTLEMENT');
                          const paymentTxs = allTxs.filter((tx) => tx.type === 'TOPUP');
                          const visibleTxs =
                            customerHistoryTab === 'charging'
                              ? chargingTxs
                              : customerHistoryTab === 'payments'
                                ? paymentTxs
                                : allTxs;
                          return (
                            <>
                              <div className="wa-tx-heading">
                                <strong>Customer History</strong>
                                <span>{visibleTxs.length} records</span>
                              </div>
                              <div className="wa-history-tabs" role="tablist">
                                <button
                                  type="button"
                                  className={customerHistoryTab === 'charging' ? 'is-active' : ''}
                                  onClick={() => setCustomerHistoryTab('charging')}
                                >
                                  Charging History ({chargingTxs.length})
                                </button>
                                <button
                                  type="button"
                                  className={customerHistoryTab === 'payments' ? 'is-active' : ''}
                                  onClick={() => setCustomerHistoryTab('payments')}
                                >
                                  Payment History ({paymentTxs.length})
                                </button>
                                <button
                                  type="button"
                                  className={customerHistoryTab === 'all' ? 'is-active' : ''}
                                  onClick={() => setCustomerHistoryTab('all')}
                                >
                                  All Activity ({allTxs.length})
                                </button>
                              </div>
                              {visibleTxs.length === 0 ? (
                                <div className="wa-empty-state is-compact">
                                  <span>
                                    {customerHistoryTab === 'charging'
                                      ? 'No completed charging sessions recorded yet for this customer.'
                                      : customerHistoryTab === 'payments'
                                        ? 'No wallet payments or top-ups recorded yet for this customer.'
                                        : 'No transactions recorded yet for this customer.'}
                                  </span>
                                </div>
                              ) : (
                                <div className="wa-tx-list">
                                  {visibleTxs.map((tx) => {
                                    const kwhVal =
                                      typeof tx.kwhDelivered === 'number' && tx.kwhDelivered > 0
                                        ? tx.kwhDelivered
                                        : Number(String(tx.description || '').match(/(\d+(?:\.\d+)?)\s*kWh/i)?.[1] || 0);
                                    return (
                                      <div className="wa-tx-row" key={tx.id}>
                                        <div className="wa-customer-meta">
                                          <strong>
                                            {tx.type === 'CHARGE_SETTLEMENT'
                                              ? `${tx.stationName || 'Wilpower Station 1'}${kwhVal > 0 ? ` · ${kwhVal.toFixed(2)} kWh` : ''}`
                                              : tx.description || tx.type}
                                          </strong>
                                          <span>
                                            {tx.provider === 'CARD' ? 'Card' : 'Mobile Money'} · {tx.reference} · {new Date(tx.timestamp).toLocaleString()}
                                          </span>
                                        </div>
                                        <div className="wa-tx-amount">
                                          <strong className={tx.type === 'TOPUP' || tx.type === 'ADMIN_REFUND' ? 'is-accent' : ''}>
                                            {tx.type === 'TOPUP' || tx.type === 'ADMIN_REFUND' ? '+' : '-'}{formatGhs(tx.amount)}
                                          </strong>
                                          <small>{tx.status}</small>
                                          {tx.type === 'CHARGE_SETTLEMENT' && tx.amount > 0 && !/^STMT-rejected-/i.test(tx.reference || '') && (
                                            <button
                                              type="button"
                                              className="wa-btn-secondary wa-btn-sm"
                                              style={{ padding: '3px 8px', fontSize: 11, marginTop: 4 }}
                                              onClick={() => {
                                                setCustomerRefundModal({
                                                  mode: 'wallet',
                                                  phoneNumber: selectedCustomer.phoneNumber,
                                                  driverName: selectedCustomer.displayName || selectedCustomer.phoneNumber,
                                                  maxAmountGhs: Number(tx.amount.toFixed(2)),
                                                  recordId: `tx-${tx.reference || tx.id}`,
                                                  sessionId: tx.reference || tx.id,
                                                  stationName: tx.stationName,
                                                });
                                                setCustomerRefundAmount(Number(tx.amount).toFixed(2));
                                                setCustomerRefundReason('');
                                                setCustomerRefundError(null);
                                              }}
                                            >
                                              <RotateCcw size={10} />
                                              <span>Refund</span>
                                            </button>
                                          )}
                                          {tx.type === 'TOPUP' && tx.amount > 0 && !/^ADMIN-(ADJ|CREDIT)/i.test(tx.reference || '') && (selectedCustomer.walletBalance || 0) > 0 && (
                                            <button
                                              type="button"
                                              className="wa-btn-secondary wa-btn-sm"
                                              style={{ padding: '3px 8px', fontSize: 11, marginTop: 4 }}
                                              onClick={() => {
                                                const maxAmt = Number(
                                                  Math.min(tx.amount, selectedCustomer.walletBalance || 0).toFixed(2)
                                                );
                                                setCustomerRefundModal({
                                                  mode: 'paystack',
                                                  phoneNumber: selectedCustomer.phoneNumber,
                                                  driverName: selectedCustomer.displayName || selectedCustomer.phoneNumber,
                                                  maxAmountGhs: maxAmt,
                                                  paystackReference: tx.reference,
                                                });
                                                setCustomerRefundAmount(maxAmt.toFixed(2));
                                                setCustomerRefundReason('');
                                                setCustomerRefundError(null);
                                              }}
                                            >
                                              <RotateCcw size={10} />
                                              <span>Refund to MoMo</span>
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {view === 'sessions' && (
            <section className="wa-section">
              <div className="wa-page-heading">
                <div>
                  <h1>Active Charging Sessions.</h1>
                  <p>Live charging sessions and Ghana Cedi billing.</p>
                </div>
              </div>

              <div className="wa-session-hero">
                <div>
                  <h3>
                    {overview?.sessions.active
                      ? `${overview.sessions.active} session${overview.sessions.active === 1 ? '' : 's'} active on network`
                      : 'No active vehicle sessions'}
                  </h3>
                  <p>
                    Drivers charge pay-as-you-go from their wallet balance and are billed only for the energy used when charging stops.
                  </p>
                </div>
                <div className="wa-session-figure">
                  <Plug size={22} />
                  <strong>{(overview?.sessions.kwhDelivered ?? 0).toFixed(2)} kWh</strong>
                  <span>{formatGhs(overview?.sessions.currentCost ?? 0)} accrued</span>
                </div>
              </div>

              {(overview?.sessions.activeSessionsList?.length ?? 0) > 0 && (
                <div className="wa-panel" style={{ marginTop: 18 }}>
                  <div className="wa-panel-heading">
                    <div>
                      <h3>Active Vehicles ({overview?.sessions.activeSessionsList?.length})</h3>
                    </div>
                  </div>
                  <div className="wa-history-table">
                    <div className="wa-history-row wa-history-head">
                      <span>Driver</span>
                      <span>Station &amp; Outlet</span>
                      <span>Live Energy</span>
                      <span>Live Cost</span>
                      <span>Power / Battery</span>
                    </div>
                    {overview!.sessions.activeSessionsList!.map((ses) => (
                      <div className="wa-history-row" key={ses.sessionId}>
                        <span className="wa-history-driver">
                          <strong>{ses.driverName}</strong>
                          <small>{ses.driverPhone || 'RFID / Direct'}</small>
                        </span>
                        <span>{ses.stationName} · {ses.connectorLabel}</span>
                        <span className="is-accent"><strong>{ses.kwhDelivered.toFixed(2)} kWh</strong></span>
                        <span>
                          <strong>{formatGhs(ses.accruedCost)}</strong>
                          {ses.preauthHoldAmount > 0 ? <small> (Hold {formatGhs(ses.preauthHoldAmount)})</small> : null}
                        </span>
                        <span className="wa-history-time">
                          {ses.currentPowerKw.toFixed(1)} kW{ses.currentSocPercent > 0 ? ` · ${ses.currentSocPercent}%` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {view === 'diagnostics' && (
            <section className="wa-section">
              <div className="wa-page-heading">
                <div>
                  <h1>System Diagnostics & CSMS Console.</h1>
                  <p>Inspect incoming and outgoing OCPP 1.6 Edition 2 JSON-RPC frames and dispatch remote commands.</p>
                </div>
              </div>

              <div className="wa-diagnostics-grid">
                <div className="wa-panel wa-health-card">
                  <h3>CitrineOS OCPP 1.6J Bridge</h3>
                  <div className="wa-health-status">
                    <strong>{overview?.network.citrineOsBridge || 'CONNECTED'}</strong>
                  </div>
                  <div className="wa-detail-line">
                    <span>Protocol</span>
                    <strong>{overview?.network.ocppVersion || 'OCPP 1.6J Edition 2'}</strong>
                  </div>
                  <div className="wa-detail-line">
                    <span>WebSocket URL</span>
                    <strong>{wsPrimaryUrl}</strong>
                  </div>
                  <div className="wa-detail-line">
                    <span>Primary Node</span>
                    <strong>CL-KSI-001 · Wilpower Station 1</strong>
                  </div>
                  <div className="wa-detail-line">
                    <span>Factory Stake Alias</span>
                    <strong>19046744073709551615</strong>
                  </div>

                  <div className="wp-hmi-actions" style={{ marginTop: 16 }}>
                    <button
                      type="button"
                      onClick={() => dispatchAdminOcppCommand('TriggerMessage', { requestedMessage: 'Heartbeat' })}
                    >
                      Trigger Heartbeat
                    </button>
                    <button
                      type="button"
                      onClick={() => dispatchAdminOcppCommand('TriggerMessage', { requestedMessage: 'StatusNotification', connectorId: 1 })}
                    >
                      Trigger Status (Outlet A)
                    </button>
                    <button
                      type="button"
                      onClick={() => dispatchAdminOcppCommand('UnlockConnector', { connectorId: 1 })}
                    >
                      Unlock Outlet A
                    </button>
                    <button
                      type="button"
                      onClick={() => dispatchAdminOcppCommand('UnlockConnector', { connectorId: 2 })}
                    >
                      Unlock Outlet B
                    </button>
                    <button
                      type="button"
                      onClick={() => dispatchAdminOcppCommand('ClearCache', {})}
                    >
                      ClearCache
                    </button>
                    <button
                      type="button"
                      onClick={() => dispatchAdminOcppCommand('Reset', { type: 'Soft' })}
                    >
                      Soft Reset
                    </button>
                  </div>
                </div>

                <div className="wa-panel wa-log-card">
                  <div className="wa-panel-heading">
                    <div>
                      <h3>OCPP 1.6J Event Stream</h3>
                    </div>
                    <Terminal size={17} />
                  </div>

                  <div className="wa-log-list">
                    {logs.map((log) => (
                      <div className="wa-log-row" key={log.id}>
                        <span className="wa-log-time">{new Date(log.timestamp).toLocaleTimeString()}</span>
                        <strong>{log.action} ({log.chargeBoxId || 'CL-KSI-001'})</strong>
                        <span className={log.direction === 'INCOMING' ? 'wa-log-in' : 'wa-log-out'}>
                          {log.direction}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}

          {view === 'security' && (
            <section className="wa-section">
              <div className="wa-page-heading">
                <div>
                  <h1>Admin Access & Password.</h1>
                  <p>Rotate the operations portal password. Changes are hashed with scrypt and persisted on the server.</p>
                </div>
              </div>

              <div className="wa-diagnostics-grid">
                <div className="wa-panel wa-health-card">
                  <h3>{admin.displayName}</h3>
                  <div className="wa-detail-line">
                    <span>Email</span>
                    <strong>{admin.email}</strong>
                  </div>
                  <div className="wa-detail-line">
                    <span>Assigned Role</span>
                    <strong>{admin.role}</strong>
                  </div>
                  <div className="wa-detail-line">
                    <span>Session Cookie</span>
                    <strong>Encrypted cookie · 8h expiry</strong>
                  </div>
                </div>

                <div className="wa-panel wa-log-card">
                  <div className="wa-panel-heading">
                    <div>
                      <h3>Change Operator Password</h3>
                    </div>
                    <KeyRound size={17} />
                  </div>

                  <form onSubmit={handlePasswordUpdate} className="wa-auth-form">
                    <label>
                      <span>Current Password</span>
                      <input
                        type="password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        autoComplete="current-password"
                        required
                      />
                    </label>
                    <label>
                      <span>New Password (minimum 12 characters)</span>
                      <input
                        type="password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        autoComplete="new-password"
                        minLength={12}
                        required
                      />
                    </label>
                    <label>
                      <span>Confirm New Password</span>
                      <input
                        type="password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        autoComplete="new-password"
                        minLength={12}
                        required
                      />
                    </label>
                    <button type="submit" className="wa-primary-button" disabled={passwordBusy}>
                      <Lock size={15} />
                      <span>{passwordBusy ? 'Rotating password...' : 'Update Admin Password'}</span>
                    </button>
                  </form>
                </div>
              </div>
            </section>
          )}
          {view === 'support' && (
            <section className="wa-section">
              <div className="wa-kpis">
                <div className="wa-kpi-card">
                  <span>Open / Awaiting Reply</span>
                  <strong className="is-accent">{openTicketsCount}</strong>
                  <small>Needs operator attention</small>
                </div>
                <div className="wa-kpi-card">
                  <span>Answered</span>
                  <strong>{supportTickets.filter((t) => t.status === 'answered').length}</strong>
                  <small>Replied by Wilpower team</small>
                </div>
                <div className="wa-kpi-card">
                  <span>Resolved</span>
                  <strong>{supportTickets.filter((t) => t.status === 'resolved').length}</strong>
                  <small>Completed support cases</small>
                </div>
                <div className="wa-kpi-card">
                  <span>Total Tickets</span>
                  <strong>{supportTickets.length}</strong>
                  <small>Persisted in Hostinger MySQL</small>
                </div>
              </div>

              <div className="wa-support-split">
                {/* Left Column: Ticket Inbox */}
                <div className="wa-panel wa-support-inbox">
                  <div className="wa-panel-head">
                    <div>
                      <h3>Driver Support Tickets</h3>
                      <p>Select a ticket to read the conversation and send a live reply.</p>
                    </div>
                  </div>

                  <div className="wa-support-toolbar">
                    <div className="wa-search-box">
                      <Search size={15} />
                      <input
                        type="text"
                        value={ticketSearch}
                        onChange={(e) => setTicketSearch(e.target.value)}
                        placeholder="Search ticket ID, driver, phone, or subject..."
                      />
                    </div>
                    <div className="wa-support-filters">
                      {(['all', 'open', 'answered', 'resolved'] as const).map((status) => (
                        <button
                          key={status}
                          type="button"
                          className={`wa-filter-pill ${ticketFilter === status ? 'is-active' : ''}`}
                          onClick={() => setTicketFilter(status)}
                        >
                          {status === 'all' ? 'All' : status[0].toUpperCase() + status.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredTickets.length === 0 ? (
                    <div className="wa-empty">
                      <MessageSquare size={20} />
                      <span>No support tickets match this filter yet.</span>
                    </div>
                  ) : (
                    <div className="wa-ticket-list">
                      {filteredTickets.map((t) => {
                        const isSelected = selectedTicket?.id === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className={`wa-ticket-row ${isSelected ? 'is-selected' : ''} ${t.hasUnreadDriverReply ? 'is-unread' : ''}`}
                            onClick={() => {
                              setSelectedTicketId(t.id);
                              setAdminReplyText('');
                            }}
                          >
                            <div className="wa-ticket-row-top">
                              <span className="wa-ticket-id">
                                {t.hasUnreadDriverReply && <i className="wa-unread-dot" />}
                                {t.id}
                              </span>
                              <span className={`wa-ticket-badge is-${t.status}`}>{t.status}</span>
                            </div>
                            <strong>{t.subject}</strong>
                            <small>
                              {t.driverName} · {t.driverPhone} · {t.category}
                            </small>
                            <span className="wa-ticket-date">
                              {new Date(t.updatedAt).toLocaleString()}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Right Column: Ticket Thread & Admin Reply Composer */}
                <div className="wa-panel wa-support-detail">
                  {!selectedTicket ? (
                    <div className="wa-empty">
                      <MessageSquare size={24} />
                      <span>Select a support ticket on the left to inspect and reply.</span>
                    </div>
                  ) : (
                    <>
                      <div className="wa-support-detail-head">
                        <div>
                          <span className="wa-ticket-id">
                            {selectedTicket.id} · {selectedTicket.category}
                          </span>
                          <h3>{selectedTicket.subject}</h3>
                          <p>
                            {selectedTicket.driverName} · <strong>{selectedTicket.driverPhone}</strong>
                            {selectedTicket.driverEmail ? (
                              <>
                                {' '}
                                ·{' '}
                                <a href={`mailto:${selectedTicket.driverEmail}`} style={{ color: '#bdf22e' }}>
                                  <Mail size={12} style={{ display: 'inline', verticalAlign: '-2px' }} />{' '}
                                  {selectedTicket.driverEmail}
                                </a>
                              </>
                            ) : null}
                          </p>
                        </div>

                        <div className="wa-status-actions">
                          {(['open', 'answered', 'resolved'] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              className={`wa-filter-pill ${selectedTicket.status === st ? 'is-active' : ''}`}
                              onClick={() => handleUpdateTicketStatus(selectedTicket.id, st)}
                            >
                              {st[0].toUpperCase() + st.slice(1)}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="wa-support-thread">
                        {selectedTicket.messages.map((m) => (
                          <div key={m.id} className={`wa-support-bubble is-${m.sender}`}>
                            <div className="wa-support-bubble-head">
                              <strong>
                                {m.sender === 'admin' ? `${m.senderName} (Admin)` : `${m.senderName} (Driver)`}
                              </strong>
                              <span>{new Date(m.createdAt).toLocaleString()}</span>
                            </div>
                            <p>{m.body}</p>
                          </div>
                        ))}
                      </div>

                      <div className="wa-reply-composer">
                        <label htmlFor="wa-admin-reply">Reply to {selectedTicket.driverName}</label>
                        <textarea
                          id="wa-admin-reply"
                          rows={3}
                          value={adminReplyText}
                          onChange={(e) => setAdminReplyText(e.target.value)}
                          placeholder="Write your response. The driver will see it immediately in Help & Support."
                        />
                        <div className="wa-reply-buttons">
                          <button
                            type="button"
                            className="wa-primary-button"
                            disabled={replyBusy || !adminReplyText.trim()}
                            onClick={() => handleSendAdminReply(selectedTicket.id, 'answered')}
                          >
                            <Send size={15} />
                            <span>{replyBusy ? 'Sending...' : 'Send Reply'}</span>
                          </button>
                          <button
                            type="button"
                            className="wa-secondary-button"
                            disabled={replyBusy || !adminReplyText.trim()}
                            onClick={() => handleSendAdminReply(selectedTicket.id, 'resolved')}
                          >
                            <CheckCircle2 size={15} />
                            <span>Reply & Mark Resolved</span>
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </section>
          )}
        </main>
      </div>

      {customerRefundModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Issue customer refund"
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
          onClick={() => !customerRefundBusy && setCustomerRefundModal(null)}
        >
          <div
            className="wa-panel"
            style={{ width: '100%', maxWidth: 450, borderColor: 'rgba(189, 242, 46, 0.35)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="wa-panel-heading">
              <div>
                <h3>
                  {customerRefundModal.mode === 'paystack'
                    ? 'Refund to Mobile Money / Card (Paystack)'
                    : 'Issue Wallet Refund'}
                </h3>
                <small style={{ color: '#93a796' }}>
                  {customerRefundModal.driverName} ({customerRefundModal.phoneNumber})
                </small>
              </div>
              <button
                type="button"
                className="wa-btn-secondary wa-btn-sm"
                onClick={() => !customerRefundBusy && setCustomerRefundModal(null)}
                aria-label="Close refund dialog"
              >
                <X size={14} />
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
              <p style={{ margin: 0, fontSize: 12, color: '#9bb09e', lineHeight: 1.5 }}>
                {customerRefundModal.mode === 'paystack'
                  ? `Submits a live Paystack refund back to the driver's original payment method (Ref: ${customerRefundModal.paystackReference}) and deducts the refunded amount from their Wilpower wallet.`
                  : 'Credits the refunded Ghana Cedi amount straight back into the driver\u2019s Wilpower wallet and logs an official refund entry in Revenue and Customer History.'}
              </p>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                <span>Refund amount in GH₵ (max {formatGhs(customerRefundModal.maxAmountGhs)})</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={customerRefundModal.maxAmountGhs}
                  className="wa-input"
                  placeholder="e.g. 25.00"
                  value={customerRefundAmount}
                  onChange={(e) => setCustomerRefundAmount(e.target.value)}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                <span>Reason for refund (visible to driver &amp; logged)</span>
                <input
                  type="text"
                  className="wa-input"
                  placeholder="e.g. Power outage interrupted session / duplicate charge"
                  value={customerRefundReason}
                  onChange={(e) => setCustomerRefundReason(e.target.value)}
                />
              </label>
              {customerRefundError && (
                <div style={{ color: '#ff8175', fontSize: 12, fontWeight: 600 }}>{customerRefundError}</div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button
                  type="button"
                  className="wa-btn-secondary"
                  disabled={customerRefundBusy}
                  onClick={() => setCustomerRefundModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="wa-btn-primary"
                  disabled={customerRefundBusy}
                  onClick={() => void submitCustomerRefund()}
                >
                  <RotateCcw size={14} />
                  <span>
                    {customerRefundBusy
                      ? 'Processing...'
                      : customerRefundModal.mode === 'paystack'
                        ? 'Send Paystack Refund'
                        : 'Confirm Wallet Refund'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default WilpowerAdmin;

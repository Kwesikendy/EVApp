import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ArrowUpRight,
  BatteryCharging,
  Building2,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Copy,
  Cpu,
  CreditCard,
  Gauge,
  KeyRound,
  Layers,
  LayoutGrid,
  LifeBuoy,
  LocateFixed,
  Lock,
  LogOut,
  MapPin,
  Menu,
  Moon,
  Navigation,
  Phone,
  Play,
  Plug,
  Plus,
  Power,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  SlidersHorizontal,
  Square,
  Sun,
  Terminal,
  Trash2,
  Unlock,
  User,
  Wallet,
  Wifi,
  Wrench,
  X,
} from 'lucide-react';
import { MastercardLogo, MtnMomoLogo, TelecelLogo } from './PaymentLogos';
import { NavigationView } from './NavigationView';
import { MapHomeView } from './MapHomeView';
import { SupportView } from './SupportView';
import { QrScannerModal } from './QrScannerModal';
import { ChargeSetupModal, type ChargeSetupTarget } from './ChargeSetupModal';
import { LegalAgreementModal, hasAcceptedLatestLegal } from './LegalAgreementModal';
import { parseChargerQrPayload, type ParsedChargerQr } from '../utils/qrCharger';

type View = 'home' | 'discover' | 'charging' | 'wallet' | 'support' | 'operator';
type AuthStep = 'entry' | 'otp';
type AccountType = 'personal' | 'fleet' | 'operator';
type MomoChannel = 'MTN' | 'TELECEL' | 'CARD';
type ThemeMode = 'night' | 'mint' | 'light';

interface Connector {
  id?: number;
  connectorId: number;
  label?: string;
  imageUrl?: string;
  type: 'CCS2' | 'GB/T' | 'Type2' | 'CHAdeMO';
  maxPowerKw: number;
  currentPowerKw?: number;
  status: string;
  errorCode?: string;
  tariffPerKwh: number;
  reservedByIdTag?: string;
  reservationId?: number;
  reservationExpiryDate?: string;
  activeInfo?: {
    isOwner: boolean;
    estimatedMinutesRemaining: number | null;
    currentSocPercent: number;
  };
}

interface Station {
  id: string;
  stationId: string;
  pileNumber?: string;
  imageUrl?: string;
  name: string;
  operator?: string;
  address: string;
  latitude: number;
  longitude: number;
  distanceKm?: number;
  isOnline: boolean;
  ocppVersion?: string;
  vendor?: string;
  model?: string;
  firmwareVersion?: string;
  serialNumber?: string;
  networkMode?: string;
  rating?: number;
  amenities: string[];
  connectors: Connector[];
}

interface WalletTx {
  id: string;
  timestamp: string;
  amount: number;
  type: 'TOPUP' | 'CHARGE_SETTLEMENT' | 'PREAUTH_HOLD' | 'PREAUTH_RELEASE' | 'REFUND' | 'ADMIN_REFUND' | 'PAYSTACK_REFUND';
  status: 'SUCCESS' | 'RELEASED' | 'PENDING' | 'FAILED';
  provider: 'MOMO' | 'CARD';
  reference: string;
  description: string;
  kwhDelivered?: number;
  stationName?: string;
}

function getTxKwh(tx: WalletTx): number {
  if (typeof tx.kwhDelivered === 'number' && Number.isFinite(tx.kwhDelivered) && tx.kwhDelivered > 0) {
    return Number(tx.kwhDelivered.toFixed(2));
  }
  const m = String(tx.description || '').match(/(\d+(?:\.\d+)?)\s*kWh/i);
  if (m) {
    const val = Number(m[1]);
    if (Number.isFinite(val) && val > 0) return Number(val.toFixed(2));
  }
  return 0;
}

interface WalletState {
  availableBalance: number;
  heldBalance: number;
  phoneNumber: string;
  transactions: WalletTx[];
}

interface ActiveSession {
  sessionId: string;
  transactionId?: number;
  stationId: string;
  stationName?: string;
  connectorId: number;
  connectorLabel?: string;
  connectorType?: string;
  idTag?: string;
  driverPhone?: string;
  currentSocPercent: number;
  targetSocPercent: number;
  currentPowerKw: number;
  voltageV: number;
  currentA: number;
  kwhDelivered: number;
  meterStartWh?: number;
  meterStopWh?: number;
  temperatureC?: number;
  accruedCost: number;
  tariffPerKwh?: number;
  cardBalanceGhs?: number;
  elapsedSeconds: number;
  remainingMinutes?: number;
  preauthHoldAmount: number;
  targetKwh?: number;
  targetCostGhs?: number;
  isFleetSession?: boolean;
  isRealHardware?: boolean;
  status: string;
}

interface RegisteredVehicle {
  id: string;
  make: string;
  model: string;
  year: number;
  connectorType: 'CCS2' | 'Type2' | 'CHAdeMO' | 'GB/T';
  batteryCapacityKwh: number;
  licensePlate: string;
  vin?: string;
}

interface DriverSession {
  phoneNumber: string;
  paymentPhoneNumber?: string;
  displayName: string;
  accountType: AccountType;
  vehiclePlate: string;
  email?: string;
  avatarUrl?: string;
  ghanaCardId?: string;
  targetChargeLimit?: number;
  smsReceiptsEnabled?: boolean;
  customTariffPerKwh?: number;
  defaultPaymentMethod?: 'MTN_MOMO' | 'TELECEL_CASH' | 'MASTERCARD';
  registeredVehicles?: RegisteredVehicle[];
}

const SESSION_KEY = 'wilpower_web_session_v1';
const THEME_KEY = 'wilpower_theme_v2';
const LOGO_REVERSE = '/willpower/WillPower_Logo_Reverse_V3.svg';
const LOGO_PRIMARY = '/willpower/WillPower_Logo_Primary_V3.svg';
const HERO_PHOTO = '/willpower/Photo_Concept_Only.jpg';
const COMMISSIONING_IMAGE = '/ocpp-commissioning-guide.jpeg';

const defaultStation: Station = {
  id: 'st-01',
  stationId: 'CL-KSI-001',
  pileNumber: '19046744073709551615',
  name: 'Wilpower Station 1',
  imageUrl: '/stations/station-a.jpg?v=3',
  operator: 'Wilpower Charge Network',
  address: 'Opoku Bandoh Plaza, Asokwa Newroad, Eastern Bypass, Kumasi',
  latitude: 6.6697479,
  longitude: -1.5995679,
  distanceKm: 1.4,
  isOnline: true,
  ocppVersion: '1.6J',
  vendor: 'MaxPower',
  model: 'VCP160 Dual-Gun DC Fast Charger (160kW)',
  firmwareVersion: 'MP-VCP160-OCPP16J-v2.4.8',
  serialNumber: 'MP160-GH-KSI-2026001',
  networkMode: '2.Ethernet (4G/LAN)',
  rating: 5.0,
  amenities: ['Event Center', 'Parking Bay', 'Security', '24/7 Operation', 'Opoku Bandoh Plaza', 'OCPP 1.6J Live'],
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
    },
  ],
};

const defaultWallet: WalletState = {
  availableBalance: 0,
  heldBalance: 0,
  phoneNumber: '',
  transactions: [],
};

function formatGhs(amount: number): string {
  return `GH₵ ${Number(amount || 0).toFixed(2)}`;
}

function formatEta(minutes?: number | null): string {
  if (!minutes || minutes <= 0) return 'Calculating...';
  if (minutes < 60) return `~${minutes} min left`;
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `~${hrs}h ${mins}m left` : `~${hrs}h left`;
}

function formatDuration(seconds: number): string {
  const mins = Math.floor((seconds || 0) / 60);
  const secs = Math.floor((seconds || 0) % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function normalizePhone(input: string): string {
  const digits = input.replace(/[^\d+]/g, '');
  if (digits.startsWith('+233')) return digits;
  if (digits.startsWith('233')) return `+${digits}`;
  if (digits.startsWith('0')) return `+233${digits.slice(1)}`;
  if (digits.length === 9) return `+233${digits}`;
  return digits || '+233248901204';
}

function formatLocalPhone(phone: string): string {
  const normalized = normalizePhone(phone).replace('+233', '0');
  return normalized.replace(/(\d{3})(\d{3})(\d{4})/, '$1 $2 $3');
}

function loadSavedDriver(): DriverSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as DriverSession) : null;
  } catch {
    return null;
  }
}

function loadSavedTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    if (raw === 'night' || raw === 'mint' || raw === 'light') return raw;
  } catch {
    // Storage can be blocked in private contexts.
  }
  return 'light';
}

export interface WillPowerAppProps {
  user?: any;
  onSignOut?: () => void;
  onUpdateUser?: (updated: any) => void;
}

function normalizeDriverSession(raw: any): DriverSession {
  if (!raw) {
    return {
      phoneNumber: '',
      displayName: 'Wilpower Driver',
      accountType: 'personal',
      vehiclePlate: '',
    };
  }
  const rawPlate =
    raw.vehiclePlate ||
    raw.licensePlate ||
    raw.plate ||
    raw.registeredVehicles?.[0]?.licensePlate ||
    raw.registeredVehicles?.[0]?.plate ||
    '';
  const isMockPlate = /^(GX \d{4} - 24|GW 4821 - 24|GT-8842-26)$/.test(String(rawPlate).trim());
  const plate = isMockPlate ? '' : rawPlate;
  const rawName = raw.displayName || raw.name || 'Wilpower Driver';
  const name = /^Driver \d{4}$/.test(String(rawName).trim()) ? 'Wilpower Driver' : rawName;
  const accountType = (raw.accountType || 'personal') as AccountType;
  return {
    ...raw,
    phoneNumber: raw.phoneNumber || '',
    displayName: name,
    accountType: accountType,
    vehiclePlate: plate,
  };
}

export function WillPowerApp({ user, onSignOut, onUpdateUser }: WillPowerAppProps = {}) {
  const [driver, setDriver] = useState<DriverSession>(() => normalizeDriverSession(user || loadSavedDriver()));

  useEffect(() => {
    if (user) {
      setDriver(normalizeDriverSession(user));
    }
  }, [user]);
  const [theme, setTheme] = useState<ThemeMode>(() => loadSavedTheme());
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [view, setView] = useState<View>('discover');
  const [unreadSupportCount, setUnreadSupportCount] = useState(0);
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const [pendingQrScan, setPendingQrScan] = useState<ParsedChargerQr | null>(null);
  const [chargeSetupTarget, setChargeSetupTarget] = useState<ChargeSetupTarget | null>(null);
  const [chargeBusy, setChargeBusy] = useState(false);
  const [stopBusy, setStopBusy] = useState(false);
  const [legalPromptOpen, setLegalPromptOpen] = useState(() => !hasAcceptedLatestLegal());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Deep-link Scan-to-Charge handler: https://wilpowerevhub.com/?scan=CL-KSI-001&outlet=1
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rawSearch = window.location.search;
    if (!/[?&](?:scan|stationId)=/i.test(rawSearch)) {
      try {
        rawSearch = sessionStorage.getItem('wilpower_pending_scan') || '';
      } catch {
        rawSearch = '';
      }
    }
    if (!rawSearch) return;
    const parsed = parseChargerQrPayload(`${window.location.origin}/${rawSearch}`);
    if (parsed) {
      setPendingQrScan(parsed);
      setQrScannerOpen(true);
      try {
        sessionStorage.removeItem('wilpower_pending_scan');
      } catch {}
      if (/[?&](?:scan|stationId)=/i.test(window.location.search)) {
        const cleanUrl = `${window.location.pathname}${window.location.hash}`;
        window.history.replaceState({}, '', cleanUrl);
      }
    }
  }, []);

  useEffect(() => {
    const phone = driver?.phoneNumber;
    if (!phone) return;
    let active = true;
    const pollUnread = async () => {
      try {
        const res = await fetch(`/api/support/tickets?phoneNumber=${encodeURIComponent(phone)}`);
        if (!res.ok || !active) return;
        const data = await res.json();
        const list = Array.isArray(data?.tickets) ? data.tickets : [];
        setUnreadSupportCount(list.filter((t: any) => t.hasUnreadAdminReply).length);
      } catch {
        // ignore transient network errors
      }
    };
    void pollUnread();
    const id = window.setInterval(pollUnread, 30_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [driver?.phoneNumber]);
  const [operatorMode, setOperatorMode] = useState<'real' | 'simulator'>('real');
  const [stations, setStations] = useState<Station[]>([defaultStation]);
  const [selectedStationId, setSelectedStationId] = useState<string>(defaultStation.id);
  const [selectedConnectorId, setSelectedConnectorId] = useState<number>(1);
  const [search, setSearch] = useState('');
  const [connectorFilter, setConnectorFilter] = useState<'ALL' | 'CCS2' | 'GB/T'>('ALL');
  const [wallet, setWallet] = useState<WalletState>(defaultWallet);
  const ACTIVE_SESSION_CACHE_KEY = 'wilpower_active_session_v1';
  const [activeSession, setActiveSession] = useState<ActiveSession | null>(() => {
    try {
      const raw = localStorage.getItem('wilpower_active_session_v1');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const currentDriver = normalizeDriverSession(user || loadSavedDriver());
      if (
        !parsed ||
        !parsed.sessionId ||
        parsed.status !== 'Charging' ||
        !parsed.driverPhone ||
        !currentDriver.phoneNumber ||
        normalizePhone(parsed.driverPhone) !== normalizePhone(currentDriver.phoneNumber)
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  });
  const nullSessionMissesRef = useRef(0);
  const lastLiveSessionRef = useRef<ActiveSession | null>(activeSession);
  const [completedSessionReceipt, setCompletedSessionReceipt] = useState<{
    stationName: string;
    connectorLabel: string;
    finalSocPercent: number;
    kwhDelivered: number;
    totalCostGhs: number;
    walletLeftGhs: number;
    endedAt: string;
  } | null>(null);
  const [ocppLogs, setOcppLogs] = useState<any[]>([]);
  const [ocppStatus, setOcppStatus] = useState<any>(null);
  const [hmiTab, setHmiTab] = useState<'outletA' | 'outletB' | 'setup'>('outletA');
  const [configEditKey, setConfigEditKey] = useState<string>('HeartbeatInterval');
  const [configEditValue, setConfigEditValue] = useState<string>('60');
  const [backendOnline, setBackendOnline] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [navigationStation, setNavigationStation] = useState<Station | null>(null);

  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [authStep, setAuthStep] = useState<AuthStep>('entry');
  const [phoneInput, setPhoneInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [plateInput, setPlateInput] = useState('');
  const [accountType, setAccountType] = useState<AccountType>('personal');
  const [otpInput, setOtpInput] = useState('');
  const [demoOtp, setDemoOtp] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [topupOpen, setTopupOpen] = useState(false);
  const [topupAmount, setTopupAmount] = useState('50');
  const [topupChannel, setTopupChannel] = useState<MomoChannel>('MTN');
  const [topupPhone, setTopupPhone] = useState('');
  const [topupPin, setTopupPin] = useState('1234');
  const [topupReference, setTopupReference] = useState<string | null>(null);
  const [topupPrompt, setTopupPrompt] = useState<string | null>(null);
  const [topupBusy, setTopupBusy] = useState(false);

  const [profileOpen, setProfileOpen] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const [profilePaymentPhone, setProfilePaymentPhone] = useState('');
  const [profileCardId, setProfileCardId] = useState('');
  const [profileAvatar, setProfileAvatar] = useState<string | undefined>(undefined);
  const [profileTargetLimit, setProfileTargetLimit] = useState(85);
  const [profileSmsReceipts, setProfileSmsReceipts] = useState(true);
  const [profilePaymentMethod, setProfilePaymentMethod] = useState<'MTN_MOMO' | 'TELECEL_CASH' | 'MASTERCARD'>('MTN_MOMO');
  const [profileVehicles, setProfileVehicles] = useState<RegisteredVehicle[]>([]);
  const [newVehicleMake, setNewVehicleMake] = useState('');
  const [newVehicleModel, setNewVehicleModel] = useState('');
  const [newVehiclePlate, setNewVehiclePlate] = useState('');
  const [newVehicleConnector, setNewVehicleConnector] = useState<'CCS2' | 'GB/T' | 'Type2' | 'CHAdeMO'>('CCS2');
  const [newVehicleBattery, setNewVehicleBattery] = useState('75');
  const [showAddVehicle, setShowAddVehicle] = useState(false);

  const selectedStation = useMemo(
    () => stations.find((station) => station.id === selectedStationId || station.stationId === selectedStationId) || stations[0] || defaultStation,
    [stations, selectedStationId]
  );

  const selectedConnector = useMemo(
    () =>
      selectedStation?.connectors?.find((c) => c.connectorId === selectedConnectorId) ||
      selectedStation?.connectors?.[0] ||
      defaultStation.connectors[0],
    [selectedStation, selectedConnectorId]
  );

  const filteredStations = useMemo(() => {
    return stations.filter((station) => {
      const matchesText =
        !search.trim() ||
        station.name.toLowerCase().includes(search.toLowerCase()) ||
        station.address.toLowerCase().includes(search.toLowerCase()) ||
        station.stationId.toLowerCase().includes(search.toLowerCase());
      const matchesConnector =
        connectorFilter === 'ALL' ||
        station.connectors.some((connector) => connector.type === connectorFilter);
      return matchesText && matchesConnector;
    });
  }, [stations, search, connectorFilter]);

  function notify(message: string) {
    setToast(message);
  }

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    document.documentElement.setAttribute('data-wp-theme', theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Ignore storage failures.
    }
  }, [theme]);

  const refreshInFlightRef = useRef(false);
  const consecutiveFetchErrorsRef = useRef(0);

  async function refreshPlatform(phoneNumber = driver?.phoneNumber || '', force = false) {
    if (refreshInFlightRef.current && !force) return;
    refreshInFlightRef.current = true;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? window.setTimeout(() => controller.abort(), 8000) : null;
    try {
      const fetchOpts: RequestInit = controller
        ? { cache: 'no-store', signal: controller.signal }
        : { cache: 'no-store' };
      const [stationRes, walletRes, sessionRes] = await Promise.all([
        fetch(`/api/stations?phoneNumber=${encodeURIComponent(phoneNumber)}`, fetchOpts),
        fetch(`/api/wallet?phoneNumber=${encodeURIComponent(phoneNumber)}`, fetchOpts),
        fetch(`/api/session/active?phoneNumber=${encodeURIComponent(phoneNumber)}`, fetchOpts),
      ]);

      let ownerOutletStillCharging = false;
      let latestStationsList: Station[] = [];
      if (stationRes.ok) {
        const nextStations = await stationRes.json();
        if (Array.isArray(nextStations) && nextStations.length > 0) {
          latestStationsList = nextStations;
          setStations(nextStations);
          ownerOutletStillCharging = nextStations.some((st: Station) =>
            (st.connectors || []).some(
              (c) =>
                c.activeInfo?.isOwner === true &&
                (c.status === 'Charging' ||
                  c.status === 'Finishing' ||
                  c.status === 'SuspendedEV' ||
                  c.status === 'SuspendedEVSE')
            )
          );
        }
      }
      let latestWalletBalance = wallet?.availableBalance ?? 0;
      if (walletRes.ok) {
        const nextWallet = await walletRes.json();
        if (typeof nextWallet?.availableBalance === 'number') {
          latestWalletBalance = nextWallet.availableBalance;
          setWallet(nextWallet);
        }
      }
      if (sessionRes.ok) {
        const nextSession = await sessionRes.json();
        if (nextSession?.session) {
          nullSessionMissesRef.current = 0;
          lastLiveSessionRef.current = nextSession.session;
          setCompletedSessionReceipt(null);
          setActiveSession(nextSession.session);
          try {
            localStorage.setItem(ACTIVE_SESSION_CACHE_KEY, JSON.stringify(nextSession.session));
          } catch {}
        } else if (!ownerOutletStillCharging) {
          const prevLiveRef = lastLiveSessionRef.current;
          const prevStationOffline = Boolean(
            prevLiveRef &&
              latestStationsList.some(
                (st) =>
                  (st.stationId === prevLiveRef.stationId || st.id === prevLiveRef.stationId) &&
                  st.isOnline === false
              )
          );
          nullSessionMissesRef.current = prevStationOffline ? 3 : nullSessionMissesRef.current + 1;
          if (nullSessionMissesRef.current >= 3) {
            nullSessionMissesRef.current = 3;
            const prevLive = lastLiveSessionRef.current;
            if (prevLive) {
              setCompletedSessionReceipt({
                stationName:
                  prevLive.stationName ||
                  (prevLive.stationId === 'CL-KSI-002' ? 'Wilpower Station 2' : 'Wilpower Station 1'),
                connectorLabel: prevLive.connectorLabel || `Outlet ${prevLive.connectorId === 2 ? 'B' : 'A'}`,
                finalSocPercent: Math.round(prevLive.currentSocPercent || 0),
                kwhDelivered: Number((prevLive.kwhDelivered || 0).toFixed(2)),
                totalCostGhs: Number((prevLive.accruedCost || 0).toFixed(2)),
                walletLeftGhs: Number(latestWalletBalance.toFixed(2)),
                endedAt: new Date().toISOString(),
              });
              lastLiveSessionRef.current = null;
            }
            setActiveSession(null);
            try {
              localStorage.removeItem(ACTIVE_SESSION_CACHE_KEY);
            } catch {}
          }
        }
      }

      consecutiveFetchErrorsRef.current = 0;
      setBackendOnline(true);
    } catch {
      consecutiveFetchErrorsRef.current += 1;
      if (consecutiveFetchErrorsRef.current >= 2) {
        setBackendOnline(false);
      }
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      refreshInFlightRef.current = false;
    }
  }

  useEffect(() => {
    const phone = driver?.phoneNumber || '';
    refreshPlatform(phone, true);
    const interval = window.setInterval(() => refreshPlatform(phone), 3500);
    let es: EventSource | null = null;
    let sseDebounce: number | null = null;
    let sseReconnectTimer: number | null = null;
    let disposed = false;

    const connectSse = () => {
      if (disposed) return;
      if (es) {
        try {
          es.close();
        } catch {}
        es = null;
      }
      try {
        es = new EventSource(`/api/live/stream?phoneNumber=${encodeURIComponent(phone)}`);
        es.addEventListener('update', () => {
          if (sseDebounce !== null) return;
          sseDebounce = window.setTimeout(() => {
            sseDebounce = null;
            void refreshPlatform(phone);
          }, 150);
        });
        es.onerror = () => {
          if (disposed) return;
          if (es && es.readyState === EventSource.CLOSED && sseReconnectTimer === null) {
            sseReconnectTimer = window.setTimeout(() => {
              sseReconnectTimer = null;
              connectSse();
            }, 3000);
          }
        };
      } catch {
        // Fallback to 3.5s polling if EventSource is unavailable
      }
    };

    connectSse();

    // Immediately re-sync & restore live stream whenever the driver unlocks their phone or returns to the app
    const handleWakeup = () => {
      if (document.visibilityState === 'hidden') return;
      void refreshPlatform(phone, true);
      if (!es || es.readyState === EventSource.CLOSED) {
        connectSse();
      }
    };
    window.addEventListener('focus', handleWakeup);
    window.addEventListener('online', handleWakeup);
    document.addEventListener('visibilitychange', handleWakeup);

    return () => {
      disposed = true;
      window.clearInterval(interval);
      if (sseDebounce !== null) window.clearTimeout(sseDebounce);
      if (sseReconnectTimer !== null) window.clearTimeout(sseReconnectTimer);
      if (es) es.close();
      window.removeEventListener('focus', handleWakeup);
      window.removeEventListener('online', handleWakeup);
      document.removeEventListener('visibilitychange', handleWakeup);
    };
  }, [driver?.phoneNumber]);

  // Smooth 1-second live progress tick between server polls so kWh, GH₵ cost, SoC ring, and Time Left glide smoothly
  const lastAutoFocusedSessionIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      activeSession &&
      activeSession.status === 'Charging' &&
      driver?.phoneNumber &&
      activeSession.driverPhone &&
      normalizePhone(activeSession.driverPhone) === normalizePhone(driver.phoneNumber) &&
      lastAutoFocusedSessionIdRef.current !== activeSession.sessionId
    ) {
      lastAutoFocusedSessionIdRef.current = activeSession.sessionId;
      setView('charging');
    }
  }, [activeSession?.sessionId, activeSession?.status, activeSession?.driverPhone, driver?.phoneNumber]);

  useEffect(() => {
    if (!activeSession || activeSession.status !== 'Charging') return;
    const batteryKwh = Number(driver?.registeredVehicles?.[0]?.batteryCapacityKwh || 65);
    const tick = window.setInterval(() => {
      setActiveSession((prev) => {
        if (!prev || prev.status !== 'Charging') return prev;
        const rate = prev.tariffPerKwh || 5.0;
        let nextKwh = prev.kwhDelivered;
        let nextSoc = prev.currentSocPercent || 0;
        if (prev.currentPowerKw > 0.5) {
          const added = prev.currentPowerKw / 3600;
          const candidate = Number((prev.kwhDelivered + added).toFixed(3));
          nextKwh = prev.targetKwh && prev.targetKwh > 0 ? Math.min(prev.targetKwh, candidate) : candidate;
          if (nextSoc > 0 && nextSoc < 100) {
            nextSoc = Math.min(100, Number((nextSoc + (added / batteryKwh) * 100).toFixed(2)));
          }
        }
        const nextCost = Number((nextKwh * rate).toFixed(2));
        let nextRemaining = prev.remainingMinutes;
        if (prev.currentPowerKw > 0.5) {
          let batteryRemKwh = Infinity;
          if (nextSoc > 0) {
            batteryRemKwh = Math.max(0, ((100 - nextSoc) / 100) * batteryKwh);
          }
          let walletRemKwh = Infinity;
          if (!prev.isFleetSession && prev.preauthHoldAmount > 0) {
            walletRemKwh = Math.max(0, prev.preauthHoldAmount - nextCost) / rate;
          }
          const remKwh =
            prev.targetKwh && prev.targetKwh > 0
              ? Math.max(0, prev.targetKwh - nextKwh)
              : Math.min(batteryRemKwh, walletRemKwh);
          if (Number.isFinite(remKwh)) {
            nextRemaining = remKwh <= 0.05 ? 1 : Math.max(1, Math.round((remKwh / prev.currentPowerKw) * 60));
          }
        }
        return {
          ...prev,
          elapsedSeconds: prev.elapsedSeconds + 1,
          kwhDelivered: nextKwh,
          currentSocPercent: nextSoc,
          accruedCost: nextCost,
          remainingMinutes: nextRemaining,
        };
      });
    }, 1000);
    return () => window.clearInterval(tick);
  }, [activeSession?.sessionId, activeSession?.status, driver?.registeredVehicles]);

  useEffect(() => {
    if (!driver) return;
    hydrateDriverFromProfile(driver.phoneNumber);
  }, [driver?.phoneNumber]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const reference = url.searchParams.get('reference') || url.searchParams.get('trxref');
    if (!reference) return;

    let cancelled = false;
    setTopupBusy(true);
    setView('wallet');
    fetch(`/api/wallet/paystack-verify?reference=${encodeURIComponent(reference)}`)
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok || !data?.success) {
          notify(data?.error || 'Payment could not be verified yet.');
          return;
        }
        if (data.wallet) setWallet(data.wallet);
        if (data.extendedActiveSession && data.activeSession) {
          setActiveSession(data.activeSession);
          lastLiveSessionRef.current = data.activeSession;
          try {
            localStorage.setItem(ACTIVE_SESSION_CACHE_KEY, JSON.stringify(data.activeSession));
          } catch {}
          setView('charging');
          notify(
            `${formatGhs(Number(data.extendedAmountGhs || data.amount || 0))} added! Charging continues seamlessly.`
          );
        } else {
          notify(`${formatGhs(Number(data.amount || 0))} added to your wallet.`);
        }
      })
      .catch(() => {
        if (!cancelled) notify('Could not reach the server to verify your payment.');
      })
      .finally(() => {
        if (cancelled) return;
        setTopupBusy(false);
        url.searchParams.delete('reference');
        url.searchParams.delete('trxref');
        const nextQuery = url.searchParams.toString();
        window.history.replaceState({}, document.title, `${url.pathname === '/payments/paystack/callback' ? '/' : url.pathname}${nextQuery ? `?${nextQuery}` : ''}`);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  function saveDriver(nextDriver: DriverSession) {
    setDriver(nextDriver);
    onUpdateUser?.(nextDriver);
    setTopupPhone(formatLocalPhone(nextDriver.paymentPhoneNumber || nextDriver.phoneNumber));
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(nextDriver));
    } catch {
      // Storage may be unavailable in restricted contexts; in-memory state still works.
    }
  }

  function syncDraftFromDriver(source: DriverSession) {
    setProfileName(source.displayName || '');
    setProfileEmail(source.email || '');
    setProfilePaymentPhone(formatLocalPhone(source.paymentPhoneNumber || source.phoneNumber));
    setProfileCardId(source.ghanaCardId || '');
    setProfileAvatar(source.avatarUrl);
    setProfileTargetLimit(source.targetChargeLimit || 85);
    setProfileSmsReceipts(source.smsReceiptsEnabled !== false);
    setProfilePaymentMethod(source.defaultPaymentMethod || 'MTN_MOMO');
    setProfileVehicles(
      source.registeredVehicles && source.registeredVehicles.length > 0
        ? source.registeredVehicles
        : [
            {
              id: 'veh-default',
              make: 'BYD',
              model: 'Atto 3',
              year: 2025,
              connectorType: 'CCS2',
              batteryCapacityKwh: 60.5,
              licensePlate: source.vehiclePlate || 'No plate',
            },
          ]
    );
  }

  async function hydrateDriverFromProfile(phoneNumber: string) {
    try {
      const res = await fetch(`/api/user/profile?phoneNumber=${encodeURIComponent(phoneNumber)}`);
      if (!res.ok) return;
      const profile = await res.json();
      const firstVehicle = Array.isArray(profile.registeredVehicles) ? profile.registeredVehicles[0] : undefined;
      const incomingName =
        profile.displayName && !['EV Driver', 'Wilpower Driver'].includes(profile.displayName)
          ? profile.displayName
          : '';
      const existingName =
        driver?.displayName && !['EV Driver', 'Wilpower Driver'].includes(driver.displayName)
          ? driver.displayName
          : '';
      const incomingEmail =
        profile.email && profile.email !== 'driver@chargelink.com.gh' ? profile.email : '';
      saveDriver({
        phoneNumber: profile.phoneNumber || driver?.phoneNumber || phoneNumber,
        paymentPhoneNumber: profile.paymentPhoneNumber || driver?.paymentPhoneNumber || profile.phoneNumber || driver?.phoneNumber || phoneNumber,
        displayName: incomingName || existingName || nameInput.trim() || 'Driver',
        accountType: profile.accountType === 'fleet' ? 'fleet' : (driver?.accountType || accountType),
        vehiclePlate: firstVehicle?.licensePlate || driver?.vehiclePlate || plateInput.trim() || 'No plate',
        email: incomingEmail || driver?.email || '',
        avatarUrl: profile.avatarUrl || driver?.avatarUrl,
        ghanaCardId: profile.ghanaCardId || driver?.ghanaCardId,
        targetChargeLimit: profile.targetChargeLimit || driver?.targetChargeLimit || 85,
        customTariffPerKwh: profile.customTariffPerKwh ?? driver?.customTariffPerKwh,
        smsReceiptsEnabled: profile.smsReceiptsEnabled !== false,
        defaultPaymentMethod: profile.defaultPaymentMethod || driver?.defaultPaymentMethod || 'MTN_MOMO',
        registeredVehicles:
          Array.isArray(profile.registeredVehicles) && profile.registeredVehicles.length > 0
            ? profile.registeredVehicles
            : (driver?.registeredVehicles || []),
      });
    } catch {
      // Local session remains usable if profile endpoint is temporarily unreachable.
    }
  }

  function openProfileModal() {
    if (!driver) return;
    syncDraftFromDriver(driver);
    setProfileOpen(true);
    setMobileMenuOpen(false);
  }

  function handleAvatarSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) {
      notify('Please choose a photo (JPG, PNG, or WebP).');
      return;
    }
    if (file.size > 25_000_000) {
      notify('That image is too large (max 25 MB). Please choose a smaller photo.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        notify('Could not read that photo. Please try another image.');
        return;
      }

      // Automatically resize & center-crop any phone photo (e.g. 5-15 MB) into a crisp 320x320 JPEG (~25 KB)
      const img = new Image();
      img.onload = () => {
        try {
          const size = 320;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            setProfileAvatar(rawDataUrl.slice(0, 440_000));
            return;
          }
          const minSide = Math.min(img.width, img.height);
          const sx = Math.max(0, (img.width - minSide) / 2);
          const sy = Math.max(0, (img.height - minSide) / 2);
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          const compressed = canvas.toDataURL('image/jpeg', 0.84);
          setProfileAvatar(compressed);
          notify('Profile photo selected. Tap Save Driver Profile to save.');
        } catch {
          if (rawDataUrl.length <= 440_000) {
            setProfileAvatar(rawDataUrl);
            notify('Profile photo selected. Tap Save Driver Profile to save.');
          } else {
            notify('Could not process that photo format. Please try a JPG or PNG image.');
          }
        }
      };
      img.onerror = () => {
        notify('Could not open that photo. Please choose a JPG or PNG image.');
      };
      img.src = rawDataUrl;
    };
    reader.onerror = () => {
      notify('Could not read the selected file. Please try again.');
    };
    reader.readAsDataURL(file);
  }

  function addDraftVehicle() {
    if (!newVehicleMake.trim() || !newVehicleModel.trim() || !newVehiclePlate.trim()) {
      notify('Enter vehicle make, model, and Ghana registration plate.');
      return;
    }
    const nextVehicle: RegisteredVehicle = {
      id: `veh-${Date.now()}`,
      make: newVehicleMake.trim(),
      model: newVehicleModel.trim(),
      year: 2026,
      connectorType: newVehicleConnector,
      batteryCapacityKwh: Math.max(20, Math.min(250, Number(newVehicleBattery) || 75)),
      licensePlate: newVehiclePlate.trim().toUpperCase(),
    };
    setProfileVehicles((current) => [...current, nextVehicle]);
    setNewVehicleMake('');
    setNewVehicleModel('');
    setNewVehiclePlate('');
    setShowAddVehicle(false);
  }

  function removeDraftVehicle(id: string) {
    setProfileVehicles((current) => current.filter((vehicle) => vehicle.id !== id));
  }

  async function saveProfileChanges(e: React.FormEvent) {
    e.preventDefault();
    if (!driver) return;
    setProfileBusy(true);
    const cleanedVehicles = profileVehicles.length > 0 ? profileVehicles : [
      {
        id: 'veh-default',
        make: 'BYD',
        model: 'Atto 3',
        year: 2025,
        connectorType: 'CCS2' as const,
        batteryCapacityKwh: 60.5,
        licensePlate: driver.vehiclePlate || 'No plate',
      },
    ];
    const cleanedPaymentPhone = profilePaymentPhone.trim()
      ? normalizePhone(profilePaymentPhone)
      : driver.phoneNumber;
    const nextDriver: DriverSession = {
      ...driver,
      displayName: profileName.trim() || driver.displayName,
      email: profileEmail.trim(),
      paymentPhoneNumber: cleanedPaymentPhone,
      avatarUrl: profileAvatar,
      ghanaCardId: profileCardId.trim(),
      targetChargeLimit: profileTargetLimit,
      smsReceiptsEnabled: profileSmsReceipts,
      defaultPaymentMethod: profilePaymentMethod,
      registeredVehicles: cleanedVehicles,
      vehiclePlate: cleanedVehicles[0]?.licensePlate || driver.vehiclePlate,
    };

    try {
      const res = await fetch('/api/user/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumber: driver.phoneNumber,
          paymentPhoneNumber: nextDriver.paymentPhoneNumber,
          displayName: nextDriver.displayName,
          email: nextDriver.email,
          avatarUrl: nextDriver.avatarUrl || '',
          ghanaCardId: nextDriver.ghanaCardId,
          targetChargeLimit: nextDriver.targetChargeLimit,
          smsReceiptsEnabled: nextDriver.smsReceiptsEnabled,
          defaultPaymentMethod: nextDriver.defaultPaymentMethod,
          registeredVehicles: nextDriver.registeredVehicles,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify(data.error || 'Profile saved on this device; server sync will retry.');
      } else {
        notify('Driver profile and vehicle preferences updated.');
      }
    } catch {
      notify('Profile saved on this device; server sync will retry.');
    } finally {
      saveDriver(nextDriver);
      setProfileBusy(false);
      setProfileOpen(false);
    }
  }

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    const normalized = normalizePhone(phoneInput);

    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber: normalized }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAuthError(data.error || data.message || 'Could not send verification SMS. Please check your number and retry.');
        return;
      }
      setDemoOtp(null);
      setOtpInput('');
      setAuthStep('otp');
      notify(`Verification SMS sent to ${formatLocalPhone(normalized)}`);
    } catch {
      setAuthError('Unable to reach verification server. Please check your connection and try again.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    const normalized = normalizePhone(phoneInput);

    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumber: normalized,
          code: otpInput.trim(),
          metadata: {
            displayName: authMode === 'register' ? nameInput.trim() || undefined : undefined,
            vehiclePlate: authMode === 'register' ? plateInput.trim() || undefined : undefined,
            accountType: accountType === 'fleet' ? 'fleet' : 'personal',
          },
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAuthError(data.error || 'Invalid verification code. Please check your SMS and try again.');
        return;
      }

      saveDriver({
        phoneNumber: normalized,
        displayName: data.user?.displayName || nameInput.trim() || 'Wilpower Driver',
        accountType,
        vehiclePlate: data.user?.registeredVehicles?.[0]?.licensePlate || plateInput.trim() || 'No plate',
        email: data.user?.email || '',
        avatarUrl: data.user?.avatarUrl,
        ghanaCardId: data.user?.ghanaCardId,
        targetChargeLimit: data.user?.targetChargeLimit || 85,
        smsReceiptsEnabled: data.user?.smsReceiptsEnabled !== false,
        defaultPaymentMethod: data.user?.defaultPaymentMethod || 'MTN_MOMO',
        registeredVehicles: data.user?.registeredVehicles || [],
      });
      await refreshPlatform(normalized);
      notify('Signed in.');
    } catch {
      setAuthError('Verification failed. Please check your connection and try again.');
    } finally {
      setAuthLoading(false);
    }
  }

  function handleSignOut() {
    localStorage.removeItem(SESSION_KEY);
    try { localStorage.removeItem(ACTIVE_SESSION_CACHE_KEY); } catch {}
    setActiveSession(null);
    setDriver(null);
    setAuthStep('entry');
    setOtpInput('');
    setView('home');
  }

  function openChargeSetup(station: Station, connectorIdOverride?: number) {
    const startable = new Set(['Available', 'Preparing', 'Reserved']);
    const targetConnId = connectorIdOverride || selectedConnectorId || 1;
    const connector =
      station.connectors.find((item) => item.connectorId === targetConnId) ||
      station.connectors.find((item) => startable.has(item.status)) ||
      station.connectors[0];

    if (!station.isOnline || !connector || !startable.has(connector.status)) {
      notify(`${station.name} (${connector?.label || `Outlet ${targetConnId}`}) is currently ${connector?.status || 'Offline'}.`);
      return;
    }

    setSelectedStationId(station.id);
    setSelectedConnectorId(connector.connectorId);
    void startCharging(station, connector.connectorId);
  }

  async function startCharging(
    station: Station,
    connectorIdOverride?: number,
    targetKwh?: number,
    targetCostGhs?: number
  ) {
    const startable = new Set(['Available', 'Preparing', 'Reserved']);
    const targetConnId = connectorIdOverride || selectedConnectorId || 1;
    const connector =
      station.connectors.find((item) => item.connectorId === targetConnId) ||
      station.connectors.find((item) => startable.has(item.status)) ||
      station.connectors[0];

    if (!station.isOnline || !connector || !startable.has(connector.status)) {
      notify(`${station.name} (${connector?.label || `Outlet ${targetConnId}`}) is currently ${connector?.status || 'Offline'}.`);
      return;
    }

    setChargeBusy(true);
    try {
      const res = await fetch('/api/ocpp/remote-start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stationId: station.stationId,
          connectorId: connector.connectorId,
          phoneNumber: driver?.phoneNumber || wallet.phoneNumber,
          targetKwh: targetKwh && targetKwh > 0 ? targetKwh : undefined,
          preauthHoldAmount: targetCostGhs && targetCostGhs > 0 ? targetCostGhs : undefined,
          isFleet: driver?.accountType === 'fleet',
          idTag: driver?.vehiclePlate || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.message || data.error || 'Unable to start charging session.');
        if (data.wallet) setWallet(data.wallet);
        if (res.status === 402) {
          const needed = Number(data.shortfall || data.required || 25);
          setTopupAmount(String(Math.max(5, Math.ceil(needed))));
          try {
            sessionStorage.setItem(
              'wilpower_pending_charge',
              JSON.stringify({
                stationId: station.stationId,
                connectorId: connector.connectorId,
                targetKwh: targetKwh && targetKwh > 0 ? targetKwh : undefined,
                targetCostGhs: targetCostGhs && targetCostGhs > 0 ? targetCostGhs : undefined,
                createdAt: Date.now(),
              })
            );
          } catch {}
          setChargeSetupTarget(null);
          setTopupOpen(true);
        }
        return;
      }
      try {
        sessionStorage.removeItem('wilpower_pending_charge');
      } catch {}
      setChargeSetupTarget(null);
      setActiveSession(data.session);
      if (data.wallet) setWallet(data.wallet);
      setView('charging');
      refreshPlatform();
      notify(
        data.message ||
          `Charging started on ${connector.label || `Outlet ${connector.connectorId}`}.`
      );
    } catch {
      notify('Could not reach the charging station right now.');
    } finally {
      setChargeBusy(false);
    }
  }

  // Auto-start pending charging session immediately after driver completes top-up
  useEffect(() => {
    if (activeSession || wallet.availableBalance < 2.5 || !stations.length) return;
    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem('wilpower_pending_charge');
    } catch {
      return;
    }
    if (!raw) return;
    try {
      const pending = JSON.parse(raw) as {
        stationId: string;
        connectorId: number;
        targetKwh?: number;
        targetCostGhs?: number;
        createdAt: number;
      };
      if (!pending?.stationId || Date.now() - (pending.createdAt || 0) > 15 * 60 * 1000) {
        sessionStorage.removeItem('wilpower_pending_charge');
        return;
      }
      const needed = pending.targetCostGhs || 5;
      if (wallet.availableBalance < needed) return;
      const targetStation = stations.find(
        (s) => s.stationId === pending.stationId || s.id === pending.stationId
      );
      if (targetStation && !targetStation.isOnline) {
        sessionStorage.removeItem('wilpower_pending_charge');
        notify(`Top-up added to your wallet. ${targetStation.name} is currently offline.`);
      } else if (targetStation && targetStation.isOnline) {
        sessionStorage.removeItem('wilpower_pending_charge');
        setView('charging');
        void startCharging(targetStation, pending.connectorId, pending.targetKwh, pending.targetCostGhs);
      }
    } catch {
      try {
        sessionStorage.removeItem('wilpower_pending_charge');
      } catch {}
    }
  }, [wallet.availableBalance, stations, activeSession]);

  async function stopCharging(stationIdOverride?: string, connectorIdOverride?: number) {
    setStopBusy(true);
    try {
      const res = await fetch('/api/ocpp/remote-stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: !stationIdOverride ? activeSession?.sessionId : undefined,
          phoneNumber: driver?.phoneNumber || wallet.phoneNumber,
          stationId: stationIdOverride || activeSession?.stationId,
          connectorId: connectorIdOverride || activeSession?.connectorId,
          reason: 'Remote',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'No active session to stop.');
        return;
      }
      const completed = data.completedSession || activeSession || lastLiveSessionRef.current;
      if (completed) {
        setCompletedSessionReceipt({
          stationName:
            completed.stationName ||
            (completed.stationId === 'CL-KSI-002' ? 'Wilpower Station 2' : 'Wilpower Station 1'),
          connectorLabel: completed.connectorLabel || `Outlet ${completed.connectorId === 2 ? 'B' : 'A'}`,
          finalSocPercent: Math.round(completed.currentSocPercent || 0),
          kwhDelivered: Number((completed.kwhDelivered || 0).toFixed(2)),
          totalCostGhs: Number((data.actualCost ?? completed.accruedCost ?? 0).toFixed(2)),
          walletLeftGhs: Number((data.wallet?.availableBalance ?? wallet.availableBalance ?? 0).toFixed(2)),
          endedAt: new Date().toISOString(),
        });
      }
      lastLiveSessionRef.current = null;
      setActiveSession(null);
      try {
        localStorage.removeItem(ACTIVE_SESSION_CACHE_KEY);
      } catch {}
      if (data.wallet) setWallet(data.wallet);
      refreshPlatform();
      notify(data.message || 'Charging stopped. Unused balance returned to your wallet.');
    } catch {
      notify('Unable to stop session right now.');
    } finally {
      setStopBusy(false);
    }
  }

  async function reserveOutlet(station: Station, connectorId: number) {
    try {
      const res = await fetch('/api/ocpp/reserve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stationId: station.stationId,
          connectorId,
          idTag: driver?.vehiclePlate || 'VID-GH-8842-A',
          durationMinutes: 30,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        notify(`Reservation response: ${data.status || data.error || 'Rejected'}`);
        return;
      }
      await refreshPlatform();
      notify(`Reserved Outlet ${connectorId === 1 ? 'A (GB/T)' : 'B (GB/T)'} for 30 minutes (Reservation #${data.reservationId}).`);
    } catch {
      notify('Could not dispatch OCPP 1.6J ReserveNow command.');
    }
  }

  async function cancelOutletReservation(station: Station, reservationId?: number) {
    if (!reservationId) return;
    try {
      const res = await fetch('/api/ocpp/cancel-reservation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stationId: station.stationId,
          reservationId,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        await refreshPlatform();
        notify(`Reservation #${reservationId} cancelled. Outlet returned to Available.`);
      }
    } catch {
      notify('Could not cancel reservation.');
    }
  }

  async function unlockOutletConnector(stationId: string, connectorId: number) {
    try {
      const res = await fetch('/api/ocpp/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationId, connectorId }),
      });
      const data = await res.json();
      if (res.ok) {
        await refreshPlatform();
        notify(`Cable unlocked on Outlet ${connectorId === 1 ? 'A' : 'B'}.`);
      }
    } catch {
      notify('Could not unlock cable. Please try again.');
    }
  }

  async function sendHmiFrame(action: string, payload: Record<string, any>) {
    try {
      const res = await fetch('/api/ocpp/frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chargeBoxId: selectedStation?.stationId || 'CL-KSI-001',
          action,
          payload,
        }),
      });
      const data = await res.json();
      await refreshPlatform();
      if (res.ok) {
        notify(`MaxPower VCP160 -> CSMS [2, "${action}"] acknowledged.`);
      } else {
        notify(data.error || 'Frame rejected.');
      }
    } catch {
      notify('Could not dispatch OCPP 1.6J frame.');
    }
  }

  async function sendCsmsCommand(action: string, payload: Record<string, any>) {
    try {
      const res = await fetch('/api/ocpp/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chargeBoxId: selectedStation?.stationId || 'CL-KSI-001',
          action,
          payload,
        }),
      });
      const data = await res.json();
      await refreshPlatform();
      if (res.ok) {
        notify(`CSMS -> VCP160 [${action}]: ${data?.responsePayload?.status || 'Accepted'}`);
      } else {
        notify(data.error || 'Command failed.');
      }
    } catch {
      notify('Could not dispatch Central System command.');
    }
  }

  async function saveOcppConfigKey(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch('/api/ocpp/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chargeBoxId: selectedStation?.stationId || 'CL-KSI-001',
          key: configEditKey,
          value: configEditValue,
        }),
      });
      const data = await res.json();
      await refreshPlatform();
      notify(`ChangeConfiguration(${configEditKey} = ${configEditValue}) -> ${data.status || 'Accepted'}`);
    } catch {
      notify('Could not update OCPP 1.6 configuration key.');
    }
  }

  async function initiateTopup(e: React.FormEvent) {
    e.preventDefault();
    const amount = parseFloat(topupAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      notify('Enter a valid Ghana Cedi top-up amount.');
      return;
    }
    setTopupBusy(true);
    const accountPhone = normalizePhone(driver?.phoneNumber || wallet.phoneNumber);
    const paymentPhone = normalizePhone(topupPhone || driver?.paymentPhoneNumber || accountPhone);

    try {
      const paystackRes = await fetch('/api/wallet/paystack-initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount,
          phone: paymentPhone,
          paymentPhone,
          accountPhone,
          email: driver?.email,
          displayName: driver?.displayName,
          channels: topupChannel === 'CARD' ? ['card'] : ['mobile_money', 'card'],
        }),
      });
      const paystackData = await paystackRes.json();
      const authUrl = paystackData?.authorization_url || paystackData?.authorizationUrl;

      if (paystackRes.ok && authUrl) {
        notify('Opening secure payment prompt...');
        window.location.assign(authUrl);
        return;
      }

      notify(paystackData?.error || 'Could not start payment checkout.');
    } catch {
      notify('Could not reach payment server. Check your internet connection and try again.');
    } finally {
      setTopupBusy(false);
    }
  }

  async function confirmTopup() {
    const amount = parseFloat(topupAmount);
    const phone = normalizePhone(topupPhone || driver?.phoneNumber || wallet.phoneNumber);
    setTopupBusy(true);

    try {
      const res = await fetch('/api/wallet/momo-confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactionId: topupReference,
          amount,
          provider: topupChannel,
          phone,
          pin: topupPin,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        notify(data.error || 'Payment confirmation failed.');
        return;
      }
      if (data.wallet) setWallet(data.wallet);
      setTopupOpen(false);
      setTopupReference(null);
      setTopupPrompt(null);
      notify(`${formatGhs(amount)} credited to your Wilpower wallet.`);
    } catch {
      setWallet((current) => ({
        ...current,
        availableBalance: Number((current.availableBalance + amount).toFixed(2)),
      }));
      setTopupOpen(false);
      setTopupReference(null);
      setTopupPrompt(null);
      notify(`${formatGhs(amount)} credited in local mode.`);
    } finally {
      setTopupBusy(false);
    }
  }

  function openStationDirections(station: Station) {
    setNavigationStation(station);
    notify(`Calculating live route to ${station.name}.`);
  }

  if (!driver) {
    return (
      <div className="wp-auth">
        <aside className="wp-auth-aside">
          <div className="wp-auth-brand">
            <img src={LOGO_REVERSE} alt="Wilpower" />
          </div>
          <div className="wp-auth-aside-copy">
            <h1>Fast EV charging in Kumasi.</h1>
            <p>
              Find an open charger, top up your wallet, and pay only for the energy you use.
            </p>
          </div>
          <div className="wp-auth-aside-foot">
            <span className="wp-status-dot" />
            <span>Kumasi · Wilpower Charging Hub</span>
          </div>
        </aside>

        <main className="wp-auth-panel">
          {authStep === 'entry' ? (
            <form className="wp-auth-form" onSubmit={handleRequestOtp}>
              <div className="wp-auth-mobile-brand">
                <img src={theme === 'night' ? LOGO_REVERSE : LOGO_PRIMARY} alt="Wilpower" />
              </div>

              <div className="wp-auth-heading">
                <h2>{authMode === 'signin' ? 'Sign in to Wilpower' : 'Create your driver pass'}</h2>
                <p>Use your Ghana mobile number to receive a six-digit SMS verification code.</p>
              </div>

              <div className="wp-auth-switch" role="tablist" aria-label="Authentication mode">
                <button
                  type="button"
                  className={authMode === 'signin' ? 'is-active' : ''}
                  onClick={() => setAuthMode('signin')}
                >
                  Existing Driver
                </button>
                <button
                  type="button"
                  className={authMode === 'register' ? 'is-active' : ''}
                  onClick={() => setAuthMode('register')}
                >
                  New Enrollment
                </button>
              </div>

              {authMode === 'register' && (
                <>
                  <label className="wp-field">
                    <span>Full Name</span>
                    <input
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      placeholder="Enter your full name"
                      required
                    />
                  </label>

                  <div className="wp-field">
                    <span>Account Profile</span>
                    <div className="wp-choice-grid">
                      {[
                        { id: 'personal', label: 'Personal EV', desc: 'MoMo & card wallet', icon: User },
                        { id: 'fleet', label: 'Fleet Pass', desc: 'Corporate VIN billing', icon: Building2 },
                        { id: 'operator', label: 'Site Host', desc: 'Station management', icon: Gauge },
                      ].map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            type="button"
                            key={item.id}
                            className={`wp-choice ${accountType === item.id ? 'is-selected' : ''}`}
                            onClick={() => setAccountType(item.id as AccountType)}
                          >
                            <Icon size={16} />
                            <strong>{item.label}</strong>
                            <small>{item.desc}</small>
                            {accountType === item.id && <Check size={14} />}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <label className="wp-field">
                    <span>Primary Vehicle Plate</span>
                    <input
                      value={plateInput}
                      onChange={(e) => setPlateInput(e.target.value.toUpperCase())}
                      placeholder="e.g. GW 1234-25"
                    />
                  </label>
                </>
              )}

              <label className="wp-field">
                <span>Ghana Mobile Number</span>
                <div className="wp-input-wrap">
                  <span className="wp-country">GH <small>+233</small></span>
                  <Phone size={16} />
                  <input
                    type="tel"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="024xxxxxx"
                    required
                  />
                </div>
              </label>

              {authError && <div className="wp-alert wp-alert-error">{authError}</div>}

              <button className="wp-primary-button" type="submit" disabled={authLoading}>
                <span>{authLoading ? 'Dispatching SMS...' : 'Send Verification Code'}</span>
                <ChevronRight size={17} />
              </button>
</form>
          ) : (
            <form className="wp-auth-form wp-otp-form" onSubmit={handleVerifyOtp}>
              <button type="button" className="wp-back-button" onClick={() => setAuthStep('entry')}>
                <ChevronLeft size={16} />
                <span>Change number</span>
              </button>

              <div className="wp-otp-icon">
                <KeyRound size={22} />
              </div>

              <div className="wp-auth-heading">
                <h2>Enter 6-digit code</h2>
                <p>Sent via SMS to <strong>{normalizePhone(phoneInput)}</strong></p>
              </div>

              {demoOtp && (
                <div className="wp-demo-code">
                  <span>Sandbox OTP: <strong>{demoOtp}</strong></span>
                  <button type="button" onClick={() => setOtpInput(demoOtp)}>Auto-fill</button>
                </div>
              )}

              <label className="wp-field">
                <span>Verification Code</span>
                <input
                  className="wp-otp-input"
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  inputMode="numeric"
                  maxLength={6}
                  required
                />
              </label>

              {authError && <div className="wp-alert wp-alert-error">{authError}</div>}

              <button className="wp-primary-button" type="submit" disabled={authLoading || otpInput.length < 4}>
                <span>{authLoading ? 'Verifying...' : 'Unlock Wilpower'}</span>
                <ArrowUpRight size={17} />
              </button>
            </form>
          )}
        </main>
      </div>
    );
  }

  const navItems: Array<{ id: View; label: string; icon: React.ComponentType<{ size?: number }> }> = [
    { id: 'discover', label: 'Map', icon: MapPin },
    { id: 'charging', label: 'Charging', icon: BatteryCharging },
    { id: 'wallet', label: 'Wallet', icon: Wallet },
    { id: 'home', label: 'Overview', icon: LayoutGrid },
  ];

  const themeOptions: Array<{ id: ThemeMode; label: string; detail: string; icon: React.ComponentType<{ size?: number }> }> = [
    { id: 'night', label: 'Night Drive', detail: 'Deep forest editorial', icon: Moon },
    { id: 'mint', label: 'Mint Daylight', detail: 'Soft sage showroom', icon: Sparkles },
    { id: 'light', label: 'Paper Light', detail: 'Bright client review', icon: Sun },
  ];
  const currentTheme = themeOptions.find((option) => option.id === theme) || themeOptions[0];
  const CurrentThemeIcon = currentTheme.icon;

  const hmiConnector = selectedStation?.connectors?.find((c) => c.connectorId === (hmiTab === 'outletB' ? 2 : 1)) || selectedStation?.connectors?.[0] || defaultStation.connectors[0];
  const isHmiOutletCharging = Boolean(activeSession && activeSession.connectorId === hmiConnector?.connectorId);
  const activeChargeBoxId = selectedStation?.stationId || 'CL-KSI-001';
  const realHardware = ocppStatus?.realHardwareByBox?.[activeChargeBoxId] ?? ocppStatus?.realHardware;
  const isRealConnected = Boolean(realHardware?.hasRealConnection);
  const activeHost = typeof window !== 'undefined' ? window.location.host : 'localhost:5173';
  const wsPrimaryUrl =
    ocppStatus?.websocketEndpoints?.byStation?.[activeChargeBoxId] ||
    (typeof window !== 'undefined'
      ? `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ocpp/1.6/${activeChargeBoxId}`
      : `ws://localhost:5173/ocpp/1.6/${activeChargeBoxId}`);

  const isActiveSessionOwner = Boolean(
    activeSession &&
      driver?.phoneNumber &&
      activeSession.driverPhone &&
      normalizePhone(activeSession.driverPhone) === normalizePhone(driver.phoneNumber)
  );

  const activeSessionStationObj = activeSession
    ? stations.find((s) => s.stationId === activeSession.stationId || s.id === activeSession.stationId)
    : null;
  const isActiveSessionStationOnline = activeSessionStationObj ? activeSessionStationObj.isOnline !== false : true;

  const liveWalletBalance = activeSession
    ? Math.max(
        0,
        Number(
          (
            (wallet?.availableBalance || 0) +
            (wallet?.heldBalance || 0) -
            (activeSession.accruedCost || 0)
          ).toFixed(2)
        )
      )
    : wallet?.availableBalance ?? 0;

  const deployedWsUrl = typeof window !== 'undefined'
    ? `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ocpp/1.6/${activeChargeBoxId}`
    : wsPrimaryUrl;

  return (
    <div className="wp-app">
      <aside className={`wp-sidebar ${mobileMenuOpen ? 'is-open' : ''}`}>
        <div className="wp-sidebar-top">
          <div className="wp-sidebar-brand">
            <img src={theme === 'night' ? LOGO_REVERSE : LOGO_PRIMARY} alt="Wilpower" />
          </div>
          <button type="button" className="wp-mobile-close" onClick={() => setMobileMenuOpen(false)}>
            <X size={18} />
          </button>
        </div>

        <nav className="wp-nav">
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
                <span>{item.label}</span>
                {item.id === 'charging' && activeSession && <em className="wp-nav-dot" />}
                {item.id === 'support' && unreadSupportCount > 0 && <em className="wp-nav-dot" />}
              </button>
            );
          })}
        </nav>

        <div className="wp-sidebar-bottom">
          <div className="wp-side-message">
            <p>Wilpower Kumasi · Opoku Bandoh Plaza</p>
          </div>

          <div className="wp-user-card">
            <button type="button" className="wp-user-card-main" onClick={openProfileModal} title="Edit driver profile">
              {driver?.avatarUrl ? (
                <img className="wp-avatar wp-avatar-image" src={driver.avatarUrl} alt={driver?.displayName || 'Driver'} />
              ) : (
                <div className="wp-avatar">{((driver?.displayName || 'DR').slice(0, 2)).toUpperCase()}</div>
              )}
              <span>
                <strong>{driver?.displayName && !/^Driver \d{4}$/.test(driver.displayName) ? driver.displayName : 'Wilpower Driver'}</strong>
                <small>{driver?.accountType === 'fleet' ? 'Fleet Driver' : 'Personal Driver'} · {driver?.vehiclePlate || 'EV Pass'}</small>
              </span>
            </button>
            <button type="button" onClick={openProfileModal} title="Driver settings">
              <SlidersHorizontal size={16} />
            </button>
            <button type="button" onClick={handleSignOut} title="Sign out">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <div className="wp-content">
        <header className="wp-topbar">
          <button type="button" className="wp-mobile-menu" onClick={() => setMobileMenuOpen(true)}>
            <Menu size={19} />
          </button>

          <div className="wp-breadcrumb">
            <span>Wilpower</span>
            <i>/</i>
            <strong>{view === 'support' ? 'Help & Support' : navItems.find((item) => item.id === view)?.label}</strong>
          </div>

          <div className="wp-topbar-actions">
            <div className="wp-location">
              <MapPin size={13} />
              <span>Kumasi · Wilpower Hub</span>
            </div>
            <div className="wp-status-badge">
              {backendOnline ? 'ONLINE' : 'OFFLINE'}
            </div>
            <div className="wp-theme-control">
              <button
                type="button"
                className="wp-theme-trigger"
                onClick={() => setThemeMenuOpen((open) => !open)}
                aria-expanded={themeMenuOpen}
                aria-label="Change visual theme"
              >
                <CurrentThemeIcon size={15} />
                <span>{currentTheme.label}</span>
                <ChevronDown size={14} />
              </button>
              {themeMenuOpen && (
                <div className="wp-theme-menu" role="menu" aria-label="Theme options">
                  {themeOptions.map((option) => {
                    const OptionIcon = option.icon;
                    return (
                      <button
                        type="button"
                        key={option.id}
                        role="menuitem"
                        className={theme === option.id ? 'is-active' : ''}
                        onClick={() => {
                          setTheme(option.id);
                          setThemeMenuOpen(false);
                        }}
                      >
                        <OptionIcon size={15} />
                        <span>
                          <strong>{option.label}</strong>
                          <small>{option.detail}</small>
                        </span>
                        {theme === option.id && <Check size={14} />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <button
              type="button"
              className="wp-icon-button wp-scan-topbar-btn"
              onClick={() => {
                setPendingQrScan(null);
                setQrScannerOpen(true);
              }}
              title="Scan charger QR code"
              aria-label="Scan charger QR code"
            >
              <QrCode size={15} />
            </button>
            <button
              type="button"
              className="wp-icon-button"
              style={{ position: 'relative' }}
              onClick={openProfileModal}
              title="Driver profile, settings & support"
            >
              <User size={15} />
              {unreadSupportCount > 0 && (
                <em
                  className="wp-nav-dot"
                  style={{ position: 'absolute', top: 5, right: 5, width: 7, height: 7 }}
                />
              )}
            </button>
            <button type="button" className="wp-icon-button" onClick={() => refreshPlatform()} title="Refresh">
              <RefreshCw size={15} />
            </button>
          </div>
        </header>

        <main className="wp-main">
          {view === 'home' && (() => {
            const totalReady = stations.reduce(
              (sum, st) =>
                sum +
                (st.isOnline
                  ? st.connectors.filter((c) => c.status === 'Available' || c.status === 'Preparing' || c.status === 'Reserved').length
                  : 0),
              0
            );
            const activeSoc = Math.round(activeSession?.currentSocPercent || 0);
            const walletPct = activeSession
              ? Math.max(10, Math.min(100, activeSoc || Math.round((liveWalletBalance / Math.max(1, activeSession.preauthHoldAmount || liveWalletBalance)) * 100)))
              : Math.max(18, Math.min(100, Math.round((liveWalletBalance / 200) * 100)));
            return (
              <section className="wp-page wp-studio-home">
                <div className="wp-studio-header">
                  <button type="button" className="wp-studio-user" onClick={openProfileModal}>
                    {driver?.avatarUrl ? (
                      <img src={driver.avatarUrl} alt={driver.displayName || 'Driver'} className="wp-studio-avatar" />
                    ) : (
                      <span className="wp-studio-avatar wp-studio-avatar-fallback">
                        {(driver?.displayName || 'WD').slice(0, 2).toUpperCase()}
                      </span>
                    )}
                    <strong>{driver?.displayName && !/^Driver \d{4}$/.test(driver.displayName) ? driver.displayName : 'Wilpower Driver'}</strong>
                  </button>
                  <button
                    type="button"
                    className="wp-studio-menu-btn"
                    onClick={openProfileModal}
                    aria-label="Account and settings"
                  >
                    <SlidersHorizontal size={18} />
                  </button>
                </div>

                <h1 className="wp-studio-title">
                  Effortless EV<br />Charging
                </h1>

                <div className="wp-studio-car-stage">
                  <img
                    src="/willpower/ev-side-white.jpg"
                    alt="Electric vehicle"
                    className="wp-studio-car-side"
                  />
                </div>

                <div className="wp-studio-bento">
                  <button
                    type="button"
                    className="wp-studio-card wp-studio-card-dark"
                    onClick={() => (activeSession ? setView('charging') : setTopupOpen(true))}
                  >
                    <div className="wp-studio-card-head">
                      <Wallet size={15} />
                      <span>{activeSession ? 'Battery & Spent' : 'Wallet'}</span>
                    </div>
                    <div className="wp-studio-meter-track">
                      <div className="wp-studio-meter-fill" style={{ width: `${walletPct}%` }} />
                      <strong>
                        {activeSession && activeSoc > 0
                          ? `${activeSoc}%`
                          : formatGhs(liveWalletBalance)}
                      </strong>
                    </div>
                    <small>
                      {activeSession
                        ? `${formatGhs(activeSession.accruedCost)} spent · ${formatGhs(liveWalletBalance)} left`
                        : 'Pay-as-you-go · Tap to top up'}
                    </small>
                  </button>

                  <button
                    type="button"
                    className="wp-studio-card wp-studio-card-light"
                    onClick={() => setView('charging')}
                  >
                    <div className="wp-studio-card-head">
                      <Clock size={15} />
                      <span>{activeSession ? 'Remaining' : 'Stations'}</span>
                    </div>
                    <div className="wp-studio-metric-line">
                      <strong>
                        {activeSession
                          ? activeSession.remainingMinutes && activeSession.remainingMinutes > 0
                            ? `~${activeSession.remainingMinutes}m`
                            : `${activeSession.kwhDelivered.toFixed(1)} kWh`
                          : `${totalReady} Ready`}
                      </strong>
                      <span className="wp-studio-mini-pill">
                        {activeSession
                          ? `${activeSession.currentPowerKw.toFixed(0)} kW`
                          : `${formatGhs(stations[0]?.connectors?.[0]?.tariffPerKwh ?? 5)}/kWh`}
                      </span>
                    </div>
                    <small>
                      {activeSession
                        ? 'Estimated time remaining'
                        : 'Wilpower Station 1 & 2'}
                    </small>
                  </button>
                </div>

                <button
                  type="button"
                  className="wp-studio-cta"
                  onClick={() => setView(activeSession ? 'charging' : 'discover')}
                >
                  {activeSession ? 'View Live Charging' : 'Charging Stations'}
                </button>
              </section>
            );
          })()}

          {view === 'discover' && (
            <MapHomeView
              stations={stations}
              selectedStation={selectedStation}
              selectedConnectorId={selectedConnector?.connectorId ?? selectedConnectorId}
              walletBalance={wallet.availableBalance}
              onSelectStation={(stId, firstConnId) => {
                setSelectedStationId(stId);
                setSelectedConnectorId(firstConnId);
              }}
              onSelectConnector={(cid) => setSelectedConnectorId(cid)}
              onStartCharging={(st, cid) => openChargeSetup(st, cid)}
              onOpenNavigation={(st) => openStationDirections(st)}
              onOpenTopup={() => setTopupOpen(true)}
              onOpenQrScanner={() => {
                setPendingQrScan(null);
                setQrScannerOpen(true);
              }}
            />
          )}

          {view === 'charging' && (() => {
            const activeStationObj = activeSession
              ? stations.find(
                  (s) => s.stationId === activeSession.stationId || s.id === activeSession.stationId
                ) || selectedStation
              : null;
            const showLiveChargingStage = Boolean(activeSession && isActiveSessionOwner && isActiveSessionStationOnline);
            const showCompletedReceipt = Boolean(!showLiveChargingStage && completedSessionReceipt);
            return (
            <section className={`wp-page ${showLiveChargingStage || showCompletedReceipt ? 'wp-page-studio-live' : ''}`}>
              {!showLiveChargingStage && !showCompletedReceipt && (
                <div className="wp-page-header">
                  <div>
                    <h1>Charging stations.</h1>
                    <p>Choose Wilpower Station 1 or Wilpower Station 2, or scan a charger QR code.</p>
                  </div>
                  <div className="wp-page-header-side">
                    <button
                      type="button"
                      className="wp-primary-button"
                      onClick={() => {
                        setPendingQrScan(null);
                        setQrScannerOpen(true);
                      }}
                    >
                      <QrCode size={16} />
                      <span>Scan Charger QR</span>
                    </button>
                  </div>
                </div>
              )}

              {showLiveChargingStage && activeSession ? (
                (() => {
                  const batteryKwh = Number(driver?.registeredVehicles?.[0]?.batteryCapacityKwh || 65);
                  const rawSoc = Number(activeSession.currentSocPercent || 0);
                  const hasRealSoc = rawSoc > 0;
                  // Smoothly close the circle from 0% to 100% as battery approaches full
                  const fallbackPct =
                    activeSession.targetKwh && activeSession.targetKwh > 0
                      ? (activeSession.kwhDelivered / activeSession.targetKwh) * 100
                      : activeSession.preauthHoldAmount > 0
                        ? Math.max(
                            (activeSession.kwhDelivered / batteryKwh) * 100,
                            (activeSession.accruedCost / activeSession.preauthHoldAmount) * 100
                          )
                        : (activeSession.kwhDelivered / batteryKwh) * 100;
                  const exactRingPct = Math.min(100, Math.max(0, hasRealSoc ? rawSoc : fallbackPct));
                  const displayPct = Math.round(exactRingPct);
                  // Keep a small visible lead arc (3%) once charging begins so the ring immediately looks alive
                  const visualArcPct =
                    exactRingPct > 0 ? Math.max(3, exactRingPct) : activeSession.currentPowerKw > 0.5 ? 3 : 2;
                  const radius = 108;
                  const circumference = 2 * Math.PI * radius;
                  const dashOffset = circumference * (1 - visualArcPct / 100);

                  const primaryCar = driver?.registeredVehicles?.[0];
                  const hasNamedCar = Boolean(
                    primaryCar &&
                      ((primaryCar.make && primaryCar.make !== 'EV') ||
                        (primaryCar.model && primaryCar.model !== 'Vehicle'))
                  );
                  const carTitle = hasNamedCar
                    ? `${primaryCar?.make || ''} ${primaryCar?.model || ''}`.trim()
                    : activeStationObj?.name || 'Wilpower Station 1';
                  const carSubtitle = hasNamedCar
                    ? `${activeStationObj?.name || 'Wilpower Station 1'} · ${activeSession.connectorLabel || `Outlet ${activeSession.connectorId}`}`
                    : `${activeSession.connectorLabel || `Outlet ${activeSession.connectorId}`} · Opoku Bandoh Plaza`;

                  return (
                    <div className="wp-studio-charge">
                      <div className="wp-studio-charge-head">
                        <h2>{carTitle}</h2>
                        <p>{carSubtitle}</p>
                        <div className="wp-studio-charge-price">
                          <span>Price:</span>{' '}
                          <strong>{formatGhs(activeSession.accruedCost)}</strong>
                        </div>
                        <small className="wp-studio-wallet-sub">
                          Wallet left: {formatGhs(liveWalletBalance)} · {activeSession.kwhDelivered.toFixed(2)} kWh added
                        </small>
                      </div>

                      {(!backendOnline || (activeStationObj && !activeStationObj.isOnline)) ? (
                        <div className="wp-studio-notice is-warn">
                          <span>Reconnecting to charger... Your session is active and you can stop anytime.</span>
                        </div>
                      ) : activeSession.currentPowerKw <= 0.5 && (
                        <div className="wp-studio-notice">
                          <span>Connected to charger. Waiting for your car to draw power...</span>
                        </div>
                      )}

                      <div
                        className="wp-studio-ring-wrap"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={displayPct}
                        aria-label={`Charging ${displayPct} percent`}
                      >
                        <svg className="wp-studio-ring-svg" viewBox="0 0 280 280">
                          <circle
                            cx="140"
                            cy="140"
                            r={radius + 18}
                            fill="none"
                            className="wp-studio-ring-dashed"
                            strokeWidth="1.6"
                            strokeDasharray="2 4.5"
                            strokeLinecap="round"
                          />
                          <circle
                            cx="140"
                            cy="140"
                            r={radius}
                            fill="none"
                            className="wp-studio-ring-track"
                            strokeWidth="14"
                          />
                          <circle
                            cx="140"
                            cy="140"
                            r={radius}
                            fill="none"
                            className="wp-studio-ring-progress"
                            strokeWidth="14"
                            strokeLinecap="round"
                            strokeDasharray={circumference}
                            strokeDashoffset={dashOffset}
                            transform="rotate(-90 140 140)"
                          />
                          <circle
                            cx="140"
                            cy="140"
                            r={radius - 18}
                            fill="none"
                            className="wp-studio-ring-dashed"
                            strokeWidth="1.6"
                            strokeDasharray="2 4.5"
                            strokeLinecap="round"
                          />
                        </svg>
                        <img
                          src="/willpower/ev-topdown-white.jpg"
                          alt="Charging vehicle"
                          className="wp-studio-car-topdown"
                        />
                      </div>

                      <div className="wp-studio-charge-status">
                        <strong>
                          {displayPct > 0
                            ? `Charging ${displayPct}%`
                            : activeSession.kwhDelivered > 0
                              ? `Charging · ${activeSession.kwhDelivered.toFixed(2)} kWh`
                              : 'Starting Charge...'}
                        </strong>
                      </div>

                      <div className="wp-studio-telemetry-card">
                        <div>
                          <span>Charging Rate</span>
                          <strong>
                            {activeSession.currentPowerKw.toFixed(1)} <small>kW</small>
                          </strong>
                        </div>
                        <i className="wp-studio-telemetry-divider" />
                        <div>
                          <span>Time Left</span>
                          <strong>
                            {displayPct >= 100 ? (
                              <>Full</>
                            ) : activeSession.remainingMinutes && activeSession.remainingMinutes > 0 ? (
                              activeSession.remainingMinutes < 60 ? (
                                <>
                                  {activeSession.remainingMinutes}{' '}
                                  <small>{activeSession.remainingMinutes === 1 ? 'min' : 'mins'}</small>
                                </>
                              ) : (
                                <>
                                  {Math.floor(activeSession.remainingMinutes / 60)}
                                  <small>h</small> {activeSession.remainingMinutes % 60}
                                  <small>m</small>
                                </>
                              )
                            ) : (
                              <small>Calculating...</small>
                            )}
                          </strong>
                        </div>
                      </div>

                      <button
                        type="button"
                        className="wp-studio-cta wp-studio-stop-cta"
                        disabled={stopBusy}
                        onClick={() => stopCharging()}
                      >
                        {stopBusy ? 'Stopping Charger...' : 'Stop Charging'}
                      </button>

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 18, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="wp-studio-unlock-link"
                          disabled={stopBusy}
                          onClick={() => {
                            setTopupAmount('50');
                            setTopupOpen(true);
                          }}
                        >
                          <Plus size={14} />
                          <span>Top Up to Keep Charging</span>
                        </button>

                      <button
                        type="button"
                        className="wp-studio-unlock-link"
                        disabled={stopBusy}
                        onClick={() => unlockOutletConnector(activeSession.stationId, activeSession.connectorId)}
                      >
                        <Unlock size={14} />
                        <span>Unlock Cable</span>
                      </button>
                      </div>
                    </div>
                  );
                })()
              ) : showCompletedReceipt && completedSessionReceipt ? (
                <div className="wp-studio-charge">
                  <div className="wp-studio-charge-head">
                    <h2>Charging Complete</h2>
                    <p>
                      {completedSessionReceipt.stationName} · {completedSessionReceipt.connectorLabel}
                    </p>
                    <div className="wp-studio-charge-price">
                      <span>Total Paid:</span>{' '}
                      <strong>{formatGhs(completedSessionReceipt.totalCostGhs)}</strong>
                    </div>
                    <small className="wp-studio-wallet-sub">
                      Wallet left: {formatGhs(completedSessionReceipt.walletLeftGhs)} · Unplug your cable when ready
                    </small>
                  </div>

                  <div className="wp-studio-ring-wrap" aria-label="Charging complete">
                    <svg className="wp-studio-ring-svg" viewBox="0 0 280 280">
                      <circle
                        cx="140"
                        cy="140"
                        r={126}
                        fill="none"
                        className="wp-studio-ring-dashed"
                        strokeWidth="1.6"
                        strokeDasharray="2 4.5"
                        strokeLinecap="round"
                      />
                      <circle
                        cx="140"
                        cy="140"
                        r={108}
                        fill="none"
                        className="wp-studio-ring-progress"
                        strokeWidth="14"
                      />
                      <circle
                        cx="140"
                        cy="140"
                        r={90}
                        fill="none"
                        className="wp-studio-ring-dashed"
                        strokeWidth="1.6"
                        strokeDasharray="2 4.5"
                        strokeLinecap="round"
                      />
                    </svg>
                    <img
                      src="/willpower/ev-topdown-white.jpg"
                      alt="Charged vehicle"
                      className="wp-studio-car-topdown"
                    />
                  </div>

                  <div className="wp-studio-charge-status">
                    <strong>
                      {completedSessionReceipt.finalSocPercent >= 98
                        ? `Battery Full (${completedSessionReceipt.finalSocPercent}%)`
                        : completedSessionReceipt.finalSocPercent > 0
                          ? `Charged to ${completedSessionReceipt.finalSocPercent}%`
                          : 'Session Finished'}
                    </strong>
                  </div>

                  <div className="wp-studio-telemetry-card">
                    <div>
                      <span>Energy Added</span>
                      <strong>
                        {completedSessionReceipt.kwhDelivered.toFixed(2)} <small>kWh</small>
                      </strong>
                    </div>
                    <i className="wp-studio-telemetry-divider" />
                    <div>
                      <span>Wallet Left</span>
                      <strong>{formatGhs(completedSessionReceipt.walletLeftGhs)}</strong>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="wp-studio-cta"
                    onClick={() => setCompletedSessionReceipt(null)}
                  >
                    Done
                  </button>
                </div>
              ) : (
                <div className="wp-charge-stations-grid">
                  {stations.map((st, idx) => {
                    const maxKw = Math.max(...st.connectors.map((c) => c.maxPowerKw || 0), 40);
                    const rate = st.connectors[0]?.tariffPerKwh ?? 5.0;
                    const availCount = st.isOnline
                      ? st.connectors.filter(
                          (c) => c.status === 'Available' || c.status === 'Preparing' || c.status === 'Reserved'
                        ).length
                      : 0;
                    const busyCount = st.isOnline ? st.connectors.filter(
                      (c) =>
                        c.status === 'Charging' ||
                        c.status === 'SuspendedEV' ||
                        c.status === 'SuspendedEVSE' ||
                        c.status === 'Finishing'
                    ).length : 0;
                    const allInUse = st.isOnline && availCount === 0 && busyCount > 0;
                    const img =
                      st.stationId === 'CL-KSI-002'
                        ? '/stations/station2-40kw.jpg?v=3'
                        : '/stations/station-a.jpg?v=3';
                    return (
                      <div key={st.id} className="wp-charge-station-card">
                        <div className="wp-charge-station-head">
                          <div>
                            <h2>{st.name || `Wilpower Station ${idx + 1}`}</h2>
                          </div>
                          <span
                            className={`wp-maphome-status ${
                              busyCount > 0 ? 'is-in-use' : !st.isOnline ? 'is-offline' : 'is-online'
                            }`}
                          >
                            <i />
                            {busyCount > 0 ? (allInUse ? 'In Use' : `${busyCount} In Use`) : !st.isOnline ? 'Offline' : 'Online'}
                          </span>
                        </div>

                        <div className="wp-charge-station-photo">
                          <img src={img} alt={st.name} loading="eager" />
                        </div>

                        <div className="wp-charge-station-meta">
                          <span><strong>{st.connectors.length > 1 ? `${st.connectors.length} Outlets` : '1 Outlet'}</strong></span>
                          <span><strong>GH₵ {rate.toFixed(2)}</strong> / kWh</span>
                          <span>
                            {busyCount > 0
                              ? st.isOnline
                                ? availCount > 0
                                  ? `${availCount} Ready · ${busyCount} In Use`
                                  : 'Currently In Use'
                                : 'Charging (Reconnecting)'
                              : !st.isOnline
                                ? 'Unavailable'
                                : `${availCount} Ready`}
                          </span>
                        </div>

                        {st.isOnline || busyCount > 0 ? (
                          <div className="wp-charge-station-actions">
                            {st.connectors.map((c) => {
                              const isPreparing = c.status === 'Preparing';
                              const isCharging =
                                c.status === 'Charging' ||
                                c.status === 'SuspendedEV' ||
                                c.status === 'SuspendedEVSE' ||
                                c.status === 'Finishing';
                              const canStart = st.isOnline && (c.status === 'Available' || isPreparing || c.status === 'Reserved');
                              const gunLabel = c.label || `Outlet ${c.connectorId}`;

                              if (isCharging) {
                                const canStopThisOutlet = Boolean(driver?.phoneNumber && c.activeInfo?.isOwner === true);
                                const etaText = c.activeInfo?.estimatedMinutesRemaining
                                  ? formatEta(c.activeInfo.estimatedMinutesRemaining)
                                  : 'Charging in progress';
                                return (
                                  <div key={c.connectorId} className="wp-charge-inuse-row">
                                    <div className="wp-charge-inuse-badge">
                                      <span className="wp-inuse-dot" />
                                      <strong>{gunLabel} · In Use</strong>
                                      <span>
                                        {canStopThisOutlet && !st.isOnline
                                          ? 'Reconnecting · Tap Stop to end'
                                          : etaText}
                                      </span>
                                    </div>
                                    {canStopThisOutlet && (
                                      <button
                                        type="button"
                                        className="wp-danger-button wp-charge-stop-mini"
                                        disabled={stopBusy}
                                        onClick={() => stopCharging(st.stationId, c.connectorId)}
                                        title="Stop your charging session"
                                      >
                                        <Square size={13} />
                                        <span>{stopBusy ? 'Stopping...' : 'Stop'}</span>
                                      </button>
                                    )}
                                  </div>
                                );
                              }

                              if (!st.isOnline) {
                                return null;
                              }

                              return (
                                <button
                                  key={c.connectorId}
                                  type="button"
                                  className={`${isPreparing ? 'wp-primary-button' : 'wp-outline-button'} wp-charge-outlet-btn`}
                                  disabled={!canStart || chargeBusy}
                                  onClick={() => {
                                    openChargeSetup(st, c.connectorId);
                                  }}
                                >
                                  <Plug size={15} />
                                  <span>
                                    {chargeBusy
                                      ? 'Starting Charger...'
                                      : isPreparing
                                        ? `Start Charging · ${gunLabel} (Cable Plugged In)`
                                        : canStart
                                          ? st.connectors.length > 1
                                            ? `Start Charging · ${gunLabel}`
                                            : 'Start Charging'
                                          : `${gunLabel} · ${c.status}`}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="wp-charge-offline-box">
                            <BatteryCharging size={18} />
                            <div>
                              <strong>Currently Offline</strong>
                              <span>This charger is not connected right now.</span>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Driver Charging History & Total kWh Summary (hidden during active full-screen charging) */}
              {!showLiveChargingStage && !showCompletedReceipt && (() => {
                const chargingHistory = (wallet.transactions || []).filter(
                  (tx) =>
                    tx.type === 'CHARGE_SETTLEMENT' &&
                    !/^STMT-rejected-/i.test(tx.reference || '') &&
                    (Number(tx.amount || 0) > 0 || getTxKwh(tx) > 0)
                );
                const totalKwh = chargingHistory.reduce((sum, tx) => sum + getTxKwh(tx), 0);
                const totalSpent = chargingHistory.reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
                return (
                  <div className="wp-history-section">
                    <div className="wp-history-head">
                      <div>
                        <h2>Charging History</h2>
                      </div>
                      <div className="wp-history-kpis">
                        <div className="wp-history-kpi">
                          <strong className="is-lime">{totalKwh.toFixed(2)} kWh</strong>
                          <span>Total Charged</span>
                        </div>
                        <div className="wp-history-kpi">
                          <strong>{chargingHistory.length}</strong>
                          <span>Sessions</span>
                        </div>
                        <div className="wp-history-kpi">
                          <strong>{formatGhs(totalSpent)}</strong>
                          <span>Total Spent</span>
                        </div>
                      </div>
                    </div>

                    {chargingHistory.length === 0 ? (
                      <div className="wp-history-empty">
                        <BatteryCharging size={20} />
                        <strong>No completed charging sessions yet</strong>
                        <span>Your past sessions, kWh delivered, and receipts will appear here after your first charge.</span>
                      </div>
                    ) : (
                      <div className="wp-history-list">
                        {chargingHistory.map((tx) => {
                          const kwh = getTxKwh(tx);
                          return (
                            <div key={tx.id} className="wp-history-row">
                              <div className="wp-history-icon">
                                <Plug size={15} />
                              </div>
                              <div className="wp-history-info">
                                <strong>
                                  {/Station 2/i.test(tx.stationName || '') ? 'Wilpower Station 2' : 'Wilpower Station 1'}
                                </strong>
                                <span>
                                  {new Date(tx.timestamp).toLocaleString(undefined, {
                                    month: 'short',
                                    day: 'numeric',
                                    hour: 'numeric',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                              <div className="wp-history-metrics">
                                <strong className="is-lime">{kwh > 0 ? `${kwh.toFixed(2)} kWh` : 'Settled'}</strong>
                                <span>{formatGhs(tx.amount)}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}
            </section>
            );
          })()}

          {view === 'wallet' && (
            <section className="wp-page">
              <div className="wp-page-header">
                <div>
                  <h1>Wallet</h1>
                  <p>Top up with MTN MoMo, Telecel Cash, or Card.</p>
                </div>
                <div className="wp-page-header-side">
                  <button type="button" className="wp-primary-button" onClick={() => setTopupOpen(true)}>
                    <Plus size={16} />
                    <span>Add funds</span>
                  </button>
                </div>
              </div>

              <div className="wp-wallet-grid">
                <div className="wp-credit-card">
                  <div className="wp-credit-heading">
                    <div>
                      <small style={{ opacity: 0.72 }}>Balance</small>
                      <h2>{formatGhs(liveWalletBalance)}</h2>
                    </div>
                    <Wallet size={22} />
                  </div>

                  <div className="wp-payment-logos">
                    <MtnMomoLogo className="h-6" />
                    <TelecelLogo className="h-6" />
                    <MastercardLogo className="h-6" />
                  </div>

                  <div className="wp-credit-footer">
                    <span>{activeSession ? `Charging now · ${formatGhs(activeSession.accruedCost)} spent` : 'Pay-as-you-go'}</span>
                    <span>{driver?.displayName || 'Wilpower Driver'}</span>
                  </div>
                </div>

                <div className="wp-ledger">
                  {(() => {
                    const driverVisibleTx = (wallet.transactions || []).filter(
                      (tx) =>
                        (tx.type === 'TOPUP' || tx.type === 'CHARGE_SETTLEMENT' || tx.type === 'REFUND' || tx.type === 'ADMIN_REFUND' || tx.type === 'PAYSTACK_REFUND') &&
                        Number(tx.amount || 0) > 0 &&
                        !/^STMT-rejected-/i.test(tx.reference || '')
                    );
                    if (driverVisibleTx.length === 0) {
                      return (
                        <div className="wp-empty">
                          <p>No wallet activity yet.</p>
                        </div>
                      );
                    }
                    return driverVisibleTx.slice(0, 10).map((tx) => {
                      const isCredit = tx.type === 'TOPUP' || tx.type === 'REFUND' || tx.type === 'ADMIN_REFUND';
                      const label =
                        tx.type === 'TOPUP'
                          ? 'Wallet Top-Up'
                          : tx.type === 'REFUND' || tx.type === 'ADMIN_REFUND'
                            ? (tx.description || 'Refund')
                            : tx.type === 'PAYSTACK_REFUND'
                              ? 'Refunded to MoMo / Card'

                            : `EV Charging${getTxKwh(tx) > 0 ? ` (${getTxKwh(tx).toFixed(2)} kWh)` : ''}`;
                      return (
                        <div className="wp-ledger-row" key={tx.id}>
                          <div className={`wp-ledger-icon ${isCredit ? 'is-credit' : ''}`}>
                            <ArrowUpRight size={15} />
                          </div>
                          <div className="wp-ledger-copy">
                            <strong>{label}</strong>
                            <span>
                              {new Date(tx.timestamp).toLocaleString(undefined, {
                                month: 'short',
                                day: 'numeric',
                                hour: 'numeric',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          <div className={`wp-ledger-amount ${isCredit ? 'is-credit' : ''}`}>
                            {isCredit ? '+' : '-'}{formatGhs(tx.amount)}
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            </section>
          )}

          {view === 'support' && (
            <SupportView
              driverPhone={driver?.phoneNumber || ''}
              driverName={driver?.displayName || 'Wilpower Driver'}
              driverEmail={driver?.email}
              onUnreadCountChange={(count) => setUnreadSupportCount(count)}
              onBack={() => setView('discover')}
            />
          )}

        </main>

        {activeSession && isActiveSessionOwner && isActiveSessionStationOnline && view !== 'charging' && (
          <div className="wp-floating-session-bar" role="status" aria-live="polite">
            <button
              type="button"
              className="wp-floating-session-info"
              onClick={() => setView('charging')}
            >
              <span className="wp-status-dot wp-status-dot-green" />
              <div>
                <strong>
                  Charging · {activeSession.kwhDelivered.toFixed(2)}
                  {activeSession.targetKwh ? ` / ${activeSession.targetKwh.toFixed(1)}` : ''} kWh
                </strong>
                <span>
                  {formatGhs(activeSession.accruedCost)} · {activeSession.connectorLabel || 'Outlet'} · Tap to view
                </span>
              </div>
            </button>
            <button
              type="button"
              className="wp-danger-button wp-floating-stop-btn"
              disabled={stopBusy}
              onClick={() => stopCharging()}
            >
              <Square size={13} />
              <span>{stopBusy ? 'Stopping...' : 'Stop'}</span>
            </button>
          </div>
        )}

        <nav className="wp-mobile-nav" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                type="button"
                key={item.id}
                className={view === item.id ? 'is-active' : ''}
                onClick={() => setView(item.id)}
              >
                <span style={{ position: 'relative', display: 'inline-flex' }}>
                  <Icon size={17} />
                  {item.id === 'support' && unreadSupportCount > 0 && (
                    <em
                      className="wp-nav-dot"
                      style={{ position: 'absolute', top: -2, right: -4, width: 7, height: 7 }}
                    />
                  )}
                </span>
                <span>{item.label.split(' ')[0]}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <LegalAgreementModal
        open={legalPromptOpen}
        initialTab="terms"
        contextLabel="Welcome back to Wilpower! Please review and accept our updated Terms & Conditions and Privacy Policy to continue."
        acceptLabel="I Have Read & Accept"
        onAccept={() => setLegalPromptOpen(false)}
        onClose={() => setLegalPromptOpen(false)}
      />

      <QrScannerModal
        open={qrScannerOpen}
        initialScan={pendingQrScan}
        stations={stations}
        walletBalance={wallet.availableBalance}
        onClose={() => {
          setQrScannerOpen(false);
          setPendingQrScan(null);
        }}
        onStartCharging={(st, cid) => {
          const fullStation = stations.find((s) => s.id === st.id || s.stationId === st.stationId) || selectedStation;
          openChargeSetup(fullStation, cid);
        }}
        onOpenTopup={() => setTopupOpen(true)}
      />

      <ChargeSetupModal
        target={chargeSetupTarget}
        walletBalance={wallet.availableBalance}
        customTariffPerKwh={driver?.customTariffPerKwh}
        busy={chargeBusy}
        onClose={() => setChargeSetupTarget(null)}
        onConfirmStart={(st, cid, targetKwh, targetCostGhs) =>
          void startCharging(st, cid, targetKwh, targetCostGhs)
        }
        onTopUpShortfall={(shortfallGhs, stationId, connectorId, targetKwh) => {
          const targetStation = stations.find(
            (s) => s.stationId === stationId || s.id === stationId
          );
          const conn = targetStation?.connectors.find((c) => c.connectorId === connectorId);
          const rate =
            driver?.customTariffPerKwh && driver.customTariffPerKwh > 0
              ? driver.customTariffPerKwh
              : conn?.tariffPerKwh || 5.0;
          const targetCostGhs = Number((targetKwh * rate).toFixed(2));
          try {
            sessionStorage.setItem(
              'wilpower_pending_charge',
              JSON.stringify({
                stationId,
                connectorId,
                targetKwh,
                targetCostGhs,
                createdAt: Date.now(),
              })
            );
          } catch {}
          setTopupAmount(String(shortfallGhs));
          setChargeSetupTarget(null);
          setTopupOpen(true);
        }}
      />

      {topupOpen && (
        <div className="wp-modal-scrim" role="dialog" aria-modal="true">
          <div className="wp-modal">
            <div className="wp-modal-heading">
              <div>
                <h2>Fund Wilpower Wallet</h2>
              </div>
              <button
                type="button"
                className="wp-icon-button"
                onClick={() => {
                  setTopupOpen(false);
                  setTopupReference(null);
                  setTopupPrompt(null);
                }}
              >
                <X size={16} />
              </button>
            </div>

            {!topupReference ? (
              <form onSubmit={initiateTopup}>
                <div className="wp-field">
                  <span>Payment Channel</span>
                  <div className="wp-payment-grid">
                    <button
                      type="button"
                      className={`wp-payment ${topupChannel === 'MTN' ? 'is-selected' : ''}`}
                      onClick={() => setTopupChannel('MTN')}
                    >
                      <MtnMomoLogo className="h-6" />
                      <span>MTN MoMo</span>
                    </button>
                    <button
                      type="button"
                      className={`wp-payment ${topupChannel === 'TELECEL' ? 'is-selected' : ''}`}
                      onClick={() => setTopupChannel('TELECEL')}
                    >
                      <TelecelLogo className="h-6" />
                      <span>Telecel</span>
                    </button>
                    <button
                      type="button"
                      className={`wp-payment ${topupChannel === 'CARD' ? 'is-selected' : ''}`}
                      onClick={() => setTopupChannel('CARD')}
                    >
                      <MastercardLogo className="h-6" />
                      <span>Card</span>
                    </button>
                  </div>
                </div>

                <div className="wp-field">
                  <span>Amount (GH₵) · Current balance: {formatGhs(wallet.availableBalance)} (min GH₵ 5.00 to charge)</span>
                  <div className="wp-topup-presets">
                    {['10', '25', '50', '100'].map((preset) => (
                      <button type="button" key={preset} onClick={() => setTopupAmount(preset)}>
                        GH₵ {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="wp-field">
                  <span>Custom Amount</span>
                  <div className="wp-input-wrap">
                    <span className="wp-currency">GH₵</span>
                    <input
                      type="number"
                      min="1"
                      step="0.5"
                      value={topupAmount}
                      onChange={(e) => setTopupAmount(e.target.value)}
                      required
                    />
                  </div>
                </label>

                <label className="wp-field">
                  <span>Payment Mobile Number <em>(credits your account {driver?.phoneNumber ? formatLocalPhone(driver.phoneNumber) : ''})</em></span>
                  <input
                    value={topupPhone}
                    onChange={(e) => setTopupPhone(e.target.value)}
                    placeholder="024xxxxxx"
                    required
                  />
                </label>

                <button type="submit" className="wp-primary-button wp-primary-wide" disabled={topupBusy}>
                  <span>
                    {topupBusy
                      ? 'Opening payment...'
                      : topupChannel === 'CARD'
                        ? `Pay ${formatGhs(parseFloat(topupAmount) || 0)} by Card`
                        : `Pay ${formatGhs(parseFloat(topupAmount) || 0)} with Mobile Money`}
                  </span>
                  <ArrowUpRight size={17} />
                </button>
              </form>
            ) : (
              <div>
                <div className="wp-ussd-card">
                  <strong>{topupPrompt}</strong>
                  <small>Reference: {topupReference}</small>
                </div>

                <label className="wp-field">
                  <span>MoMo PIN</span>
                  <input
                    type="password"
                    maxLength={4}
                    value={topupPin}
                    onChange={(e) => setTopupPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  />
                </label>

                <button type="button" className="wp-primary-button wp-primary-wide" onClick={confirmTopup} disabled={topupBusy}>
                  <span>{topupBusy ? 'Settling...' : `Authorize ${formatGhs(parseFloat(topupAmount) || 0)}`}</span>
                  <Check size={17} />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {profileOpen && (
        <div className="wp-modal-scrim" role="dialog" aria-modal="true" aria-label="Driver profile and vehicle settings">
          <div className="wp-modal wp-profile-modal">
            <div className="wp-modal-heading">
              <div>
                <h2>{driver.displayName || 'Driver'}</h2>
              </div>
              <button type="button" className="wp-icon-button" onClick={() => setProfileOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <form onSubmit={saveProfileChanges}>
              <div className="wp-profile-avatar-row">
                <div className="wp-profile-avatar-preview">
                  {profileAvatar ? (
                    <img src={profileAvatar} alt={profileName || driver?.displayName || 'Driver'} />
                  ) : (
                    <span>{((profileName || driver?.displayName || 'DR').slice(0, 2)).toUpperCase()}</span>
                  )}
                </div>
                <div>
                  <strong>Profile Photo</strong>
                  <p>Shown on your profile.</p>
                  <div className="wp-profile-avatar-actions">
                    <label className="wp-outline-button wp-upload-button">
                      <Camera size={14} />
                      <span>Upload photo</span>
                      <input type="file" accept="image/*" onChange={handleAvatarSelected} hidden />
                    </label>
                    {profileAvatar && (
                      <button type="button" className="wp-text-button" onClick={() => setProfileAvatar(undefined)}>
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="wp-profile-grid">
                <label className="wp-field">
                  <span>Full Name</span>
                  <input value={profileName} onChange={(e) => setProfileName(e.target.value)} required />
                </label>
                <label className="wp-field">
                  <span>Account Mobile Number (Verified)</span>
                  <input value={formatLocalPhone(driver.phoneNumber)} disabled />
                </label>
                <label className="wp-field">
                  <span>Payment Mobile Money Number</span>
                  <input
                    type="tel"
                    value={profilePaymentPhone}
                    onChange={(e) => setProfilePaymentPhone(e.target.value)}
                    placeholder="024xxxxxx"
                  />
                </label>
                <label className="wp-field">
                  <span>Email for Receipts</span>
                  <input
                    type="email"
                    value={profileEmail}
                    onChange={(e) => setProfileEmail(e.target.value)}
                    placeholder="you@example.com"
                  />
                </label>
              </div>

              <div className="wp-field">
                <span>Preferred Payment Method</span>
                <div className="wp-payment-grid">
                  <button
                    type="button"
                    className={`wp-payment ${profilePaymentMethod === 'MTN_MOMO' ? 'is-selected' : ''}`}
                    onClick={() => setProfilePaymentMethod('MTN_MOMO')}
                  >
                    <MtnMomoLogo className="h-6" />
                    <span>MTN MoMo</span>
                  </button>
                  <button
                    type="button"
                    className={`wp-payment ${profilePaymentMethod === 'TELECEL_CASH' ? 'is-selected' : ''}`}
                    onClick={() => setProfilePaymentMethod('TELECEL_CASH')}
                  >
                    <TelecelLogo className="h-6" />
                    <span>Telecel Cash</span>
                  </button>
                  <button
                    type="button"
                    className={`wp-payment ${profilePaymentMethod === 'MASTERCARD' ? 'is-selected' : ''}`}
                    onClick={() => setProfilePaymentMethod('MASTERCARD')}
                  >
                    <MastercardLogo className="h-6" />
                    <span>Bank Card</span>
                  </button>
                </div>
              </div>

              <div className="wp-field">
                <span>Target Charge Limit ({profileTargetLimit}%)</span>
                <div className="wp-topup-presets">
                  {[70, 80, 85, 90, 100].map((limit) => (
                    <button
                      type="button"
                      key={limit}
                      className={profileTargetLimit === limit ? 'is-selected' : ''}
                      onClick={() => setProfileTargetLimit(limit)}
                    >
                      {limit}%
                    </button>
                  ))}
                </div>
              </div>

              <label className="wp-toggle-row">
                <span>
                  <strong>SMS Session Receipts</strong>
                  <small>Send Ghana Cedi charging summaries after each session.</small>
                </span>
                <input
                  type="checkbox"
                  checked={profileSmsReceipts}
                  onChange={(e) => setProfileSmsReceipts(e.target.checked)}
                />
              </label>

              <div className="wp-garage-box">
                <div className="wp-garage-head">
                  <div>
                    <strong>Saved EVs ({profileVehicles.length})</strong>
                  </div>
                  <button
                    type="button"
                    className="wp-outline-button wp-garage-add-toggle"
                    onClick={() => setShowAddVehicle((open) => !open)}
                  >
                    {showAddVehicle ? <X size={13} /> : <Plus size={13} />}
                    <span>{showAddVehicle ? 'Cancel' : 'Add Vehicle'}</span>
                  </button>
                </div>

                <div className="wp-vehicle-list">
                  {profileVehicles.map((vehicle) => {
                    const plateClean =
                      vehicle.licensePlate &&
                      !['NONE', 'NO PLATE'].includes(vehicle.licensePlate.trim().toUpperCase())
                        ? vehicle.licensePlate.trim()
                        : null;
                    return (
                      <div className="wp-vehicle-pill" key={vehicle.id}>
                        <div>
                          <strong>{vehicle.make} {vehicle.model}</strong>
                          <span>
                            {plateClean ? `${plateClean} · ` : ''}
                            {vehicle.connectorType} · {vehicle.batteryCapacityKwh} kWh
                          </span>
                        </div>
                        {profileVehicles.length > 1 && (
                          <button type="button" onClick={() => removeDraftVehicle(vehicle.id)} title="Remove vehicle">
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {showAddVehicle && (
                  <div className="wp-vehicle-add-grid">
                    <input
                      value={newVehicleMake}
                      onChange={(e) => setNewVehicleMake(e.target.value)}
                      placeholder="Make (e.g. BYD)"
                    />
                    <input
                      value={newVehicleModel}
                      onChange={(e) => setNewVehicleModel(e.target.value)}
                      placeholder="Model (e.g. Dolphin)"
                    />
                    <input
                      value={newVehiclePlate}
                      onChange={(e) => setNewVehiclePlate(e.target.value.toUpperCase())}
                      placeholder="Plate (e.g. GT-1024-26)"
                    />
                    <select
                      value={newVehicleConnector}
                      onChange={(e) => setNewVehicleConnector(e.target.value as any)}
                    >
                      <option value="GB/T">GB/T</option>
                      <option value="CCS2">CCS2</option>
                      <option value="Type2">Type 2</option>
                      <option value="CHAdeMO">CHAdeMO</option>
                    </select>
                    <input
                      type="number"
                      min="20"
                      max="250"
                      value={newVehicleBattery}
                      onChange={(e) => setNewVehicleBattery(e.target.value)}
                      placeholder="Battery kWh"
                    />
                    <button type="button" className="wp-outline-button" onClick={addDraftVehicle}>
                      <Plus size={14} />
                      <span>Save Vehicle</span>
                    </button>
                  </div>
                )}
              </div>

              <button type="submit" className="wp-primary-button wp-primary-wide" disabled={profileBusy}>
                <span>{profileBusy ? 'Saving profile...' : 'Save Driver Profile'}</span>
                <Check size={17} />
              </button>
            </form>

            <div className="wp-profile-support-footer">
              <button
                type="button"
                className="wp-profile-support-card"
                onClick={() => {
                  setProfileOpen(false);
                  setView('support');
                }}
              >
                <div className="wp-profile-support-icon">
                  <LifeBuoy size={18} />
                </div>
                <div className="wp-profile-support-copy">
                  <strong>
                    Help &amp; Support
                    {unreadSupportCount > 0 && (
                      <span className="wp-profile-support-badge">{unreadSupportCount} new reply</span>
                    )}
                  </strong>
                  <span>WhatsApp / Call 054 644 6521 · info@wilpowerevhub.com · Support Tickets</span>
                </div>
                <ChevronRight size={17} />
              </button>
            </div>
          </div>
        </div>
      )}

      {navigationStation && (
        <NavigationView
          station={navigationStation}
          onClose={() => setNavigationStation(null)}
          onNotify={notify}
        />
      )}

      {toast && <div className="wp-toast">{toast}</div>}
    </div>
  );
}

export default WillPowerApp;

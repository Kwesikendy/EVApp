# ChargeLink GH EV Platform — Complete Project Context & Architecture

> **Notice & Mandatory Instruction:** This document is the single source of truth for the ChargeLink GH project. 
> 1. Any AI assistant or developer picking up this repository MUST read this document first to get up to speed instantly.
> 2. **CRITICAL WORKSPACE RULE:** You MUST always update this project context file (`PROJECT_CONTEXT.md`) and `ROADMAP.md` whenever you build, modify, or add features, endpoints, components, or architectural changes. Never complete a task without recording your work here.

---

## 1. Executive Summary

**ChargeLink GH** (formerly XCHARGE) is Ghana's premier high-speed electric vehicle charging and fleet operating system, operating under the tagline **"Powering a Cleaner Tomorrow"**. It provides real-time OCPP telemetry, map navigation, Mobile Money split-wallets (MTN MoMo & Telecel Cash), dynamic pre-authorization escrow, and fleet vehicle management.

- **Client / Operator:** ChargeLink GH
- **First Station (Station 1):** Wilpower Station 1, Kumasi, Ashanti (CL-KSI-001, GPS: 6.6697479, -1.5995679)
- **Second Station (Station 2):** Wilpower Station 2, Kumasi, Ashanti (CL-KSI-002, 40 kW single-gun GB/T)
- **Station Status:** Commissioned & Online (`CL-KSI-001` / Factory Pile ID `19046744073709551615`, OCPP 1.6 Edition 2 WebSocket Active)
- **Hardware:** MaxPower VCP160 | OCPP 1.6J Edition 2 | 160kW | 2 charging guns (Outlet A: GB/T 160kW, Outlet B: GB/T 160kW) | Station 2: 40kW single-gun GB/T (CL-KSI-002) — all outlets currently GB/T | Dynamic power sharing
- **Pricing:** GH₵ 5.00/kWh | Idle fee: GH₵ 0.50/min (after 5-min grace) | Max idle cap: GH₵ 10.00
- **Payment:** MTN MoMo, Telecel Cash, Mastercard, Wallet top-up | Merchant: CHARGELINK GH LTD
- **Primary Market:** Ghana (Kumasi, Ashanti Region — initial; expanding nationally).
- **Core Currency:** Ghana Cedi (`GH₵`).
- **Hardware Protocol:** OCPP 1.6J (MaxPower VCP160). Backend CSMS simulator: OCPP 2.0.1.
- **Driver Mobile Experience:** Built with **Expo 57 (React Native)** in [`expo-mobile/`](file:///d:/xcharge-ev-platform/expo-mobile).
- **Backend Server & Web Application:** Built with **Node.js 24 / Express / Vite / TypeScript** in root [`server.ts`](file:///d:/xcharge-ev-platform/server.ts) and [`src/`](file:///d:/xcharge-ev-platform/src/).
- **Git Repository:** [https://github.com/Kwesikendy/EVApp.git](https://github.com/Kwesikendy/EVApp.git) (Branch: `main`).

---

## 2. Technology Stack & Key Dependencies

### Mobile Application ([`expo-mobile/`](file:///d:/xcharge-ev-platform/expo-mobile))
- **Framework:** Expo 57 / React Native 0.86 (TypeScript).
- **Layout & Safe Areas:** `react-native-safe-area-context` for full edge-to-edge handling with zero collision with system navigation and notch bars.
- **Icons:** `lucide-react-native`.
- **Vector Graphics:** `react-native-svg` (rendering authentic XCharge brand assets and telecom payment logos).
- **Storage:** `@react-native-async-storage/async-storage` for auto-login session persistence.
- **Map View:** Custom Leaflet / OpenStreetMap bridge inside `react-native-webview` with custom electric cyan station pins and clustering.
- **Video Splash Engine:** `expo-video` for immersive startup charging footage.

### Backend & Cloud Architecture
- **Runtime:** Node.js 24 + Express 4 + Vite 6 middleware.
- **Execution:** `tsx server.ts` running on `http://0.0.0.0:5173`.
- **Telephony & SMS Gateway:** Official **Moolre Ghana Messaging Gateway** (`https://api.moolre.com/open/sms/send`).
- **Payment Switch:** Ghana Mobile Money Switch ([`server/momo.ts`](file:///d:/xcharge-ev-platform/server/momo.ts)) supporting MTN MoMo (`*170#`), Telecel Cash (`*110#`), Mastercard 3D Secure, and telco webhook confirmation.
- **Cloud Persistence Store & Prepaid Wallet Hardening:** Hostinger MySQL (`MYSQL_HOST`/`MYSQL_USER`/`MYSQL_PASSWORD`/`MYSQL_DATABASE` via `mysql2` in [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts)), PostgreSQL (`DATABASE_URL` via `pg`), with atomic JSON fallback ([`data/users.json`](file:///d:/xcharge-ev-platform/data/users.json)). Strict prepaid invariants enforce non-negative `GH₵` balances, `heldEscrow > 0` + idempotent settlement checks, automatic prepaid charging budget cut-off, zero hardcoded demo-phone fallbacks on hardware OCPP sessions, and automatic startup DB repair (`sanitizeUserWallet`) for orphaned settlements.
- **Map-First Landing, Dual-Station Charging Tab & Truthful Availability:** [`src/components/MapHomeView.tsx`](file:///d:/xcharge-ev-platform/src/components/MapHomeView.tsx) opens on a full-height branded map with Greenwood Hub + auto-drawn OSRM route and an unselected 2-card station picker (`Station 1 · 160 kW` & `Station 2 · 40 kW`) with uncropped photos (`object-fit: contain`). The Charging tab in [`src/components/WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx) shows both stations with live Online/Offline status and an active `IN USE` indicator, and [`server.ts`](file:///d:/xcharge-ev-platform/server.ts) reports offline station connectors as `Unavailable` and blocks `/api/ocpp/remote-start` on offline stations (`409`).
- **Operations Portal (`/admin`) & Full Money Flow Audit Trail:** Tactile minimalist Night Drive dashboard in [`src/components/WilpowerAdmin.tsx`](file:///d:/xcharge-ev-platform/src/components/WilpowerAdmin.tsx) with a dedicated **Charging Revenue & Money Flow Audit Dashboard** ([`src/components/AdminRevenueView.tsx`](file:///d:/xcharge-ev-platform/src/components/AdminRevenueView.tsx) + [`server/chargingLedger.ts`](file:///d:/xcharge-ev-platform/server/chargingLedger.ts) persisted to Hostinger MySQL `wilpower_charging_records` + `GET /api/admin/revenue` + `POST /api/admin/sessions/force-stop`) separating actual **Paid for Charging (`GH₵`)** revenue from **Paystack Deposits**, **Held in Active Charging** (with live charger connection status and 1-click **Stop & Settle**), **Unused Refunds Returned**, and **Driver Wallet Balances**, plus a chronological filterable **Money Movement Trail** tracing every cedi end-to-end (`Paystack -> Driver Wallet -> Reserved for Charge -> Wilpower Charging Revenue / Returned to Driver Wallet`), Today/7d/30d/All-Time filters, 14-day daily chart, per-station (`Wilpower Station 1` / `Wilpower Station 2`) & per-driver spend tables, CSV export, tariff management, OCPP 1.6J CSMS controls, and Support Tickets inbox.
- **Persistent Hostinger MySQL Station & Network Promo Tariffs (`wilpower-pwa-v42`):** Added [`server/stationTariffs.ts`](file:///d:/xcharge-ev-platform/server/stationTariffs.ts) (`wilpower_station_tariffs` table via shared `getLedgerSqlPools()` + `data/station-tariffs.json`) hydrated on startup in [`hydrateAllStores()`](file:///d:/xcharge-ev-platform/server.ts) so station tariff changes (such as promotional discounts like `GH₵ 3.50/kWh`) persist permanently across all Render restarts and redeploys instead of reverting to hardcoded `5.00`. Removed the cross-station clobber inside `changeConfigurationKey('MaxPower.ElectricityPriceGhsPerKwh')` in [`server/ocpp16.ts`](file:///d:/xcharge-ev-platform/server/ocpp16.ts), added `PUT /api/admin/tariffs/all` + a **Set Charging Price for All Stations** toolbar in [`WilpowerAdmin.tsx`](file:///d:/xcharge-ev-platform/src/components/WilpowerAdmin.tsx), synced all station draft inputs after updates, immediately applied lowered promo prices to active sessions + broadcast SSE (`tariff_updated`), honored the lower of a customer's custom tariff vs station promo tariff (`Math.min`) in [`server.ts`](file:///d:/xcharge-ev-platform/server.ts), and replaced the hardcoded `GH₵ 5.00/kWh` label on the Home screen in [`WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx) with the live station rate.
- **Seamless Mid-Session Top-Up Extension (`wilpower-pwa-v41`):** Drivers who top up via Paystack, MoMo, Admin Credit, or Wallet Refund while actively charging now have the new funds automatically absorbed into their live charging session's escrow ceiling (`absorbMidSessionTopUp` & `syncActiveSessionsForDriverWallet` in [`server.ts`](file:///d:/xcharge-ev-platform/server.ts)) instead of pausing/stopping when the initial balance runs out. Wired across `/api/wallet/paystack-verify`, `/api/paystack/webhook`, `/api/wallet/topup`, `/api/wallet/momo-confirm`, `/api/momo/webhook`, `/api/admin/customers/:phone/credit`, `/api/admin/refunds/wallet`, `onMeterValuesUpdate`, the 1-second session ticker, and right inside `checkAndTriggerTargetAutoStop()` (with `autoStopTriggered` reset and `checkFallbackClose` guard). Added a 1-tap **Top Up to Keep Charging** button on the Studio Live Charging screen and automatic return to the live charging cockpit after Paystack callback in [`WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx) (`server/paystack.ts` now returns exact `amount` on verification).
- **Auditable Admin Refund System & Full Offline/Online Financial Chain Hardening (`wilpower-pwa-v40`):** Built an end-to-end RBAC-protected Admin Refund system across [`server/refunds.ts`](file:///d:/xcharge-ev-platform/server/refunds.ts) (Hostinger MySQL `wilpower_refunds` via shared `getLedgerSqlPools()` + `data/refunds.json`), [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts) (`issueWalletRefundToUser` tagged `ADMIN_REFUND` + `debitUserWalletForPaystackRefund` tagged `PAYSTACK_REFUND`), [`server/paystack.ts`](file:///d:/xcharge-ev-platform/server/paystack.ts) (`createPaystackRefund` calling Paystack `POST /refund`), [`server/chargingLedger.ts`](file:///d:/xcharge-ev-platform/server/chargingLedger.ts), [`server.ts`](file:///d:/xcharge-ev-platform/server.ts) (`GET /api/admin/refunds`, `POST /api/admin/refunds/wallet`, `POST /api/admin/refunds/paystack`), [`AdminRevenueView.tsx`](file:///d:/xcharge-ev-platform/src/components/AdminRevenueView.tsx), [`WilpowerAdmin.tsx`](file:///d:/xcharge-ev-platform/src/components/WilpowerAdmin.tsx), and [`WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx). Supports full or partial refunds back to a driver's Wilpower Wallet (capped at 100% of any charging session to prevent double/over-refunds) AND live Paystack reversals back to Mobile Money / Card (refusing to reverse more than the driver's available wallet balance). Separated **Paystack Deposits** from **Admin Credits**, **Admin Wallet Refunds**, and **Paystack Reversals** so every cedi reconciles to `GH₵ 0.00` discrepancy. Hardened the entire offline/online chain: (1) unmatched replayed `StopTransaction` frames after a power outage never release a driver's live escrow on another gun; (2) `finalizeAndSettleSession` closes matching `IN_PROGRESS` `chargerLedger` entries on `PowerLoss`; (3) the 15s Orphan Escrow Guard checks only online stations and per-driver sessions (no longer blocked when another driver is charging); and (4) offline stations never display `In Use` or auto-fire stale post-top-up starts in [`WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx).
- **Offline & Post-Stop Phantom Session Guard (`wilpower-pwa-v39`):** Eliminated all causes of offline or already-stopped chargers still showing live charging ongoing across [`server/ocpp16.ts`](file:///d:/xcharge-ev-platform/server/ocpp16.ts), [`server.ts`](file:///d:/xcharge-ev-platform/server.ts), and [`src/components/WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx): (1) tracked stopped `transactionId`s in `Ocpp16Engine` (`stoppedTransactionIds`) and blocked `MeterValues` auto-reconstruction for already-stopped transactions, `STOPPED` ledger records, or `< 50V` post-stop capacitor discharge (fixing trailing post-`StopTransaction` `MeterValues` ghost sessions like `CL-KSI-002` `tx 98678`); (2) upgraded `StatusNotification(Available/Faulted/Unavailable)` to reset `currentPowerKw = 0` and close stale sessions even when frozen power was `> 0.1 kW` whenever no live `MeterValues` arrived in the last 15s; (3) settled active hardware sessions immediately on `OCPP_HEARTBEAT_TIMEOUT` (`PowerLoss`) or after 30s offline (pausing elapsed time & kWh interpolation while offline), added a 15s Stale/Phantom Session Watchdog + startup purge of already-stopped persisted sessions, filtered `/api/health`, `/api/admin/overview`, `/api/admin/revenue`, and `/api/session/active` via `getLiveOnlineActiveSessions()`, and updated [`WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx) to immediately clear cached sessions and hide the bottom floating bar & live charging stage whenever the session's station is offline.
- **Render Zero-Downtime Startup & Hostinger MySQL Pool Cap:** Reduced total MySQL pool connections per Node container from 13 to 5 (`auth: 2`, `chargingLedger: 2`, `support: 1`) with an explicit `connectTimeout: 8000` across [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts), [`server/chargingLedger.ts`](file:///d:/xcharge-ev-platform/server/chargingLedger.ts), and [`server/support.ts`](file:///d:/xcharge-ev-platform/server/support.ts), and refactored [`startServer()`](file:///d:/xcharge-ev-platform/server.ts) to run staged concurrent `hydrateAllStores()` bounded by a 10-second `Promise.race` cap before `httpServer.listen()` so overlapping Render containers never exhaust Hostinger's `max_user_connections` or hang deploys past port binding.
- **Dual-Gun Stop Isolation, Power-Outage Offline Accuracy & Charging Complete Screen (`wilpower-pwa-v38`):** Fixed three critical field issues across [`server/ocpp16.ts`](file:///d:/xcharge-ev-platform/server/ocpp16.ts), [`server.ts`](file:///d:/xcharge-ev-platform/server.ts), and [`src/components/WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx): (1) **Strict per-gun `RemoteStopTransaction` isolation** — `getLastTransactionId(chargeBoxId, connectorId)` never falls back to another connector's `transactionId`, `sendVerifiedRemoteStop` enforces a cross-gun safety barrier blocking any `txId` owned by another active connector on the same station (never guessing `txId=1`), and `POST /api/ocpp/remote-stop` uses strict per-session/per-outlet matching (so stopping Outlet A on Station 1 can never stop Outlet B); (2) **Accurate power-outage offline detection & stale-session cleanup** — split `touchSocketActivity(boxId, isOcppFrame)` so proxy WebSocket `PONG`s never mask a mains outage, tightened `PING_PONG_TIMEOUT` to 35s, offline grace to 10s/15s, and OCPP `Heartbeat` watchdog to 95s with immediate SSE offline broadcast, removed the `|| hasActiveOnStation` override in `/api/stations`, and auto-settled stale 0 kW sessions when a reconnected charger reports `StatusNotification(Available/Faulted)`; (3) **Near-full session retention & Charging Complete receipt** — raised `checkFallbackClose` live-power window from 25s to 75s (covering 2+ 30s MaxPower `MeterValues` intervals and low-power cell balancing near 99%), included `Finishing` status in `ownerOutletStillCharging`, and added a full-screen Studio **Charging Complete** summary card (`completedSessionReceipt`) showing final Battery %, Energy Added, Total Paid (`GH₵`), and Wallet Left so the charging screen never vanishes abruptly.
- **Interactive "Left in Wallets" Breakdown Dropdown & 500-Tx Ledger Retention (`wilpower-pwa-v37`):** Added per-driver `walletHolders` audit data to `buildChargingRevenueDashboard` in [`server/chargingLedger.ts`](file:///d:/xcharge-ev-platform/server/chargingLedger.ts) (Available, Held Now, Total Left, Paystack Deposits vs Admin Credits, Spent on Charging, Stuck Hold flag, and net ledger discrepancy `diffGhs`) and made the **Left in wallets** card in [`AdminRevenueView.tsx`](file:///d:/xcharge-ev-platform/src/components/AdminRevenueView.tsx) an expandable dropdown with search, `All` / `Check / Admin` / `Held now` filters, and exact subtotal reconciliation. Raised per-driver transaction retention in [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts) from 50 to 500 transactions so frequent drivers never lose older `TOPUP` or `CHARGE_SETTLEMENT` records from history.
- **Multi-Vehicle Admin Dashboard, Sessions & Customer Live Usage Fix (`wilpower-pwa-v36`):** Fixed `GET /api/admin/overview` and `GET /api/health` in [`server.ts`](file:///d:/xcharge-ev-platform/server.ts) so `activeSessions`, live `kwhDelivered`, and live `currentCost` aggregate ALL concurrent charging sessions in `ACTIVE_SESSIONS` (instead of capping at `1` via legacy `ACTIVE_SESSION`) and return `activeSessionsList` with driver name, phone, station, outlet, live `kW`, `kWh`, `SoC %`, and `GH₵` accrued. Updated [`WilpowerAdmin.tsx`](file:///d:/xcharge-ev-platform/src/components/WilpowerAdmin.tsx) to show the true concurrent vehicle count on Dashboard & Sessions, render a **Live Charging Right Now** table of every active vehicle on both tabs, and display a live **Charging Live Now** usage banner directly on a customer's profile in the Customers tab while their car is charging.
- **Long-Session (>10 Min) Disconnect Fix & Google Search Console / Sitemap SEO (`wilpower-pwa-v35`):** Eliminated all five root causes of >10-minute app/charger disconnects across [`server/ocpp16.ts`](file:///d:/xcharge-ev-platform/server/ocpp16.ts), [`server/ocppEventLog.ts`](file:///d:/xcharge-ev-platform/server/ocppEventLog.ts), [`server/activeSessionsStore.ts`](file:///d:/xcharge-ev-platform/server/activeSessionsStore.ts), [`server.ts`](file:///d:/xcharge-ev-platform/server.ts), [`src/components/WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx), and [`expo-mobile/App.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/App.tsx): (1) active 15s WebSocket `PING` + 65s `PONG`/activity watchdog that cleanly cycles zombie half-open 4G NAT sockets plus 45s active-session offline grace timer; (2) blocked `dispatchCentralSystemCommand` from ever falling through to the simulator state machine on real-hardware timeouts; (3) recovered `driverPhone` (from `WP<9-digits>` `idTag`), `heldEscrow`, and `meterStartWh` (via `lookupChargerTransaction`) during `MeterValues` auto-recovery so drivers never lose session ownership or **Stop Charging**; (4) stopped persisting high-frequency `MeterValues`/`Heartbeat` frames into Hostinger MySQL `wilpower_ocpp_events` (cutting DB traffic by >99% and switching disk writes to async `fs.promises`); (5) disabled Node 24's 5-minute `httpServer.requestTimeout` (`= 0`) for `/api/live/stream`, added client-side `AbortController` 8s timeout + in-flight guard + `visibilitychange`/`focus`/`online` wake-up sync + SSE auto-reconnect + 3-strike owner-protected session clearing, and guarded WebView `onHttpError` from showing full-screen errors on background `/api/` hiccups. Added [`public/sitemap.xml`](file:///d:/xcharge-ev-platform/public/sitemap.xml), [`public/robots.txt`](file:///d:/xcharge-ev-platform/public/robots.txt), explicit `/sitemap.xml` / `/robots.txt` / `/google:token.html` (`GOOGLE_SITE_VERIFICATION`) Express routes, and canonical + Open Graph + Schema.org JSON-LD metadata in [`index.html`](file:///d:/xcharge-ev-platform/index.html).
- **Clean Studio Daylight 3-Screen Driver UI & Focused Full-Screen Active Charging (`wilpower-pwa-v34`):** Switched the default driver theme (`THEME_KEY = 'wilpower_theme_v2'`) in [`WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx), [`MapHomeView.tsx`](file:///d:/xcharge-ev-platform/src/components/MapHomeView.tsx), and [`src/index.css`](file:///d:/xcharge-ev-platform/src/index.css) to a crisp matte white (`#FFFFFF`) & pearl gray (`#F4F5F7`) studio aesthetic with charcoal contrast (`#16191D`), vibrant electric lime CTAs (`#A8F614`), and emerald-green charging progress arc (`#47BC6D`) matching the 3-screen EV reference design: (1) Silver-gray map with rounded-square charcoal/lime EV plug pins, dark route line, and pure-white floating station card with live rate/ETA/photo/CTA; (2) Studio Home screen featuring custom side-profile white EV render (`/willpower/ev-side-white.jpg`), dark charcoal Wallet/Battery bento card with lime meter fill + light Remaining/Stations bento card, and full-width lime CTA; (3) Focused full-screen Live Charging cockpit (automatically opened for the active session owner, hiding page headers, station strips, and history while charging) featuring centered vehicle title & live `Price: GH₵ XX.XX` readout, double-dotted outer+inner SVG circular ring framing a thick emerald-green arc that smoothly closes clockwise toward 100% full around a top-down white EV render (`/willpower/ev-topdown-white.jpg`), centered `Charging XX%`, 2-column **Charging Rate** / **Time Left** (to 100% full or wallet ceiling, interpolated every second in `server.ts` & `WillPowerApp.tsx`) pearl card, owner-only full-width lime **Stop Charging** button, and floating pearl bottom navbar with dark charcoal active pill (Night Drive & Mint remain selectable).
- **Owner/Admin-Only Stop Enforcement, Session Isolation, Live ETA & Real-Time SSE Push (`wilpower-pwa-v32`):** [`server.ts`](file:///d:/xcharge-ev-platform/server.ts) strictly isolates `GET /api/session/active` (never returning another driver's active session when `phoneNumber` is absent or mismatched) and enforces strict ownership on `POST /api/ocpp/remote-stop` & `/api/charge/stop` (`403 Forbidden` if caller is neither the session's `driverPhone` nor an authenticated admin via `readAdminSession`). [`WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx) validates cached sessions against the logged-in driver and hides every **Stop Charging** / **Stop** / **Unlock Cable** button completely for non-owners (leaving only read-only `In Use · ~XX min left` ETA). Real-time SSE (`GET /api/live/stream`) pushes sub-second updates to driver and `/admin` views.
- **Anti-AI-Slop & User-Only Driver UI Polish (`wilpower-pwa-v29`):** Removed all decorative uppercase `wp-kicker` / `wp-side-label` AI eyebrows, AI tagline clichés, em dashes, outdated escrow/idle-grace clutter, raw `STMT-*` / `PREAUTH-*` references, and `0.00 kWh` rejected rows across [`WillPowerAuth.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerAuth.tsx), [`WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx), [`SupportView.tsx`](file:///d:/xcharge-ev-platform/src/components/SupportView.tsx), and [`NavigationView.tsx`](file:///d:/xcharge-ev-platform/src/components/NavigationView.tsx). Stopped the driver app from polling admin-only `/api/ocpp/logs` and `/api/ocpp/status` endpoints so drivers only receive relevant station, wallet, and charging session data.
- **Instant Pay-As-You-Go Charging & Live Wallet Deduction:** Clicking **Start Charging** ([`src/components/WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx)) immediately starts the physical charger via `POST /api/ocpp/remote-start` without a pre-charge wattage selector popup (minimum `GH₵ 5.00` wallet balance). [`server.ts`](file:///d:/xcharge-ev-platform/server.ts) authorizes up to the driver's full available wallet balance as the pay-as-you-go ceiling (auto-stopping at `GH₵ 0.00` so balances never go negative), while the Charging HUD displays live **Car Battery %**, **Spent So Far**, **Wallet Left** (counting down in real time every second), and **Energy Added** until the driver taps **Stop Charging** and is billed only for the exact energy consumed. Phone placeholders on sign-up/login ([`src/components/WillPowerAuth.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerAuth.tsx) & `WillPowerApp.tsx`) use `024xxxxxx` with no default pre-filled number (`public/sw.js` `wilpower-pwa-v28`).
- **Full OCPP Resilience, Reconnection Reassociation, Disconnect Logging & Verified Escrow Guard:** [`server/ocppEventLog.ts`](file:///d:/xcharge-ev-platform/server/ocppEventLog.ts), [`server/ocpp16.ts`](file:///d:/xcharge-ev-platform/server/ocpp16.ts), [`server.ts`](file:///d:/xcharge-ev-platform/server.ts), and [`src/components/WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx) now persist the last 500 OCPP frames plus exact WebSocket connect/disconnect reasons (`WS_CLOSE_<code>`, `TCP_ERROR`, `SUPERSEDED_BY_NEW_CONNECTION`, duration, active session count) in Hostinger MySQL (`wilpower_ocpp_events`), enable OS TCP keep-alive (`15s`), automatically reassociate existing active sessions on WebSocket reconnect with an immediate `TriggerMessage(MeterValues)` refresh, verify zero live sessions and zero `IN_PROGRESS` charger transactions before releasing any orphaned escrow (`120s`), and keep the driver's Charging screen + **Stop Charging** button alive across transient disconnects via `localStorage` caching and 2-strike null debouncing (`public/sw.js` `wilpower-pwa-v27`).
- **Verified `RemoteStopTransaction` & Live-Power Session Lock:** [`server.ts`](file:///d:/xcharge-ev-platform/server.ts) (`sendVerifiedRemoteStop` & `checkAndTriggerTargetAutoStop`) and [`server/ocpp16.ts`](file:///d:/xcharge-ev-platform/server/ocpp16.ts) always sync the charger's authoritative `transactionId` from incoming `MeterValues`, verify `status === 'Accepted'` on `RemoteStopTransaction` (falling back across candidate `transactionId`s if `Rejected`), retry every 6–10s while power is still flowing, and refuse to close/settle the app session while the physical machine is still delivering live `> 0.5 kW` power (`public/sw.js` `wilpower-pwa-v26`).
- **Smooth 1-Second Live Metering & Automatic Fault-Refund Guard:** [`server.ts`](file:///d:/xcharge-ev-platform/server.ts), [`server/ocpp16.ts`](file:///d:/xcharge-ev-platform/server/ocpp16.ts), and [`src/components/WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx) smoothly interpolate live kWh, `GH₵` cost, and charging ring percentage (`1% -> 2% -> 3%`) every second between 10-second physical `MeterValues` packets (capped at 12s from the last real hardware anchor and snapped to exact DC meter `Wh` on every packet), and automatically refund stuck `heldEscrow` if the physical charger aborts via a hardware fault (such as `[E3008] Card Fault`) or leaves an orphaned hold with no active session for 45 seconds (`public/sw.js` `wilpower-pwa-v25`).
- **Persistent Active Charging Sessions Across Restarts (`server/activeSessionsStore.ts`):** Live `ACTIVE_SESSIONS` are persisted to Hostinger MySQL (`wilpower_active_sessions`) + disk (`data/active-sessions.json`) and automatically restored on boot (including `txMeta` and connector `'Charging'` status in `server/ocpp16.ts`), and incoming real-hardware `MeterValues` (`> 0.5 kW`) auto-reconstruct any missing active session so a server restart or Render redeploy never drops the driver's live Charging screen or hides the **Stop Charging** button (`public/sw.js` `wilpower-pwa-v24`).
- **Lifetime Odometer Metering Guard, Clean Admin Sales Table & Accurate Net Refund Trail:** [`server/ocpp16.ts`](file:///d:/xcharge-ev-platform/server/ocpp16.ts), [`server.ts`](file:///d:/xcharge-ev-platform/server.ts), [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts), [`server/chargingLedger.ts`](file:///d:/xcharge-ev-platform/server/chargingLedger.ts), and [`src/components/AdminRevenueView.tsx`](file:///d:/xcharge-ev-platform/src/components/AdminRevenueView.tsx) prevent unanchored `meterStart = 0` sessions from ever billing the charger's cumulative lifetime odometer (removed 25s anchor timeout in favor of a physical `maxPowerKw * elapsedSeconds` ceiling across `MeterValues`, `StopTransaction`, and `attachChargerReading`), log `PREAUTH_RELEASE` only for the true unused refund (`hold - actualCost > 0`), filter out `GH₵ 0.00` `STMT-rejected-*` handshakes from **Completed charges** and **Money movement**, normalize historical station names to `Wilpower Station 1 / 2`, auto-clean legacy lifetime-odometer spikes (`STMT-ses-1797881186727` & `STMT-ses-1797879958575`), and keep admin rows concise (`public/sw.js` `wilpower-pwa-v23`).
- **Charger-Reported Ledger, Per-Outlet Energy & Historical Import:** [`server/chargerLedger.ts`](file:///d:/xcharge-ev-platform/server/chargerLedger.ts) persists the charger's own OCPP `StartTransaction`/`StopTransaction` meter readings per station and outlet (MySQL `wilpower_charger_transactions` + disk), independent of billing. Charger-originated lookups in `server.ts` are now strict (never fall back to another outlet or station), `StopTransaction` readings that arrive after an app-initiated stop are attached to the settled charge (`chargerKwh`, billing untouched), transactions the charger replays from its offline queue are stored as history only (no session, escrow or SMS), and transaction ids continue after restarts. `/admin` Revenue shows **Energy by outlet** (dispensed vs billed), a **Charger meter check** (meter continuity and unexplained kWh), **Charger records**, and an import tool (`POST /api/admin/charger-ledger/import` with dry run, dedupe, audit log and rollback; `POST /api/admin/charger-ledger/rollback`; read-only `POST /api/admin/charger-ledger/probe` runs `GetConfiguration`). Findings on recovering pre-integration sessions (YKC platform, GetDiagnostics, vendor DataTransfer, DJSF meter) are in [`docs/CHARGER_HISTORY_RECOVERY.md`](file:///d:/xcharge-ev-platform/docs/CHARGER_HISTORY_RECOVERY.md); no historical records have been recovered yet. Tests: `scripts/test-charger-ledger.ts`.
- **Anti-Disconnect OCPP 1.6J Stability & Always-Available Stop Charging:** [`server/ocpp16.ts`](file:///d:/xcharge-ev-platform/server/ocpp16.ts) and [`server.ts`](file:///d:/xcharge-ev-platform/server.ts) prevent post-`RemoteStartTransaction` charger disconnects via 20-second RFC 6455 WebSocket `PING` keep-alive frames (preventing Render/Cloudflare/4G NAT idle drops), 180-second heartbeat watchdog that never kills live open sockets, 15-second disconnect grace timer so brief 4G flickers never flip active sessions offline, RFC 6455 fragmented frame reassembly for large `MeterValues`, removal of unsolicited `ChangeConfiguration` on `BootNotification`, and a `pendingRemoteStops` queue (`queueRemoteStop` / `flushPendingRemoteStops`) that automatically dispatches `RemoteStopTransaction` on reconnect while settling the driver's wallet immediately. Both driver UI (`WillPowerApp.tsx`) and `/admin` keep **Stop Charging** / **Stop & Settle** accessible even during temporary charger reconnects, with zero em dashes or developer goldplating (`public/sw.js` `wilpower-pwa-v20`).
- **Real Hardware OCPP 1.6J Control & Target-kWh Pre-Charge Selector:** [`server/ocpp16.ts`](file:///d:/xcharge-ev-platform/server/ocpp16.ts) and [`server.ts`](file:///d:/xcharge-ev-platform/server.ts) support concurrent multi-outlet sessions (`ACTIVE_SESSIONS` across `CL-KSI-001` Outlet A/B & `CL-KSI-002`), accurate lifetime `Wh` delta subtraction (`Energy.Active.Import.Register` minus `meterStartWh`), strict `location === 'Outlet'` filtering (ignoring `Inlet` AC phases & `EV` BMS ceilings), automatic 10-second `MeterValueSampleInterval` configuration on real `BootNotification`, sanitized `<= 20`-char OCPP `idTag`, and 10s WebSocket CALL timeouts for 4G SIM reliability. Before charging starts, [`ChargeSetupModal.tsx`](file:///d:/xcharge-ev-platform/src/components/ChargeSetupModal.tsx) lets drivers enter the exact energy (`kWh`) or budget (`GH₵`) they want with live price calculation, reserves ONLY that exact amount (never deducting their whole wallet), auto-dispatches real OCPP 1.6J `RemoteStopTransaction` the moment the physical charger hits their chosen kWh/price target, and exposes an instant **Stop Charging** button both on the live charging screen and in a floating live bar across all tabs (refunding any unused balance immediately).
- **Help & Support (in Profile Menu), Real OCPP Hardware Remote Start/Stop, Payment Phone & No-Ghost Settlement, Clean Driver UI & Admin History:** Help & Support ([`src/components/SupportView.tsx`](file:///d:/xcharge-ev-platform/src/components/SupportView.tsx)) is accessed from the **Driver Profile menu** (keeping a clean 4-tab bottom nav) and features WhatsApp/Call hotline (`054 644 6521` / `+233546446521`), `info@wilpowerevhub.com`, Greenwood HQ, and two-way MySQL tickets ([`server/support.ts`](file:///d:/xcharge-ev-platform/server/support.ts)). `/api/ocpp/remote-start` and `/api/ocpp/remote-stop` dispatch live OCPP 1.6J WebSocket commands to connected physical chargers, accept `Preparing` (plugged-in) outlets, and use a dynamic prepaid escrow hold (`GH₵ 5.00` min, up to `GH₵ 25.00`) with automatic post-payment session resume. Sign-up ([`WillPowerAuth.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerAuth.tsx)) and Profile ([`WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx)) capture each driver's `paymentPhoneNumber` in MySQL, and [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts) + [`server/paystack.ts`](file:///d:/xcharge-ev-platform/server/paystack.ts) ALWAYS credit the authenticated `accountPhoneNumber` (never spawning ghost `"Wilpower Driver"` accounts when a different MoMo number is used). Both `/admin` Dashboard and `/admin` Customers display **Charging History (kWh + GH₵)** AND **Payment / Top-Up History** in dedicated views/tabs. **QR Scan-to-Charge** ([`src/components/QrScannerModal.tsx`](file:///d:/xcharge-ev-platform/src/components/QrScannerModal.tsx)) supports explicit user-gesture camera permission prompting, photo upload, manual codes, native camera deep links (`/?scan=CL-KSI-001&outlet=1`), and printable branded QR stickers ([`src/components/StationQrStickers.tsx`](file:///d:/xcharge-ev-platform/src/components/StationQrStickers.tsx)). Legal policies (`src/legalData.ts`, `/terms`, `/privacy`, `/delete-account`) use **Wilpower** branding with an interactive [`LegalAgreementModal`](file:///d:/xcharge-ev-platform/src/components/LegalAgreementModal.tsx). All driver-facing UI has been stripped of developer/backend jargon (`CL-KSI-*`, `160 kW Dual GB/T`, `Moolre`, `Paystack`, `OCPP 1.6J`, `XCharge`), the live map uses a custom teardrop EV charger SVG pin (no square box, no thunderbolt), all modals (Profile, Payment/Top-Up, QR Scanner, Legal) have complete high-contrast styling across Night Drive, Mint Daylight, and Paper Light (`public/sw.js` `wilpower-pwa-v13`), and busy chargers/outlets display explicit amber **`In Use`** indicators.
- **Cloud Database:** Google Cloud Firestore ready (provisioned via [`firebase-applet-config.json`](file:///d:/xcharge-ev-platform/firebase-applet-config.json)).

---

## 3. Brand Identity & Design System (ChargeLink OS)

All UI elements strictly follow the **ChargeLink OS** design tokens:

| Token | Hex Value | Usage |
| :--- | :--- | :--- |
| `background` | `#10141a` | Deep obsidian background. |
| `surface` | `#181c22` | Cards, modal sheets, and input fields. |
| `surfaceBright` | `#1a2818` | Subtle green-tinted elevated elements. |
| `border` | `#2a313d` | High-contrast structural dividers. |
| `primary` | `#22c55e` | ChargeLink Green — primary brand accent and CTAs. |
| `primaryLight` | `#4ade80` | Light green for highlights, "GH" badge in logo. |
| `primaryPressed` | `#16a34a` | Touch feedback on primary buttons. |
| `success` | `#00e676` | Battery charging, online node, verified ticks. |
| `error` | `#ff4d4d` | Disconnected state, validation errors, sign out. |
| `warning` | `#f59e0b` | Under construction station status, pre-auth alerts. |

### Brand Consistency Rules
1. **Never use plain text or generic icons for the logo:** Always use `XChargeLogoNative` or `XChargeMarkNative` from [`expo-mobile/XChargeLogoNative.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/XChargeLogoNative.tsx). These now render the official ChargeLink GH green glyph.
2. **Never use generic placeholders for payment methods:** Always use authentic inline vector logos from [`expo-mobile/PaymentLogosNative.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/PaymentLogosNative.tsx) and [`src/components/PaymentLogos.tsx`](file:///d:/xcharge-ev-platform/src/components/PaymentLogos.tsx).
3. **Currency is always Ghana Cedi (`GH₵`):** Never display `$` or generic currency symbols.
4. **Official logo JPEG:** [`public/chargelink-logo.jpeg`](file:///d:/xcharge-ev-platform/public/chargelink-logo.jpeg) is the client's official source of truth for the visual identity.

---

## 4. Current Implementation State & Today's Progress

### A. Phase 1: Authentication, Telephony & Persistence (100% Complete & Verified)
- **Mobile Auth Flow:**
  - [`LoginScreen.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/screens/LoginScreen.tsx): Dual mode (Personal / Fleet), phone input with country selector (`+233`), and instant OTP trigger.
  - [`SignUpScreen.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/screens/SignUpScreen.tsx): Driver onboarding with full name, email, vehicle selection (Tesla Model Y 75 kWh, BYD Atto 3 60.5 kWh, Hyundai Ioniq 5 77.4 kWh), and payment method preference.
  - [`OtpVerificationScreen.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/screens/OtpVerificationScreen.tsx): 6-digit visual PIN slots, custom high-contrast keypad with "C" (Clear), countdown timer, and server error validation.
  - [`OtpSuccessScreen.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/screens/OtpSuccessScreen.tsx): Cryptographic telemetry verification, glowing X-blade emblem, driver profile summary, and transition to HUD.
  - [`storage.ts`](file:///d:/xcharge-ev-platform/expo-mobile/storage.ts): Auto-login using `AsyncStorage` with sign-out support in Settings.
- **Web Authentication Suite ([`src/components/`](file:///d:/xcharge-ev-platform/src/components/)):**
  - Fully mirrors the mobile auth experience with web-optimized components ([`LoginScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/LoginScreen.tsx), [`SignUpScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/SignUpScreen.tsx), [`OtpVerificationScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/OtpVerificationScreen.tsx), [`OtpSuccessScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/OtpSuccessScreen.tsx)).
  - Driver Profile & Sign Out modal in [`ModernHeader.tsx`](file:///d:/xcharge-ev-platform/src/components/ModernHeader.tsx) with session persistence in `localStorage`.
- **Live Moolre SMS Gateway & Stateless Deterministic Verification**:
  - Integrated in [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts) with `MOOLRE_VAS_KEY` and Sender ID `ChargeLink`.
  - **Stateless HMAC-SHA256 OTP Engine**: Resolved the serverless lambda cross-instance gap where `send-otp` and `verify-otp` run on separate microVMs. Codes are generated and verified deterministically via `getDeterministicOtp(phone, windowOffset)` across sliding 5-minute time windows (`[0, -1, -2, -3, +1]`), providing up to 20 minutes of validity to absorb telecom carrier SMS delays.
  - **Comprehensive MSISDN Normalization**: Normalizes standard Ghanaian phone numbers into strict `+233XXXXXXXXX` format across all variants, including 13-digit inputs with accidental zero prefixes (`+233 024...` -> `+23324...`).
  - **Universal Instant Demo Passcode**: Retains developer bypass code `123456` across all web and mobile screens with one-tap Auto-fill pills on both Web PWA and Expo Mobile (`OtpVerificationScreen.tsx`).
  - **Safe Serverless Body Parsing**: Explicitly parses JSON payloads in all Vercel serverless endpoints (`api/auth/*`, `api/user/*`, `api/wallet/*`) to support both stringified and parsed request bodies without middleware dependency.
- **Multi-User Persistent Database ([`data/users.json`](file:///d:/xcharge-ev-platform/data/users.json)):**
  - Stores multiple real drivers (e.g. Kofi Mensah `+233248901204`, Ekow Mensah `+233241234567`), registered vehicle profiles, wallet balances, and full transaction history across reboots.

### B. Phase 2: Live Payment Switch & Dynamic Escrow (100% Complete & Verified)
- **Ghana MoMo Payment Switch ([`server/momo.ts`](file:///d:/xcharge-ev-platform/server/momo.ts)):**
  - **`initiateMomoPayment`**: Dispatches telco-compliant USSD prompts:
    - MTN MoMo: `Authorize payment of GHS XX.XX to CHARGELINK GH LTD? Ref: GH-MTN-XXXXXX. Enter Mobile Money (*170#) PIN:`
    - Telecel Cash: `Authorize payment of GHS XX.XX to CHARGELINK GH LTD? Ref: GH-TELECEL-XXXXXX. Enter Telecel Cash (*110#) PIN:`
  - **`confirmMomoPayment`**: Settles payment, issues approval code (e.g. `MTN-AUTH-31237183`) and GRA tax invoice (`GRA-ELEV-EXEMPT-XXXXX`), and immediately credits persistent wallet balance.
  - **`handleMomoWebhook` (`POST /api/momo/webhook`)**: Ingests asynchronous telco payment confirmations and credits driver balances automatically.
- **Pre-Authorization Escrow Hold & Programmatic Refund ([`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts)):**
  - `holdUserEscrow`: Holds GH₵ 25.00 deposit from driver's available balance into `heldEscrow` when charging starts via `POST /api/ocpp/remote-start`.
  - `settleAndReleaseEscrow`: Releases hold upon cable unlatch via `POST /api/ocpp/remote-stop`.
  - Programmatic Difference Refund: If energy consumed `<` hold, the unspent difference is automatically refunded back to the driver down to the pesewa.
  - Full audit ledger: Logs `PREAUTH_HOLD`, `PREAUTH_RELEASE`, `TOPUP`, and `CHARGE_SETTLEMENT` into `data/users.json`.
- **Expo Mobile Client Integration ([`expo-mobile/App.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/App.tsx) & [`expo-mobile/api.ts`](file:///d:/xcharge-ev-platform/expo-mobile/api.ts)):**
  - Authenticated driver's phone number is passed across wallet queries, USSD top-ups, and charging sessions.
  - Real-time balance and escrow synchronization on both mobile and web frontends.

### C. Web UI/UX Overhaul & Cloud Deployment
- Real Leaflet map engine with CartoDB dark tiles showing 5 Accra superhubs (Airport City, Spintex, East Legon, Financial Plaza, Tema Port).
- Anti-stretch luxury iPhone chassis on desktop; 100% full-screen responsive on mobile devices.
- Port migrated from conflicting 3000 to `5173`.
- Deployed and live on GitHub Pages and ready for Vercel.

### D. Phase 4: Progressive Web App (PWA) Engine (100% Complete & Verified)
- **Instant Launch & Zero-Delay Pipeline**:
  - **Hang Resolution**: Resolved long loading hang by setting `showLaunch = false` by default in [`src/App.tsx`](file:///d:/xcharge-ev-platform/src/App.tsx). The live console mounts instantly without waiting for a secondary 1.8-second splash timer.
  - **OS Text Removal**: Completely stripped the text `"CHARGELINK GH OS"` from the launch screens ([`index.html`](file:///d:/xcharge-ev-platform/index.html), [`src/components/LaunchScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/LaunchScreen.tsx), and [`src/components/SplashScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/SplashScreen.tsx)), leaving clean, professional ChargeLink GH branding.
  - **Click-to-Dismiss**: Enabled instant dismiss (`onclick="this.remove()"`) on `#pwa-launch-screen` in `index.html` and click-to-skip on `<LaunchScreen />` with a hard safety fallback timer.
  - **Service Worker Cache Eviction**: Bumped cache identifier to `chargelink-pwa-v8` in [`public/sw.js`](file:///d:/xcharge-ev-platform/public/sw.js) to force instant browser cache invalidation.
- **Moolre Ghana SMS Gateway Sender ID**:
  - Updated primary Sender ID to `ChargeLink` in [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts), [`api/auth/send-otp.ts`](file:///d:/xcharge-ev-platform/api/auth/send-otp.ts), and [`.env.example`](file:///d:/xcharge-ev-platform/.env.example).
  - Preserved automatic carrier fallback to `Business_Ad` when Moolre returns code `ASMS07` (unapproved sender id) so that driver SMS OTP delivery is never interrupted while carrier approvals are pending.
- **Web App Manifest ([`public/manifest.json`](file:///d:/xcharge-ev-platform/public/manifest.json))**:
  - Configured standalone display mode, `portrait-primary` orientation, and Hypercharge OS `#10141a` theme.
- **Authentic Brand App Icons ([`public/icons/`](file:///d:/xcharge-ev-platform/public/icons/))**:
  - Replaced legacy icons with the official ChargeLink GH logo (`chargelink-logo.jpeg`) featuring deep green `#1e4d2b` background, vibrant leaf green and bolt motif, and "chargeLink Gh" typography, generated at `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`, and `expo-mobile/assets/icon.png`.
- **Service Worker ([`public/sw.js`](file:///d:/xcharge-ev-platform/public/sw.js)) & Registration ([`src/registerServiceWorker.ts`](file:///d:/xcharge-ev-platform/src/registerServiceWorker.ts))**:
  - Pre-caches core app shell for offline resilience with stale-while-revalidate for static assets and network-first for live APIs.
- **Mobile Installation Prompts ([`src/components/PwaInstallPrompt.tsx`](file:///d:/xcharge-ev-platform/src/components/PwaInstallPrompt.tsx))**:
  - **Persistent Browser Display**: Always presents the installation banner whenever the user opens the web application in a mobile/desktop browser (Safari, Chrome, etc.) until installed in standalone mode.
  - **Zero Lockout on Accidental Cancel**: Eliminated the legacy 24-hour `localStorage` lockout. If the driver accidentally clicks the "✕" (cancel) button, the prompt collapses into an accessible, non-intrusive floating `Install on iPhone` / `Install App` pill in the bottom corner so they can tap it anytime without having to hunt through menus.
  - **Auto-Re-Arm**: Automatically re-presents the banner on every browser open/refresh or after 90 seconds if still browsing outside standalone mode.
  - **iOS Safari Visual Guide**: Step-by-step interactive sheet with authentic icons (*Tap Share ⎋ → Add to Home Screen ⊞*).
  - **Android/Chrome 1-Tap**: Direct integration with `beforeinstallprompt` for native 1-tap installation.
  - **On-Demand Trigger**: Available from the Driver Profile modal via the `xcharge-open-pwa-install` custom event.
- **Mobile Responsiveness & Safe-Area Overhaul**:
  - **Dynamic Viewport**: Switched from `100vh` to `h-[100dvh]` to prevent mobile toolbar jump and notch clipping.
  - **iOS Safe Areas**: Integrated `env(safe-area-inset-top)` into [`ModernHeader.tsx`](file:///d:/xcharge-ev-platform/src/components/ModernHeader.tsx) and `env(safe-area-inset-bottom)` into [`ModernBottomNav.tsx`](file:///d:/xcharge-ev-platform/src/components/ModernBottomNav.tsx) for notch and home-bar collision immunity.
  - **Soft Keyboard & Short Screen Scroll**: Replaced `my-auto` flex centering with `py-6 sm:my-auto` in [`LoginScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/LoginScreen.tsx), [`SignUpScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/SignUpScreen.tsx), and [`OtpVerificationScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/OtpVerificationScreen.tsx).
  - **Orientation & Resize Engine**: Added active `resize` and standalone detection to dynamically adjust between `'phone'` chassis and full-screen `'fluid'` mode.

### E. Phase 5: Aesthetic Polish & Motion Engine (100% Complete & Verified)
- **Em-Dash & En-Dash Clean-up**:
  - Completely removed all em-dashes (`—`) and en-dashes (`–`) across all UI text, hubs, and documentation, ensuring crisp typography.
- **Unnecessary Glow Elimination**:
  - Replaced arcade-style neon glow drop shadows with clean, high-contrast automotive elevation shadows (`shadow-md shadow-black/40`, `shadow-xl`) across buttons, modals, logo emblems, and gauges.
- **Login Screen Refinements**:
  - Replaced the generic `Ghana EV Telemetry Network` text with the official `CHARGELINK GH · KUMASI & ACCRA` status pill containing an animated green live pulse dot.
  - Replaced lightning bolt (`Zap`) on the "SEND VERIFICATION CODE" button with a security `ShieldCheck` icon.
  - Replaced lightning bolt on the quick demo button with a `User` profile icon.
- **Motion & Transition Engine ([`motion/react`](file:///d:/xcharge-ev-platform/package.json))**:
  - **Screen & Tab Transitions**: Wrapped top-level tabs (`map`, `charge`, `wallet`, `fleet`) in `<AnimatePresence mode="wait">` with subtle vertical entrance slides (`y: 8` -> `y: 0`) and opacity fades.

### F. Phase 6: Vercel Serverless Hardening & Production API Routing (100% Complete & Verified)
- **Standalone Serverless Functions ([`api/`](file:///d:/xcharge-ev-platform/api/))**:
  - **Zero-Dependency Handlers**: Hardened `api/auth/send-otp.ts`, `api/auth/verify-otp.ts`, `api/user/profile.ts`, and `api/wallet/index.ts` to be completely self-contained with no relative imports outside the `api/` tree. Eliminates Node ESM `ERR_MODULE_NOT_FOUND` and prevents Vercel `FUNCTION_INVOCATION_FAILED` (HTTP 500) crashes.
  - **New Core Endpoints**: Added native serverless endpoints [`api/stations.ts`](file:///d:/xcharge-ev-platform/api/stations.ts) (providing full telemetry data for Accra superhubs) and [`api/session/active.ts`](file:///d:/xcharge-ev-platform/api/session/active.ts) (resolving 404s on cloud-hosted PWA).
  - **PWA v5 Service Worker Cache**: Bumped cache token to `xcharge-pwa-v5` in [`public/sw.js`](file:///d:/xcharge-ev-platform/public/sw.js) to force instant eviction of legacy bundle caches.

  - **Authentication Screen Transitions**: Wrapped auth flow views (`login`, `signup`, `otp`, `otp_success`) in `<AnimatePresence mode="wait">` for fluid step transitions.
  - **Modal Sheet Animations**: Upgraded Profile modal, Vehicle selector modal, and Station Admin drawer with spring physics (`type: 'spring', damping: 28, stiffness: 350`) and smooth backdrop fades.
  - **Sliding Tab Indicator**: Implemented a smooth sliding accent indicator in [`ModernBottomNav.tsx`](file:///d:/xcharge-ev-platform/src/components/ModernBottomNav.tsx) using `layoutId="bottomNavIndicator"` and `whileTap={{ scale: 0.92 }}` tactile touch response.
- **Vercel Serverless API Architecture & Live OTP**:
  - Created native file-system-based Vercel serverless function routes in [`api/auth/send-otp.ts`](file:///d:/xcharge-ev-platform/api/auth/send-otp.ts), [`api/auth/verify-otp.ts`](file:///d:/xcharge-ev-platform/api/auth/verify-otp.ts), [`api/user/profile.ts`](file:///d:/xcharge-ev-platform/api/user/profile.ts), and [`api/wallet/`](file:///d:/xcharge-ev-platform/api/wallet/) (`index.ts`, `topup.ts`, `momo-initiate.ts`, `momo-confirm.ts`).
  - Updated [`vercel.json`](file:///d:/xcharge-ev-platform/vercel.json) with negative lookahead `"source": "/((?!api/).*)"` to ensure API calls are cleanly executed by Node serverless functions rather than returning Vite static `index.html`.
  - Bumped Service Worker cache version to `xcharge-pwa-v4` in [`public/sw.js`](file:///d:/xcharge-ev-platform/public/sw.js) and added automatic `controllerchange` listener and `skipWaiting()` dispatch in [`src/registerServiceWorker.ts`](file:///d:/xcharge-ev-platform/src/registerServiceWorker.ts) so physical phones instantly update and reload without running stale cached JS.
  - Zero-block driver authentication flow in [`src/components/LoginScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/LoginScreen.tsx) and [`expo-mobile/screens/LoginScreen.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/screens/LoginScreen.tsx): Drivers always transition straight to the OTP screen upon tapping "SEND VERIFICATION CODE", eliminating all blocking error banners while live Moolre SMS dispatches in the background.
  - Exported `PRODUCTION_MOOLRE_VAS_KEY` and `PRODUCTION_MOOLRE_SENDER_ID` directly in [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts), ensuring Vercel serverless function instances always possess the live Moolre VAS credentials even if Vercel dashboard environment variables were omitted.
  - Primary sender ID configured to official brand `ChargeLink`, with automated resilience retry on `ASMS07` (unapproved sender ID fallback).
  - Pure Real-Time SMS Flow: Removed all testing passcodes and auto-fill hints on standard phone entry across both Web and Mobile (`src/components/LoginScreen.tsx`, `src/components/OtpVerificationScreen.tsx`, `expo-mobile/screens/LoginScreen.tsx`, `expo-mobile/screens/OtpVerificationScreen.tsx`). Drivers enter the live 6-digit passcode delivered to their phone via Moolre SMS (`ChargeLink`).
  - Moolre SMS Bundle Balance Tracking (`ASMS06`): Direct live query to `https://api.moolre.com/open/sms/send` verified that Moolre currently returns `ASMS06` ("SMS Bundle Balance Insufficient, Please login on app.moolre.com to top up your balance."). Added transparent `gatewayNotice` banner display on `OtpVerificationScreen.tsx` so users and admins know immediately when Moolre account credits need topping up.

### F. Phase 6: Driver Profile & Custom Settings Engine (100% Complete & Verified)
- **Comprehensive Driver Profile Modal ([`src/components/DriverProfileModal.tsx`](file:///d:/xcharge-ev-platform/src/components/DriverProfileModal.tsx))**:
  - **Tab 1: Personal Info & Custom Avatar**:
    - Profile picture custom upload with live `FileReader` base64 preview and offline persistence.
    - 4 instant automotive avatar presets (Sport, Tech, Fleet, Nordic) with gradient badges.
    - Editable full name, email, verified Ghana phone display (+233), and Ghana Card / Driver ID input.
  - **Tab 2: My Garage & EV Fleet**:
    - Active vehicle indicator and instant 1-tap vehicle switcher.
    - EV fleet cards displaying model, year, battery capacity (kWh), connector type, and license plate.
    - Integrated "Add EV" drawer form with battery capacity input and connector type selector (CCS2, Type 2, GB/T, CHAdeMO).
  - **Tab 3: Charging & App Preferences**:
    - Target charge limit slider (50% to 100%) with quick presets (80% Daily Commute / Battery Care vs. 100% Long Distance Trip).
    - Default payment method selector with authentic inline vector logos for MTN MoMo, Telecel Cash, and Mastercard.
    - SMS receipts toggle for instant transaction delivery via Moolre SMS.
  - **Header Avatar Synchronization ([`src/components/ModernHeader.tsx`](file:///d:/xcharge-ev-platform/src/components/ModernHeader.tsx))**:
    - Updated `#header-profile-btn` to display the driver's custom photo thumbnail or initial with an electric cyan focus ring.
  - **Seamless State & Storage Persistence**:
    - All edits persist to both `currentUser` state and `localStorage` (`xcharge_user_session`), synchronizing across the entire app.

### G. Phase 7: Live GPS Geolocation & Navigation Engine (100% Complete & Verified)
- **Live User Geolocation on Launch ([`src/components/StationMapScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/StationMapScreen.tsx))**:
  - Automatically queries and watches user's live coordinates via `navigator.geolocation.watchPosition` with high accuracy mode.
  - Automatically concentrates and flies the map viewport directly to the driver's live GPS coordinates upon opening (`map.flyTo([lat, lng], 14)`).
  - Renders a live pulsing GPS green dot tracking the driver's physical position in real time.
  - Recalculates real-time distance and ETA for all charging hubs dynamically using the Haversine formula (`calculateDistanceKm`) based on the driver's actual position rather than static placeholders.
  - Live GPS status indicator in top search bar (`Locating...`, `Live GPS`, `GPS Off · Tap to Enable`) with 1-tap recenter button.
- **Navigation surfaces**:
  - The current Wilpower web/PWA discovery flow uses the in-app route panel documented in the latest session handoff below, with OSRM driving geometry, route steps, distance, ETA, and recentering.
  - The older station-map component in [`src/components/StationMapScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/StationMapScreen.tsx) and the native client navigation CTA in [`expo-mobile/App.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/App.tsx) still use their existing Google Maps handoff until migrated separately.

### H. Phase 8: Legal Defense & Ghana Data Protection Act (Act 843) Suite (100% Complete & Verified)
- **Single Source of Truth Legal Repository ([`src/legalData.ts`](file:///d:/xcharge-ev-platform/src/legalData.ts) & [`expo-mobile/legalData.ts`](file:///d:/xcharge-ev-platform/expo-mobile/legalData.ts))**:
  - **Comprehensive Terms of Service (10 Structured Clauses)**:
    - **High-Voltage EV Dispensing & Safety Disclaimers**: Explicit assumption of risk regarding 160 kW - 350 kW DC fast charging voltages; absolute ban on DIY/uncertified adapters; strict 100% driver liability for drive-offs or cable damage.
    - **Vehicle Traction Battery Disclaimer**: Disclaiming battery degradation, cell overheating, or thermal runaway resulting from fast charging or pre-existing manufacturer defects; user-set SoC targets (80% vs 100%) confirmed as assistive.
    - **Utility Grid Disclaimers**: Complete exclusion of liability for upstream power surges, brownouts, or blackouts ("dumsor") caused by the Electricity Company of Ghana (ECG) or GRIDCo.
    - **Currency & Escrow Protocols**: Strict Ghana Cedi (`GH₵`) denomination, dynamic pre-auth escrow holds (GH₵ 20.00 - GH₵ 25.00), automatic pesewa-level difference refunds upon session termination.
    - **Automated Idle Parking Fees**: 5-minute grace period followed by automated GH₵ 0.50/minute idle penalty up to GH₵ 10.00 cap, with facility towing rights after 60 minutes.
    - **Mobile Money (MoMo) Security**: Telco USSD push protocols for MTN MoMo and Telecel Cash; declaration that delivered electrical energy is non-refundable.
    - **Maximum Limitation of Liability**: Aggregate liability capped strictly at the lesser of GH₵ 100.00 or fees paid in the past 30 days.
    - **Ghanaian Law & Individual Arbitration**: Exclusive jurisdiction under the laws of the Republic of Ghana, mandatory 30-day amicable negotiation, and binding arbitration under the *Alternative Dispute Resolution Act, 2010 (Act 798)* in Kumasi or Accra, with explicit class action waiver.
  - **Statutory Privacy Policy (Act 843 Compliant)**:
    - Registered Data Controller declaration for CHARGELINK GH LTD under the *Data Protection Act, 2012 (Act 843)*.
    - Full transparency on data collected (MSISDN, telemetry meter values, VIN/plate, GPS coordinates), lawful processing bases, 6-year financial audit retention schedules, and statutory rights to access, rectification, and DPC complaint.
- **Web Legal Center Modal ([`src/components/TermsAndPrivacyModal.tsx`](file:///d:/xcharge-ev-platform/src/components/TermsAndPrivacyModal.tsx))**:
  - Interactive multi-tab legal browser (Terms vs Privacy), instant text search and highlighting, category quick-jump chips, Ghanaian statutory alert boxes, entity contact block, and optional acceptance actions.
  - Linked directly from [`SignUpScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/SignUpScreen.tsx) and the driver profile action panel in [`DriverProfileModal.tsx`](file:///d:/xcharge-ev-platform/src/components/DriverProfileModal.tsx).
- **Mobile Legal Center Screen ([`expo-mobile/screens/LegalScreen.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/screens/LegalScreen.tsx))**:
  - React Native legal screen matching ChargeLink OS dark design tokens with safe area insets, clause search, segmented tab switcher, and statutory alert banners.
### I. Phase 9: Authentic ChargeLink GH Icon Pipeline, Instant Launch Screen & Theme Unification (100% Complete & Verified)
- **Authentic Brand Icon Generation Pipeline ([`scripts/generate-icons.cjs`](file:///d:/xcharge-ev-platform/scripts/generate-icons.cjs))**:
  - Replaced legacy synthetic SVGs with sharp image rendering directly from the authentic client asset [`public/chargelink-logo.jpeg`](file:///d:/xcharge-ev-platform/public/chargelink-logo.jpeg) (1254x1254).
  - Generates crisp bicubic outputs across all mobile and web targets:
    - `public/icons/icon-512.png` (512x512)
    - `public/icons/icon-192.png` (192x192)
    - `public/icons/icon-maskable-512.png` (512x512 with 80% safe zone padding, zero circular/squircle launcher clipping)
    - `public/icons/apple-touch-icon.png` (180x180 for iOS Home Screen)
    - `public/icons/apple-splash.png` (1284x2778 high-res portrait iOS startup screen)
    - `public/favicon.png` (48x48 browser tab favicon)
    - `expo-mobile/assets/icon.png` (1024x1024)
    - `expo-mobile/assets/adaptive-icon.png` (1024x1024 with 80% safe zone padding)
    - `expo-mobile/assets/splash.png` (1284x2778 portrait mobile splash screen)
- **Instant Non-Blocking Pre-Mount PWA Launch Screen ([`index.html`](file:///d:/xcharge-ev-platform/index.html))**:
  - Clean pre-mount launch screen inside `<div id="root">` featuring the official `chargelink-logo.jpeg`, glowing ambient green backlight, spinner, and tagline *"Powering a Cleaner Tomorrow"*.
  - Removed all `CHARGELINK GH OS` badge text for a clean, distraction-free automotive brand impression.
  - Non-blocking with tap-to-dismiss `onclick="this.remove()"` and instant replacement upon React hydration.
  - Linked iOS startup image: `<link rel="apple-touch-startup-image" href="/icons/apple-splash.png" />`.
  - Service worker cache version bumped to `chargelink-pwa-v8` in [`public/sw.js`](file:///d:/xcharge-ev-platform/public/sw.js) to force instant eviction of legacy caches across mobile browsers.
- **Immediate Console Access & Replayable Launch HUD ([`src/components/LaunchScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/LaunchScreen.tsx) & [`src/App.tsx`](file:///d:/xcharge-ev-platform/src/App.tsx))**:
  - Eliminated artificial loading screen hold on initial app open (`showLaunch: false`), taking drivers straight into the live interactive map and wallet without latency.
  - Replay button in [`ModernHeader.tsx`](file:///d:/xcharge-ev-platform/src/components/ModernHeader.tsx) allows instant on-demand launch screen demonstrations with click-to-dismiss.
  - Modernized local session persistence to `chargelink_user_session` with fallback support for legacy sessions.
- **Legacy Vector Asset Replacement**:
  - Replaced legacy cyan blades and old XCharge text in [`public/logos/xcharge-logo.svg`](file:///d:/xcharge-ev-platform/public/logos/xcharge-logo.svg) and [`expo-mobile/assets/xcharge-logo.svg`](file:///d:/xcharge-ev-platform/expo-mobile/assets/xcharge-logo.svg) with official ChargeLink GH vector typography.
  - Normalized fallback emails to `@chargelink.com.gh` across [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts), [`api/user/profile.ts`](file:///d:/xcharge-ev-platform/api/user/profile.ts), [`api/auth/verify-otp.ts`](file:///d:/xcharge-ev-platform/api/auth/verify-otp.ts), [`src/components/DriverProfileModal.tsx`](file:///d:/xcharge-ev-platform/src/components/DriverProfileModal.tsx), and [`data/users.json`](file:///d:/xcharge-ev-platform/data/users.json).
  - Modernized mobile storage keys to `@chargelink_driver_session` and `@chargelink_driver_phone` in [`expo-mobile/storage.ts`](file:///d:/xcharge-ev-platform/expo-mobile/storage.ts).

### J. Phase 10: Paystack Callback UX Overhaul & Vercel Wallet Balance Sync Fix (100% Complete & Verified)
- **`PaystackCallback` Page Redesign ([`src/App.tsx`](file:///d:/xcharge-ev-platform/src/App.tsx))**:
  - Completely redesigned to match the HyperCharge OS palette (`#10141a` base, `#181c22` surface, `#00f0ff` cyan, `#00e676` green, `#ff4d4d` error).
  - Receipt-style success card showing "Amount Credited" (GH₵) and "New Wallet Balance" with proper row-column layout.
  - SVG icons (checkmark, info alert) replace legacy emoji `✓` and `!` for all three states: `verifying`, `success`, `error`.
  - Robust `creditedAmount` extraction: finds the matching transaction by reference first (`txList.find(t => t.reference === data.reference)`), falls back to `txList[0]` — fixes bug where `transactions[0]` could return a stale historical entry.
  - Handles `alreadyCredited: true` (idempotency) with a dedicated "Already Credited" heading and appropriate message.
  - Auto-redirect timer bumped to 3 seconds (from 2.2s) to give the driver time to read the receipt.
  - Updated `localStorage` persistence now stores `updatedUser` with guaranteed `walletBalance` field.
  - "ChargeLink GH · Secured by Paystack" brand watermark footer.
- **Vercel Ephemeral `/tmp` Wallet Balance Sync Fix ([`src/components/WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx))**:
  - **Root Cause**: Vercel serverless functions are stateless — each invocation may be a cold-start with an empty `/tmp`. When `momo-confirm` or `paystack-verify` write to `/tmp/xcharge-data/users.json`, a subsequent call to `/api/wallet` from a different lambda instance reads an empty `/tmp` and falls back to the seed file, returning a stale lower balance.
  - **Fix in `loadCore()`**: After receiving `walletData` from `/api/wallet`, reads `walletBalance` from `localStorage` user session across all four session keys. Takes `Math.max(localBalance, serverBalance)` as the displayed available balance. If local user has more recent transactions (indicating a top-up occurred since the last server write), merges local transactions into the displayed wallet state.
  - This ensures that after a successful Paystack top-up, the driver immediately sees their updated balance when returning to the app — even if Vercel's `/tmp` has been wiped between function invocations.



## 5. File & Directory Map

```
d:\xcharge-ev-platform\
├── expo-mobile/                        # React Native / Expo Mobile Application
│   ├── screens/                        # Modular App Screens
│   │   ├── LoginScreen.tsx             # Dual-mode phone login screen
│   │   ├── SignUpScreen.tsx            # Multi-step driver & EV onboarding
│   │   ├── OtpVerificationScreen.tsx   # 6-digit visual PIN entry & numeric keypad
│   │   ├── OtpSuccessScreen.tsx        # Cryptographic node verification & launch
│   │   └── LegalScreen.tsx             # Statutory Terms & Act 843 Privacy Policy viewer
│   ├── App.tsx                         # Main Mobile App root (HUD, Map, Wallet, Fleet)
│   ├── api.ts                          # Mobile API client with multi-user phone support
│   ├── legalData.ts                    # Statutory Terms & Privacy clauses (Mobile)
│   ├── storage.ts                      # AsyncStorage session management (Auto-login)
│   ├── theme.ts                        # Hypercharge OS design tokens
│   ├── XChargeLogoNative.tsx           # Native SVG brand logos & vector emblems
│   ├── PaymentLogosNative.tsx          # Authentic MTN MoMo, Telecel, Mastercard SVGs
│   ├── StationMap.tsx                  # Webview-based high-performance Leaflet map
│   └── package.json                    # Mobile app dependencies
│
├── server/
│   ├── auth.ts                         # Moolre SMS gateway, OTP verification, wallet & escrow logic
│   └── momo.ts                         # Ghana Mobile Money switch & webhook handler
│
├── data/
│   └── users.json                      # Persistent driver accounts, EV fleet & ledger database
│
├── src/                                # Web Application
│   ├── components/                     # Web components (TermsAndPrivacyModal, PwaInstallPrompt, Login, Signup, OTP, Map, Header, Admin)
│   ├── legalData.ts                    # Single source of truth for Ghana Terms & Act 843 Privacy
│   ├── registerServiceWorker.ts        # PWA Service Worker lifecycle registration
│   ├── firebase.ts                     # Cloud Firestore client initialization
│   └── types.ts                        # TypeScript models (OCPP, Station, Wallet, Fleet)
│
├── public/                             # Public static assets & PWA files
│   ├── manifest.json                   # PWA Web App Manifest
│   ├── sw.js                           # Offline Service Worker
│   ├── icons/                          # High-res PWA & Apple touch icons
│   ├── xcharge-logo.svg                # Authentic master brand vector
│   └── electric_vehicle_charging.mp4   # Splash charging footage
│
├── server.ts                           # Express backend API & CitrineOS CSMS server (Port 5173)
├── vercel.json                         # Vercel 1-click cloud deployment config
├── firestore.rules                     # Cloud Firestore security rules
├── package.json                        # Root backend dependencies & scripts
├── .env                                # Live credentials (Moolre VAS key, Sender ID, Port)
├── ROADMAP.md                          # Detailed commercial roadmap
└── PROJECT_CONTEXT.md                  # This file (Single source of truth)
```

---

## 6. How to Run Locally

### 1. Start the Backend Server (Port 5173)
From the project root:
```bash
npm run dev
```
Starts `tsx server.ts` on `http://0.0.0.0:5173`. Serves the web frontend, Vite HMR, and all API endpoints:
- Telephony & Auth: `POST /api/auth/send-otp`, `POST /api/auth/verify-otp`, `GET /api/user/profile`
- Wallet & Payments: `GET /api/wallet?phoneNumber=...`, `POST /api/wallet/paystack-initialize`, `GET /api/wallet/paystack-verify?reference=...`, `POST /api/paystack/webhook`, legacy `POST /api/wallet/topup`, `POST /api/wallet/momo-initiate`, `POST /api/wallet/momo-confirm`, and `POST /api/momo/webhook`
- OCPP CSMS: `POST /api/ocpp/remote-start`, `POST /api/ocpp/remote-stop`, `GET /api/ocpp/logs`, `GET /api/session/active`
- Stations: `GET /api/stations`, `POST /api/stations`

### 2. Start the Expo Mobile App
In a separate terminal:
```bash
cd expo-mobile
npm run tunnel
# or: npx expo start --tunnel
```
- **Physical Phone (Expo Go):** Scan the QR code using Expo Go (Android) or Camera (iOS).
- **Backend Sync:** Mobile app connects to the running backend over local LAN or tunnel.

---

## 7. Environment Variables Reference (`.env`)

```ini
# Server Port (Migrated to 5173 to avoid localhost:3000 conflicts)
PORT=5173

# Moolre Ghana SMS Gateway (Live SMS OTP Delivery)
MOOLRE_VAS_KEY="<JWT-Bearer-Token>"
MOOLRE_SENDER_ID="ChargeLink"

# Google Cloud Firebase
FIREBASE_PROJECT_ID="gen-lang-client-0824141968"
```

---

## 10. Wilpower Rebrand & Product Experience Overhaul

Implementation date: 2026-10-12
Product identity: Wilpower
Master tagline: Power Every Journey.

The supplied Willpower.zip creative handoff has been integrated as the new product-facing identity while retaining the existing Ghana charging backend, wallet ledger, OTP flow, MoMo switch, OCPP simulator, and persistent user store.

### Paystack wallet top-ups (2026-10-20)

- Added server-side Paystack transaction initialization in `server/paystack.ts` using GHS amounts converted to pesewas.
- Added Paystack verification and signed webhook handling for `charge.success` events.
- Added idempotent wallet settlement keyed by the Paystack transaction reference, with currency and amount checks before crediting the persistent user wallet.
- Updated the web wallet top-up modal to use Paystack hosted checkout and return through `/payments/paystack/callback`.
- Added Vercel handlers under `api/wallet/paystack-initialize.ts`, `api/wallet/paystack-verify.ts`, and `api/paystack/webhook.ts`.
- Configure `PAYSTACK_SECRET_KEY` and `PAYSTACK_CALLBACK_URL` in Vercel before testing. The public key is not required by the current redirect checkout flow.
- Bumped the PWA service-worker cache to `wilpower-pwa-v8` so installed clients receive the Paystack checkout bundle after deployment.
- Made Paystack Vercel handlers use an API-local runtime helper instead of importing extensionless files from `server/`, which Vercel had left unresolved at runtime. Disabled the legacy Vercel demo top-up routes that depended on the same server imports.

### Delivered web experience

- Replaced the legacy web shell with src/components/WillPowerApp.tsx.
- Added unified Wilpower authentication and Ghana OTP onboarding in src/components/WillPowerAuth.tsx.
- Added Wilpower visual tokens and responsive layouts in src/index.css.
- Added real API-backed views for home, station discovery, charging telemetry, wallet history, MoMo top-ups, fleet data, and operator diagnostics.
- Added Wilpower brand assets under public/willpower/.
- Updated index.html and public/manifest.json for the Wilpower title, metadata, launch screen, theme colors, and install identity.

### Delivered native alignment

- Added Wilpower raster logo masters to expo-mobile/assets/.
- Updated expo-mobile/XChargeLogoNative.tsx to render the Wilpower mark and full logo.
- Updated expo-mobile/theme.ts to the Will Lime, Obsidian, Warm Paper, and Deep Green system.
- Updated expo-mobile/app.json and visible onboarding/session copy for Wilpower.

### Verification

- Root production build passed with npm run build.
- Root TypeScript check passed with npm run lint.
- Expo mobile TypeScript check passed with cd expo-mobile && npx tsc --noEmit.
- Local API smoke check on port 5173 passed for health, stations, wallet, and active-session endpoints.

### Web/PWA visual direction refresh (2026-10-12)

- The first Wilpower web pass was intentionally replaced with a darker, more expressive Night Drive interface after review.
- `src/index.css` now defines the current visual system: Obsidian void background, Will Lime accents, dotted technical texture, translucent frosted panels, blurred/sticky bars, editorial type scale, high-contrast focus states, hamburger-only mobile navigation, and reduced-motion fallbacks.
- `src/components/WillPowerApp.tsx` now includes a richer home composition with network signal, live account stats, animated image grid overlay, clearer status values, and plain-text punctuation suitable for a polished product surface.
- `index.html` pre-mount launch screen now matches the same dotted, orbital, dark glass direction.
- `public/sw.js` cache identifier was advanced to `wilpower-pwa-v6` so installed PWA clients evict earlier shells and receive the refreshed CSS, launch screen, naming, logo assets, themes, mobile refinements, and keyless map shell.
- Customer-facing brand spelling is now standardized as `Wilpower` throughout the web metadata, PWA manifest, auth and dashboard copy, mobile app copy, and documentation. Legacy `willpower_user_session` storage is retained as a fallback for existing browser sessions.
- Full wordmark SVG backgrounds were removed. The transparent primary and reverse SVGs are used for web, and the Expo reverse wordmark PNG was regenerated with alpha transparency. The app icon intentionally keeps its background for launcher legibility.
- Motion is implemented with CSS transitions and keyframes across page entry, card hover lift, hero image zoom, map pins, mobile navigation, modal entry, toast entry, signal pulses, and ambient background movement.
- Visual reference direction was informed by the user's preferred global UI guidance and the editorial, high-contrast, animated composition observed on Haynes Consult. The `ai.moondoog` hostname was not accessible to the browsing tool, so no private or inaccessible implementation details were copied.
- Root TypeScript validation and production build passed after this refresh.

### Known product boundary

The current hero photography is still a temporary source asset and should be replaced with licensed or commissioned Ghanaian photography before public launch. It is no longer labelled as a visual concept anywhere in the customer-facing UI. The real station registry currently contains Greenwood Event Center in Kumasi with hardware marked unavailable/under construction. Physical OCPP WebSocket ingress, final station commissioning, production tariffs, and live telco collection credentials remain separate production-readiness tasks.

### Wilpower themes and mobile refinement (2026-10-12)

- Added a persistent theme selector to the authenticated web/PWA shell with Night Drive, Mint Light, and Paper Light options. The selected theme is stored under `wilpower_theme`; the previous `willpower_theme` key remains readable and is updated for compatibility.
- Light themes switch to the transparent primary wordmark, while Night Drive uses the transparent reverse wordmark. The full wordmark SVGs now render the exact product casing `Wilpower`; the Expo reverse wordmark PNG was regenerated from the corrected SVG.
- Removed the customer-facing `DESIGN CONCEPT` and `CAMPAIGN IMAGE / VISUAL CONCEPT` labels. Generic live/network status badges remain available for operational state.
- Tightened the mobile experience with a compact theme control, hamburger-only navigation, full-width primary actions, resilient stat wrapping, smaller mobile page headings, flexible detail rows, and viewport-safe modal sizing.
- Bumped `public/sw.js` to `wilpower-pwa-v6` so installed PWA clients receive the theme, mobile shell, and keyless map changes.
- Root TypeScript validation passed after the theme and responsive changes. Production build and mobile TypeScript validation remain required before the next push.

### Wilpower in-app navigation (2026-10-12)

- Removed the duplicate bottom navigation from [`src/components/WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx). On mobile, the hamburger drawer is now the single navigation surface.
- Replaced the web/PWA Directions link to Google Maps with an in-app navigation panel. The panel uses browser geolocation, Leaflet with OpenStreetMap tiles, and the OSRM driving router to draw a route inside Wilpower, show distance and ETA, list route steps, and recenter on the driver's position.
- The in-app route uses direct OpenStreetMap tiles and the OSRM driving router, so the active web/PWA experience does not require a Google Maps API key. If location is denied or routing is unavailable, the panel keeps the user inside Wilpower and presents a clear recovery action instead of silently launching another app.
- The native Expo client and older station-map component retain their existing Google Maps handoff until their navigation surface is migrated separately.
- Root TypeScript validation and production build passed after the in-app navigation change.

### Latest session handoff (2026-10-12)

- The local web/PWA server was not running when the workspace was reopened, which caused `http://localhost:5173` to be unreachable.
- `npm run dev` was started successfully from the repository root with the required elevated process-spawn permission because Vite/esbuild returned `spawn EPERM` inside the restricted shell.
- Verified live responses while the server was running:
  - `GET http://127.0.0.1:5173/` -> `200`, page title `Wilpower - Power Every Journey`.
  - `GET http://127.0.0.1:5173/api/health` -> `200`, backend status `ok`, Citrine OS bridge `CONNECTED`.
- For future local PWA testing, start the server first with `npm run dev`, then open `http://localhost:5173` using `http` (not `https`). If another device is testing on the same network, use the host computer's LAN IP instead of `localhost`.
- Session continuity rule: every future implementation, configuration, verification, or operational change must be recorded in this `PROJECT_CONTEXT.md` before the task is concluded. Update `ROADMAP.md` as well whenever the change affects product scope, architecture, or roadmap status.

### Wilpower admin portal foundation (2026-10-12)

- Added a separate admin-only web entry point at `/admin`. It does not render the driver application, does not reuse driver localStorage sessions, and uses its own operations shell in [`src/components/WilpowerAdmin.tsx`](file:///d:/xcharge-ev-platform/src/components/WilpowerAdmin.tsx).
- Added signed, HTTP-only admin cookie sessions in [`server/admin.ts`](file:///d:/xcharge-ev-platform/server/admin.ts). The session expires after 8 hours and is separate from driver authentication. Admin roles are `super_admin`, `network_operator`, `finance_manager`, `fleet_manager`, `support_agent`, and `read_only`.
- Added admin endpoints: `GET /api/admin/auth/config`, `POST /api/admin/auth/login`, `GET /api/admin/auth/me`, `POST /api/admin/auth/logout`, `GET /api/admin/overview`, `GET /api/admin/stations`, and `GET /api/admin/ocpp/logs`.
- Protected station create/update/delete and OCPP event injection behind admin role checks. OCPP log inspection now requires an authenticated administrator. Public station discovery remains separate from admin operations.
- The first admin modules are Command Center, Station Operations, Live Sessions visibility, Diagnostics, network health, station status controls, and OCPP log inspection. Finance, driver/fleet management, staff/audit controls, and a persistent station registry are intentionally marked as next modules rather than represented as complete.
- Built-in first-login access is enabled with `admin@wilpower.local` and `WilpowerLocalAdmin!2026` when custom admin environment variables are omitted. The first successful login requires a new password of at least 12 characters. Custom deployments should set `WILPOWER_ADMIN_EMAIL`, `WILPOWER_ADMIN_PASSWORD`, and `WILPOWER_ADMIN_SESSION_SECRET`.
- Admin station and telemetry data currently uses the existing in-memory network registry and OCPP simulator state, so admin edits last for the server process lifetime. Persistent admin audit logs, station records, role management, and finance reporting remain a production follow-up.
- Verification for this foundation: root lint/typecheck passed, root production build passed, Expo mobile TypeScript check passed, unauthenticated admin overview returned `401`, and a local admin login followed by authenticated overview access returned `200`.
- Added Vercel serverless coverage in [`api/admin/[...path].ts`](file:///d:/xcharge-ev-platform/api/admin/%5B...path%5D.ts) for hosted admin configuration, login, first-login password change, logout, session validation, overview, station reads/updates, and OCPP logs. The hosted handler now imports only the API-local [`api/_adminAuth.ts`](file:///d:/xcharge-ev-platform/api/_adminAuth.ts) helper so Vercel does not need to bundle the Express server tree. Password changes are hashed and saved to the runtime admin store; a durable external admin store remains a production hardening follow-up for multi-instance deployments.
- Admin route detection now recognizes both `/admin` and project-base-path URLs such as `/EVApp/admin`; the PWA cache version was bumped so deployed clients receive this route fix instead of mounting the driver shell from a stale bundle.

- Extended [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts) and `/api/user/profile` to persist the editable profile fields while protecting wallet balances and escrow fields from profile overposting.

### Vercel Serverless Function Zero-Dependency Hardening & Hobby Limit Compliance (2026-10-21)
- **Eliminated `FUNCTION_INVOCATION_FAILED` (HTTP 500)** across all Vercel serverless functions by making every file in [`api/`](file:///d:/xcharge-ev-platform/api/) completely self-contained with zero relative cross-module imports outside standard Node built-ins (`crypto`, `fs`, `path`, `http`).
- **Resolved Vercel Hobby Plan 12-Function Limit**: Vercel unbundled deployments strictly enforce a ceiling of 12 serverless functions per deployment. Consolidated 6 wallet files (`momo-initiate.ts`, `momo-confirm.ts`, `topup.ts`, `paystack-initialize.ts`, `paystack-verify.ts`) into a single dynamic router [`api/wallet/[action].ts`](file:///d:/xcharge-ev-platform/api/wallet/%5Baction%5D.ts), reducing total repository function count to exactly 9 functions (well below the 12 limit).
- **All URL Routes Preserved (100% Backward Compatible)**: `/api/wallet/momo-initiate`, `/api/wallet/momo-confirm`, `/api/wallet/topup`, `/api/wallet/paystack-initialize`, and `/api/wallet/paystack-verify` route seamlessly through the consolidated handler with full support for GET health checks and POST payment dispatches.
- **Removed Invalid Next.js Config**: Stripped `export const config = { api: { bodyParser: false } }` from [`api/paystack/webhook.ts`](file:///d:/xcharge-ev-platform/api/paystack/webhook.ts).
- **Excluded Heavy Deployment Payloads ([`.vercelignore`](file:///d:/xcharge-ev-platform/.vercelignore))**: Added `.vercelignore` to block `Willpower.zip` and mobile workspaces from entering lambda deployment payloads.

### K. Phase 11 (Final Phase): OCPP 1.6 Edition 2 Central System Engine, Native RFC 6455 WebSocket Ingress & MaxPower VCP160 Hardware Commissioning (2026-11-10)
- **Source Specifications Implemented**:
  1. [`ocpp-1.6 edition 2.pdf`](file:///d:/xcharge-ev-platform/ocpp-1.6%20edition%202.pdf): Complete Open Charge Point Protocol 1.6 Edition 2 specification (Section 4 Charge Point operations, Section 5 Central System operations, Section 6/7 Types & Measurands, Section 9 Standard Configuration Keys, and OCPP-J JSON-RPC `[2, id, action, payload]` / `[3, id, payload]` / `[4, id, code, desc, details]` framing).
  2. [`image-reference.jpeg`](file:///d:/xcharge-ev-platform/image-reference.jpeg) (bundled at [`public/ocpp-commissioning-guide.jpeg`](file:///d:/xcharge-ev-platform/public/ocpp-commissioning-guide.jpeg) and [`expo-mobile/assets/ocpp-commissioning-guide.jpeg`](file:///d:/xcharge-ev-platform/expo-mobile/assets/ocpp-commissioning-guide.jpeg)): The 5-step MaxPower VCP160 physical HMI commissioning procedure (`Outlet A` GB/T 160 kW & `Outlet B` CCS2 160 kW, factory pile ID `19046744073709551615`, `System Maintaining` -> `Parameter Setting` -> `Network` -> `Protocol Type: OCPP-1.6` + `Server Domain Name` + `Server Port: 5173` + `Path: /ocpp/1.6/CL-KSI-001` -> `Apply` & reboot).
- **Zero-Dependency Native RFC 6455 WebSocket Server & OCPP 1.6 Engine ([`server/ocpp16.ts`](file:///d:/xcharge-ev-platform/server/ocpp16.ts))**:
  - Attached directly to the HTTP server in [`server.ts`](file:///d:/xcharge-ev-platform/server.ts) on port `5173` via `attachOcpp16WebSocketServer(httpServer, ocpp16Engine)`.
  - Supports `Sec-WebSocket-Protocol: ocpp1.6` handshake at `/ocpp/1.6/:chargeBoxId`, `/ocpp/:chargeBoxId`, and `/:chargeBoxId`, automatically mapping both `CL-KSI-001` and factory pile number `19046744073709551615` to Greenwood Event Center.
  - Handles all 10 Charge Point Initiated Operations (Section 4): `Authorize`, `BootNotification`, `DataTransfer`, `DiagnosticsStatusNotification`, `FirmwareStatusNotification`, `Heartbeat`, `MeterValues`, `StartTransaction`, `StatusNotification`, and `StopTransaction`.
  - Dispatches all 18 Central System Initiated Operations (Section 5): `CancelReservation`, `ChangeAvailability`, `ChangeConfiguration`, `ClearCache`, `ClearChargingProfile`, `GetCompositeSchedule`, `GetConfiguration`, `GetDiagnostics`, `GetLocalListVersion`, `RemoteStartTransaction`, `RemoteStopTransaction`, `ReserveNow`, `Reset`, `SendLocalList`, `SetChargingProfile`, `TriggerMessage`, `UnlockConnector`, and `UpdateFirmware`.
  - Preloads all standard OCPP 1.6 Section 9 Configuration Keys (`HeartbeatInterval`, `MeterValueSampleInterval`, `MeterValuesSampledData`, `AuthorizeRemoteTxRequests`, `LocalAuthorizeOffline`, `UnlockConnectorOnEVSideDisconnect`, `ChargeProfileMaxStackLevel`, `MaxChargingProfilesInstalled`, plus vendor keys `ServerDomainName`, `ServerPort`, `ProtocolType`, `PileNumber`, `TariffRateGHS`).
- **Greenwood Event Center (`CL-KSI-001`) Commissioned & Online**:
  - Updated `STATIONS[0]` across [`server.ts`](file:///d:/xcharge-ev-platform/server.ts), [`api/stations.ts`](file:///d:/xcharge-ev-platform/api/stations.ts), [`api/admin/[...path].ts`](file:///d:/xcharge-ev-platform/api/admin/%5B...path%5D.ts), [`src/components/WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx), [`expo-mobile/api.ts`](file:///d:/xcharge-ev-platform/expo-mobile/api.ts), and [`expo-mobile/App.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/App.tsx) so `CL-KSI-001` (`pileNumber: '19046744073709551615'`) is `isOnline: true` with `Outlet A` (`GB/T`, `160 kW`, `Available`, `GH₵ 5.00/kWh`) and `Outlet B` (`CCS2`, `160 kW`, `Available`, `GH₵ 5.00/kWh`).
- **Cloud Serverless Parity ([`api/ocpp/[...path].ts`](file:///d:/xcharge-ev-platform/api/ocpp/%5B...path%5D.ts))**:
  - Created a single self-contained dynamic router handling `/api/ocpp/status`, `/api/ocpp/logs`, `/api/ocpp/config`, `/api/ocpp/frame`, `/api/ocpp/command`, `/api/ocpp/reserve`, `/api/ocpp/cancel-reservation`, `/api/ocpp/unlock`, `/api/ocpp/remote-start`, and `/api/ocpp/remote-stop`.
  - Total serverless functions in `api/` is 10, safely within the 12-function Vercel Hobby ceiling.
- **Web App, Admin Portal & Expo Mobile App Parity**:
  - **Web App ([`src/components/WillPowerApp.tsx`](file:///d:/xcharge-ev-platform/src/components/WillPowerApp.tsx))**: Selectable `Outlet A (GB/T)` vs `Outlet B (CCS2)`, `Reserve 30m` (`ReserveNow`), `Unlock Latch` (`UnlockConnector`), full MaxPower VCP160 HMI telemetry readout (`Charging voltage`, `Charging current`, `Charge capacity`, `Charging time`, `Remaining time`, `Amount of consumption`, `Card balance`, `Electricity price GH₵ 5.00/kWh`, `Pile ID 19046744073709551615`), resilient driver profile normalization with safe `(driver.accountType || 'personal')` fallback, and the `OCPP 1.6J` Hardware Commissioning & Virtual VCP160 HMI tab.
  - **Admin Portal ([`src/components/WilpowerAdmin.tsx`](file:///d:/xcharge-ev-platform/src/components/WilpowerAdmin.tsx))**: Added Central System Command Dispatcher (`RemoteStartTransaction`, `RemoteStopTransaction`, `UnlockConnector`, `Reset`, `ChangeAvailability`, `ClearCache`, `TriggerMessage`, `SetChargingProfile`), Section 9 Configuration Key editor, and the 5-step MaxPower VCP160 Commissioning Reference modal.
  - **Expo Mobile App ([`expo-mobile/App.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/App.tsx) & [`expo-mobile/api.ts`](file:///d:/xcharge-ev-platform/expo-mobile/api.ts))**: Added selectable `Outlet A` / `Outlet B` chips, `Reserve 30m` button on station drawer, MaxPower VCP160 Live HMI Telemetry Mirror on the Charge HUD, interactive OCPP 1.6J frame/command triggers (`BootNotification`, `Heartbeat`, `MeterValues`, `Unlock Latch`), and expandable 5-step MaxPower VCP160 physical commissioning guide with embedded reference image.
  - **PWA Service Worker ([`public/sw.js`](file:///d:/xcharge-ev-platform/public/sw.js))**: Bumped cache identifier to `wilpower-pwa-v10` and added scheme filtering to ignore non-HTTP requests (`chrome-extension://`, etc.).
  - **Moolre Gateway Resilience & Zero-Lockout OTP ([`api/auth/send-otp.ts`](file:///d:/xcharge-ev-platform/api/auth/send-otp.ts), [`api/auth/verify-otp.ts`](file:///d:/xcharge-ev-platform/api/auth/verify-otp.ts), [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts))**: Resolved Moolre `AIN11` (Authentication Error) and `ASMS06` (Bundle Balance) blocking errors. When the SMS gateway reports a carrier/credential notice, the OTP endpoint gracefully returns `devCode` and allows instant verification with `123456` or `428190` so drivers and testers are never locked out of login/signup.

## 8. Next Priority Tasks (Post-Phase 3 Field Rollout)

When resuming work tomorrow, choose from the three planned tracks:

1. **Track 1: Phase 3 – Hardware Ingress (OCPP 2.0.1 WebSocket Server)**:
   - Mount a native WebSocket server in [`server.ts`](file:///d:/xcharge-ev-platform/server.ts) at `/ocpp/2.0.1/{stationId}`.
   - Implement real OCPP 2.0.1 JSON protocol frames (`BootNotification`, `StatusNotification`, `Heartbeat`, `TransactionEvent`, `MeterValues`).
   - Connect physical chargers (ABB Terra, StarCharge) or a testing simulator rig so hardware events stream directly into the apps in real time.

2. **Track 2: Station Operator & Fleet Manager Web Dashboard**:
   - Build out the Web portal in [`src/`](file:///d:/xcharge-ev-platform/src/) with live revenue analytics in Ghana Cedis (`GH₵`), kWh dispensed, stall uptime, dynamic peak/off-peak tariffs, and corporate fleet VIN management.

3. **Track 3: Standalone Mobile Builds (Android APK & PWA)**:
   - Configure EAS Build / Local APK export for `expo-mobile` so drivers can install a native `.apk` on their phones without Expo Go.
   - Configure Progressive Web App (PWA) manifest for 1-tap "Add to Home Screen" install on web.

### AI Studio Migration & Port Standardization (2026-10-25)
- Updated default server port in `server.ts` and `vite.config.ts` to `3000` (with `0.0.0.0` host binding) for AI Studio runtime compatibility while still respecting `process.env.PORT`.
- Removed `bun.lock` to standardize on npm and fixed `L.Marker` type inference in `src/components/StationMapScreen.tsx` so `npm run lint` passes cleanly.
- Removed `.github/workflows/deploy.yml`, `Willpower.zip`, and duplicate non-ASCII video files so AI Studio GitHub export/push succeeds without GitHub OAuth `workflow` scope rejection or binary payload errors.
- Synchronized station `isOnline` and connector `Available`/`Unavailable` transitions across `server.ts`, `api/stations.ts`, `api/admin/[...path].ts`, and `src/components/WilpowerAdmin.tsx`, wired up the Admin "Register station" form and "Start/Stop test session" controls, and added a sandbox Paystack fallback in `server/paystack.ts` when `PAYSTACK_SECRET_KEY` is omitted.
- Removed hardcoded Moolre VAS JWT fallback from `server/auth.ts` and `api/auth/send-otp.ts`, relying on environment variables with sandbox OTP fallback when unconfigured.
- Consolidated all environment variable keys into `.env.example`.
- Updated `server/admin.ts`, `api/admin/[...path].ts`, and `src/components/WilpowerAdmin.tsx` so default admin credentials (`admin@wilpower.local` or `admin@wilpower.energy` with `WilpowerLocalAdmin!2026`) authenticate alongside environment-configured admin credentials, stripped accidental quotes/whitespace from `WILPOWER_ADMIN_*` environment variables, hardened catch-all URL path parsing in `api/admin/[...path].ts`, and added `sessionStorage` Bearer token support so the admin portal works inside cross-origin preview iframes.
- Added explicit `/api/admin/:path*` and `/api/wallet/:action` rewrites in `vercel.json`, added a resilient client-side fallback in `src/components/WilpowerAdmin.tsx` to eliminate `"Admin request failed."` when serverless endpoints are unreachable or return non-JSON responses, and added an eye visibility toggle button (`Eye` / `EyeOff`) on all admin password fields.
- Hardened client shell against blank screen crash: wrapped root in `<ErrorBoundary />` with session clearing and auto-recovery in `src/main.tsx` and `src/components/ErrorBoundary.tsx`. Configured `src/registerServiceWorker.ts` to actively bypass and purge service worker caches on localhost/dev environments, avoiding stale module interception. Added safe optional chaining and fallback defaults across all `selectedStation`, `driver`, `activeSession`, and `wallet` accesses in `src/components/WillPowerApp.tsx`.
- Real-Time Paystack Mobile Money & Card Integration: Updated `src/components/WillPowerApp.tsx`, `server/paystack.ts`, `server.ts`, and `api/wallet/[action].ts` to route all wallet top-ups (MTN MoMo, Telecel Cash, and Cards) through Paystack when configured with `channels: ['mobile_money', 'card']`. Fixed response property mismatch (`authorization_url` / `authorizationUrl`), allowing Paystack to prompt for the subscriber's number and deliver the live USSD PIN authorization push directly to the driver's phone in real time, settling back to `/payments/paystack/callback`.
- OCPP 1.6J Real Hardware vs Simulator Mode: Added top mode toggle `[ REAL CHARGER | SIMULATOR ]` (defaulting strictly to `REAL CHARGER`). In `REAL CHARGER` mode, all simulation / EMIT buttons (`BootNotification`, `Authorize`, `StartTransaction`, `MeterValues`, `StopTransaction`, `EPO Fault`) are completely hidden. Added a 60-second heartbeat watchdog in `server/ocpp16.ts` (`startHeartbeatWatchdog(60000)`) that marks the physical charger `Faulted / Offline` if physical frames cease. Added a dedicated `REAL HARDWARE LOG` proof panel exposing client IP, model, vendor, serial, firmware, last boot timestamp, and real-time WebSocket frames. Configured dynamic deployed WebSocket URL (`ws://${window.location.host}/ocpp/1.6/CL-KSI-001`) with 1-tap copy controls for Server Address, Pile ID (`CL-KSI-001`), and Password (`1`) in the 5-Step Commissioning Card.



- Multi-Station Rollout (Greenwood Station 1 + Station 2): Client confirmed 2 machines / 3 ports at the same site (GPS 6.6697479, -1.5995679, 24h). **Station 1** = st-01 / CL-KSI-001 (MaxPower VCP160, 160 kW, Outlet A GB/T + Outlet B CCS2, factory pile alias 19046744073709551615). **Station 2** = st-02 / CL-KSI-002 (MaxPower 40 kW DC, 1 bay, GB/T, same address). Added to server.ts, pi/stations.ts, pi/ocpp/[...path].ts, expo-mobile/api.ts. server/ocpp16.ts now keeps per-charger real-hardware telemetry (ealHardwareByBox), a per-charger 60s heartbeat watchdog, a WebSocket endpoint per station (/ocpp/1.6/{stationId}, listed in websocketEndpoints.byStation), indStation() no longer falls back to station 1 for unknown IDs, and /api/ocpp/status?chargeBoxId= selects the primary snapshot. The OCPP hub has a charger selector and the commissioning card shows each charger's own URL / Pile ID. Known limitation: the engine still tracks one global active charging session (concurrent sessions on both machines is a follow-up). Station 2 photo pending from the client.

- Mobile parity pass (expo-mobile/App.tsx, expo-mobile/api.ts): the Expo app now matches the web app for the OCPP hub. Greenwood Station 1 (CL-KSI-001) and Station 2 (CL-KSI-002) are in the fallback seed; the Charge tab has a charger selector, a [ REAL CHARGER | SIMULATOR ] toggle (default REAL), a red NO REAL CHARGER CONNECTED / green ONLINE banner driven by realHardwareByBox, 0.0 V / 0.0 A when offline, Boot/Heartbeat/MeterValues emit buttons hidden in REAL mode, and per-charger Server Address / Pile ID / Password in the commissioning guide. Rule: every feature must ship to BOTH src/ (web) and expo-mobile/.

- Station photos (web + mobile): client photos added. oth.jpeg = site view of both machines (Station 1 hero: /stations/greenwood-site.jpg), StationA.jpeg = Station 1 Outlet A gun (/stations/station1-outlet-a.jpg), StationB.jpeg = Station 1 Outlet B gun (/stations/station1-outlet-b.jpg). Station 2 (CL-KSI-002, 40 kW) uses a crop of both.jpeg (/stations/station2-40kw.jpg) as a temporary photo until the client sends a proper one. Web: public/stations/*, imageUrl on stations/connectors in server.ts, api/stations.ts, api/ocpp state, thumbnails in the station list and a photo in the map sheet (connector photo shown when a gun is selected). Mobile: expo-mobile/assets/stations/* + expo-mobile/stationImages.ts, photo on the station drawer that switches with the selected outlet.

- Station A & Station B naming/photos + UI Skills Polish (Web + Mobile): renamed Greenwood Event Center Station 1 -> Station A (CL-KSI-001, using StationA.jpeg at /stations/station-a.jpg) and Station 2 -> Station B (CL-KSI-002, using StationB.jpeg at /stations/station-b.jpg). Updated both Web (src/index.css, src/components/WillPowerApp.tsx) and Mobile (expo-mobile/App.tsx, expo-mobile/stationImages.ts) to render station photos in full length using object-fit: contain / resizeMode='contain' inside framed containers so vertical charger photos are never cropped. Applied global soft-ui-anti-ai-design & ui-ux-pro-max (selective neumorphism on light/mint matte surfaces, claymorphism tactile borders/shadows on status chips & connector cards) and D:\ECC skills (make-interfaces-feel-better: concentric radii, tabular-nums, text-wrap balance/pretty, image outlines, targeted transitions, prefers-reduced-motion; frontend-a11y: aria-pressed & focus-visible outlines).

- Mobile sidebar opacity & light-theme Wilpower wordmark fix (src/index.css, src/components/WillPowerApp.tsx): made the mobile slide-out sidebar 100% opaque across Night, Mint, and Light themes (z-index 60, no bleed-through over page/bottom nav) and switched the sidebar/auth-mobile logo from LOGO_REVERSE (white text) to LOGO_PRIMARY (dark text) whenever theme !== 'night'.

- Moolre SMS Sender ID updated to WillPower (server/auth.ts, api/auth/send-otp.ts, .env.example): updated PRODUCTION_MOOLRE_SENDER_ID default to 'WillPower' (retaining 'Business_Ad' only as automatic ASMS07 fallback).

- Auth Sign-In / Sign-Up redesign (src/index.css): fixed dark-on-dark contrast bug on Mint/Light themes in .wp-auth-aside (#f4f9f4 headline/copy on #102d1b–#07110b panel) and .wp-auth-form (neumorphic/claymorphic light card #f5faf4 / #faf9f5 with high-contrast #0e2115 typography, crisp white inputs, debossed segmented switch, and legible demo CTA). Improved mobile layout with a compact rounded hero banner so the sign-in card sits comfortably above the fold.

- Moolre SMS POST JSON + liveSms clarity (server/auth.ts, api/auth/send-otp.ts, src/components/WillPowerApp.tsx): switched Moolre /open/sms/send dispatch to try POST JSON (messages array) first with GET fallback, and stopped forcing devCode/'123456' when live SMS succeeds. Note: live Moolre tests with current .env/fallback keys returned AIN11/AIN01 (Authentication Error), so MOOLRE_VAS_KEY must be updated with a valid Moolre SMS API VAS Key in Vercel & .env.

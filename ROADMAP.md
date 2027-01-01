# ChargeLink GH EV Platform — Commercial Production Roadmap

**Customer-facing brand:** Wilpower | "Power Every Journey."
**Legal / merchant entity:** CHARGELINK GH LTD
**Target:** Commercial launch of Ghana's premier electric vehicle fast-charging network.  
**Currency:** Ghana Cedi (`GH₵`)  
**Design Standard:** Wilpower themeable glass system (`#07110b` Night Drive, Mint Light, Paper Light, dotted field, frosted surfaces)
**Hardware Protocol:** OCPP 1.6J (MaxPower VCP160 @ Greenwood Event Center, Kumasi)  
**SMS & MoMo Provider:** Moolre Ghana Gateway | Merchant: CHARGELINK GH LTD  

---

## Progress Scorecard

| Domain | Completion | Status | Notes |
| :--- | :---: | :---: | :--- |
| **Mobile UI & UX Engine** | **100%** | **Production Ready** | Full driver auth, charging HUD, map explorer, split-wallet, and fleet controls. |
| **Motion & Transition Engine** | **100%** | **Production Ready** | AnimatePresence tab and auth switches, spring modals, responsive mobile drawer transitions, and zero em-dashes/glows. |
| **Ghana SMS OTP Telephony** | **100%** | **Live Active** | Moolre SMS gateway delivering real verification codes to Ghanaian networks (+233) with stateless HMAC-SHA256 deterministic validation across sliding 20-minute windows and instant demo bypass. |
| **Driver Profile & Garage Suite**| **100%** | **Production Ready** | Photo upload, 4 avatar presets, personal info, multi-vehicle garage management, and charging preferences. |
| **Mobile Session Persistence** | **100%** | **Production Ready** | `SessionStorage` auto-login via `@react-native-async-storage/async-storage` + clean Sign Out. |
| **Database & Vehicle VIN Storage**| **100%** | **Production Ready** | Multi-user persistent store (`data/users.json`) active across server restarts with transaction audit logs. |
| **Ghana Payment Collection** | **100%** | **Live Paystack MoMo & Card Active** | Paystack GHS checkout with server verification, multi-channel mobile money (`mobile_money` for MTN MoMo & Telecel Cash + `card`), normalized snake_case/camelCase checkout URL routing, signed webhook validation, and idempotent wallet settlement. |
| **OCPP 1.6J / 2.0.1 Telemetry Engine** | **100%** | **Production Ready** | Full OCPP 1.6 Edition 2 Central System engine (`server/ocpp16.ts`, `api/ocpp/[...path].ts`) covering all 28 operations, Section 9 config keys, reservations, smart charging profiles, and Virtual MaxPower VCP160 HMI. |
| **Physical Charger WebSocket** | **100%** | **Commissioned & Ready** | Native RFC 6455 `ws://` / `wss://` OCPP 1.6J server mounted at `/ocpp/1.6/CL-KSI-001` & `/ocpp/1.6/19046744073709551615` (`Sec-WebSocket-Protocol: ocpp1.6`) with 5-step MaxPower VCP160 HMI commissioning guide. |
| **Live GPS & Turn-by-Turn Nav** | **100%** | **Production Ready** | Web/PWA in-app route preview with browser geolocation, Leaflet map rendering, OSRM driving route, dynamic distance/ETA, route steps, and recentering. |
| **Store Distribution & PWA** | **100%** | **PWA Production Ready** | PWA installable on iOS & Android with official ChargeLink GH branding, safe-area responsiveness, native Vercel serverless API routing (`api/auth/*`, `api/stations`, `api/session/active`, `api/ocpp/*`), offline caching v9 with auto-controller reload, keyless OpenStreetMap route tiles, zero-block auth pipeline, and persistent browser prompt with fallback pill. |
| **Legal Defense & Privacy Suite (Act 843)** | **100%** | **Production Ready** | Statutory Terms of Service & Privacy Policy protecting CHARGELINK GH LTD across high-voltage DC fast charging, utility grid surges, MoMo escrow, drive-off damages, idle fees, and DPC data privacy rights with interactive viewers on Web and Mobile. |
| **Overall Commercial Progress** | **100%** | **Final Phase Complete** | Full OCPP 1.6 Edition 2 Central System, native RFC 6455 WebSocket ingress, commissioned MaxPower VCP160 Station 1 (`CL-KSI-001` Outlet A GB/T 160 kW + Outlet B GB/T 160 kW with sub-outlet photos) and Station 2 (`CL-KSI-002` 40 kW single-gun GB/T), Virtual VCP160 HMI simulator, 5-step hardware commissioning guide, PWA, telephony, auth, payments, escrow, and legal compliance complete. |

---

## Current Product Experience Update

### Wilpower rebrand and experience overhaul

Status: Web and native presentation layer implemented and connected to existing backend contracts.

- [x] Replaced the web ChargeLink/XCHARGE shell with the Wilpower workspace.
- [x] Added Wilpower auth, responsive navigation, home overview, station explorer, charging session view, wallet ledger, payment top-up flow, and operator diagnostics.
- [x] Wired the new web experience to station, wallet, active-session, fleet, health, simulator, remote-start, remote-stop, MoMo, and Paystack endpoints, with a cache-bumped PWA deployment path.
- [x] Added the Wilpower logo masters, app icon, concept photography, metadata, and PWA identity.
- [x] Standardized the customer-facing spelling to `Wilpower` and removed solid backgrounds from the full primary and reverse wordmarks. Launcher icons retain their background for reliable device masking.
- [x] Corrected the visible wordmark casing to `Wilpower`, removed customer-facing concept labels, and retained the source photography only as a temporary launch asset.
- [x] Updated the Expo brand assets, mobile theme tokens, app identity, and visible onboarding/session copy.
- [x] Redesigned the `/admin` Operations Portal (`src/components/WilpowerAdmin.tsx` & `.wa-*` in `src/index.css`) to match the central Wilpower Night Drive aesthetic with tactile minimalist skeuomorphism (raised specular panels, recessed input/stat wells, bevelled lime/dark buttons, stacked CitrineOS Bridge indicator, customer stat bar, dynamic kW ratings (`160kW GB/T` on Station 1, single-gun `40kW GB/T` with single `Unlock Gun` on Station 2), Dashboard + per-customer **Charging History** and **Payment / Top-Up History** tabs, and full mobile responsiveness).
- [x] Added dedicated `paymentPhoneNumber` field to driver Sign-Up (`WillPowerAuth.tsx`), Driver Profile (`WillPowerApp.tsx`), and Hostinger MySQL persistence (`server/auth.ts`), and hardened `creditUserWallet()` + `server/paystack.ts` so paying with a different Mobile Money number ALWAYS credits the logged-in user's account and NEVER creates ghost `"Wilpower Driver"` accounts (verified by 11 automated invariant tests in `scripts/test-wallet-invariants.ts`).
- [x] Fixed station tariff persistence, cross-station overwrite, and promo pricing across all machines (`server/stationTariffs.ts`, `server/ocpp16.ts`, `server.ts`, `src/components/WilpowerAdmin.tsx`, `src/components/WillPowerApp.tsx`, `public/sw.js` `wilpower-pwa-v42`): persisted station & network-wide tariffs permanently to Hostinger MySQL (`wilpower_station_tariffs`) + disk fallback so discounts (like `GH₵ 3.50/kWh`) survive restarts and redeploys; removed cross-station overwrite in `changeConfigurationKey`; added `PUT /api/admin/tariffs/all` & **Set Charging Price for All Stations** control in Admin -> Stations with live saved price badges; applied lowered promo rates to active sessions & custom-rate drivers (`Math.min`); broadcasted SSE immediately; and replaced hardcoded `GH₵ 5.00/kWh` on the driver Home screen with the live station tariff.
- [x] Fixed mid-session top-up interruption so drivers can top up while charging and continue seamlessly until full (`server.ts`, `server/paystack.ts`, `src/components/WillPowerApp.tsx`, `scripts/test-wallet-invariants.ts`, `public/sw.js` `wilpower-pwa-v41`): added `absorbMidSessionTopUp()` and `syncActiveSessionsForDriverWallet()` sweeping newly deposited/credited/refunded funds straight into the active session's `preauthHoldAmount` / `heldEscrow`, resetting `autoStopTriggered`, updating live ETA & remaining balance, persisting to MySQL, and broadcasting SSE across all top-up endpoints + `checkAndTriggerTargetAutoStop()` + 1s ticker; added a 1-tap **Top Up to Keep Charging** button on the Live Charging screen and automatic return to the live charging cockpit after Paystack callback.
- [x] Built auditable **Admin Refund System** (Wilpower Wallet refunds + live Paystack MoMo/Card reversals) & completed full offline/online financial chain hardening (`server/refunds.ts`, `server/auth.ts`, `server/paystack.ts`, `server/chargingLedger.ts`, `server.ts`, `src/components/AdminRevenueView.tsx`, `src/components/WilpowerAdmin.tsx`, `src/components/WillPowerApp.tsx`, `scripts/test-wallet-invariants.ts`, `public/sw.js` `wilpower-pwa-v40`): added `GET /api/admin/refunds`, `POST /api/admin/refunds/wallet`, and `POST /api/admin/refunds/paystack` with Hostinger MySQL `wilpower_refunds` audit trail, strict <= 100% session cap, available-balance Paystack reversal guard, 1-click **Refund** buttons in Revenue & Customers, net revenue & separated Paystack Deposits vs Admin Credits vs Refunds reconciliation (`GH₵ 0.00` discrepancy), per-driver Orphan Escrow Guard (unblocked when another driver is charging), `PowerLoss` `chargerLedger` closure, unmatched `StopTransaction` live-session protection, and offline `busyCount`/post-top-up safety in the driver app.
- [x] Eliminated offline & post-stop phantom live charging sessions (`server/ocpp16.ts`, `server.ts`, `src/components/WillPowerApp.tsx`, `scripts/test-ocpp-charge-control.ts`, `public/sw.js` `wilpower-pwa-v39`): blocked trailing post-`StopTransaction` `MeterValues` and `<50V` discharge frames from reconstructing stopped sessions; upgraded `StatusNotification(Available/Faulted/Unavailable)` to close stale sessions with frozen power; auto-settled hardware sessions on `OCPP_HEARTBEAT_TIMEOUT` or >30s offline while pausing offline timers; added 15s phantom/stale watchdog & boot-time purge of already-stopped persisted sessions; filtered `/api/health`, `/api/admin/overview`, `/api/admin/revenue`, and `/api/session/active` to online stations only; and hid the bottom floating charging bar & cleared `localStorage` immediately when a station goes offline.
- [x] Fixed Render zero-downtime deploy hang caused by overlapping Hostinger MySQL pools (`server.ts`, `server/auth.ts`, `server/chargingLedger.ts`, `server/support.ts`): reduced total MySQL `connectionLimit` per container from 13 to 5 (`2 + 2 + 1`) with `connectTimeout: 8000` and staged `hydrateAllStores()` behind a 10-second `Promise.race` startup cap so `httpServer.listen()` binds immediately without deadlocking on shared MySQL connection limits.
- [x] Fixed dual-gun Stop cross-talk on Station 1, power-outage offline status detection, and disappearing near-full charging screen (`server/ocpp16.ts`, `server.ts`, `src/components/WillPowerApp.tsx`, `scripts/test-ocpp-charge-control.ts`, `public/sw.js` `wilpower-pwa-v38`): strictly isolated `getLastTransactionId`, `sendVerifiedRemoteStop`, and `POST /api/ocpp/remote-stop` per outlet so stopping Gun A never touches Gun B; separated WebSocket `PONG` from real OCPP application frames + tightened dead-socket (35s), grace (10s/15s), and OCPP Heartbeat watchdog (95s) + stale 0 kW post-outage auto-settlement so power outages accurately flip stations Offline; widened `checkFallbackClose` window to 75s (>2x 30s `MeterValues` interval) and added a full-screen Studio **Charging Complete** summary screen so drivers clearly see final battery %, kWh, and `GH₵` paid when charging finishes.
- [x] Added clickable **Left in wallets** driver breakdown dropdown & anomaly audit in `/admin` Revenue (`server/chargingLedger.ts`, `src/components/AdminRevenueView.tsx`, `server/auth.ts`, `public/sw.js` `wilpower-pwa-v37`): tapping **Left in wallets** expands a searchable, filterable (`All` / `Check / Admin` / `Held now`) table of every driver holding a balance (sorted highest first) showing Available, Held now, Total left, Paystack deposits vs Admin credits, Spent, and exact ledger discrepancy (`diffGhs`) + subtotal verification; raised per-user transaction history cap in `server/auth.ts` from 50 to 500 items so older deposits/settlements never clip off.
- [x] Fixed Admin multi-session count & live usage visibility across Dashboard, Sessions, and Customers (`server.ts`, `src/components/WilpowerAdmin.tsx`, `public/sw.js` `wilpower-pwa-v36`): replaced legacy single-session `ACTIVE_SESSION ? 1 : 0` cap in `/api/admin/overview` and `/api/health` with full `ACTIVE_SESSIONS` aggregation (`activeSessionsList`), added a **Live Charging Right Now** table to Dashboard & Sessions showing every concurrently charging vehicle, and added a live **Charging Live Now** banner inside Customer profiles so admins see real-time `kWh` / `GH₵` / `kW` / `%` while a driver is actively charging.
- [x] Fixed >10-minute app/charger disconnects & added Google Sitemap + Search Console (Webmaster) SEO (`server/ocpp16.ts`, `server/ocppEventLog.ts`, `server/activeSessionsStore.ts`, `server.ts`, `src/components/WillPowerApp.tsx`, `expo-mobile/App.tsx`, `public/sitemap.xml`, `public/robots.txt`, `index.html`, `public/sw.js` `wilpower-pwa-v35`): active 15s PING / 65s PONG zombie-socket detector + 45s active-session grace period, zero simulator fallthrough on real-hardware command timeouts, automatic `driverPhone` + `heldEscrow` + `meterStartWh` recovery on `MeterValues`, async non-blocking disk writes & lifecycle-only MySQL event persistence (>99% less DB load during charging), `httpServer.requestTimeout = 0` for SSE longevity, client-side fetch `AbortController` + wake-up (`visibilitychange`/`focus`/`online`) + SSE auto-reconnect, and full `sitemap.xml`, `robots.txt`, dynamic Google verification route, and Schema.org JSON-LD.
- [x] Upgraded the Live Charging screen to the focused full-screen **Studio Active Charging Cockpit** (`src/components/WillPowerApp.tsx`, `src/index.css`, `server.ts`, `public/sw.js` `wilpower-pwa-v34`): hides page headers, station strips, and history while actively charging (auto-opening for the active session owner), renders both outer and inner dotted rings around the thick emerald-green `#47BC6D` progress circle closing clockwise toward 100% full around the top-down EV, displays live `Price: GH₵ XX.XX`, `Charging XX%`, `Charging Rate`, and **Time Left** to 100% full (with 1-second smooth SoC/ETA interpolation in `server.ts` & `WillPowerApp.tsx`), and keeps the full-width electric-lime **Stop Charging** button strictly owner-only.
- [x] Replaced **Time Elapsed** with **Time Left** on the live Charging screen 2-column telemetry card (`src/components/WillPowerApp.tsx`, `public/sw.js` `wilpower-pwa-v33`).
- [x] Hardened strict session isolation & completely hid all Stop buttons for unauthorized drivers (`server.ts`, `src/components/WillPowerApp.tsx`, `public/sw.js` `wilpower-pwa-v32`): removed the `all[0]` fallback in `GET /api/session/active`, validated cached `localStorage` sessions against the logged-in driver's phone (clearing on sign-out), and guarded every **Stop Charging**, mini **Stop**, **Unlock Cable**, and floating session bar strictly with `isActiveSessionOwner` / `c.activeInfo.isOwner === true`.
- [x] Redesigned driver UI into **Clean Studio Daylight 3-Screen EV Architecture** (`src/components/WillPowerApp.tsx`, `src/components/MapHomeView.tsx`, `src/index.css`, `public/willpower/ev-side-white.jpg`, `public/willpower/ev-topdown-white.jpg`, `public/sw.js` `wilpower-pwa-v31`): default crisp `#FFFFFF` / `#F4F5F7` matte palette with `#16191D` charcoal contrast, `#A8F614` electric-lime CTAs, floating pearl bottom nav with dark active tile, silver-gray map + rounded-square plug pins + pure-white station sheet, studio side-profile EV Home screen with dark/light Bento cards, and circular dashed+emerald SVG charging ring around a top-down white EV render with 2-column Charging Rate / Time Elapsed telemetry card.
- [x] Enforced **Owner/Admin-Only Stop Charging**, added **Live ETA** for both active & waiting drivers, and upgraded to **Real-Time SSE Push Refresh** (`server.ts`, `src/types.ts`, `src/components/WillPowerApp.tsx`, `src/components/MapHomeView.tsx`, `src/components/AdminRevenueView.tsx`, `src/components/WilpowerAdmin.tsx`, `public/sw.js` `wilpower-pwa-v30`): backend `POST /api/ocpp/remote-stop` rejects non-owner/non-admin stop attempts with `403`, `GET /api/stations` exposes PII-free `activeInfo.isOwner` and `activeInfo.estimatedMinutesRemaining` so waiting users see `In Use · ~XX min left` with no Stop button, active drivers see live `Est. time left`, and `GET /api/live/stream` pushes instant updates across driver & admin views within <250ms of hardware events.
- [x] Completed full **Anti-AI-Slop & User-Only Cleanup** across driver app (`src/components/WillPowerAuth.tsx`, `src/components/WillPowerApp.tsx`, `src/components/SupportView.tsx`, `src/components/NavigationView.tsx`, `public/sw.js` `wilpower-pwa-v29`): removed all decorative uppercase kickers/eyebrows, generic AI taglines (`what's next`, `every corridor`, `driver cockpit`), outdated escrow/pedestal/idle-grace jargon, raw `STMT-*` / `PREAUTH-*` internal IDs, and `0.00` failed rows from driver Wallet & Charging History, and removed admin-only `/api/ocpp/logs` & `/api/ocpp/status` polling from the driver frontend.
- [x] Switched driver charging flow to **Instant Pay-As-You-Go** and updated phone placeholders (`src/components/WillPowerAuth.tsx`, `src/components/WillPowerApp.tsx`, `server.ts`, `public/sw.js` `wilpower-pwa-v28`): tapping **Start Charging** immediately starts the charger (bypassing the kWh/money selector modal, requiring min `GH₵ 5.00`), authorizes up to the full wallet balance as a pay-as-you-go ceiling (auto-stopping cleanly at `GH₵ 0.00`), displays live **Car Battery %**, **Spent So Far**, **Wallet Left** (counting down live every second), and **Energy Added** until the driver taps **Stop Charging** to settle only what they spent; updated sign-up/login phone placeholders to `024xxxxxx` with no pre-filled number.
- [x] Completed full 8-point OCPP resilience hardening (`server/ocppEventLog.ts`, `server/ocpp16.ts`, `server.ts`, `src/components/WillPowerApp.tsx`, `public/sw.js` `wilpower-pwa-v27`): persisted last 500 OCPP messages & WebSocket disconnect reasons (`wilpower_ocpp_events` in MySQL), enabled 15s TCP keep-alive, auto-reassociated active sessions + fired `TriggerMessage(MeterValues)` upon charger reconnection, upgraded Escrow Guard to verify zero live sessions & zero `IN_PROGRESS` charger transactions (120s grace) before releasing orphaned holds, and made the driver Charging screen survive transient disconnections (`localStorage` cache, 2-strike null debounce, live reconnecting notice with **Stop Charging** always enabled).
- [x] Fixed premature app stop while charger keeps running (`server.ts`, `server/ocpp16.ts`, `public/sw.js` `wilpower-pwa-v26`): added `sendVerifiedRemoteStop()` checking `status === 'Accepted'` (trying both the charger's confirmed `StartTransaction`/`MeterValues` `transactionId` and session `transactionId`), syncing `active.transactionId` directly from real hardware `MeterValues`, retrying `RemoteStopTransaction` automatically if the charger keeps sending live `> 0.5 kW` power, and blocking the fallback settlement timer from closing the app screen while the physical machine is still charging.
- [x] Added **Smooth 1-Second Live Charging Progress & Fault Auto-Refund Guard** (`server.ts`, `server/ocpp16.ts`, `src/components/WillPowerApp.tsx`, `public/sw.js` `wilpower-pwa-v25`): eliminated 10-second `0.47 kWh` jumps by smoothly interpolating real-hardware kWh, `GH₵` cost, and `%` every second (calibrated to exact physical `MeterValues` `Wh` on every packet), updated charging ring to show live `%` (`1% -> 2% -> 3%`) + `kWh`, and added automatic release of stuck `heldEscrow` on unmatched `StopTransaction` (`idTag`) or 45s orphaned holds so a hardware `[E3008] Card Fault` never leaves a driver's money stuck.
- [x] Persisted live `ACTIVE_SESSIONS` to Hostinger MySQL (`wilpower_active_sessions`) + disk (`server/activeSessionsStore.ts`, `server.ts`, `server/ocpp16.ts`, `public/sw.js` `wilpower-pwa-v24`) and added live `MeterValues` auto-reconstruction (>0.5 kW) so Render deploys or server restarts never wipe an in-progress charging session or hide the driver's **Stop Charging** button.
- [x] Simplified Admin **Completed charges** and **Money movement** tables (`server/chargingLedger.ts`, `src/components/AdminRevenueView.tsx`, `public/sw.js` `wilpower-pwa-v23`): filtered out `0.00 kWh / GH₵ 0.00` `STMT-rejected-*` failed handshakes, normalized historical `Greenwood Event Center` names to **Wilpower Station 1 / 2**, cleaned the `94.27 kWh` (`STMT-ses-1797879958575`) lifetime-odometer spike to `9.35 kWh` at `GH₵ 5.00/kWh`, removed raw `STMT-*` / `PREAUTH-*` IDs and repeated tariff clutter from rows, and formatted concise dates (`Dec 21, 7:06 PM`).
- [x] Added physical **Lifetime Odometer Metering Guard & True Net Refund Logging** (`server/ocpp16.ts`, `server.ts`, `server/auth.ts`, `server/chargingLedger.ts`, `scripts/test-ocpp-charge-control.ts`, `public/sw.js` `wilpower-pwa-v22`): removed the 25s cutoff when anchoring `meterStart = 0` sessions against cumulative DC meter readings, added a physical kWh ceiling in `finalizeAndSettleSession` & `attachChargerReading` so lifetime odometer jumps can never be billed as single-session energy, fixed `settleAndReleaseEscrow` and Money Movement trail to only record/show actual net unused refunds (`hold - cost`), and cleaned legacy `STMT-ses-1797881186727` (`106.90 kWh` in 38s) spike from revenue totals.
- [x] Fixed admin energy mismatch and Outlet A/B segregation, added charger-reported ledger and historical import (`server/chargerLedger.ts`, `server/chargingLedger.ts`, `server/ocpp16.ts`, `server.ts`, `src/components/AdminChargerRecords.tsx`, `src/components/AdminRevenueView.tsx`, `docs/CHARGER_HISTORY_RECOVERY.md`, `scripts/test-charger-ledger.ts`, `public/sw.js` `wilpower-pwa-v21`): strict per-outlet matching of charger messages, charger meter reading attached to charges settled before the final `StopTransaction`, offline-replayed transactions kept as history only, per-outlet dispensed vs billed energy, meter continuity check, import with preview, dedupe, audit log and rollback, and removal of decorative labels from the admin screens. Pending: a real export from the YKC account owner or manufacturer to recover pre-integration sessions.
- [x] Fixed post-start physical charger disconnects & added **Admin Money Flow Audit Trail**, **Wilpower Station 1 & 2** rename, and anti-AI UI cleanup (`server/ocpp16.ts`, `server/chargingLedger.ts`, `server.ts`, `src/components/AdminRevenueView.tsx`, `src/components/WillPowerApp.tsx`, `src/components/WilpowerAdmin.tsx`, `src/components/MapHomeView.tsx`, `src/components/QrScannerModal.tsx`, `src/components/ChargeSetupModal.tsx`): added 20s RFC 6455 WebSocket `PING` keep-alive, 180s open-socket-safe heartbeat watchdog, 15s offline grace period, fragmented frame support, and queued `RemoteStopTransaction` delivery on reconnect + always-accessible **Stop Charging** button; added live **Money Held in Active Charging** with 1-click admin **Stop & Settle** (`POST /api/admin/sessions/force-stop`) and chronological **Money Movement Trail** (`Deposits`, `Paid for Charging`, `Holds`, `Refunds`); renamed stations to **Wilpower Station 1** and **Wilpower Station 2**; removed all em dashes and developer goldplating across active screens (`public/sw.js` `wilpower-pwa-v20`).
- [x] Built dedicated **Admin Charging Revenue & Paystack Reconciliation Dashboard** (`server/chargingLedger.ts`, `GET /api/admin/revenue`, `src/components/AdminRevenueView.tsx`, `/admin` → **Revenue**): persists every completed charging session (App Wallet, Direct Charger/RFID, and Fleet) to Hostinger MySQL `wilpower_charging_records` (with historical backfill), separates actual **Paid for Charging (`GH₵`)** revenue from **Paystack Wallet Deposits** and **Unspent Customer Balances**, provides Today/7d/30d/All-Time filters, 14-day daily chart, per-station and per-driver charging spend breakdowns, searchable completed sales ledger, and 1-click CSV export (`public/sw.js` `wilpower-pwa-v19`).
- [x] Added minimalist single-screen **Driver Energy (kWh) & Live Price Selector + Full OCPP 1.6J Hardware Control** (`ChargeSetupModal.tsx`, `server/ocpp16.ts`, `server.ts`, `WillPowerApp.tsx`): clean kWh input + 4-column quick presets (`2`, `5`, `10`, `20` kWh) + instant live `GH₵` Total Price bar + 1-tap Start/Top-Up CTA (no clutter), exact wallet reservation, real MaxPower OCPP 1.6J metering & auto-stop, and always-accessible **Stop Charging** button (`public/sw.js` `wilpower-pwa-v18`).
- [x] Stripped all backend/developer clutter (`CL-KSI-*`, `160 kW Dual GB/T`, `40kW GB/T`, `Moolre`, `Paystack`, `OCPP 1.6J`, `MaxPower VCP160`, `XCharge`) from driver-facing UI, replaced the boxy map marker with a sleek custom teardrop EV charger pin SVG (`MapHomeView.tsx`), completed full high-contrast modal theme rules & full CSS layout styling for the Driver Profile & EV Garage modal (Support banner placed at bottom, collapsible `+ Add Vehicle` drawer, 3-column `.wp-payment-grid`, `.wp-toggle-row`, `.wp-garage-box`, automatic client-side 320x320 JPEG compression for profile photo uploads of any phone camera size + `.wp-toast` `z-index: 1500`, `public/sw.js` `wilpower-pwa-v16`), wired a React Native WebView-to-Android OS `REQUEST_CAMERA_PERMISSION` / `OPEN_APP_SETTINGS` native bridge (`expo-mobile/App.tsx` + `QrScannerModal.tsx`) so Android pops up the real OS system camera dialog, and built Play Store production `.aab`.
- [x] Added Play Store launch assets (`playstore-assets/wilpower-feature-graphic-1024x500.png` & `wilpower-icon-512x512.png`), dedicated `/delete-account` (`src/components/DeleteAccountPage.tsx` + `POST /api/user/delete-request`) and `/terms` (`src/components/TermsOfServicePage.tsx`) public pages, dedicated Google Play Reviewer test login (`+233550000100` / OTP `246810`) in `server/auth.ts`, pointed `expo-mobile/api.ts` (`CLOUD_BACKEND_URL`) to `https://wilpowerevhub.com` (`versionCode 5`), and tightened `.wp-mobile-nav` bottom padding in `src/index.css` so the floating mobile nav pill stays compact on Android devices.
- [x] Enforced profile creation before Sign In (`server/auth.ts`, `server.ts`, `WillPowerAuth.tsx`): unregistered phone numbers attempting to sign in are blocked before SMS dispatch (`ACCOUNT_NOT_FOUND`) and guided to **Create profile** (while preserving the Google Play Reviewer test account `0550000100`).
- [x] Replaced preset car cards in **Create profile** (`WillPowerAuth.tsx` & `server/auth.ts`) with custom vehicle inputs (Car name & model, Battery capacity in kWh, optional License plate) and selectable Charger connector type pills (`GB/T`, `CCS2`, `Type 2`, `CHAdeMO`).
- [x] Upgraded in-app navigation (`src/components/NavigationView.tsx` & `src/index.css`) to Bolt/Uber-style live turn-by-turn driving navigation: continuous `watchPosition` GPS tracking with directional puck, full road-snapped OSRM multi-layer route + active turn highlight, floating top maneuver banner with live distance countdown & "Then..." preview, automatic step progression & off-route rerouting, Web Speech voice guidance toggle, full-screen mobile driving cockpit, arrival detection, and 1-tap Google Maps fallback.
- [x] Fixed OCPP 1.6J WebSocket `close` handler, guarded `handleChargePointCall` / `Heartbeat` / `Reset` with `isRealHardware`, and hardened `attachOcpp16WebSocketServer` in `server/ocpp16.ts` (double-slash normalization, RFC 6455 optional `Sec-WebSocket-Protocol`, `X-Forwarded-For` real IP logging, and verified both `ws://` port 80 and `wss://` port 443 on `wilpowerevhub.com`).
- [x] Simplified the landing screen (`MapHomeView.tsx`) to a clean full-height branded map with Greenwood Event Center + live route & distance and a single **`Go to Charging Stations →`** CTA that opens an unselected **Choose a Charging Station** grid (nothing pre-highlighted for Station 1/2 or Outlet A/B until the driver explicitly picks one, with full uncropped branded charger photos), and fixed Leaflet pane z-index isolation (`isolation: isolate`, `.wp-modal-scrim { z-index: 1200 }`).
- [x] Upgraded both in-app maps (`MapHomeView.tsx` & `NavigationView.tsx`) to theme-reactive Bolt-style Wilpower branded keyless OpenStreetMap tiles (deep-emerald Night Drive dark filter + minimalist silver-mint Light/Mint filter with glowing `#BDF22E` routes and branded zoom controls).
- [x] Added automatic Hostinger MySQL (`mysql2`) + PostgreSQL (`pg`) cloud persistence in `server/auth.ts` (`initUserStore` + `wilpower_users` table with parameterized upserts) so driver accounts, vehicles, `GH₵` wallet balances, and Paystack transactions persist permanently in your Hostinger MySQL database (`u826171119_Wilpower`) across Render redeploys.
- [x] Added Admin **Wallet Credit & Payment Recovery** (`POST /api/admin/customers/:phone/credit` and `PUT /api/admin/customers/:phone/balance` in `server.ts` + UI card in `WilpowerAdmin.tsx`), fixed the `holdUserEscrow` / `settleAndReleaseEscrow` fallback bug in `server/auth.ts` so unregistered/simulator sessions can never bill another customer or create negative wallet balances, and added full iOS Safari/PWA polish (no input auto-zoom, `-webkit-backdrop-filter`, smooth momentum scrolling, safe-area support).
- [x] Reworked the web/PWA visual system into the Wilpower Night Drive direction: dark editorial layout, frosted glass surfaces, lime signal accents, dot-grid texture, animated map geometry, hover lift, page transitions, modal motion, and hamburger-only mobile navigation.
- [x] Added persistent Night Drive, Mint Light, and Paper Light web/PWA themes with light-theme wordmark switching and mobile-responsive controls.
- [x] Refined mobile card sizing, action widths, detail-row wrapping, theme access, safe-area spacing, and viewport-safe modals.
- [x] Removed the redundant bottom navigation and added an in-app Wilpower route panel with live location, OpenStreetMap tiles, OSRM driving geometry, route distance, ETA, route steps, and recentering. No Google Maps API key is required by the active web/PWA route.
- [x] Removed visible em-dash, en-dash, ellipsis, and mojibake punctuation from the Wilpower web experience and replaced ambiguous status glyphs with clear text values.
- [x] Resolved client-side blank/dark screen crash: implemented top-level `<ErrorBoundary />` in `src/main.tsx` with one-tap session recovery, disabled service worker intercept in dev mode (`registerServiceWorker.ts`), and fortified all `selectedStation`, `driver`, `activeSession`, and `wallet` accesses in `WillPowerApp.tsx` with safe nullish coalescing.
- [x] Verified root build, root TypeScript, mobile TypeScript, and local API smoke tests.
- [x] Connected physical charger OCPP 1.6 Edition 2 WebSocket ingress (`/ocpp/1.6/CL-KSI-001` & `/ocpp/1.6/19046744073709551615`), commissioned Greenwood Event Center Station 1 (`Outlet A` GB/T 160 kW & `Outlet B` GB/T 160 kW `Available`, with sub-outlet photos) and Station 2 (`CL-KSI-002` 40 kW single-gun GB/T), and added the 5-step MaxPower VCP160 commissioning guide + Virtual VCP160 HMI across Web, Admin, and Mobile.
- [x] Implemented dedicated `[ REAL CHARGER | SIMULATOR ]` mode toggle (defaulting to `REAL CHARGER` with all EMIT/simulate buttons hidden), added 60-second hardware heartbeat watchdog marking charger `Faulted / Offline` upon disconnection, created real hardware proof log panel (`REAL HARDWARE LOG`), and embedded dynamic deployed WebSocket URLs with 1-tap copy buttons for on-site commissioning.
- [x] Removed the mobile launch splash video (`expo-mobile/App.tsx`), fixed `XChargeLogoNative` bounding overflow (`expo-mobile/XChargeLogoNative.tsx`), centered the subtle auth background watermark logo, improved auth headline/subtitle contrast, and removed the `CHARGELINK GH · KUMASI` badge from `expo-mobile/screens/LoginScreen.tsx`.
- [x] Fixed `.wp-toast` text contrast in `src/index.css` so bottom toast notifications remain crisp and legible across Night Drive, Mint Light, and Paper Light themes.
- [x] Added public Google Play-compliant `/privacy` & `/privacy-policy` route (`src/components/PrivacyPolicyPage.tsx`, `src/App.tsx`) with Act 843 compliance and Account & Data Deletion instructions, and standardized visible app branding to **Wilpower** across Web, PWA manifest, and Expo (`expo-mobile/app.json`).
- [x] Fixed mobile HUD header clipping, Charge HUD `LIVE CSMS TARIFF` badge overflow, `WILPOWER PASS` wallet branding, `160 kW Fast` map filter, and `StationMap.tsx` pin power calculation & coordinate offset so both `160 kW` and `40 kW` pins appear clearly.
- [x] Unified `expo-mobile/App.tsx` as a native safe-area + GPS + hardware-back WebView shell pointing to `https://mossy-mistyrose-owl-18.hostingersite.com` so Expo Go, the Android `.apk`, the Play Store `.aab`, and the iPhone/Web PWA share the exact same Wilpower editorial UI and features.
- [x] Replaced old cyan `X` app icon, adaptive icon, and splash assets in `expo-mobile/assets/` with `WillPower_App_Icon_V3.png` on `#07110B` and removed deprecated `SafeAreaView` warning in `expo-mobile/App.tsx`.
- [x] Updated Moolre SMS VAS key (`vasid: 16515`) and sender ID (`Wilpower`) in `api/auth/send-otp.ts` and `server/auth.ts`.
- [x] Replaced `Sparkles` Overview tab icon with `LayoutGrid` in `src/components/WillPowerApp.tsx` and eliminated double safe-area bottom navbar padding in `expo-mobile/App.tsx` (`--sab: 0px` inside WebView) so the `.apk` bottom navbar matches the PWA height identically.
- [x] Updated charging tariff from `GH₵ 4.50/kWh` to `GH₵ 5.00/kWh` across backend (`server.ts`, `server/ocpp16.ts`, `api/*`), legal terms, web UI, admin, and mobile config.
- [x] Displayed driver name instead of phone number in sidebar footer & wallet card, removed seeded/test wallet data (`defaultWallet` & `api/wallet/index.ts` fallbacks), connected `api/wallet/index.ts` to real-time Paystack transaction sync, and improved mobile OCPP Step 5 wrapping.
- [x] Removed all remaining demo/test data (`data/users.json` seeded user, `'123456'`/`'428190'` OTP bypass in `api/auth/verify-otp.ts`, instant demo button, `Kofi Mensah`/`GT-8842-26` defaults in `WillPowerApp.tsx`) for full production deployment.
- [x] Added root `server.js` ESM-to-CJS shim loading `dist/server.cjs` (`NODE_ENV=production` default) for Hostinger Express entry-file compatibility.
- [x] Updated `package.json` `build` script to bundle `server.ts` directly into a self-contained ESM `server.js` (no external `./dist/server.cjs` dependency) and added `entryDir` (`process.argv[1]`) + multi-path `dist/` detection in `server.ts` for Hostinger `hbuilds`.
- [x] Removed `dist/` from `.gitignore` and committed built `dist/` assets so Hostinger `hbuilds` includes `dist/index.html` and `dist/assets/*` in the `nodejs/` runtime folder.
- [x] Removed remaining mock/fallback data from `server/auth.ts` (`'123456'` OTP bypass, `GH₵ 100` welcome credit, random `GX XXXX - 24` BYD vehicles, and `Driver <last4>` phone-number names) and normalized `Driver XXXX` display names to `Wilpower Driver` in `WillPowerApp.tsx`.
- [x] Enforced strict production-only signup & login (`server/auth.ts`, `api/auth/send-otp.ts`, `WillPowerApp.tsx`): removed all offline/demo OTP fallbacks (`428190`/`123456`/`devCode`), persisted signup `displayName` & `vehiclePlate` to `data/users.json` without overwriting on subsequent logins, and prevented `getUserWallet` from falling back to another user's wallet.
- [x] Removed internal OCPP engineering tab (5-Step HMI Commissioning Guide, password `1`, JSON-over-WebSocket packet stream, Simulator Mode) from the public driver app (`WillPowerApp.tsx`, keeping all commissioning/OCPP tools in `/admin`) and updated `.wp-mobile-nav` to 4 clean driver tabs (`Overview`, `Find`, `Charging`, `MoMo`).
- [x] Retouched and tightly cropped Greenwood Event Center station & outlet photos (`station-a.jpg`, `station1-outlet-a.jpg`, `station1-outlet-b.jpg`, `station2-40kw.jpg`) across `public/stations/`, `dist/stations/`, and `expo-mobile/assets/stations/` so only the charging units and cables are framed cleanly without background clutter.
- [x] Removed `guestMode`, `Try the demo profile`, `Explore the network first`, `devCode`/`123456` fallbacks, and legacy demo session auto-login from `src/App.tsx` and `src/components/WillPowerAuth.tsx` so all users must authenticate via live Moolre SMS OTP before accessing the platform.
- [x] Imported `leaflet/dist/leaflet.css` and added `ResizeObserver` + delayed `invalidateSize()` in `src/components/NavigationView.tsx` so the in-app navigation map renders a full seamless tile grid instead of stacked single tiles.
- [x] Fixed `api/user/profile.ts` and `WillPowerApp.tsx` (`hydrateDriverFromProfile`) so real user names and emails from signup/login are never overwritten by `EV Driver` or `driver@chargelink.com.gh`, and added **Customers**, **Charging History**, and **Station & Per-Customer Tariff Modification** to `WilpowerAdmin.tsx` & `server.ts`.
- [x] Polished `/admin` UI (`WilpowerAdmin.tsx`, `src/index.css`): solid `#07110b` mobile sidebar, removed `RBAC · SUPER ADMIN` badge, replaced plain `W` mark with `WillPower_App_Icon_V3.png`, styled `.wa-customer-list` / `.wa-customer-card` / `.wa-table-actions`, and stacked station rows cleanly on mobile.
- [ ] Replace concept photography with licensed or commissioned Ghanaian photography before public launch.

## Detailed Roadmap Phases

```
Phase 1: Real Telephony & Auth  ──►  Phase 2: Live Payment Switch  ──►  Phase 3: Hardware Ingress  ──►  Phase 4: Store Distribution
   [COMPLETED & VERIFIED]               [COMPLETED & VERIFIED]            [COMPLETED & VERIFIED]           (Standalone Builds & APK)
```

---

### Phase 1: Real Telephony, Phone Auth & Persistent Data Storage
> **Status: 100% Core Complete**  
> **Primary Goal:** Multi-user authentication via real Ghanaian phone numbers, persistent local sessions, and reliable database storage.

#### Delivered Capabilities:
- [x] **Moolre SMS Gateway Integration**:
  - Live dispatch via `GET https://api.moolre.com/open/sms/send` with `X-API-VASKEY` authentication header.
  - Formats numbers cleanly into `233XXXXXXXXX` with registered Sender ID `ChargeLink`.
  - Dispatches 6-digit cryptographic OTPs with a 5-minute validity window.
- [x] **Mobile Auth Screens ([`expo-mobile`](file:///d:/xcharge-ev-platform/expo-mobile))**:
  - [`LoginScreen.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/screens/LoginScreen.tsx): Dual driver mode (Personal / Fleet), phone input with country prefix (`+233`), and authentic vector branding.
  - [`SignUpScreen.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/screens/SignUpScreen.tsx): Driver onboarding with EV model selection (Tesla, BYD, Hyundai), MoMo payment preference, and terms consent.
  - [`OtpVerificationScreen.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/screens/OtpVerificationScreen.tsx): 6-digit visual PIN slots, custom numeric keypad with "C" (Clear), auto-submit, resend countdown, and strict server error alerts.
  - [`OtpSuccessScreen.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/screens/OtpSuccessScreen.tsx): 256-bit cryptographic telemetry verification, glowing X-blade emblem, driver profile summary, and seamless entry into the Charge HUD.
- [x] **Local Session Persistence (Auto-Login)**:
  - Built [`storage.ts`](file:///d:/xcharge-ev-platform/expo-mobile/storage.ts) using `@react-native-async-storage/async-storage`.
  - Automatically restores driver profile and wallet balance upon app launch, bypassing login.
  - Implemented high-contrast **← Sign Out / Switch Account** in Settings to clear session data.
- [x] **Database & Fleet VIN Persistence**:
  - Implemented file-backed atomic database storage in [`data/users.json`](file:///d:/xcharge-ev-platform/data/users.json) via [`server/auth.ts`](file:///d:/xcharge-ev-platform/server/auth.ts).
  - Automatically persists registered vehicles (e.g. Tesla Model Y with 75 kWh battery capacity, BYD Atto 3 with 60.5 kWh), wallet balances, and user profile data across server restarts.

---

### Phase 2: Live Payment Switch (Ghana Mobile Money)
> **Status: 100% Core Complete & Verified**  
> **Primary Goal:** Transition from simulated top-ups to actual Ghana Cedi debits and dynamic pre-auth escrow.

#### Delivered Capabilities:
1. [x] **Moolre / Ghana MoMo Switch ([`server/momo.ts`](file:///d:/xcharge-ev-platform/server/momo.ts))**:
   - Interactive USSD push prompt generation on MTN Mobile Money (`*170#`) and Telecel Cash (`*110#`).
   - PIN authorization and instant credit to the driver's persistent balance.
   - Generates official GRA tax invoice and network approval references.
2. [x] **Server Webhook Listener (`POST /api/momo/webhook`)**:
   - Authenticated webhook endpoint receiving asynchronous instant payment confirmations from telcos.
   - Credits driver's persistent wallet balance immediately with full transaction audit trail.
3. [x] **Dynamic Pre-Auth Escrow & Automatic Difference Refund**:
   - Holds security deposit (GH₵ 25.00) in `heldEscrow` prior to unlocking charger connector.
   - Continuously computes accrued electrical energy consumption (`kwhDelivered * tariffPerKwh`).
   - Programmatically refunds unspent escrow balance back to driver's available wallet immediately upon connector unlatch / session stop.

---

### Phase 3: Hardware Ingress & MaxPower VCP160 OCPP 1.6J Commissioning
> **Status: 100% Core Complete & Verified**  
> **Primary Goal:** Connect the MaxPower VCP160 160 kW DC fast-charging dispenser at Greenwood Event Center (`CL-KSI-001`, Pile `19046744073709551615`) directly to the Central System via OCPP 1.6 Edition 2 JSON over WebSocket.

#### Delivered Capabilities:
1. [x] **Native RFC 6455 WebSocket Server (`ws://` / `wss://`) ([`server/ocpp16.ts`](file:///d:/xcharge-ev-platform/server/ocpp16.ts))**:
   - Mounted `/ocpp/1.6/{chargeBoxId}`, `/ocpp/{chargeBoxId}`, and `/{chargeBoxId}` with `Sec-WebSocket-Protocol: ocpp1.6` negotiation.
   - Resolves both `CL-KSI-001` and factory pile ID `19046744073709551615` directly to Greenwood Event Center, Kumasi.
2. [x] **Full OCPP 1.6 Edition 2 Specification Compliance**:
   - Implemented all 10 Section 4 Charge Point operations (`Authorize`, `BootNotification`, `DataTransfer`, `DiagnosticsStatusNotification`, `FirmwareStatusNotification`, `Heartbeat`, `MeterValues`, `StartTransaction`, `StatusNotification`, `StopTransaction`).
   - Implemented all 18 Section 5 Central System operations (`RemoteStartTransaction`, `RemoteStopTransaction`, `UnlockConnector`, `Reset`, `ChangeAvailability`, `ChangeConfiguration`, `GetConfiguration`, `ClearCache`, `TriggerMessage`, `ReserveNow`, `CancelReservation`, `SetChargingProfile`, `ClearChargingProfile`, `GetCompositeSchedule`, `GetLocalListVersion`, `SendLocalList`, `GetDiagnostics`, `UpdateFirmware`).
   - Implemented all Section 9 Standard Configuration Keys (`HeartbeatInterval`, `MeterValueSampleInterval`, `MeterValuesSampledData`, `AuthorizeRemoteTxRequests`, `LocalAuthorizeOffline`, `UnlockConnectorOnEVSideDisconnect`, `ChargeProfileMaxStackLevel`, `MaxChargingProfilesInstalled`).
3. [x] **MaxPower VCP160 5-Step Commissioning Guide & Virtual HMI**:
   - Embedded the 5-step MaxPower VCP160 physical touchscreen commissioning workflow (`System Maintaining` -> `Parameter Setting` -> `Network` -> `Protocol Type: OCPP-1.6`, `Server Domain Name`, `Server Port`, `Apply` & reboot) and interactive Virtual VCP160 HMI simulator across Web (`WillPowerApp.tsx`), Admin (`WilpowerAdmin.tsx`), and Mobile (`expo-mobile/App.tsx`).

---

### Phase 4: Production Deployment & Store Distribution
> **Status: Configured; Ready for App Store Asset Assembly**  
> **Primary Goal:** Deliver standalone installable mobile apps to the public.

#### Planned & Delivered Engineering:
1. **Progressive Web App (PWA) Distribution (Complete & Live)**:
   - Full Web App Manifest ([`public/manifest.json`](file:///d:/xcharge-ev-platform/public/manifest.json)) and Service Worker ([`public/sw.js`](file:///d:/xcharge-ev-platform/public/sw.js)).
   - Native installation banners with 1-tap Android install and iOS Safari Share guidance.
   - High-resolution ChargeLink GH official logo brand app icons in [`public/icons/`](file:///d:/xcharge-ev-platform/public/icons/).
2. **EAS Standalone App Builds**:
   - Run `eas build -p android --profile production` to generate Google Play Store `.aab` bundles.
   - Run `eas build -p ios --profile production` to build Apple iOS `.ipa` binaries.
3. **App Store & Google Play Console Submission**:
   - Package high-resolution app icons (1024x1024) and splash screens generated from [`public/chargelink-logo.jpeg`](file:///d:/xcharge-ev-platform/public/chargelink-logo.jpeg).
   - Configure privacy policies, Ghana telecom disclosures, and location permission declarations.
4. **Station Owner Web Admin Portal**:
   - Real-time management dashboard for station operators to inspect revenue (GH₵), active charging kilowatts, charger uptime, and tariff schedules.

---

### Phase 5: Legal Defense & Ghana Data Protection Act (Act 843) Suite
> **Status: 100% Production Ready & Verified**  
> **Primary Goal:** Ironclad legal insulation for `CHARGELINK GH LTD` against personal injury, EV traction battery claims, ECG/GRIDCo grid surges, cable drive-offs, unauthorized MoMo usage, and regulatory compliance under Ghana's *Data Protection Act, 2012 (Act 843)* and *Alternative Dispute Resolution Act, 2010 (Act 798)*.

#### Delivered Capabilities:
1. [x] **Comprehensive Terms of Service ([`src/legalData.ts`](file:///d:/xcharge-ev-platform/src/legalData.ts), [`expo-mobile/legalData.ts`](file:///d:/xcharge-ev-platform/expo-mobile/legalData.ts))**:
   - **Operator Entity Declaration**: Registered under `CHARGELINK GH LTD`, Opoku Bandoh Plaza, Asokwa Newroad, Eastern Bypass, Kumasi, Ashanti, Ghana.
   - **High-Voltage EV Charging & Safety Rules**: Strict driver compliance with MaxPower VCP160 (160 kW) protocols, absolute prohibition of third-party non-OEM adapters/splitters, and mandatory vehicle attendance.
   - **Vehicle Damage & Battery Degradation Disclaimers**: Complete insulation against electrochemical cell degradation, thermal runaway, and vehicle battery management system (BMS) failures.
   - **Ghana Utility Grid ("Dumsor" & Surges) Disclaimers**: Complete waiver of liability for ECG/GRIDCo brownouts, blackouts, frequency fluctuations, or sudden voltage spikes.
   - **Cable Drive-Off & Physical Damage Indemnification**: Strict liability on driver for pulling away while tethered, liquid spills, connector drops, or terminal damage.
   - **Payment, MoMo Escrow & Non-Refundable Energy**: Ghanaian Cedi (`GH₵`) enforcement, dynamic pre-auth deposit authorization, automatic pesewa-accurate refund of unspent escrow, non-refundable delivered energy, and telecommunication network fee disclosures.
   - **Automated Overstay & Idle Parking Fees**: Enforcement of idle bay penalty fees (GH₵ 0.50/min after 5-minute grace, capped at GH₵ 10.00) to deter bay monopolization.
   - **Limitation of Liability**: Strict cap limiting claims to the lesser of GH₵ 100.00 or total charging fees paid in the preceding 30 days; total disclaimer of consequential damages.
   - **Dispute Resolution & Mandatory Arbitration**: Exclusive jurisdiction in Kumasi/Accra under Ghana's *Alternative Dispute Resolution Act, 2010 (Act 798)*, individual arbitration only, and explicit waiver of class actions.
2. [x] **Statutory Privacy Policy compliant with Ghana Act 843**:
   - Formal recognition of principles under Ghana's *Data Protection Act, 2012 (Act 843)*.
   - Transparent disclosure of processed data: MSISDN (+233), GPS telemetry, EV VIN/license plate, kilowatt-hour meter records, and payment logs.
   - Lawful bases (contract fulfillment, legal obligation, vital interests).
   - 6-year statutory retention for Ghana Revenue Authority (GRA) tax audit trails.
   - Clear driver rights (access, rectification, erasure, and right to lodge complaints with the Data Protection Commission (DPC) of Ghana).
3. [x] **Interactive Web Legal Center ([`src/components/TermsAndPrivacyModal.tsx`](file:///d:/xcharge-ev-platform/src/components/TermsAndPrivacyModal.tsx))**:
   - Integrated into [`src/components/SignUpScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/SignUpScreen.tsx) and [`src/components/DriverProfileModal.tsx`](file:///d:/xcharge-ev-platform/src/components/DriverProfileModal.tsx).
   - Live real-time clause search, instant category jumps, Act 843 statutory notices, and smooth tab switching.
4. [x] **Native Expo Mobile Legal Reader ([`expo-mobile/screens/LegalScreen.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/screens/LegalScreen.tsx))**:
   - Direct modal reader in [`expo-mobile/screens/SignUpScreen.tsx`](file:///d:/xcharge-ev-platform/expo-mobile/screens/SignUpScreen.tsx) and Driver Settings.
   - Safe-area insets, dark palette styling, search filtering, and 1-tap agreement buttons.

---

### Phase 6: Brand Assets, Authentic App Icons & Instant Launch Screen
> **Status: 100% Production Ready & Verified**  
> **Primary Goal:** Transform the visual entry point of ChargeLink GH into an authentic luxury EV charging OS experience using the client's official source of truth (`public/chargelink-logo.jpeg`).

#### Delivered Capabilities:
1. [x] **High-Resolution Icon Generation Pipeline ([`scripts/generate-icons.cjs`](file:///d:/xcharge-ev-platform/scripts/generate-icons.cjs))**:
   - Generates bicubic PWA app icons (512x512, 192x192, 180x180, 48x48) directly from [`public/chargelink-logo.jpeg`](file:///d:/xcharge-ev-platform/public/chargelink-logo.jpeg).
   - Generates safe-padded maskable Android icons (`icon-maskable-512.png` and `adaptive-icon.png`) with 80% safe zone padding, eliminating any clipping on Samsung, Pixel, or Xiaomi launchers.
   - Produces 1284x2778 portrait launch screens for iOS PWA (`apple-splash.png`) and Expo mobile (`splash.png`).
2. [x] **Instant Non-Blocking Pre-Mount Launch Screen ([`index.html`](file:///d:/xcharge-ev-platform/index.html))**:
   - Inlined inside `<div id="root">` with zero JavaScript delay to display the official logo, breathing ambient glow, and tagline before React bundle hydration.
   - Removed `CHARGELINK GH OS` badge for an unencumbered, clean visual brand presentation.
   - Configured `<link rel="apple-touch-startup-image" href="/icons/apple-splash.png">` for native iOS PWA home screen taps.
3. [x] **Immediate Dashboard Access & Replayable Launch HUD ([`src/components/LaunchScreen.tsx`](file:///d:/xcharge-ev-platform/src/components/LaunchScreen.tsx))**:
   - Eliminated artificial loading screen hold on initial app open (`showLaunch: false`), taking drivers straight into the live interactive map and wallet without latency.
   - Replay button in [`ModernHeader.tsx`](file:///d:/xcharge-ev-platform/src/components/ModernHeader.tsx) allows instant on-demand launch screen demonstrations with click-to-dismiss.
4. [x] **Legacy XCHARGE Clean-Up & Theme Unification**:
   - Replaced legacy cyan blade SVGs in [`public/logos/xcharge-logo.svg`](file:///d:/xcharge-ev-platform/public/logos/xcharge-logo.svg) and [`expo-mobile/assets/xcharge-logo.svg`](file:///d:/xcharge-ev-platform/expo-mobile/assets/xcharge-logo.svg) with ChargeLink GH branding.
   - Normalized all default driver emails to `@chargelink.com.gh` across backend, serverless endpoints, and persistent store.
   - Upgraded Service Worker cache version to `chargelink-pwa-v8` in [`public/sw.js`](file:///d:/xcharge-ev-platform/public/sw.js).

### Admin Portal Foundation (2026-10-12)
> **Status: Foundation delivered; production operations modules remain**

The admin surface is intentionally isolated from the normal driver experience. Admins enter through `/admin`, authenticate with a dedicated signed HTTP-only cookie session, and receive a separate dark operations interface.

- [x] Separate `/admin` entry point that never mounts the driver shell.
- [x] Dedicated admin login, session restore, logout, role identity, responsive operations sidebar, and mobile drawer.
- [x] Protected admin overview, station list, network health, station status controls, live session visibility, and OCPP diagnostics.
- [x] Role-aware protection for station writes and OCPP event injection.
- [x] Local development credentials documented in `PROJECT_CONTEXT.md`; production environment variables documented in `.env.example`.
- [ ] Persist station registry and admin audit events beyond the server process lifetime.
- [ ] Build finance reporting, tariff management, driver/fleet administration, staff permissions, and role assignment screens.
- [ ] Add production hardening: rate limiting, CSRF protection, restricted admin origins, secret rotation, and external identity provider or MFA.
- [x] Expose the admin authentication and operations surface through Vercel serverless routing at `api/admin/[...path].ts`.
- [x] Provide built-in first-login admin credentials and a signed-session password-change flow with hashed runtime persistence.
- [x] Keep the hosted admin function self-contained under `api/` to avoid Vercel serverless import failures.
- [x] Preserve the isolated admin shell under both root and project-base-path deployments, with a cache-bumped PWA update.
- [ ] Move the serverless admin station snapshot and diagnostics to a shared persistent store so changes survive function instances and deployments.

### Driver profile workspace update (2026-10-12)

- [x] Added Profile navigation and account-card entry to the normal driver workspace.
- [x] Connected photo upload, name, email, Ghana Card or Driver ID, garage, payment preference, charge limit, and SMS receipt preference to the persistent profile API.
- [ ] Move profile media and serverless profile persistence to durable object storage before high-volume production launch.

### Vercel Serverless Function Zero-Dependency Hardening & Hobby Limit Compliance (2026-10-21)
- [x] Eliminate Node ESM `ERR_MODULE_NOT_FOUND` across all `/api/` serverless functions by removing relative module dependencies.
- [x] Consolidate wallet endpoints into dynamic route `api/wallet/[action].ts` reducing serverless functions from 13 down to 9 (strictly complying with Vercel Hobby plan 12-function ceiling).
- [x] Maintain 100% backward compatibility for `/api/wallet/momo-initiate`, `/api/wallet/momo-confirm`, `/api/wallet/topup`, `/api/wallet/paystack-initialize`, and `/api/wallet/paystack-verify`.
- [x] Make `/api/wallet/momo-initiate` support GET (200 status) and POST (USSD prompt dispatch) to prevent `FUNCTION_INVOCATION_FAILED`.
- [x] Strip Next.js-only `export const config = { api: { bodyParser: false } }` from `api/paystack/webhook.ts`.
- [x] Add `.vercelignore` to exclude `Wilpower.zip` and mobile workspaces from serverless output payloads.




- [x] Added Greenwood Station 2 (CL-KSI-002, 40 kW DC GB/T, 1 bay) alongside Station 1 (CL-KSI-001, 160 kW dual-gun) with per-charger OCPP telemetry, watchdog, endpoints and operator hub selector. [ ] Concurrent multi-session tracking; [ ] Station 2 photo from client.

- [x] Mobile app parity with web for multi-station OCPP hub (charger selector, REAL/SIMULATOR toggle, offline banner, per-charger commissioning values).

- [x] Station photos on web and mobile (Station 1 site + Outlet A/B guns, Station 2 temporary crop). [ ] Replace Station 2 crop with a proper photo.

- [x] Renamed stations to Station A (StationA.jpeg) & Station B (StationB.jpeg), fixed full-length portrait photo framing on web & mobile, and applied selective neumorphism, claymorphism, and ECC design-engineering/a11y polish.

- [x] Fixed mobile sidebar drawer opacity (solid background across all themes) and light-theme Wilpower wordmark contrast (LOGO_PRIMARY).

- [x] Switched Moolre SMS Sender ID to approved 'WillPower' in server/auth.ts and api/auth/send-otp.ts.

- [x] Redesigned Sign-In / Sign-Up web & mobile layout and fixed light/mint contrast bugs with neumorphic/claymorphic card styling.

- [x] Upgraded Moolre SMS dispatch to POST JSON + GET fallback and suppressed sandbox OTP when live SMS succeeds (requires valid MOOLRE_VAS_KEY in Vercel/env).
- [x] Fixed dual-station Charging tab (`WillPowerApp.tsx`) to display both Station 1 (160 kW Dual GB/T) and Station 2 (40 kW Single GB/T) with live Online/Offline status and active `IN USE` badge, and enforced truthful offline `Unavailable` connector status across `/api/stations`, `/api/ocpp/remote-start`, and `MapHomeView.tsx`.
- [x] Hardened prepaid wallet ledger (`server/auth.ts`, `server.ts`): removed all hardcoded demo phone fallbacks across wallet/profile/OCPP endpoints, added strict `heldEscrow > 0` + reference/session idempotency guards, automatic prepaid budget cut-off during charging, automatic DB startup repair (`sanitizeUserWallet`) + 30s MySQL auto-reconnect, and automated 10-case invariant suite (`scripts/test-wallet-invariants.ts`).
- [x] Added full Help & Support page (`src/components/SupportView.tsx` in driver Support tab) with Contact Us details (`info@wilpowerevhub.com`, WhatsApp/Call `054 644 6521`, Greenwood Event Center HQ), two-way Support Ticket submission & live admin replies, and Admin Portal Support Tickets inbox & reply console (`WilpowerAdmin.tsx` + `server/support.ts` persisted in Hostinger MySQL `wilpower_support_tickets`).
- [x] Added WhatsApp & Call hotline (`054 644 6521` / `+233546446521`) to Help & Support, Driver Charging History + Total kWh Charged on Charging tab, Admin Dashboard Network kWh Charged + Recent Charging History + per-customer Total kWh Charged, strengthened Ghana Act 843 Privacy Policy & Terms (data breach safe-harbor + liability cap + mandatory signup consent checkbox), and backend security hardening (env-only Moolre VAS key, HTTP security headers, IP rate limiting, zero API keys in browser DevTools/JS bundles).
- [x] Implemented QR Scan-to-Charge (`src/components/QrScannerModal.tsx`, `src/utils/qrCharger.ts`) with live camera scanning (`jsqr`), QR photo upload fallback, manual charger code entry, native camera deep links (`/?scan=CL-KSI-001&outlet=1`), and Printable Branded Station QR Stickers (`src/components/StationQrStickers.tsx`) inside `/admin` -> Stations.
- [x] Fixed real-hardware OCPP 1.6J charging flow (`server.ts`, `WillPowerApp.tsx`, `MapHomeView.tsx`, `QrScannerModal.tsx`): dispatched live WebSocket `RemoteStartTransaction` / `RemoteStopTransaction` frames to connected physical chargers, enabled starting on `Preparing` (plugged-in) outlets with clear Start/Stop buttons, lowered dynamic prepaid hold minimum to `GH₵ 5.00` (up to `GH₵ 25.00`) with automatic post-Paystack session resume, and moved Help & Support into the Driver Profile menu (restoring 4-tab bottom navigation).
- [x] Upgraded QR scanner (`QrScannerModal.tsx`) with explicit user-gesture **Allow Camera & Scan** prompt + native `CAMERA` / `wa.me` permissions in `expo-mobile/`, replaced all thunderbolt emojis/icons across the live map & UI with the official Wilpower brand pin and `Plug`/`Power` hardware icons, renamed legal entity to **Wilpower** across Terms/Privacy/Deletion docs, and added an interactive full-document `LegalAgreementModal` popup for existing logins and required Sign-Up review.
- [x] Fixed Driver Profile & global modal contrast across Night Drive, Mint Daylight, and Paper Light themes (`src/index.css`) and added explicit amber **`In Use`** charger/outlet indicators across `MapHomeView.tsx`, `WillPowerApp.tsx`, and `QrScannerModal.tsx`.

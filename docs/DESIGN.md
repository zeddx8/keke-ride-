# Design: Keke Ride

> Formal system design document for **Keke Ride** (operated by **Zeddx Tech Developers**, Cape Coast, Ghana), following the `system-design` framework and grounded in the existing Laravel 12 + React/Capacitor codebase.

---

## Requirements

### Users
- **Passengers:** Book rides and package deliveries, pay with Cash or Platform Cashless (Paystack MoMo/Card or In-App Wallet), track live trips, share live trip links, manage saved places, report lost items/issues, and export/delete personal data.
- **Drivers (Riders):** Complete KYC onboarding (Ghana Card, Driver's Licence, vehicle plate, selfie), go online/offline, accept/decline dispatched trips, progress trip stages (`accepted` → `arrived` → `started` → `completed`), verify 4-digit delivery/ride PINs, manage verified MoMo payout details, pay off cash-trip commission debt, and request withdrawals.
- **Admins / Staff (`super_admin`, `operations`, `support`):** Approve/reject driver KYC profiles, monitor live trips, manage incidents and lost-item reports, manage driver ledger balances/payout requests, apply manual adjustments with reason notes, export reports, and inspect audit logs.

### Core Actions (Version 1)
1. Phone OTP authentication (Hubtel SMS) and role-based session handling (`passenger`, `rider`, `admin`).
2. Fare estimation and ride/delivery booking with real-time dispatch to nearby eligible drivers.
3. Live trip tracking over WebSockets (Laravel Reverb) with polling fallback and 4-digit handover PIN verification.
4. Two-way **Driver Ledger** (30% platform commission: `-30%` debit on Cash trips, `+70%` credit on Platform Cashless trips, automatic debt offset, `-₵50.00` debt limit blocking).
5. Platform-managed payments & payouts via **Paystack** (passenger wallet top-up, trip MoMo/Card checkout, driver commission top-up, driver MoMo withdrawals via `ADMIN_APPROVAL` or `AUTO_PAYSTACK`).
6. Safety & compliance: live trip share links (12-hour expiry), `112` emergency dialer, incident/lost-item reporting, personal data export, and account deletion (Ghana Act 843, Act 772, Act 1038).

### Out of Scope (v1)
- Direct passenger-to-driver personal MoMo transfers (removed).
- Microservices, multi-region replication, or database sharding.
- Dynamic ML surge pricing or pooled multi-passenger routing.
- In-app voice/video calling (uses native `tel:` dialer).

### Targets & Constraints
- **Expected v1 scale (Cape Coast launch):** 500 DAU, ~500 completed trips/day.
- **Availability target:** 99.5% uptime on a single DigitalOcean Droplet (current: 512 MB RAM + swap; recommended: 2 GB RAM before public launch).
- **Latency target:** `p95 < 500 ms` for core REST APIs (excluding third-party calls to Paystack, Hubtel, Google Maps, OSRM).
- **Data durability:** Zero loss of ledger/payment records (MySQL transactional ACID with append-only `ledger_transactions` and unique `payment_reference` keys).
- **Devices & network:** Low-to-mid-range Android devices over intermittent 3G/4G networks (Capacitor 8 APK) + web app (`https://keke-ride.online/`).
- **Compliance:** Ghana Data Protection Act, 2012 (Act 843); Electronic Transactions Act, 2008 (Act 772); Cybersecurity Act, 2020 (Act 1038); Google Play Data Safety & Prominent Location Disclosure.

### Assumptions
- Average user performs ~30 API requests per active day.
- Peak traffic is 5×–10× average (morning/evening campus & market rush).
- All monetary values are in Ghanaian Cedis (`GHS` / `₵`), rounded to 2 decimal places (`decimal(12,2)`).
- Platform commission defaults to `0.30` (30%); driver debt limit defaults to `-50.00`; payout mode defaults to `ADMIN_APPROVAL`.

---

## Capacity Estimate

- **Average RPS:**
  $$\frac{500\text{ DAU} \times 30\text{ req/user}}{86{,}400\text{ s}} \approx 0.17\text{ req/s}$$
- **Peak RPS (5×–10×):** ~`1–2 req/s` (plus WebSocket heartbeats/location updates while trips are active).
- **Yearly relational storage (trips + ledger):**
  $$500\text{ trips/day} \times 1{,}500\text{ bytes/record (trip + ledger rows)} \times 365 \approx 274\text{ MB/year}$$
- **Conclusion:** A single Laravel modular monolith with one MySQL database handles v1–v2 load comfortably. **RAM** (not CPU or DB throughput) is the current limiting resource on the 512 MB Droplet.

---

## Architecture

```mermaid
flowchart LR
  P["Passenger (APK / Web)"] --> N["Nginx (TLS)"]
  D["Driver (APK / Web)"] --> N
  A["Admin Dashboard (Web)"] --> N

  N --> API["Laravel 12 API (api.keke-ride.online)"]
  N --> WS["Laravel Reverb WS (reverb.keke-ride.online)"]
  N --> SPA["React Static Dist (keke-ride.online)"]

  API --> DB[("MySQL (keke_app)")]
  API --> Q["Queue Worker (Supervisor)"]
  WS --> DB
  Q --> FCM["Firebase Cloud Messaging"]

  API --> PS["Paystack API & Webhooks"]
  API --> HT["Hubtel SMS OTP"]
  API --> MAP["OSRM / Nominatim / Google Maps"]
```

### Data Flow per Core Action
1. **Ride Request & Dispatch (`POST /api/trips`):**
   - *Sync:* Validate coordinates & payment method, compute quote, check passenger wallet (if `wallet`), create `trips` row (`status=searching`), query eligible online approved drivers excluding busy, currently dispatched, and debt-blocked (`balance <= debt_limit`) drivers, assign nearest driver (`dispatch_rider_id`).
   - *Background:* Dispatch job (`DispatchRideJob`) + Reverb broadcast (`TripRequested`) + Firebase push notification.
2. **Trip Completion & Ledger Settlement (`PATCH /api/trips/{trip}/status`):**
   - *Sync (atomic DB transaction):* Validate state transition (`started → completed`) and delivery PIN (if delivery).
     - `cash`: `DriverLedgerService::recordCashTripCommission()` inserts `-30%` `COMMISSION_DEBIT`.
     - `wallet`: Debits passenger `wallet_balance` (`100%`), marks `payment_status=collected`, inserts `+70%` `TRIP_EARNING_CREDIT`.
     - `mobile_money` (if already `collected` via Paystack): Inserts `+70%` `TRIP_EARNING_CREDIT`.
   - *Background:* Broadcast `TripStatusUpdated`.
3. **Paystack Top-Up / Trip Checkout (`initialize` → Checkout → `webhook` / `verify`):**
   - *Sync:* Server calls Paystack `/transaction/initialize` and returns `authorization_url` + `reference`.
   - *Async (authoritative):* Paystack sends signed `POST /api/paystack/webhook` (`x-paystack-signature` HMAC-SHA512). Server idempotently credits wallet, records `DEBT_TOPUP`, or marks trip `collected` (+ `+70%` driver credit if already completed).
   - *Client fallback:* User can tap **Verify** (`POST .../verify`), calling Paystack `/transaction/verify/{ref}` with identical idempotency.
4. **Driver Withdrawal (`POST /api/driver/wallet/withdraw`):**
   - *Sync (atomic DB transaction):* Locks `driver_wallets`, validates `balance >= amount`, `momo_verified`, `!is_payout_pending`, debits `PAYOUT_DEBIT`, sets `is_payout_pending=true`, creates `payout_requests` (`PENDING`).
   - *Mode `ADMIN_APPROVAL`:* Admin approves/rejects from **Admin → Driver Payouts**. Approval calls Paystack `/transfer` (`PROCESSING`). Rejection reverses balance via `PAYOUT_REVERSAL`.
   - *Mode `AUTO_PAYSTACK`:* Immediately initiates Paystack `/transfer`.
   - *Async webhook:* `transfer.success` → `COMPLETED` (`is_payout_pending=false`); `transfer.failed` / `transfer.reversed` → `FAILED` + automatic `PAYOUT_REVERSAL` credit.

---

## API

### Key Implemented Endpoints

| Method and Path | Auth | Request | Response | Errors |
|---|---|---|---|---|
| `POST /api/trips` | Sanctum (`passenger`) | pickup/dest coords, `service_type`, `payment_method` (`cash`, `wallet`, `mobile_money`) | Created trip + route/fare | `422` validation / insufficient wallet |
| `POST /api/trips/{trip}/accept` | Sanctum (`rider`) | — | Accepted trip | `403` unapproved, `422` debt limit / unavailable |
| `PATCH /api/trips/{trip}/status` | Sanctum (`rider`) | `status` (`arrived`, `started`, `completed`), optional `delivery_pin` | Updated trip | `422` invalid transition / PIN |
| `POST /api/trips/{trip}/paystack/initialize` | Sanctum (`passenger`) | — | `authorization_url`, `reference`, `test_mode` | `403`, `422`, `502`, `503` |
| `POST /api/trips/{trip}/paystack/verify` | Sanctum (`passenger`) | `{ reference }` | `payment_status: collected` | `403`, `422`, `502` |
| `GET /api/driver/wallet` | Sanctum (`rider`) | — | `wallet`, `transactions`, `payout_requests`, `payout_mode` | `403` |
| `PUT /api/driver/wallet/momo` | Sanctum (`rider`) | `{ momo_number, momo_network }` | Updated `wallet` | `422` invalid GH number/network |
| `POST /api/driver/wallet/topup/initialize` | Sanctum (`rider`) | `{ amount }` | `authorization_url`, `reference` | `422`, `502`, `503` |
| `POST /api/driver/wallet/topup/verify` | Sanctum (`rider`) | `{ reference }` | Updated wallet & ledger | `403`, `422`, `502` |
| `POST /api/driver/wallet/withdraw` | Sanctum (`rider`) | `{ amount }` | Created `payout`, updated wallet | `422` unverified / pending / insufficient |
| `GET /api/admin/driver-wallets` | Sanctum (`admin.role`) | `?filter=all\|in_debt\|payable` | Driver wallet rows | `403` |
| `POST /api/admin/payout-requests/{payout}/approve` | Sanctum (`admin.role`) | — | Updated `payout` | `422` |
| `POST /api/admin/payout-requests/{payout}/reject` | Sanctum (`admin.role`) | `{ reason }` | Updated `payout` (reversed) | `422` |
| `POST /api/admin/driver-wallets/{driver}/adjust` | Sanctum (`admin.role`) | `{ type, amount, reason }` | Created ledger entry, new `balance` | `422` |
| `POST /api/paystack/webhook` | HMAC-SHA512 (`x-paystack-signature`) | Paystack event payload | `{ status: "ok" \| "ignored" }` | `401` invalid signature |
| `POST /api/passenger/support` | Sanctum | `{ subject, message }` | Support confirmation (+ `lost_item` `TripIncident` sync) | `422` |
| `GET /api/account/export` | Sanctum | — | JSON export (account, settings, saved places, ride history) | `429` throttled |

### API Hardening Status
- **Implemented:** Client-supplied `Idempotency-Key` headers on `POST /api/trips` and `POST /api/driver/wallet/withdraw` (backed by unique nullable `idempotency_key` columns), plus public `GET /api/app/config` (`min_android_version`, `latest_android_version`, `play_store_url`, `maintenance_mode`).
- **Implemented:** `capacitor.config.ts` switched to `cleartext: false` and `androidScheme: 'https'`.
- **Implemented:** Scheduled weekly driver payouts (`keke:payouts-weekly --mode=ADMIN_APPROVAL`) registered in `routes/console.php` for **every Monday at 08:00 (`Africa/Accra`)**.
- **Future Backlog:** `/api/v1/` route prefix when introducing breaking changes, cursor pagination for high-volume histories, and Sentry crash reporting.

---

## Data Model

### Core Entities & Concurrency Rules
- **`users`:** `id`, `role` (`passenger`, `rider`, `admin`), `name`, `first_name`, `last_name`, `phone` (unique), `email` (unique nullable), `wallet_balance`, `payment_method`, `preferred_language` (default `en`), `admin_role`, `is_suspended`.
- **`rider_profiles`:** `user_id`, `plate_number`, `verification_status` (`pending`/`approved`/`rejected`), private KYC image paths (signed URLs with 15-min expiry).
- **`trips`:** `passenger_id`, `rider_id`, `service_type` (`ride`/`delivery`), `status`, `estimated_fare`, `payment_method` (`cash`, `wallet`, `mobile_money`), `payment_status` (`pending`/`collected`/`failed`), `payment_collected_at`, `payment_reference` (unique nullable), `delivery_pin`, `share_token`, `completed_at`.
- **`driver_wallets`:** `driver_id` (unique FK), `balance` (`decimal(12,2)` signed), `debt_limit` (default `-50.00`), `momo_number`, `momo_network` (`MTN`/`TELECEL`/`AT`), `momo_verified`, `paystack_recipient_code`, `is_payout_pending`.
- **`ledger_transactions` (append-only):** `id`, `driver_id`, `trip_id` (nullable), `type` (`TRIP_EARNING_CREDIT`, `COMMISSION_DEBIT`, `DEBT_TOPUP`, `PAYOUT_DEBIT`, `PAYOUT_REVERSAL`, `BONUS_CREDIT`, `PENALTY_OR_REFUND`), `amount` (signed), `balance_after`, `payment_reference` (unique nullable), `description`, `created_at`. Indexed on `(driver_id, created_at)` and `(type, created_at)`.
- **`payout_requests`:** `id`, `driver_id`, `amount`, `status` (`PENDING`/`APPROVED`/`PROCESSING`/`COMPLETED`/`FAILED`/`REJECTED`), `momo_number`, `momo_network`, `paystack_transfer_code`, `paystack_reference` (unique nullable), `failure_reason`, `requested_at`, `processed_at`, `processed_by_admin_id`. Indexed on `(status, requested_at)` and `(driver_id, status)`.
- **`trip_incidents`:** `trip_id` (nullable for general lost-item reports), `created_by`, `category` (`lost_item`, `safety`, etc.), `summary`, `reporter_message`, `status`, `assigned_to`, `resolved_at`.
- **`wallet_transactions`:** Passenger wallet ledger with unique `reference` for idempotent Paystack top-ups.

### Race-Condition Prevention
- **Trip acceptance:** `DB::transaction()` + `lockForUpdate()` on both `rider` and `trip` rows; checks `status === 'searching'` and active trip count.
- **Ledger & balance updates:** `DB::transaction()` + `lockForUpdate()` on `driver_wallets` row + unique `payment_reference` check so duplicate webhooks/retries never double-credit or double-debit.
- **Double withdrawal prevention:** `PAYOUT_DEBIT` and `is_payout_pending = true` are set atomically inside the same transaction that creates the `payout_requests` row.

---

## Mobile (`mobile/` — React + Capacitor 8)

- **Stack:** React + TypeScript + Vite + Tailwind + Capacitor 8 (`com.kekeride.app`).
- **Offline & resync:** Foreground Reverb WebSocket subscription + 15s `restoreCurrentTrip` polling + `visibilitychange` / `online` resume listeners. True trip and wallet state are always fetched from the server.
- **Native capabilities:**
  - `@capacitor/geolocation` with Google Play Prominent Disclosure modal.
  - `@capacitor-firebase/messaging` for wake-up push notifications.
  - `@capacitor/filesystem` + `@capacitor/share` for JSON personal data export on Android WebView.
- **Security backlog before Play Store release:**
  - Switch [capacitor.config.ts](../mobile/capacitor.config.ts) from `cleartext: true` / `androidScheme: 'http'` to `cleartext: false` / `androidScheme: 'https'`.
  - Move auth tokens from WebView storage to Android Keystore / iOS Keychain when adding refresh tokens.
  - Add `GET /api/app/config` (`min_android_version`) + forced-update screen for retired APK versions.
  - Add Sentry crash reporting before public release.

---

## Failure and Scale

| What fails | Effect on user | Handling |
|---|---|---|
| **Paystack API slow/down** | Checkout/transfer fails temporarily | `15s` HTTP timeout, clear error message; failed transfers auto-reverse (`PAYOUT_REVERSAL`) and clear `is_payout_pending` |
| **Duplicate Paystack webhook** | Risk of double-credit | Unique `payment_reference` + `lockForUpdate()` check skips duplicates idempotently |
| **Hubtel SMS OTP slow/down** | Login OTP delayed | `10s` timeout + `5s` connect timeout; user can retry with throttling |
| **OSRM / Nominatim / Maps slow** | Route/address lookup delayed | `8s` timeout, place-search cache TTL (`600s`), routing cache TTL (`300s`), fallback to coordinates |
| **Reverb WebSocket drops** | Live marker pauses | Automatic 15s polling fallback + `online`/`visibilitychange` resync |
| **OS kills Android app mid-trip** | App closes | `restoreCurrentTrip` restores active trip, route, PIN, and safety UI on reopen |
| **Droplet OOM during `vite build`** | Deploy fails | `NODE_OPTIONS="--max-old-space-size=1024"` (or upgrade to 2 GB RAM / build in CI) |

**First bottleneck at 10× load:** Single **512 MB Droplet RAM** hosting Nginx, PHP-FPM, MySQL, Reverb, Queue Worker, and frontend builds.
- **Fix when hit:** Upgrade Droplet to 2–4 GB RAM and build `mobile/dist/` off-box (CI). Beyond that, move MySQL to a managed database instance.

---

## Decisions

| Decision | Rejected Alternative | Reason | Revisit When |
|---|---|---|---|
| Laravel + MySQL modular monolith | Microservices | Low v1 RPS (`< 2`); far simpler ops & ACID transactions | > 50 RPS or multiple teams |
| Append-only `ledger_transactions` + signed `driver_wallets.balance` | Direct passenger→driver MoMo transfers | Supports 30% commission, cash debt offset, refunds, and full auditability | Multi-currency or regulated marketplace escrow |
| Paystack webhooks as source of truth | Trusting client callback status | Prevents spoofed payment confirmations | Adding a second PSP (e.g., Hubtel Payments) |
| Configurable `PAYOUT_MODE` (`ADMIN_APPROVAL` \| `AUTO_PAYSTACK`) | Hardcoded instant payouts only | Protects platform treasury while launching; easy switch to automated payouts | Fraud history & float balance mature |
| Capacitor hybrid app | Native Kotlin/Swift rewrite | Small team shipping Android + Web from one codebase | Background GPS limits or heavy native map needs |

---

## Build Phases (Current Status)

1. **Completed:** Core auth, KYC, trip booking/dispatch, Reverb real-time tracking, delivery PINs, safety/share links, Admin Dashboard, Paystack wallet + trip checkout, emerald-green navigation UI, and Two-Way Driver Ledger & Payouts (`7b4c47e`).
2. **Next (Pre-Launch Hardening):**
   - Rotate exposed Paystack `sk_live_...` key and verify `api.keke-ride.online` webhook/callback URLs.
   - Set `cleartext: false` / `androidScheme: 'https'` in `capacitor.config.ts`.
   - Add `Idempotency-Key` support to `POST /api/trips` and `POST /api/driver/wallet/withdraw`.
   - Add Sentry crash reporting and `min_android_version` forced-update check.
   - Upgrade Droplet from 512 MB to 2 GB RAM and schedule `php artisan keke:payouts-weekly` in cron (if using weekly payouts).
3. **Launch:** Fill placeholders & publish `docs/legal/*`, build signed Release `.aab`, complete Google Play Data Safety & Location forms.

---

## Open Questions
- Should weekly automated payouts (`keke:payouts-weekly`) run every Monday in `ADMIN_APPROVAL` mode or `AUTO_PAYSTACK` mode once live?
- Should driver MoMo verification be upgraded from self-entry to Paystack Account/Name Resolution (or OTP check) before allowing withdrawals?
- What is the target timeline to upgrade the DigitalOcean Droplet from 512 MB to 2 GB RAM?

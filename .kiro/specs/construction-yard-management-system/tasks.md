# Implementation Plan: Construction Yard Management System (CYMS)

## Overview

Implementation follows six sequential phases: environment setup, authentication, frontend shell, dispatch engine, map/tracking, and Daraja payments. Each phase builds on the previous. The stack is Node.js/Express + PostgreSQL/Drizzle ORM on the server and Vanilla HTML/CSS/JS on the client, with Socket.io for real-time features and Safaricom Daraja API for M-Pesa payments.

## Tasks

- [x] 1. Environment & Database Setup
  - [x] 1.1 Initialise project structure and install server dependencies
    - Create `server/` directory with `package.json`; install `express`, `drizzle-orm`, `pg`, `drizzle-kit`, `jsonwebtoken`, `bcrypt`, `cookie-parser`, `helmet`, `express-rate-limit`, `zod`, `axios`, `nodemailer`, `socket.io`, `fast-check`, `jest`
    - Create `server/index.js` entry point wiring Express, cookie-parser, helmet, and Socket.io
    - Create `server/config/db.js` with Drizzle + `pg` pool using `DATABASE_URL` env var
    - Create `.env.example` listing all required env vars (`DATABASE_URL`, `JWT_SECRET`, `ZOHO_USER`, `ZOHO_PASS`, `DARAJA_CONSUMER_KEY`, `DARAJA_CONSUMER_SECRET`, `DARAJA_SHORTCODE`, `DARAJA_PASSKEY`, `DARAJA_B2C_INITIATOR`, `DARAJA_B2C_SECURITY_CREDENTIAL`, `MAPBOX_TOKEN`, `COMMISSION_RATE`, `DISPATCH_RADIUS_KM`)
    - _Requirements: 1, 14.4_

  - [x] 1.2 Define Drizzle ORM schema and run initial migration
    - Create `server/db/schema.js` with all enums and tables exactly as specified in the design: `users`, `otps`, `materials`, `vehicles`, `orders`, `payments`, `disputes`
    - Add `drizzle.config.js` pointing at `server/db/schema.js`
    - Run `drizzle-kit generate` and `drizzle-kit migrate` to apply schema to PostgreSQL
    - _Requirements: 1, 3, 4, 6, 9, 11_

  - [x] 1.3 Create Jest configuration and test scaffolding
    - Add `jest.config.js` with `testEnvironment: 'node'` and `testMatch: ['**/__tests__/**/*.test.js']`
    - Create `server/__tests__/` directory with a placeholder `setup.js` that initialises a test DB connection
    - Install `pg-mem` for in-memory PostgreSQL in tests
    - _Requirements: 14_

- [x] 2. Authentication & Security API
  - [x] 2.1 Implement JWT auth middleware and RBAC middleware
    - Create `server/middleware/auth.js`: extract JWT from `HttpOnly` cookie, verify with `HS256`, attach `req.user`; return 401 on missing/invalid/expired token; return 401 if `user.is_active = false` or `email_verified = false`
    - Create `requireRole(...roles)` factory in same file; return 403 if `req.user.role` not in allowed list
    - _Requirements: 1.5, 1.6, 1.7, 15.4_

  - [ ]\* 2.2 Write property tests for auth middleware (P4, P5, P28, P32)
    - **Property 4: Missing/invalid JWT always returns 401** — `fc.string()` for tampered tokens — **Validates: Requirements 1.6**
    - **Property 5: Unauthorized role always returns 403** — `fc.constantFrom(...roles)` cross-product — **Validates: Requirements 1.7**
    - **Property 28: Deactivated user cannot log in** — `fc.record({ email, password })` — **Validates: Requirements 10.4**
    - **Property 32: Unverified user denied access** — `fc.record({ userId })` — **Validates: Requirements 15.4**

  - [x] 2.3 Implement Zod validation middleware
    - Create `server/middleware/validate.js`: accept a Zod schema, call `schema.safeParse(req.body)`, return 400 with `error.issues` on failure
    - _Requirements: 1.9, 14.1, 14.2_

  - [ ]\* 2.4 Write property test for input validation (P7)
    - **Property 7: Invalid body returns 400 with no DB mutation** — `fc.record(...)` with missing/wrong-type fields — **Validates: Requirements 1.9, 14.1, 14.2**

  - [x] 2.5 Implement OTP Service
    - Create `server/services/otp.js`: `generateOtp(userId)` uses `crypto.randomInt(100000, 999999)`, bcrypt-hashes the value, inserts into `otps` table with `created_at`; `sendOtpEmail(email, otp)` sends branded HTML email via Nodemailer + Zoho SMTP; `verifyOtp(userId, submittedOtp)` checks non-invalidated OTP within 10-minute window; `resendOtp(userId)` invalidates prior OTPs then calls `generateOtp`
    - HTML email template must include Octabell logo `<img>`, OTP in large styled `<div>`, expiry notice, brand colors `#FF6B35` / `#1A1A2E`
    - _Requirements: 15.1, 15.2, 15.3, 15.8_

  - [ ]\* 2.6 Write property tests for OTP Service (P30, P31, P33, P34, P35)
    - **Property 30: OTP is 6 digits with timestamp** — `fc.integer()` for user id — **Validates: Requirements 15.1**
    - **Property 31: OTP email contains required elements** — `fc.integer({ min: 100000, max: 999999 })` — **Validates: Requirements 15.3**
    - **Property 33: Correct OTP within expiry verifies account** — `fc.integer({ min: 100000, max: 999999 })` — **Validates: Requirements 15.5**
    - **Property 34: Wrong OTP returns 400, no state change** — `fc.string()` for wrong OTP values — **Validates: Requirements 15.6**
    - **Property 35: OTP resend invalidates prior OTPs** — `fc.integer()` for user id — **Validates: Requirements 15.8**

  - [x] 2.7 Implement auth routes (`/api/auth/*`)
    - Create `server/routes/auth.js` with POST `/register` (Zod validation, bcrypt hash, insert user, call OTP service, return 201), POST `/verify-otp` (call `verifyOtp`, set `email_verified = true`, `is_active = true`), POST `/resend-otp` (rate-limit 5/hr/email, call `resendOtp`), POST `/login` (validate credentials, check `is_active` + `email_verified`, issue JWT in `HttpOnly; Secure; SameSite=Strict` cookie), POST `/logout` (clear cookie), GET `/me` (auth required)
    - Apply `express-rate-limit`: auth endpoints 10 req/min/IP; resend-otp 5 req/hr/email
    - Return 409 on duplicate phone or verified email
    - _Requirements: 1.1–1.9, 15.1–15.10_

  - [ ]\* 2.8 Write property tests for auth routes (P1, P2, P3, P6, P36)
    - **Property 1: Password hashing round-trip** — `fc.string()` for passwords — **Validates: Requirements 1.2**
    - **Property 2: JWT payload integrity** — `fc.record({ id: fc.integer(), role: fc.constantFrom(...roles) })` — **Validates: Requirements 1.3**
    - **Property 3: Invalid credentials always return 401** — `fc.emailAddress()`, `fc.string()` — **Validates: Requirements 1.4**
    - **Property 6: Duplicate phone number rejected** — `fc.string({ minLength: 10, maxLength: 15 })` — **Validates: Requirements 1.8**
    - **Property 36: Duplicate verified email rejected** — `fc.emailAddress()` — **Validates: Requirements 15.10**

- [ ] 3. Checkpoint — Ensure all auth tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. Core Data API (Materials, Vehicles, Orders)
  - [x] 4.1 Implement materials routes (`/api/materials`)
    - Create `server/routes/materials.js`: GET `/` (list active materials, auth required), POST `/` (Quarry_Owner only, Zod validation, insert material), PUT `/:id` (Quarry_Owner only, update `price_per_ton` / `available_qty` / `is_active`, set `updated_at`), DELETE `/:id` (Quarry_Owner only, set `is_active = false`)
    - _Requirements: 3.1–3.6_

  - [ ]\* 4.2 Write property tests for materials (P8, P9, P10)
    - **Property 8: Material update round-trip** — `fc.float({ min: 0.01 })` for price/qty — **Validates: Requirements 3.2, 3.3**
    - **Property 9: Inventory deduction invariant** — `fc.float()` for A and Q where Q ≤ A — **Validates: Requirements 3.4**
    - **Property 10: Over-order rejection** — `fc.float()` for Q > A — **Validates: Requirements 3.5**

  - [x] 4.3 Implement vehicles routes (`/api/vehicles`) and driver availability endpoint
    - Create `server/routes/vehicles.js`: GET `/` (Driver only, own vehicle), POST `/` (Driver only, Zod validation, insert vehicle), PUT `/:id` (Driver only, update fields)
    - Add POST `/api/drivers/availability` (Driver only): validate driver has a registered vehicle before allowing `AVAILABLE`; update `driver_status`; enforce valid OFFLINE↔AVAILABLE transitions only
    - _Requirements: 11.1–11.4, 5.6_

  - [x] 4.4 Implement order placement route (`POST /api/orders`)
    - Create `server/routes/orders.js`: POST `/` (Contractor only, Zod validation for `material_id`, `quantity_tons`, `delivery_lat`, `delivery_lng`); check `available_qty >= quantity_tons` (return 400 if not); compute `total_cost = quantity_tons * price_per_ton`; insert order with `status = 'Pending'`; call `dispatch.findNearestQuarry`; update order with `quarry_owner_id` and `status = 'Matched'`; return order summary
    - _Requirements: 4.1–4.5_

  - [ ]\* 4.5 Write property tests for order creation (P11, P12)
    - **Property 11: New order starts as Pending with correct total_cost** — `fc.float()` for qty and price — **Validates: Requirements 4.1, 4.2**
    - **Property 12: Dispatch returns nearest qualifying quarry** — `fc.array(fc.record({ lat, lng, qty }))` — **Validates: Requirements 4.3**

  - [x] 4.6 Implement remaining order routes (GET, confirm, delivered, dispute)
    - GET `/api/orders` (role-filtered: Contractor sees own, Driver sees assigned, Quarry_Owner sees matched, Admin sees all)
    - GET `/api/orders/:id` (auth, ownership check)
    - POST `/api/orders/:id/confirm` (Contractor only, trigger STK Push via Payment Service, set `checkout_request_id`)
    - POST `/api/orders/:id/delivered` (Driver only, trigger B2C disbursement, update `status = 'Delivered'`)
    - POST `/api/orders/:id/dispute` (Contractor only, insert dispute record, set `status = 'Disputed'`, emit `dispute:raised` to Admin)
    - _Requirements: 4.6, 6.1–6.9, 9.1_

  - [x] 4.7 Implement admin routes (`/api/admin/*`)
    - Create `server/routes/admin.js`: GET `/ledger` (paginated payments), GET `/analytics` (total orders, revenue, commission, active users), GET `/users` (all users with role/name/phone/status), PUT `/users/:id/status` (activate/deactivate), POST `/orders/:id/disburse` (manual B2C for disputed orders)
    - _Requirements: 9.3, 10.1–10.4_

- [ ] 5. Checkpoint — Ensure all data API tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. Dispatch Engine & Socket.io Real-Time Layer
  - [x] 6.1 Implement Haversine query helper and quarry matching
    - Create `server/services/dispatch.js`: implement `haversineKm(lat1, lng1, lat2, lng2)` using the SQL snippet from the design; implement `findNearestQuarry(deliveryLat, deliveryLng, materialType, quantityTons)` using Drizzle raw query with Haversine ordering; return nearest quarry or `null` if none within `DISPATCH_RADIUS_KM`
    - _Requirements: 4.3_

  - [x] 6.2 Implement driver state machine and ring broadcast logic
    - In `server/services/dispatch.js`: implement `isValidTransition(from, to)` enforcing the 7 allowed transitions from the design state machine; implement `queryDriversInRing(quarryLat, quarryLng, radiusKm, quantityTons)` filtering by `driver_status = 'AVAILABLE'` and `vehicle.capacity_tons >= quantityTons`, sorted by Haversine distance ascending; implement `dispatchOrder(order, quarry, io)` with the three-ring loop (5 km/30 s, 10 km/30 s, 20 km/60 s), parallel `job:offered` broadcast, `raceAcceptance` promise, winner assignment, loser `job:claimed` reset
    - Emit `availability:low` before each ring if total AVAILABLE drivers within 20 km < 3
    - _Requirements: 5.1–5.5, 11.2_

  - [ ]\* 6.3 Write property tests for dispatch engine (P12, P13, P14, P15, P16, P17, P18, P20, P21)
    - **Property 12: Dispatch returns nearest qualifying quarry** — `fc.array(fc.record({ lat, lng, qty }))` — **Validates: Requirements 4.3**
    - **Property 13: Ring 1 broadcast membership** — `fc.array(fc.record({ driver fields }))` — **Validates: Requirements 5.1, 11.2**
    - **Property 14: Tiered ring expansion on no acceptance** — `fc.record({ rings, drivers at various distances })` — **Validates: Requirements 5.5**
    - **Property 15: Drivers sorted by distance within ring** — `fc.array(fc.record({ driverId, distanceKm }))` shuffled — **Validates: Requirements 5.1**
    - **Property 16: Parallel offer — first accept wins, others get job:claimed** — `fc.array(fc.integer({ min: 1 }))` — **Validates: Requirements 5.2, 5.3**
    - **Property 17: JOB_OFFERED driver excluded from new broadcasts** — `fc.integer()` for driver id — **Validates: Requirements 5.4**
    - **Property 18: Driver state machine valid transitions only** — `fc.constantFrom(...driverStatuses)` cross-product — **Validates: Requirements 5.2, 5.4, 7.1**
    - **Property 20: Low availability warning threshold** — `fc.integer({ min: 0, max: 10 })` for driver count — **Validates: Requirements 5.1**
    - **Property 21: Driver assignment locks status to ON_PICKUP** — `fc.integer()` for driver/order ids — **Validates: Requirements 5.2, 5.4**

  - [x] 6.4 Implement Socket.io server and event handlers
    - Create `server/socket/handlers.js`: authenticate socket connections by verifying JWT cookie on `connection`; register handlers for `job:accept`, `job:declined`, `location:update`, `pickup:confirmed`, `driver:location`; implement room-based routing (drivers join `driver:{id}`, contractors join `order:{orderId}`, admins join `admin` room)
    - `location:update` handler: only relay as `location:relay` to `order:{orderId}` room when driver's `driver_status = 'IN_TRANSIT'`; ignore when `ON_PICKUP` or other states
    - `pickup:confirmed` handler: transition driver `ON_PICKUP → IN_TRANSIT`, update `order.status = 'In_Transit'`, emit `order:status` to contractor
    - Wire `handlers.js` into `server/index.js`
    - _Requirements: 5.1–5.3, 7.1–7.5, 12.1–12.4_

  - [ ]\* 6.5 Write property tests for Socket.io relay logic (P19, P25, P29)
    - **Property 19: GPS relay gated on IN_TRANSIT state** — `fc.constantFrom(...driverStatuses)`, `fc.record({ lat, lng })` — **Validates: Requirements 7.3**
    - **Property 25: GPS relay round-trip lat/lng identity** — `fc.record({ lat: fc.float(-90,90), lng: fc.float(-180,180) })` — **Validates: Requirements 7.3**
    - **Property 29: WebSocket notifications reach correct parties** — `fc.constantFrom(...orderEvents)` — **Validates: Requirements 12.1–12.4**

- [ ] 7. Checkpoint — Ensure all dispatch and socket tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 8. Daraja API Escrow Integration
  - [x] 8.1 Implement Payment Service (STK Push + B2C)
    - Create `server/services/payment.js`: implement OAuth token fetch with in-memory cache and expiry check; implement `initiateStkPush(phone, amount, orderId)` calling Daraja Lipa Na M-Pesa Online endpoint, returning `CheckoutRequestID`; implement `initiateB2C(phone, amount, orderId, occasion)` calling Daraja B2C endpoint, returning `ConversationID`; throw typed `DarajaAuthError` on token refresh failure
    - Load all Daraja credentials from env vars
    - _Requirements: 6.1, 6.5, 6.6_

  - [x] 8.2 Implement Daraja callback routes
    - Add POST `/api/payments/callback` (public): parse STK Push result; on success create `Payment` record with `type = 'Escrow_Deposit'`, `status = 'Completed'`, `mpesa_receipt`; update order status; trigger `dispatchOrder`; on failure set order `status = 'Pending'`, emit `order:status` to contractor
    - Add POST `/api/payments/b2c-callback` (public): parse B2C result; on success create `Payment` record with `type = 'Escrow_Release'`, `status = 'Completed'`; when both disbursements complete set `order.status = 'Delivered'`; on failure create `Payment` with `status = 'Failed'`, emit `notification:new` to Admin
    - _Requirements: 6.2, 6.3, 6.7, 6.8, 6.9_

  - [ ]\* 8.3 Write property tests for payment service (P22, P23, P24, P26)
    - **Property 22: Escrow deposit record on successful STK callback** — `fc.record({ mpesa_receipt: fc.string() })` — **Validates: Requirements 6.2, 6.9**
    - **Property 23: Commission calculation invariant** — `fc.float({ min: 0 })` for total, `fc.float({ min: 0, max: 1 })` for rate — **Validates: Requirements 6.4**
    - **Property 24: Delivery disbursement creates Escrow_Release records** — `fc.record({ orderId, amounts })` — **Validates: Requirements 6.7**
    - **Property 26: Dispute blocks disbursement** — `fc.integer()` for order ids — **Validates: Requirements 9.2**

  - [x] 8.4 Implement dispute resolution and audit trail
    - In `server/routes/admin.js` POST `/orders/:id/disburse`: verify `order.status = 'Disputed'`; call `initiateB2C` for appropriate parties; update `disputes` record with `resolved_by` (Admin id) and `resolved_at` timestamp
    - _Requirements: 9.3, 9.4_

  - [ ]\* 8.5 Write property test for dispute audit trail (P27)
    - **Property 27: Dispute resolution audit trail** — `fc.integer()` for admin id — **Validates: Requirements 9.4**

- [ ] 9. Checkpoint — Ensure all payment and dispute tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Frontend Foundations & UI Shell
  - [x] 10.1 Create CSS design system
    - Create `client/css/variables.css` with CSS custom properties for all theme colors (`--color-primary: #FF6B35`, `--color-dark: #1A1A2E`, spacing scale, typography scale, border-radius, shadow tokens)
    - Create `client/css/base.css` with reset, body defaults, gradient text utility class, glassmorphism card utility class, button styles with hover transitions, responsive grid/flex utilities
    - Create `client/css/dashboard.css` with sidebar, topbar, content area, notification badge styles
    - _Requirements: 13.1–13.6_

  - [x] 10.2 Create HTML pages and navigation shell
    - Create `client/index.html` (login form with glassmorphism background), `client/register.html` (registration form), `client/verify-otp.html` (OTP input form)
    - Create `client/dashboard/contractor.html`, `client/dashboard/quarry-owner.html`, `client/dashboard/driver.html`, `client/dashboard/admin.html` — each with sidebar nav, notification badge, and role-specific content sections
    - _Requirements: 2.1–2.5, 13.3–13.5_

  - [x] 10.3 Create JS API wrapper and auth module
    - Create `client/js/api.js`: `apiFetch(path, options)` wrapper around `fetch` that sets `credentials: 'include'`, handles 401 redirects to login, and returns parsed JSON or throws typed errors
    - Create `client/js/auth.js`: `login(email, password)`, `register(data)`, `verifyOtp(otp)`, `resendOtp()`, `logout()`, `getMe()` — all calling `apiFetch`; on login success redirect to role-appropriate dashboard; on wrong-role dashboard access redirect to correct dashboard
    - _Requirements: 1.3, 1.5, 2.5_

  - [x] 10.4 Create Socket.io client wrapper
    - Create `client/js/socket.js`: initialise `io()` connection; expose `on(event, handler)` and `emit(event, data)` wrappers; handle reconnection; export singleton
    - _Requirements: 7.2, 12.1–12.5_

- [x] 11. Map Integration & Real-Time Tracking UI
  - [x] 11.1 Implement Mapbox GL JS helper module
    - Create `client/js/map.js`: `initMap(containerId, center)` initialises Mapbox GL JS map with token from meta tag; `addMarker(map, lat, lng, type)` adds quarry/driver/delivery markers; `animateMarker(marker, lat, lng)` smoothly transitions marker to new coordinates; `setDeliveryMarker(map, lat, lng)` pins delivery destination
    - _Requirements: 8.1–8.5_

  - [x] 11.2 Implement contractor order placement UI with map
    - Create `client/js/pages/contractor.js`: render active orders list and order history; implement "Place Order" modal with Mapbox map for delivery location selection (click-to-pin + address search); fetch active materials for dropdown; submit order via `apiFetch`; display matched quarry summary and total cost; trigger STK Push confirm flow
    - Wire `socket.js` to handle `order:status`, `location:relay`, `availability:low`, `order:no_availability` events; animate driver marker on `location:relay`; show delivery destination marker
    - _Requirements: 4.1–4.6, 7.1, 7.4, 7.6, 8.2–8.4_

  - [x] 11.3 Implement driver dashboard UI
    - Create `client/js/pages/driver.js`: render availability toggle (disabled if no vehicle registered); display active job details; on `job:offered` show offer card with countdown timer and accept/decline buttons; emit `job:accept` or `job:declined` via socket; on job accepted show quarry navigation map with delivery destination marker; emit `pickup:confirmed` when loaded; start `navigator.geolocation.watchPosition` on `IN_TRANSIT`, emit `location:update` at each position fix; emit stop on delivery; show warning if geolocation unsupported
    - _Requirements: 5.2, 5.6, 7.2, 7.5, 7.7, 8.5, 11.4_

  - [x] 11.4 Implement quarry owner and admin dashboard UIs
    - Create `client/js/pages/quarry-owner.js`: inventory table with inline price/qty edit forms; "Add Material" form; handle `notification:new` for incoming orders
    - Create `client/js/pages/admin.js`: paginated payment ledger table; analytics summary cards; users table with activate/deactivate toggle; disputed orders list with manual disburse button; handle `dispute:raised` socket event
    - _Requirements: 2.2, 2.4, 3.1–3.6, 9.3, 10.1–10.4, 12.4_

- [x] 12. Final Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Property tests use fast-check with `{ numRuns: 100 }` and must include the comment tag `// Feature: construction-yard-management-system, Property N: <property_text>`
- Property tests run against an in-memory test DB (`pg-mem`) to avoid side effects
- Daraja callbacks must be reachable from the internet in development — use `ngrok` or similar tunnel for local testing
- The Mapbox token should be injected via a `<meta name="mapbox-token">` tag in HTML pages and read by `map.js`

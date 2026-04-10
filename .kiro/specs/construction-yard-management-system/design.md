# Design Document: Construction Yard Management System (CYMS)

## Overview

CYMS is a multi-role web platform for Octabell Sourcing Limited that orchestrates the ordering, dispatch, and delivery of construction materials (sand, ballast, hardcore). It connects three primary actors — Contractors (buyers), Quarry Owners (suppliers), and Drivers (transporters) — under Admin oversight, with an integrated M-Pesa escrow payment system, real-time GPS tracking, and role-based dashboards.

The system follows a classic three-tier architecture: a Vanilla JS frontend served as static files, a Node.js/Express REST + WebSocket backend, and a PostgreSQL database. Real-time features (driver tracking, notifications, job broadcasts) are handled by Socket.io. Payments flow through Safaricom Daraja API (STK Push C2B for collection, B2C for disbursement). Email OTP verification uses Nodemailer with Zoho Mail SMTP.

## Architecture

### System Components

```mermaid
graph TB
    subgraph Client ["client/ (Browser)"]
        UI[Vanilla HTML/CSS/JS Pages]
        MapSDK[Mapbox GL JS]
        SocketClient[Socket.io Client]
    end

    subgraph Server ["server/ (Node.js + Express)"]
        REST[REST API Router]
        WS[Socket.io Server]
        AuthMW[JWT Auth Middleware]
        DispatchEngine[Dispatch Engine]
        OTPService[OTP Service]
        PaymentService[Payment Service]
    end

    subgraph External
        Daraja[Safaricom Daraja API]
        ZohoSMTP[Zoho Mail SMTP]
        MapboxAPI[Mapbox API]
    end

    subgraph DB ["PostgreSQL"]
        PG[(Database)]
    end

    UI -->|HTTP REST| REST
    UI -->|WebSocket| WS
    MapSDK -->|Tiles/Geocoding| MapboxAPI
    SocketClient <-->|Events| WS
    REST --> AuthMW
    AuthMW --> DispatchEngine
    AuthMW --> OTPService
    AuthMW --> PaymentService
    REST --> PG
    WS --> PG
    DispatchEngine --> PG
    PaymentService -->|STK Push / B2C| Daraja
    OTPService -->|SMTP| ZohoSMTP
    Daraja -->|Callback| REST
```

### Data Flow: Order Lifecycle

```mermaid
sequenceDiagram
    participant C as Contractor
    participant API as REST API
    participant DE as Dispatch Engine
    participant WS as WebSocket Server
    participant D as Driver
    participant Daraja as Daraja API

    C->>API: POST /orders (material, qty, coords)
    API->>DE: findNearestQuarry(coords, material, qty)
    DE-->>API: quarry match
    API-->>C: order summary + total cost
    C->>API: POST /orders/:id/confirm
    API->>Daraja: STK Push (phone, amount)
    Daraja-->>API: payment callback (success)
    API->>DE: dispatchOrder(order, quarry)
    DE->>WS: availability:low (if < 3 drivers in 20 km)
    WS-->>C: availability:low warning
    DE->>WS: job:offered → Ring 1 drivers (≤5 km, 30 s window)
    WS->>D: job:offered { orderId, expiresAt }
    D->>WS: job:accept { orderId }
    WS->>API: assign driver (first accept wins)
    API->>WS: job:claimed → other Ring 1 drivers
    API-->>C: order:status (Driver_Assigned)
    D->>WS: location:update (lat, lng) [ON_PICKUP — not relayed]
    D->>WS: pickup:confirmed { orderId }
    WS->>API: transition driver ON_PICKUP → IN_TRANSIT
    API-->>C: order:status (In_Transit)
    D->>WS: location:update (lat, lng) [IN_TRANSIT — relayed]
    WS-->>C: location:relay (lat, lng)
    D->>API: POST /orders/:id/delivered
    API->>Daraja: B2C to QuarryOwner + Driver
    API-->>C: order:status (Delivered)
```

### Project Structure

```
cyms/
├── client/
│   ├── index.html          # Landing / login
│   ├── register.html
│   ├── verify-otp.html
│   ├── dashboard/
│   │   ├── contractor.html
│   │   ├── quarry-owner.html
│   │   ├── driver.html
│   │   └── admin.html
│   ├── css/
│   │   ├── variables.css   # CSS custom properties
│   │   ├── base.css
│   │   └── dashboard.css
│   └── js/
│       ├── api.js          # fetch wrapper
│       ├── socket.js       # Socket.io client wrapper
│       ├── map.js          # Mapbox GL JS helpers
│       ├── auth.js
│       └── pages/          # per-page JS modules
├── server/
│   ├── index.js            # Entry point
│   ├── config/
│   │   └── db.js           # Drizzle + pg pool
│   ├── db/
│   │   └── schema.js       # Drizzle schema definitions
│   ├── middleware/
│   │   ├── auth.js         # JWT verification
│   │   └── validate.js     # Schema validation
│   ├── routes/
│   │   ├── auth.js
│   │   ├── orders.js
│   │   ├── materials.js
│   │   ├── vehicles.js
│   │   ├── payments.js
│   │   └── admin.js
│   ├── services/
│   │   ├── dispatch.js     # Dispatch Engine
│   │   ├── otp.js          # OTP Service
│   │   └── payment.js      # Daraja integration
│   └── socket/
│       └── handlers.js     # Socket.io event handlers
└── docs/
```

## Components and Interfaces

### REST API — Route Summary

| Method | Path                           | Role         | Description                            |
| ------ | ------------------------------ | ------------ | -------------------------------------- |
| POST   | /api/auth/register             | Public       | Register new user                      |
| POST   | /api/auth/verify-otp           | Public       | Submit OTP code                        |
| POST   | /api/auth/resend-otp           | Public       | Resend OTP email                       |
| POST   | /api/auth/login                | Public       | Login, receive JWT cookie              |
| POST   | /api/auth/logout               | Auth         | Clear JWT cookie                       |
| GET    | /api/auth/me                   | Auth         | Current user profile                   |
| GET    | /api/materials                 | Auth         | List active materials                  |
| POST   | /api/materials                 | Quarry_Owner | Create material listing                |
| PUT    | /api/materials/:id             | Quarry_Owner | Update price/quantity                  |
| DELETE | /api/materials/:id             | Quarry_Owner | Deactivate listing                     |
| GET    | /api/vehicles                  | Driver       | Get own vehicle                        |
| POST   | /api/vehicles                  | Driver       | Register vehicle                       |
| PUT    | /api/vehicles/:id              | Driver       | Update vehicle                         |
| POST   | /api/drivers/availability      | Driver       | Set availability (AVAILABLE / OFFLINE) |
| POST   | /api/orders                    | Contractor   | Place order                            |
| GET    | /api/orders                    | Auth         | List orders (role-filtered)            |
| GET    | /api/orders/:id                | Auth         | Order detail                           |
| POST   | /api/orders/:id/confirm        | Contractor   | Confirm order → STK Push               |
| POST   | /api/orders/:id/delivered      | Driver       | Mark delivered                         |
| POST   | /api/orders/:id/dispute        | Contractor   | Raise dispute                          |
| POST   | /api/payments/callback         | Public       | Daraja STK callback                    |
| POST   | /api/payments/b2c-callback     | Public       | Daraja B2C callback                    |
| GET    | /api/admin/ledger              | Admin        | Paginated payment ledger               |
| GET    | /api/admin/analytics           | Admin        | Summary stats                          |
| GET    | /api/admin/users               | Admin        | All users                              |
| PUT    | /api/admin/users/:id/status    | Admin        | Activate/deactivate user               |
| POST   | /api/admin/orders/:id/disburse | Admin        | Manual disbursement                    |

### Dispatch Engine (`server/services/dispatch.js`)

The Dispatch Engine is a pure service module (no HTTP layer) invoked by the order route. It implements an Uber/Bolt-style proximity dispatch model where driver proximity is anchored to the **quarry** (the pickup point), not the delivery site.

#### Quarry Matching

1. Accept `{ deliveryLat, deliveryLng, materialType, quantityTons }`.
2. Query PostgreSQL using the Haversine formula to find all Quarries with a matching active Material listing where `available_quantity >= quantityTons`, ordered by distance from delivery coordinates ascending.
3. Select the nearest Quarry (index 0).
4. If none found within `DISPATCH_RADIUS_KM` (env var, default 50 km), return `null`.

#### Tiered Ring Broadcast

Once a quarry is matched, the engine broadcasts to drivers in expanding rings anchored to the **quarry's coordinates**. Only drivers with `driver_status = 'AVAILABLE'` and `vehicle.capacity_tons >= quantityTons` are eligible.

| Ring | Radius from Quarry | Window | Action on Expiry                                               |
| ---- | ------------------ | ------ | -------------------------------------------------------------- |
| 1    | 5 km               | 30 s   | Expand to Ring 2                                               |
| 2    | 10 km              | 30 s   | Expand to Ring 3                                               |
| 3    | 20 km              | 60 s   | Emit `availability:low` + notify Contractor of no availability |

Within each ring, drivers are sorted by Haversine distance to the quarry ascending (nearest first). The broadcast is **parallel** — all eligible drivers in the ring receive `job:offered` simultaneously. The first driver to emit `job:accept` wins; all others receive `job:claimed`.

**Algorithm (pseudocode):**

```
async function dispatchOrder(order, quarry):
  for ring of [{ radius: 5, window: 30000 }, { radius: 10, window: 30000 }, { radius: 20, window: 60000 }]:
    drivers = queryDriversInRing(quarry.lat, quarry.lng, ring.radius, order.quantityTons)
               .filter(d => d.driver_status === 'AVAILABLE')
               .sortBy(d => haversine(d, quarry))  // ascending

    if drivers.length === 0: continue

    checkAndEmitLowAvailability(quarry, order.materialType)  // < 3 drivers → availability:low

    offerIds = drivers.map(d => d.id)
    setDriverStatus(offerIds, 'JOB_OFFERED')
    emit('job:offered', drivers, { orderId, ...jobDetails, expiresAt: now + ring.window })

    accepted = await raceAcceptance(offerIds, ring.window)

    if accepted:
      assignDriver(order, accepted.driverId)
      setDriverStatus([accepted.driverId], 'ON_PICKUP')
      setDriverStatus(offerIds.filter(id != accepted.driverId), 'AVAILABLE')
      emit('job:claimed', otherDrivers, { orderId })
      return

  // All rings exhausted
  emit('order:no_availability', contractor, { orderId })
```

#### Low Availability Check

Before each ring broadcast, if the total count of `AVAILABLE` drivers within 20 km of the quarry is fewer than 3, emit `availability:low` to the Contractor so they see the warning on the map before the ring times out.

#### Driver State Machine

Drivers transition through the following states. Invalid transitions are rejected by the server.

```mermaid
stateDiagram-v2
    [*] --> OFFLINE : Driver registers / goes offline
    OFFLINE --> AVAILABLE : Driver toggles availability ON
    AVAILABLE --> OFFLINE : Driver toggles availability OFF
    AVAILABLE --> JOB_OFFERED : Engine broadcasts job offer
    JOB_OFFERED --> AVAILABLE : Driver declines / offer expires
    JOB_OFFERED --> ON_PICKUP : Driver accepts job
    ON_PICKUP --> IN_TRANSIT : Driver confirms material loaded at quarry
    IN_TRANSIT --> AVAILABLE : Driver marks delivery complete + Contractor confirms
```

| Transition              | Trigger                                        | Side Effect                                                                                     |
| ----------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| OFFLINE → AVAILABLE     | `POST /api/drivers/availability { on: true }`  | `driver_status = 'AVAILABLE'`                                                                   |
| AVAILABLE → OFFLINE     | `POST /api/drivers/availability { on: false }` | `driver_status = 'OFFLINE'`                                                                     |
| AVAILABLE → JOB_OFFERED | Engine ring broadcast                          | `job:offered` emitted; driver locked from new offers                                            |
| JOB_OFFERED → AVAILABLE | `job:declined` or ring window expires          | `driver_status = 'AVAILABLE'`; `job:expired` emitted                                            |
| JOB_OFFERED → ON_PICKUP | `job:accept` received                          | `order.status = 'Driver_Assigned'`; GPS tracking starts (driver position only, not relayed yet) |
| ON_PICKUP → IN_TRANSIT  | `pickup:confirmed` received                    | `order.status = 'In_Transit'`; GPS relay to Contractor begins                                   |
| IN_TRANSIT → AVAILABLE  | Delivery confirmed                             | `order.status = 'Delivered'`; escrow released                                                   |

**Haversine SQL snippet (used in Drizzle raw query):**

```sql
(6371 * acos(
  cos(radians($lat)) * cos(radians(u.lat)) *
  cos(radians(u.lng) - radians($lng)) +
  sin(radians($lat)) * sin(radians(u.lat))
)) AS distance_km
```

### OTP Service (`server/services/otp.js`)

- Generates a 6-digit OTP using `crypto.randomInt(100000, 999999)`.
- Stores `{ user_id, otp_hash (bcrypt), created_at, invalidated }` in the `otps` table.
- On resend: sets `invalidated = true` on all prior OTPs for that user, then inserts a new record.
- Sends email via Nodemailer transporter configured with Zoho SMTP:

```js
// Zoho SMTP config
{
  host: 'smtp.zoho.com',
  port: 465,
  secure: true,
  auth: { user: process.env.ZOHO_USER, pass: process.env.ZOHO_PASS }
}
```

- Email template is an inline HTML string with Octabell brand colors (`#FF6B35` primary, `#1A1A2E` dark), logo `<img>` tag, OTP in a large styled `<div>`, and expiry notice.

### Payment Service (`server/services/payment.js`)

Wraps Daraja API calls. Uses `axios` for HTTP.

- `initiateStkPush(phone, amount, orderId)` — calls Daraja Lipa Na M-Pesa Online endpoint. Returns `CheckoutRequestID`.
- `initiateB2C(phone, amount, orderId, occasion)` — calls Daraja B2C endpoint. Returns `ConversationID`.
- Daraja credentials (`CONSUMER_KEY`, `CONSUMER_SECRET`, `SHORTCODE`, `PASSKEY`, `B2C_INITIATOR`, `B2C_SECURITY_CREDENTIAL`) loaded from env vars.
- OAuth token cached in memory with expiry check.

### WebSocket Event Catalog

| Event Name              | Direction           | Payload                                                                                             | Description                                                      |
| ----------------------- | ------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `job:offered`           | Server → Driver     | `{ orderId, material, qty, quarryName, quarryLat, quarryLng, deliveryLat, deliveryLng, expiresAt }` | Job offer broadcast to ring (parallel); includes countdown timer |
| `job:accept`            | Driver → Server     | `{ orderId }`                                                                                       | Driver accepts job offer                                         |
| `job:declined`          | Driver → Server     | `{ orderId }`                                                                                       | Driver explicitly declines offer                                 |
| `job:expired`           | Server → Driver     | `{ orderId }`                                                                                       | Offer window expired for this driver                             |
| `job:claimed`           | Server → Driver     | `{ orderId }`                                                                                       | Job taken by another driver (sent to all non-accepting drivers)  |
| `driver:location`       | Driver → Server     | `{ driverId, lat, lng }`                                                                            | Available driver location broadcast (for map display pre-order)  |
| `location:update`       | Driver → Server     | `{ orderId, lat, lng }`                                                                             | GPS position update during ON_PICKUP / IN_TRANSIT                |
| `location:relay`        | Server → Contractor | `{ orderId, lat, lng }`                                                                             | Relayed driver position (only emitted when IN_TRANSIT)           |
| `pickup:confirmed`      | Driver → Server     | `{ orderId }`                                                                                       | Driver confirms material loaded at quarry; triggers IN_TRANSIT   |
| `availability:low`      | Server → Contractor | `{ orderId, quarryId, availableCount }`                                                             | Fewer than 3 available drivers within 20 km of quarry            |
| `order:status`          | Server → Contractor | `{ orderId, status }`                                                                               | Order status change                                              |
| `order:no_availability` | Server → Contractor | `{ orderId }`                                                                                       | All rings exhausted, no driver accepted                          |
| `notification:new`      | Server → Any        | `{ message, type, orderId }`                                                                        | In-app notification                                              |
| `dispute:raised`        | Server → Admin      | `{ orderId, contractorId }`                                                                         | Dispute notification                                             |

### Security Architecture

- **JWT**: Signed with `HS256`, payload `{ sub: userId, role }`, expiry 24 h. Stored in `HttpOnly; Secure; SameSite=Strict` cookie.
- **Auth Middleware**: Extracts JWT from cookie, verifies signature, attaches `req.user`. Returns 401 on missing/invalid token.
- **RBAC Middleware**: `requireRole(...roles)` factory — returns 403 if `req.user.role` not in allowed list.
- **Rate Limiting**: `express-rate-limit` — auth endpoints: 10 req/min/IP; OTP resend: 5 req/hour/email (custom key).
- **Input Validation**: `zod` schemas per route. Middleware calls `schema.safeParse(req.body)`; on failure returns 400 with `error.issues`.
- **SQL Injection**: Drizzle ORM parameterized queries; no raw string interpolation.
- **XSS**: All user-supplied strings sanitized with `DOMPurify` on client; server strips HTML tags from string fields.
- **HTTPS**: Enforced via `helmet` + reverse proxy (nginx) in production.

## Data Models

### Database Schema (Drizzle ORM — PostgreSQL)

```js
// server/db/schema.js

import {
  pgTable,
  serial,
  text,
  integer,
  numeric,
  boolean,
  timestamp,
  pgEnum,
} from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("role", [
  "Contractor",
  "Quarry_Owner",
  "Driver",
  "Admin",
]);
export const orderStatusEnum = pgEnum("order_status", [
  "Pending",
  "Matched",
  "Driver_Assigned",
  "In_Transit",
  "Delivered",
  "Disputed",
  "Cancelled",
]);
export const driverStatusEnum = pgEnum("driver_status", [
  "OFFLINE",
  "AVAILABLE",
  "JOB_OFFERED",
  "ON_PICKUP",
  "IN_TRANSIT",
]);
export const paymentTypeEnum = pgEnum("payment_type", [
  "Escrow_Deposit",
  "Escrow_Release",
]);
export const paymentStatusEnum = pgEnum("payment_status", [
  "Pending",
  "Completed",
  "Failed",
]);
export const materialTypeEnum = pgEnum("material_type", [
  "sand",
  "ballast",
  "hardcore",
]);

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  phone: text("phone").notNull().unique(),
  password_hash: text("password_hash").notNull(),
  role: roleEnum("role").notNull(),
  lat: numeric("lat", { precision: 10, scale: 7 }),
  lng: numeric("lng", { precision: 10, scale: 7 }),
  driver_status: driverStatusEnum("driver_status").default("OFFLINE"), // Drivers only
  is_active: boolean("is_active").default(true),
  email_verified: boolean("email_verified").default(false),
  created_at: timestamp("created_at").defaultNow(),
});

export const otps = pgTable("otps", {
  id: serial("id").primaryKey(),
  user_id: integer("user_id")
    .notNull()
    .references(() => users.id),
  otp_hash: text("otp_hash").notNull(),
  created_at: timestamp("created_at").defaultNow(),
  invalidated: boolean("invalidated").default(false),
});

export const materials = pgTable("materials", {
  id: serial("id").primaryKey(),
  quarry_owner_id: integer("quarry_owner_id")
    .notNull()
    .references(() => users.id),
  type: materialTypeEnum("type").notNull(),
  price_per_ton: numeric("price_per_ton", {
    precision: 12,
    scale: 2,
  }).notNull(),
  available_qty: numeric("available_qty", {
    precision: 10,
    scale: 2,
  }).notNull(),
  is_active: boolean("is_active").default(true),
  created_at: timestamp("created_at").defaultNow(),
  updated_at: timestamp("updated_at").defaultNow(),
});

export const vehicles = pgTable("vehicles", {
  id: serial("id").primaryKey(),
  driver_id: integer("driver_id")
    .notNull()
    .references(() => users.id)
    .unique(),
  registration_no: text("registration_no").notNull(),
  vehicle_type: text("vehicle_type").notNull(),
  capacity_tons: numeric("capacity_tons", { precision: 8, scale: 2 }).notNull(),
  created_at: timestamp("created_at").defaultNow(),
});

export const orders = pgTable("orders", {
  id: serial("id").primaryKey(),
  contractor_id: integer("contractor_id")
    .notNull()
    .references(() => users.id),
  quarry_owner_id: integer("quarry_owner_id").references(() => users.id),
  driver_id: integer("driver_id").references(() => users.id),
  material_id: integer("material_id")
    .notNull()
    .references(() => materials.id),
  quantity_tons: numeric("quantity_tons", {
    precision: 10,
    scale: 2,
  }).notNull(),
  total_cost: numeric("total_cost", { precision: 14, scale: 2 }).notNull(),
  delivery_lat: numeric("delivery_lat", { precision: 10, scale: 7 }).notNull(),
  delivery_lng: numeric("delivery_lng", { precision: 10, scale: 7 }).notNull(),
  status: orderStatusEnum("status").default("Pending"),
  checkout_request_id: text("checkout_request_id"), // Daraja STK ref
  created_at: timestamp("created_at").defaultNow(),
  updated_at: timestamp("updated_at").defaultNow(),
});

export const payments = pgTable("payments", {
  id: serial("id").primaryKey(),
  order_id: integer("order_id")
    .notNull()
    .references(() => orders.id),
  recipient_id: integer("recipient_id").references(() => users.id), // null for deposits
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  type: paymentTypeEnum("type").notNull(),
  status: paymentStatusEnum("status").default("Pending"),
  mpesa_receipt: text("mpesa_receipt"),
  conversation_id: text("conversation_id"), // B2C ref
  created_at: timestamp("created_at").defaultNow(),
});

export const disputes = pgTable("disputes", {
  id: serial("id").primaryKey(),
  order_id: integer("order_id")
    .notNull()
    .references(() => orders.id),
  raised_by: integer("raised_by")
    .notNull()
    .references(() => users.id),
  resolved_by: integer("resolved_by").references(() => users.id),
  notes: text("notes"),
  raised_at: timestamp("raised_at").defaultNow(),
  resolved_at: timestamp("resolved_at"),
});
```

### Entity Relationship Diagram

```mermaid
erDiagram
    users ||--o{ materials : "owns (Quarry_Owner)"
    users ||--o| vehicles : "registers (Driver)"
    users ||--o{ orders : "places (Contractor)"
    users ||--o{ orders : "assigned (Driver)"
    users ||--o{ orders : "fulfills (Quarry_Owner)"
    materials ||--o{ orders : "ordered in"
    orders ||--o{ payments : "has"
    orders ||--o| disputes : "may have"
    users ||--o{ otps : "receives"
```

## Correctness Properties

_A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees._

### Property 1: Password hashing round-trip

_For any_ plaintext password submitted during registration, the value stored in the database should never equal the plaintext, and `bcrypt.compare(plaintext, stored_hash)` should return `true`.

**Validates: Requirements 1.2**

---

### Property 2: JWT payload integrity

_For any_ user who successfully logs in, the decoded JWT payload should contain a `sub` field equal to the user's database id and a `role` field equal to the user's registered role.

**Validates: Requirements 1.3**

---

### Property 3: Invalid credentials always return 401

_For any_ combination of email and password where either the email does not exist in the database or the password does not match the stored hash, the login endpoint should return HTTP status 401.

**Validates: Requirements 1.4**

---

### Property 4: Missing or invalid JWT always returns 401

_For any_ protected API endpoint, a request that carries no JWT cookie, an expired JWT, or a tampered JWT should receive HTTP status 401.

**Validates: Requirements 1.6**

---

### Property 5: Unauthorized role always returns 403

_For any_ role-restricted endpoint and any JWT whose role is not in the endpoint's allowed role list, the response should be HTTP status 403.

**Validates: Requirements 1.7**

---

### Property 6: Duplicate phone number rejected

_For any_ phone number already associated with an existing user record, a registration attempt using that same phone number should return an error response (HTTP 409 or 400) without creating a new user record.

**Validates: Requirements 1.8**

---

### Property 7: API input validation returns 400

_For any_ API endpoint and any request body that is missing required fields or contains values that fail schema validation (wrong type, out-of-range, etc.), the server should return HTTP status 400 with a descriptive error message, and no database mutation should occur.

**Validates: Requirements 1.9, 14.1, 14.2**

---

### Property 8: Material update round-trip

_For any_ active material listing and any valid update to its `price_per_ton` or `available_qty`, fetching the material after the update should return the exact new value that was submitted.

**Validates: Requirements 3.2, 3.3**

---

### Property 9: Inventory deduction invariant

_For any_ order of quantity Q assigned to a material with pre-assignment available quantity A, the material's available quantity after assignment should equal A − Q.

**Validates: Requirements 3.4**

---

### Property 10: Over-order rejection

_For any_ order where the requested `quantity_tons` exceeds the material's current `available_qty`, the order creation endpoint should return an error response and the material's `available_qty` should remain unchanged.

**Validates: Requirements 3.5**

---

### Property 11: New order starts as Pending

_For any_ valid order submission by a Contractor, the created order record should have `status = 'Pending'` and `total_cost = quantity_tons * price_per_ton`.

**Validates: Requirements 4.1, 4.2**

---

### Property 12: Dispatch returns nearest qualifying quarry

_For any_ set of quarry locations and a delivery coordinate, the Dispatch Engine should return the quarry with the smallest Haversine distance to the delivery point among all quarries that have sufficient inventory of the requested material type.

**Validates: Requirements 4.3**

---

### Property 13: Ring 1 broadcast membership

_For any_ order matched to a quarry, the set of drivers who receive the Ring 1 `job:offered` event should be exactly those drivers where `driver_status = 'AVAILABLE'`, `vehicle.capacity_tons >= order.quantity_tons`, and Haversine distance from driver to **quarry** is ≤ 5 km.

**Validates: Requirements 5.1, 11.2**

---

### Property 14: Tiered ring expansion on no acceptance

_For any_ order where Ring N yields no acceptance within its window, the engine should expand to Ring N+1 (with the larger radius), and drivers in Ring N+1 who were not in Ring N should receive `job:offered`. After Ring 3 is exhausted with no acceptance, the Contractor should receive `order:no_availability`.

**Validates: Requirements 5.5**

---

### Property 15: Drivers sorted by distance within each ring

_For any_ ring broadcast, the list of drivers receiving `job:offered` should be ordered by Haversine distance to the quarry ascending (nearest driver first in the sorted set).

**Validates: Requirements 5.1**

---

### Property 16: Parallel offer — first accept wins, others get job:claimed

_For any_ ring broadcast where multiple drivers receive `job:offered` simultaneously, only the first `job:accept` received by the server should result in driver assignment; all other drivers in that ring should receive `job:claimed` and have their status reset to `AVAILABLE`.

**Validates: Requirements 5.2, 5.3**

---

### Property 17: Driver in JOB_OFFERED state excluded from new broadcasts

_For any_ driver whose `driver_status = 'JOB_OFFERED'`, that driver should not appear in the eligible set for any concurrent or subsequent ring broadcast for a different order.

**Validates: Requirements 5.4**

---

### Property 18: Driver state machine valid transitions only

_For any_ driver, only the following transitions should be accepted by the server: OFFLINE→AVAILABLE, AVAILABLE→OFFLINE, AVAILABLE→JOB_OFFERED, JOB_OFFERED→AVAILABLE (decline/expire), JOB_OFFERED→ON_PICKUP (accept), ON_PICKUP→IN_TRANSIT (pickup confirmed), IN_TRANSIT→AVAILABLE (delivery confirmed). Any other transition attempt should be rejected.

**Validates: Requirements 5.2, 5.4, 7.1**

---

### Property 19: GPS relay gated on IN_TRANSIT state

_For any_ `location:update` event emitted by a driver, the server should only relay it to the Contractor as `location:relay` when the driver's current state is `IN_TRANSIT`. Events emitted while `ON_PICKUP` or any other state should not be relayed.

**Validates: Requirements 7.3**

---

### Property 20: Low availability warning threshold

_For any_ quarry and material type, if the count of drivers with `driver_status = 'AVAILABLE'` and `vehicle.capacity_tons >= order.quantity_tons` within 20 km of the quarry is fewer than 3, the `availability:low` event should be emitted to the Contractor before the ring broadcast begins.

**Validates: Requirements 5.1**

---

### Property 21: Driver assignment locks status

_For any_ driver who accepts a job, after acceptance `driver.driver_status` should be `'ON_PICKUP'` and `order.status` should be `'Driver_Assigned'` with `order.driver_id` set to that driver's id.

**Validates: Requirements 5.2, 5.4**

---

### Property 22: Escrow deposit record created on successful STK callback

_For any_ successful Daraja STK Push callback for an order, a Payment record should exist with `type = 'Escrow_Deposit'`, `status = 'Completed'`, and a non-null `mpesa_receipt` matching the receipt in the callback payload.

**Validates: Requirements 6.2, 6.9**

---

### Property 23: Commission calculation invariant

_For any_ order total and configured commission rate R, the computed commission should equal `total_cost * R` and the sum of quarry owner share + driver share + commission should equal `total_cost`.

**Validates: Requirements 6.4**

---

### Property 24: Delivery disbursement creates Escrow_Release records

_For any_ order where both B2C disbursements complete successfully, two Payment records with `type = 'Escrow_Release'` and `status = 'Completed'` should exist (one per recipient), and `order.status` should be `'Delivered'`.

**Validates: Requirements 6.7**

---

### Property 25: GPS coordinates relay round-trip

_For any_ `location:update` event emitted by a driver for an in-transit order, the contractor subscribed to that order should receive a `location:relay` event with identical `lat` and `lng` values.

**Validates: Requirements 7.3**

---

### Property 26: Dispute blocks disbursement

_For any_ order with `status = 'Disputed'`, any attempt to trigger automatic B2C disbursement should be rejected and the order status should remain `'Disputed'`.

**Validates: Requirements 9.2**

---

### Property 27: Dispute resolution audit trail

_For any_ dispute resolved by an Admin, the disputes record should have non-null `resolved_by` (Admin's user id) and non-null `resolved_at` timestamp.

**Validates: Requirements 9.4**

---

### Property 28: Deactivated user cannot log in

_For any_ user whose `is_active = false`, a login attempt with correct credentials should return HTTP status 401 or 403, and no JWT should be issued.

**Validates: Requirements 10.4**

---

### Property 29: WebSocket notifications reach correct parties

_For any_ order event (matched, driver assigned, status change, dispute raised), the WebSocket notification should be delivered to exactly the role-appropriate party: Quarry_Owner for match events, Contractor for assignment and status events, Admin for dispute events.

**Validates: Requirements 12.1, 12.2, 12.3, 12.4**

---

### Property 30: OTP is 6 digits and stored with timestamp

_For any_ successful registration, the OTP stored in the `otps` table should be a 6-digit numeric value (100000–999999) and have a non-null `created_at` timestamp.

**Validates: Requirements 15.1**

---

### Property 31: OTP email contains required elements

_For any_ generated OTP email, the HTML body should contain the Octabell logo image tag, the OTP value as a string, and an expiry notice string.

**Validates: Requirements 15.3**

---

### Property 32: Unverified user denied access

_For any_ user whose `email_verified = false`, requests to any authenticated endpoint should return HTTP status 401 or 403.

**Validates: Requirements 15.4**

---

### Property 33: Correct OTP within expiry verifies account

_For any_ user with a valid (non-expired, non-invalidated) OTP, submitting the correct OTP value should result in `email_verified = true` and `is_active = true` for that user.

**Validates: Requirements 15.5**

---

### Property 34: Incorrect OTP returns 400 without state change

_For any_ user and any OTP value that does not match the stored hash, the verify endpoint should return HTTP status 400 and `email_verified` should remain `false`.

**Validates: Requirements 15.6**

---

### Property 35: OTP resend invalidates prior OTPs

_For any_ user who requests a new OTP, all previously issued OTPs for that user should have `invalidated = true`, and submitting any of those old OTP values should return HTTP status 400.

**Validates: Requirements 15.8**

---

### Property 36: Duplicate verified email rejected

_For any_ email address already associated with a user whose `email_verified = true`, a new registration attempt using that email should return an error response without creating a new user record.

**Validates: Requirements 15.10**

## Error Handling

### HTTP Error Conventions

| Status | Meaning               | When Used                                                                     |
| ------ | --------------------- | ----------------------------------------------------------------------------- |
| 400    | Bad Request           | Schema validation failure, invalid OTP, expired OTP                           |
| 401    | Unauthorized          | Missing/invalid JWT, wrong credentials, unverified email, deactivated account |
| 403    | Forbidden             | JWT present but role not permitted                                            |
| 404    | Not Found             | Resource does not exist                                                       |
| 409    | Conflict              | Duplicate phone/email on registration                                         |
| 429    | Too Many Requests     | Rate limit exceeded                                                           |
| 500    | Internal Server Error | Unhandled exceptions                                                          |

All error responses follow the shape:

```json
{ "error": "descriptive message", "code": "MACHINE_READABLE_CODE" }
```

### Daraja API Failures

- STK Push timeout or failure: order status reverts to `'Pending'`; Contractor receives `order:status` WebSocket event with `status: 'Pending'` and a retry prompt.
- B2C disbursement failure: funds remain in escrow; `payments` record created with `status = 'Failed'`; Admin receives `notification:new` event with type `'disbursement_failed'`.
- Daraja OAuth token refresh failure: payment service throws a typed `DarajaAuthError`; caught at route level and returns 503.

### Dispatch Engine Failures

- No quarry match: order stays `'Pending'`; Contractor notified via WebSocket.
- Ring 1 timeout with no acceptance: engine automatically expands to Ring 2; no Contractor notification yet.
- Ring 2 timeout with no acceptance: engine automatically expands to Ring 3.
- Ring 3 timeout with no acceptance: `order:no_availability` emitted to Contractor; order stays `'Matched'` for Admin review.
- Driver in `JOB_OFFERED` state who neither accepts nor declines within the ring window: engine emits `job:expired` to that driver and resets their status to `AVAILABLE`.
- Database errors in dispatch: logged with `orderId` context; order status unchanged; error propagated to route handler.

### OTP Service Failures

- SMTP send failure: registration still succeeds (user record created); error logged; client receives a specific error code `OTP_SEND_FAILED` prompting the user to use the resend endpoint.
- Expired OTP: returns 400 with `code: 'OTP_EXPIRED'`.
- Invalid OTP: returns 400 with `code: 'OTP_INVALID'`.

### Global Error Handler

Express `app.use((err, req, res, next) => {...})` catches all unhandled errors, logs them with request context, and returns a sanitized 500 response (no stack traces in production).

## Testing Strategy

### Dual Testing Approach

Both unit tests and property-based tests are required. They are complementary:

- Unit tests catch concrete bugs at specific inputs and integration points.
- Property-based tests verify universal correctness across the full input space.

### Unit Tests

Focus areas:

- Auth flow: registration → OTP send → verify → login → protected route access (integration example)
- STK Push callback processing with mocked Daraja response
- B2C disbursement with mocked Daraja response
- Admin manual disbursement on disputed order
- Rate limiter: 11th auth request returns 429
- OTP resend rate limiter: 6th resend returns 429
- HttpOnly cookie set on login response
- Dashboard redirect for wrong-role access
- Driver without vehicle cannot toggle availability

Framework: **Jest** (Node.js). Mocking: `jest.mock` for Daraja HTTP calls and Nodemailer transport.

### Property-Based Tests

Framework: **fast-check** (TypeScript-compatible, works with Jest).

Each property test must run a minimum of **100 iterations** (fast-check default is 100; set `{ numRuns: 100 }` explicitly).

Each test must include a comment tag:

```
// Feature: construction-yard-management-system, Property N: <property_text>
```

Property test mapping:

| Property | Test Description                                         | Arbitraries                                                               |
| -------- | -------------------------------------------------------- | ------------------------------------------------------------------------- |
| P1       | Password hashing round-trip                              | `fc.string()` for passwords                                               |
| P2       | JWT payload integrity                                    | `fc.record({ id: fc.integer(), role: fc.constantFrom(...roles) })`        |
| P3       | Invalid credentials → 401                                | `fc.emailAddress()`, `fc.string()` for wrong passwords                    |
| P4       | Missing/invalid JWT → 401                                | `fc.string()` for tampered tokens                                         |
| P5       | Wrong role → 403                                         | `fc.constantFrom(...roles)` cross-product with endpoint roles             |
| P6       | Duplicate phone rejected                                 | `fc.string({ minLength: 10, maxLength: 15 })`                             |
| P7       | Invalid body → 400                                       | `fc.record(...)` with missing/wrong-type fields                           |
| P8       | Material update round-trip                               | `fc.float({ min: 0.01 })` for price/qty                                   |
| P9       | Inventory deduction invariant                            | `fc.float()` for A and Q where Q <= A                                     |
| P10      | Over-order rejection                                     | `fc.float()` for Q > A                                                    |
| P11      | New order status + cost                                  | `fc.float()` for qty and price                                            |
| P12      | Dispatch nearest quarry                                  | `fc.array(fc.record({ lat, lng, qty }))`                                  |
| P13      | Ring 1 broadcast membership (≤5 km, AVAILABLE, capacity) | `fc.array(fc.record({ driver fields with lat/lng/status/capacity }))`     |
| P14      | Tiered ring expansion on no acceptance                   | `fc.record({ rings, drivers at various distances })`                      |
| P15      | Drivers sorted by distance within ring                   | `fc.array(fc.record({ driverId, distanceKm }))` shuffled                  |
| P16      | Parallel offer — first accept wins, others job:claimed   | `fc.array(fc.integer({ min: 1 }))` for concurrent driver ids              |
| P17      | JOB_OFFERED driver excluded from new broadcasts          | `fc.integer()` for driver id in JOB_OFFERED state                         |
| P18      | Driver state machine valid transitions only              | `fc.constantFrom(...driverStatuses)` cross-product for from/to pairs      |
| P19      | GPS relay gated on IN_TRANSIT state                      | `fc.constantFrom(...driverStatuses)`, `fc.record({ lat, lng })`           |
| P20      | Low availability warning threshold (< 3 drivers)         | `fc.integer({ min: 0, max: 10 })` for driver count near quarry            |
| P21      | Driver assignment locks status to ON_PICKUP              | `fc.integer()` for driver/order ids                                       |
| P22      | Escrow deposit record on STK callback                    | `fc.record({ mpesa_receipt: fc.string() })`                               |
| P23      | Commission invariant                                     | `fc.float({ min: 0 })` for total, `fc.float({ min: 0, max: 1 })` for rate |
| P24      | Delivery disbursement records                            | `fc.record({ orderId, amounts })`                                         |
| P25      | GPS relay round-trip (lat/lng identity)                  | `fc.record({ lat: fc.float(-90,90), lng: fc.float(-180,180) })`           |
| P26      | Dispute blocks disbursement                              | `fc.integer()` for order ids                                              |
| P27      | Dispute audit trail                                      | `fc.integer()` for admin id                                               |
| P28      | Deactivated user → 401                                   | `fc.record({ email, password })`                                          |
| P29      | WebSocket notifications to correct parties               | `fc.constantFrom(...orderEvents)`                                         |
| P30      | OTP is 6 digits with timestamp                           | `fc.integer()` for user id                                                |
| P31      | OTP email contains required elements                     | `fc.integer({ min: 100000, max: 999999 })`                                |
| P32      | Unverified user denied access                            | `fc.record({ userId })`                                                   |
| P33      | Correct OTP verifies account                             | `fc.integer({ min: 100000, max: 999999 })`                                |
| P34      | Wrong OTP → 400, no state change                         | `fc.string()` for wrong OTP values                                        |
| P35      | OTP resend invalidates prior OTPs                        | `fc.integer()` for user id                                                |
| P36      | Duplicate verified email rejected                        | `fc.emailAddress()`                                                       |

### Test Configuration

```js
// jest.config.js
module.exports = {
  testEnvironment: "node",
  testMatch: ["**/__tests__/**/*.test.js"],
  setupFilesAfterFramework: ["./jest.setup.js"],
};
```

Property tests use an in-memory test database (PostgreSQL via `pg-mem` or a dedicated test schema) to avoid side effects between runs.

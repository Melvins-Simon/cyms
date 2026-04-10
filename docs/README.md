# Construction Yard Management System (CYMS)

A web-based platform by **Octabell Sourcing Limited** that connects Contractors, Quarry Owners, and Drivers for the real-time ordering, dispatch, and delivery of construction materials (sand, ballast, hardcore).

---

## Overview

CYMS operates on an Uber-like dispatch model:

1. A **Contractor** places an order specifying material type, quantity, and delivery GPS coordinates.
2. The **Dispatch Engine** finds the nearest Quarry with sufficient inventory using geospatial proximity.
3. The Contractor pays via **M-Pesa STK Push**; funds are held in escrow.
4. The engine broadcasts the job to nearby **Drivers** in expanding rings (5 km → 10 km → 20 km).
5. The first Driver to accept is assigned; the Contractor tracks the delivery live on a **Mapbox** map.
6. On delivery confirmation, escrow is released to the Quarry Owner and Driver via **M-Pesa B2C**.

---

## Tech Stack

| Layer    | Technology                                   |
| -------- | -------------------------------------------- |
| Frontend | Vanilla HTML5 / CSS3 / ES6+ JS, Mapbox GL JS |
| Backend  | Node.js, Express, Socket.io                  |
| Database | PostgreSQL, Drizzle ORM                      |
| Payments | Safaricom Daraja API (STK Push + B2C)        |
| Email    | Nodemailer + Zoho Mail SMTP                  |
| Auth     | JWT (HttpOnly cookie), bcryptjs              |
| Testing  | Jest, fast-check (property-based), pg-mem    |

---

## Project Structure

```
cyms/
├── client/          # Vanilla JS frontend (HTML/CSS/JS)
├── server/          # Node.js/Express backend
│   ├── config/      # Database connection (Drizzle + pg)
│   ├── db/          # Drizzle schema definitions
│   ├── middleware/  # JWT auth, RBAC, Zod validation
│   ├── routes/      # REST API route handlers
│   ├── services/    # Dispatch engine, OTP, Payment (Daraja)
│   └── socket/      # Socket.io event handlers
├── docs/            # Project documentation
└── .env.example     # Required environment variables
```

---

## Getting Started

### Prerequisites

- Node.js ≥ 18
- PostgreSQL ≥ 14 with PostGIS extension
- A Safaricom Daraja developer account
- A Zoho Mail account for SMTP

### Setup

```bash
# 1. Clone the repository
git clone <repo-url>
cd cyms

# 2. Install server dependencies
cd server && pnpm install

# 3. Configure environment
cp .env.example .env
# Edit .env with your credentials

# 4. Run database migrations
pnpm db:migrate

# 5. Start the development server
pnpm dev
```

---

## User Roles

| Role         | Responsibilities                                                   |
| ------------ | ------------------------------------------------------------------ |
| Contractor   | Place orders, confirm delivery, raise disputes                     |
| Quarry_Owner | Manage material inventory and pricing, receive order notifications |
| Driver       | Accept delivery jobs, update transit status, GPS tracking          |
| Admin        | Manage escrow ledger, resolve disputes, view analytics             |

---

## Environment Variables

See [`.env.example`](../.env.example) for the full list of required variables.

---

## License

Proprietary — Octabell Sourcing Limited. All rights reserved.

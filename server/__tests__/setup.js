// server/__tests__/setup.js
// In-memory PostgreSQL test DB helper using pg-mem

import { newDb } from "pg-mem";

/**
 * Creates an in-memory pg-mem database with the CYMS schema applied.
 * Returns a pg-compatible client for use in tests.
 */
export async function createTestDb() {
  const db = newDb();

  // Apply enums
  await db.public.none(`
    CREATE TYPE role AS ENUM ('Contractor', 'Quarry_Owner', 'Driver', 'Admin');
    CREATE TYPE order_status AS ENUM ('Pending', 'Matched', 'Driver_Assigned', 'In_Transit', 'Delivered', 'Disputed', 'Cancelled');
    CREATE TYPE driver_status AS ENUM ('OFFLINE', 'AVAILABLE', 'JOB_OFFERED', 'ON_PICKUP', 'IN_TRANSIT');
    CREATE TYPE payment_type AS ENUM ('Escrow_Deposit', 'Escrow_Release');
    CREATE TYPE payment_status AS ENUM ('Pending', 'Completed', 'Failed');
    CREATE TYPE material_type AS ENUM ('sand', 'ballast', 'hardcore');
  `);

  // Apply tables
  await db.public.none(`
    CREATE TABLE users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role role NOT NULL,
      lat NUMERIC(10, 7),
      lng NUMERIC(10, 7),
      driver_status driver_status DEFAULT 'OFFLINE',
      is_active BOOLEAN DEFAULT TRUE,
      email_verified BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE otps (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      otp_hash TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      invalidated BOOLEAN DEFAULT FALSE
    );

    CREATE TABLE materials (
      id SERIAL PRIMARY KEY,
      quarry_owner_id INTEGER NOT NULL REFERENCES users(id),
      type material_type NOT NULL,
      price_per_ton NUMERIC(12, 2) NOT NULL,
      available_qty NUMERIC(10, 2) NOT NULL,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE vehicles (
      id SERIAL PRIMARY KEY,
      driver_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
      registration_no TEXT NOT NULL,
      vehicle_type TEXT NOT NULL,
      capacity_tons NUMERIC(8, 2) NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE orders (
      id SERIAL PRIMARY KEY,
      contractor_id INTEGER NOT NULL REFERENCES users(id),
      quarry_owner_id INTEGER REFERENCES users(id),
      driver_id INTEGER REFERENCES users(id),
      material_id INTEGER NOT NULL REFERENCES materials(id),
      quantity_tons NUMERIC(10, 2) NOT NULL,
      total_cost NUMERIC(14, 2) NOT NULL,
      delivery_lat NUMERIC(10, 7) NOT NULL,
      delivery_lng NUMERIC(10, 7) NOT NULL,
      status order_status DEFAULT 'Pending',
      checkout_request_id TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE payments (
      id SERIAL PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      recipient_id INTEGER REFERENCES users(id),
      amount NUMERIC(14, 2) NOT NULL,
      type payment_type NOT NULL,
      status payment_status DEFAULT 'Pending',
      mpesa_receipt TEXT,
      conversation_id TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE disputes (
      id SERIAL PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      raised_by INTEGER NOT NULL REFERENCES users(id),
      resolved_by INTEGER REFERENCES users(id),
      notes TEXT,
      raised_at TIMESTAMP DEFAULT NOW(),
      resolved_at TIMESTAMP
    );
  `);

  // Return a pg-compatible client adapter
  const client = db.adapters.createPg().Client;
  const instance = new client();
  await instance.connect();

  return { db, client: instance };
}

/**
 * Closes the test DB client connection.
 */
export async function closeTestDb(client) {
  if (client && typeof client.end === "function") {
    await client.end();
  }
}

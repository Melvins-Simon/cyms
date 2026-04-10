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

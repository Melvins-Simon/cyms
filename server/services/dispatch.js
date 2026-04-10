/**
 * Dispatch Engine
 * Task 6.1 — Haversine helper + quarry matching
 * Task 6.2 — Driver state machine + ring broadcast logic
 */

import { db } from "../config/db.js";
import { materials, users, vehicles, orders } from "../db/schema.js";
import { eq, and, gte, isNotNull, inArray, sql } from "drizzle-orm";

const DISPATCH_RADIUS_KM = Number(process.env.DISPATCH_RADIUS_KM ?? 50);

/**
 * Pure Haversine distance formula.
 * @param {number} lat1
 * @param {number} lng1
 * @param {number} lat2
 * @param {number} lng2
 * @returns {number} Distance in kilometres
 */
export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Find the nearest quarry that has sufficient active inventory of the
 * requested material type within DISPATCH_RADIUS_KM of the delivery point.
 *
 * @param {number} deliveryLat
 * @param {number} deliveryLng
 * @param {string} materialType  — "sand" | "ballast" | "hardcore"
 * @param {number} quantityTons
 * @returns {Promise<{quarry_owner_id: number, lat: number, lng: number, distance_km: number, material_id: number, price_per_ton: string, available_qty: string} | null>}
 */
export async function findNearestQuarry(
  deliveryLat,
  deliveryLng,
  materialType,
  quantityTons,
) {
  // Fetch all active materials of the requested type with sufficient qty,
  // joined with the quarry owner's location.
  const rows = await db
    .select({
      quarry_owner_id: materials.quarry_owner_id,
      lat: users.lat,
      lng: users.lng,
      material_id: materials.id,
      price_per_ton: materials.price_per_ton,
      available_qty: materials.available_qty,
    })
    .from(materials)
    .innerJoin(users, eq(materials.quarry_owner_id, users.id))
    .where(
      and(
        eq(materials.type, materialType),
        eq(materials.is_active, true),
        gte(materials.available_qty, String(quantityTons)),
        isNotNull(users.lat),
        isNotNull(users.lng),
      ),
    );

  if (rows.length === 0) return null;

  // Compute distance for each candidate and filter by radius.
  const candidates = rows
    .map((row) => ({
      ...row,
      distance_km: haversineKm(
        deliveryLat,
        deliveryLng,
        Number(row.lat),
        Number(row.lng),
      ),
    }))
    .filter((row) => row.distance_km <= DISPATCH_RADIUS_KM)
    .sort((a, b) => a.distance_km - b.distance_km);

  if (candidates.length === 0) return null;

  const nearest = candidates[0];
  return {
    quarry_owner_id: nearest.quarry_owner_id,
    lat: Number(nearest.lat),
    lng: Number(nearest.lng),
    distance_km: nearest.distance_km,
    material_id: nearest.material_id,
    price_per_ton: nearest.price_per_ton,
    available_qty: nearest.available_qty,
  };
}

// ---------------------------------------------------------------------------
// Task 6.2 — Driver state machine + ring broadcast logic
// ---------------------------------------------------------------------------

/**
 * Allowed driver state transitions.
 * Key: "FROM->TO", value: true
 */
export const VALID_TRANSITIONS = new Map([
  ["OFFLINE->AVAILABLE", true],
  ["AVAILABLE->OFFLINE", true],
  ["AVAILABLE->JOB_OFFERED", true],
  ["JOB_OFFERED->AVAILABLE", true],
  ["JOB_OFFERED->ON_PICKUP", true],
  ["ON_PICKUP->IN_TRANSIT", true],
  ["IN_TRANSIT->AVAILABLE", true],
]);

/**
 * Returns true if the transition from → to is permitted by the state machine.
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
export function isValidTransition(from, to) {
  return VALID_TRANSITIONS.has(`${from}->${to}`);
}

/**
 * Query available drivers within radiusKm of a quarry whose vehicle can carry
 * at least quantityTons, sorted by distance ascending.
 *
 * @param {number} quarryLat
 * @param {number} quarryLng
 * @param {number} radiusKm
 * @param {number} quantityTons
 * @returns {Promise<Array<{id, name, phone, lat, lng, distance_km, vehicle_capacity}>>}
 */
export async function queryDriversInRing(
  quarryLat,
  quarryLng,
  radiusKm,
  quantityTons,
) {
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      phone: users.phone,
      lat: users.lat,
      lng: users.lng,
      capacity_tons: vehicles.capacity_tons,
    })
    .from(users)
    .innerJoin(vehicles, eq(vehicles.driver_id, users.id))
    .where(
      and(
        eq(users.driver_status, "AVAILABLE"),
        gte(vehicles.capacity_tons, String(quantityTons)),
        isNotNull(users.lat),
        isNotNull(users.lng),
      ),
    );

  return rows
    .map((row) => ({
      id: row.id,
      name: row.name,
      phone: row.phone,
      lat: Number(row.lat),
      lng: Number(row.lng),
      distance_km: haversineKm(
        quarryLat,
        quarryLng,
        Number(row.lat),
        Number(row.lng),
      ),
      vehicle_capacity: Number(row.capacity_tons),
    }))
    .filter((d) => d.distance_km <= radiusKm)
    .sort((a, b) => a.distance_km - b.distance_km);
}

// Ring configuration: radius in km, window in ms
const RINGS = [
  { radius: 5, window: 30000 },
  { radius: 10, window: 30000 },
  { radius: 20, window: 60000 },
];

/**
 * Count AVAILABLE drivers within 20 km of a quarry (for low-availability check).
 * @param {number} quarryLat
 * @param {number} quarryLng
 * @returns {Promise<number>}
 */
async function countAvailableDriversNearQuarry(quarryLat, quarryLng) {
  const rows = await db
    .select({ lat: users.lat, lng: users.lng })
    .from(users)
    .innerJoin(vehicles, eq(vehicles.driver_id, users.id))
    .where(
      and(
        eq(users.driver_status, "AVAILABLE"),
        isNotNull(users.lat),
        isNotNull(users.lng),
      ),
    );

  return rows.filter(
    (r) =>
      haversineKm(quarryLat, quarryLng, Number(r.lat), Number(r.lng)) <= 20,
  ).length;
}

/**
 * Main Uber/Bolt-style tiered ring broadcast.
 *
 * @param {{ id: number, quantity_tons: number|string, material_type: string, delivery_lat: number|string, delivery_lng: number|string, contractor_id: number }} order
 * @param {{ lat: number, lng: number }} quarry
 * @param {import('socket.io').Server} io
 * @returns {Promise<number|null>} Accepted driver id, or null if all rings exhausted
 */
export async function dispatchOrder(order, quarry, io) {
  const contractorRoom = `order:${order.id}`;

  for (const ring of RINGS) {
    const drivers = await queryDriversInRing(
      quarry.lat,
      quarry.lng,
      ring.radius,
      Number(order.quantity_tons),
    );

    if (drivers.length === 0) continue;

    // Low availability check — count AVAILABLE drivers within 20 km
    const availableCount = await countAvailableDriversNearQuarry(
      quarry.lat,
      quarry.lng,
    );
    if (availableCount < 3) {
      io.to(contractorRoom).emit("availability:low", {
        orderId: order.id,
        availableCount,
      });
    }

    const driverIds = drivers.map((d) => d.id);

    // Set all ring drivers to JOB_OFFERED
    await db
      .update(users)
      .set({ driver_status: "JOB_OFFERED" })
      .where(inArray(users.id, driverIds));

    const expiresAt = Date.now() + ring.window;

    // Broadcast job:offered to each driver's room
    for (const driver of drivers) {
      io.to(`driver:${driver.id}`).emit("job:offered", {
        orderId: order.id,
        material: order.material_type,
        qty: Number(order.quantity_tons),
        quarryLat: quarry.lat,
        quarryLng: quarry.lng,
        deliveryLat: Number(order.delivery_lat),
        deliveryLng: Number(order.delivery_lng),
        expiresAt,
      });
    }

    // Wait for first acceptance or timeout
    const accepted = await raceAcceptance(driverIds, ring.window, io);

    if (accepted) {
      const { driverId } = accepted;
      const loserIds = driverIds.filter((id) => id !== driverId);

      // Update order: assign driver, set status
      await db
        .update(orders)
        .set({
          driver_id: driverId,
          status: "Driver_Assigned",
          updated_at: new Date(),
        })
        .where(eq(orders.id, order.id));

      // Winning driver → ON_PICKUP
      await db
        .update(users)
        .set({ driver_status: "ON_PICKUP" })
        .where(eq(users.id, driverId));

      // Losing drivers → AVAILABLE
      if (loserIds.length > 0) {
        await db
          .update(users)
          .set({ driver_status: "AVAILABLE" })
          .where(inArray(users.id, loserIds));

        // Notify losers
        for (const id of loserIds) {
          io.to(`driver:${id}`).emit("job:claimed", { orderId: order.id });
        }
      }

      // Notify contractor
      io.to(contractorRoom).emit("order:status", {
        orderId: order.id,
        status: "Driver_Assigned",
      });

      return driverId;
    } else {
      // Ring timed out — reset all JOB_OFFERED drivers back to AVAILABLE
      await db
        .update(users)
        .set({ driver_status: "AVAILABLE" })
        .where(inArray(users.id, driverIds));

      for (const id of driverIds) {
        io.to(`driver:${id}`).emit("job:expired", { orderId: order.id });
      }
      // Continue to next ring
    }
  }

  // All rings exhausted
  io.to(contractorRoom).emit("order:no_availability", { orderId: order.id });
  return null;
}

/**
 * Race acceptance from any of the given driver ids within windowMs.
 *
 * @param {number[]} driverIds
 * @param {number} windowMs
 * @param {import('socket.io').Server} io
 * @returns {Promise<{driverId: number}|null>}
 */
export function raceAcceptance(driverIds, windowMs, io) {
  return new Promise((resolve) => {
    const pending = new Map(); // driverId → listener fn
    let settled = false;

    function cleanup() {
      for (const [driverId, listener] of pending) {
        const room = io.sockets.adapter.rooms?.get(`driver:${driverId}`);
        if (room) {
          // Remove listener from each socket in the driver's room
          for (const socketId of room) {
            const socket = io.sockets.sockets.get(socketId);
            if (socket) socket.off("job:accept", listener);
          }
        }
      }
      pending.clear();
    }

    function settle(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(result);
    }

    // Register a listener per driver socket room
    for (const driverId of driverIds) {
      const listener = (data) => {
        if (data?.orderId !== undefined) {
          settle({ driverId });
        }
      };
      pending.set(driverId, listener);

      // Attach listener to all sockets currently in the driver's room
      const room = io.sockets.adapter.rooms?.get(`driver:${driverId}`);
      if (room) {
        for (const socketId of room) {
          const socket = io.sockets.sockets.get(socketId);
          if (socket) socket.on("job:accept", listener);
        }
      }
    }

    const timer = setTimeout(() => settle(null), windowMs);
  });
}

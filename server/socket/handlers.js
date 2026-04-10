/**
 * Socket.io event handlers — Task 6.4
 * Requirements: 5.1–5.3, 7.1–7.5, 12.1–12.4
 */

import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { users, orders } from "../db/schema.js";
import { isValidTransition } from "../services/dispatch.js";

export default function registerHandlers(io) {
  // ── Authentication middleware ──────────────────────────────────────────────
  // Authenticate socket connections by verifying JWT cookie on connection.
  io.use(async (socket, next) => {
    try {
      const cookie = socket.handshake.headers.cookie || "";
      const match = cookie.match(/token=([^;]+)/);
      if (!match) return next(new Error("NO_TOKEN"));

      const payload = jwt.verify(match[1], process.env.JWT_SECRET, {
        algorithms: ["HS256"],
      });

      const rows = await db
        .select()
        .from(users)
        .where(eq(users.id, Number(payload.sub)))
        .limit(1);

      const user = rows[0];
      if (!user || !user.is_active || !user.email_verified) {
        return next(new Error("UNAUTHORIZED"));
      }

      socket.user = user;
      next();
    } catch {
      next(new Error("INVALID_TOKEN"));
    }
  });

  // ── Connection handler ─────────────────────────────────────────────────────
  io.on("connection", (socket) => {
    const { user } = socket;

    // Join role-appropriate rooms
    if (user.role === "Driver") {
      socket.join(`driver:${user.id}`);
    }
    if (user.role === "Admin") {
      socket.join("admin");
    }

    // ── joinOrder ─────────────────────────────────────────────────────────────
    // Contractor / Driver / Quarry_Owner join a specific order room so they
    // receive order:status, location:relay, and other order-scoped events.
    socket.on("joinOrder", async ({ orderId }) => {
      try {
        const rows = await db
          .select()
          .from(orders)
          .where(eq(orders.id, Number(orderId)))
          .limit(1);

        const order = rows[0];
        if (!order) return;

        const canJoin =
          order.contractor_id === user.id ||
          order.driver_id === user.id ||
          order.quarry_owner_id === user.id ||
          user.role === "Admin";

        if (canJoin) socket.join(`order:${orderId}`);
      } catch (err) {
        console.error("[socket] joinOrder error:", err);
      }
    });

    // ── driver:location ───────────────────────────────────────────────────────
    // Available driver broadcasts location for map display pre-order.
    // Broadcast to all connected clients so Contractors can see nearby trucks.
    socket.on("driver:location", ({ lat, lng }) => {
      if (user.role !== "Driver") return;
      socket.broadcast.emit("driver:location", { driverId: user.id, lat, lng });
    });

    // ── location:update ───────────────────────────────────────────────────────
    // Driver GPS update during ON_PICKUP or IN_TRANSIT.
    // Only relay to contractor as location:relay when driver is IN_TRANSIT.
    // Ignore (track but don't relay) when ON_PICKUP or other states.
    socket.on("location:update", async ({ orderId, lat, lng }) => {
      if (user.role !== "Driver") return;
      try {
        const driverRows = await db
          .select({ driver_status: users.driver_status })
          .from(users)
          .where(eq(users.id, user.id))
          .limit(1);

        const driverStatus = driverRows[0]?.driver_status;

        if (driverStatus === "IN_TRANSIT") {
          io.to(`order:${orderId}`).emit("location:relay", {
            orderId,
            lat,
            lng,
          });
        }
        // ON_PICKUP: track but do not relay to contractor
      } catch (err) {
        console.error("[socket] location:update error:", err);
      }
    });

    // ── pickup:confirmed ──────────────────────────────────────────────────────
    // Driver confirms material loaded at quarry.
    // Transitions driver ON_PICKUP → IN_TRANSIT, updates order status to
    // In_Transit, and notifies the contractor via order:status.
    socket.on("pickup:confirmed", async ({ orderId }) => {
      if (user.role !== "Driver") return;
      try {
        const orderRows = await db
          .select()
          .from(orders)
          .where(eq(orders.id, Number(orderId)))
          .limit(1);

        const order = orderRows[0];
        if (!order || order.driver_id !== user.id) return;
        if (order.status !== "Driver_Assigned") return;

        // Validate state transition ON_PICKUP → IN_TRANSIT
        if (!isValidTransition("ON_PICKUP", "IN_TRANSIT")) return;

        await db
          .update(users)
          .set({ driver_status: "IN_TRANSIT" })
          .where(eq(users.id, user.id));

        await db
          .update(orders)
          .set({ status: "In_Transit", updated_at: new Date() })
          .where(eq(orders.id, Number(orderId)));

        // Notify contractor (and anyone else in the order room)
        io.to(`order:${orderId}`).emit("order:status", {
          orderId: Number(orderId),
          status: "In_Transit",
        });

        // Acknowledge to the driver
        socket.emit("pickup:confirmed:ack", { orderId: Number(orderId) });
      } catch (err) {
        console.error("[socket] pickup:confirmed error:", err);
      }
    });

    // ── job:declined ──────────────────────────────────────────────────────────
    // Driver explicitly declines a job offer.
    // Transitions driver JOB_OFFERED → AVAILABLE.
    socket.on("job:declined", async ({ orderId }) => {
      if (user.role !== "Driver") return;
      try {
        const driverRows = await db
          .select({ driver_status: users.driver_status })
          .from(users)
          .where(eq(users.id, user.id))
          .limit(1);

        const currentStatus = driverRows[0]?.driver_status;

        if (
          currentStatus === "JOB_OFFERED" &&
          isValidTransition("JOB_OFFERED", "AVAILABLE")
        ) {
          await db
            .update(users)
            .set({ driver_status: "AVAILABLE" })
            .where(eq(users.id, user.id));
        }
      } catch (err) {
        console.error("[socket] job:declined error:", err);
      }
    });

    // ── disconnect ────────────────────────────────────────────────────────────
    // Socket.io handles room cleanup automatically on disconnect.
    socket.on("disconnect", () => {
      // No manual cleanup needed — Socket.io removes the socket from all rooms.
    });
  });
}

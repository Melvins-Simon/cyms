import { Router } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { disputes, materials, orders, users } from "../db/schema.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { findNearestQuarry } from "../services/dispatch.js";
import { initiateStkPush } from "../services/payment.js";

const router = Router();

const createOrderSchema = z.object({
  material_id: z.number().int().positive(),
  quantity_tons: z.number().positive(),
  delivery_lat: z.number().min(-90).max(90),
  delivery_lng: z.number().min(-180).max(180),
});

// POST / — place a new order (Contractor only)
router.post(
  "/",
  authenticate,
  requireRole("Contractor"),
  validate(createOrderSchema),
  async (req, res, next) => {
    try {
      const { material_id, quantity_tons, delivery_lat, delivery_lng } =
        req.body;

      // 1. Fetch material — 404 if not found or inactive
      const rows = await db
        .select()
        .from(materials)
        .where(eq(materials.id, material_id))
        .limit(1);

      const material = rows[0];

      if (!material || material.is_active === false) {
        return res
          .status(404)
          .json({ error: "Material not found or unavailable" });
      }

      // 2. Check available quantity
      const availableQty = parseFloat(material.available_qty);
      if (availableQty < quantity_tons) {
        return res.status(400).json({
          error: "Insufficient material quantity",
          code: "INSUFFICIENT_QTY",
        });
      }

      // 3. Compute total cost
      const pricePerTon = parseFloat(material.price_per_ton);
      const total_cost = (quantity_tons * pricePerTon).toFixed(2);

      // 4. Insert order with status 'Pending'
      const [order] = await db
        .insert(orders)
        .values({
          contractor_id: req.user.id,
          material_id,
          quantity_tons: String(quantity_tons),
          total_cost,
          delivery_lat: String(delivery_lat),
          delivery_lng: String(delivery_lng),
          status: "Pending",
        })
        .returning();

      // 5. Call dispatch engine to find nearest quarry
      const quarry = await findNearestQuarry(
        delivery_lat,
        delivery_lng,
        material.type,
        quantity_tons,
      );

      // 6. If quarry found, update order with quarry_owner_id and status 'Matched'
      let updatedOrder = order;
      if (quarry) {
        const [matched] = await db
          .update(orders)
          .set({
            quarry_owner_id: quarry.quarry_owner_id,
            status: "Matched",
            updated_at: new Date(),
          })
          .where(eq(orders.id, order.id))
          .returning();
        updatedOrder = matched;
      }

      // 7 & 8. Build response
      const response = { order: updatedOrder };

      if (quarry) {
        response.quarry = quarry;
      } else {
        response.message =
          "No quarry available nearby. Your order is pending until a match is found.";
      }

      return res.status(201).json(response);
    } catch (err) {
      return next(err);
    }
  },
);

// GET / — list orders (role-filtered)
router.get("/", authenticate, async (req, res, next) => {
  try {
    const { role, id } = req.user;

    let rows;
    if (role === "Admin") {
      rows = await db.select().from(orders);
    } else if (role === "Contractor") {
      rows = await db.select().from(orders).where(eq(orders.contractor_id, id));
    } else if (role === "Driver") {
      rows = await db.select().from(orders).where(eq(orders.driver_id, id));
    } else if (role === "Quarry_Owner") {
      rows = await db
        .select()
        .from(orders)
        .where(eq(orders.quarry_owner_id, id));
    } else {
      rows = [];
    }

    return res.status(200).json({ orders: rows });
  } catch (err) {
    return next(err);
  }
});

// GET /:id — order detail with ownership check
router.get("/:id", authenticate, async (req, res, next) => {
  try {
    const orderId = Number(req.params.id);
    const { role, id: userId } = req.user;

    const rows = await db
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);

    const order = rows[0];
    if (!order) {
      return res.status(404).json({ error: "Order not found" });
    }

    const isOwner =
      order.contractor_id === userId ||
      order.driver_id === userId ||
      order.quarry_owner_id === userId ||
      role === "Admin";

    if (!isOwner) {
      return res
        .status(403)
        .json({ error: "Access denied", code: "FORBIDDEN" });
    }

    return res.status(200).json({ order });
  } catch (err) {
    return next(err);
  }
});

// POST /:id/confirm — Contractor confirms order → initiates STK Push
router.post(
  "/:id/confirm",
  authenticate,
  requireRole("Contractor"),
  async (req, res, next) => {
    try {
      const orderId = Number(req.params.id);
      const { id: userId, phone } = req.user;

      const rows = await db
        .select()
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1);

      const order = rows[0];
      if (!order) {
        return res.status(404).json({ error: "Order not found" });
      }

      if (order.contractor_id !== userId) {
        return res
          .status(403)
          .json({ error: "Access denied", code: "FORBIDDEN" });
      }

      if (order.status !== "Matched") {
        return res.status(400).json({
          error: "Order must be in Matched status to confirm",
          code: "INVALID_STATUS",
        });
      }

      const result = await initiateStkPush(phone, order.total_cost, order.id);
      const checkoutRequestId = result.CheckoutRequestID;

      await db
        .update(orders)
        .set({ checkout_request_id: checkoutRequestId, updated_at: new Date() })
        .where(eq(orders.id, orderId));

      return res.status(200).json({
        message: "Payment initiated. Complete M-Pesa prompt on your phone.",
        checkoutRequestId,
      });
    } catch (err) {
      return next(err);
    }
  },
);

// POST /:id/delivered — Driver marks order as delivered
router.post(
  "/:id/delivered",
  authenticate,
  requireRole("Driver"),
  async (req, res, next) => {
    try {
      const orderId = Number(req.params.id);
      const { id: userId } = req.user;

      const rows = await db
        .select()
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1);

      const order = rows[0];
      if (!order) {
        return res.status(404).json({ error: "Order not found" });
      }

      if (order.driver_id !== userId) {
        return res
          .status(403)
          .json({ error: "Access denied", code: "FORBIDDEN" });
      }

      if (order.status !== "In_Transit") {
        return res.status(400).json({
          error: "Order must be In_Transit to mark as delivered",
          code: "INVALID_STATUS",
        });
      }

      await db
        .update(orders)
        .set({ status: "Delivered", updated_at: new Date() })
        .where(eq(orders.id, orderId));

      await db
        .update(users)
        .set({ driver_status: "AVAILABLE" })
        .where(eq(users.id, userId));

      const io = req.app.get("io");
      io.to(`order:${order.id}`).emit("order:status", {
        orderId: order.id,
        status: "Delivered",
      });

      return res.status(200).json({ message: "Delivery marked as complete." });
    } catch (err) {
      return next(err);
    }
  },
);

// POST /:id/dispute — Contractor raises a dispute on a delivered order
router.post(
  "/:id/dispute",
  authenticate,
  requireRole("Contractor"),
  async (req, res, next) => {
    try {
      const orderId = Number(req.params.id);
      const { id: userId } = req.user;

      const rows = await db
        .select()
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1);

      const order = rows[0];
      if (!order) {
        return res.status(404).json({ error: "Order not found" });
      }

      if (order.contractor_id !== userId) {
        return res
          .status(403)
          .json({ error: "Access denied", code: "FORBIDDEN" });
      }

      if (order.status !== "Delivered") {
        return res.status(400).json({
          error: "Order must be Delivered to raise a dispute",
          code: "INVALID_STATUS",
        });
      }

      const [dispute] = await db
        .insert(disputes)
        .values({ order_id: orderId, raised_by: userId })
        .returning();

      await db
        .update(orders)
        .set({ status: "Disputed", updated_at: new Date() })
        .where(eq(orders.id, orderId));

      const io = req.app.get("io");
      io.to("admin").emit("dispute:raised", {
        orderId: order.id,
        contractorId: userId,
      });

      return res.status(201).json({ message: "Dispute raised.", dispute });
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

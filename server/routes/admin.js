import { Router } from "express";
import { eq, and, sql, desc } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { users, orders, payments, disputes } from "../db/schema.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { validate, validateQuery } from "../middleware/validate.js";
import { initiateB2C } from "../services/payment.js";

const router = Router();

const COMMISSION_RATE = parseFloat(process.env.COMMISSION_RATE ?? "0.10");

// GET /ledger — paginated list of all payments ordered by created_at desc
router.get(
  "/ledger",
  authenticate,
  requireRole("Admin"),
  validateQuery(
    z.object({
      page: z.coerce.number().int().positive().default(1),
      limit: z.coerce.number().int().positive().max(100).default(20),
    }),
  ),
  async (req, res, next) => {
    try {
      const { page, limit } = req.query;
      const offset = (page - 1) * limit;

      const [allPayments, countResult] = await Promise.all([
        db
          .select()
          .from(payments)
          .orderBy(desc(payments.created_at))
          .limit(limit)
          .offset(offset),
        db.select({ count: sql`count(*)` }).from(payments),
      ]);

      const total = Number(countResult[0].count);

      return res
        .status(200)
        .json({ payments: allPayments, total, page, limit });
    } catch (err) {
      return next(err);
    }
  },
);

// GET /analytics — summary stats
router.get(
  "/analytics",
  authenticate,
  requireRole("Admin"),
  async (_req, res, next) => {
    try {
      const [ordersCount, revenueResult, activeUsersCount] = await Promise.all([
        db.select({ count: sql`count(*)` }).from(orders),
        db
          .select({ total: sql`coalesce(sum(amount::numeric), 0)` })
          .from(payments)
          .where(
            and(
              eq(payments.type, "Escrow_Deposit"),
              eq(payments.status, "Completed"),
            ),
          ),
        db
          .select({ count: sql`count(*)` })
          .from(users)
          .where(eq(users.is_active, true)),
      ]);

      const total_orders = Number(ordersCount[0].count);
      const total_revenue = parseFloat(revenueResult[0].total);
      const total_commission = parseFloat(
        (total_revenue * COMMISSION_RATE).toFixed(2),
      );
      const active_users = Number(activeUsersCount[0].count);

      return res.status(200).json({
        analytics: {
          total_orders,
          total_revenue,
          total_commission,
          active_users,
        },
      });
    } catch (err) {
      return next(err);
    }
  },
);

// GET /users — all users (no password_hash)
router.get(
  "/users",
  authenticate,
  requireRole("Admin"),
  async (_req, res, next) => {
    try {
      const allUsers = await db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          phone: users.phone,
          role: users.role,
          is_active: users.is_active,
          driver_status: users.driver_status,
          created_at: users.created_at,
        })
        .from(users);

      return res.status(200).json({ users: allUsers });
    } catch (err) {
      return next(err);
    }
  },
);

// PUT /users/:id/status — activate or deactivate a user
router.put(
  "/users/:id/status",
  authenticate,
  requireRole("Admin"),
  validate(z.object({ is_active: z.boolean() })),
  async (req, res, next) => {
    try {
      const userId = Number(req.params.id);
      const { is_active } = req.body;

      const rows = await db
        .update(users)
        .set({ is_active })
        .where(eq(users.id, userId))
        .returning({
          id: users.id,
          name: users.name,
          is_active: users.is_active,
        });

      if (rows.length === 0) {
        return res.status(404).json({ error: "User not found" });
      }

      const user = rows[0];
      const message = is_active
        ? "User account activated."
        : "User account deactivated.";

      return res.status(200).json({ message, user });
    } catch (err) {
      return next(err);
    }
  },
);

// POST /orders/:id/disburse — manual B2C disbursement for disputed orders
router.post(
  "/orders/:id/disburse",
  authenticate,
  requireRole("Admin"),
  async (req, res, next) => {
    try {
      const orderId = Number(req.params.id);

      // Fetch order
      const orderRows = await db
        .select()
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1);

      const order = orderRows[0];
      if (!order) {
        return res.status(404).json({ error: "Order not found" });
      }

      // Must be Disputed
      if (order.status !== "Disputed") {
        return res.status(400).json({
          error: "Order must be in Disputed status to disburse",
          code: "INVALID_STATUS",
        });
      }

      // Fetch dispute record
      const disputeRows = await db
        .select()
        .from(disputes)
        .where(eq(disputes.order_id, orderId))
        .limit(1);

      const dispute = disputeRows[0];

      // Fetch quarry_owner and driver users
      const [quarryOwnerRows, driverRows] = await Promise.all([
        db
          .select()
          .from(users)
          .where(eq(users.id, order.quarry_owner_id))
          .limit(1),
        db.select().from(users).where(eq(users.id, order.driver_id)).limit(1),
      ]);

      const quarryOwner = quarryOwnerRows[0];
      const driver = driverRows[0];

      // Calculate shares
      const totalCost = parseFloat(order.total_cost);
      const commission = parseFloat((totalCost * COMMISSION_RATE).toFixed(2));
      const quarryShare = parseFloat((totalCost * 0.7).toFixed(2));
      const driverShare = parseFloat((totalCost * 0.2).toFixed(2));

      // Initiate B2C disbursements
      const [quarryB2C, driverB2C] = await Promise.all([
        initiateB2C(
          quarryOwner?.phone ?? "",
          quarryShare,
          orderId,
          "Quarry owner share",
        ),
        initiateB2C(driver?.phone ?? "", driverShare, orderId, "Driver share"),
      ]);

      // Insert Payment records
      const insertedPayments = await db
        .insert(payments)
        .values([
          {
            order_id: orderId,
            recipient_id: order.quarry_owner_id,
            amount: String(quarryShare),
            type: "Escrow_Release",
            status: "Completed",
            conversation_id: quarryB2C.ConversationID,
          },
          {
            order_id: orderId,
            recipient_id: order.driver_id,
            amount: String(driverShare),
            type: "Escrow_Release",
            status: "Completed",
            conversation_id: driverB2C.ConversationID,
          },
        ])
        .returning();

      // Update dispute: resolved_by, resolved_at
      if (dispute) {
        await db
          .update(disputes)
          .set({ resolved_by: req.user.id, resolved_at: new Date() })
          .where(eq(disputes.id, dispute.id));
      }

      // Update order status to Delivered
      await db
        .update(orders)
        .set({ status: "Delivered", updated_at: new Date() })
        .where(eq(orders.id, orderId));

      return res.status(200).json({
        message: "Disbursement initiated.",
        payments: insertedPayments,
      });
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

import { Router } from "express";
import { eq, and } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, payments, users } from "../db/schema.js";
import { dispatchOrder } from "../services/dispatch.js";

const router = Router();

/**
 * POST /api/payments/callback
 * Public — Daraja STK Push result callback
 * Requirements: 6.2, 6.3, 6.9
 */
router.post("/callback", async (req, res) => {
  // Always respond 200 immediately so Safaricom doesn't retry
  res.status(200).json({ ResultCode: 0, ResultDesc: "Accepted" });

  try {
    const callback = req.body?.Body?.stkCallback;
    if (!callback) return;

    const {
      MerchantRequestID,
      CheckoutRequestID,
      ResultCode,
      ResultDesc,
      CallbackMetadata,
    } = callback;

    // Find the order by checkout_request_id
    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.checkout_request_id, CheckoutRequestID))
      .limit(1);

    if (!order) return;

    const io = req.app.get("io");
    const contractorRoom = `order:${order.id}`;

    if (ResultCode === 0) {
      // Payment succeeded — extract M-Pesa receipt
      const receiptItem = CallbackMetadata?.Item?.find(
        (item) => item.Name === "MpesaReceiptNumber",
      );
      const mpesaReceipt = receiptItem?.Value ?? null;

      // Insert Escrow_Deposit payment record
      await db.insert(payments).values({
        order_id: order.id,
        amount: order.total_cost,
        type: "Escrow_Deposit",
        status: "Completed",
        mpesa_receipt: mpesaReceipt,
      });

      // Fetch quarry owner's coordinates for dispatch
      const [quarryOwner] = await db
        .select({ lat: users.lat, lng: users.lng })
        .from(users)
        .where(eq(users.id, order.quarry_owner_id))
        .limit(1);

      const quarryLat = quarryOwner ? Number(quarryOwner.lat) : 0;
      const quarryLng = quarryOwner ? Number(quarryOwner.lng) : 0;

      // Trigger dispatch engine
      dispatchOrder(order, { lat: quarryLat, lng: quarryLng }, io).catch(
        (err) => console.error("[callback] dispatchOrder error:", err),
      );

      // Notify contractor of Matched status
      io.to(contractorRoom).emit("order:status", {
        orderId: order.id,
        status: "Matched",
      });
    } else {
      // Payment failed or timed out — revert order to Pending
      await db
        .update(orders)
        .set({ status: "Pending", updated_at: new Date() })
        .where(eq(orders.id, order.id));

      io.to(contractorRoom).emit("order:status", {
        orderId: order.id,
        status: "Pending",
        message: "Payment failed. Please retry.",
      });
    }
  } catch (err) {
    console.error("[/callback] error:", err);
  }
});

/**
 * POST /api/payments/b2c-callback
 * Public — Daraja B2C result callback
 * Requirements: 6.7, 6.8, 6.9
 */
router.post("/b2c-callback", async (req, res) => {
  // Always respond 200 immediately
  res.status(200).json({ ResultCode: 0, ResultDesc: "Accepted" });

  try {
    const result = req.body?.Result;
    if (!result) return;

    const {
      ResultCode,
      ResultDesc,
      ConversationID,
      OriginatorConversationID,
      TransactionID,
      ResultParameters,
    } = result;

    // Find the payment by conversation_id
    const [payment] = await db
      .select()
      .from(payments)
      .where(eq(payments.conversation_id, ConversationID))
      .limit(1);

    if (!payment) return;

    const io = req.app.get("io");

    if (ResultCode === 0) {
      // Disbursement succeeded — update payment record
      await db
        .update(payments)
        .set({ status: "Completed", mpesa_receipt: TransactionID })
        .where(eq(payments.id, payment.id));

      // Re-query all Escrow_Release payments for this order to check completion
      const releasePayments = await db
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.order_id, payment.order_id),
            eq(payments.type, "Escrow_Release"),
          ),
        );

      const allCompleted =
        releasePayments.length >= 2 &&
        releasePayments.every((p) => p.status === "Completed");

      if (allCompleted) {
        // Both disbursements done — mark order as Delivered
        await db
          .update(orders)
          .set({ status: "Delivered", updated_at: new Date() })
          .where(eq(orders.id, payment.order_id));

        // Notify contractor
        const [order] = await db
          .select({ contractor_id: orders.contractor_id })
          .from(orders)
          .where(eq(orders.id, payment.order_id))
          .limit(1);

        if (order) {
          io.to(`order:${payment.order_id}`).emit("order:status", {
            orderId: payment.order_id,
            status: "Delivered",
          });
        }
      }
    } else {
      // Disbursement failed — mark payment as Failed
      await db
        .update(payments)
        .set({ status: "Failed" })
        .where(eq(payments.id, payment.id));

      // Alert admin
      io.to("admin").emit("notification:new", {
        message: "B2C disbursement failed",
        type: "disbursement_failed",
        orderId: payment.order_id,
      });
    }
  } catch (err) {
    console.error("[/b2c-callback] error:", err);
  }
});

export default router;

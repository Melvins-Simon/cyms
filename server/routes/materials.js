import { Router } from "express";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { materials } from "../db/schema.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";

const router = Router();

const createMaterialSchema = z.object({
  type: z.enum(["sand", "ballast", "hardcore"]),
  price_per_ton: z.number().positive(),
  available_qty: z.number().positive(),
});

const updateMaterialSchema = z.object({
  price_per_ton: z.number().positive().optional(),
  available_qty: z.number().nonnegative().optional(),
  is_active: z.boolean().optional(),
});

// GET / — list all active materials (any authenticated user)
router.get("/", authenticate, async (_req, res, next) => {
  try {
    const rows = await db
      .select({
        id: materials.id,
        quarry_owner_id: materials.quarry_owner_id,
        type: materials.type,
        price_per_ton: materials.price_per_ton,
        available_qty: materials.available_qty,
      })
      .from(materials)
      .where(eq(materials.is_active, true));

    return res.status(200).json({ materials: rows });
  } catch (err) {
    return next(err);
  }
});

// POST / — create a material listing (Quarry_Owner only)
router.post(
  "/",
  authenticate,
  requireRole("Quarry_Owner"),
  validate(createMaterialSchema),
  async (req, res, next) => {
    try {
      const { type, price_per_ton, available_qty } = req.body;

      const [material] = await db
        .insert(materials)
        .values({
          quarry_owner_id: req.user.id,
          type,
          price_per_ton: String(price_per_ton),
          available_qty: String(available_qty),
        })
        .returning();

      return res.status(201).json({ material });
    } catch (err) {
      return next(err);
    }
  },
);

// PUT /:id — update price/qty/is_active (Quarry_Owner only, must own the material)
router.put(
  "/:id",
  authenticate,
  requireRole("Quarry_Owner"),
  validate(updateMaterialSchema),
  async (req, res, next) => {
    try {
      const id = Number(req.params.id);

      // Verify ownership
      const existing = await db
        .select({
          id: materials.id,
          quarry_owner_id: materials.quarry_owner_id,
        })
        .from(materials)
        .where(eq(materials.id, id))
        .limit(1);

      if (!existing.length) {
        return res.status(404).json({ error: "Material not found" });
      }

      if (existing[0].quarry_owner_id !== req.user.id) {
        return res.status(403).json({ error: "Forbidden: not your material" });
      }

      const updates = { updated_at: new Date() };
      if (req.body.price_per_ton !== undefined)
        updates.price_per_ton = String(req.body.price_per_ton);
      if (req.body.available_qty !== undefined)
        updates.available_qty = String(req.body.available_qty);
      if (req.body.is_active !== undefined)
        updates.is_active = req.body.is_active;

      const [material] = await db
        .update(materials)
        .set(updates)
        .where(
          and(eq(materials.id, id), eq(materials.quarry_owner_id, req.user.id)),
        )
        .returning();

      return res.status(200).json({ material });
    } catch (err) {
      return next(err);
    }
  },
);

// DELETE /:id — deactivate a material listing (Quarry_Owner only, must own it)
router.delete(
  "/:id",
  authenticate,
  requireRole("Quarry_Owner"),
  async (req, res, next) => {
    try {
      const id = Number(req.params.id);

      // Verify ownership
      const existing = await db
        .select({
          id: materials.id,
          quarry_owner_id: materials.quarry_owner_id,
        })
        .from(materials)
        .where(eq(materials.id, id))
        .limit(1);

      if (!existing.length) {
        return res.status(404).json({ error: "Material not found" });
      }

      if (existing[0].quarry_owner_id !== req.user.id) {
        return res.status(403).json({ error: "Forbidden: not your material" });
      }

      await db
        .update(materials)
        .set({ is_active: false, updated_at: new Date() })
        .where(
          and(eq(materials.id, id), eq(materials.quarry_owner_id, req.user.id)),
        );

      return res.status(200).json({ message: "Material deactivated." });
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

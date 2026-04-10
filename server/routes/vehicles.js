import { Router } from "express";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { vehicles, users } from "../db/schema.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";

const router = Router();

// ── Availability router (exported separately for mounting at /api/drivers/availability)
export const availabilityRouter = Router();

// ── Zod schemas ──────────────────────────────────────────────────────────────

const createVehicleSchema = z.object({
  registration_no: z.string().min(3),
  vehicle_type: z.string().min(2),
  capacity_tons: z.number().positive(),
});

const updateVehicleSchema = z.object({
  registration_no: z.string().min(3).optional(),
  vehicle_type: z.string().min(2).optional(),
  capacity_tons: z.number().positive().optional(),
});

const availabilitySchema = z.object({
  on: z.boolean(),
});

// ── Vehicle routes ────────────────────────────────────────────────────────────

// GET / — return driver's own vehicle or 404
router.get("/", authenticate, requireRole("Driver"), async (req, res, next) => {
  try {
    const rows = await db
      .select()
      .from(vehicles)
      .where(eq(vehicles.driver_id, req.user.id))
      .limit(1);

    if (!rows.length) {
      return res.status(404).json({ error: "No vehicle registered" });
    }

    return res.status(200).json({ vehicle: rows[0] });
  } catch (err) {
    return next(err);
  }
});

// POST / — register a vehicle (Driver only, one per driver)
router.post(
  "/",
  authenticate,
  requireRole("Driver"),
  validate(createVehicleSchema),
  async (req, res, next) => {
    try {
      const { registration_no, vehicle_type, capacity_tons } = req.body;

      // Check if driver already has a vehicle
      const existing = await db
        .select({ id: vehicles.id })
        .from(vehicles)
        .where(eq(vehicles.driver_id, req.user.id))
        .limit(1);

      if (existing.length) {
        return res
          .status(409)
          .json({
            error: "Driver already has a registered vehicle",
            code: "VEHICLE_EXISTS",
          });
      }

      const [vehicle] = await db
        .insert(vehicles)
        .values({
          driver_id: req.user.id,
          registration_no,
          vehicle_type,
          capacity_tons: String(capacity_tons),
        })
        .returning();

      return res.status(201).json({ vehicle });
    } catch (err) {
      return next(err);
    }
  },
);

// PUT /:id — update vehicle fields (Driver only, must own the vehicle)
router.put(
  "/:id",
  authenticate,
  requireRole("Driver"),
  validate(updateVehicleSchema),
  async (req, res, next) => {
    try {
      const id = Number(req.params.id);

      // Verify ownership
      const existing = await db
        .select({ id: vehicles.id, driver_id: vehicles.driver_id })
        .from(vehicles)
        .where(eq(vehicles.id, id))
        .limit(1);

      if (!existing.length) {
        return res.status(404).json({ error: "Vehicle not found" });
      }

      if (existing[0].driver_id !== req.user.id) {
        return res
          .status(403)
          .json({ error: "Forbidden: not your vehicle", code: "FORBIDDEN" });
      }

      const updates = {};
      if (req.body.registration_no !== undefined)
        updates.registration_no = req.body.registration_no;
      if (req.body.vehicle_type !== undefined)
        updates.vehicle_type = req.body.vehicle_type;
      if (req.body.capacity_tons !== undefined)
        updates.capacity_tons = String(req.body.capacity_tons);

      const [vehicle] = await db
        .update(vehicles)
        .set(updates)
        .where(and(eq(vehicles.id, id), eq(vehicles.driver_id, req.user.id)))
        .returning();

      return res.status(200).json({ vehicle });
    } catch (err) {
      return next(err);
    }
  },
);

// ── Availability route ────────────────────────────────────────────────────────

// POST /api/drivers/availability — toggle driver availability
availabilityRouter.post(
  "/",
  authenticate,
  requireRole("Driver"),
  validate(availabilitySchema),
  async (req, res, next) => {
    try {
      const { on } = req.body;

      // Fetch current driver status
      const rows = await db
        .select({ driver_status: users.driver_status })
        .from(users)
        .where(eq(users.id, req.user.id))
        .limit(1);

      const currentStatus = rows[0]?.driver_status;

      if (on) {
        // Check driver has a registered vehicle
        const vehicleRows = await db
          .select({ id: vehicles.id })
          .from(vehicles)
          .where(eq(vehicles.driver_id, req.user.id))
          .limit(1);

        if (!vehicleRows.length) {
          return res.status(400).json({
            error: "Register a vehicle first",
            code: "NO_VEHICLE",
          });
        }

        // Only OFFLINE → AVAILABLE is valid
        if (currentStatus !== "OFFLINE") {
          return res.status(400).json({
            error: "Invalid status transition",
            code: "INVALID_TRANSITION",
          });
        }

        await db
          .update(users)
          .set({ driver_status: "AVAILABLE" })
          .where(eq(users.id, req.user.id));

        return res.status(200).json({ driver_status: "AVAILABLE" });
      } else {
        // Only AVAILABLE → OFFLINE is valid
        if (currentStatus !== "AVAILABLE") {
          return res.status(400).json({
            error: "Cannot go offline while on a job",
            code: "INVALID_TRANSITION",
          });
        }

        await db
          .update(users)
          .set({ driver_status: "OFFLINE" })
          .where(eq(users.id, req.user.id));

        return res.status(200).json({ driver_status: "OFFLINE" });
      }
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

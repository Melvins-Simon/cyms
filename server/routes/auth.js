import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { users } from "../db/schema.js";
import { validate } from "../middleware/validate.js";
import { authenticate } from "../middleware/auth.js";
import {
  generateOtp,
  sendOtpEmail,
  verifyOtp,
  resendOtp,
} from "../services/otp.js";

// ── Zod schemas ───────────────────────────────────────────────────────────────

const registerSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  phone: z.string().min(10).max(15),
  password: z.string().min(8),
  role: z.enum(["Contractor", "Quarry_Owner", "Driver", "Admin"]),
  lat: z.number().optional(),
  lng: z.number().optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

const otpSchema = z.object({
  email: z.string().email(),
  otp: z.string().length(6),
});

const resendSchema = z.object({
  email: z.string().email(),
});

// ── Rate limiters ─────────────────────────────────────────────────────────────

const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
});

const otpResendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyGenerator: (req) => req.body?.email ?? req.ip,
  standardHeaders: true,
  legacyHeaders: false,
});

// ── Router ────────────────────────────────────────────────────────────────────

const router = Router();

// POST /register
router.post(
  "/register",
  authLimiter,
  validate(registerSchema),
  async (req, res, next) => {
    try {
      const { name, email, phone, password, role, lat, lng } = req.body;

      // Check for existing verified email
      const emailRows = await db
        .select({ id: users.id, email_verified: users.email_verified })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (emailRows.length > 0 && emailRows[0].email_verified === true) {
        return res
          .status(409)
          .json({ error: "Email already registered", code: "EMAIL_EXISTS" });
      }

      // Check for existing phone
      const phoneRows = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.phone, phone))
        .limit(1);

      if (phoneRows.length > 0) {
        return res
          .status(409)
          .json({ error: "Phone already registered", code: "PHONE_EXISTS" });
      }

      // Hash password
      const password_hash = await bcrypt.hash(password, 12);

      // Insert user
      const inserted = await db
        .insert(users)
        .values({
          name,
          email,
          phone,
          password_hash,
          role,
          lat: lat != null ? String(lat) : null,
          lng: lng != null ? String(lng) : null,
          is_active: true,
          email_verified: false,
        })
        .returning({ id: users.id });

      const userId = inserted[0].id;

      // Generate and send OTP
      const otp = await generateOtp(userId);
      try {
        await sendOtpEmail(email, name, otp);
      } catch (emailErr) {
        console.error("[auth] Failed to send OTP email:", emailErr);
        return res.status(201).json({
          message:
            "Registration successful. Check your email for verification code.",
          userId,
          code: "OTP_SEND_FAILED",
        });
      }

      return res.status(201).json({
        message:
          "Registration successful. Check your email for verification code.",
        userId,
      });
    } catch (err) {
      next(err);
    }
  },
);

// POST /verify-otp
router.post("/verify-otp", validate(otpSchema), async (req, res, next) => {
  try {
    const { email, otp } = req.body;

    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (rows.length === 0) {
      return res
        .status(404)
        .json({ error: "User not found", code: "USER_NOT_FOUND" });
    }

    const user = rows[0];

    try {
      await verifyOtp(user.id, otp);
    } catch (err) {
      if (err.code === "OTP_EXPIRED") {
        return res
          .status(400)
          .json({ error: err.message, code: "OTP_EXPIRED" });
      }
      if (err.code === "OTP_INVALID" || err.code === "OTP_NOT_FOUND") {
        return res
          .status(400)
          .json({ error: err.message, code: "OTP_INVALID" });
      }
      return next(err);
    }

    await db
      .update(users)
      .set({ email_verified: true, is_active: true })
      .where(eq(users.id, user.id));

    return res.status(200).json({ message: "Email verified successfully." });
  } catch (err) {
    next(err);
  }
});

// POST /resend-otp
router.post(
  "/resend-otp",
  otpResendLimiter,
  validate(resendSchema),
  async (req, res, next) => {
    try {
      const { email } = req.body;

      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (rows.length === 0) {
        return res
          .status(404)
          .json({ error: "User not found", code: "USER_NOT_FOUND" });
      }

      const user = rows[0];

      if (user.email_verified === true) {
        return res
          .status(400)
          .json({ error: "Email already verified", code: "ALREADY_VERIFIED" });
      }

      await resendOtp(user.id, email, user.name);

      return res.status(200).json({ message: "Verification code resent." });
    } catch (err) {
      next(err);
    }
  },
);

// POST /login
router.post(
  "/login",
  authLimiter,
  validate(loginSchema),
  async (req, res, next) => {
    try {
      const { email, password } = req.body;

      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (rows.length === 0) {
        return res
          .status(401)
          .json({ error: "Invalid credentials", code: "INVALID_CREDENTIALS" });
      }

      const user = rows[0];

      if (user.email_verified === false) {
        return res
          .status(401)
          .json({ error: "Email not verified", code: "EMAIL_NOT_VERIFIED" });
      }

      if (user.is_active === false) {
        return res
          .status(401)
          .json({ error: "Account deactivated", code: "ACCOUNT_DEACTIVATED" });
      }

      const passwordMatch = await bcrypt.compare(password, user.password_hash);
      if (!passwordMatch) {
        return res
          .status(401)
          .json({ error: "Invalid credentials", code: "INVALID_CREDENTIALS" });
      }

      const token = jwt.sign(
        { sub: user.id, role: user.role },
        process.env.JWT_SECRET,
        { algorithm: "HS256", expiresIn: "24h" },
      );

      res.cookie("token", token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        maxAge: 86400000,
      });

      return res.status(200).json({
        message: "Login successful",
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// POST /logout
router.post("/logout", authenticate, (_req, res) => {
  res.clearCookie("token");
  return res.status(200).json({ message: "Logged out successfully." });
});

// GET /me
router.get("/me", authenticate, (req, res) => {
  const { password_hash, ...userWithoutPassword } = req.user;
  return res.status(200).json({ user: userWithoutPassword });
});

export default router;

import crypto from "crypto";
import bcrypt from "bcryptjs";
import nodemailer from "nodemailer";
import { eq, and } from "drizzle-orm";
import { db } from "../config/db.js";
import { otps } from "../db/schema.js";

/**
 * Generate a 6-digit OTP, hash it, invalidate prior OTPs for the user,
 * and insert a new OTP record. Returns the plaintext OTP.
 * @param {number} userId
 * @returns {Promise<string>} plaintext OTP
 */
export async function generateOtp(userId) {
  const plainOtp = String(crypto.randomInt(100000, 999999));
  const otp_hash = await bcrypt.hash(plainOtp, 10);

  // Invalidate all existing non-invalidated OTPs for this user
  await db
    .update(otps)
    .set({ invalidated: true })
    .where(and(eq(otps.user_id, userId), eq(otps.invalidated, false)));

  // Insert new OTP record
  await db.insert(otps).values({
    user_id: userId,
    otp_hash,
    created_at: new Date(),
    invalidated: false,
  });

  return plainOtp;
}

/**
 * Send a branded HTML OTP verification email via Zoho SMTP.
 * @param {string} email
 * @param {string} name
 * @param {string} otp
 */
export async function sendOtpEmail(email, name, otp) {
  const transporter = nodemailer.createTransport({
    host: "smtp.zoho.com",
    port: 465,
    secure: true,
    auth: {
      user: process.env.ZOHO_USER,
      pass: process.env.ZOHO_PASS,
    },
  });

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CYMS Verification Code</title>
</head>
<body style="margin:0;padding:0;background-color:#1A1A2E;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#1A1A2E;padding:40px 0;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#16213E;border-radius:16px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.4);">

          <!-- Header -->
          <tr>
            <td style="padding:40px 40px 24px 40px;text-align:center;border-bottom:1px solid rgba(255,107,53,0.2);">
              <h1 style="margin:0 0 8px 0;font-size:28px;font-weight:700;background:linear-gradient(135deg,#FF6B35,#FF8C42);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;color:#FF6B35;">
                Octabell Sourcing Limited
              </h1>
              <p style="margin:0;font-size:14px;color:#8892A4;letter-spacing:1px;text-transform:uppercase;">
                Construction Yard Management System
              </p>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:40px;">
              <p style="margin:0 0 16px 0;font-size:16px;color:#C8D0DC;">
                Hello <strong style="color:#FF8C42;">${name}</strong>,
              </p>
              <p style="margin:0 0 32px 0;font-size:16px;color:#8892A4;line-height:1.6;">
                Your verification code is:
              </p>

              <!-- OTP Box -->
              <div style="text-align:center;margin:0 0 32px 0;">
                <div style="display:inline-block;font-size:48px;font-weight:700;letter-spacing:8px;color:#FF6B35;background:rgba(255,107,53,0.1);border:2px solid #FF6B35;border-radius:12px;padding:20px 40px;font-family:'Courier New',monospace;">
                  ${otp}
                </div>
              </div>

              <!-- Expiry Notice -->
              <p style="margin:0 0 16px 0;font-size:14px;color:#8892A4;text-align:center;">
                ⏱ This code expires in <strong style="color:#FF8C42;">10 minutes</strong>.
              </p>

              <!-- Security Notice -->
              <p style="margin:0;font-size:13px;color:#5A6478;text-align:center;font-style:italic;">
                If you did not request this code, please ignore this email.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:24px 40px;text-align:center;border-top:1px solid rgba(255,107,53,0.1);background-color:#0F1626;">
              <p style="margin:0;font-size:12px;color:#3D4A5C;">
                &copy; 2024 Octabell Sourcing Limited. All rights reserved.
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  await transporter.sendMail({
    from: `"Octabell Sourcing Limited" <${process.env.ZOHO_USER}>`,
    to: email,
    subject: "Your CYMS Verification Code - Octabell Sourcing Limited",
    html,
  });
}

/**
 * Verify a submitted OTP for a user.
 * Throws typed errors on failure; returns true on success.
 * @param {number} userId
 * @param {string} submittedOtp
 * @returns {Promise<true>}
 */
export async function verifyOtp(userId, submittedOtp) {
  // Find the most recent non-invalidated OTP for this user
  const results = await db
    .select()
    .from(otps)
    .where(and(eq(otps.user_id, userId), eq(otps.invalidated, false)))
    .orderBy(otps.created_at)
    .limit(1);

  const record = results[0];

  if (!record) {
    const err = new Error("No active OTP found for this user.");
    err.code = "OTP_NOT_FOUND";
    throw err;
  }

  // Check expiry (10 minutes)
  const ageMs = Date.now() - new Date(record.created_at).getTime();
  if (ageMs > 10 * 60 * 1000) {
    const err = new Error("OTP has expired.");
    err.code = "OTP_EXPIRED";
    throw err;
  }

  // Compare submitted OTP against stored hash
  const isMatch = await bcrypt.compare(submittedOtp, record.otp_hash);
  if (!isMatch) {
    const err = new Error("Invalid OTP.");
    err.code = "OTP_INVALID";
    throw err;
  }

  // Mark OTP as invalidated
  await db
    .update(otps)
    .set({ invalidated: true })
    .where(eq(otps.id, record.id));

  return true;
}

/**
 * Resend OTP: generate a new one (invalidates old ones) and send the email.
 * @param {number} userId
 * @param {string} email
 * @param {string} name
 * @returns {Promise<true>}
 */
export async function resendOtp(userId, email, name) {
  const otp = await generateOtp(userId);
  await sendOtpEmail(email, name, otp);
  return true;
}

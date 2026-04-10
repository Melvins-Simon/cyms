import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { users } from "../db/schema.js";

/**
 * authenticate — extracts and verifies the JWT from the HttpOnly `token` cookie,
 * then loads the full user record and attaches it to req.user.
 */
export async function authenticate(req, res, next) {
  const token = req.cookies?.token;

  if (!token) {
    return res
      .status(401)
      .json({ error: "Authentication required", code: "NO_TOKEN" });
  }

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });
  } catch {
    return res
      .status(401)
      .json({ error: "Invalid or expired token", code: "INVALID_TOKEN" });
  }

  let user;
  try {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.id, Number(payload.sub)))
      .limit(1);
    user = rows[0];
  } catch (err) {
    return next(err);
  }

  if (!user) {
    return res
      .status(401)
      .json({ error: "User not found", code: "USER_NOT_FOUND" });
  }

  if (user.is_active === false) {
    return res
      .status(401)
      .json({ error: "Account deactivated", code: "ACCOUNT_DEACTIVATED" });
  }

  if (user.email_verified === false) {
    return res
      .status(401)
      .json({ error: "Email not verified", code: "EMAIL_NOT_VERIFIED" });
  }

  req.user = user;
  next();
}

/**
 * requireRole — RBAC factory that returns an Express middleware.
 * Passes if req.user.role is in the provided roles list, otherwise 403.
 *
 * @param {...string} roles - Allowed roles (e.g. 'Admin', 'Contractor')
 */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) {
      return res
        .status(403)
        .json({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    next();
  };
}

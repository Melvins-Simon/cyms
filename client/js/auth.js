/**
 * CYMS auth module
 * Provides login, register, OTP verification, logout, session guard,
 * and auto-wires form event listeners based on which page is loaded.
 */

import { apiFetch, ApiError } from "./api.js";

// ─── Session storage keys ────────────────────────────────────────────────────

const USER_KEY = "cyms_user";
const PENDING_EMAIL_KEY = "cyms_pending_email";

// ─── Role → dashboard mapping ────────────────────────────────────────────────

const ROLE_DASHBOARD = {
  Contractor: "/dashboard/contractor.html",
  Quarry_Owner: "/dashboard/quarry-owner.html",
  Driver: "/dashboard/driver.html",
  Admin: "/dashboard/admin.html",
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function showError(message) {
  const el = document.getElementById("error-msg");
  if (!el) return;
  el.textContent = message;
  el.classList.add("visible");
}

function hideError() {
  const el = document.getElementById("error-msg");
  if (!el) return;
  el.textContent = "";
  el.classList.remove("visible");
}

function showSuccess(message) {
  const el = document.getElementById("success-msg");
  if (!el) return;
  el.textContent = message;
  el.classList.add("visible");
}

function hideSuccess() {
  const el = document.getElementById("success-msg");
  if (!el) return;
  el.textContent = "";
  el.classList.remove("visible");
}

function setLoading(btn, loading) {
  if (!btn) return;
  btn.disabled = loading;
  btn.dataset.originalText = btn.dataset.originalText ?? btn.textContent;
  btn.textContent = loading ? "Please wait…" : btn.dataset.originalText;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Log in with email + password.
 * On success stores user in sessionStorage and redirects to role dashboard.
 *
 * @param {string} email
 * @param {string} password
 */
export async function login(email, password) {
  const data = await apiFetch("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });

  const user = data.user ?? data;
  sessionStorage.setItem(USER_KEY, JSON.stringify(user));

  const dashboard = ROLE_DASHBOARD[user.role] ?? "/login.html";
  window.location.href = dashboard;
}

/**
 * Register a new account.
 * On success stores pending email in sessionStorage and redirects to OTP page.
 *
 * @param {object} data  { name, email, phone, password, role, lat?, lng? }
 */
export async function register(data) {
  await apiFetch("/auth/register", {
    method: "POST",
    body: JSON.stringify(data),
  });

  sessionStorage.setItem(PENDING_EMAIL_KEY, data.email);
  window.location.href = "/verify-otp.html";
}

/**
 * Submit OTP verification code.
 * On success redirects to /index.html (login page).
 *
 * @param {string} email
 * @param {string} otp
 */
export async function verifyOtp(email, otp) {
  await apiFetch("/auth/verify-otp", {
    method: "POST",
    body: JSON.stringify({ email, otp }),
  });

  sessionStorage.removeItem(PENDING_EMAIL_KEY);
  window.location.href = "/login.html";
}

/**
 * Request a new OTP for the given email.
 *
 * @param {string} email
 */
export async function resendOtp(email) {
  return apiFetch("/auth/resend-otp", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

/**
 * Log out the current user.
 * Clears sessionStorage and redirects to /index.html.
 */
export async function logout() {
  try {
    await apiFetch("/auth/logout", { method: "POST" });
  } catch {
    // Proceed with local cleanup even if server call fails
  }
  sessionStorage.clear();
  window.location.href = "/login.html";
}

/**
 * Fetch the current authenticated user from the server.
 *
 * @returns {Promise<object>} user object
 */
export async function getMe() {
  const data = await apiFetch("/auth/me");
  return data.user ?? data;
}

/**
 * Guard a dashboard page.
 * Checks sessionStorage first; if absent calls getMe() to verify the session.
 * Redirects to the correct dashboard if the user's role is not in allowedRoles.
 *
 * @param {string[]} allowedRoles  Roles permitted on this page
 * @returns {Promise<object>} resolved user object
 */
export async function guardPage(allowedRoles) {
  let user = null;

  const stored = sessionStorage.getItem(USER_KEY);
  if (stored) {
    try {
      user = JSON.parse(stored);
    } catch {
      sessionStorage.removeItem(USER_KEY);
    }
  }

  if (!user) {
    try {
      user = await getMe();
      sessionStorage.setItem(USER_KEY, JSON.stringify(user));
    } catch {
      window.location.href = "/login.html";
      return new Promise(() => {});
    }
  }

  if (!allowedRoles.includes(user.role)) {
    const correct = ROLE_DASHBOARD[user.role] ?? "/index.html";
    window.location.href = correct;
    return new Promise(() => {});
  }

  return user;
}

// ─── Form wiring ──────────────────────────────────────────────────────────────

function wireLoginForm() {
  const form = document.getElementById("login-form");
  if (!form) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideError();

    const email = form.email.value.trim();
    const password = form.password.value;
    const btn = document.getElementById("submit-btn");

    setLoading(btn, true);
    try {
      await login(email, password);
    } catch (err) {
      showError(
        err instanceof ApiError
          ? err.message
          : "Login failed. Please try again.",
      );
      setLoading(btn, false);
    }
  });
}

function wireRegisterForm() {
  const form = document.getElementById("register-form");
  if (!form) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideError();
    hideSuccess();

    const data = {
      name: form.name.value.trim(),
      email: form.email.value.trim(),
      phone: form.phone.value.trim(),
      password: form.password.value,
      role: form.role.value,
    };

    const lat = form.lat?.value;
    const lng = form.lng?.value;
    if (lat) data.lat = parseFloat(lat);
    if (lng) data.lng = parseFloat(lng);

    const btn = document.getElementById("submit-btn");
    setLoading(btn, true);
    try {
      await register(data);
    } catch (err) {
      showError(
        err instanceof ApiError
          ? err.message
          : "Registration failed. Please try again.",
      );
      setLoading(btn, false);
    }
  });
}

// OTP countdown timer state
let countdownInterval = null;

function startCountdown(seconds, onExpire) {
  clearInterval(countdownInterval);

  const timerEl = document.getElementById("countdown-timer");
  const resendBtn = document.getElementById("resend-btn");

  let remaining = seconds;

  function tick() {
    const m = Math.floor(remaining / 60);
    const s = remaining % 60;
    if (timerEl) {
      timerEl.textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    if (remaining <= 0) {
      clearInterval(countdownInterval);
      if (resendBtn) resendBtn.disabled = false;
      if (onExpire) onExpire();
    }
    remaining--;
  }

  tick();
  countdownInterval = setInterval(tick, 1000);
}

function wireOtpForm() {
  const form = document.getElementById("otp-form");
  if (!form) return;

  const email = sessionStorage.getItem(PENDING_EMAIL_KEY) ?? "";
  const resendBtn = document.getElementById("resend-btn");

  // Start 10-minute countdown
  startCountdown(600, () => {
    showError("Your code has expired. Please request a new one.");
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideError();
    hideSuccess();

    const otp = (document.getElementById("otp-input")?.value ?? "").trim();
    const btn = document.getElementById("verify-btn");

    setLoading(btn, true);
    try {
      await verifyOtp(email, otp);
    } catch (err) {
      showError(
        err instanceof ApiError
          ? err.message
          : "Verification failed. Please try again.",
      );
      setLoading(btn, false);
    }
  });

  if (resendBtn) {
    resendBtn.addEventListener("click", async () => {
      hideError();
      hideSuccess();
      resendBtn.disabled = true;

      try {
        await resendOtp(email);
        showSuccess("A new code has been sent to your email.");
        // Restart countdown
        startCountdown(600, () => {
          showError("Your code has expired. Please request a new one.");
        });
      } catch (err) {
        showError(
          err instanceof ApiError
            ? err.message
            : "Could not resend code. Please try again.",
        );
        resendBtn.disabled = false;
      }
    });
  }
}

// ─── Auto-wire on load ────────────────────────────────────────────────────────

wireLoginForm();
wireRegisterForm();
wireOtpForm();

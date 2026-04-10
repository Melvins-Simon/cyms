import { apiFetch, ApiError } from "./api.js";

const USER_KEY = "cyms_user";
const PENDING_EMAIL_KEY = "cyms_pending_email";

let currentStep = 1;
let selectedRole = null;

const steps = [
  null,
  document.getElementById("step-1"),
  document.getElementById("step-2"),
  document.getElementById("step-3"),
];
const indicators = [
  null,
  document.getElementById("step-ind-1"),
  document.getElementById("step-ind-2"),
  document.getElementById("step-ind-3"),
];

function goTo(n) {
  steps.forEach((s, i) => {
    if (s) s.classList.toggle("active", i === n);
  });
  indicators.forEach((ind, i) => {
    if (!ind) return;
    ind.classList.remove("active", "done");
    if (i === n) ind.classList.add("active");
    else if (i < n) ind.classList.add("done");
  });
  currentStep = n;
  hideError();
}

function showError(msg) {
  const el = document.getElementById("error-msg");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("visible");
}

function hideError() {
  const el = document.getElementById("error-msg");
  if (el) {
    el.textContent = "";
    el.classList.remove("visible");
  }
}

// ── Step 1: Role selection ──
document.querySelectorAll(".role-option").forEach((label) => {
  label.addEventListener("click", () => {
    document
      .querySelectorAll(".role-option")
      .forEach((l) => l.classList.remove("selected"));
    label.classList.add("selected");
    selectedRole = label.querySelector("input").value;
    document.getElementById("step1-next").disabled = false;
  });
});

document.getElementById("step1-next").addEventListener("click", () => {
  if (!selectedRole) return;
  goTo(2);
});

// ── Step 2: Details ──
document.getElementById("step2-back").addEventListener("click", () => goTo(1));

document.getElementById("step2-next").addEventListener("click", () => {
  const name = document.getElementById("name").value.trim();
  const email = document.getElementById("email").value.trim();
  const phone = document.getElementById("phone").value.trim();

  if (!name || name.length < 2) {
    showError("Please enter your full name.");
    return;
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    showError("Please enter a valid email address.");
    return;
  }
  if (!phone || phone.length < 10) {
    showError("Please enter a valid phone number.");
    return;
  }

  goTo(3);
});

// ── Step 3: Password ──
document.getElementById("step3-back").addEventListener("click", () => goTo(2));

document.getElementById("step3-submit").addEventListener("click", async () => {
  const password = document.getElementById("password").value;
  const password2 = document.getElementById("password2").value;

  if (password.length < 8) {
    showError("Password must be at least 8 characters.");
    return;
  }
  if (password !== password2) {
    showError("Passwords do not match.");
    return;
  }

  const btn = document.getElementById("step3-submit");
  btn.disabled = true;
  btn.textContent = "Creating account…";
  hideError();

  const name = document.getElementById("name").value.trim();
  const email = document.getElementById("email").value.trim();
  const phone = document.getElementById("phone").value.trim();

  try {
    await apiFetch("/auth/register", {
      method: "POST",
      body: JSON.stringify({
        name,
        email,
        phone,
        password,
        role: selectedRole,
      }),
    });

    sessionStorage.setItem(PENDING_EMAIL_KEY, email);
    window.location.href = "/verify-otp.html";
  } catch (err) {
    showError(
      err instanceof ApiError
        ? err.message
        : "Registration failed. Please try again.",
    );
    btn.disabled = false;
    btn.textContent = "Create Account";
  }
});

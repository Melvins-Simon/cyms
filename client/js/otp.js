import { apiFetch, ApiError } from "./api.js";

const PENDING_EMAIL_KEY = "cyms_pending_email";
const email = sessionStorage.getItem(PENDING_EMAIL_KEY) || "";

// Show email in UI
document.getElementById("email-display").textContent = email || "your email";
document.getElementById("email-hint").textContent =
  email || "your email address";

// ── OTP inputs ──
const inputs = Array.from(document.querySelectorAll(".otp-input"));
const verifyBtn = document.getElementById("verify-btn");

function getOtp() {
  return inputs.map((i) => i.value).join("");
}

function checkComplete() {
  const complete = inputs.every((i) => i.value.length === 1);
  verifyBtn.disabled = !complete;
  if (complete) autoSubmit();
}

function autoSubmit() {
  // Small delay so user sees all digits filled
  setTimeout(() => {
    if (inputs.every((i) => i.value.length === 1)) submit();
  }, 300);
}

inputs.forEach((input, idx) => {
  input.addEventListener("input", (e) => {
    const val = e.target.value.replace(/\D/g, "");
    input.value = val.slice(-1);
    input.classList.toggle("filled", input.value.length === 1);

    if (input.value && idx < inputs.length - 1) {
      inputs[idx + 1].focus();
    }
    checkComplete();
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "Backspace" && !input.value && idx > 0) {
      inputs[idx - 1].value = "";
      inputs[idx - 1].classList.remove("filled");
      inputs[idx - 1].focus();
      checkComplete();
    }
    if (e.key === "ArrowLeft" && idx > 0) inputs[idx - 1].focus();
    if (e.key === "ArrowRight" && idx < inputs.length - 1)
      inputs[idx + 1].focus();
  });

  // Handle paste
  input.addEventListener("paste", (e) => {
    e.preventDefault();
    const pasted = (e.clipboardData || window.clipboardData)
      .getData("text")
      .replace(/\D/g, "");
    pasted
      .split("")
      .slice(0, 6)
      .forEach((ch, i) => {
        if (inputs[i]) {
          inputs[i].value = ch;
          inputs[i].classList.add("filled");
        }
      });
    const next = Math.min(pasted.length, inputs.length - 1);
    inputs[next].focus();
    checkComplete();
  });
});

// ── Error / success ──
function showError(msg) {
  const el = document.getElementById("error-msg");
  el.textContent = msg;
  el.classList.add("visible");
  document.getElementById("success-msg").classList.remove("visible");
  inputs.forEach((i) => i.classList.add("error"));
  setTimeout(() => inputs.forEach((i) => i.classList.remove("error")), 600);
}

function showSuccess(msg) {
  const el = document.getElementById("success-msg");
  el.textContent = msg;
  el.classList.add("visible");
  document.getElementById("error-msg").classList.remove("visible");
}

function hideMessages() {
  document.getElementById("error-msg").classList.remove("visible");
  document.getElementById("success-msg").classList.remove("visible");
}

// ── Submit ──
async function submit() {
  const otp = getOtp();
  if (otp.length !== 6) return;

  verifyBtn.disabled = true;
  verifyBtn.textContent = "Verifying…";
  hideMessages();

  try {
    await apiFetch("/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify({ email, otp }),
    });
    sessionStorage.removeItem(PENDING_EMAIL_KEY);
    showSuccess("Email verified! Redirecting to sign in…");
    setTimeout(() => {
      window.location.href = "/login.html";
    }, 1200);
  } catch (err) {
    showError(
      err instanceof ApiError ? err.message : "Invalid code. Please try again.",
    );
    inputs.forEach((i) => {
      i.value = "";
      i.classList.remove("filled");
    });
    inputs[0].focus();
    verifyBtn.disabled = true;
    verifyBtn.textContent = "Verify Email";
  }
}

verifyBtn.addEventListener("click", submit);

// ── Countdown ──
let seconds = 600;
const countdownEl = document.getElementById("countdown");
const resendBtn = document.getElementById("resend-btn");

const timer = setInterval(() => {
  seconds--;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  countdownEl.textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  if (seconds <= 60) countdownEl.classList.add("expiring");
  if (seconds <= 0) {
    clearInterval(timer);
    countdownEl.textContent = "Expired";
    resendBtn.disabled = false;
  }
}, 1000);

// Enable resend after 30s
setTimeout(() => {
  resendBtn.disabled = false;
}, 30000);

resendBtn.addEventListener("click", async () => {
  resendBtn.disabled = true;
  hideMessages();
  try {
    await apiFetch("/auth/resend-otp", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
    showSuccess("New code sent to your email.");
    // Reset countdown
    seconds = 600;
    countdownEl.classList.remove("expiring");
    setTimeout(() => {
      resendBtn.disabled = false;
    }, 30000);
  } catch (err) {
    showError(
      err instanceof ApiError ? err.message : "Could not resend. Try again.",
    );
    resendBtn.disabled = false;
  }
});

// Focus first input
inputs[0].focus();

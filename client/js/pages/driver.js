/**
 * Driver dashboard — main JS module
 * Requirements: 5.2, 5.6, 7.2, 7.5, 7.7, 8.5, 11.4
 */

import { apiFetch, ApiError } from "../api.js";
import { guardPage, logout } from "../auth.js";
import { on as socketOn, emit as socketEmit } from "../socket.js";
import { initMap, addMarker, setDeliveryMarker } from "../map.js";

// ─── State ────────────────────────────────────────────────────────────────────

let currentVehicle = null; // vehicle record from GET /api/vehicles
let activeJob = null; // current job details from job:offered
let driverMap = null; // Mapbox map instance
let quarryMarker = null; // pickup marker on driver map
let deliveryMarkerRef = null; // delivery marker on driver map
let watchId = null; // navigator.geolocation.watchPosition id
let offerTimerInterval = null; // countdown interval for job offer modal
let notifCount = 0;

// ─── DOM helpers ──────────────────────────────────────────────────────────────

function qs(id) {
  return document.getElementById(id);
}

function showToast(message, type = "info") {
  const existing = document.querySelector(".cyms-toast");
  if (existing) existing.remove();

  const toast = document.createElement("div");
  toast.className = "cyms-toast";
  toast.textContent = message;
  toast.style.cssText = `
    position: fixed; bottom: 24px; right: 24px; z-index: 9999;
    background: ${type === "error" ? "#ef4444" : type === "success" ? "#22c55e" : "#1e293b"};
    color: #fff; padding: 12px 20px; border-radius: 8px;
    font-size: 14px; box-shadow: 0 4px 16px rgba(0,0,0,0.4);
    animation: fadeIn 0.2s ease;
  `;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

function setVisible(el, visible) {
  if (!el) return;
  if (visible) {
    el.classList.add("visible");
  } else {
    el.classList.remove("visible");
  }
}

// ─── Sidebar navigation ───────────────────────────────────────────────────────

const SECTION_TITLES = {
  overview: "Dashboard",
  vehicle: "My Vehicle",
  profile: "Profile",
};

function showSection(sectionId) {
  document.querySelectorAll(".content-section").forEach((s) => {
    s.classList.remove("active");
  });
  document.querySelectorAll("#sidebar-nav a[data-section]").forEach((a) => {
    a.classList.remove("active");
  });

  const section = qs(`section-${sectionId}`);
  if (section) section.classList.add("active");

  const link = document.querySelector(
    `#sidebar-nav a[data-section="${sectionId}"]`,
  );
  if (link) link.classList.add("active");

  const heading = qs("section-heading");
  if (heading) heading.textContent = SECTION_TITLES[sectionId] ?? sectionId;
}

function wireSidebar() {
  document.querySelectorAll("#sidebar-nav a[data-section]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      showSection(link.dataset.section);
    });
  });
}

// ─── Topbar user info ─────────────────────────────────────────────────────────

function renderUserInfo(user) {
  const nameEl = qs("user-name");
  const avatarEl = qs("user-avatar");
  if (nameEl) nameEl.textContent = user.name ?? "Driver";
  if (avatarEl) avatarEl.textContent = (user.name ?? "D")[0].toUpperCase();
}

// ─── Availability toggle ──────────────────────────────────────────────────────

function wireAvailabilityToggle() {
  const toggle = qs("availability-toggle");
  if (!toggle) return;

  toggle.addEventListener("change", async () => {
    const turningOn = toggle.checked;

    // Check geolocation support when turning on
    if (turningOn && !navigator.geolocation) {
      setVisible(qs("geo-warning"), true);
    }

    try {
      await apiFetch("/drivers/availability", {
        method: "POST",
        body: JSON.stringify({ on: turningOn }),
      });

      const statusText = qs("availability-status-text");
      if (statusText) {
        statusText.textContent = turningOn
          ? "You are available"
          : "You are offline";
      }
    } catch (err) {
      // Revert toggle on error
      toggle.checked = !turningOn;

      if (err instanceof ApiError && err.code === "NO_VEHICLE") {
        showToast("Please register a vehicle before going available.", "error");
        toggle.disabled = true;
      } else {
        showToast(err.message ?? "Failed to update availability.", "error");
      }
    }
  });
}

// ─── Vehicle form ─────────────────────────────────────────────────────────────

async function loadVehicle() {
  try {
    currentVehicle = await apiFetch("/vehicles");
    if (currentVehicle) {
      populateVehicleForm(currentVehicle);
      // Vehicle exists — enable availability toggle
      const toggle = qs("availability-toggle");
      if (toggle) toggle.disabled = false;
    }
  } catch (err) {
    // 404 means no vehicle yet — that's fine
    if (!(err instanceof ApiError && err.status === 404)) {
      showToast("Failed to load vehicle info.", "error");
    }
  }
}

function populateVehicleForm(vehicle) {
  const regInput = qs("reg-number");
  const typeInput = qs("vehicle-type");
  const capInput = qs("capacity");

  if (regInput) regInput.value = vehicle.registration_no ?? "";
  if (typeInput) typeInput.value = vehicle.vehicle_type ?? "";
  if (capInput) capInput.value = vehicle.capacity_tons ?? "";
}

function wireVehicleForm() {
  const form = qs("vehicle-form");
  if (!form) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();

    const registration_no = qs("reg-number")?.value.trim();
    const vehicle_type = qs("vehicle-type")?.value.trim();
    const capacity_tons = parseFloat(qs("capacity")?.value ?? 0);

    if (!registration_no || !vehicle_type || !capacity_tons) {
      showToast("Please fill in all vehicle fields.", "error");
      return;
    }

    const btn = form.querySelector("button[type=submit]");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Saving…";
    }

    try {
      const payload = { registration_no, vehicle_type, capacity_tons };

      if (currentVehicle) {
        currentVehicle = await apiFetch(`/vehicles/${currentVehicle.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      } else {
        currentVehicle = await apiFetch("/vehicles", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }

      showToast("Vehicle saved successfully.", "success");

      // Enable availability toggle now that vehicle is registered
      const toggle = qs("availability-toggle");
      if (toggle) toggle.disabled = false;
    } catch (err) {
      showToast(err.message ?? "Failed to save vehicle.", "error");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Save Vehicle";
      }
    }
  });
}

// ─── Job offer modal ──────────────────────────────────────────────────────────

function showJobOfferModal(job) {
  activeJob = job;

  // Populate offer details
  const set = (id, val) => {
    const el = qs(id);
    if (el) el.textContent = val;
  };

  set("offer-material", job.material ?? "—");
  set("offer-qty", job.qty ? `${job.qty} tons` : "—");
  set(
    "offer-pickup",
    job.quarryName ??
      (job.quarryLat && job.quarryLng
        ? `${parseFloat(job.quarryLat).toFixed(4)}, ${parseFloat(job.quarryLng).toFixed(4)}`
        : "—"),
  );
  set(
    "offer-delivery",
    job.deliveryLat && job.deliveryLng
      ? `${parseFloat(job.deliveryLat).toFixed(4)}, ${parseFloat(job.deliveryLng).toFixed(4)}`
      : "—",
  );
  set(
    "offer-earnings",
    job.driverEarnings
      ? `KES ${parseFloat(job.driverEarnings).toLocaleString()}`
      : "—",
  );

  // Start countdown timer
  startOfferCountdown(job.expiresAt);

  // Show modal
  const modal = qs("job-offer-modal");
  if (modal) modal.classList.add("open");
}

function hideJobOfferModal() {
  clearInterval(offerTimerInterval);
  offerTimerInterval = null;

  const modal = qs("job-offer-modal");
  if (modal) modal.classList.remove("open");

  activeJob = null;
}

function startOfferCountdown(expiresAt) {
  clearInterval(offerTimerInterval);

  const timerEl = qs("offer-timer");

  function tick() {
    const remaining = Math.max(
      0,
      Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000),
    );

    if (timerEl) timerEl.textContent = remaining;

    if (remaining <= 0) {
      clearInterval(offerTimerInterval);
      offerTimerInterval = null;
    }
  }

  tick();
  offerTimerInterval = setInterval(tick, 1000);
}

function wireOfferButtons() {
  const acceptBtn = qs("accept-btn");
  const declineBtn = qs("decline-btn");

  if (acceptBtn) {
    acceptBtn.addEventListener("click", () => {
      if (!activeJob) return;
      const orderId = activeJob.orderId;

      socketEmit("job:accept", { orderId });
      hideJobOfferModal();
      showActiveJob(activeJob);
      initDriverMap(activeJob);
    });
  }

  if (declineBtn) {
    declineBtn.addEventListener("click", () => {
      if (!activeJob) return;
      socketEmit("job:declined", { orderId: activeJob.orderId });
      hideJobOfferModal();
    });
  }
}

// ─── Active job card ──────────────────────────────────────────────────────────

function showActiveJob(job) {
  const set = (id, val) => {
    const el = qs(id);
    if (el) el.textContent = val;
  };

  set("job-order-id", `#${job.orderId}`);
  set("job-material", job.material ?? "—");
  set("job-qty", job.qty ? `${job.qty} tons` : "—");
  set(
    "job-pickup",
    job.quarryName ??
      (job.quarryLat && job.quarryLng
        ? `${parseFloat(job.quarryLat).toFixed(4)}, ${parseFloat(job.quarryLng).toFixed(4)}`
        : "—"),
  );
  set(
    "job-delivery",
    job.deliveryLat && job.deliveryLng
      ? `${parseFloat(job.deliveryLat).toFixed(4)}, ${parseFloat(job.deliveryLng).toFixed(4)}`
      : "—",
  );

  // Update status chip
  const chip = qs("job-status-chip");
  if (chip) {
    chip.textContent = "On Pickup";
    chip.className = "status-chip status-driver-assigned";
  }

  // Show active job, hide placeholder
  const activeJobEl = qs("active-job");
  const noJobEl = qs("no-active-job");
  if (activeJobEl) activeJobEl.classList.add("visible");
  if (noJobEl) noJobEl.style.display = "none";
}

function hideActiveJob() {
  const activeJobEl = qs("active-job");
  const noJobEl = qs("no-active-job");
  if (activeJobEl) activeJobEl.classList.remove("visible");
  if (noJobEl) noJobEl.style.display = "";

  activeJob = null;
}

function wireActiveJobButtons() {
  // Confirm pickup
  const pickupBtn = qs("confirm-pickup-btn");
  if (pickupBtn) {
    pickupBtn.addEventListener("click", () => {
      if (!activeJob) return;
      socketEmit("pickup:confirmed", { orderId: activeJob.orderId });

      // Update status chip to In Transit
      const chip = qs("job-status-chip");
      if (chip) {
        chip.textContent = "In Transit";
        chip.className = "status-chip status-in-transit";
      }

      pickupBtn.disabled = true;
      showToast("Pickup confirmed. Drive safely!", "success");
    });
  }

  // Confirm delivery
  const deliveryBtn = qs("confirm-delivery-btn");
  if (deliveryBtn) {
    deliveryBtn.addEventListener("click", async () => {
      if (!activeJob) return;
      deliveryBtn.disabled = true;
      deliveryBtn.textContent = "Confirming…";

      try {
        await apiFetch(`/orders/${activeJob.orderId}/delivered`, {
          method: "POST",
        });

        // Stop GPS tracking
        stopGpsTracking();

        // Reset UI
        hideActiveJob();
        destroyDriverMap();

        // Reset availability toggle
        const toggle = qs("availability-toggle");
        const statusText = qs("availability-status-text");
        if (toggle) toggle.checked = false;
        if (statusText) statusText.textContent = "You are offline";

        showToast("Delivery confirmed. Great work!", "success");
      } catch (err) {
        showToast(err.message ?? "Failed to confirm delivery.", "error");
        deliveryBtn.disabled = false;
        deliveryBtn.textContent = "Mark Delivered";
      }
    });
  }
}

// ─── Driver map ───────────────────────────────────────────────────────────────

function initDriverMap(job) {
  if (driverMap) return; // already initialised

  // Center on quarry (pickup point) if available
  const center =
    job.quarryLng && job.quarryLat
      ? [parseFloat(job.quarryLng), parseFloat(job.quarryLat)]
      : [36.8219, -1.2921];

  driverMap = initMap("driver-map", center, 13);

  driverMap.on("load", () => {
    // Quarry / pickup marker
    if (job.quarryLat && job.quarryLng) {
      quarryMarker = addMarker(
        driverMap,
        parseFloat(job.quarryLat),
        parseFloat(job.quarryLng),
        "quarry",
      );
    }

    // Delivery destination marker
    if (job.deliveryLat && job.deliveryLng) {
      deliveryMarkerRef = setDeliveryMarker(
        driverMap,
        parseFloat(job.deliveryLat),
        parseFloat(job.deliveryLng),
      );
    }
  });
}

function destroyDriverMap() {
  if (driverMap) {
    driverMap.remove();
    driverMap = null;
    quarryMarker = null;
    deliveryMarkerRef = null;
  }
}

// ─── GPS tracking ─────────────────────────────────────────────────────────────

function startGpsTracking(orderId) {
  if (!navigator.geolocation) {
    setVisible(qs("geo-warning"), true);
    return;
  }

  if (watchId !== null) return; // already watching

  watchId = navigator.geolocation.watchPosition(
    (position) => {
      const { latitude: lat, longitude: lng } = position.coords;

      socketEmit("location:update", { orderId, lat, lng });

      // Update driver position on map
      if (driverMap) {
        if (!driverMap._driverMarker) {
          driverMap._driverMarker = addMarker(driverMap, lat, lng, "driver");
        } else {
          driverMap._driverMarker.setLngLat([lng, lat]);
        }
      }
    },
    (err) => {
      console.error("[GPS] watchPosition error:", err.message);
      setVisible(qs("geo-warning"), true);
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
  );
}

function stopGpsTracking() {
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
}

// ─── Socket events ────────────────────────────────────────────────────────────

function wireSocketEvents() {
  // New job offer
  socketOn("job:offered", (job) => {
    showJobOfferModal(job);
    bumpNotifBadge();
  });

  // Job taken by another driver
  socketOn("job:claimed", () => {
    hideJobOfferModal();
    showToast("Job was taken by another driver");
  });

  // Offer window expired
  socketOn("job:expired", () => {
    hideJobOfferModal();
    showToast("Offer expired");
  });

  // Order status updates (e.g. In_Transit confirmed by server)
  socketOn("order:status", ({ orderId, status }) => {
    if (status === "In_Transit" && activeJob && activeJob.orderId === orderId) {
      startGpsTracking(orderId);

      const chip = qs("job-status-chip");
      if (chip) {
        chip.textContent = "In Transit";
        chip.className = "status-chip status-in-transit";
      }
    }
  });

  // General notifications
  socketOn("notification:new", () => {
    bumpNotifBadge();
  });
}

function bumpNotifBadge() {
  notifCount += 1;
  const badge = qs("notif-badge");
  if (badge) {
    badge.textContent = notifCount;
    badge.style.display = "";
  }
}

// ─── Logout ───────────────────────────────────────────────────────────────────

function wireLogout() {
  const link = qs("logout-link");
  if (link) {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      stopGpsTracking();
      logout();
    });
  }
}

// ─── Init ─────────────────────────────────────────────────────────────────────

async function init() {
  const user = await guardPage(["Driver"]);
  renderUserInfo(user);

  // Disable availability toggle until vehicle is confirmed
  const toggle = qs("availability-toggle");
  if (toggle) toggle.disabled = true;

  wireSidebar();
  wireLogout();
  wireAvailabilityToggle();
  wireVehicleForm();
  wireOfferButtons();
  wireActiveJobButtons();
  wireSocketEvents();

  await loadVehicle();
}

init();

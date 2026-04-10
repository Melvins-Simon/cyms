/**
 * Contractor dashboard — main JS module
 * Requirements: 4.1–4.6, 7.1, 7.4, 7.6, 8.2–8.4
 */

import { apiFetch } from "../api.js";
import { guardPage, logout } from "../auth.js";
import { on as socketOn, joinOrder } from "../socket.js";
import {
  initMap,
  addMarker,
  animateMarker,
  setDeliveryMarker,
} from "../map.js";

// ─── State ────────────────────────────────────────────────────────────────────

let orderMap = null;
let deliveryMarker = null;
let driverMarker = null;
let quarryMarkers = [];
let pendingOrderId = null;
let allMaterials = [];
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
  "new-order": "Place New Order",
  orders: "My Orders",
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

  // Lazy-init map when new-order section becomes visible
  if (sectionId === "new-order") {
    initOrderMap();
  }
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
  if (nameEl) nameEl.textContent = user.name ?? "Contractor";
  if (avatarEl) avatarEl.textContent = (user.name ?? "C")[0].toUpperCase();
}

// ─── Overview stats ───────────────────────────────────────────────────────────

async function loadOverviewStats() {
  try {
    const orders = await apiFetch("/orders");
    const active = orders.filter((o) =>
      ["Pending", "Matched", "Driver_Assigned", "In_Transit"].includes(
        o.status,
      ),
    ).length;
    const delivered = orders.filter((o) => o.status === "Delivered").length;
    const pending = orders.filter((o) => o.status === "Pending").length;
    const totalSpent = orders
      .filter((o) => o.status === "Delivered")
      .reduce((sum, o) => sum + parseFloat(o.total_cost ?? 0), 0);

    const el = (id, val) => {
      const e = qs(id);
      if (e) e.textContent = val;
    };
    el("stat-active-orders", active);
    el("stat-total-spent", `KES ${totalSpent.toLocaleString()}`);
    el("stat-delivered", delivered);
    el("stat-pending", pending);

    renderRecentOrders(orders.slice(0, 5));
  } catch {
    // silently fail — stats are non-critical
  }
}

function renderRecentOrders(orders) {
  const container = qs("recent-orders-list");
  if (!container) return;

  if (!orders.length) {
    container.innerHTML = `<p style="color:var(--color-text-muted);font-size:var(--text-sm)">No recent orders.</p>`;
    return;
  }

  container.innerHTML = orders
    .map(
      (o) => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:var(--space-3) 0;border-bottom:1px solid rgba(255,255,255,0.05)">
      <span style="font-size:var(--text-sm)">#${o.id} — ${o.material_type ?? "Material"}</span>
      <span class="status-chip status-${(o.status ?? "").toLowerCase().replace("_", "-")}">${o.status}</span>
    </div>
  `,
    )
    .join("");
}

// ─── Materials dropdown ───────────────────────────────────────────────────────

async function loadMaterials() {
  try {
    allMaterials = await apiFetch("/materials");
    const select = qs("material-select");
    if (!select) return;

    select.innerHTML = `<option value="" disabled selected>Select a material…</option>`;
    allMaterials.forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = `${m.type} — KES ${parseFloat(m.price_per_ton).toLocaleString()}/ton`;
      opt.dataset.price = m.price_per_ton;
      opt.dataset.type = m.type;
      opt.dataset.lat = m.quarry_lat ?? "";
      opt.dataset.lng = m.quarry_lng ?? "";
      opt.dataset.quarryName = m.quarry_name ?? `Quarry #${m.quarry_owner_id}`;
      select.appendChild(opt);
    });
  } catch {
    const select = qs("material-select");
    if (select)
      select.innerHTML = `<option value="" disabled selected>Failed to load materials</option>`;
  }
}

// ─── Order map ────────────────────────────────────────────────────────────────

function initOrderMap() {
  if (orderMap) return; // already initialised

  orderMap = initMap("order-map");

  // Click-to-pin delivery location
  orderMap.on("click", (e) => {
    const { lat, lng } = e.lngLat;
    const latInput = qs("delivery-lat");
    const lngInput = qs("delivery-lng");
    if (latInput) latInput.value = lat.toFixed(6);
    if (lngInput) lngInput.value = lng.toFixed(6);

    deliveryMarker = setDeliveryMarker(orderMap, lat, lng, deliveryMarker);
  });

  // Show quarry markers from materials data
  orderMap.on("load", () => {
    allMaterials.forEach((m) => {
      if (m.quarry_lat && m.quarry_lng) {
        addMarker(
          orderMap,
          parseFloat(m.quarry_lat),
          parseFloat(m.quarry_lng),
          "quarry",
        );
      }
    });
  });
}

// ─── Order form ───────────────────────────────────────────────────────────────

function wireOrderForm() {
  const form = qs("order-form");
  if (!form) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();

    const materialId = qs("material-select")?.value;
    const quantityTons = parseFloat(qs("quantity")?.value ?? 0);
    const deliveryLat = parseFloat(qs("delivery-lat")?.value ?? 0);
    const deliveryLng = parseFloat(qs("delivery-lng")?.value ?? 0);

    if (!materialId || !quantityTons || !deliveryLat || !deliveryLng) {
      showToast(
        "Please fill in all fields and pin a delivery location.",
        "error",
      );
      return;
    }

    const btn = qs("place-order-btn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Finding quarry…";
    }

    try {
      const order = await apiFetch("/orders", {
        method: "POST",
        body: JSON.stringify({
          material_id: parseInt(materialId, 10),
          quantity_tons: quantityTons,
          delivery_lat: deliveryLat,
          delivery_lng: deliveryLng,
        }),
      });

      pendingOrderId = order.id;
      renderOrderSummary(order);

      // Show confirm button, hide submit
      const confirmBtn = qs("confirm-order-btn");
      if (btn) btn.style.display = "none";
      if (confirmBtn) confirmBtn.style.display = "";
    } catch (err) {
      showToast(err.message ?? "Failed to place order.", "error");
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Find Quarry & Get Quote";
      }
    }
  });

  // Confirm order button
  const confirmBtn = qs("confirm-order-btn");
  if (confirmBtn) {
    confirmBtn.addEventListener("click", async () => {
      if (!pendingOrderId) return;
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Sending M-Pesa prompt…";

      try {
        await apiFetch(`/orders/${pendingOrderId}/confirm`, { method: "POST" });
        showToast(
          "M-Pesa prompt sent to your phone. Complete payment to dispatch.",
          "success",
        );

        // Reset form state
        const placeBtn = qs("place-order-btn");
        if (placeBtn) {
          placeBtn.style.display = "";
          placeBtn.disabled = false;
          placeBtn.textContent = "Find Quarry & Get Quote";
        }
        confirmBtn.style.display = "none";
        confirmBtn.disabled = false;
        confirmBtn.textContent = "Confirm & Pay via M-Pesa";
        setVisible(qs("order-summary"), false);
        pendingOrderId = null;

        // Refresh orders table
        loadOrdersTable();
        loadOverviewStats();
      } catch (err) {
        showToast(err.message ?? "Failed to confirm order.", "error");
        confirmBtn.disabled = false;
        confirmBtn.textContent = "Confirm & Pay via M-Pesa";
      }
    });
  }
}

function renderOrderSummary(order) {
  const summary = qs("order-summary");
  if (!summary) return;

  const materialOpt = document.querySelector(
    `#material-select option[value="${order.material_id}"]`,
  );
  const materialLabel = materialOpt?.textContent ?? order.material_type ?? "—";
  const quarryName =
    order.quarry_name ?? `Quarry #${order.quarry_owner_id}` ?? "—";

  const set = (id, val) => {
    const e = qs(id);
    if (e) e.textContent = val;
  };
  set("summary-material", materialLabel);
  set("summary-qty", `${order.quantity_tons} tons`);
  set("summary-quarry", quarryName);
  set("summary-total", `KES ${parseFloat(order.total_cost).toLocaleString()}`);

  setVisible(summary, true);
}

// ─── Orders table ─────────────────────────────────────────────────────────────

const STATUS_CHIP_CLASS = {
  Pending: "status-pending",
  Matched: "status-matched",
  Driver_Assigned: "status-driver-assigned",
  In_Transit: "status-in-transit",
  Delivered: "status-delivered",
  Disputed: "status-disputed",
  Cancelled: "status-cancelled",
};

async function loadOrdersTable() {
  const tbody = qs("orders-tbody");
  if (!tbody) return;

  try {
    const orders = await apiFetch("/orders");

    if (!orders.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--color-text-muted)">No orders yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = orders
      .map((o) => {
        const chipClass = STATUS_CHIP_CLASS[o.status] ?? "";
        const disputeBtn =
          o.status === "Delivered"
            ? `<button class="btn btn-sm" data-dispute="${o.id}" style="font-size:12px;padding:4px 10px">Dispute</button>`
            : "";
        const date = o.created_at
          ? new Date(o.created_at).toLocaleDateString()
          : "—";
        return `
          <tr data-order-id="${o.id}">
            <td>#${o.id}</td>
            <td>${o.material_type ?? "—"}</td>
            <td>${o.quantity_tons}</td>
            <td>KES ${parseFloat(o.total_cost).toLocaleString()}</td>
            <td><span class="status-chip ${chipClass}">${o.status}</span></td>
            <td>${date}</td>
            <td>${disputeBtn}</td>
          </tr>
        `;
      })
      .join("");

    // Wire dispute buttons
    tbody.querySelectorAll("[data-dispute]").forEach((btn) => {
      btn.addEventListener("click", () =>
        raiseDispute(parseInt(btn.dataset.dispute, 10)),
      );
    });
  } catch {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--color-text-muted)">Failed to load orders.</td></tr>`;
  }
}

async function raiseDispute(orderId) {
  if (!confirm("Are you sure you want to raise a dispute for this order?"))
    return;
  try {
    await apiFetch(`/orders/${orderId}/dispute`, { method: "POST" });
    showToast("Dispute raised. Admin has been notified.", "success");
    loadOrdersTable();
  } catch (err) {
    showToast(err.message ?? "Failed to raise dispute.", "error");
  }
}

// ─── Socket events ────────────────────────────────────────────────────────────

function wireSocketEvents() {
  // Order status change
  socketOn("order:status", ({ orderId, status }) => {
    // Update row in table
    const row = document.querySelector(`tr[data-order-id="${orderId}"]`);
    if (row) {
      const chip = row.querySelector(".status-chip");
      if (chip) {
        chip.textContent = status;
        chip.className = `status-chip ${STATUS_CHIP_CLASS[status] ?? ""}`;
      }
    }
    showToast(`Order #${orderId} status: ${status}`);

    // If In_Transit, ensure driver marker is ready
    if (status === "In_Transit") {
      showSection("new-order"); // bring map into view if needed
    }

    loadOverviewStats();
  });

  // Driver location relay
  socketOn("location:relay", ({ orderId, lat, lng }) => {
    if (!orderMap) return;
    if (driverMarker) {
      animateMarker(driverMarker, lat, lng);
    } else {
      driverMarker = addMarker(orderMap, lat, lng, "driver");
    }
  });

  // Low availability warning
  socketOn("availability:low", () => {
    setVisible(qs("availability-alert"), true);
  });

  // No drivers available
  socketOn("order:no_availability", () => {
    showToast("No drivers available. Please try again later.", "error");
  });

  // New notification badge increment
  socketOn("notification:new", () => {
    notifCount += 1;
    const badge = qs("notif-badge");
    if (badge) {
      badge.textContent = notifCount;
      badge.style.display = "";
    }
  });
}

// ─── Join active order rooms ──────────────────────────────────────────────────

async function joinActiveOrderRooms() {
  try {
    const orders = await apiFetch("/orders");
    const active = orders.filter((o) =>
      ["Pending", "Matched", "Driver_Assigned", "In_Transit"].includes(
        o.status,
      ),
    );
    active.forEach((o) => joinOrder(o.id));
  } catch {
    // non-critical
  }
}

// ─── Logout ───────────────────────────────────────────────────────────────────

function wireLogout() {
  const link = qs("logout-link");
  if (link) {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      logout();
    });
  }
}

// ─── Init ─────────────────────────────────────────────────────────────────────

async function init() {
  const user = await guardPage(["Contractor"]);
  renderUserInfo(user);

  wireSidebar();
  wireLogout();
  wireOrderForm();
  wireSocketEvents();

  await Promise.all([loadMaterials(), loadOverviewStats(), loadOrdersTable()]);
  await joinActiveOrderRooms();
}

init();

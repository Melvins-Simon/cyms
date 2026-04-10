/**
 * Admin dashboard — main JS module
 * Requirements: 2.4, 9.3, 10.1–10.4, 12.4
 */

import { apiFetch } from "../api.js";
import { guardPage, logout } from "../auth.js";
import { on as socketOn } from "../socket.js";

// ─── State ────────────────────────────────────────────────────────────────────

let notifCount = 0;
let disputeCount = 0;
let ledgerPage = 1;
const LEDGER_LIMIT = 20;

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

// ─── Sidebar navigation ───────────────────────────────────────────────────────

const SECTION_TITLES = {
  analytics: "Dashboard",
  ledger: "Payment Ledger",
  orders: "All Orders",
  users: "User Management",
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

  // Lazy-load section data on first visit
  if (sectionId === "ledger") loadLedger(ledgerPage);
  if (sectionId === "orders") loadOrders();
  if (sectionId === "users") loadUsers();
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
  if (nameEl) nameEl.textContent = user.name ?? "Admin";
  if (avatarEl) avatarEl.textContent = (user.name ?? "A")[0].toUpperCase();
}

// ─── Notification badges ──────────────────────────────────────────────────────

function bumpNotifBadge() {
  notifCount += 1;
  const badge = qs("notif-badge");
  if (badge) {
    badge.textContent = notifCount;
    badge.style.display = "";
  }
}

function bumpDisputesBadge() {
  disputeCount += 1;
  const badge = qs("disputes-badge");
  if (badge) {
    badge.textContent = disputeCount;
    badge.style.display = "";
  }
}

// ─── Analytics section ────────────────────────────────────────────────────────

async function loadAnalytics() {
  try {
    const data = await apiFetch("/admin/analytics");

    const set = (id, val) => {
      const el = qs(id);
      if (el) el.textContent = val;
    };

    set("stat-total-orders", data.totalOrders ?? 0);
    set(
      "stat-revenue",
      `KES ${parseFloat(data.revenue ?? 0).toLocaleString()}`,
    );
    set(
      "stat-commission",
      `KES ${parseFloat(data.commission ?? 0).toLocaleString()}`,
    );
    set("stat-active-users", data.activeUsers ?? 0);
  } catch {
    // silently fail — stats are non-critical
  }
}

// ─── Ledger section ───────────────────────────────────────────────────────────

async function loadLedger(page) {
  const tbody = qs("ledger-tbody");
  if (!tbody) return;

  try {
    const data = await apiFetch(
      `/admin/ledger?page=${page}&limit=${LEDGER_LIMIT}`,
    );
    const payments = Array.isArray(data) ? data : (data.payments ?? []);
    const total = data.total ?? payments.length;

    if (!payments.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--color-text-muted)">No payments found.</td></tr>`;
    } else {
      tbody.innerHTML = payments
        .map((p) => {
          const date = p.created_at
            ? new Date(p.created_at).toLocaleDateString()
            : "—";
          const statusClass =
            p.status === "Completed"
              ? "status-delivered"
              : p.status === "Failed"
                ? "status-cancelled"
                : "status-pending";
          return `
            <tr>
              <td>#${p.id}</td>
              <td>#${p.order_id}</td>
              <td>${p.type ?? "—"}</td>
              <td>${parseFloat(p.amount ?? 0).toLocaleString()}</td>
              <td><span class="status-chip ${statusClass}">${p.status}</span></td>
              <td>${p.mpesa_receipt ?? "—"}</td>
              <td>${date}</td>
            </tr>
          `;
        })
        .join("");
    }

    // Update pagination
    const totalPages = Math.max(1, Math.ceil(total / LEDGER_LIMIT));
    const pageInfo = qs("ledger-page-info");
    const prevBtn = qs("ledger-prev");
    const nextBtn = qs("ledger-next");

    if (pageInfo) pageInfo.textContent = `Page ${page} of ${totalPages}`;
    if (prevBtn) prevBtn.disabled = page <= 1;
    if (nextBtn) nextBtn.disabled = page >= totalPages;

    ledgerPage = page;
  } catch {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--color-text-muted)">Failed to load ledger.</td></tr>`;
  }
}

function wireLedgerPagination() {
  const prevBtn = qs("ledger-prev");
  const nextBtn = qs("ledger-next");

  if (prevBtn) {
    prevBtn.addEventListener("click", () => {
      if (ledgerPage > 1) loadLedger(ledgerPage - 1);
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener("click", () => {
      loadLedger(ledgerPage + 1);
    });
  }
}

// ─── Orders section ───────────────────────────────────────────────────────────

const STATUS_CHIP_CLASS = {
  Pending: "status-pending",
  Matched: "status-matched",
  Driver_Assigned: "status-driver-assigned",
  In_Transit: "status-in-transit",
  Delivered: "status-delivered",
  Disputed: "status-disputed",
  Cancelled: "status-cancelled",
};

async function loadOrders() {
  const tbody = qs("orders-tbody");
  if (!tbody) return;

  try {
    const orders = await apiFetch("/orders");

    if (!orders.length) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--color-text-muted)">No orders found.</td></tr>`;
      return;
    }

    tbody.innerHTML = orders
      .map((o) => {
        const chipClass = STATUS_CHIP_CLASS[o.status] ?? "";
        const date = o.created_at
          ? new Date(o.created_at).toLocaleDateString()
          : "—";
        const disburseBtn =
          o.status === "Disputed"
            ? `<button class="btn btn-sm" data-disburse="${o.id}" style="font-size:12px;padding:4px 10px;background:var(--color-primary)">Disburse</button>`
            : "";
        return `
          <tr>
            <td>#${o.id}</td>
            <td>${o.contractor_name ?? `#${o.contractor_id}`}</td>
            <td>${o.material_type ?? "—"}</td>
            <td>${o.quantity_tons}</td>
            <td>${parseFloat(o.total_cost ?? 0).toLocaleString()}</td>
            <td><span class="status-chip ${chipClass}">${o.status}</span></td>
            <td>${date}</td>
            <td>${disburseBtn}</td>
          </tr>
        `;
      })
      .join("");

    // Wire disburse buttons
    tbody.querySelectorAll("[data-disburse]").forEach((btn) => {
      btn.addEventListener("click", () =>
        disburseOrder(parseInt(btn.dataset.disburse, 10)),
      );
    });
  } catch {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--color-text-muted)">Failed to load orders.</td></tr>`;
  }
}

async function disburseOrder(orderId) {
  if (!confirm(`Disburse funds for order #${orderId}?`)) return;

  try {
    await apiFetch(`/admin/orders/${orderId}/disburse`, { method: "POST" });
    showToast(`Disbursement initiated for order #${orderId}.`, "success");
    loadOrders();
  } catch (err) {
    showToast(err.message ?? "Failed to disburse order.", "error");
  }
}

// ─── Users section ────────────────────────────────────────────────────────────

async function loadUsers() {
  const tbody = qs("users-tbody");
  if (!tbody) return;

  try {
    const users = await apiFetch("/admin/users");

    if (!users.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--color-text-muted)">No users found.</td></tr>`;
      return;
    }

    tbody.innerHTML = users
      .map((u) => {
        const statusLabel = u.is_active ? "Active" : "Inactive";
        const statusClass = u.is_active
          ? "status-delivered"
          : "status-cancelled";
        const btnClass = u.is_active ? "deactivate" : "activate";
        const btnLabel = u.is_active ? "Deactivate" : "Activate";
        return `
          <tr>
            <td>${u.name}</td>
            <td>${u.email}</td>
            <td>${u.phone}</td>
            <td>${u.role}</td>
            <td><span class="status-chip ${statusClass}">${statusLabel}</span></td>
            <td>
              <button class="status-toggle-btn ${btnClass}" data-user-id="${u.id}" data-active="${u.is_active}">
                ${btnLabel}
              </button>
            </td>
          </tr>
        `;
      })
      .join("");

    // Wire toggle buttons
    tbody.querySelectorAll("[data-user-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const userId = parseInt(btn.dataset.userId, 10);
        const currentlyActive = btn.dataset.active === "true";
        toggleUserStatus(userId, !currentlyActive);
      });
    });
  } catch {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--color-text-muted)">Failed to load users.</td></tr>`;
  }
}

async function toggleUserStatus(userId, isActive) {
  try {
    await apiFetch(`/admin/users/${userId}/status`, {
      method: "PUT",
      body: JSON.stringify({ is_active: isActive }),
    });
    showToast(`User ${isActive ? "activated" : "deactivated"}.`, "success");
    loadUsers();
  } catch (err) {
    showToast(err.message ?? "Failed to update user status.", "error");
  }
}

// ─── Socket events ────────────────────────────────────────────────────────────

function wireSocketEvents() {
  // Dispute raised — show alert, bump badges
  socketOn("dispute:raised", () => {
    const alert = qs("dispute-alert");
    if (alert) alert.classList.add("visible");
    bumpDisputesBadge();
    bumpNotifBadge();
  });

  // General notification — bump notif badge
  socketOn("notification:new", () => {
    bumpNotifBadge();
  });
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
  const user = await guardPage(["Admin"]);
  renderUserInfo(user);

  wireSidebar();
  wireLogout();
  wireLedgerPagination();
  wireSocketEvents();

  // Load analytics on startup (default section)
  await loadAnalytics();
}

init();

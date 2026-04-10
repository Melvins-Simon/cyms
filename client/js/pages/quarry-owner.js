/**
 * Quarry Owner dashboard — main JS module
 * Requirements: 2.2, 3.1–3.6, 12.4
 */

import { apiFetch } from "../api.js";
import { guardPage, logout } from "../auth.js";
import { on as socketOn } from "../socket.js";

// ─── State ────────────────────────────────────────────────────────────────────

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

// ─── Sidebar navigation ───────────────────────────────────────────────────────

const SECTION_TITLES = {
  inventory: "Inventory",
  orders: "Incoming Orders",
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
  if (nameEl) nameEl.textContent = user.name ?? "Quarry Owner";
  if (avatarEl) avatarEl.textContent = (user.name ?? "Q")[0].toUpperCase();
}

// ─── Notification badge ───────────────────────────────────────────────────────

function bumpNotifBadge() {
  notifCount += 1;
  const badge = qs("notif-badge");
  if (badge) {
    badge.textContent = notifCount;
    badge.style.display = "";
  }
}

// ─── Inventory table ──────────────────────────────────────────────────────────

async function loadInventory() {
  const tbody = qs("inventory-tbody");
  if (!tbody) return;

  try {
    const materials = await apiFetch("/materials");

    if (!materials.length) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--color-text-muted)">No materials listed yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = materials.map((m) => renderMaterialRow(m)).join("");

    // Wire action buttons
    tbody.querySelectorAll("[data-edit]").forEach((btn) => {
      btn.addEventListener("click", () =>
        startInlineEdit(parseInt(btn.dataset.edit, 10)),
      );
    });

    tbody.querySelectorAll("[data-deactivate]").forEach((btn) => {
      btn.addEventListener("click", () =>
        deactivateMaterial(parseInt(btn.dataset.deactivate, 10)),
      );
    });
  } catch {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--color-text-muted)">Failed to load inventory.</td></tr>`;
  }
}

function renderMaterialRow(m) {
  const statusClass = m.is_active ? "status-delivered" : "status-cancelled";
  const statusLabel = m.is_active ? "Active" : "Inactive";
  const deactivateLabel = m.is_active ? "Deactivate" : "Activate";

  return `
    <tr data-material-id="${m.id}">
      <td>${capitalize(m.type)}</td>
      <td>${parseFloat(m.price_per_ton).toLocaleString()}</td>
      <td>${parseFloat(m.available_qty).toLocaleString()}</td>
      <td><span class="status-chip ${statusClass}">${statusLabel}</span></td>
      <td>
        <button class="inline-edit" data-edit="${m.id}">Edit</button>
        <button class="inline-edit" data-deactivate="${m.id}" style="color:var(--color-error)">${deactivateLabel}</button>
      </td>
    </tr>
  `;
}

function capitalize(str) {
  if (!str) return "";
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function startInlineEdit(materialId) {
  const row = document.querySelector(`tr[data-material-id="${materialId}"]`);
  if (!row) return;

  const cells = row.querySelectorAll("td");
  const currentPrice = cells[1].textContent.replace(/,/g, "");
  const currentQty = cells[2].textContent.replace(/,/g, "");

  // Replace price and qty cells with inputs
  cells[1].innerHTML = `<input type="number" class="form-input" style="width:100px;padding:4px 8px" value="${currentPrice}" min="0.01" step="0.01" id="edit-price-${materialId}">`;
  cells[2].innerHTML = `<input type="number" class="form-input" style="width:100px;padding:4px 8px" value="${currentQty}" min="0" step="0.1" id="edit-qty-${materialId}">`;

  // Replace actions cell
  cells[4].innerHTML = `
    <button class="btn btn-primary" style="font-size:12px;padding:4px 12px" data-save="${materialId}">Save</button>
    <button class="inline-edit" data-cancel="${materialId}">Cancel</button>
  `;

  cells[4]
    .querySelector("[data-save]")
    .addEventListener("click", () => saveInlineEdit(materialId));
  cells[4]
    .querySelector("[data-cancel]")
    .addEventListener("click", () => loadInventory());
}

async function saveInlineEdit(materialId) {
  const priceInput = qs(`edit-price-${materialId}`);
  const qtyInput = qs(`edit-qty-${materialId}`);

  const price_per_ton = parseFloat(priceInput?.value ?? 0);
  const available_qty = parseFloat(qtyInput?.value ?? 0);

  if (!price_per_ton || price_per_ton <= 0) {
    showToast("Price must be greater than 0.", "error");
    return;
  }

  try {
    await apiFetch(`/materials/${materialId}`, {
      method: "PUT",
      body: JSON.stringify({ price_per_ton, available_qty }),
    });
    showToast("Material updated.", "success");
    loadInventory();
  } catch (err) {
    showToast(err.message ?? "Failed to update material.", "error");
  }
}

async function deactivateMaterial(materialId) {
  if (!confirm("Are you sure you want to deactivate this material?")) return;

  try {
    await apiFetch(`/materials/${materialId}`, { method: "DELETE" });
    showToast("Material deactivated.", "success");
    loadInventory();
  } catch (err) {
    showToast(err.message ?? "Failed to deactivate material.", "error");
  }
}

// ─── Add Material modal ───────────────────────────────────────────────────────

function wireAddMaterialModal() {
  const modal = qs("add-material-modal");
  const openBtn = qs("add-material-btn");
  const closeBtn = qs("close-add-material");
  const cancelBtn = qs("cancel-add-material");
  const saveBtn = qs("save-material-btn");
  const form = qs("add-material-form");

  function openModal() {
    if (modal) modal.classList.add("open");
    if (form) form.reset();
  }

  function closeModal() {
    if (modal) modal.classList.remove("open");
  }

  if (openBtn) openBtn.addEventListener("click", openModal);
  if (closeBtn) closeBtn.addEventListener("click", closeModal);
  if (cancelBtn) cancelBtn.addEventListener("click", closeModal);

  // Close on overlay click
  if (modal) {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeModal();
    });
  }

  if (saveBtn) {
    saveBtn.addEventListener("click", async () => {
      const type = qs("material-name")?.value;
      const price_per_ton = parseFloat(qs("price-per-ton")?.value ?? 0);
      const available_qty = parseFloat(qs("available-qty")?.value ?? 0);

      if (!type) {
        showToast("Please select a material type.", "error");
        return;
      }
      if (!price_per_ton || price_per_ton <= 0) {
        showToast("Price must be greater than 0.", "error");
        return;
      }
      if (!available_qty || available_qty <= 0) {
        showToast("Quantity must be greater than 0.", "error");
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";

      try {
        await apiFetch("/materials", {
          method: "POST",
          body: JSON.stringify({ type, price_per_ton, available_qty }),
        });
        showToast("Material added successfully.", "success");
        closeModal();
        loadInventory();
      } catch (err) {
        showToast(err.message ?? "Failed to add material.", "error");
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = "Add Material";
      }
    });
  }
}

// ─── Orders section ───────────────────────────────────────────────────────────

async function loadOrders() {
  const container = qs("orders-list");
  if (!container) return;

  try {
    const orders = await apiFetch("/orders");

    if (!orders.length) {
      container.innerHTML = `<p style="color:var(--color-text-muted);font-size:var(--text-sm)">No orders yet.</p>`;
      return;
    }

    container.innerHTML = orders
      .map(
        (o) => `
        <div class="order-notification">
          <div class="order-info">
            <strong>#${o.id}</strong> — ${capitalize(o.material_type ?? o.type ?? "Material")}
            <div class="order-meta">${o.quantity_tons} tons · ${o.status}</div>
          </div>
          <span class="status-chip status-${(o.status ?? "").toLowerCase().replace(/_/g, "-")}">${o.status}</span>
        </div>
      `,
      )
      .join("");
  } catch {
    container.innerHTML = `<p style="color:var(--color-text-muted);font-size:var(--text-sm)">Failed to load orders.</p>`;
  }
}

// ─── Socket events ────────────────────────────────────────────────────────────

function wireSocketEvents() {
  // New notification — show toast and bump badge
  socketOn("notification:new", ({ message } = {}) => {
    showToast(message ?? "New notification", "info");
    bumpNotifBadge();
  });

  // Order status change — reload orders list
  socketOn("order:status", () => {
    loadOrders();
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
  const user = await guardPage(["Quarry_Owner"]);
  renderUserInfo(user);

  wireSidebar();
  wireLogout();
  wireAddMaterialModal();
  wireSocketEvents();

  await Promise.all([loadInventory(), loadOrders()]);
}

init();

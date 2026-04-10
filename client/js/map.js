// client/js/map.js
// Mapbox GL JS helper module
// mapboxgl CDN must be loaded before this module

/**
 * Get the Mapbox token — from meta tag first, then from /api/config.
 */
async function getToken() {
  const meta = document.querySelector('meta[name="mapbox-token"]')?.content;
  if (meta) return meta;
  try {
    const res = await fetch("/api/config");
    const data = await res.json();
    return data.mapboxToken || "";
  } catch {
    return "";
  }
}

/**
 * Initialise a Mapbox GL JS map.
 */
export async function initMap(
  containerId,
  center = [36.8219, -1.2921],
  zoom = 11,
) {
  mapboxgl.accessToken = await getToken();
  const map = new mapboxgl.Map({
    container: containerId,
    style: "mapbox://styles/mapbox/dark-v11",
    center,
    zoom,
  });
  map.addControl(new mapboxgl.NavigationControl(), "top-right");
  return map;
}

/**
 * Add a marker to the map.
 * @param {mapboxgl.Map} map
 * @param {number} lat
 * @param {number} lng
 * @param {'quarry'|'driver'|'delivery'|'default'} type
 * @returns {mapboxgl.Marker}
 */
export function addMarker(map, lat, lng, type = "default") {
  const colorMap = {
    quarry: "#FF6B35",
    driver: "#22C55E",
    delivery: "#3B82F6",
    default: "#FF6B35",
  };

  const el = document.createElement("div");
  el.style.cssText = `
    width: 32px; height: 32px;
    border-radius: 50%;
    background: ${colorMap[type] ?? colorMap.default};
    border: 3px solid rgba(255,255,255,0.8);
    box-shadow: 0 2px 8px rgba(0,0,0,0.4);
    cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    font-size: 14px;
  `;
  el.textContent =
    type === "quarry"
      ? "⛏"
      : type === "driver"
        ? "🚛"
        : type === "delivery"
          ? "📍"
          : "●";

  const marker = new mapboxgl.Marker({ element: el })
    .setLngLat([lng, lat])
    .addTo(map);

  return marker;
}

/**
 * Smoothly animate a marker to a new position.
 * @param {mapboxgl.Marker} marker
 * @param {number} lat
 * @param {number} lng
 */
export function animateMarker(marker, lat, lng) {
  marker.setLngLat([lng, lat]);
}

/**
 * Set or update the delivery destination marker.
 * Returns the marker so it can be updated later.
 * @param {mapboxgl.Map} map
 * @param {number} lat
 * @param {number} lng
 * @param {mapboxgl.Marker|null} existing  existing marker to update, or null to create
 * @returns {mapboxgl.Marker}
 */
export function setDeliveryMarker(map, lat, lng, existing = null) {
  if (existing) {
    existing.setLngLat([lng, lat]);
    return existing;
  }
  return addMarker(map, lat, lng, "delivery");
}

/**
 * Fly the map camera to a given position.
 * @param {mapboxgl.Map} map
 * @param {number} lat
 * @param {number} lng
 * @param {number} zoom
 */
export function flyTo(map, lat, lng, zoom = 14) {
  map.flyTo({ center: [lng, lat], zoom, speed: 1.2 });
}

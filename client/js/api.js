/**
 * CYMS API wrapper module
 * Wraps fetch with auth cookie handling, error normalisation, and 401 redirects.
 */

const AUTH_PAGES = [
  "/index.html",
  "/login.html",
  "/register.html",
  "/verify-otp.html",
  "/",
];

/**
 * Typed API error carrying HTTP status, server error code, and message.
 */
export class ApiError extends Error {
  /**
   * @param {number} status  HTTP status code
   * @param {string} message Human-readable error message
   * @param {string} [code]  Machine-readable error code from server
   */
  constructor(status, message, code) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code ?? null;
  }
}

/**
 * Fetch wrapper that:
 *  - Prepends /api to path
 *  - Sends credentials (HttpOnly cookie)
 *  - Sets Content-Type: application/json when a body is present
 *  - Redirects to /index.html on 401 (unless already on an auth page)
 *  - Throws ApiError on non-2xx responses
 *  - Returns parsed JSON on success
 *
 * @param {string} path     API path (e.g. '/auth/login')
 * @param {RequestInit} [options={}]  fetch options
 * @returns {Promise<any>}
 */
export async function apiFetch(path, options = {}) {
  const url = `/api${path}`;

  const headers = { ...(options.headers ?? {}) };

  if (options.body !== undefined && options.body !== null) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: "include",
  });

  if (response.status === 401) {
    const currentPath = window.location.pathname;
    const isAuthPage = AUTH_PAGES.some(
      (p) => currentPath === p || currentPath.endsWith(p),
    );
    if (!isAuthPage) {
      window.location.href = "/login.html";
      // Return a never-resolving promise so callers don't continue after redirect
      return new Promise(() => {});
    }
    // On auth pages let the error propagate normally
  }

  if (!response.ok) {
    let errorBody = { error: response.statusText, code: null };
    try {
      errorBody = await response.json();
    } catch {
      // ignore parse failure — use defaults above
    }
    throw new ApiError(
      response.status,
      errorBody.error ?? errorBody.message ?? response.statusText,
      errorBody.code ?? null,
    );
  }

  // 204 No Content — nothing to parse
  if (response.status === 204) return null;

  return response.json();
}

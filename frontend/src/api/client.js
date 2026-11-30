/**
 * client.js
 * Shared fetch wrapper for all Spring Boot backend API calls.
 *
 * - Automatically prefixes BACKEND_URL
 * - Configurable timeout per request (default 10s)
 * - Parses JSON responses
 * - Throws structured ApiError objects: { status, message, body }
 */

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8080';
const DEFAULT_TIMEOUT_MS = 10000;

export class ApiError extends Error {
  constructor(status, message, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/**
 * Core fetch wrapper.
 * @param {string} path   - Path relative to BACKEND_URL (e.g. '/api/apis')
 * @param {object} options - fetch options plus optional timeoutMs (ms)
 * @returns {Promise<any>} Parsed JSON response body
 * @throws {ApiError}
 */
export async function apiFetch(path, options = {}) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, headers: customHeaders, ...fetchOptions } = options;
  const effectiveTimeoutMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), effectiveTimeoutMs);

  const url = `${BACKEND_URL}${path}`;
  const headers = { 'Content-Type': 'application/json', ...customHeaders };

  try {
    const res = await fetch(url, {
      ...fetchOptions,
      headers,
      signal: controller.signal,
    });
    clearTimeout(timeout);

    let body = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      body = await res.json();
    } else {
      const text = await res.text();
      if (text) body = text;
    }

    if (!res.ok) {
      const msg =
        (body && (body.message || body.error || JSON.stringify(body))) ||
        `HTTP ${res.status}`;
      throw new ApiError(res.status, msg, body);
    }

    return body;
  } catch (err) {
    clearTimeout(timeout);
    if (err instanceof ApiError) throw err;
    if (err.name === 'AbortError') {
      throw new ApiError(0, `Request timed out (${Math.round(effectiveTimeoutMs / 1000)}s)`, null);
    }
    throw new ApiError(0, err.message || 'Network error', null);
  }
}

export { BACKEND_URL };

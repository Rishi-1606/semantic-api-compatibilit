import { describe, it, expect, vi, afterEach } from 'vitest';
import { apiFetch } from '../api/client.js';

describe('apiFetch timeout handling', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('forwards fetch options without leaking timeoutMs', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ status: 'OK' }),
    });

    const data = await apiFetch('/api/health', { method: 'POST', timeoutMs: 90000 });
    expect(data).toEqual({ status: 'OK' });

    const [, init] = globalThis.fetch.mock.calls[0];
    expect(init.method).toBe('POST');
    expect('timeoutMs' in init).toBe(false);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('aborts after configured timeoutMs and reports dynamic timeout message', async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn((_, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        reject(err);
      });
    }));

    const reqPromise = apiFetch('/api/compatibility/analyze', { method: 'POST', timeoutMs: 90000 });
    const assertion = expect(reqPromise).rejects.toThrow('Request timed out (90s)');
    await vi.advanceTimersByTimeAsync(90000);
    await assertion;
  });
});

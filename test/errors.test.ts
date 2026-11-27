import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AuthenticationError,
  BadRequestError,
  ConflictError,
  ConnectionError,
  InternalServerError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
  SendURL,
  SendURLError,
  ServiceUnavailableError,
  TimeoutError,
  UnprocessableEntityError,
} from "../src/index.js";
import { parseRetryAfter, retryDelayMs } from "../src/core.js";
import { API_KEY, BASE, client, drive, json, mockFetch, until, withFakeTimers } from "./helpers.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("error classes", () => {
  const cases: [number, string, typeof SendURLError][] = [
    [400, "validation_error", BadRequestError],
    [401, "invalid_api_key", AuthenticationError],
    [403, "plan_upgrade_required", PermissionDeniedError],
    [404, "link_not_found", NotFoundError],
    [409, "slug_taken", ConflictError],
    [422, "unsafe_destination", UnprocessableEntityError],
    [429, "rate_limited", RateLimitError],
    [500, "internal_error", InternalServerError],
    [502, "bad_gateway", InternalServerError],
    [503, "analytics_unavailable", ServiceUnavailableError],
  ];

  for (const [status, code, ErrorClass] of cases) {
    it(`${status} → ${ErrorClass.name}`, async () => {
      const m = mockFetch(json({ error: code, message: `Message ${status}` }, status));
      const err = await client(m.fetch).links.get("x").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ErrorClass);
      expect(err).toBeInstanceOf(SendURLError);
      expect(err).toMatchObject({ status, code, message: `Message ${status}`, name: ErrorClass.name });
    });
  }

  it("ServiceUnavailableError is also an InternalServerError", async () => {
    const m = mockFetch(json({ error: "service_unavailable", message: "x" }, 503));
    await expect(client(m.fetch).account.get()).rejects.toBeInstanceOf(InternalServerError);
  });

  it("an unmapped 4xx is a plain SendURLError", async () => {
    const m = mockFetch(json({ error: "payload_too_large", message: "Too big" }, 413));
    const err = (await client(m.fetch).links.create({ destinationUrl: "https://x.test" }).catch((e: unknown) => e)) as SendURLError;
    expect(err.constructor).toBe(SendURLError);
    expect(err.status).toBe(413);
  });

  it("keeps issues and the extra body fields", async () => {
    const issues = [{ code: "custom", path: ["expiresAt"], message: "Expiry must be in the future" }];
    const m = mockFetch(json({ error: "validation_error", message: "Expiry must be in the future", issues }, 400));
    const err = (await client(m.fetch).links.create({ destinationUrl: "https://x.test" }).catch((e: unknown) => e)) as BadRequestError;
    expect(err.issues).toEqual(issues);

    const m2 = mockFetch(json({ error: "plan_upgrade_required", message: "Pro", feature: "edit_destination", requiredPlan: "pro" }, 403));
    const err2 = (await client(m2.fetch).links.update("x", { destinationUrl: "https://y.test" }).catch((e: unknown) => e)) as SendURLError;
    expect(err2.body).toMatchObject({ feature: "edit_destination", requiredPlan: "pro" });

    const m3 = mockFetch(json({ error: "link_limit_reached", message: "Limit", limit: 25, current: 25 }, 403));
    const err3 = (await client(m3.fetch).links.create({ destinationUrl: "https://x.test" }).catch((e: unknown) => e)) as SendURLError;
    expect(err3.body).toMatchObject({ limit: 25, current: 25 });
  });

  it("a non-JSON error body still gives a sensible error", async () => {
    const m = mockFetch(new Response("<html><body>Bad gateway</body></html>", { status: 502, statusText: "Bad Gateway", headers: { "content-type": "text/html" } }));
    const err = (await client(m.fetch).account.get().catch((e: unknown) => e)) as SendURLError;
    expect(err).toBeInstanceOf(InternalServerError);
    expect(err.status).toBe(502);
    expect(err.code).toBe("unknown_error");
    expect(err.message).toBe("HTTP 502 Bad Gateway");
    expect(err.body).toContain("Bad gateway");
  });

  it("an empty error body still gives a sensible error", async () => {
    const m = mockFetch(new Response(null, { status: 404 }));
    const err = (await client(m.fetch).account.get().catch((e: unknown) => e)) as SendURLError;
    expect(err).toBeInstanceOf(NotFoundError);
    expect(err.message).toBe("HTTP 404");
  });

  it("a 2xx body that isn't JSON is an invalid_response error", async () => {
    const m = mockFetch(new Response("nope", { status: 200 }));
    await expect(client(m.fetch).account.get()).rejects.toMatchObject({ code: "invalid_response", status: 200 });
  });

  it("network failure is a ConnectionError", async () => {
    const m = mockFetch(new TypeError("fetch failed"));
    const err = (await client(m.fetch).account.get().catch((e: unknown) => e)) as ConnectionError;
    expect(err).toBeInstanceOf(ConnectionError);
    expect(err.code).toBe("connection_error");
    expect(err.status).toBeUndefined();
  });

  it("reads retryAfter from Retry-After, else from retryAfterSeconds", async () => {
    const m = mockFetch(json({ error: "analytics_unavailable", message: "busy", retryAfterSeconds: 9 }, 503, { "retry-after": "2" }));
    await expect(client(m.fetch).analytics.overview({ from: "2026-11-01", to: "2026-11-01" })).rejects.toMatchObject({ retryAfter: 2 });
    const m2 = mockFetch(json({ error: "domains_unavailable", message: "off", retryAfterSeconds: 30 }, 503));
    await expect(client(m2.fetch).domains.list().toArray()).rejects.toMatchObject({ retryAfter: 30 });
  });
});

describe("retries", () => {
  it("retries a GET on 503, honouring Retry-After", () =>
    withFakeTimers(async (delays) => {
      const m = mockFetch(json({ error: "analytics_unavailable", message: "busy" }, 503, { "retry-after": "2" }), json({ kpis: { clicks: 5 } }));
      const p = client(m.fetch, { maxRetries: 2, timeoutMs: 0 }).analytics.overview({ from: "2026-11-01", to: "2026-11-01" });
      // The 503 was read and the 2 s wait scheduled; no fake time has passed yet.
      await until(() => delays().includes(2000), "the Retry-After wait");
      expect(m.calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1999);
      expect(m.calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(drive(p)).resolves.toMatchObject({ kpis: { clicks: 5 } });
      expect(m.calls).toHaveLength(2);
    }));

  it("retries a GET on network errors, 429, 502 and 504, up to maxRetries", () =>
    withFakeTimers(async (delays) => {
      const m = mockFetch(new TypeError("fetch failed"), json({ error: "rate_limited", message: "slow" }, 429, { "retry-after": "0" }), json({}, 502), json({}, 504));
      const err = await drive(client(m.fetch, { maxRetries: 3, timeoutMs: 0 }).account.get()).catch((e: unknown) => e);
      // 4 attempts: the 4th answer (504) is thrown after the last retry.
      expect(m.calls).toHaveLength(4);
      expect(err).toMatchObject({ status: 504 });
      // Waits: backoff after the network error (attempt 0), Retry-After 0 after the 429, backoff after the 502 (attempt 2).
      const [w0, w1, w2] = delays();
      expect(w0).toBeGreaterThanOrEqual(375);
      expect(w0).toBeLessThanOrEqual(500);
      expect(w1).toBe(0);
      expect(w2).toBeGreaterThanOrEqual(1500);
      expect(w2).toBeLessThanOrEqual(2000);
    }));

  it("gives up after maxRetries and throws the last error", async () => {
    const m = mockFetch(json({ error: "service_unavailable", message: "down" }, 503, { "retry-after": "0" }));
    await expect(client(m.fetch, { maxRetries: 2 }).account.get()).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(m.calls).toHaveLength(3);
  });

  it("never retries a POST, PATCH or DELETE", async () => {
    const m = mockFetch(json({ error: "service_unavailable", message: "down" }, 503, { "retry-after": "0" }));
    const c = client(m.fetch, { maxRetries: 5 });
    await expect(c.links.create({ destinationUrl: "https://x.test" })).rejects.toBeInstanceOf(ServiceUnavailableError);
    await expect(c.links.update("x", { title: "t" })).rejects.toBeInstanceOf(ServiceUnavailableError);
    await expect(c.links.delete("x")).rejects.toBeInstanceOf(ServiceUnavailableError);
    await expect(c.folders.create({ name: "n" })).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(m.calls).toHaveLength(4);
  });

  it("never retries a POST on a network error", async () => {
    const m = mockFetch(new TypeError("fetch failed"));
    await expect(client(m.fetch, { maxRetries: 5 }).links.create({ destinationUrl: "https://x.test" })).rejects.toBeInstanceOf(ConnectionError);
    expect(m.calls).toHaveLength(1);
  });

  it("does not retry 500 or 4xx", async () => {
    const m = mockFetch(json({ error: "internal_error", message: "x" }, 500));
    await expect(client(m.fetch, { maxRetries: 3 }).account.get()).rejects.toBeInstanceOf(InternalServerError);
    expect(m.calls).toHaveLength(1);
    const m2 = mockFetch(json({ error: "link_not_found", message: "x" }, 404));
    await expect(client(m2.fetch, { maxRetries: 3 }).links.get("x")).rejects.toBeInstanceOf(NotFoundError);
    expect(m2.calls).toHaveLength(1);
  });

  it("backoff grows and Retry-After is capped", () => {
    expect(retryDelayMs(0, 2)).toBe(2000);
    expect(retryDelayMs(0, 3600)).toBe(60_000);
    const d0 = retryDelayMs(0);
    const d3 = retryDelayMs(3);
    expect(d0).toBeGreaterThanOrEqual(375);
    expect(d0).toBeLessThanOrEqual(500);
    expect(d3).toBeGreaterThanOrEqual(3000);
    expect(d3).toBeLessThanOrEqual(4000);
    expect(retryDelayMs(20)).toBeLessThanOrEqual(8000);
  });

  it("parses Retry-After seconds and dates", () => {
    expect(parseRetryAfter("5")).toBe(5);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("soon")).toBeUndefined();
    const now = Date.parse("2026-11-27T10:00:00Z");
    expect(parseRetryAfter("Fri, 27 Nov 2026 10:00:07 GMT", now)).toBe(7);
  });
});

describe("timeouts and aborts", () => {
  const hang = (_input: string, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    });

  it("times out with a TimeoutError", async () => {
    const c = new SendURL({ apiKey: API_KEY, baseUrl: BASE, fetch: hang, timeoutMs: 20, maxRetries: 0 });
    const err = (await c.account.get().catch((e: unknown) => e)) as TimeoutError;
    expect(err).toBeInstanceOf(TimeoutError);
    expect(err.code).toBe("timeout");
    expect(err.message).toContain("20 ms");
  });

  it("retries a timed-out GET, not a timed-out POST", () =>
    withFakeTimers(async () => {
    let n = 0;
    const counting = (input: string, init?: RequestInit) => {
      n++;
      return hang(input, init);
    };
    const c = new SendURL({ apiKey: API_KEY, baseUrl: BASE, fetch: counting, timeoutMs: 10, maxRetries: 1 });
    await expect(drive(c.account.get())).rejects.toBeInstanceOf(TimeoutError);
    expect(n).toBe(2);
    n = 0;
    await expect(drive(c.links.create({ destinationUrl: "https://x.test" }))).rejects.toBeInstanceOf(TimeoutError);
    expect(n).toBe(1);
    }));

  it("a per-call timeout overrides the client's", async () => {
    const c = new SendURL({ apiKey: API_KEY, baseUrl: BASE, fetch: hang, timeoutMs: 60_000, maxRetries: 0 });
    await expect(c.account.get({ timeoutMs: 10 })).rejects.toBeInstanceOf(TimeoutError);
  });

  it("timeoutMs: 0 turns the timeout off", async () => {
    const slow = async () => {
      await new Promise((r) => setTimeout(r, 30));
      return new Response(JSON.stringify({ via: "key" }), { status: 200 });
    };
    const c = new SendURL({ apiKey: API_KEY, baseUrl: BASE, fetch: slow, timeoutMs: 0, maxRetries: 0 });
    await expect(c.account.get()).resolves.toMatchObject({ via: "key" });
  });

  it("a caller's abort rejects without retrying", async () => {
    let n = 0;
    const counting = (input: string, init?: RequestInit) => {
      n++;
      return hang(input, init);
    };
    const c = new SendURL({ apiKey: API_KEY, baseUrl: BASE, fetch: counting, maxRetries: 3 });
    const controller = new AbortController();
    const p = c.account.get({ signal: controller.signal });
    controller.abort();
    const err = await p.catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(SendURLError);
    expect((err as Error).name).toBe("AbortError");
    expect(n).toBe(1);
  });
});

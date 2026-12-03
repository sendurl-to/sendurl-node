import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectionError, SendURL, SendURLError, TimeoutError } from "../src/index.js";
import { API_KEY, BASE, client, drive, json, mockFetch, withFakeTimers } from "./helpers.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** A CSV body that sends one chunk, then stalls until cancelled. */
function stallingBody(onCancel: () => void): ReadableStream<Uint8Array> {
  let sent = false;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!sent) {
        sent = true;
        controller.enqueue(new TextEncoder().encode('"id"\r\n'));
        return;
      }
      return new Promise<void>(() => undefined);
    },
    cancel() {
      onCancel();
    },
  });
}

describe("export stream: abort and idle timeout (M1)", () => {
  it("aborting the caller's signal mid-stream errors the stream and cancels the body", async () => {
    let cancelled = false;
    const m = mockFetch(() => new Response(stallingBody(() => (cancelled = true)), { status: 200 }));
    const controller = new AbortController();
    const stream = await client(m.fetch, { timeoutMs: 60_000 }).links.export({}, { signal: controller.signal });
    const reader = stream.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe('"id"\r\n');
    const pending = reader.read();
    controller.abort(new Error("stop"));
    await expect(pending).rejects.toThrow("stop");
    expect(cancelled).toBe(true);
  });

  it("a stalled download errors with a TimeoutError after timeoutMs of no data", async () => {
    let cancelled = false;
    const m = mockFetch(() => new Response(stallingBody(() => (cancelled = true)), { status: 200 }));
    const stream = await client(m.fetch, { timeoutMs: 30 }).links.export();
    const reader = stream.getReader();
    await reader.read();
    const err = await reader.read().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TimeoutError);
    expect((err as TimeoutError).message).toContain("30 ms");
    expect(cancelled).toBe(true);
  });

  it("a download that keeps moving is not cut off by timeoutMs", async () => {
    let n = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise((r) => setTimeout(r, 15));
        if (n++ < 5) controller.enqueue(new TextEncoder().encode("x"));
        else controller.close();
      },
    });
    const m = mockFetch(() => new Response(body, { status: 200 }));
    const stream = await client(m.fetch, { timeoutMs: 40 }).links.export();
    expect(await new Response(stream).text()).toBe("xxxxx");
  });

  it("cancelling the stream cancels the body", async () => {
    let cancelled = false;
    const m = mockFetch(() => new Response(stallingBody(() => (cancelled = true)), { status: 200 }));
    const stream = await client(m.fetch).links.export();
    await stream.cancel();
    expect(cancelled).toBe(true);
  });
});

describe("redirects and baseUrl (M2)", () => {
  it("sends redirect: manual on every fetch", async () => {
    const seen: (RequestRedirect | undefined)[] = [];
    const f = vi.fn(async (_i: string, init?: RequestInit) => {
      seen.push(init?.redirect);
      return json({});
    });
    const c = new SendURL({ apiKey: API_KEY, baseUrl: BASE, fetch: f });
    await c.account.get();
    await c.links.create({ destinationUrl: "https://x.test" });
    expect(seen).toEqual(["manual", "manual"]);
  });

  it("a thrown error mentioning a redirect is a plain connection_error, retried on GET", async () => {
    const m = mockFetch(new TypeError("fetch failed", { cause: new Error("unexpected redirect") }), json({ via: "key" }));
    await withFakeTimers(() => expect(drive(client(m.fetch, { maxRetries: 1, timeoutMs: 0 }).account.get())).resolves.toMatchObject({ via: "key" }));
    expect(m.calls).toHaveLength(2);
    const m2 = mockFetch(new TypeError("Invalid redirect value, must be one of \"follow\" or \"manual\""));
    const err = (await client(m2.fetch).account.get().catch((e: unknown) => e)) as ConnectionError;
    expect(err.code).toBe("connection_error");
  });

  it("a 3xx on a GET is redirect_refused and never retried", async () => {
    for (const status of [301, 302, 307, 308]) {
      const m = mockFetch(new Response(null, { status, headers: { location: "https://elsewhere.test/" } }));
      const err = (await client(m.fetch, { maxRetries: 3 }).account.get().catch((e: unknown) => e)) as ConnectionError;
      expect(err).toBeInstanceOf(ConnectionError);
      expect(err).toMatchObject({ code: "redirect_refused", status });
      expect(m.calls).toHaveLength(1);
    }
  });

  it("an opaque redirect (browsers) is redirect_refused and never retried", async () => {
    const opaque = { type: "opaqueredirect", status: 0, ok: false, body: null, headers: new Headers() } as unknown as Response;
    let n = 0;
    const f = async () => {
      n++;
      return opaque;
    };
    const c = new SendURL({ apiKey: API_KEY, baseUrl: BASE, fetch: f, maxRetries: 3 });
    const err = (await c.account.get().catch((e: unknown) => e)) as ConnectionError;
    expect(err).toBeInstanceOf(ConnectionError);
    expect(err.code).toBe("redirect_refused");
    expect(err.status).toBeUndefined();
    expect(n).toBe(1);
  });

  it("a 3xx from a fetch that ignored redirect: error is refused, never followed, and a POST is not retried", async () => {
    const m = mockFetch(new Response(null, { status: 301, headers: { location: "https://elsewhere.test/" } }));
    const err = (await client(m.fetch, { maxRetries: 3 }).links.create({ destinationUrl: "https://x.test" }).catch((e: unknown) => e)) as ConnectionError;
    expect(err).toBeInstanceOf(ConnectionError);
    expect(err.code).toBe("redirect_refused");
    expect(err.status).toBe(301);
    expect(m.calls).toHaveLength(1);
  });

  it("refuses a non-https baseUrl unless the host is loopback", () => {
    const f = mockFetch(json({})).fetch;
    for (const bad of ["http://api.sendurl.to/api/v1", "ftp://x.test", "not a url", "http://10.0.0.1:1911/api/v1"]) {
      expect(() => new SendURL({ apiKey: API_KEY, fetch: f, baseUrl: bad })).toThrow(SendURLError);
    }
    for (const ok of ["https://api.sendurl.to/api/v1", "http://localhost:1911/api/v1", "http://127.0.0.1:1911/api/v1", "http://[::1]:1911/api/v1"]) {
      expect(new SendURL({ apiKey: API_KEY, fetch: f, baseUrl: ok }).baseUrl).toBe(ok);
    }
    try {
      new SendURL({ apiKey: API_KEY, fetch: f, baseUrl: "http://api.sendurl.to/api/v1" });
    } catch (e) {
      expect((e as SendURLError).code).toBe("invalid_argument");
    }
  });
});

describe("SENDURL_BASE_URL fallback", () => {
  it("option > env > default", async () => {
    const f = mockFetch(json({})).fetch;
    vi.stubEnv("SENDURL_BASE_URL", "http://localhost:1911/api/v1/");
    expect(new SendURL({ apiKey: API_KEY, fetch: f }).baseUrl).toBe("http://localhost:1911/api/v1");
    expect(new SendURL({ apiKey: API_KEY, fetch: f, baseUrl: BASE }).baseUrl).toBe(BASE);
    vi.stubEnv("SENDURL_BASE_URL", "");
    expect(new SendURL({ apiKey: API_KEY, fetch: f }).baseUrl).toBe("https://api.sendurl.to/api/v1");
  });

  it("an http env base URL on a public host is refused too", () => {
    vi.stubEnv("SENDURL_BASE_URL", "http://api.sendurl.to/api/v1");
    expect(() => new SendURL({ apiKey: API_KEY, fetch: mockFetch(json({})).fetch })).toThrow(/https/);
  });
});

describe("qrStyle (v: 1 added)", () => {
  it.each(["create", "update"] as const)("serializes %s QR styles without changing caller input", async (method) => {
    const m = mockFetch(json({}));
    const c = client(m.fetch);
    const style = { fg: "#111111", bg: "#ffffff", dots: "dots" as const, corners: "rounded" as const };
    const omitted = Object.freeze({ ...style });
    const undefinedVersion = Object.freeze({ ...style, v: undefined });
    const explicitVersion = Object.freeze({ ...style, v: 1 as const });

    for (const qrStyle of [omitted, undefinedVersion, explicitVersion, null]) {
      if (method === "create") await c.links.create({ destinationUrl: "https://x.test", qrStyle });
      else await c.links.update("id", { qrStyle });
    }

    const expected = [
      { v: 1, ...style },
      { v: 1, ...style },
      { v: 1, ...style },
      null,
    ];
    expect(m.calls.map((call) => call.body)).toEqual(expected.map((qrStyle) =>
      method === "create" ? { destinationUrl: "https://x.test", qrStyle } : { qrStyle },
    ));
    expect(omitted).toEqual(style);
    expect(undefinedVersion).toEqual({ ...style, v: undefined });
    expect(explicitVersion).toEqual({ ...style, v: 1 });
  });
});

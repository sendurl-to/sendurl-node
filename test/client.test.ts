import { readFileSync } from "node:fs";
import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SendURL, SendURLError, VERSION } from "../src/index.js";
import { API_KEY, BASE, client, json, mockFetch } from "./helpers.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("constructor", () => {
  it("throws a clear error without a key", () => {
    vi.stubEnv("SENDURL_API_KEY", "");
    expect(() => new SendURL({ fetch: mockFetch(json({})).fetch })).toThrow(/SENDURL_API_KEY/);
    expect(() => new SendURL({ fetch: mockFetch(json({})).fetch })).toThrow(SendURLError);
  });

  it("falls back to SENDURL_API_KEY", async () => {
    vi.stubEnv("SENDURL_API_KEY", "snu_from_env");
    const m = mockFetch(json({}));
    await new SendURL({ baseUrl: BASE, fetch: m.fetch }).account.get();
    expect(m.calls[0]!.headers.authorization).toBe("Bearer snu_from_env");
  });

  it("an explicit key wins over the environment", async () => {
    vi.stubEnv("SENDURL_API_KEY", "snu_from_env");
    const m = mockFetch(json({}));
    await client(m.fetch).account.get();
    expect(m.calls[0]!.headers.authorization).toBe(`Bearer ${API_KEY}`);
  });

  it("validates timeoutMs and maxRetries", () => {
    const f = mockFetch(json({})).fetch;
    expect(() => new SendURL({ apiKey: API_KEY, fetch: f, timeoutMs: -1 })).toThrow(/timeoutMs/);
    expect(() => new SendURL({ apiKey: API_KEY, fetch: f, maxRetries: 1.5 })).toThrow(/maxRetries/);
  });

  it("uses defaults", () => {
    vi.stubEnv("SENDURL_BASE_URL", "");
    const c = new SendURL({ apiKey: API_KEY, fetch: mockFetch(json({})).fetch });
    expect(c.baseUrl).toBe("https://api.sendurl.to/api/v1");
    expect(c.timeoutMs).toBe(30_000);
    expect(c.maxRetries).toBe(2);
  });

  it("VERSION matches package.json", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    expect(VERSION).toBe(pkg.version);
  });
});

describe("the API key never leaks", () => {
  it("not in JSON.stringify, String or inspect of the client", () => {
    const c = client(mockFetch(json({})).fetch);
    expect(JSON.stringify(c)).not.toContain(API_KEY);
    expect(String(c)).not.toContain(API_KEY);
    expect(inspect(c, { showHidden: true, depth: 10 })).not.toContain(API_KEY);
    expect(inspect(c.links, { showHidden: true, depth: 10 })).not.toContain(API_KEY);
    expect(JSON.stringify(c.links)).not.toContain(API_KEY);
    expect(Object.values(c).some((v) => typeof v === "string" && v.includes(API_KEY))).toBe(false);
  });

  function leaks(err: unknown): boolean {
    const e = err as Error;
    const parts = [String(e), e.message, e.stack ?? "", JSON.stringify(e), inspect(e, { depth: 10, showHidden: true })];
    return parts.some((p) => p.includes(API_KEY));
  }

  it("not in errors, even when the server or the network echoes it", async () => {
    const echoing = [
      json({ error: "invalid_api_key", message: `Key ${API_KEY} is not valid` }, 401),
      new Response(`<p>Authorization: Bearer ${API_KEY}</p>`, { status: 502 }),
      new TypeError(`connect failed for Bearer ${API_KEY}`),
      json({ error: "validation_error", message: "bad", issues: [{ path: ["x"], message: "bad" }] }, 400),
    ];
    for (const r of echoing) {
      const m = mockFetch(r);
      const err = await client(m.fetch).links.get("x").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(SendURLError);
      expect(leaks(err)).toBe(false);
    }
  });

  it("not in a timeout error", async () => {
    const hang = (_i: string, init?: RequestInit) =>
      new Promise<Response>((_r, reject) => init?.signal?.addEventListener("abort", () => reject(new Error(`aborted ${API_KEY}`))));
    const c = new SendURL({ apiKey: API_KEY, baseUrl: BASE, fetch: hang, timeoutMs: 5, maxRetries: 0 });
    const err = await c.account.get().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SendURLError);
    expect(leaks(err)).toBe(false);
  });
});

describe("User-Agent", () => {
  it("is not set in a browser", async () => {
    vi.stubGlobal("window", { document: {} });
    try {
      const m = mockFetch(json({}));
      await client(m.fetch).account.get();
      expect(m.calls[0]!.headers["user-agent"]).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

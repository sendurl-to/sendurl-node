import { vi } from "vitest";
import { SendURL, type ClientOptions } from "../src/index.js";

export const API_KEY = "snu_test_0123456789abcdefSECRET";
export const BASE = "https://api.example.test/api/v1";

export interface Call {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

type Responder = Response | Error | ((call: Call) => Response | Promise<Response>);

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

/** A fetch mock answering from a queue (the last responder repeats). */
export function mockFetch(...responders: Responder[]) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: string, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const call: Call = {
      url: new URL(input),
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const r = responders.length > 1 ? responders.shift()! : responders[0]!;
    if (r instanceof Error) throw r;
    if (typeof r === "function") return r(call);
    return r.clone();
  });
  return { fetch: fn, calls };
}

export function client(fetch: ReturnType<typeof mockFetch>["fetch"], options: ClientOptions = {}): SendURL {
  return new SendURL({ apiKey: API_KEY, baseUrl: BASE, fetch, maxRetries: 0, ...options });
}

export function page<T>(key: string, items: T[], nextCursor: string | null, extra: Record<string, unknown> = {}) {
  return json({ [key]: items, ...extra, pagination: { limit: 10, nextCursor, hasMore: nextCursor !== null } });
}

/**
 * Fake only setTimeout/clearTimeout: the only timers the client uses. Never
 * vitest's default set, which also fakes setImmediate: Node 18's fetch
 * delivers a cloned Response's body through setImmediate, so with it faked a
 * body read stalls until fake time is advanced, and the retry wait is
 * scheduled later than the test expects.
 */
export function fakeTimers(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
}

/** One turn of the real event loop (setImmediate stays real under fakeTimers()). */
export function realTick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** Spin the real event loop until `check()` holds (no fake time passes). */
export async function until(check: () => boolean, label = "condition"): Promise<void> {
  for (let i = 0; i < 1000; i++) {
    if (check()) return;
    await realTick();
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/**
 * Settle `p` under fakeTimers(): let real I/O run, then fire whatever timers
 * are pending (retry waits, attempt timeouts), until it settles. No real sleeps.
 */
export async function drive<T>(p: Promise<T>): Promise<T> {
  let settled = false;
  p.then(
    () => (settled = true),
    () => (settled = true),
  );
  for (let i = 0; i < 1000 && !settled; i++) {
    await realTick();
    if (!settled && vi.getTimerCount() > 0) await vi.runOnlyPendingTimersAsync();
  }
  return p;
}

/**
 * Run `fn` under fakeTimers() with setTimeout watched; `delays()` lists the
 * delays (ms) asked for so far. The spy is undone before the real timers come
 * back (in that order: undone later, it would put the fake setTimeout back).
 */
export async function withFakeTimers<T>(fn: (delays: () => number[]) => Promise<T>): Promise<T> {
  fakeTimers();
  const spy = vi.spyOn(globalThis, "setTimeout");
  try {
    return await fn(() => spy.mock.calls.map((c) => Number(c[1] ?? 0)));
  } finally {
    spy.mockRestore();
    vi.useRealTimers();
  }
}

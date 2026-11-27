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

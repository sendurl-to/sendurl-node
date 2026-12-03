import { describe, expect, it, vi } from "vitest";
import { ConnectionError, SendURL } from "../src/index.js";
import { API_KEY, BASE, drive, withFakeTimers } from "./helpers.js";

function client(fetch: (input: string, init?: RequestInit) => Promise<Response>, maxRetries = 1, timeoutMs = 0): SendURL {
  return new SendURL({ apiKey: API_KEY, baseUrl: BASE, fetch, maxRetries, timeoutMs });
}

function brokenBody(): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.error(new TypeError("connection reset while reading"));
    },
  }));
}

function abortableBody(signal: AbortSignal | undefined, onRead?: () => void): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
    },
    pull() {
      onRead?.();
      return new Promise<void>(() => undefined);
    },
  }));
}

describe("successful response body retries", () => {
  it("retries a GET body-read failure and returns the next response", () =>
    withFakeTimers(async (delays) => {
      const fetch = vi.fn(async () => fetch.mock.calls.length === 1 ? brokenBody() : new Response('{"via":"key"}'));
      await expect(drive(client(fetch).account.get())).resolves.toMatchObject({ via: "key" });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(delays()[0]).toBeGreaterThanOrEqual(375);
      expect(delays()[0]).toBeLessThanOrEqual(500);
    }));

  it("stops after the configured retry budget is exhausted", () =>
    withFakeTimers(async () => {
      const fetch = vi.fn(async () => brokenBody());
      await expect(drive(client(fetch, 2).account.get())).rejects.toBeInstanceOf(ConnectionError);
      expect(fetch).toHaveBeenCalledTimes(3);
    }));

  it("retries a GET when reading its body times out", () =>
    withFakeTimers(async () => {
      const fetch = vi.fn(async (_input: string, init?: RequestInit) =>
        fetch.mock.calls.length === 1 ? abortableBody(init?.signal ?? undefined) : new Response('{"via":"key"}'));
      await expect(drive(client(fetch, 1, 10).account.get())).resolves.toMatchObject({ via: "key" });
      expect(fetch).toHaveBeenCalledTimes(2);
    }));

  it("does not retry caller cancellation during body consumption", async () => {
    let reading!: () => void;
    const started = new Promise<void>((resolve) => (reading = resolve));
    const fetch = vi.fn(async (_input: string, init?: RequestInit) => abortableBody(init?.signal ?? undefined, reading));
    const controller = new AbortController();
    const reason = new Error("caller stopped");
    const request = client(fetch, 2).account.get({ signal: controller.signal });
    await started;
    controller.abort(reason);
    await expect(request).rejects.toBe(reason);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(["POST", "PATCH", "DELETE"])("does not retry a %s response-body failure", async (method) => {
    const fetch = vi.fn(async () => brokenBody());
    const links = client(fetch, 2).links;
    const request = method === "POST"
      ? links.create({ destinationUrl: "https://example.test" })
      : method === "PATCH" ? links.update("id", { title: "updated" }) : links.delete("id");
    await expect(request).rejects.toBeInstanceOf(ConnectionError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not retry malformed JSON in a successful GET response", async () => {
    const fetch = vi.fn(async () => new Response("not JSON"));
    await expect(client(fetch, 2).account.get()).rejects.toMatchObject({ code: "invalid_response", status: 200 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("redacts the key from a final body-read error", async () => {
    const fetch = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new TypeError(`reset ${API_KEY}`));
      },
    })));
    const error = await client(fetch, 0).account.get().catch((cause: unknown) => cause) as ConnectionError;
    expect(error.message).not.toContain(API_KEY);
    expect(error.cause).toBeUndefined();
  });

  it("shares one retry budget across fetch and response-body failures", () =>
    withFakeTimers(async () => {
      const fetch = vi.fn(async () => {
        if (fetch.mock.calls.length === 1) throw new TypeError("fetch failed");
        if (fetch.mock.calls.length === 2) return brokenBody();
        return new Response('{"via":"key"}');
      });
      await expect(drive(client(fetch, 1).account.get())).rejects.toBeInstanceOf(ConnectionError);
      expect(fetch).toHaveBeenCalledTimes(2);
    }));

  it("can recover from a fetch failure and a body failure within two retries", () =>
    withFakeTimers(async () => {
      const fetch = vi.fn(async () => {
        if (fetch.mock.calls.length === 1) throw new TypeError("fetch failed");
        if (fetch.mock.calls.length === 2) return brokenBody();
        return new Response('{"via":"key"}');
      });
      await expect(drive(client(fetch, 2).account.get())).resolves.toMatchObject({ via: "key" });
      expect(fetch).toHaveBeenCalledTimes(3);
    }));
});

import {
  ConnectionError,
  SendURLError,
  TimeoutError,
  errorClassFor,
  type ValidationIssue,
} from "./errors.js";
import { VERSION } from "./version.js";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE";

export type QueryValue = string | number | boolean | readonly string[] | null | undefined;
export type Query = Record<string, QueryValue>;

/** Per-call options, accepted as the last argument of every method. */
export interface RequestOptions {
  /** Abort the request (and any retry wait). */
  signal?: AbortSignal;
  /** Override the client's timeout for this call. */
  timeoutMs?: number;
  /** Override the client's retry count for this call (GET only). */
  maxRetries?: number;
}

export interface TransportConfig {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  fetch: FetchLike;
}

interface SendArgs extends RequestOptions {
  query?: Query;
  body?: unknown;
  accept?: string;
}

/** Statuses a GET is retried on. */
const RETRY_STATUSES = new Set([429, 502, 503, 504]);
/** The longest wait the client accepts from a Retry-After. */
const MAX_RETRY_AFTER_MS = 60_000;
const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 8_000;
/** Response headers copied onto an error. */
const ERROR_HEADERS = ["retry-after", "content-type", "cf-ray"];

const USER_AGENT = `sendurl-node/${VERSION}`;

const REDIRECT_MESSAGE =
  "The API answered with a redirect, which the client never follows (it could send your API key elsewhere or turn a POST into a GET). Check baseUrl: it should be https://api.sendurl.to/api/v1";

function isBrowser(): boolean {
  const g = globalThis as { window?: { document?: unknown } };
  return typeof g.window !== "undefined" && typeof g.window.document !== "undefined";
}

/** Seconds from a Retry-After header (delta-seconds or an HTTP date). */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  if (value === null || value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, (at - now) / 1000);
}

/** The wait before retry number `attempt` (0-based): Retry-After when given, else exponential backoff with jitter. */
export function retryDelayMs(attempt: number, retryAfterSeconds?: number): number {
  if (retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
    return Math.min(retryAfterSeconds * 1000, MAX_RETRY_AFTER_MS);
  }
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt);
  return Math.round(base * (0.75 + Math.random() * 0.25));
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function buildQuery(query: Query | undefined): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) continue;
      params.set(name, value.join(","));
    } else {
      params.set(name, String(value));
    }
  }
  const s = params.toString();
  return s === "" ? "" : `?${s}`;
}

/** A path segment from a caller-supplied id. */
export function seg(value: string): string {
  if (typeof value !== "string" || value === "") {
    throw new SendURLError({ code: "invalid_argument", message: "An id must be a non-empty string" });
  }
  return encodeURIComponent(value);
}

/**
 * The HTTP layer: builds requests, applies the timeout, retries idempotent
 * requests, and turns error answers into SendURLError subclasses. Holds the
 * API key in a private field, so it never shows up in JSON, logs or inspect.
 */
export class Transport {
  readonly #apiKey: string;
  readonly #fetch: FetchLike;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;

  constructor(config: TransportConfig) {
    this.#apiKey = config.apiKey;
    this.#fetch = config.fetch;
    this.baseUrl = config.baseUrl;
    this.timeoutMs = config.timeoutMs;
    this.maxRetries = config.maxRetries;
  }

  /** Never let the key through, whatever text an error carries. */
  #scrub(text: string): string {
    return this.#apiKey && text.includes(this.#apiKey) ? text.split(this.#apiKey).join("[redacted]") : text;
  }

  /** The cause to attach to an error, or undefined when anything in its chain mentions the key. */
  #safeCause(cause: unknown): unknown {
    if (!this.#apiKey) return cause;
    let current: unknown = cause;
    for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth++) {
      const text = current instanceof Error ? `${current.message}\n${current.stack ?? ""}` : String(current);
      if (text.includes(this.#apiKey)) return undefined;
      current = current instanceof Error ? (current as { cause?: unknown }).cause : undefined;
    }
    return cause;
  }

  #headers(hasBody: boolean, accept: string): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#apiKey}`,
      Accept: accept,
    };
    if (hasBody) headers["Content-Type"] = "application/json";
    if (!isBrowser()) headers["User-Agent"] = USER_AGENT;
    return headers;
  }

  /** A JSON request; resolves with the parsed body. */
  async json<T>(method: HttpMethod, path: string, args: SendArgs = {}): Promise<T> {
    const { data } = await this.#send<T>(method, path, args, true, async (response) => {
      const text = await response.text();
      if (text === "") return undefined as T;
      try {
        return JSON.parse(text) as T;
      } catch (cause) {
        throw new SendURLError({
          status: response.status,
          code: "invalid_response",
          message: `The API answered ${response.status} with a body that isn't JSON`,
          body: this.#scrub(text.slice(0, 1000)),
          cause: this.#safeCause(cause),
        });
      }
    });
    return data as T;
  }

  /**
   * A streamed GET; resolves once the headers arrived, with the body stream.
   * The caller's signal stays wired to the body until it is fully read or
   * cancelled, and the body has an idle timeout: no chunk for `timeoutMs`
   * errors the stream with a TimeoutError.
   */
  async stream(path: string, args: SendArgs = {}): Promise<ReadableStream<Uint8Array>> {
    const { response, done } = await this.#send("GET", path, args, true);
    done.clearTimer();
    if (!response.body) {
      done.clear();
      return new ReadableStream<Uint8Array>({ start: (c) => c.close() });
    }
    const reader = response.body.getReader();
    const idleMs = done.timeoutMs;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let finished = false;
    const finish = () => {
      if (idle !== undefined) clearTimeout(idle);
      if (finished) return;
      finished = true;
      done.clear();
    };
    // Settles when the attempt is aborted (by the caller, or by the idle timer).
    const aborted = new Promise<never>((_resolve, reject) => {
      const signal = done.signal;
      const onAbort = () => reject(signal.reason ?? new Error("aborted"));
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    });
    aborted.catch(() => undefined);

    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        if (idleMs > 0 && Number.isFinite(idleMs)) idle = setTimeout(() => done.expire(), idleMs);
        try {
          const chunk = await Promise.race([reader.read(), aborted]);
          if (idle !== undefined) clearTimeout(idle);
          if (chunk.done) {
            finish();
            controller.close();
          } else {
            controller.enqueue(chunk.value);
          }
        } catch (error) {
          const failure = done.timedOut()
            ? new TimeoutError({ code: "timeout", message: `The download stalled: no data for ${idleMs} ms` })
            : this.#readFailure(error, done);
          finish();
          reader.cancel(failure).catch(() => undefined);
          controller.error(failure);
        }
      },
      cancel: async (reason) => {
        finish();
        await reader.cancel(reason).catch(() => undefined);
      },
    });
  }

  #readFailure(error: unknown, done: AttemptState): unknown {
    if (error instanceof SendURLError) return error;
    if (done.timedOut()) {
      return new TimeoutError({ code: "timeout", message: `Request timed out after ${done.timeoutMs} ms`, cause: this.#safeCause(error) });
    }
    if (done.userAborted()) return error;
    return new ConnectionError({ code: "connection_error", message: this.#scrub(`Reading the response failed: ${messageOf(error)}`), cause: this.#safeCause(error) });
  }

  async #send<T>(method: HttpMethod, path: string, args: SendArgs, keepTimer: boolean, readSuccess?: (response: Response) => Promise<T>): Promise<{ response: Response; done: AttemptState; data?: T }> {
    const url = `${this.baseUrl}${path}${buildQuery(args.query)}`;
    const hasBody = args.body !== undefined;
    const init: RequestInit = {
      method,
      // Never follow a redirect: it could send the key elsewhere (or over
      // plain HTTP) and turn a POST into a GET. "manual" (not "error", which
      // Cloudflare Workers rejects) hands the 3xx back, refused below.
      redirect: "manual",
      headers: this.#headers(hasBody, args.accept ?? "application/json"),
      ...(hasBody && { body: JSON.stringify(args.body) }),
    };
    const timeoutMs = args.timeoutMs ?? this.timeoutMs;
    // Only idempotent reads are retried: the API has no idempotency key, so a
    // retried POST could create a link twice.
    const maxRetries = method === "GET" ? Math.max(0, args.maxRetries ?? this.maxRetries) : 0;

    for (let attempt = 0; ; attempt++) {
      const state = new AttemptState(timeoutMs, args.signal);
      let response: Response;
      try {
        response = await this.#fetch(url, { ...init, signal: state.signal });
      } catch (cause) {
        state.clear();
        if (state.userAborted()) throw cause;
        const error = state.timedOut()
          ? new TimeoutError({ code: "timeout", message: `Request timed out after ${timeoutMs} ms`, cause: this.#safeCause(cause) })
          : new ConnectionError({ code: "connection_error", message: this.#scrub(`Connection failed: ${messageOf(cause)}`), cause: this.#safeCause(cause) });
        if (attempt < maxRetries) {
          await sleep(retryDelayMs(attempt), args.signal);
          continue;
        }
        throw error;
      }

      // A redirect is refused, never followed or retried: a 3xx (Node, Deno,
      // Bun, Workers) or an opaque redirect (browsers report status 0).
      if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
        state.clear();
        response.body?.cancel().catch(() => undefined);
        const shown = response.status >= 300 ? ` (HTTP ${response.status})` : "";
        throw new ConnectionError({
          status: response.status >= 300 ? response.status : undefined,
          code: "redirect_refused",
          message: `${REDIRECT_MESSAGE}${shown}`,
        });
      }

      if (response.ok) {
        if (readSuccess) {
          try {
            const data = await readSuccess(response);
            state.clear();
            return { response, done: state, data };
          } catch (cause) {
            const failure = this.#readFailure(cause, state);
            state.clear();
            if (!state.userAborted() && attempt < maxRetries && (failure instanceof ConnectionError || failure instanceof TimeoutError)) {
              await sleep(retryDelayMs(attempt), args.signal);
              continue;
            }
            throw failure;
          }
        }
        if (!keepTimer) state.clear();
        return { response, done: state };
      }

      let error: SendURLError;
      try {
        error = await this.#errorFrom(response);
      } catch (cause) {
        state.clear();
        const failure = this.#readFailure(cause, state);
        if (failure instanceof SendURLError && attempt < maxRetries) {
          await sleep(retryDelayMs(attempt), args.signal);
          continue;
        }
        throw failure;
      }
      state.clear();
      if (attempt < maxRetries && error.status !== undefined && RETRY_STATUSES.has(error.status)) {
        await sleep(retryDelayMs(attempt, error.retryAfter), args.signal);
        continue;
      }
      throw error;
    }
  }

  async #errorFrom(response: Response): Promise<SendURLError> {
    const status = response.status;
    // Scrubbed before parsing, so no field of the error (body included) can carry the key.
    const text = this.#scrub(await response.text());
    let body: unknown = text;
    try {
      body = text === "" ? undefined : JSON.parse(text);
    } catch {
      // Not JSON (a proxy's HTML page, say): keep the raw text.
    }
    const obj = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;

    const code = typeof obj?.error === "string" ? obj.error : "unknown_error";
    const serverMessage = typeof obj?.message === "string" && obj.message !== "" ? obj.message : undefined;
    const statusText = response.statusText ? ` ${response.statusText}` : "";
    const message = this.#scrub(serverMessage ?? `HTTP ${status}${statusText}`);
    const issues = Array.isArray(obj?.issues) ? (obj.issues as ValidationIssue[]) : undefined;

    const headers: Record<string, string> = {};
    for (const name of ERROR_HEADERS) {
      const v = response.headers.get(name);
      if (v !== null) headers[name] = v;
    }
    let retryAfter = parseRetryAfter(response.headers.get("retry-after"));
    if (retryAfter === undefined && typeof obj?.retryAfterSeconds === "number") retryAfter = obj.retryAfterSeconds;

    const ErrorClass = errorClassFor(status);
    return new ErrorClass({
      status,
      code,
      message,
      issues,
      body: typeof body === "string" ? body.slice(0, 1000) : body,
      retryAfter,
      headers,
    });
  }
}

/** One attempt's timeout and abort wiring. */
class AttemptState {
  readonly #controller = new AbortController();
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #userSignal: AbortSignal | undefined;
  readonly #onUserAbort: (() => void) | undefined;
  #timedOut = false;
  readonly timeoutMs: number;

  constructor(timeoutMs: number, userSignal?: AbortSignal) {
    this.timeoutMs = timeoutMs;
    this.#userSignal = userSignal;
    if (userSignal) {
      if (userSignal.aborted) {
        this.#controller.abort(userSignal.reason);
      } else {
        this.#onUserAbort = () => this.#controller.abort(userSignal.reason);
        userSignal.addEventListener("abort", this.#onUserAbort, { once: true });
      }
    }
    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      this.#timer = setTimeout(() => this.expire(), timeoutMs);
    }
  }

  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  timedOut(): boolean {
    return this.#timedOut;
  }

  userAborted(): boolean {
    return !this.#timedOut && this.#userSignal?.aborted === true;
  }

  /** Time out now: abort the attempt as a timeout. */
  expire(): void {
    this.#timedOut = true;
    this.#controller.abort();
  }

  /** Stop the timer, keep the caller's abort wiring. */
  clearTimer(): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  clear(): void {
    this.clearTimer();
    if (this.#onUserAbort) this.#userSignal?.removeEventListener("abort", this.#onUserAbort);
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    const detail = cause instanceof Error && cause.message ? ` (${cause.message})` : "";
    return `${error.message}${detail}`;
  }
  return String(error);
}

import { Transport, type FetchLike } from "./core.js";
import { SendURLError } from "./errors.js";
import { AccountResource } from "./resources/account.js";
import { Analytics } from "./resources/analytics.js";
import { Domains } from "./resources/domains.js";
import { Folders } from "./resources/folders.js";
import { Links } from "./resources/links.js";
import { Tags } from "./resources/tags.js";

export const DEFAULT_BASE_URL = "https://api.sendurl.to/api/v1";

export interface ClientOptions {
  /** A SendURL API key (`snu_…`). Defaults to the `SENDURL_API_KEY` environment variable where `process.env` exists. */
  apiKey?: string;
  /**
   * Default: the `SENDURL_BASE_URL` environment variable, else `https://api.sendurl.to/api/v1`.
   * Must be https, except on a loopback host (local platform: `http://localhost:1911/api/v1`).
   */
  baseUrl?: string;
  /** Per-request timeout in milliseconds (default 30000). */
  timeoutMs?: number;
  /** Retries for GET requests on network errors, timeouts, 429, 502, 503 and 504 (default 2). Writes are never retried. */
  maxRetries?: number;
  /** A fetch implementation (default: the global `fetch`). */
  fetch?: FetchLike;
}

function env(name: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const value = proc?.env?.[name];
  return value && value.trim() !== "" ? value.trim() : undefined;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The base URL without trailing slashes; https, or http on a loopback host only (the key travels in every request). */
function checkBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new SendURLError({ code: "invalid_argument", message: `baseUrl is not a valid URL: ${raw}` });
  }
  const loopback = LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new SendURLError({
      code: "invalid_argument",
      message: "baseUrl must use https (plain http is allowed only for localhost, 127.0.0.1 and ::1): the API key is sent with every request.",
    });
  }
  return trimmed;
}

/**
 * The SendURL API client.
 *
 * ```ts
 * import { SendURL } from "sendurl";
 * const sendurl = new SendURL({ apiKey: process.env.SENDURL_API_KEY });
 * const link = await sendurl.links.create({ destinationUrl: "https://example.com" });
 * ```
 */
export class SendURL {
  readonly #transport: Transport;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;

  /** `GET /me`: plan, limits, usage. */
  readonly account: AccountResource;
  /** Short links, their stats and clicks, and the CSV export. */
  readonly links: Links;
  /** Click analytics over a date range. */
  readonly analytics: Analytics;
  /** Folders (org-level keys). */
  readonly folders: Folders;
  /** Tags (read only). */
  readonly tags: Tags;
  /** Domains (read only). */
  readonly domains: Domains;

  constructor(options: ClientOptions = {}) {
    const apiKey = options.apiKey ?? env("SENDURL_API_KEY");
    if (typeof apiKey !== "string" || apiKey.trim() === "") {
      throw new SendURLError({
        code: "missing_api_key",
        message: "No SendURL API key: pass { apiKey } to new SendURL() or set the SENDURL_API_KEY environment variable.",
      });
    }
    const fetchImpl = options.fetch ?? (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : undefined);
    if (!fetchImpl) {
      throw new SendURLError({
        code: "missing_fetch",
        message: "No fetch implementation found: use Node 18 or later, or pass { fetch } to new SendURL().",
      });
    }
    const timeoutMs = options.timeoutMs ?? 30_000;
    const maxRetries = options.maxRetries ?? 2;
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw new SendURLError({ code: "invalid_argument", message: "timeoutMs must be a non-negative number" });
    }
    if (!Number.isInteger(maxRetries) || maxRetries < 0) {
      throw new SendURLError({ code: "invalid_argument", message: "maxRetries must be a non-negative integer" });
    }

    this.baseUrl = checkBaseUrl(options.baseUrl ?? env("SENDURL_BASE_URL") ?? DEFAULT_BASE_URL);
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.#transport = new Transport({
      apiKey: apiKey.trim(),
      baseUrl: this.baseUrl,
      timeoutMs,
      maxRetries,
      fetch: fetchImpl as FetchLike,
    });

    this.account = new AccountResource(this.#transport);
    this.links = new Links(this.#transport);
    this.analytics = new Analytics(this.#transport);
    this.folders = new Folders(this.#transport);
    this.tags = new Tags(this.#transport);
    this.domains = new Domains(this.#transport);
  }

  /** What `JSON.stringify(client)` shows: never the API key. */
  toJSON(): { baseUrl: string; timeoutMs: number; maxRetries: number } {
    return { baseUrl: this.baseUrl, timeoutMs: this.timeoutMs, maxRetries: this.maxRetries };
  }

  toString(): string {
    return `SendURL { baseUrl: ${this.baseUrl} }`;
  }

  /** Node's util.inspect / console.log: never the API key. */
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return this.toString();
  }
}

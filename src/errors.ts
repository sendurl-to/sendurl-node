/**
 * Every error the client throws is a SendURLError. An HTTP error carries the
 * server's `{ error, message, issues? }` body: branch on `code` (the stable
 * `error` string), never on `message` (which may be reworded).
 */

/** A zod-shaped validation issue (`validation_error` only). */
export interface ValidationIssue {
  code?: string;
  path?: (string | number)[];
  message: string;
  [key: string]: unknown;
}

export interface SendURLErrorInit {
  status?: number;
  code: string;
  message: string;
  issues?: ValidationIssue[];
  body?: unknown;
  retryAfter?: number;
  headers?: Record<string, string>;
  cause?: unknown;
}

export class SendURLError extends Error {
  /** HTTP status; undefined for ConnectionError and TimeoutError. */
  readonly status: number | undefined;
  /** The server's stable error code (e.g. `link_not_found`), or a client code (`connection_error`, `timeout`, `unknown_error`). */
  readonly code: string;
  /** zod issues on a `validation_error`. */
  readonly issues: ValidationIssue[] | undefined;
  /**
   * The parsed JSON error body (or the raw text when it wasn't JSON). Extra
   * fields live here: `limit`, `current`, `feature`, `requiredPlan`,
   * `historyDays`, `earliest`, `field`, …
   */
  readonly body: unknown;
  /** Seconds to wait before retrying (from `Retry-After` or `retryAfterSeconds`). */
  readonly retryAfter: number | undefined;
  /** Selected response headers (lower-case names). */
  readonly headers: Record<string, string> | undefined;

  constructor(init: SendURLErrorInit) {
    super(init.message, init.cause !== undefined ? { cause: init.cause } : undefined);
    this.name = new.target.name;
    this.status = init.status;
    this.code = init.code;
    this.issues = init.issues;
    this.body = init.body;
    this.retryAfter = init.retryAfter;
    this.headers = init.headers;
  }
}

/** 400: validation_error, invalid_json, range_outside_history, … */
export class BadRequestError extends SendURLError {}
/** 401: missing_token, invalid_token, invalid_api_key. */
export class AuthenticationError extends SendURLError {}
/** 403: insufficient_scope, plan_upgrade_required, link_limit_reached, link_moderated, … */
export class PermissionDeniedError extends SendURLError {}
/** 404: link_not_found, click_not_found, project_not_found, domain_not_found, not_found. */
export class NotFoundError extends SendURLError {}
/** 409: slug_taken, project_name_taken, domain_not_active. */
export class ConflictError extends SendURLError {}
/** 422: unsafe_destination, too_many_urls. */
export class UnprocessableEntityError extends SendURLError {}
/** 429: rate limited (Cloudflare's per-IP limit, or a route's own). */
export class RateLimitError extends SendURLError {}
/** Any 5xx. */
export class InternalServerError extends SendURLError {}
/** 503: analytics_unavailable, export_unavailable, domains_unavailable, service_unavailable. */
export class ServiceUnavailableError extends InternalServerError {}
/** The request never got an HTTP answer (DNS, refused connection, reset). */
export class ConnectionError extends SendURLError {}
/** No answer within `timeoutMs`. */
export class TimeoutError extends SendURLError {}

/** The error class for an HTTP status. */
export function errorClassFor(status: number): typeof SendURLError {
  switch (status) {
    case 400:
      return BadRequestError;
    case 401:
      return AuthenticationError;
    case 403:
      return PermissionDeniedError;
    case 404:
      return NotFoundError;
    case 409:
      return ConflictError;
    case 422:
      return UnprocessableEntityError;
    case 429:
      return RateLimitError;
    case 503:
      return ServiceUnavailableError;
    default:
      return status >= 500 ? InternalServerError : SendURLError;
  }
}

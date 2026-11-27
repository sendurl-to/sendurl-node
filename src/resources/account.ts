import type { RequestOptions, Transport } from "../core.js";
import type { Account } from "../types.js";

export class AccountResource {
  readonly #t: Transport;

  constructor(transport: Transport) {
    this.#t = transport;
  }

  /** The workspace the key acts in: plan, limits, usage and the key's scopes (`GET /me`). */
  get(options?: RequestOptions): Promise<Account> {
    return this.#t.json<Account>("GET", "/me", options);
  }
}

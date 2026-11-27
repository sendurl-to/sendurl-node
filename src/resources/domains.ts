import { seg, type RequestOptions, type Transport } from "../core.js";
import { PageIterator } from "../pagination.js";
import type { Domain, DomainsPage, PageParams } from "../types.js";

/** Domains (read only for API keys; 503 `domains_unavailable` while domains are switched off). */
export class Domains {
  readonly #t: Transport;

  constructor(transport: Transport) {
    this.#t = transport;
  }

  /** One page of domains with the workspace's domain usage: `GET /domains`. */
  listPage(params: PageParams = {}, options?: RequestOptions): Promise<DomainsPage> {
    return this.#t.json<DomainsPage>("GET", "/domains", { ...options, query: { limit: params.limit, cursor: params.cursor } });
  }

  /** Every domain, page by page. */
  list(params: PageParams = {}, options?: RequestOptions): PageIterator<Domain> {
    const { cursor, ...rest } = params;
    return new PageIterator(async (c) => {
      const page = await this.listPage({ ...rest, cursor: c }, options);
      return { items: page.domains, pagination: page.pagination };
    }, cursor);
  }

  /** One domain with its status and DNS setup: `GET /domains/:id`. */
  get(id: string, options?: RequestOptions): Promise<Domain> {
    return this.#t.json<Domain>("GET", `/domains/${seg(id)}`, options);
  }
}

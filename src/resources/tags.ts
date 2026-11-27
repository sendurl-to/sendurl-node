import type { RequestOptions, Transport } from "../core.js";
import { PageIterator } from "../pagination.js";
import type { PageParams, Tag, TagsPage } from "../types.js";

/** Tags (read only for API keys). */
export class Tags {
  readonly #t: Transport;

  constructor(transport: Transport) {
    this.#t = transport;
  }

  /** One page of tags with the workspace's tag usage: `GET /tags`. */
  listPage(params: PageParams = {}, options?: RequestOptions): Promise<TagsPage> {
    return this.#t.json<TagsPage>("GET", "/tags", { ...options, query: { limit: params.limit, cursor: params.cursor } });
  }

  /** Every tag, page by page. */
  list(params: PageParams = {}, options?: RequestOptions): PageIterator<Tag> {
    const { cursor, ...rest } = params;
    return new PageIterator(async (c) => {
      const page = await this.listPage({ ...rest, cursor: c }, options);
      return { items: page.tags, pagination: page.pagination };
    }, cursor);
  }
}

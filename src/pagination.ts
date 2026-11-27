import type { Pagination } from "./types.js";

/**
 * An async iterable over every item of a list, following
 * `pagination.nextCursor` one page at a time. Each page is fetched only when
 * the previous one has been consumed, so breaking out of the loop stops the
 * requests.
 *
 * ```ts
 * for await (const link of client.links.list({ status: "active" })) { … }
 * ```
 */
export class PageIterator<T> implements AsyncIterable<T> {
  readonly #fetchPage: (cursor: string | undefined) => Promise<{ items: T[]; pagination: Pagination }>;
  readonly #startCursor: string | undefined;

  constructor(fetchPage: (cursor: string | undefined) => Promise<{ items: T[]; pagination: Pagination }>, startCursor?: string) {
    this.#fetchPage = fetchPage;
    this.#startCursor = startCursor;
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    let cursor = this.#startCursor;
    const seen = new Set<string>();
    for (;;) {
      const page = await this.#fetchPage(cursor);
      for (const item of page.items) yield item;
      const next = page.pagination?.nextCursor;
      if (!page.pagination?.hasMore || !next || seen.has(next)) return;
      seen.add(next);
      cursor = next;
    }
  }

  /** Reads every page and returns all items. Mind the size of the list. */
  async toArray(): Promise<T[]> {
    const out: T[] = [];
    for await (const item of this) out.push(item);
    return out;
  }
}

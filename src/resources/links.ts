import { seg, type RequestOptions, type Transport } from "../core.js";
import { PageIterator } from "../pagination.js";
import type {
  AbVariantId,
  CreateLinkParams,
  DeleteLinkResult,
  ExportLinksParams,
  Link,
  LinkClick,
  LinkClicksPage,
  LinkDetail,
  LinkListItem,
  LinksPage,
  LinkStatsDay,
  ListLinksParams,
  PageParams,
  QrStyleInput,
  UpdateLinkParams,
} from "../types.js";

/** The body to send: qrStyle gets `v: 1` when the caller left it out (the API requires it). */
function linkBody<T extends { qrStyle?: QrStyleInput | null }>(params: T): T {
  const style = params.qrStyle;
  if (style && typeof style === "object" && style.v === undefined) {
    return { ...params, qrStyle: { ...style, v: 1 } };
  }
  return params;
}

/** A link's individual clicks (all-time, newest first). */
export class LinkClicks {
  readonly #t: Transport;

  constructor(transport: Transport) {
    this.#t = transport;
  }

  /** One page of a link's clicks: `GET /links/:id/clicks`. */
  listPage(linkId: string, params: PageParams = {}, options?: RequestOptions): Promise<LinkClicksPage> {
    return this.#t.json<LinkClicksPage>("GET", `/links/${seg(linkId)}/clicks`, {
      ...options,
      query: { limit: params.limit, cursor: params.cursor },
    });
  }

  /** Every click of a link, newest first, page by page. */
  list(linkId: string, params: PageParams = {}, options?: RequestOptions): PageIterator<LinkClick> {
    const { cursor, ...rest } = params;
    return new PageIterator(async (c) => {
      const page = await this.listPage(linkId, { ...rest, cursor: c }, options);
      return { items: page.clicks, pagination: page.pagination };
    }, cursor);
  }

  /** One click of the link: `GET /links/:id/clicks/:clickId`. */
  get(linkId: string, clickId: string, options?: RequestOptions): Promise<LinkClick> {
    return this.#t.json<LinkClick>("GET", `/links/${seg(linkId)}/clicks/${seg(clickId)}`, options);
  }
}

export class Links {
  readonly #t: Transport;
  /** A link's individual clicks. */
  readonly clicks: LinkClicks;

  constructor(transport: Transport) {
    this.#t = transport;
    this.clicks = new LinkClicks(transport);
  }

  /**
   * Create a short link: `POST /links`. Never retried (the API has no
   * idempotency key). Plan limits and paid options answer 403
   * `link_limit_reached` / `plan_upgrade_required`; a taken slug 409
   * `slug_taken`.
   */
  create(params: CreateLinkParams, options?: RequestOptions): Promise<Link> {
    return this.#t.json<Link>("POST", "/links", { ...options, body: linkBody(params) });
  }

  /** One page of links with the workspace summary, usage and filter echoes: `GET /links`. */
  listPage(params: ListLinksParams = {}, options?: RequestOptions): Promise<LinksPage> {
    return this.#t.json<LinksPage>("GET", "/links", {
      ...options,
      query: {
        q: params.q,
        folderId: params.folderId,
        tagIds: params.tagIds,
        status: typeof params.status === "string" ? [params.status] : params.status,
        sort: params.sort,
        limit: params.limit,
        cursor: params.cursor,
      },
    });
  }

  /** Every link matching the filters, page by page (newest first by default). */
  list(params: ListLinksParams = {}, options?: RequestOptions): PageIterator<LinkListItem> {
    const { cursor, ...rest } = params;
    return new PageIterator(async (c) => {
      const page = await this.listPage({ ...rest, cursor: c }, options);
      return { items: page.links, pagination: page.pagination };
    }, cursor);
  }

  /** One link with its click totals: `GET /links/:id`. */
  get(id: string, options?: RequestOptions): Promise<LinkDetail> {
    return this.#t.json<LinkDetail>("GET", `/links/${seg(id)}`, options);
  }

  /**
   * Change a link: `PATCH /links/:id`. Only the fields given change; the slug
   * and domain never do. `abTest: null` ends a test without a winner (see
   * `pickWinner` to end it with one).
   */
  update(id: string, params: UpdateLinkParams, options?: RequestOptions): Promise<Link> {
    return this.#t.json<Link>("PATCH", `/links/${seg(id)}`, { ...options, body: linkBody(params) });
  }

  /**
   * Delete a link: `DELETE /links/:id`. Paid plans only: Free answers 403
   * `plan_upgrade_required` (disable it with `update(id, { active: false })`).
   * The slug stays taken.
   */
  delete(id: string, options?: RequestOptions): Promise<DeleteLinkResult> {
    return this.#t.json<DeleteLinkResult>("DELETE", `/links/${seg(id)}`, options);
  }

  /**
   * End a link's A/B test with one variant as the winner: the destination
   * becomes that variant's URL (`POST /links/:id/ab-test/winner`). A winner
   * that changes the destination is Pro and above.
   */
  pickWinner(id: string, variantId: AbVariantId, options?: RequestOptions): Promise<Link> {
    return this.#t.json<Link>("POST", `/links/${seg(id)}/ab-test/winner`, { ...options, body: { variantId } });
  }

  /** A link's all-time clicks per UTC day, oldest first: `GET /links/:id/stats`. */
  stats(id: string, options?: RequestOptions): Promise<LinkStatsDay[]> {
    return this.#t.json<LinkStatsDay[]>("GET", `/links/${seg(id)}/stats`, options);
  }

  /**
   * Every matching link as CSV (UTF-8 with a BOM), streamed:
   * `GET /links/export.csv`. Resolves once the server starts answering.
   */
  export(params: ExportLinksParams = {}, options?: RequestOptions): Promise<ReadableStream<Uint8Array>> {
    return this.#t.stream("/links/export.csv", {
      ...options,
      accept: "text/csv",
      query: {
        q: params.q,
        folderId: params.folderId,
        tagIds: params.tagIds,
        status: typeof params.status === "string" ? [params.status] : params.status,
      },
    });
  }
}

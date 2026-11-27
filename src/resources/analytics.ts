import type { Query, RequestOptions, Transport } from "../core.js";
import { PageIterator } from "../pagination.js";
import type {
  AnalyticsBreakdown,
  AnalyticsBreakdownParams,
  AnalyticsCityCount,
  AnalyticsClick,
  AnalyticsClicksPage,
  AnalyticsClicksParams,
  AnalyticsOverview,
  AnalyticsOverviewParams,
  AnalyticsRangeParams,
} from "../types.js";

function rangeQuery(p: AnalyticsRangeParams): Query {
  return { from: p.from, to: p.to, tz: p.tz, folderId: p.folderId, linkId: p.linkId };
}

/**
 * Click analytics over a date range, limited to the plan's history. Busy
 * analytics answer 503 `analytics_unavailable` with Retry-After (GETs are
 * retried automatically); send these requests one after another, not in
 * parallel.
 */
export class Analytics {
  readonly #t: Transport;

  constructor(transport: Transport) {
    this.#t = transport;
  }

  /** Totals, a series, the previous period, top links, tags and social sources: `GET /analytics/overview`. */
  overview(params: AnalyticsOverviewParams, options?: RequestOptions): Promise<AnalyticsOverview> {
    return this.#t.json<AnalyticsOverview>("GET", "/analytics/overview", {
      ...options,
      query: { ...rangeQuery(params), compare: params.compare },
    });
  }

  /** Clicks ranked by one dimension: `GET /analytics/breakdown`. */
  breakdown(params: AnalyticsBreakdownParams & { dimension: "city"; countOnly: true }, options?: RequestOptions): Promise<AnalyticsCityCount>;
  breakdown(params: AnalyticsBreakdownParams, options?: RequestOptions): Promise<AnalyticsBreakdown>;
  breakdown(params: AnalyticsBreakdownParams, options?: RequestOptions): Promise<AnalyticsBreakdown | AnalyticsCityCount> {
    return this.#t.json("GET", "/analytics/breakdown", {
      ...options,
      query: {
        ...rangeQuery(params),
        dimension: params.dimension,
        order: params.order,
        limit: params.limit,
        by: params.by,
        category: params.category,
        countOnly: params.countOnly,
      },
    });
  }

  /** One page of individual clicks in the range, newest first: `GET /analytics/clicks`. */
  clicksPage(params: AnalyticsClicksParams, options?: RequestOptions): Promise<AnalyticsClicksPage> {
    return this.#t.json<AnalyticsClicksPage>("GET", "/analytics/clicks", {
      ...options,
      query: { ...rangeQuery(params), limit: params.limit, cursor: params.cursor },
    });
  }

  /** Every click in the range, page by page. */
  clicks(params: AnalyticsClicksParams, options?: RequestOptions): PageIterator<AnalyticsClick> {
    const { cursor, ...rest } = params;
    return new PageIterator(async (c) => {
      const page = await this.clicksPage({ ...rest, cursor: c }, options);
      return { items: page.clicks, pagination: page.pagination };
    }, cursor);
  }
}

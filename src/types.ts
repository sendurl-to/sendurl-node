/**
 * Request and response types of the SendURL REST API (`/api/v1`), written by
 * hand from the API reference and the server's validation schemas. Field
 * names are camelCase, exactly as on the wire. Responses are returned as the
 * server sent them: fields added by a newer server are kept, never stripped.
 */

// ── Shared ──────────────────────────────────────────────────────────────────

/** The `pagination` object of every list response. */
export interface Pagination {
  /** The page size used (1-10). */
  limit: number;
  /** Pass as `cursor` to read the next page; null exactly when `hasMore` is false. */
  nextCursor: string | null;
  hasMore: boolean;
  /** Rows in scope, where the server counts it cheaply (links, folders, tags, domains; analytics clicks on the first page only). */
  total?: number;
}

/** `limit` and `cursor`, accepted by every list. */
export interface PageParams {
  /** Items per page, 1-10 (default 10). */
  limit?: number;
  /** `pagination.nextCursor` of the previous page. */
  cursor?: string;
}

/** A tag colour (the palette's names). */
export type TagColor = "gray" | "red" | "orange" | "amber" | "green" | "teal" | "blue" | "purple" | "pink" | (string & {});

/** A tag as carried on a link. */
export interface TagRef {
  id: string;
  name: string;
  color: TagColor;
}

// ── Account (GET /me) ───────────────────────────────────────────────────────

export type Scope = "links:read" | "links:write" | "links:delete" | "analytics:read" | "workspace:read" | "folders:write";

export interface Account {
  /** How the request was authenticated: "key" for an API key. */
  via: "key" | "session" | (string & {});
  org: { id: string; name: string };
  /** The session's role in the org; null for an API key. */
  role: string | null;
  /** A folder-level key's folder; null for an org-level key. */
  folder: { id: string; name: string } | null;
  plan: {
    slug?: string;
    name: string;
    linksLimit: number;
    /** null = unlimited. */
    visitsLimitPerLink: number | null;
    subdomainsLimit: number;
    customDomainsLimit: number;
    /** Links with a custom preview; null = unlimited. */
    previewsLimit?: number | null;
    /** Links with a styled QR code; null = unlimited. */
    qrStylesLimit?: number | null;
    /** Links with a running A/B test; null = unlimited. */
    abTestsLimit?: number | null;
    /** Variants per A/B test. */
    abVariantsMax?: number;
  };
  usage: {
    linksUsed: number;
    linksAtVisitLimit: number;
    linksOverHalfVisitLimit: number;
    previewsUsed?: number;
    qrStylesUsed?: number;
    abTestsUsed?: number;
  };
  /** The API key making the request (never the key itself). */
  key?: {
    id: string;
    name: string;
    keyPrefix: string;
    expiresAt: string | null;
    /** null = every scope. */
    scopes: Scope[] | null;
  };
}

// ── Links ───────────────────────────────────────────────────────────────────

/**
 * QR code styling (version 1), exactly the keys the API accepts: `v`, `fg`,
 * `bg`, `dots`, `corners` (no others). Colours are `#rrggbb`; the code must be
 * dark on light with a contrast of at least 4:1.
 */
export interface QrStyle {
  v: 1;
  fg: string;
  bg: string;
  dots: "square" | "rounded" | "dots";
  corners: "square" | "rounded" | "dots";
}

/** QR styling as a client sends it: `v` may be left out (the client adds `v: 1`). */
export type QrStyleInput = Omit<QrStyle, "v"> & { v?: 1 };

/** A custom link preview shown by social and chat apps. */
export interface LinkPreview {
  v?: 1;
  /** 1-120 characters. */
  title: string;
  /** 0-300 characters. */
  description: string | null;
  /** An https URL. */
  image: string | null;
}

export type AbVariantId = "a" | "b" | "c" | "d";

export interface AbVariant {
  id: AbVariantId;
  /** An http(s) URL. */
  url: string;
  /** Integer percentage 1-99; the weights sum to 100. */
  weight: number;
}

/** An A/B test as stored on a link. */
export interface AbTest {
  v: 1;
  variants: AbVariant[];
  startedAt: string;
}

/** An A/B test as a client sends it (the server sets `v` and `startedAt`). */
export interface AbTestInput {
  v?: 1;
  /** 2-4 variants (Free: 2). */
  variants: AbVariant[];
}

/** The domain a link resolves on. */
export interface LinkDomain {
  id: string;
  hostname: string;
  /** True once the domain was removed. */
  removed: boolean;
  /** True only while the domain is live and active: the link opens only then. */
  active: boolean;
}

export interface Link {
  id: string;
  /** The link's creator (the API key's creator for a key). */
  userId: string | null;
  orgId: string | null;
  folderId: string | null;
  /** null = the snu.to short domain. Never changes. */
  domainId: string | null;
  domain: LinkDomain | null;
  slug: string;
  destinationUrl: string;
  iosUrl: string | null;
  androidUrl: string | null;
  title: string | null;
  active: boolean;
  visitsCount: number;
  /** null = unlimited. */
  visitsLimit: number | null;
  moderated: boolean;
  expiresAt: string | null;
  /** Whether visitors must type a password. The password itself is never returned to an API key. */
  passwordProtected?: boolean;
  /** True when a refund reset switched the link off. */
  limitDisabled?: boolean;
  qrStyle: QrStyle | null;
  preview: LinkPreview | null;
  abTest: AbTest | null;
  tags: TagRef[];
  /** The short URL, on the link's domain. */
  shortUrl: string;
  /** What a QR code for the link encodes (`shortUrl` + `?q`, which marks visits as scans). */
  qrUrl: string;
  createdAt: string;
  updatedAt: string;
}

/** A link in a `links.list()` page. */
export interface LinkListItem extends Link {
  totalClicks: number;
}

/** A link as `links.get()` returns it. */
export interface LinkDetail extends Link {
  totalClicks: number;
  /** Clicks that came through the QR code (a subset of `totalClicks`). */
  qrScans: number;
  /** Whether a past or running A/B test has clicks. */
  hasVariantClicks?: boolean;
}

export type LinkStatus = "active" | "disabled" | "expired" | "protected" | "limit_reached";
export type LinkSort = "created_desc" | "clicks_desc" | "clicks_asc";

/** Fields shared by create and update. */
interface LinkFields {
  /** ISO 8601 with an offset or Z, in the future, within 100 years; null = never. Pro and above. */
  expiresAt?: string | null;
  /** 6-128 characters, no leading/trailing whitespace; null = none. Pro and above. Never returned. */
  password?: string | null;
  /** Where iPhone and iPad visitors go instead (an http(s) URL or an app link); null or "" clears. */
  iosUrl?: string | null;
  /** Where Android visitors go instead (an http(s) URL or an app link); null or "" clears. */
  androidUrl?: string | null;
  /** The folder (default: the Default folder, or a folder-level key's own folder). */
  folderId?: string;
  /** Tag ids of the workspace; replaces the link's tags; null or [] removes them. */
  tagIds?: string[] | null;
  /** QR styling; null = the plain code. `v: 1` is added when left out. */
  qrStyle?: QrStyleInput | null;
  /** A custom preview; null removes it. */
  preview?: LinkPreview | null;
  /** Start or edit an A/B test; null ends it without a winner. */
  abTest?: AbTestInput | null;
}

export interface CreateLinkParams extends LinkFields {
  /** At most 255 characters. Leave it out for no title (create refuses null). */
  title?: string;
  /** Where the short link sends visitors (at most 32,768 characters). */
  destinationUrl: string;
  /** 1-256 of letters, digits, `-` and `_` (default: a random one). */
  slug?: string;
  /** A live domain of the workspace (`domains.list()`); null = snu.to. Can't be changed later. */
  domainId?: string | null;
}

export interface UpdateLinkParams extends LinkFields {
  /** At most 255 characters; null clears it (update only). */
  title?: string | null;
  /** The new destination. Pro and above. */
  destinationUrl?: string;
  /** false disables the link; true enables it again. */
  active?: boolean;
}

export interface ListLinksParams extends PageParams {
  /** Search text (title, slug, destination), at most 200 characters. */
  q?: string;
  folderId?: string;
  /** Links carrying any of these tag ids. */
  tagIds?: string[];
  /** Any of these statuses. */
  status?: LinkStatus | LinkStatus[];
  /** Default `created_desc`. The clicks sorts are approximate under live traffic: dedupe by id. */
  sort?: LinkSort;
}

export interface ExportLinksParams {
  q?: string;
  folderId?: string;
  tagIds?: string[];
  status?: LinkStatus | LinkStatus[];
}

/** One page of `GET /links`. */
export interface LinksPage {
  links: LinkListItem[];
  /** null when the scope's click count couldn't be computed quickly. */
  summary: { totalLinks: number; activeLinks: number; totalClicks: number } | null;
  usage: { linksUsed: number; linksLimit: number };
  plan: { slug?: string; name: string; linksLimit: number; visitsLimitPerLink: number | null };
  filter: { status: string | null; tagIds?: string[] | null; q: string | null };
  sort: LinkSort;
  pagination: Pagination;
}

export interface DeleteLinkResult {
  message: string;
}

/** One day of `links.stats()` (UTC), oldest first; days without clicks are left out. */
export interface LinkStatsDay {
  /** YYYY-MM-DD (UTC). */
  date: string;
  count: number;
}

/** A click as `links.clicks.*` returns it. Never the visitor's IP. */
export interface LinkClick {
  id: string;
  linkId: string;
  clickedAt: string;
  userAgent: string | null;
  referer: string | null;
  country: string | null;
  /** null on Free (`cityLocked: true`). */
  city: string | null;
  cityLocked: boolean;
  device: string | null;
  deviceVendor: string | null;
  deviceModel: string | null;
  browser: string | null;
  browserVersion: string | null;
  browserMajor: string | null;
  browserType: string | null;
  engineName: string | null;
  engineVersion: string | null;
  os: string | null;
  osVersion: string | null;
  cpuArchitecture: string | null;
  /** "qr" for a QR scan. */
  source: string | null;
  /** The A/B test variant the visitor got. */
  variant: AbVariantId | null;
}

export interface LinkClicksPage {
  clicks: LinkClick[];
  pagination: Pagination;
}

// ── Analytics ───────────────────────────────────────────────────────────────

export interface AnalyticsRangeParams {
  /** First day, YYYY-MM-DD in `tz`. Not before the plan's history (else 400 `range_outside_history`). */
  from: string;
  /** Last day (inclusive), YYYY-MM-DD in `tz`. */
  to: string;
  /** IANA time zone (default UTC). */
  tz?: string;
  /** One folder (default: the whole workspace, or a folder-level key's folder). Pass it, or linkId, to keep big workspaces fast. */
  folderId?: string;
  /** One link. */
  linkId?: string;
}

export interface AnalyticsOverviewParams extends AnalyticsRangeParams {
  /** Include the previous period (default true). */
  compare?: boolean;
}

export type AnalyticsDimension = "link" | "country" | "device" | "browser" | "os" | "referrer" | "city" | "utm" | "variant";

export interface AnalyticsBreakdownParams extends AnalyticsRangeParams {
  dimension: AnalyticsDimension;
  order?: "desc" | "asc";
  /** Rows, 1-50 (default 25). */
  limit?: number;
  /** `dimension: "utm"` only. */
  by?: "source" | "medium" | "campaign";
  /** `dimension: "referrer"` only. */
  category?: "social";
  /** `dimension: "city"` only: answer the number of cities, on every plan. */
  countOnly?: boolean;
}

export interface AnalyticsClicksParams extends AnalyticsRangeParams, PageParams {}

export interface AnalyticsRange {
  from: string;
  to: string;
  tz: string;
  days: number;
  granularity: "hour" | "day";
  start: string;
  end: string;
}

export interface AnalyticsLimits {
  historyDays: number;
  earliest: string;
}

/** What the plan withholds (true on Free). */
export interface AnalyticsLocked {
  uniqueVisitors: boolean;
  city: boolean;
  utm: boolean;
}

/** A referrer channel. */
export type ReferrerKey =
  | { kind: "qr" | "direct" | "other"; host: null; source: null; label: string }
  | { kind: "host"; host: string; source: string | null; label: string };

export interface AnalyticsLinkRef {
  id: string;
  slug: string;
  title: string | null;
  shortUrl: string;
  active: boolean;
  moderated: boolean;
  expiresAt: string | null;
  passwordProtected: boolean;
}

export interface AnalyticsKpis {
  clicks: number;
  /** null on Free. */
  uniqueVisitors: number | null;
  dailyAverage: number;
  qrScans: number;
}

export interface ValueBreakdown {
  rows: { key: string; clicks: number }[];
  unknown: number;
  rest: number;
  total: number;
}

export interface ReferrerBreakdown {
  rows: { key: ReferrerKey; clicks: number }[];
  rest: number;
  total: number;
}

interface ChangeFields {
  clicks: number;
  previousClicks: number | null;
  share: number;
  change: number | null;
}

export interface AnalyticsOverview {
  range: AnalyticsRange;
  previous: { start: string; end: string } | null;
  limits: AnalyticsLimits;
  kpis: AnalyticsKpis & { previous: AnalyticsKpis | null };
  locked: AnalyticsLocked;
  /** null with `linkId`. */
  links: { total: number; created: number; createdPrevious: number | null } | null;
  /** null with `linkId`. */
  topLinks: (ChangeFields & { link: AnalyticsLinkRef })[] | null;
  /** null with `linkId`. */
  topTags: { rows: (ChangeFields & { tag: TagRef })[]; untagged: ChangeFields } | null;
  social: { rows: (ChangeFields & { key: ReferrerKey })[]; total: number; previousTotal: number | null };
  /** Free only: whether the scope has clicks before `limits.earliest`. */
  olderClicks: boolean | null;
  series: { start: string; local: string; clicks: number }[];
  breakdowns: {
    device: ValueBreakdown;
    browser: ValueBreakdown;
    os: ValueBreakdown;
    country: ValueBreakdown;
    referrer: ReferrerBreakdown;
  };
  generatedAt: string;
}

export interface AnalyticsBreakdownRow {
  /** A string, null (unknown), a referrer key, or `{ country, city }` for `dimension: "city"`. */
  key: string | null | ReferrerKey | { country: string | null; city: string | null };
  clicks: number;
  /** null on Free. */
  uniqueVisitors: number | null;
  share: number;
  previousClicks: number;
  change: number | null;
  spark: number[];
  /** `dimension: "link"`. */
  link?: AnalyticsLinkRef;
  /** `dimension: "variant"`. */
  variant?: { url: string | null; weight: number | null };
}

export interface AnalyticsBreakdown {
  dimension: AnalyticsDimension;
  by?: "source" | "medium" | "campaign";
  category?: "social";
  order: "asc" | "desc";
  range: AnalyticsRange;
  previous: { start: string; end: string };
  limits: AnalyticsLimits;
  rows: AnalyticsBreakdownRow[];
  /** `dimension: "variant"`: the link's running test, or null. */
  abTest?: AbTest | null;
  rowCount: number;
  total: { clicks: number; uniqueVisitors: number | null };
  restClicks: number;
  locked: AnalyticsLocked;
}

/** `dimension: "city", countOnly: true`. */
export interface AnalyticsCityCount {
  dimension: "city";
  countOnly: true;
  cities: number;
  /** The busiest city's share (0..1) of clicks with a known city; null with none. */
  topCityShare: number | null;
  range: AnalyticsRange;
  limits: AnalyticsLimits;
}

export interface AnalyticsClick {
  id: string;
  linkId: string;
  slug: string;
  shortUrl: string;
  clickedAt: string;
  country: string | null;
  city: string | null;
  cityLocked: boolean;
  device: string | null;
  browser: string | null;
  os: string | null;
  referrer: ReferrerKey;
}

export interface AnalyticsClicksPage {
  clicks: AnalyticsClick[];
  pagination: Pagination;
}

// ── Folders ─────────────────────────────────────────────────────────────────

export interface Folder {
  id: string;
  name: string;
  isDefault: boolean;
  /** Live links in the folder. */
  linksCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FoldersPage {
  folders: Folder[];
  pagination: Pagination;
}

export interface CreateFolderParams {
  /** 1-100 characters, unique in the workspace ignoring case. */
  name: string;
}

// ── Tags ────────────────────────────────────────────────────────────────────

export interface Tag {
  id: string;
  name: string;
  color: TagColor;
  linksCount: number;
  createdAt: string;
}

export interface TagsPage {
  tags: Tag[];
  /** `tagsLimit` null = unlimited. */
  usage: { tagsUsed: number; tagsLimit: number | null };
  pagination: Pagination;
}

// ── Domains ─────────────────────────────────────────────────────────────────

export interface Domain {
  id: string;
  type: "subdomain" | "custom";
  /** Lower-case ASCII (punycode for an IDN). */
  hostname: string;
  hostnameUnicode: string;
  status: "pending" | "active" | "failed";
  linksCount: number;
  createdAt: string;
  verifiedAt: string | null;
  checkedAt: string | null;
  /** Custom domains only. The TXT value is null for an API key. */
  dns: {
    cname: { name: string; target: string };
    txt: { name: string; value: string | null; verified: boolean };
    advice?: string;
  } | null;
  /** Custom domains only. */
  cloudflare: { status: string | null; sslStatus: string | null; message: string | null } | null;
}

export interface DomainsPage {
  domains: Domain[];
  usage: {
    subdomains: { used: number; limit: number };
    customDomains: { used: number; limit: number };
  };
  subdomainParent?: string;
  cnameTarget?: string;
  pagination: Pagination;
}

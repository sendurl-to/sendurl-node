# SendURL for JavaScript and TypeScript

[SendURL](https://sendurl.to) is a URL shortener with click analytics, QR codes and custom domains. This is the
official client for its [REST API](https://sendurl.to/features/api) ([API reference](https://sendurl.to/docs)): create short links, read
their clicks and analytics, and manage folders, tags and domains from Node.js, Deno, Bun or an edge runtime.

- Typed requests and responses, written from the API reference
- Zero runtime dependencies (uses the platform's `fetch`)
- ESM and CommonJS, with type declarations
- Auto-pagination, typed errors, timeouts, and safe retries (reads only)

Requires Node.js 18 or later (or any runtime with a global `fetch`).

## Install

```sh
npm install sendurl
# or: pnpm add sendurl / yarn add sendurl / bun add sendurl
```

## Quick start

[Create a free SendURL account](https://console.sendurl.to/signup), then create an API key on the console's [API keys page](https://console.sendurl.to/api-keys), then:

```ts
import { SendURL } from "sendurl";

const sendurl = new SendURL({ apiKey: process.env.SENDURL_API_KEY });

const link = await sendurl.links.create({
  destinationUrl: "https://example.com/spring-sale",
  slug: "spring",
  title: "Spring sale",
});
console.log(link.shortUrl); // https://snu.to/spring

for await (const l of sendurl.links.list({ status: "active" })) {
  console.log(l.slug, l.totalClicks);
}
```

CommonJS works too:

```js
const { SendURL } = require("sendurl");
```

Keep API keys on the server. A key built into code that ships to browsers is a leaked key: every
visitor can read it.

## Configuration

```ts
const sendurl = new SendURL({
  apiKey: "snu_…", // default: process.env.SENDURL_API_KEY
  baseUrl: "https://api.sendurl.to/api/v1", // default: process.env.SENDURL_BASE_URL, else this
  timeoutMs: 30_000, // per request, the default; 0 = no timeout
  maxRetries: 2, // GET requests only, the default
  fetch: customFetch, // default: the global fetch
});
```

Every method also takes an optional last argument for that one call:

```ts
const controller = new AbortController();
await sendurl.links.get(id, { signal: controller.signal, timeoutMs: 5_000, maxRetries: 0 });
```

`apiKey` and `baseUrl` are taken from the option first, then the environment variable
(`SENDURL_API_KEY`, `SENDURL_BASE_URL`), then the default; the other settings read no environment
variable. `timeoutMs: 0` turns the timeout off. `baseUrl` must use https; plain http is accepted only for `localhost`, `127.0.0.1` and `::1` (the
key is sent with every request).

The constructor throws a `SendURLError` with code `missing_api_key` when no key is given or found,
and `invalid_argument` for a bad `baseUrl`, `timeoutMs` or `maxRetries`.

## Methods

Every request and response field is camelCase, exactly as the API sends it. Responses are returned
as the server sent them, so fields added by a newer API are there even before the types know them.

### Account

```ts
const me = await sendurl.account.get(); // GET /me
me.plan.name; // "Free", "Pro", …
me.plan.linksLimit;
me.usage.linksUsed;
me.key?.scopes; // null = every scope
```

### Links

A link can also send phones to [mobile app targets](https://sendurl.to/features/mobile-targets), [expire](https://sendurl.to/features/link-expiration) or ask for a [password](https://sendurl.to/features/password-protected-links), carry a [styled QR code](https://sendurl.to/features/qr-codes) and a [custom link preview](https://sendurl.to/features/link-previews), and split its visitors in an [A/B test](https://sendurl.to/features/ab-testing).

```ts
// Create (POST /links). Only destinationUrl is required.
const link = await sendurl.links.create({
  destinationUrl: "https://example.com",
  slug: "launch", // default: a random slug
  title: "Launch",
  folderId: "…", // default: the Default folder (or a folder-level key's folder)
  tagIds: ["…"],
  domainId: "…", // a live domain from sendurl.domains.list(); default snu.to; can't change later
  iosUrl: "myapp://launch", // iPhone and iPad visitors go here instead
  androidUrl: "https://play.google.com/store/apps/details?id=…",
  expiresAt: "2026-12-31T23:59:59Z", // Pro and above
  password: "s3cret-pass", // Pro and above; never returned
  qrStyle: { fg: "#1f2937", bg: "#ffffff", dots: "rounded", corners: "rounded" }, // v: 1 is added for you
  preview: { title: "Launch day", description: "Join us", image: "https://example.com/card.png" },
  abTest: {
    variants: [
      { id: "a", url: "https://example.com", weight: 50 },
      { id: "b", url: "https://example.com/v2", weight: 50 },
    ],
  },
});

// One link with its click totals (GET /links/:id)
const detail = await sendurl.links.get(link.id);
detail.totalClicks;
detail.qrScans;

// Every link, page by page (GET /links)
for await (const l of sendurl.links.list({
  q: "sale", // search title, slug and destination
  status: ["active", "expired"], // active | disabled | expired | protected | limit_reached
  tagIds: ["…"],
  folderId: "…",
  sort: "clicks_desc", // created_desc (default) | clicks_desc | clicks_asc
})) {
  console.log(l.shortUrl);
}

// One page, with the workspace summary and usage
const page = await sendurl.links.listPage({ limit: 10 });
page.summary?.totalClicks;
page.usage.linksUsed;
page.pagination.nextCursor;

// Change a link (PATCH /links/:id). Only the fields given change.
await sendurl.links.update(link.id, { title: "Launch (final)" });
await sendurl.links.update(link.id, { active: false }); // disable
await sendurl.links.update(link.id, { destinationUrl: "https://example.org" }); // Pro and above
await sendurl.links.update(link.id, { abTest: null }); // end a test without a winner

// End an A/B test with a winner: the destination becomes that variant's URL
await sendurl.links.pickWinner(link.id, "b"); // POST /links/:id/ab-test/winner

// Delete (DELETE /links/:id). Paid plans only: Free answers plan_upgrade_required.
await sendurl.links.delete(link.id);

// All-time clicks per UTC day, oldest first (GET /links/:id/stats)
const days = await sendurl.links.stats(link.id); // [{ date: "2026-11-01", count: 12 }, …]
```

#### A link's clicks

```ts
for await (const click of sendurl.links.clicks.list(link.id)) {
  console.log(click.clickedAt, click.country, click.device, click.source); // source "qr" for a QR scan
}
const clicksPage = await sendurl.links.clicks.listPage(link.id, { limit: 10 });
const click = await sendurl.links.clicks.get(link.id, clickId);
```

A click never includes the visitor's IP address. On the Free plan `city` is `null` and `cityLocked`
is `true`.

#### CSV export

`links.export()` streams every matching link as a [CSV export](https://sendurl.to/features/export) (UTF-8 with a byte order mark). It takes the
same filters as `list()` (`q`, `status`, `tagIds`, `folderId`) and is not paginated.

```ts
import { once } from "node:events";
import { createWriteStream } from "node:fs";

const csv = await sendurl.links.export({ status: "active" });
const file = createWriteStream("links.csv");
const reader = csv.getReader();
for (;;) {
  const { done, value } = await reader.read();
  if (done) break;
  if (!file.write(value)) await once(file, "drain");
}
file.end();
await once(file, "finish");
```

### Analytics

[Analytics](https://sendurl.to/features/link-analytics) cover a date range (`from` and `to` as `YYYY-MM-DD`, inclusive, in `tz`), limited to your
plan's history (Free: today and the 7 days before it). Scope them to a `folderId` or a `linkId`, or
leave both out to read the whole workspace.

```ts
const overview = await sendurl.analytics.overview({
  from: "2026-11-01",
  to: "2026-11-07",
  tz: "Europe/Paris", // default UTC
  compare: true, // include the previous period (default)
});
overview.kpis.clicks;
overview.series; // [{ start, local, clicks }, …]
overview.topLinks;

const countries = await sendurl.analytics.breakdown({
  from: "2026-11-01",
  to: "2026-11-07",
  dimension: "country", // link | country | device | browser | os | referrer | city | utm | variant
  limit: 10, // 1-50, default 25
});
// city and utm are Pro and above; utm takes by: "source" | "medium" | "campaign";
// referrer takes category: "social"; variant needs linkId.
const cities = await sendurl.analytics.breakdown({ from, to, dimension: "city", countOnly: true }); // every plan

for await (const click of sendurl.analytics.clicks({ from: "2026-11-01", to: "2026-11-07" })) {
  console.log(click.slug, click.referrer.label);
}
const first = await sendurl.analytics.clicksPage({ from: "2026-11-01", to: "2026-11-07" });
first.pagination.total; // the range's click count (first page only)
```

The `utm` breakdown reads the [UTM parameters](https://sendurl.to/features/utm) in each link's destination URL; the free [UTM builder](https://sendurl.to/tools/utm-builder) writes them for you.

Analytics are shared capacity: send these requests one after another, not in parallel. When they are
busy the API answers 503 `analytics_unavailable` with `Retry-After`, which the client retries for you.

### Folders

Org-level keys only (a folder-level key gets 403 `project_key_forbidden`).

```ts
for await (const folder of sendurl.folders.list()) console.log(folder.name, folder.linksCount);
const folders = await sendurl.folders.listPage();
const folder = await sendurl.folders.create({ name: "Campaigns" }); // 409 project_name_taken if used
```

### Tags

Read only for API keys ([tags](https://sendurl.to/features/folders-and-tags) are managed in the console).

```ts
const tags = await sendurl.tags.list().toArray();
const tagsPage = await sendurl.tags.listPage(); // tagsPage.usage: { tagsUsed, tagsLimit }
```

### Domains

Read only for API keys: [custom domains](https://sendurl.to/features/custom-domains) are added in the console. Answers 503 `domains_unavailable` while custom domains are switched off.

```ts
for await (const domain of sendurl.domains.list()) console.log(domain.hostname, domain.status);
const domainsPage = await sendurl.domains.listPage();
const domain = await sendurl.domains.get(domainId);
```

## Pagination

Every list is cursor-paginated by the API, at most 10 items per page.

- `list(params)` returns an async iterable over **every** item. It fetches the next page only when
  you reach it, so `break` stops the requests. `.toArray()` collects everything.
- `listPage(params)` returns one page as the API sends it, including `pagination: { limit,
  nextCursor, hasMore, total? }` and any extra fields (`summary`, `usage`, …). Pass `nextCursor` back
  as `cursor` to read the next page.

```ts
let cursor: string | undefined;
do {
  const page = await sendurl.links.listPage({ cursor });
  for (const link of page.links) console.log(link.slug);
  cursor = page.pagination.nextCursor ?? undefined;
} while (cursor);
```

## Errors

Every error the client raises is a `SendURLError` (the one exception is a call you cancel with
`signal`, below). HTTP errors carry the API's error body:

| Property | Meaning |
|---|---|
| `status` | HTTP status (undefined for connection errors and timeouts) |
| `code` | The API's stable error code, e.g. `slug_taken`. Branch on this, never on `message`. |
| `message` | A sentence for a person |
| `issues` | Validation issues on a `validation_error` (`[{ path, message, … }]`) |
| `body` | The full parsed body, with extra fields such as `limit`, `current`, `feature`, `requiredPlan` |
| `retryAfter` | Seconds to wait, from `Retry-After` (or the body's `retryAfterSeconds`) |

| Class | When |
|---|---|
| `BadRequestError` | 400: `validation_error`, `range_outside_history`, … |
| `AuthenticationError` | 401: `missing_token`, `invalid_token`, `invalid_api_key` |
| `PermissionDeniedError` | 403: `insufficient_scope`, `plan_upgrade_required` (a [paid plan](https://sendurl.to/pricing) feature), `link_limit_reached`, … |
| `NotFoundError` | 404: `link_not_found`, `click_not_found`, `domain_not_found`, … |
| `ConflictError` | 409: `slug_taken`, `project_name_taken`, `domain_not_active` |
| `UnprocessableEntityError` | 422: `unsafe_destination`, `too_many_urls` |
| `RateLimitError` | 429 |
| `InternalServerError` | any 5xx |
| `ServiceUnavailableError` | 503 (also an `InternalServerError`): `analytics_unavailable`, `export_unavailable`, `domains_unavailable` |
| `ConnectionError` | no HTTP answer (DNS, refused or reset connection), or a redirect (`redirect_refused`) |
| `TimeoutError` | no answer within `timeoutMs` |

```ts
import { ConflictError, PermissionDeniedError, SendURLError } from "sendurl";

try {
  await sendurl.links.create({ destinationUrl: "https://example.com", slug: "launch" });
} catch (error) {
  if (error instanceof ConflictError && error.code === "slug_taken") {
    // pick another slug
  } else if (error instanceof PermissionDeniedError && error.code === "plan_upgrade_required") {
    console.log("Needs plan:", (error.body as { requiredPlan?: string }).requiredPlan);
  } else if (error instanceof SendURLError) {
    console.error(error.status, error.code, error.message);
  } else {
    throw error;
  }
}
```

A non-JSON error body (from a proxy, say) still gives a `SendURLError` with the right class,
`code: "unknown_error"` and the raw text in `body`. The API key never appears in an error, in
`String(client)` or in `JSON.stringify(client)`.

## Retries and timeouts

- Only **GET** requests are retried: on network errors, timeouts, 429, 502, 503 and 504, up to
  `maxRetries` times (default 2). The wait is the `Retry-After` the API sent (at most 60 s), else
  exponential backoff with jitter (0.5 s, 1 s, 2 s, … up to 8 s).
- **POST, PATCH and DELETE are never retried.** The API has no idempotency key, so a retried create
  could make a second link. If a write fails with a `ConnectionError` or `TimeoutError`, check
  (for example with `links.list({ q: slug })`) before trying again.
- Each attempt has its own `timeoutMs` (default 30 s; `0` turns it off). For `links.export()` it covers the wait for
  the response to start, then works as an idle timeout during the download: no data for `timeoutMs`
  errors the stream with a `TimeoutError`. A long download that keeps moving is never cut off.
- Pass `signal` to cancel a call, retries included. Aborting rejects the call with the signal's
  abort reason (what you passed to `controller.abort(reason)`, else the runtime's `AbortError`
  `DOMException`), not a `SendURLError`, and nothing is retried. For `links.export()` the signal also
  cancels the download: aborting it errors the stream with the same reason.
- Redirects are never followed (a redirect could send the key elsewhere or turn a POST into a GET):
  one becomes a `ConnectionError` with code `redirect_refused`.

## Rate limits

The API allows about 50 requests per 10 seconds per IP address, then answers 429 for 10 seconds.
GET requests are retried after the wait; spread out bulk writes.

## Local development

Point the client at a local SendURL platform:

```ts
const sendurl = new SendURL({ apiKey: "snu_…", baseUrl: "http://localhost:1911/api/v1" });
// or: SENDURL_BASE_URL=http://localhost:1911/api/v1 in the environment
```

Working on this package:

```sh
pnpm install
pnpm lint
pnpm typecheck
pnpm test      # unit tests (mocked fetch)
pnpm build     # dist/ (ESM, CJS, .d.ts)

# Integration tests against a real platform (create, read, update and delete a link):
SENDURL_BASE_URL=http://localhost:1911/api/v1 SENDURL_API_KEY=snu_… pnpm test:integration
```

The integration suite is skipped unless both variables are set. Use a test workspace: it creates one
link and deletes it (on the Free plan, where deleting is a paid feature, it disables it instead).

## Releasing

For maintainers. Releases are published from GitHub, never from a laptop:

1. Bump the version in both `package.json` and `src/version.ts` (semver; it is the `User-Agent`
   the client sends), and add its section to `CHANGELOG.md` (`## [x.y.z] - YYYY-MM-DD`). A test
   fails when the two versions differ, and the workflow runs the tests before publishing.
2. Merge to `main`.
3. The Release workflow (`.github/workflows/release.yml`) runs on any `package.json` change on
   `main`. If that exact version isn't on npm yet, it runs lint, typecheck, tests and build, then
   publishes it with provenance, and creates the `vx.y.z` tag on that commit with a GitHub Release
   whose notes are the version's CHANGELOG section. A prerelease (`x.y.z-beta.1`) is published under
   the npm dist-tag `next` (so `npm install sendurl` keeps getting the latest stable) and marked as a
   prerelease on GitHub. A version already on npm is not published again, so other `package.json`
   edits publish nothing.

It can also be started by hand (Actions → Release → Run workflow, on `main`). When the version is
already on npm but has no GitHub Release yet (a failed run, or a version published by hand), the
run creates it on the commit npm recorded for that version (its `gitHead`), never on the current
`main`. Without a `gitHead` that is a commit of this repository, it only warns.

Releases run from `main` only. The npm token is the secret `NPM_TOKEN` of the `npm` environment,
whose deployment branch policy allows only `main`.

## Links

- [SendURL website](https://sendurl.to): the URL shortener this SDK talks to
- [API reference](https://sendurl.to/docs): every endpoint, field and error code
- [Plans and pricing](https://sendurl.to/pricing): limits and the features each plan includes
- [Free URL shortener](https://sendurl.to/free-url-shortener): shorten a link without an account
- [Free link tools](https://sendurl.to/tools): a [UTM builder](https://sendurl.to/tools/utm-builder), a [QR code generator](https://sendurl.to/tools/qr-code-generator) and more
- [Guides](https://sendurl.to/guides) and the [SendURL blog](https://sendurl.to/blog)
- [SendURL console](https://console.sendurl.to): your links, analytics and API keys

## License

MIT. Copyright (c) 2026 DRG Technologies and Consultancy.

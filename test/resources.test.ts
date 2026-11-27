import { describe, expect, it } from "vitest";
import { VERSION } from "../src/index.js";
import { API_KEY, BASE, client, json, mockFetch, page } from "./helpers.js";

const LINK_ID = "11111111-1111-4111-8111-111111111111";
const CLICK_ID = "22222222-2222-4222-8222-222222222222";
const DOMAIN_ID = "33333333-3333-4333-8333-333333333333";
const FOLDER_ID = "44444444-4444-4444-8444-444444444444";
const TAG_ID = "55555555-5555-4555-8555-555555555555";

function only(calls: ReturnType<typeof mockFetch>["calls"]) {
  expect(calls).toHaveLength(1);
  return calls[0]!;
}

describe("request basics", () => {
  it("sends the key, Accept, User-Agent and joins the base URL", async () => {
    const m = mockFetch(json({ via: "key" }));
    await client(m.fetch, { baseUrl: `${BASE}/` }).account.get();
    const c = only(m.calls);
    expect(c.method).toBe("GET");
    expect(c.url.toString()).toBe(`${BASE}/me`);
    expect(c.headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(c.headers.accept).toBe("application/json");
    expect(c.headers["user-agent"]).toBe(`sendurl-node/${VERSION}`);
    expect(c.headers["content-type"]).toBeUndefined();
  });

  it("defaults to the production base URL", async () => {
    const m = mockFetch(json({}));
    await client(m.fetch, { baseUrl: undefined }).account.get();
    expect(only(m.calls).url.toString()).toBe("https://api.sendurl.to/api/v1/me");
  });

  it("encodes ids in paths", async () => {
    const m = mockFetch(json({}));
    await client(m.fetch).links.get("a/b?c");
    expect(only(m.calls).url.pathname).toBe("/api/v1/links/a%2Fb%3Fc");
  });

  it("refuses an empty id without a request", async () => {
    const m = mockFetch(json({}));
    expect(() => client(m.fetch).links.get("")).toThrow(/non-empty/);
    expect(m.calls).toHaveLength(0);
  });
});

describe("links", () => {
  it("create: POST /links with the JSON body", async () => {
    const m = mockFetch(json({ id: LINK_ID, slug: "launch" }, 201));
    const body = {
      destinationUrl: "https://example.com",
      slug: "launch",
      title: "Launch",
      tagIds: [TAG_ID],
      folderId: FOLDER_ID,
      domainId: null,
      abTest: { variants: [{ id: "a" as const, url: "https://example.com", weight: 50 }, { id: "b" as const, url: "https://example.org", weight: 50 }] },
    };
    const link = await client(m.fetch).links.create(body);
    const c = only(m.calls);
    expect(c.method).toBe("POST");
    expect(c.url.pathname).toBe("/api/v1/links");
    expect(c.headers["content-type"]).toBe("application/json");
    expect(c.body).toEqual(body);
    expect(link.slug).toBe("launch");
  });

  it("listPage: GET /links with every filter", async () => {
    const m = mockFetch(page("links", [{ id: LINK_ID }], null, { summary: null }));
    const res = await client(m.fetch).links.listPage({
      q: "spring sale",
      folderId: FOLDER_ID,
      tagIds: [TAG_ID, "t2"],
      status: ["active", "expired"],
      sort: "clicks_desc",
      limit: 5,
      cursor: "abc",
    });
    const c = only(m.calls);
    expect(c.method).toBe("GET");
    expect(c.url.pathname).toBe("/api/v1/links");
    expect(Object.fromEntries(c.url.searchParams)).toEqual({
      q: "spring sale",
      folderId: FOLDER_ID,
      tagIds: `${TAG_ID},t2`,
      status: "active,expired",
      sort: "clicks_desc",
      limit: "5",
      cursor: "abc",
    });
    expect(res.links).toHaveLength(1);
    expect(res.summary).toBeNull();
  });

  it("listPage: a single status and no filters", async () => {
    const m = mockFetch(page("links", [], null));
    await client(m.fetch).links.listPage({ status: "disabled" });
    expect(only(m.calls).url.search).toBe("?status=disabled");
    await client(m.fetch).links.listPage();
    expect(m.calls[1]!.url.search).toBe("");
  });

  it("get, update, delete, stats, pickWinner", async () => {
    const m = mockFetch(json({ id: LINK_ID }));
    const c = client(m.fetch);
    await c.links.get(LINK_ID);
    await c.links.update(LINK_ID, { title: "New", active: false, expiresAt: null });
    await c.links.delete(LINK_ID);
    await c.links.stats(LINK_ID);
    await c.links.pickWinner(LINK_ID, "b");
    expect(m.calls.map((x) => `${x.method} ${x.url.pathname}`)).toEqual([
      `GET /api/v1/links/${LINK_ID}`,
      `PATCH /api/v1/links/${LINK_ID}`,
      `DELETE /api/v1/links/${LINK_ID}`,
      `GET /api/v1/links/${LINK_ID}/stats`,
      `POST /api/v1/links/${LINK_ID}/ab-test/winner`,
    ]);
    expect(m.calls[1]!.body).toEqual({ title: "New", active: false, expiresAt: null });
    expect(m.calls[2]!.body).toBeUndefined();
    expect(m.calls[4]!.body).toEqual({ variantId: "b" });
  });

  it("stats returns the array of days", async () => {
    const m = mockFetch(json([{ date: "2026-11-01", count: 3 }]));
    expect(await client(m.fetch).links.stats(LINK_ID)).toEqual([{ date: "2026-11-01", count: 3 }]);
  });

  it("clicks.listPage, clicks.get", async () => {
    const m = mockFetch(page("clicks", [{ id: CLICK_ID }], null));
    const c = client(m.fetch);
    const res = await c.links.clicks.listPage(LINK_ID, { limit: 3, cursor: "cur" });
    expect(res.clicks[0]!.id).toBe(CLICK_ID);
    await c.links.clicks.get(LINK_ID, CLICK_ID);
    expect(m.calls[0]!.url.pathname).toBe(`/api/v1/links/${LINK_ID}/clicks`);
    expect(m.calls[0]!.url.search).toBe("?limit=3&cursor=cur");
    expect(m.calls[1]!.url.pathname).toBe(`/api/v1/links/${LINK_ID}/clicks/${CLICK_ID}`);
  });

  it("clicks.list iterates every page", async () => {
    const m = mockFetch(page("clicks", [{ id: "c1" }, { id: "c2" }], "n1"), page("clicks", [{ id: "c3" }], null));
    const ids: string[] = [];
    for await (const click of client(m.fetch).links.clicks.list(LINK_ID)) ids.push(click.id);
    expect(ids).toEqual(["c1", "c2", "c3"]);
    expect(m.calls[1]!.url.searchParams.get("cursor")).toBe("n1");
  });

  it("export streams the CSV with Accept: text/csv and the filters", async () => {
    const csv = '﻿"id","short_url"\r\n"1","https://snu.to/a"\r\n';
    const m = mockFetch(new Response(csv, { status: 200, headers: { "content-type": "text/csv; charset=utf-8" } }));
    const stream = await client(m.fetch).links.export({ status: "active", q: "x", folderId: FOLDER_ID, tagIds: [TAG_ID] });
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await new Response(stream).arrayBuffer());
    expect(text).toBe(csv);
    const c = only(m.calls);
    expect(c.url.pathname).toBe("/api/v1/links/export.csv");
    expect(c.headers.accept).toBe("text/csv");
    expect(Object.fromEntries(c.url.searchParams)).toEqual({ status: "active", q: "x", folderId: FOLDER_ID, tagIds: TAG_ID });
  });

  it("export turns a JSON error into an error", async () => {
    const m = mockFetch(json({ error: "export_unavailable", message: "Busy", retryAfterSeconds: 5 }, 503, { "retry-after": "5" }));
    await expect(client(m.fetch).links.export()).rejects.toMatchObject({ status: 503, code: "export_unavailable", retryAfter: 5 });
  });
});

describe("pagination", () => {
  it("list follows nextCursor across pages and keeps the filters", async () => {
    const m = mockFetch(
      page("links", [{ id: "l1" }, { id: "l2" }], "cur1"),
      page("links", [{ id: "l3" }], "cur2"),
      page("links", [{ id: "l4" }], null),
    );
    const ids: string[] = [];
    for await (const link of client(m.fetch).links.list({ status: "active", limit: 2 })) ids.push(link.id);
    expect(ids).toEqual(["l1", "l2", "l3", "l4"]);
    expect(m.calls.map((c) => c.url.searchParams.get("cursor"))).toEqual([null, "cur1", "cur2"]);
    expect(m.calls.every((c) => c.url.searchParams.get("status") === "active" && c.url.searchParams.get("limit") === "2")).toBe(true);
  });

  it("stops fetching when the loop breaks", async () => {
    const m = mockFetch(page("links", [{ id: "l1" }, { id: "l2" }], "cur1"), page("links", [{ id: "l3" }], null));
    for await (const link of client(m.fetch).links.list()) {
      if (link.id === "l1") break;
    }
    expect(m.calls).toHaveLength(1);
  });

  it("starts from a given cursor and toArray collects everything", async () => {
    const m = mockFetch(page("tags", [{ id: "t2" }], "c2"), page("tags", [{ id: "t3" }], null));
    const all = await client(m.fetch).tags.list({ cursor: "c1" }).toArray();
    expect(all.map((t) => t.id)).toEqual(["t2", "t3"]);
    expect(m.calls[0]!.url.searchParams.get("cursor")).toBe("c1");
  });

  it("an empty list yields nothing", async () => {
    const m = mockFetch(page("domains", [], null));
    expect(await client(m.fetch).domains.list().toArray()).toEqual([]);
  });

  it("never loops on a repeated cursor", async () => {
    const m = mockFetch(page("folders", [{ id: "f1" }], "same"));
    const all = await client(m.fetch).folders.list().toArray();
    expect(all).toHaveLength(2);
    expect(m.calls).toHaveLength(2);
  });
});

describe("analytics", () => {
  const range = { from: "2026-11-01", to: "2026-11-07", tz: "Europe/Paris", folderId: FOLDER_ID, linkId: LINK_ID };

  it("overview", async () => {
    const m = mockFetch(json({ kpis: { clicks: 1 } }));
    await client(m.fetch).analytics.overview({ ...range, compare: false });
    const c = only(m.calls);
    expect(c.url.pathname).toBe("/api/v1/analytics/overview");
    expect(Object.fromEntries(c.url.searchParams)).toEqual({ ...range, compare: "false" });
  });

  it("breakdown with every parameter", async () => {
    const m = mockFetch(json({ rows: [] }));
    await client(m.fetch).analytics.breakdown({ from: "2026-11-01", to: "2026-11-07", dimension: "utm", by: "campaign", order: "asc", limit: 50 });
    const c = only(m.calls);
    expect(c.url.pathname).toBe("/api/v1/analytics/breakdown");
    expect(Object.fromEntries(c.url.searchParams)).toEqual({
      from: "2026-11-01",
      to: "2026-11-07",
      dimension: "utm",
      by: "campaign",
      order: "asc",
      limit: "50",
    });
  });

  it("breakdown countOnly and category", async () => {
    const m = mockFetch(json({ dimension: "city", countOnly: true, cities: 4 }));
    const c = client(m.fetch);
    const count = await c.analytics.breakdown({ from: "2026-11-01", to: "2026-11-07", dimension: "city", countOnly: true });
    expect(count.cities).toBe(4);
    await c.analytics.breakdown({ from: "2026-11-01", to: "2026-11-07", dimension: "referrer", category: "social" });
    expect(m.calls[0]!.url.searchParams.get("countOnly")).toBe("true");
    expect(m.calls[1]!.url.searchParams.get("category")).toBe("social");
  });

  it("clicksPage and clicks iteration", async () => {
    const m = mockFetch(page("clicks", [{ id: "a" }], "n"), page("clicks", [{ id: "b" }], null));
    const ids = (await client(m.fetch).analytics.clicks({ ...range, limit: 1 }).toArray()).map((c) => c.id);
    expect(ids).toEqual(["a", "b"]);
    expect(m.calls[0]!.url.pathname).toBe("/api/v1/analytics/clicks");
    expect(Object.fromEntries(m.calls[0]!.url.searchParams)).toEqual({ ...range, limit: "1" });
    expect(m.calls[1]!.url.searchParams.get("cursor")).toBe("n");

    const m2 = mockFetch(page("clicks", [], null));
    await client(m2.fetch).analytics.clicksPage({ from: "2026-11-01", to: "2026-11-01", cursor: "x" });
    expect(m2.calls[0]!.url.search).toBe("?from=2026-11-01&to=2026-11-01&cursor=x");
  });
});

describe("folders, tags, domains, account", () => {
  it("folders.listPage and create", async () => {
    const m = mockFetch(page("folders", [{ id: FOLDER_ID }], null));
    const c = client(m.fetch);
    await c.folders.listPage({ limit: 10 });
    await c.folders.create({ name: "Campaigns" });
    expect(m.calls[0]!.url.pathname).toBe("/api/v1/folders");
    expect(m.calls[0]!.url.search).toBe("?limit=10");
    expect(m.calls[1]!.method).toBe("POST");
    expect(m.calls[1]!.url.pathname).toBe("/api/v1/folders");
    expect(m.calls[1]!.body).toEqual({ name: "Campaigns" });
  });

  it("tags.listPage", async () => {
    const m = mockFetch(page("tags", [], null, { usage: { tagsUsed: 0, tagsLimit: 5 } }));
    const res = await client(m.fetch).tags.listPage({ cursor: "c" });
    expect(only(m.calls).url.toString()).toBe(`${BASE}/tags?cursor=c`);
    expect(res.usage.tagsLimit).toBe(5);
  });

  it("domains.listPage and get", async () => {
    const m = mockFetch(page("domains", [], null));
    const c = client(m.fetch);
    await c.domains.listPage({ limit: 2 });
    await c.domains.get(DOMAIN_ID);
    expect(m.calls[0]!.url.toString()).toBe(`${BASE}/domains?limit=2`);
    expect(m.calls[1]!.url.toString()).toBe(`${BASE}/domains/${DOMAIN_ID}`);
  });

  it("account.get keeps unknown fields", async () => {
    const m = mockFetch(json({ via: "key", somethingNew: 1 }));
    const me = await client(m.fetch).account.get();
    expect((me as unknown as Record<string, unknown>).somethingNew).toBe(1);
  });
});

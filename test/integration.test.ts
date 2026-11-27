/**
 * Runs against a real SendURL platform. Skipped unless both are set:
 *
 *   SENDURL_BASE_URL=http://localhost:1911/api/v1 SENDURL_API_KEY=snu_… pnpm test:integration
 *
 * It creates one link and deletes it at the end (on Free, where delete is a
 * paid feature, it disables the link instead). Use a test workspace.
 */
import { describe, expect, it } from "vitest";
import { BadRequestError, NotFoundError, PermissionDeniedError, SendURL, type Link } from "../src/index.js";

const baseUrl = process.env.SENDURL_BASE_URL;
const apiKey = process.env.SENDURL_API_KEY;
const enabled = Boolean(baseUrl && apiKey);

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

describe.skipIf(!enabled)("integration (real platform)", () => {
  const client = new SendURL({ apiKey: apiKey ?? "unused", baseUrl: baseUrl ?? "http://unused", timeoutMs: 20_000 });
  const slug = `sdk-node-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  let link: Link | undefined;

  it("account.get", async () => {
    const me = await client.account.get();
    expect(me.org.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(me.plan.name).toBeTruthy();
    expect(me.key?.keyPrefix).toBeTruthy();
  });

  it("links.create", async () => {
    link = await client.links.create({ destinationUrl: "https://example.com/?utm_source=sdk-node", slug, title: "SDK test" });
    expect(link.slug).toBe(slug);
    expect(link.shortUrl).toContain(slug);
    expect(link.qrUrl).toBe(`${link.shortUrl}?q`);
  });

  it("links.get", async () => {
    const detail = await client.links.get(link!.id);
    expect(detail.id).toBe(link!.id);
    expect(detail.totalClicks).toBe(0);
    expect(detail).not.toHaveProperty("password");
  });

  it("links.list finds it by iterating", async () => {
    let found = false;
    for await (const l of client.links.list({ q: slug })) {
      if (l.id === link!.id) {
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
    const first = await client.links.listPage({ limit: 1 });
    expect(first.links.length).toBeLessThanOrEqual(1);
    expect(first.pagination.limit).toBe(1);
  });

  it("links.update title", async () => {
    const updated = await client.links.update(link!.id, { title: "SDK test (renamed)" });
    expect(updated.title).toBe("SDK test (renamed)");
  });

  it("links.stats", async () => {
    const days = await client.links.stats(link!.id);
    expect(Array.isArray(days)).toBe(true);
  });

  it("links.clicks.list", async () => {
    const clicks = await client.links.clicks.list(link!.id).toArray();
    expect(clicks).toEqual([]);
  });

  it("analytics.overview", async () => {
    const overview = await client.analytics.overview({ from: today(), to: today(), linkId: link!.id });
    expect(typeof overview.kpis.clicks).toBe("number");
    expect(overview.range.from).toBe(today());
  });

  it("folders.list", async () => {
    try {
      const folders = await client.folders.list().toArray();
      expect(folders.some((f) => f.isDefault)).toBe(true);
    } catch (error) {
      // A folder-level key can't list folders.
      expect(error).toBeInstanceOf(PermissionDeniedError);
      expect((error as PermissionDeniedError).code).toBe("project_key_forbidden");
    }
  });

  it("tags.list", async () => {
    const page = await client.tags.listPage();
    expect(Array.isArray(page.tags)).toBe(true);
    expect(typeof page.usage.tagsUsed).toBe("number");
  });

  it("404 on a random uuid", async () => {
    const err = await client.links.get("00000000-0000-4000-8000-000000000000").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundError);
    expect((err as NotFoundError).code).toBe("link_not_found");
  });

  it("400 on a validation error", async () => {
    const err = await client.links.create({ destinationUrl: "https://example.com", slug: "bad slug!" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestError);
    expect((err as BadRequestError).code).toBe("validation_error");
    expect((err as BadRequestError).issues?.[0]?.path).toContain("slug");
  });

  it("links.delete (Free: plan_upgrade_required, then disable)", async () => {
    try {
      const res = await client.links.delete(link!.id);
      expect(res.message).toBeTruthy();
      await expect(client.links.get(link!.id)).rejects.toBeInstanceOf(NotFoundError);
    } catch (error) {
      expect(error).toBeInstanceOf(PermissionDeniedError);
      expect((error as PermissionDeniedError).code).toBe("plan_upgrade_required");
      const disabled = await client.links.update(link!.id, { active: false });
      expect(disabled.active).toBe(false);
    }
  });
});

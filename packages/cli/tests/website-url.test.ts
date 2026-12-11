import { describe, expect, it } from "vitest";
import { parseManifest } from "../src/sync/manifest.js";
import { buildPayload } from "../src/sync/payload.js";
import { computeDiff } from "../src/sync/diff.js";
import type { RemoteProject } from "../src/sync/client.js";

const manifest = (extra: Record<string, unknown> = {}) =>
  parseManifest(JSON.stringify({ project_slug: "docs", name: "Docs", chapters: [], ...extra }));
const payload = (extra?: Record<string, unknown>) => buildPayload(manifest(extra), ".", {}, new Map() as never);

const diffs = (extra: Record<string, unknown>, website_url: string | null) =>
  computeDiff({
    manifest: manifest(extra),
    remote: { name: "Docs", subtitle: "", translations: null, website_url, chapters: [] } as unknown as RemoteProject,
    remoteArticles: new Map(),
    remoteImages: [],
    localImages: null,
    localTexts: new Map(),
    localDocs: new Map(),
    localChapterBodies: new Map(),
    remoteChapterBodies: new Map(),
    localFiles: new Map(),
  }).diffs;

describe("website_url in sync.json", () => {
  it("is sent only when declared", async () => {
    expect(await payload({ website_url: "https://example.com" })).toMatchObject({ website_url: "https://example.com" });
    expect(await payload({ website_url: "" })).toMatchObject({ website_url: "" });
    expect(await payload()).not.toHaveProperty("website_url");
  });

  it("must be an http(s) URL", () => {
    for (const bad of ["javascript:alert(1)", "example.com", "https://"]) {
      expect(() => manifest({ website_url: bad })).toThrow(/website_url: must be an http\(s\) URL/);
    }
  });

  it("is reported by diff when declared and different", () => {
    expect(diffs({ website_url: "https://example.com" }, null)).toHaveLength(1);
    expect(diffs({ website_url: "https://example.com" }, "https://example.com")).toEqual([]);
    expect(diffs({ website_url: "" }, null)).toEqual([]);
    expect(diffs({}, "https://example.com")).toEqual([]);
  });
});

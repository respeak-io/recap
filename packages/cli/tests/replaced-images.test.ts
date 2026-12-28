import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { diff, push } from "../src/sync/index.js";
import type { SyncPayload } from "../src/sync/payload.js";
import { markdownToTiptapRaw } from "../src/markdown/markdown-to-tiptap.js";

// A fake v1 API that keeps images and content across calls, so a test can push,
// change a file and look at what the next diff/push makes of it.
interface StoredImage {
  id: string; filename: string; url: string; bytes: string;
  sha256: string | null; alt_text: string; width: number; height: number;
}
interface StoredArticle { slug: string; language: string; title: string; order: number; content_json: unknown; content_text: string }
interface StoredChapter { slug: string; title: string; order: number; content_json: unknown; articles: StoredArticle[] }

const CDN = "https://cdn.example/assets/";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let dir: string;
let images: StoredImage[]; // newest first, like the API
let chapters: StoredChapter[];
let uploads: string[];
let downloads: string[];
let deletes: string[];
let cdnDown: boolean;
let nextId: number;

function addImage(filename: string, bytes: string, extra: Partial<StoredImage> = {}): StoredImage {
  const id = `img${++nextId}`;
  const img = { id, filename, url: `${CDN}${id}.png`, bytes, sha256: sha(bytes), alt_text: "", width: 1, height: 1, ...extra };
  images.unshift(img);
  return img;
}

function store(body: SyncPayload) {
  for (const c of body.chapters) {
    let ch = chapters.find((x) => x.slug === c.slug);
    if (!ch) chapters.push((ch = { slug: c.slug, title: c.title, order: c.order, content_json: null, articles: [] }));
    for (const a of c.articles) {
      const { doc, text } = markdownToTiptapRaw(a.content);
      const row = { slug: a.slug, language: a.language, title: a.title, order: a.order, content_json: doc, content_text: text };
      ch.articles = [...ch.articles.filter((x) => x.slug !== a.slug), row];
    }
  }
}

const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  if (String(input).startsWith(CDN)) {
    downloads.push(String(input));
    const img = images.find((i) => i.url === String(input));
    return cdnDown || !img ? new Response("", { status: 503 }) : new Response(img.bytes);
  }
  const p = new URL(String(input)).pathname.replace(/^\/api\/v1\/projects\/docs/, "");
  const method = init?.method ?? "GET";

  if (p === "/media/images" && method === "GET") return json({ images: images.map((i) => ({ ...i, bytes: undefined })) });
  if (p === "/media/images" && method === "POST") {
    const file = (init!.body as FormData).get("file") as File;
    uploads.push(file.name);
    const img = addImage(file.name, await file.text());
    return json({ imageId: img.id, url: img.url, filename: img.filename }, 201);
  }
  if (p === "/media/images/batch-delete") {
    const { ids } = JSON.parse(String(init!.body)) as { ids: string[] };
    deletes.push(...ids);
    images = images.filter((i) => !ids.includes(i.id));
    return json({ deleted: ids, errors: [] });
  }
  if (p.startsWith("/media/images/") && method === "PATCH") {
    const img = images.find((i) => i.id === p.split("/").pop())!;
    return json(Object.assign(img, JSON.parse(String(init!.body))));
  }
  if (p === "/sync") {
    store(JSON.parse(String(init!.body)));
    return json({ chapters: { created: 0, updated: 0, deleted: 0 }, articles: { created: 0, updated: 0, deleted: 0 } });
  }
  if (p === "") return json({ name: "", subtitle: "", translations: null, chapters });
  const ch = p.match(/^\/chapters\/(.+)$/);
  if (ch) return json(chapters.find((c) => c.slug === ch[1]));
  const art = p.match(/^\/articles\/(.+)$/);
  if (art) return json(chapters.flatMap((c) => c.articles).find((a) => a.slug === art[1]));
  return json({ error: `unexpected ${method} ${p}` }, 500);
});

const opts = () => ({ docsDir: dir, url: "https://recap.test", apiKey: "k" });
const media = (file: string, bytes: string) => writeFileSync(path.join(dir, "media", file), bytes);
const drift = async () => (await diff(opts())).report.diffs;
const published = () => JSON.stringify(chapters);

beforeEach(async () => {
  [images, chapters, uploads, downloads, deletes, cdnDown, nextId] = [[], [], [], [], [], false, 0];
  vi.stubGlobal("fetch", fetchMock);
  dir = mkdtempSync(path.join(os.tmpdir(), "recap-replaced-"));
  for (const d of ["en", "media"]) mkdirSync(path.join(dir, d));
  media("a.png", "a1");
  media("b.png", "b1");
  writeFileSync(path.join(dir, "en/one.md"), "# One\n\n![a](media/a.png)\n");
  writeFileSync(path.join(dir, "en/two.md"), "# Two\n\n![a](media/a.png) ![b](media/b.png)\n");
  const art = (slug: string) => ({ slug, en: { title: slug, file: `en/${slug}.md` } });
  writeFileSync(
    path.join(dir, "sync.json"),
    JSON.stringify({ project_slug: "docs", languages: ["en"], chapters: [{ slug: "c", title: "C", articles: [art("one"), art("two")] }] }),
  );
  await push(opts());
  uploads.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe("an image with unchanged content", () => {
  it("is in sync and not uploaded or downloaded again", async () => {
    expect(await drift()).toEqual([]);
    expect((await push(opts())).media).toEqual({ uploaded: 0, replaced: 0, reused: 2, deleted: 0 });
    expect(uploads).toEqual([]);
    expect(downloads).toEqual([]);
    expect(deletes).toEqual([]);
  });

  it("ignores CRLF line endings in SVG, but not in binary formats", async () => {
    media("c.svg", "<svg>\n</svg>\n");
    media("d.png", "x\ny");
    await push(opts());
    media("c.svg", "<svg>\r\n</svg>\r\n");
    media("d.png", "x\r\ny");
    expect(await drift()).toEqual(["Image 'd.png' — content differs"]);
  });
});

describe("an image with new content under the same name", () => {
  it("is reported by diff once, not again for every article showing it", async () => {
    media("a.png", "a2");
    expect(await drift()).toEqual(["Image 'a.png' — content differs"]);
  });

  it("is uploaded under a new URL, and the old version is deleted after the sync", async () => {
    const old = images.find((i) => i.filename === "a.png")!;
    old.alt_text = "set in the dashboard";
    media("a.png", "a2");
    const { media: stats, warnings } = await push(opts());

    expect(stats).toEqual({ uploaded: 0, replaced: 1, reused: 1, deleted: 0 });
    expect(warnings).toEqual([]);
    expect(uploads).toEqual(["a.png"]);
    expect(deletes).toEqual([old.id]);
    const current = images.filter((i) => i.filename === "a.png");
    expect(current).toMatchObject([{ bytes: "a2", alt_text: "set in the dashboard" }]);
    expect(published()).toContain(current[0].url);
    expect(published()).not.toContain(old.url);
    expect(await drift()).toEqual([]);
  });

  it("keeps the old version while pushed content still references it", async () => {
    const old = images.find((i) => i.filename === "a.png")!;
    writeFileSync(path.join(dir, "en/one.md"), `# One\n\n![a](${old.url})\n`);
    media("a.png", "a2");
    const { warnings } = await push(opts());
    expect(deletes).toEqual([]);
    expect(warnings).toEqual(["Kept old version of remote image 'a.png': still referenced by URL"]);
  });

  it("keeps the old version while a chapter body written in the dashboard references it", async () => {
    const old = images.find((i) => i.filename === "a.png")!;
    chapters[0].content_json = markdownToTiptapRaw(`![a](${old.url})`).doc;
    media("a.png", "a2");
    await push(opts());
    expect(deletes).toEqual([]);
  });

  it.each([
    ["--only", { only: ["c/one"] }],
    ["--no-prune", { prune: false }],
  ])("is uploaded once and deletes nothing with %s; the next full push cleans up", async (_name, extra) => {
    const old = images.find((i) => i.filename === "a.png")!;
    media("a.png", "a2");
    expect((await push({ ...opts(), ...extra })).media).toEqual({ uploaded: 0, replaced: 1, reused: 1, deleted: 0 });
    expect(deletes).toEqual([]);
    // With --only, article `two` was not sent and still shows the old version.
    expect(published().includes(old.url)).toBe("only" in extra);

    // Two versions are stored now: the matching one counts, whatever the order.
    expect((await push({ ...opts(), ...extra })).media.reused).toBe(2);
    expect(uploads).toEqual(["a.png"]);
    expect(await drift()).toContain(
      "Image 'a.png' — 1 older or duplicate version(s) on remote (a full push deletes them)",
    );

    expect((await push(opts())).media).toEqual({ uploaded: 0, replaced: 0, reused: 2, deleted: 1 });
    expect(deletes).toEqual([old.id]);
    expect(await drift()).toEqual([]);
  });
});

describe("a remote image without a hash", () => {
  beforeEach(() => {
    for (const img of images) if (img.filename === "a.png") img.sha256 = null;
  });

  it("is compared by downloading just that image", async () => {
    expect(await drift()).toEqual([]);
    expect(downloads).toEqual([images.find((i) => i.filename === "a.png")!.url]);
    expect((await push(opts())).media).toMatchObject({ replaced: 0, reused: 2 });
  });

  it("is replaced when the downloaded content differs", async () => {
    media("a.png", "a2");
    expect(await drift()).toEqual(["Image 'a.png' — content differs"]);
    expect((await push(opts())).media).toMatchObject({ replaced: 1, reused: 1 });
  });

  it("is left alone with a warning when it cannot be downloaded", async () => {
    cdnDown = true;
    media("a.png", "a2");
    const { report, warnings } = await diff(opts());
    expect(report.diffs).toEqual([]);
    expect(warnings).toEqual([expect.stringMatching(/Could not compare image 'a\.png'.*HTTP 503/)]);
    expect((await push(opts())).media).toEqual({ uploaded: 0, replaced: 0, reused: 2, deleted: 0 });
  });
});

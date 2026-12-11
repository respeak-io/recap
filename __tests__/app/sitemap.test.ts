import { beforeEach, describe, expect, it, vi } from "vitest";

const article = (slug: string, language: string, updated_at: string, status = "published") => ({
  slug, language, status, updated_at,
});

let projects: unknown[];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({ select: () => ({ eq: async () => ({ data: projects }) }) }),
  }),
}));

const { default: sitemap } = await import("@/app/sitemap");

async function lastmods() {
  const entries = await sitemap();
  const result = Object.fromEntries(
    entries.map((e) => [new URL(e.url).pathname, (e.lastModified as Date | undefined)?.toISOString()]),
  );
  expect(Object.keys(result)).toHaveLength(entries.length);
  return result;
}

describe("sitemap", () => {
  beforeEach(() => {
    projects = [
      {
        slug: "docs",
        chapters: [
          {
            slug: "start",
            articles: [
              article("install", "de", "2026-01-01T00:00:00+00:00"),
              article("install", "en", "2026-02-01T00:00:00+00:00"),
              article("setup", "de", "2026-03-01T01:00:00.123456+01:00"),
              article("draft", "de", "2026-12-01T00:00:00+00:00", "draft"),
            ],
          },
          { slug: "more", articles: [article("extra", "en", "2026-04-01T00:00:00+00:00")] },
        ],
      },
    ];
  });

  it("dates articles by updated_at, and chapter and project pages by their newest article per locale", async () => {
    expect(await lastmods()).toEqual({
      "/de/docs": "2026-03-01T00:00:00.123Z",
      "/en/docs": "2026-04-01T00:00:00.000Z",
      "/de/docs/start": "2026-03-01T00:00:00.123Z",
      "/en/docs/start": "2026-02-01T00:00:00.000Z",
      "/de/docs/more": undefined,
      "/en/docs/more": "2026-04-01T00:00:00.000Z",
      "/de/docs/install": "2026-01-01T00:00:00.000Z",
      "/en/docs/install": "2026-02-01T00:00:00.000Z",
      "/de/docs/setup": "2026-03-01T00:00:00.123Z",
      "/en/docs/extra": "2026-04-01T00:00:00.000Z",
    });
  });

  it("lists every URL once when a chapter and an article share a slug", async () => {
    projects = [
      {
        slug: "docs",
        chapters: [
          {
            slug: "testen",
            articles: [
              article("testen", "de", "2026-01-01T00:00:00+00:00"),
              article("intro", "de", "2026-05-01T00:00:00+00:00"),
              article("intro", "en", "2026-02-01T00:00:00+00:00"),
            ],
          },
        ],
      },
    ];
    const result = await lastmods();
    expect(Object.keys(result).sort()).toEqual([
      "/de/docs", "/de/docs/intro", "/de/docs/testen", "/en/docs", "/en/docs/intro", "/en/docs/testen",
    ]);
    // The German URL shows the article, the English one the chapter.
    expect(result["/de/docs/testen"]).toBe("2026-01-01T00:00:00.000Z");
    expect(result["/en/docs/testen"]).toBe("2026-02-01T00:00:00.000Z");
  });
});

import { expect, it, vi } from "vitest";

const projects = [
  {
    slug: "docs",
    chapters: [
      {
        slug: "testen",
        articles: [
          { slug: "testen", language: "de", status: "published" },
          { slug: "intro", language: "en", status: "published" },
          { slug: "draft", language: "en", status: "draft" },
        ],
      },
    ],
  },
];

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({ select: () => ({ eq: async () => ({ data: projects }) }) }),
  }),
}));

const { default: sitemap } = await import("@/app/sitemap");

it("lists every URL once when a chapter and an article share a slug", async () => {
  const paths = (await sitemap()).map((e) => new URL(e.url).pathname);
  expect(paths.sort()).toEqual([
    "/de/docs",
    "/de/docs/testen",
    "/en/docs",
    "/en/docs/intro",
    "/en/docs/testen",
  ]);
});

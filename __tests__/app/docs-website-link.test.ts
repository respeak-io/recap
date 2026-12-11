import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/docs/data", () => ({ getDocsProject: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/de/demo", notFound: vi.fn() }));
vi.mock("@/components/docs/search-dialog", () => ({ SearchDialog: () => null }));
vi.mock("@/components/docs/theme-toggle", () => ({ ThemeToggle: () => null }));

const { getDocsProject } = await import("@/lib/docs/data");
const { default: DocsLayout } = await import("@/app/(docs)/[locale]/[projectSlug]/layout");

const project = {
  id: "p1",
  name: "Expert Platform",
  slug: "demo",
  subtitle: null,
  translations: { de: { name: "Expertenplattform" } },
  theme: null as Record<string, unknown> | null,
  website_url: null as string | null,
  chapters: [],
  locales: ["de", "en"],
  articleLocales: {},
};

async function render(overrides: Partial<typeof project> = {}, locale = "de") {
  vi.mocked(getDocsProject).mockResolvedValue({ ...project, ...overrides } as never);
  const element = await DocsLayout({
    children: createElement("main"),
    params: Promise.resolve({ locale, projectSlug: "demo" }),
  });
  const html = renderToStaticMarkup(element as ReactElement);
  return { aside: html.match(/<aside.*<\/aside>/)![0], footer: html.match(/<footer.*<\/footer>/)?.[0], html };
}

const website_url = "https://example.com/produkt";

describe("product website link in the docs layout", () => {
  beforeEach(() => vi.clearAllMocks());

  it("links in the sidebar and footer with localized text and no rel", async () => {
    const { aside, footer, html } = await render({ website_url });
    for (const part of [aside, footer]) {
      expect(part).toMatch(/<a href="https:\/\/example\.com\/produkt"[^>]*>Zur Website von Expertenplattform<\/a>/);
    }
    expect(html).not.toContain("nofollow");
    expect(footer).toContain("Powered by Recap");
    expect((await render({ website_url }, "en")).footer).toContain(">Expert Platform website</a>");
  });

  it("keeps the footer link when hide_powered_by is on", async () => {
    const { aside, footer } = await render({ website_url, theme: { hide_powered_by: true } });
    expect(aside).toContain(website_url);
    expect(footer).toContain(website_url);
    expect(footer).not.toContain("Powered by Recap");
  });

  it("renders the footer as before when no website is set", async () => {
    const { aside, footer } = await render();
    expect(aside).not.toContain("Website");
    expect(footer).toBe(
      '<footer class="border-t px-8 py-4 text-xs text-muted-foreground text-center">Powered by Recap</footer>',
    );
    expect((await render({ theme: { hide_powered_by: true } })).footer).toBeUndefined();
  });
});

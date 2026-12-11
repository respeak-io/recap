import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/docs/data", () => ({
  getDocsProject: vi.fn(),
  getDocsArticle: vi.fn(),
  getDocsChapter: vi.fn(),
}));
vi.mock("@/lib/docs/videos", () => ({ resolveDocsVideoUrls: vi.fn() }));
vi.mock("@/lib/supabase/public", () => ({ createPublicClient: vi.fn() }));
vi.mock("@/components/docs/sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/docs/chapter-page", () => ({ ChapterPage: () => null }));
vi.mock("@/components/docs/analytics-tracker", () => ({ AnalyticsTracker: () => null }));
vi.mock("@/app/(docs)/[locale]/[projectSlug]/[articleSlug]/article-with-video", () => ({
  ArticleWithVideo: () => null,
}));

const data = await import("@/lib/docs/data");
const layout = await import("@/app/(docs)/[locale]/[projectSlug]/layout");
const index = await import("@/app/(docs)/[locale]/[projectSlug]/page");
const page = await import("@/app/(docs)/[locale]/[projectSlug]/[articleSlug]/page");

const project = {
  id: "p1",
  name: "Schwärzwerk",
  slug: "schwaerzwerk",
  subtitle: "Redact documents",
  translations: { de: { subtitle: "Dokumente schwärzen" } },
  theme: null,
  chapters: [
    {
      id: "c1",
      title: "Basics",
      slug: "basics",
      description: "Where to start",
      order: 0,
      group: null,
      translations: { de: { title: "Grundlagen", description: "Wo Sie anfangen" } },
      articles: [],
    },
  ],
  locales: ["de", "en"],
  articleLocales: { glossar: ["de", "en"] },
};

const meta = (articleSlug: string, locale = "de") =>
  page.generateMetadata({
    params: Promise.resolve({ locale, projectSlug: "schwaerzwerk", articleSlug }),
  });

describe("docs page metadata", () => {
  beforeEach(() => {
    vi.mocked(data.getDocsProject).mockResolvedValue(project as never);
    vi.mocked(data.getDocsArticle).mockReset();
  });

  it("uses the article's own description", async () => {
    vi.mocked(data.getDocsArticle).mockResolvedValue({
      title: "Glossar",
      description: "Immer und nie schwärzen.",
    } as never);
    expect((await meta("glossar")).description).toBe("Immer und nie schwärzen.");
  });

  it("is null, not inherited, when the article has no description", async () => {
    vi.mocked(data.getDocsArticle).mockResolvedValue({ title: "Glossar", description: "" } as never);
    expect((await meta("glossar")).description).toBeNull();
  });

  it("uses the translated chapter description, else the base one", async () => {
    expect((await meta("basics", "de")).description).toBe("Wo Sie anfangen");
    expect((await meta("basics", "en")).description).toBe("Where to start");
  });

  it("uses the translated project subtitle on the index page, else the base one", async () => {
    const at = (locale: string) =>
      index.generateMetadata({ params: Promise.resolve({ locale, projectSlug: "schwaerzwerk" }) });
    expect((await at("de")).description).toBe("Dokumente schwärzen");
    expect((await at("en")).description).toBe("Redact documents");
  });

  it("keeps the subtitle for a project without published articles", async () => {
    vi.mocked(data.getDocsProject).mockResolvedValue({ ...project, locales: [] } as never);
    const result = await index.generateMetadata({
      params: Promise.resolve({ locale: "de", projectSlug: "schwaerzwerk" }),
    });
    expect(result).toEqual({ description: "Dokumente schwärzen" });
  });

  it("falls back to the base texts when a translation only has a title or name", async () => {
    vi.mocked(data.getDocsProject).mockResolvedValue({
      ...project,
      translations: { de: { name: "Schwärzwerk" } },
      chapters: [{ ...project.chapters[0], translations: { de: { title: "Grundlagen" } } }],
    } as never);
    expect((await meta("basics")).description).toBe("Where to start");
    const result = await index.generateMetadata({
      params: Promise.resolve({ locale: "de", projectSlug: "schwaerzwerk" }),
    });
    expect(result.description).toBe("Redact documents");
  });

  it("clears the app-wide Recap description in the docs layout", async () => {
    const result = await layout.generateMetadata({
      params: Promise.resolve({ locale: "de", projectSlug: "schwaerzwerk" }),
    });
    expect(result.description).toBeNull();
  });

  it("titles the index page with the project name only, without the app suffix", async () => {
    const result = await layout.generateMetadata({
      params: Promise.resolve({ locale: "de", projectSlug: "schwaerzwerk" }),
    });
    expect(result.title).toEqual({ template: "%s", absolute: "Schwärzwerk" });
  });

  it("uses the translated project name in all titles", async () => {
    vi.mocked(data.getDocsProject).mockResolvedValue({
      ...project,
      name: "Expert Platform",
      translations: { de: { name: "Expertenplattform" } },
    } as never);
    vi.mocked(data.getDocsArticle).mockResolvedValue({ title: "Glossar", description: "" } as never);
    const start = await layout.generateMetadata({
      params: Promise.resolve({ locale: "de", projectSlug: "schwaerzwerk" }),
    });
    expect(start.title).toEqual({ template: "%s", absolute: "Expertenplattform" });
    expect((await meta("glossar")).title).toBe("Glossar | Expertenplattform");
    expect((await meta("basics")).title).toBe("Grundlagen | Expertenplattform");
    expect((await meta("basics", "en")).title).toBe("Basics | Expert Platform");
  });
});

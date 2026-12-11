import type { MetadataRoute } from "next";
import { createClient } from "@/lib/supabase/server";
import { getSiteUrl, isLocale, localizeDocsPath } from "@/lib/docs-locale";

// Public docs content changes via the sync API without a redeploy, so the
// sitemap is generated per-request rather than baked at build time.
export const dynamic = "force-dynamic";

interface SitemapArticle {
  slug: string;
  language: string;
  status: string;
  updated_at: string;
}
interface SitemapChapter {
  slug: string;
  articles: SitemapArticle[];
}

function newest(articles: SitemapArticle[]): Date | undefined {
  if (articles.length === 0) return undefined;
  return new Date(Math.max(...articles.map((a) => Date.parse(a.updated_at))));
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = getSiteUrl();
  const supabase = await createClient();

  const { data: projects } = await supabase
    .from("projects")
    .select("slug, chapters(slug, articles(slug, language, status, updated_at))")
    .eq("is_public", true);

  const entries: MetadataRoute.Sitemap = [];

  for (const project of projects ?? []) {
    const chapters = ((project.chapters ?? []) as SitemapChapter[]).map((ch) => ({
      slug: ch.slug,
      articles: (ch.articles ?? []).filter((a) => a.status === "published" && isLocale(a.language)),
    }));
    const allArticles = chapters.flatMap((ch) => ch.articles);
    const available = [...new Set(allArticles.map((a) => a.language))];
    if (available.length === 0) continue;

    // Emit one <url> per (page, locale), each carrying the full hreflang alternate
    // set so search engines route readers to the right language variant.
    const addPage = (pathWithoutLocale: string, lastmod: Map<string, Date | undefined>) => {
      const languages: Record<string, string> = {};
      for (const l of lastmod.keys()) {
        languages[l] = `${site}${localizeDocsPath(l, pathWithoutLocale)}`;
      }
      for (const [l, lastModified] of lastmod) {
        entries.push({ url: languages[l], lastModified, alternates: { languages } });
      }
    };
    const newestPerLocale = (articles: SitemapArticle[]) =>
      new Map(available.map((l) => [l, newest(articles.filter((a) => a.language === l))]));

    // Project index — available in every published locale.
    addPage(`/${project.slug}`, newestPerLocale(allArticles));

    // One entry per slug: a chapter and an article may share one, and they share
    // the URL then. Chapters render in every locale (via translation fallback),
    // articles only in the locales they are published in.
    const pages = new Map<string, Map<string, Date | undefined>>();
    for (const ch of chapters) {
      pages.set(ch.slug, newestPerLocale(ch.articles));
    }
    for (const a of allArticles) {
      const page = pages.get(a.slug) ?? new Map<string, Date | undefined>();
      page.set(a.language, newest([a]));
      pages.set(a.slug, page);
    }
    for (const [slug, lastmod] of pages) {
      addPage(`/${project.slug}/${slug}`, lastmod);
    }
  }

  return entries;
}

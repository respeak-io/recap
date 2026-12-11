import { createClient } from "@/lib/supabase/server";
import { getSiteUrl, localizeDocsPath } from "@/lib/docs-locale";
import { getPublicDocsProjects } from "@/lib/docs/data";
import { getProjectName } from "@/lib/docs/project";
import { getLanguageLabel } from "@/lib/languages";

interface LlmsChapter {
  title: string;
  articles: { title: string; slug: string; description: string | null; content_text: string }[];
}

interface LlmsData {
  name: string;
  subtitle: string | null;
  websiteUrl: string | null;
  chapters: LlmsChapter[];
}

interface RawChapter {
  title: string;
  order: number;
  translations?: Record<string, { title?: string }> | null;
  articles: {
    language: string;
    status: string;
    title: string;
    slug: string;
    description: string | null;
    content_text: string;
    order: number;
  }[];
}

async function fetchLlmsData(projectSlug: string, locale: string): Promise<LlmsData | null> {
  const supabase = await createClient();

  const { data: project } = await supabase
    .from("projects")
    .select(
      'name, subtitle, translations, website_url, chapters(title, "order", translations, ' +
        'articles(title, slug, description, language, status, content_text, "order"))'
    )
    .eq("slug", projectSlug)
    .eq("is_public", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<{
      name: string;
      subtitle: string | null;
      translations: Record<string, { name?: string; subtitle?: string }> | null;
      website_url: string | null;
      chapters: RawChapter[];
    }>();

  if (!project) return null;

  const chapters = project.chapters
    .sort((a, b) => a.order - b.order)
    .map((ch) => ({
      title: ch.translations?.[locale]?.title ?? ch.title,
      articles: ch.articles
        .filter((a) => a.language === locale && a.status === "published")
        .sort((a, b) => a.order - b.order),
    }))
    .filter((ch) => ch.articles.length > 0);

  if (chapters.length === 0) return null;

  return {
    name: getProjectName(project, locale),
    subtitle: project.translations?.[locale]?.subtitle || project.subtitle,
    websiteUrl: project.website_url,
    chapters,
  };
}

/** Single-line text, cut at a word boundary. */
export function excerpt(text: string, max = 120): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  // Without a space (e.g. Japanese, Chinese) there is no boundary to cut at.
  const end = line[max] === " " ? max : cut.lastIndexOf(" ");
  return `${(end > 0 ? cut.slice(0, end) : cut).trimEnd()}…`;
}

function header(data: LlmsData, fallbackSummary: string): string[] {
  const lines = [`# ${data.name}\n`, `> ${data.subtitle || fallbackSummary}\n`];
  if (data.websiteUrl) lines.push(`Website: ${data.websiteUrl}\n`);
  return lines;
}

export async function generateLlmsTxt(projectSlug: string, locale: string) {
  const data = await fetchLlmsData(projectSlug, locale);
  if (!data) return null;

  const siteUrl = getSiteUrl();
  const lines = header(data, `Documentation for ${data.name}, optimized for LLM consumption.`);

  for (const chapter of data.chapters) {
    lines.push(`## ${chapter.title}`);
    for (const article of chapter.articles) {
      const url = `${siteUrl}${localizeDocsPath(locale, `${projectSlug}/${article.slug}`)}`;
      const summary = article.description || excerpt(article.content_text);
      lines.push(`- [${article.title}](${url})${summary ? `: ${summary}` : ""}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

export async function generateLlmsFullTxt(projectSlug: string, locale: string) {
  const data = await fetchLlmsData(projectSlug, locale);
  if (!data) return null;

  const lines = header(data, `Complete documentation for ${data.name}.`);

  for (const chapter of data.chapters) {
    lines.push(`## ${chapter.title}\n`);
    for (const article of chapter.articles) {
      lines.push(`### ${article.title}\n`);
      lines.push(article.content_text);
      lines.push("");
    }
  }

  return lines.join("\n");
}

/** Site-wide index: every public project with its llms.txt per published locale. */
export async function generateRootLlmsTxt() {
  const siteUrl = getSiteUrl();
  const lines = [
    `# ${new URL(siteUrl).host}\n`,
    "> Public documentation projects on this site. Each link is the index of one project in one language.\n",
  ];

  for (const project of await getPublicDocsProjects()) {
    lines.push(`## ${project.name}\n`);
    if (project.subtitle) lines.push(`${project.subtitle}\n`);
    for (const locale of project.locales) {
      const url = `${siteUrl}${localizeDocsPath(locale, `${project.slug}/llms.txt`)}`;
      const subtitle = project.translations?.[locale]?.subtitle;
      lines.push(
        `- [${getProjectName(project, locale)} (${getLanguageLabel(locale)})](${url})${subtitle ? `: ${subtitle}` : ""}`
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

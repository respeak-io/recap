import { getSiteUrl, localizeDocsPath } from "@/lib/docs-locale";
import { getProjectName } from "./project";
import type { DocsArticle, DocsProject } from "./data";

type Project = Pick<DocsProject, "name" | "slug" | "subtitle" | "translations" | "website_url">;

export interface Crumb {
  name: string;
  /** Page slug; omitted for the project index. */
  slug?: string;
}

function pageUrl(project: Project, locale: string, slug?: string): string {
  const path = slug ? `/${project.slug}/${slug}` : `/${project.slug}`;
  return `${getSiteUrl()}${localizeDocsPath(locale, path)}`;
}

function about(project: Project, locale: string) {
  if (!project.website_url) return {};
  return {
    about: {
      "@type": "SoftwareApplication",
      name: getProjectName(project, locale),
      url: project.website_url,
    },
  };
}

/** The visible breadcrumb: the project, then `crumbs`. */
function breadcrumbList(project: Project, locale: string, crumbs: Crumb[]) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: [{ name: getProjectName(project, locale) }, ...crumbs].map(
      (crumb: Crumb, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: crumb.name,
        item: pageUrl(project, locale, crumb.slug),
      }),
    ),
  };
}

export function projectJsonLd(project: Project, locale: string) {
  const description = project.translations?.[locale]?.subtitle || project.subtitle;
  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: getProjectName(project, locale),
    ...(description ? { description } : {}),
    inLanguage: locale,
    url: pageUrl(project, locale),
    ...about(project, locale),
  };
}

export function chapterJsonLd(project: Project, locale: string, chapter: Required<Crumb>) {
  return { "@context": "https://schema.org", ...breadcrumbList(project, locale, [chapter]) };
}

export function articleJsonLd(
  project: Project,
  article: Pick<DocsArticle, "title" | "description" | "slug" | "language" | "updated_at" | "chapter">,
) {
  const { title, description, slug, language, chapter } = article;
  const crumbs: Crumb[] = [{ name: title, slug }];
  if (chapter) {
    crumbs.unshift({ name: chapter.translations?.[language]?.title ?? chapter.title, slug: chapter.slug });
  }
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        headline: title,
        ...(description ? { description } : {}),
        inLanguage: language,
        dateModified: new Date(article.updated_at).toISOString(),
        url: pageUrl(project, language, slug),
        ...about(project, language),
      },
      breadcrumbList(project, language, crumbs),
    ],
  };
}

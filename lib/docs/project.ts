import type { NavItem } from "@/components/docs/page-nav";
import type { DocsProject } from "./data";

/** Project name in the reader's language, else the base name. */
export function getProjectName(
  project: Pick<DocsProject, "name" | "translations">,
  lang: string,
): string {
  return project.translations?.[lang]?.name || project.name;
}

const WEBSITE_LINK_TEXT: Record<string, (name: string) => string> = {
  en: (name) => `${name} website`,
  de: (name) => `Zur Website von ${name}`,
  es: (name) => `Sitio web de ${name}`,
  fr: (name) => `Site web de ${name}`,
  pt: (name) => `Site de ${name}`,
  ja: (name) => `${name}のウェブサイト`,
  zh: (name) => `${name} 网站`,
  ko: (name) => `${name} 웹사이트`,
};

export function websiteLinkText(projectName: string, locale: string): string {
  return (WEBSITE_LINK_TEXT[locale] ?? WEBSITE_LINK_TEXT.en)(projectName);
}

/** Chapters and articles in reading order, for the previous/next links. */
export function buildNavList(
  project: Pick<DocsProject, "chapters" | "articleLocales">,
  lang: string,
): NavItem[] {
  const items: NavItem[] = [];
  for (const ch of project.chapters) {
    // An article with the chapter's slug wins the URL, so the chapter page is not
    // reachable in this language. Listing both would link the article to itself.
    if (!project.articleLocales[ch.slug]?.includes(lang)) {
      const title = ch.translations?.[lang]?.title ?? ch.title;
      const description = ch.translations?.[lang]?.description ?? ch.description ?? undefined;
      items.push({ title, description, slug: ch.slug });
    }
    for (const a of ch.articles) {
      if (a.language !== lang) continue;
      items.push({ title: a.title, description: a.description ?? undefined, slug: a.slug });
    }
  }
  return items;
}

export function findPrevNext(navList: NavItem[], currentSlug: string) {
  const idx = navList.findIndex((item) => item.slug === currentSlug);
  if (idx === -1) return { prev: null, next: null };
  return {
    prev: idx > 0 ? navList[idx - 1] : null,
    next: idx < navList.length - 1 ? navList[idx + 1] : null,
  };
}

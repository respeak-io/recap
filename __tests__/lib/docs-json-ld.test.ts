import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { JsonLd } from "@/components/docs/json-ld";
import { articleJsonLd, chapterJsonLd, projectJsonLd } from "@/lib/docs/json-ld";

const project = {
  name: "Expert Platform",
  slug: "demo",
  subtitle: "Learn it.",
  translations: { de: { name: "Expertenplattform", subtitle: "Kennenlernen." } },
  website_url: "https://example.com" as string | null,
};
const article = {
  title: "Installieren",
  description: "Die App installieren." as string | null,
  slug: "install",
  language: "de",
  updated_at: "2026-03-01T01:00:00.123456+01:00",
  chapter: { title: "Getting started", slug: "start", translations: { de: { title: "Erste Schritte" } } },
};
const about = { "@type": "SoftwareApplication", name: "Expertenplattform", url: "https://example.com" };
const BASE = "https://docs.respeak.io/de/demo";

describe("docs JSON-LD", () => {
  it("describes an article and its breadcrumb", () => {
    expect(articleJsonLd(project, article)).toEqual({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "TechArticle",
          headline: "Installieren",
          description: "Die App installieren.",
          inLanguage: "de",
          dateModified: "2026-03-01T00:00:00.123Z",
          url: `${BASE}/install`,
          about,
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Expertenplattform", item: BASE },
            { "@type": "ListItem", position: 2, name: "Erste Schritte", item: `${BASE}/start` },
            { "@type": "ListItem", position: 3, name: "Installieren", item: `${BASE}/install` },
          ],
        },
      ],
    });
  });

  it("leaves out what is not set", () => {
    const [tech, crumbs] = articleJsonLd(
      { ...project, website_url: null },
      { ...article, description: null, chapter: null },
    )["@graph"];
    expect(tech).not.toHaveProperty("about");
    expect(tech).not.toHaveProperty("description");
    expect(crumbs).toMatchObject({ itemListElement: [{ position: 1 }, { position: 2, name: "Installieren" }] });
  });

  it("describes the project index and a chapter", () => {
    expect(projectJsonLd(project, "de")).toEqual({
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: "Expertenplattform",
      description: "Kennenlernen.",
      inLanguage: "de",
      url: BASE,
      about,
    });
    expect(chapterJsonLd(project, "de", { name: "Erste Schritte", slug: "start" })).toMatchObject({
      "@type": "BreadcrumbList",
      itemListElement: [{ name: "Expertenplattform" }, { name: "Erste Schritte", item: `${BASE}/start` }],
    });
  });

  it("escapes < so content cannot close the script tag", () => {
    const headline = "</script><script>alert(1)</script>";
    const html = renderToStaticMarkup(createElement(JsonLd, { data: { headline } }));
    expect(html.match(/<\/?script/g)).toHaveLength(2);
    expect(JSON.parse(html.replace(/^<script[^>]*>|<\/script>$/g, ""))).toEqual({ headline });
  });
});

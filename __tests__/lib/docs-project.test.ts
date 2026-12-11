import { describe, expect, it } from "vitest";
import { buildNavList, findPrevNext, getProjectName } from "@/lib/docs/project";

const article = (slug: string, language: string) => ({
  id: `${slug}-${language}`,
  title: `${slug} ${language}`,
  description: null,
  slug,
  language,
  order: 0,
});
const chapter = (slug: string, articles: ReturnType<typeof article>[]) => ({
  id: slug,
  title: slug,
  slug,
  description: null,
  order: 0,
  group: null,
  translations: null,
  articles,
});

describe("getProjectName", () => {
  const project = { name: "Expert Platform", translations: { de: { name: "Expertenplattform" }, fr: {} } };
  it("uses the translated name, else the base name", () => {
    expect(getProjectName(project, "de")).toBe("Expertenplattform");
    expect(getProjectName(project, "fr")).toBe("Expert Platform");
    expect(getProjectName({ ...project, translations: null }, "de")).toBe("Expert Platform");
  });
});

describe("buildNavList", () => {
  // Chapter `testen` has a German article with the same slug.
  const project = {
    chapters: [
      chapter("start", [article("intro", "de"), article("intro", "en")]),
      chapter("testen", [article("testen", "de"), article("other", "en")]),
      chapter("ende", [article("fin", "de")]),
    ],
    articleLocales: { intro: ["de", "en"], testen: ["de"], other: ["en"], fin: ["de"] },
  };

  it("lists a slug once when an article shares it with its chapter", () => {
    const nav = buildNavList(project, "de");
    expect(nav.map((i) => i.slug)).toEqual(["start", "intro", "testen", "ende", "fin"]);
    expect(nav[2].title).toBe("testen de");
    const { prev, next } = findPrevNext(nav, "testen");
    expect([prev?.slug, next?.slug]).toEqual(["intro", "ende"]);
  });

  it("keeps the chapter in languages where no article takes its slug", () => {
    expect(buildNavList(project, "en").map((i) => i.slug)).toEqual([
      "start", "intro", "testen", "other", "ende",
    ]);
  });
});

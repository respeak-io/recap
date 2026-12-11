import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
let rows: Row[];

/** Applies `.eq()` like the database does, so a missing filter shows up. */
function fakeClient() {
  const filters: [string, unknown][] = [];
  const result = () => rows.filter((r) => filters.every(([k, v]) => r[k] === v));
  const query = {
    select: () => query,
    order: () => query,
    limit: () => query,
    eq: (key: string, value: unknown) => {
      filters.push([key, value]);
      return query;
    },
    maybeSingle: async () => ({ data: structuredClone(result()[0] ?? null), error: null }),
    then: (resolve: (v: unknown) => void) => resolve({ data: structuredClone(result()), error: null }),
  };
  return { from: () => query };
}

vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient() }));
vi.mock("@/lib/supabase/public", () => ({ createPublicClient: () => fakeClient() }));

const { excerpt, generateLlmsFullTxt, generateLlmsTxt } = await import("@/lib/llms-txt");
const { GET } = await import("@/app/llms.txt/route");
const { isDocsPath } = await import("@/lib/docs-locale");

const article = (slug: string, language: string, extra: Row = {}) => ({
  title: slug, slug, language, status: "published", description: "", content_text: `Body of ${slug}`, order: 0, ...extra,
});
const LONG = "Dieser Text ist deutlich länger als erlaubt und muss deshalb an einer Wortgrenze enden, nicht mitten in einem Donaudampfschiff.";

beforeEach(() => {
  rows = [
    {
      name: "Expert Platform", slug: "experte", is_public: true, subtitle: "Learn it.",
      translations: { de: { name: "Expertenplattform", subtitle: "Kennenlernen." } },
      website_url: "https://example.com",
      chapters: [
        {
          title: "Basics", order: 0, translations: { de: { title: "Grundlagen" } },
          articles: [
            article("install", "de", { description: "So installieren Sie die App." }),
            article("lang", "de", { content_text: LONG, order: 1 }),
            article("entwurf", "de", { status: "draft", order: 2 }),
            article("install", "en"),
          ],
        },
      ],
    },
    {
      name: "Geheimprojekt", slug: "geheim", is_public: false, subtitle: "Intern", translations: null, website_url: null,
      chapters: [{ title: "X", order: 0, articles: [article("x", "de")] }],
    },
    {
      name: "Leer", slug: "leer", is_public: true, subtitle: "", translations: null, website_url: null,
      chapters: [{ title: "X", order: 0, articles: [article("x", "de", { status: "draft" })] }],
    },
  ];
});

describe("root llms.txt", () => {
  it("lists public projects with their llms.txt per published locale, and no private ones", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("## Expert Platform\n\nLearn it.\n");
    expect(text).toContain(
      "- [Expertenplattform (Deutsch)](https://docs.respeak.io/de/experte/llms.txt): Kennenlernen.\n" +
        "- [Expert Platform (English)](https://docs.respeak.io/en/experte/llms.txt)\n",
    );
    expect(text).not.toMatch(/geheim/i);
    expect(text).not.toContain("Leer");
  });

  it("is not treated as a docs path by the middleware", () => {
    expect(isDocsPath("/llms.txt")).toBe(false);
  });
});

describe("project llms.txt", () => {
  it("uses the localized name and subtitle, the website and article descriptions", async () => {
    const text = await generateLlmsTxt("experte", "de");
    expect(text).toMatch(/^# Expertenplattform\n\n> Kennenlernen\.\n\nWebsite: https:\/\/example\.com\n\n## Grundlagen\n/);
    expect(text).toContain("- [install](https://docs.respeak.io/de/experte/install): So installieren Sie die App.\n");
    expect(text).toContain(`: ${excerpt(LONG)}\n`);
    expect(text).not.toContain("entwurf");
    expect(await generateLlmsTxt("experte", "en")).toContain("# Expert Platform\n\n> Learn it.");
  });

  it("puts the website at the top of llms-full.txt, and leaves it out when unset", async () => {
    expect(await generateLlmsFullTxt("experte", "de")).toContain("> Kennenlernen.\n\nWebsite: https://example.com\n");
    rows[0].website_url = null;
    rows[0].subtitle = "";
    const text = await generateLlmsFullTxt("experte", "en");
    expect(text).not.toContain("Website:");
    expect(text).toContain("> Complete documentation for Expert Platform.");
  });

  it("returns nothing for private projects", async () => {
    expect(await generateLlmsTxt("geheim", "de")).toBeNull();
  });
});

describe("excerpt", () => {
  it("cuts at a word boundary and collapses whitespace", () => {
    expect(excerpt("one  two\nthree")).toBe("one two three");
    expect(excerpt("one two three", 9)).toBe("one two…");
    expect(excerpt("one two three", 7)).toBe("one two…");
    expect(excerpt(LONG)).toBe(`${LONG.slice(0, LONG.indexOf(" Donau"))}…`);
  });

  it("cuts text without spaces at the limit", () => {
    expect(excerpt("あ".repeat(10), 5)).toBe(`${"あ".repeat(5)}…`);
  });
});

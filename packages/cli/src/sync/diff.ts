import {
  DEFAULT_LANGUAGE,
  getArticleLang,
  normalizeKeywords,
  type SyncManifest,
  type ArticleLang,
} from "./manifest.js";

export { normalizeKeywords };
import { sortChapters } from "./payload.js";
import { docText, firstStructureDiff } from "./structure.js";
import type { RemoteProject, RemoteArticle, RemoteArticleSummary } from "./client.js";

export interface DiffInput {
  manifest: SyncManifest;
  remote: RemoteProject;
  /** key `${slug}:${lang}` -> fetched remote article (with content_text) */
  remoteArticles: Map<string, RemoteArticle>;
  /** null when the remote image list could not be fetched (skip media comparison). */
  remoteImages: string[] | null;
  /** null when there is no local `media/` folder (push then leaves remote media alone). */
  localImages: string[] | null;
  /** Local images whose content matches no remote version of the same name. */
  changedImages?: string[];
  /** filename -> number of older or duplicate remote versions next to the current one. */
  outdatedImages?: Map<string, number>;
  /**
   * key `${slug}:${lang}` -> local `content_text`, rendered with the SAME
   * markdown->Tiptap converter the server uses. A truly-synced article is
   * therefore byte-identical to the remote `content_text`.
   */
  localTexts: Map<string, string>;
  /** key `${slug}:${lang}` -> local document, rendered like `localTexts`. */
  localDocs: Map<string, unknown>;
  /**
   * key `${chapterSlug}:${lang}` -> local chapter body (`_index.md`). Only bodies
   * a push would write; an absent one is not compared for the default language.
   */
  localChapterBodies: Map<string, { doc: unknown; file: string }>;
  /**
   * chapter slug -> remote default-language body. A chapter that is missing here
   * could not be fetched. Other languages come with `remote.chapters`.
   */
  remoteChapterBodies: Map<string, unknown>;
  /** key `${slug}:${lang}` -> repo-relative markdown file (for verbose output) */
  localFiles: Map<string, string>;
}

/** An article or chapter-body text difference, carrying both rendered texts for `--verbose`. */
export interface ContentDiff {
  slug: string;
  lang: string;
  file: string;
  local: string;
  remote: string;
}

export interface DiffReport {
  diffs: string[];
  info: string[];
  contentDiffs: ContentDiff[];
}

/**
 * Compute the structural, metadata, content and media differences between the
 * local manifest and the remote project, without mutating anything. Pure: it
 * takes already-fetched remote data, so it is easy to unit-test. Mirrors the
 * reference `compare_with_remote.py`.
 */
export function computeDiff(input: DiffInput): DiffReport {
  const { manifest, remote, remoteArticles, remoteImages, localImages, localTexts, localFiles } =
    input;
  const { localDocs, localChapterBodies, remoteChapterBodies } = input;
  const structureOptions = { ignoreImageSrc: remoteImages === null };
  const diffs: string[] = [];
  const info: string[] = [];
  const contentDiffs: ContentDiff[] = [];
  const languages = manifest.languages;

  // --- Project metadata ---
  if ((manifest.name ?? "") !== (remote.name ?? "")) {
    diffs.push(`Project name: remote=${q(remote.name)}, local=${q(manifest.name)}`);
  }
  if ((manifest.subtitle ?? "") !== (remote.subtitle ?? "")) {
    diffs.push(`Project subtitle: remote=${q(remote.subtitle)}, local=${q(manifest.subtitle)}`);
  }

  // Omitted means "managed in the dashboard": a push leaves it alone, too.
  if (manifest.website_url !== undefined && (manifest.website_url ?? "") !== (remote.website_url ?? "")) {
    diffs.push(`Project website_url: remote=${q(remote.website_url)}, local=${q(manifest.website_url)}`);
  }

  // `?? {}` guards against an explicit null (e.g. a freshly-created project
  // whose `translations` field is null rather than absent).
  const localT = manifest.translations ?? {};
  const remoteT = remote.translations ?? {};
  for (const lang of union(Object.keys(localT), Object.keys(remoteT))) {
    for (const field of ["name", "subtitle"] as const) {
      const lv = localT[lang]?.[field] ?? "";
      const rv = remoteT[lang]?.[field] ?? "";
      if (lv !== rv) {
        diffs.push(`Project translations.${lang}.${field}: remote=${q(rv)}, local=${q(lv)}`);
      }
    }
  }

  // --- Chapters ---
  const remoteChapters = new Map(remote.chapters.map((c) => [c.slug, c]));
  const localChapters = new Map(manifest.chapters.map((c) => [c.slug, c]));

  for (const slug of sorted(localChapters.keys())) {
    if (!remoteChapters.has(slug)) diffs.push(`Chapter '${slug}' — missing on remote`);
  }
  for (const slug of sorted(remoteChapters.keys())) {
    if (!localChapters.has(slug)) {
      diffs.push(`Chapter '${slug}' — exists on remote but not in sync.json`);
    }
  }

  const commonChapters = sorted(localChapters.keys()).filter((s) => remoteChapters.has(s));
  for (const slug of commonChapters) {
    const lc = localChapters.get(slug)!;
    const rc = remoteChapters.get(slug)!;

    if ((lc.title ?? "") !== (rc.title ?? "")) {
      diffs.push(`Chapter '${slug}' title: remote=${q(rc.title)}, local=${q(lc.title)}`);
    }
    if ((lc.description ?? "") !== (rc.description ?? "")) {
      diffs.push(`Chapter '${slug}' description: remote=${q(rc.description)}, local=${q(lc.description)}`);
    }
    if ((lc.group ?? "") !== (rc.group ?? "")) {
      diffs.push(`Chapter '${slug}' group: remote=${q(rc.group)}, local=${q(lc.group)}`);
    }
    const lk = normalizeKeywords(lc.keywords);
    const rk = normalizeKeywords(rc.keywords);
    if (!arrEq(lk, rk)) diffs.push(`Chapter '${slug}' keywords: remote=${arr(rk)}, local=${arr(lk)}`);

    const lt = lc.translations ?? {};
    const rt = rc.translations ?? {};
    for (const lang of union(Object.keys(lt), Object.keys(rt))) {
      for (const field of ["title", "group", "description"] as const) {
        const lv = lt[lang]?.[field] ?? "";
        const rv = rt[lang]?.[field] ?? "";
        if (lv !== rv) {
          diffs.push(`Chapter '${slug}' translations.${lang}.${field}: remote=${q(rv)}, local=${q(lv)}`);
        }
      }
    }

    // Articles (structural + metadata).
    const remoteArts = new Map<string, RemoteArticleSummary>();
    for (const a of rc.articles) remoteArts.set(`${a.slug}:${a.language}`, a);
    const localArts = new Map<string, ArticleLang>();
    for (const article of lc.articles) {
      for (const lang of languages) {
        const got = getArticleLang(article, lang);
        if (got && got.ok) localArts.set(`${article.slug}:${lang}`, got.value);
      }
    }

    for (const key of sorted(localArts.keys())) {
      const { slug: aSlug, lang } = splitKey(key);
      const ra = remoteArts.get(key);
      if (!ra) {
        diffs.push(`Article '${aSlug}' (${lang}) — missing on remote`);
        continue;
      }
      const la = localArts.get(key)!;
      if ((la.title ?? "") !== (ra.title ?? "")) {
        diffs.push(`Article '${aSlug}' (${lang}) title: remote=${q(ra.title)}, local=${q(la.title)}`);
      }
      if ((la.description ?? "") !== (ra.description ?? "")) {
        diffs.push(`Article '${aSlug}' (${lang}) description: remote=${q(ra.description)}, local=${q(la.description)}`);
      }
      const lkw = normalizeKeywords(la.keywords);
      const rkw = normalizeKeywords(ra.keywords);
      if (!arrEq(lkw, rkw)) {
        diffs.push(`Article '${aSlug}' (${lang}) keywords: remote=${arr(rkw)}, local=${arr(lkw)}`);
      }
    }
    for (const key of sorted(remoteArts.keys())) {
      if (!localArts.has(key)) {
        const { slug: aSlug, lang } = splitKey(key);
        diffs.push(`Article '${aSlug}' (${lang}) — on remote but not in sync.json`);
      }
    }
  }

  // --- Order ---
  // Relative order only: gaps and offsets in the stored positions are invisible
  // to readers. Equal positions are drift too, since their order is undefined.
  const compareOrder = (what: string, local: string[], remoteOrder: (slug: string) => number) => {
    const positions = local.map(remoteOrder);
    if (positions.every((p, i) => i === 0 || p > positions[i - 1])) return;
    const remoteSequence = [...local].sort((a, b) => remoteOrder(a) - remoteOrder(b));
    const ambiguous = new Set(positions).size < positions.length ? " (some share a position)" : "";
    diffs.push(`${what}: remote=${arr(remoteSequence)}${ambiguous}, local=${arr(local)}`);
  };
  compareOrder(
    "Chapter order",
    sortChapters(manifest).map((c) => c.slug).filter((s) => remoteChapters.has(s)),
    (s) => remoteChapters.get(s)!.order,
  );
  for (const slug of commonChapters) {
    for (const lang of languages) {
      const remoteOrders = new Map(
        remoteChapters.get(slug)!.articles.filter((a) => a.language === lang).map((a) => [a.slug, a.order]),
      );
      const local = localChapters
        .get(slug)!
        .articles.filter((a) => getArticleLang(a, lang)?.ok && remoteOrders.has(a.slug))
        .map((a) => a.slug);
      compareOrder(`Chapter '${slug}' article order (${lang})`, local, (s) => remoteOrders.get(s)!);
    }
  }

  // --- Chapter bodies ---
  for (const slug of commonChapters) {
    const rc = remoteChapters.get(slug)!;
    for (const lang of languages) {
      const local = localChapterBodies.get(`${slug}:${lang}`);
      const isDefault = lang === DEFAULT_LANGUAGE;
      const remoteDoc = isDefault ? remoteChapterBodies.get(slug) : rc.translations?.[lang]?.content_json;
      if (!local) {
        // A push leaves the default-language body alone when none is declared,
        // but replaces the translations, which drops the other languages' bodies.
        if (!isDefault && remoteDoc) {
          diffs.push(`Chapter '${slug}' (${lang}) body — on remote but not in sync.json (push removes it)`);
        }
        continue;
      }
      if (isDefault && !remoteChapterBodies.has(slug)) {
        info.push(`Chapter '${slug}' (${lang}) — could not fetch body`);
        continue;
      }
      const found = firstStructureDiff(local.doc, remoteDoc, structureOptions);
      if (!found) continue;
      const localText = collapse(docText(local.doc));
      const remoteText = collapse(docText(remoteDoc));
      if (localText === remoteText) {
        diffs.push(`Chapter '${slug}' (${lang}) body formatting differs: ${found}  [${local.file}]`);
      } else {
        diffs.push(`Chapter '${slug}' (${lang}) body differs  [${local.file}]`);
        contentDiffs.push({ slug, lang, file: local.file, local: localText, remote: remoteText });
      }
    }
  }

  // --- Content ---
  // `localTexts` is rendered through the same converter the server uses, so a
  // synced article is byte-identical to the remote `content_text`. Any
  // remaining difference is a genuine content change (not formatting noise),
  // which is why this is a plain equality check rather than a fuzzy overlap.
  let matches = 0;
  let differing = 0;
  let skipped = 0;
  for (const slug of commonChapters) {
    const lc = localChapters.get(slug)!;
    const remoteArtKeys = new Set(
      remoteChapters.get(slug)!.articles.map((a) => `${a.slug}:${a.language}`),
    );
    for (const article of lc.articles) {
      for (const lang of languages) {
        const got = getArticleLang(article, lang);
        if (!got || !got.ok) continue;
        const key = `${article.slug}:${lang}`;
        // Skip articles missing on remote — already reported structurally.
        if (!remoteArtKeys.has(key)) continue;
        const localText = localTexts.get(key);
        if (localText === undefined) continue;
        const ra = remoteArticles.get(key);
        if (!ra || ra.content_text === undefined) {
          info.push(`Article '${article.slug}' (${lang}) — could not fetch content`);
          skipped++;
          continue;
        }
        const remoteNorm = collapse(ra.content_text);
        const localNorm = collapse(localText);
        const file = localFiles.get(key) ?? "";
        if (remoteNorm === localNorm) {
          // Same text: what's left is structure (code language, links, marks, …).
          const found =
            ra.content_json === undefined
              ? null
              : firstStructureDiff(localDocs.get(key), ra.content_json, structureOptions);
          if (!found) {
            matches++;
          } else {
            differing++;
            diffs.push(
              `Article '${article.slug}' (${lang}) formatting differs: ${found}${file ? `  [${file}]` : ""}`,
            );
          }
          continue;
        }
        differing++;
        diffs.push(
          `Article '${article.slug}' (${lang}) content differs${file ? `  [${file}]` : ""}`,
        );
        contentDiffs.push({ slug: article.slug, lang, file, local: localNorm, remote: remoteNorm });
      }
    }
  }
  let summary = `Content: ${matches} match, ${differing} differ`;
  if (skipped) summary += `, ${skipped} skipped`;
  info.push(summary);

  // --- Media ---
  if (remoteImages === null) {
    // Couldn't list remote images — skip rather than report false drift.
    info.push("Media comparison skipped (could not list remote images)");
  } else {
    const remoteSet = new Set(remoteImages);
    const localSet = new Set(localImages ?? []);
    for (const f of sorted(localSet).filter((x) => !remoteSet.has(x))) {
      diffs.push(`Image '${f}' — local but not on remote`);
    }
    for (const f of sorted(input.changedImages ?? [])) {
      diffs.push(`Image '${f}' — content differs`);
    }
    for (const [f, n] of [...(input.outdatedImages ?? [])].sort(([a], [b]) => (a < b ? -1 : 1))) {
      diffs.push(`Image '${f}' — ${n} older or duplicate version(s) on remote (a full push deletes them)`);
    }
    for (const f of sorted(remoteSet).filter((x) => !localSet.has(x))) {
      if (localImages === null) {
        info.push(`Image '${f}' — on remote; no local media/ folder, so push leaves it`);
      } else {
        diffs.push(`Image '${f}' — on remote but not in local media/ (a full push deletes it)`);
      }
    }
  }

  return { diffs, info, contentDiffs };
}

// --- helpers ---

function q(v: unknown): string {
  return JSON.stringify(v ?? "");
}

function arr(a: string[]): string {
  return JSON.stringify(a);
}

function arrEq(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function collapse(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function union(a: string[], b: string[]): string[] {
  return sorted(new Set([...a, ...b]));
}

function sorted(values: Iterable<string>): string[] {
  return [...values].sort();
}

function splitKey(key: string): { slug: string; lang: string } {
  const idx = key.lastIndexOf(":");
  return { slug: key.slice(0, idx), lang: key.slice(idx + 1) };
}

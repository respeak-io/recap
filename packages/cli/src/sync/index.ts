import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  loadManifest,
  validateManifest,
  getArticleLang,
  DEFAULT_LANGUAGE,
  type SyncManifest,
} from "./manifest.js";
import { selectManifest, parseSelectors } from "./select.js";
import { buildLinkMap } from "./links.js";
import { processMarkdown } from "./markdown.js";
import { markdownToTiptapRaw } from "../markdown/markdown-to-tiptap.js";
import { buildPayload, type SyncPayload } from "./payload.js";
import { computeDiff, type DiffReport } from "./diff.js";
import { imageDimensions } from "./image-dimensions.js";
import { listLocalImages, matchImages } from "./media.js";
import {
  RecapClient,
  type RecapImage,
  type RemoteArticle,
  type SyncStats,
} from "./client.js";

export interface SyncOptions {
  docsDir: string;
  url: string;
  apiKey: string;
  /**
   * Restrict the push to these chapter (`slug`) or article (`chapter/article`)
   * selectors. A scoped push is always additive — the unsent chapters/articles
   * are never pruned. Ignored by `diff`.
   */
  only?: string[];
  /**
   * Set false to push additively without `--only`: upsert everything local but
   * never delete remote items absent from the manifest. Defaults to a full
   * mirror. Ignored by `diff`.
   */
  prune?: boolean;
  onProgress?: (message: string) => void;
  onWarn?: (message: string) => void;
}

/**
 * Media tally for the push summary line. `replaced` counts images uploaded again
 * because their content changed under the same name. `deleted` counts leftover
 * remote images that were removed (full mirror pushes only); the old version of
 * an image replaced by the same push is not counted again.
 */
export interface MediaStats {
  uploaded: number;
  replaced: number;
  reused: number;
  deleted: number;
}

export interface PushResult {
  stats: SyncStats;
  media: MediaStats;
  warnings: string[];
}

export interface DiffResult {
  report: DiffReport;
  warnings: string[];
}

/** Push the docs folder to its project: validate, upload media, then sync. */
export async function push(options: SyncOptions): Promise<PushResult> {
  const warnings: string[] = [];
  const onWarn = options.onWarn ?? ((m: string) => warnings.push(m));
  const onProgress = options.onProgress ?? (() => {});

  const manifest = await loadAndValidate(options.docsDir, onProgress, onWarn);
  const client = new RecapClient({ baseUrl: options.url, apiKey: options.apiKey });

  const {
    urls: imageUrls,
    media,
    orphans,
    superseded,
    replacedFiles,
  } = await syncMedia(manifest, client, options.docsDir, onProgress, onWarn);

  onProgress("Building sync payload...");
  // Cross-links must resolve against the WHOLE doc set even on a scoped push, so
  // build the link map from the full manifest, then narrow what we actually send.
  const linkMap = buildLinkMap(manifest);
  const scoped = options.only?.length ? selectManifest(manifest, options.only) : manifest;
  const payload = await buildPayload(scoped, options.docsDir, imageUrls, linkMap, onWarn, manifest);

  // `--only` is inherently additive (a scoped push must never delete the rest);
  // `prune: false` opts a full push out of deletions too. Default stays a mirror.
  payload.prune = options.prune !== false && !options.only?.length;

  onProgress("Syncing documentation...");
  const stats = await client.sync(scoped.project_slug, payload);

  // Clean up after ourselves: a full mirror push also removes remote images that
  // are gone from local `media/`, and old versions of images whose content
  // changed. Runs only after the sync succeeded, never on
  // additive pushes, and never when there is no local `media/` folder at all
  // (that folder simply doesn't manage media). An image whose URL still appears
  // anywhere in the content is kept, as a safety net.
  if (payload.prune && orphans.length + superseded.length > 0) {
    const deleted = await pruneMedia(
      client,
      scoped.project_slug,
      orphans,
      superseded,
      payload,
      onProgress,
      onWarn,
    );
    media.deleted = deleted.filter((img) => !replacedFiles.has(img.filename)).length;
  }

  return { stats, media, warnings };
}

/** Preview differences without mutating anything (`push --dry-run`). */
export async function diff(options: SyncOptions): Promise<DiffResult> {
  const warnings: string[] = [];
  const onWarn = options.onWarn ?? ((m: string) => warnings.push(m));
  const onProgress = options.onProgress ?? (() => {});

  const manifest = await loadAndValidate(options.docsDir, onProgress, onWarn);
  const client = new RecapClient({ baseUrl: options.url, apiKey: options.apiKey });
  // Rewriting cross-links during diff also surfaces unresolved `.md` links via
  // onWarn — the same check push does — so broken links are caught read-only.
  const linkMap = buildLinkMap(manifest);

  onProgress("Fetching remote project...");
  let remote;
  try {
    remote = await client.getProject(manifest.project_slug);
  } catch (err) {
    throw new Error(
      `Could not fetch remote project '${manifest.project_slug}': ${(err as Error).message}`,
    );
  }

  const remoteChapterSlugs = new Set(remote.chapters.map((c) => c.slug));
  const remoteArtKeysByChapter = new Map(
    remote.chapters.map((c) => [c.slug, new Set(c.articles.map((a) => `${a.slug}:${a.language}`))]),
  );

  // Skip media comparison (rather than report false drift) if the list fails.
  let remoteImageList: RecapImage[] | null;
  try {
    remoteImageList = (await client.listImages(manifest.project_slug)).images;
  } catch {
    remoteImageList = null;
  }
  const localImages = await listLocalImages(options.docsDir);
  if (remoteImageList && localImages) onProgress("Comparing images...");
  const matches = await matchImages(options.docsDir, localImages ?? [], remoteImageList ?? [], client, onWarn);
  // The same media/ -> URL mapping push uses, so image sources compare equal. A
  // changed image maps to its remote version: it is reported once, as an image,
  // not again for every article that shows it.
  const imageUrls = Object.fromEntries(
    matches.flatMap((m) => (m.state === "new" ? [] : [[m.filename, m.current.url]])),
  );

  // Render local markdown through the SAME pipeline as push/server: process it
  // (strip H1, rewrite cross-links, swap media), then run the shared
  // markdown->Tiptap converter.
  const render = async (file: string) => {
    const raw = await readFile(path.join(options.docsDir, file), "utf-8");
    const processed = processMarkdown(raw, file, linkMap, manifest.project_slug, imageUrls, onWarn);
    return processed ? markdownToTiptapRaw(processed) : null;
  };

  onProgress("Checking chapter bodies...");
  const localChapterBodies = new Map<string, { doc: unknown; file: string }>();
  const remoteChapterBodies = new Map<string, unknown>();
  for (const chapter of manifest.chapters) {
    for (const [lang, file] of Object.entries(chapter.content ?? {})) {
      const rendered = await render(file);
      if (!rendered) continue; // push skips an empty body, too
      localChapterBodies.set(`${chapter.slug}:${lang}`, { doc: rendered.doc, file });
    }
    if (!remoteChapterSlugs.has(chapter.slug)) continue;
    if (!localChapterBodies.has(`${chapter.slug}:${DEFAULT_LANGUAGE}`)) continue;
    const remoteChapter = await withRetry(
      () => client.getChapter(manifest.project_slug, chapter.slug),
      `Could not fetch remote chapter '${chapter.slug}'`,
      onWarn,
    );
    if (remoteChapter) remoteChapterBodies.set(chapter.slug, remoteChapter.content_json);
  }

  const remoteArticles = new Map<string, RemoteArticle>();
  const localTexts = new Map<string, string>();
  const localDocs = new Map<string, unknown>();
  const localFiles = new Map<string, string>();

  onProgress("Checking article content...");
  for (const chapter of manifest.chapters) {
    const remoteKeys = remoteArtKeysByChapter.get(chapter.slug);
    for (const article of chapter.articles) {
      for (const lang of manifest.languages) {
        const got = getArticleLang(article, lang);
        if (!got || !got.ok) continue;
        const key = `${article.slug}:${lang}`;
        // A truly-synced article is identical to the remote content.
        const rendered = (await render(got.value.file)) ?? markdownToTiptapRaw("");
        localTexts.set(key, rendered.text);
        localDocs.set(key, rendered.doc);
        localFiles.set(key, got.value.file);
        // Only fetch remote content for articles that exist on both sides.
        if (!remoteChapterSlugs.has(chapter.slug) || !remoteKeys?.has(key)) continue;
        const ra = await withRetry(
          () => client.getArticle(manifest.project_slug, article.slug, lang),
          `Could not fetch remote article '${article.slug}' (${lang})`,
          onWarn,
        );
        if (ra) remoteArticles.set(key, ra);
      }
    }
  }

  const report = computeDiff({
    manifest,
    remote,
    remoteArticles,
    remoteImages: remoteImageList?.map((i) => i.filename) ?? null,
    localImages,
    changedImages: matches.filter((m) => m.state === "changed").map((m) => m.filename),
    outdatedImages: new Map(
      matches.flatMap((m) => (m.state === "same" && m.others.length ? [[m.filename, m.others.length]] : [])),
    ),
    localTexts,
    localDocs,
    localFiles,
    localChapterBodies,
    remoteChapterBodies,
  });

  return { report, warnings };
}

export interface RemoveOptions {
  docsDir: string;
  url: string;
  apiKey: string;
  /** Chapter (`slug`) or article (`chapter/article`) selectors to delete. */
  selectors: string[];
  onProgress?: (message: string) => void;
}

export interface RemoveResult {
  /** Deleted whole-chapter slugs (articles cascade server-side). */
  chapters: string[];
  /** Deleted article selectors (`chapter/article`). */
  articles: string[];
}

/**
 * Delete chapters/articles from the remote project by slug selector — the
 * additive counterpart to a scoped `push`. Only `sync.json`'s `project_slug` is
 * read from the docs folder; the targets need not exist locally (you typically
 * run this after removing files). Whole-chapter deletes cascade to their
 * articles; article deletes remove every language sharing that slug.
 */
export async function remove(options: RemoveOptions): Promise<RemoveResult> {
  const manifest = await loadManifest(options.docsDir);
  const client = new RecapClient({ baseUrl: options.url, apiKey: options.apiKey });
  const onProgress = options.onProgress ?? (() => {});
  const { chapters, articles } = parseSelectors(options.selectors);

  const result: RemoveResult = { chapters: [], articles: [] };
  for (const ch of chapters) {
    onProgress(`Deleting chapter '${ch}'...`);
    await client.deleteChapter(manifest.project_slug, ch);
    result.chapters.push(ch);
  }
  for (const { chapter, article } of articles) {
    onProgress(`Deleting article '${chapter}/${article}'...`);
    await client.deleteArticle(manifest.project_slug, article);
    result.articles.push(`${chapter}/${article}`);
  }
  return result;
}

// --- internals ---

/**
 * Fetch something for the content comparison. Transient failures (network, 5xx,
 * 429) get one retry; if that also fails the reason is surfaced as a warning
 * instead of being swallowed, and the item shows as "could not fetch" in the
 * report.
 */
async function withRetry<T>(
  fetchOnce: () => Promise<T>,
  failure: string,
  onWarn: (message: string) => void,
): Promise<T | null> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await fetchOnce();
    } catch (err) {
      lastError = err;
    }
  }
  onWarn(`${failure}: ${(lastError as Error)?.message ?? lastError}`);
  return null;
}

async function loadAndValidate(
  docsDir: string,
  onProgress: (message: string) => void,
  onWarn: (message: string) => void,
): Promise<SyncManifest> {
  const manifest = await loadManifest(docsDir);
  onProgress("Validating sync.json...");
  const report = validateManifest(manifest, docsDir);
  for (const w of report.warnings) onWarn(w);
  if (report.errors.length > 0) {
    throw new Error(`Validation failed:\n${report.errors.map((e) => `  ✗ ${e}`).join("\n")}`);
  }
  return manifest;
}

async function syncMedia(
  manifest: SyncManifest,
  client: RecapClient,
  docsDir: string,
  onProgress: (message: string) => void,
  onWarn: (message: string) => void,
): Promise<{
  urls: Record<string, string>;
  media: MediaStats;
  /** Remote images with no local file of that name. */
  orphans: RecapImage[];
  /** Remote versions of a local file that are not (or no longer) its current one. */
  superseded: RecapImage[];
  replacedFiles: Set<string>;
}> {
  const media: MediaStats = { uploaded: 0, replaced: 0, reused: 0, deleted: 0 };
  const urls: Record<string, string> = {};
  const superseded: RecapImage[] = [];
  const replacedFiles = new Set<string>();

  const localFiles = await listLocalImages(docsDir);
  if (!localFiles) return { urls, media, orphans: [], superseded, replacedFiles };

  onProgress(`Comparing ${localFiles.length} media file(s)...`);
  const slug = manifest.project_slug;
  const remote = (await client.listImages(slug)).images;
  const matches = await matchImages(docsDir, localFiles, remote, client, onWarn);

  for (const match of matches) {
    const { filename } = match;
    const filepath = path.join(docsDir, "media", filename);

    if (match.state === "same" || match.state === "unknown") {
      const { current } = match;
      urls[filename] = current.url;
      media.reused++;
      if (match.state === "same") superseded.push(...match.others);
      if (!current.width || !current.height) {
        const dim = imageDimensions(await readFile(filepath));
        if (dim) await client.patchImage(slug, current.id, dim);
      }
      continue;
    }

    // Every upload gets its own storage path, so a changed image also gets a new
    // URL and no browser or CDN cache can keep serving the old one.
    onProgress(`Uploading ${filename}...`);
    const result = await client.uploadImage(slug, filepath);
    urls[filename] = result.url;
    const meta: Parameters<RecapClient["patchImage"]>[2] = {
      ...imageDimensions(await readFile(filepath)),
    };
    if (match.state === "changed") {
      media.replaced++;
      replacedFiles.add(filename);
      superseded.push(match.current, ...match.others);
      if (match.current.alt_text) meta.alt_text = match.current.alt_text;
    } else {
      media.uploaded++;
    }
    if (Object.keys(meta).length > 0) await client.patchImage(slug, result.imageId, meta);
  }

  const local = new Set(localFiles);
  return {
    urls,
    media,
    orphans: remote.filter((img) => !local.has(img.filename)),
    superseded,
    replacedFiles,
  };
}

/**
 * Delete remote images that are no longer in local `media/`, and superseded
 * versions of those that are. Images still referenced by URL in the content are
 * kept (and reported). Returns the images actually deleted; per-image failures
 * become warnings.
 */
async function pruneMedia(
  client: RecapClient,
  projectSlug: string,
  orphans: RecapImage[],
  superseded: RecapImage[],
  payload: SyncPayload,
  onProgress: (message: string) => void,
  onWarn: (message: string) => void,
): Promise<RecapImage[]> {
  // The one piece of content a mirror push leaves alone is a default-language
  // chapter body that sync.json does not declare, e.g. one written in the
  // dashboard. It is not in the payload, so look at the stored one.
  let content = JSON.stringify(payload);
  for (const chapter of payload.chapters) {
    if (chapter.content) continue;
    const stored = await withRetry(
      () => client.getChapter(projectSlug, chapter.slug),
      `Kept unused remote images: could not check chapter '${chapter.slug}' for references`,
      onWarn,
    );
    if (!stored) return [];
    content += JSON.stringify(stored.content_json ?? null);
  }

  const unused: RecapImage[] = [];
  const collect = (images: RecapImage[], kept: (filename: string) => string) => {
    for (const img of images) {
      if (content.includes(img.url)) onWarn(kept(img.filename));
      else unused.push(img);
    }
  };
  collect(orphans, (f) => `Kept remote image '${f}': not in media/ but still referenced by URL`);
  collect(superseded, (f) => `Kept old version of remote image '${f}': still referenced by URL`);
  if (unused.length === 0) return [];

  onProgress(`Deleting ${unused.length} unused remote image(s)...`);
  const result = await client.deleteImages(projectSlug, unused.map((img) => img.id));
  const names = new Map(unused.map((img) => [img.id, img.filename]));
  for (const e of result.errors ?? []) {
    onWarn(`Could not delete remote image '${names.get(e.id) ?? e.id}': ${e.error}`);
  }
  const deleted = new Set(result.deleted ?? []);
  return unused.filter((img) => deleted.has(img.id));
}

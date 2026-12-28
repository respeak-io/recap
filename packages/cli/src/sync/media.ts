import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import type { RecapClient, RecapImage } from "./client.js";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"]);
const CONCURRENCY = 8;

/** Image files in `media/`, sorted; null when there is no `media/` folder. */
export async function listLocalImages(docsDir: string): Promise<string[] | null> {
  const mediaDir = path.join(docsDir, "media");
  if (!existsSync(mediaDir)) return null;
  return (await readdir(mediaDir))
    .filter((f) => IMAGE_EXTENSIONS.has(path.extname(f).toLowerCase()))
    .sort();
}

/**
 * How a local image relates to the remote images of the same name. There can be
 * several of those: an additive push uploads a new version but deletes nothing.
 *
 * - `same`: `current` has identical content; `others` are the remaining versions.
 * - `changed`: no version has the local content.
 * - `unknown`: the content could not be compared (a warning says why).
 */
export type ImageMatch =
  | { filename: string; state: "new" }
  | { filename: string; state: "same" | "changed" | "unknown"; current: RecapImage; others: RecapImage[] };

/**
 * Match every local image to the remote by content. The server sends a sha256
 * per image; only where it is missing (an older server, or a file the server
 * could not hash yet) is the remote file downloaded and hashed here.
 */
export async function matchImages(
  docsDir: string,
  localFiles: string[],
  remote: RecapImage[],
  client: RecapClient,
  onWarn: (message: string) => void,
): Promise<ImageMatch[]> {
  // The API lists newest first.
  const versions = new Map<string, RecapImage[]>();
  for (const img of remote) versions.set(img.filename, [...(versions.get(img.filename) ?? []), img]);

  return mapLimit(localFiles, CONCURRENCY, async (filename): Promise<ImageMatch> => {
    const candidates = versions.get(filename);
    if (!candidates) return { filename, state: "new" };
    const result = (state: "same" | "changed" | "unknown", current: RecapImage): ImageMatch => ({
      filename,
      state,
      current,
      others: candidates.filter((img) => img !== current),
    });

    const local = localHashes(filename, await readFile(path.join(docsDir, "media", filename)));
    // Among identical versions the oldest wins: it is the one existing content uses.
    const oldestFirst = [...candidates].reverse();
    const known = oldestFirst.find((img) => img.sha256 && local.has(img.sha256));
    if (known) return result("same", known);

    let failure: unknown;
    for (const img of oldestFirst.filter((c) => !c.sha256)) {
      try {
        if (local.has(sha256(await client.downloadImage(img.url)))) return result("same", img);
      } catch (err) {
        failure = err;
      }
    }
    if (failure) {
      onWarn(
        `Could not compare image '${filename}' with the remote version, so a change would go unnoticed: ` +
          `${(failure as Error)?.message ?? failure}`,
      );
      return result("unknown", candidates[0]);
    }
    return result("changed", candidates[0]);
  });
}

/**
 * Hashes that count as "the same content". SVG is text, so a Windows checkout
 * may hold it with CRLF line endings while the server has the LF version.
 */
function localHashes(filename: string, bytes: Buffer): Set<string> {
  const hashes = new Set([sha256(bytes)]);
  if (path.extname(filename).toLowerCase() === ".svg") {
    hashes.add(sha256(Buffer.from(bytes.toString("latin1").replace(/\r\n/g, "\n"), "latin1")));
  }
  return hashes;
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** `Promise.all(items.map(fn))` with at most `limit` running at once; keeps order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

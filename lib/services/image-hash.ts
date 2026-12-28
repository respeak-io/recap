import { createHash } from "crypto";
import { SupabaseClient } from "@supabase/supabase-js";

const BACKFILL_CONCURRENCY = 8;
/** Stop starting new downloads after this long, so a big project can't time the request out. */
const BACKFILL_BUDGET_MS = 20_000;

/** Lowercase hex sha256 of a file's bytes. */
export async function sha256Hex(file: Blob): Promise<string> {
  return createHash("sha256").update(Buffer.from(await file.arrayBuffer())).digest("hex");
}

/**
 * Fill in `sha256` for images uploaded before the hash was recorded: hash the
 * stored file and save the result, so each image is only ever read once. Images
 * that can't be read, or don't fit in the time budget, keep `null` and are
 * picked up by the next call.
 */
export async function backfillImageHashes<
  T extends { id: string; storage_path: string; sha256: string | null },
>(db: SupabaseClient, images: T[], budgetMs = BACKFILL_BUDGET_MS): Promise<T[]> {
  const hashes = new Map<string, string>();
  const queue = images.filter((img) => !img.sha256);
  const deadline = Date.now() + budgetMs;

  const worker = async () => {
    while (queue.length > 0 && Date.now() < deadline) {
      const img = queue.shift()!;
      try {
        const { data, error } = await db.storage.from("assets").download(img.storage_path);
        if (error || !data) throw error ?? new Error("empty download");
        const sha256 = await sha256Hex(data);
        hashes.set(img.id, sha256);
        const { error: saveError } = await db.from("images").update({ sha256 }).eq("id", img.id);
        if (saveError) throw saveError;
      } catch (err) {
        console.error(`[media/images] Could not backfill hash of image ${img.id}:`, err);
      }
    }
  };
  await Promise.all(Array.from({ length: BACKFILL_CONCURRENCY }, worker));

  return images.map((img) => ({ ...img, sha256: img.sha256 ?? hashes.get(img.id) ?? null }));
}

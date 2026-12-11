export const WEBSITE_URL_ERROR = "website_url must be an http(s) URL";

/** Validate a project's `website_url`. `null` and `""` clear it. */
export function parseWebsiteUrl(
  input: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (input === null) return { ok: true, value: null };
  if (typeof input !== "string") return { ok: false, error: WEBSITE_URL_ERROR };
  const value = input.trim();
  if (value === "") return { ok: true, value: null };
  if (!/^https?:\/\/\S+$/i.test(value) || !URL.canParse(value)) {
    return { ok: false, error: WEBSITE_URL_ERROR };
  }
  return { ok: true, value };
}

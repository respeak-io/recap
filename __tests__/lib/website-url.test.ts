import { describe, expect, it } from "vitest";
import { parseWebsiteUrl } from "@/lib/website-url";

describe("parseWebsiteUrl", () => {
  it.each(["https://example.com", "http://example.com/de?x=1#y", "HTTPS://Example.com"])("accepts %s", (url) => {
    expect(parseWebsiteUrl(url)).toEqual({ ok: true, value: url });
  });

  it("trims, and treats null and empty strings as no link", () => {
    expect(parseWebsiteUrl("  https://example.com ")).toEqual({ ok: true, value: "https://example.com" });
    for (const empty of [null, "", "  "]) expect(parseWebsiteUrl(empty)).toEqual({ ok: true, value: null });
  });

  it.each([
    "javascript:alert(1)",
    " JavaScript:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html,<script>1</script>",
    "ftp://example.com",
    "//example.com",
    "example.com",
    "https://",
    "https://exa mple.com",
    42,
    {},
  ])("rejects %j", (url) => {
    expect(parseWebsiteUrl(url).ok).toBe(false);
  });
});

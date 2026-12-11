import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeRequest, mockSupabase } from "../helpers/mock-supabase";

const supabaseMock = mockSupabase();
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => supabaseMock.client) }));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));

const { revalidateTag } = await import("next/cache");
const { PUT } = await import("@/app/api/projects/[id]/details/route");

const put = (body: unknown) =>
  PUT(makeRequest("http://localhost/api/projects/p1/details", { method: "PUT", body }), {
    params: Promise.resolve({ id: "p1" }),
  });

describe("PUT /api/projects/[id]/details website_url", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    supabaseMock.setTable("projects", { data: { id: "p1" } });
  });

  it("stores the URL and purges the docs cache", async () => {
    const res = await put({ name: "Docs", website_url: "https://example.com" });
    expect(res.status).toBe(200);
    expect(supabaseMock.getChain("projects").update).toHaveBeenCalledWith({
      name: "Docs",
      website_url: "https://example.com",
    });
    expect(revalidateTag).toHaveBeenCalledWith("docs", { expire: 0 });
  });

  it("clears the URL with an empty string and leaves it alone when omitted", async () => {
    await put({ website_url: "" });
    expect(supabaseMock.getChain("projects").update).toHaveBeenLastCalledWith({ website_url: null });
    await put({ name: "Docs" });
    expect(supabaseMock.getChain("projects").update).toHaveBeenLastCalledWith({ name: "Docs" });
  });

  it("rejects a javascript: URL without writing or purging", async () => {
    const res = await put({ name: "Docs", website_url: "javascript:alert(1)" });
    expect(res.status).toBe(422);
    expect(supabaseMock.getChain("projects").update).not.toHaveBeenCalled();
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});

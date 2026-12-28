import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHash } from "crypto";
import { mockSupabase, makeRequest } from "../../helpers/mock-supabase";

let mock: ReturnType<typeof mockSupabase>;
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: () => mock.client }));
vi.mock("@/lib/api-key-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-key-auth")>()),
  validateApiKey: vi.fn().mockResolvedValue({ orgId: "org-1", keyId: "key-1" }),
}));

const { GET, POST } = await import("@/app/api/v1/projects/[slug]/media/images/route");
const { backfillImageHashes } = await import("@/lib/services/image-hash");

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const URL_ = "http://localhost/api/v1/projects/docs/media/images";
const params = { params: Promise.resolve({ slug: "docs" }) };
const row = (id: string, sha256: string | null) => ({
  id, storage_path: `p/${id}.png`, filename: `${id}.png`, alt_text: "", width: 1, height: 1, created_at: "", sha256,
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  mock = mockSupabase();
  mock.setTable("projects", { data: { id: "proj-1", slug: "docs" } });
});

describe("GET /media/images", () => {
  it("returns stored hashes without reading the files", async () => {
    mock.setTable("images", { data: [row("a", "abc")] });
    const { images } = await (await GET(makeRequest(URL_), params)).json();
    expect(images).toMatchObject([{ id: "a", url: "https://cdn.test/p/a.png", sha256: "abc" }]);
    expect(mock.getBucket("assets").download).not.toHaveBeenCalled();
  });

  it("hashes images uploaded before the column existed, and saves the result", async () => {
    mock.setTable("images", { data: [row("a", "abc"), row("old", null)] });
    mock.getBucket("assets").download.mockResolvedValue({ data: new Blob(["old bytes"]), error: null });
    const { images } = await (await GET(makeRequest(URL_), params)).json();
    expect(images.map((i: { sha256: string }) => i.sha256)).toEqual(["abc", sha("old bytes")]);
    expect(mock.getBucket("assets").download.mock.calls).toEqual([["p/old.png"]]);
    expect(mock.getChain("images").update).toHaveBeenCalledWith({ sha256: sha("old bytes") });
  });

  it("still lists an image whose file cannot be read, with a null hash", async () => {
    mock.setTable("images", { data: [row("gone", null)] });
    mock.getBucket("assets").download.mockResolvedValue({ data: null, error: new Error("not found") });
    const res = await GET(makeRequest(URL_), params);
    expect(res.status).toBe(200);
    expect((await res.json()).images).toMatchObject([{ id: "gone", sha256: null }]);
    expect(mock.getChain("images").update).not.toHaveBeenCalled();
  });
});

it("backfill leaves images for the next call once its time is up", async () => {
  const result = await backfillImageHashes(mock.client as never, [row("a", null)], 0);
  expect(result[0].sha256).toBeNull();
  expect(mock.getBucket("assets").download).not.toHaveBeenCalled();
});

describe("POST /media/images", () => {
  it("stores the content hash with the image", async () => {
    mock.setTable("images", { data: { id: "new" } });
    const form = new FormData();
    form.append("file", new File(["png bytes"], "a.png", { type: "image/png" }));
    const res = await POST(new Request(URL_, { method: "POST", body: form }), params);
    expect(res.status).toBe(201);
    expect(mock.getChain("images").insert).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "a.png", sha256: sha("png bytes") }),
    );
  });
});

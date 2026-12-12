import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockSupabase, makeRequest } from "../helpers/mock-supabase";

const session = mockSupabase();
const service = mockSupabase();
const createUser = vi.fn();
(service.client as unknown as { auth: Record<string, unknown> }).auth.admin = { createUser };

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => session.client),
}));
vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: vi.fn(() => service.client),
}));

const { requireOrgRole } = await import("@/lib/orgs/server");
const { resetRateLimits } = await import("@/lib/rate-limit");
const { POST: createOrg } = await import("@/app/api/orgs/route");
const { POST: switchOrg } = await import("@/app/api/orgs/active/route");
const { PATCH: renameOrg } = await import("@/app/api/orgs/[id]/route");
const { POST: addMember } = await import("@/app/api/orgs/[id]/members/route");
const { PATCH: changeRole, DELETE: removeMember } = await import(
  "@/app/api/orgs/[id]/members/[userId]/route"
);

const ORG = "org-1";
const params = (extra: Record<string, string> = {}) => ({ params: Promise.resolve({ id: ORG, ...extra }) });

function signedInAs(role: string | null, { admin = false } = {}) {
  session.client.auth.getUser = vi.fn().mockResolvedValue({
    data: { user: { id: "owner-1", email: "owner@example.com", app_metadata: admin ? { recap_admin: true } : {} } },
    error: null,
  });
  session.setTable("organization_members", { data: role ? { role } : null });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  for (const t of ["organization_members", "org_invites", "organizations"]) service.setTable(t, { data: null });
  service.client.rpc = vi.fn().mockResolvedValue({ data: null, error: null });
});

describe("requireOrgRole", () => {
  it("returns 401 when signed out", async () => {
    session.client.auth.getUser = vi.fn().mockResolvedValue({ data: { user: null }, error: null });
    const res = await requireOrgRole(ORG, ["owner"]);
    expect((res as Response).status).toBe(401);
  });

  it("returns 404 for non-members and 403 for the wrong role", async () => {
    signedInAs(null);
    expect(((await requireOrgRole(ORG, ["owner"])) as Response).status).toBe(404);
    signedInAs("editor");
    expect(((await requireOrgRole(ORG, ["owner"])) as Response).status).toBe(403);
  });

  it("returns the caller for an allowed role", async () => {
    signedInAs("owner");
    const res = await requireOrgRole(ORG, ["owner"]);
    expect(res).toMatchObject({ role: "owner", user: { id: "owner-1" } });
  });
});

describe("POST /api/orgs/active", () => {
  it("sets the cookie for a member", async () => {
    signedInAs("editor");
    const res = await switchOrg(makeRequest("http://x/api/orgs/active", { method: "POST", body: { orgId: ORG } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain(`recap-active-org=${ORG}`);
  });

  it("refuses an org the caller is not in", async () => {
    signedInAs(null);
    const res = await switchOrg(makeRequest("http://x/api/orgs/active", { method: "POST", body: { orgId: ORG } }));
    expect(res.status).toBe(404);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

describe("PATCH /api/orgs/[id]", () => {
  it("renames for owners", async () => {
    signedInAs("owner");
    const res = await renameOrg(makeRequest("http://x", { method: "PATCH", body: { name: " Respeak " } }), params());
    expect(res.status).toBe(200);
    expect(service.getChain("organizations").update).toHaveBeenCalledWith({ name: "Respeak" });
  });

  it("rejects editors and empty names", async () => {
    signedInAs("editor");
    expect((await renameOrg(makeRequest("http://x", { method: "PATCH", body: { name: "X" } }), params())).status).toBe(403);
    signedInAs("owner");
    expect((await renameOrg(makeRequest("http://x", { method: "PATCH", body: { name: " " } }), params())).status).toBe(422);
  });
});

describe("POST /api/orgs/[id]/members", () => {
  const req = (body: unknown) => makeRequest("http://x", { method: "POST", body });

  it("validates e-mail and role", async () => {
    signedInAs("owner");
    expect((await addMember(req({ email: "nope" }), params())).status).toBe(422);
    expect((await addMember(req({ email: "a@b.de", role: "viewer" }), params())).status).toBe(422);
  });

  it("adds an existing account as a member", async () => {
    signedInAs("owner");
    service.client.rpc = vi.fn().mockResolvedValue({ data: "user-2", error: null });
    const res = await addMember(req({ email: "Freddy@Respeak.io", role: "editor" }), params());
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ status: "added", email: "freddy@respeak.io" });
    expect(service.getChain("organization_members").insert).toHaveBeenCalledWith({
      org_id: ORG,
      user_id: "user-2",
      role: "editor",
    });
    expect(createUser).not.toHaveBeenCalled();
  });

  it("returns 409 when the account is already a member", async () => {
    signedInAs("owner");
    service.client.rpc = vi.fn().mockResolvedValue({ data: "user-2", error: null });
    service.setTable("organization_members", { error: { code: "23505", message: "duplicate key" } });
    expect((await addMember(req({ email: "a@b.de" }), params())).status).toBe(409);
  });

  it("refuses editors", async () => {
    signedInAs("editor");
    expect((await addMember(req({ email: "a@b.de" }), params())).status).toBe(403);
    expect(service.client.rpc).not.toHaveBeenCalled();
  });

  it("lets only Recap admins create accounts", async () => {
    signedInAs("owner");
    const res = await addMember(req({ email: "new@example.com" }), params());
    expect(res.status).toBe(403);
    expect(service.getChain("org_invites").upsert).not.toHaveBeenCalled();
    expect(createUser).not.toHaveBeenCalled();
  });

  it("rate-limits adding members per user", async () => {
    signedInAs("owner");
    service.client.rpc = vi.fn().mockResolvedValue({ data: "user-2", error: null });
    for (let i = 0; i < 30; i++) await addMember(req({ email: "a@b.de" }), params());
    expect((await addMember(req({ email: "a@b.de" }), params())).status).toBe(429);
  });

  it("creates a new account through an invite, without a personal org", async () => {
    signedInAs("owner", { admin: true });
    createUser.mockResolvedValue({ data: { user: { id: "new-1" } }, error: null });
    service.setTable("organization_members", { data: { id: "m-new" } });
    const res = await addMember(req({ email: "new@example.com", role: "owner" }), params());
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json).toMatchObject({ status: "created", role: "owner" });
    expect(json.tempPassword).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(service.getChain("org_invites").upsert).toHaveBeenCalledWith(
      { org_id: ORG, email: "new@example.com", role: "owner", created_by: "owner-1" },
      { onConflict: "org_id,email" },
    );
    expect(createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "new@example.com",
        email_confirm: true,
        password: json.tempPassword,
        user_metadata: { must_change_password: true },
      }),
    );
  });

  it("adds the membership itself when the trigger did not", async () => {
    signedInAs("owner", { admin: true });
    createUser.mockResolvedValue({ data: { user: { id: "new-1" } }, error: null });
    const res = await addMember(req({ email: "new@example.com" }), params());
    expect(res.status).toBe(201);
    expect(service.getChain("organization_members").insert).toHaveBeenCalledWith({
      org_id: ORG,
      user_id: "new-1",
      role: "editor",
    });
  });

  it("drops the invite when the account cannot be created", async () => {
    signedInAs("owner", { admin: true });
    createUser.mockResolvedValue({ data: { user: null }, error: { message: "boom" } });
    const res = await addMember(req({ email: "new@example.com" }), params());
    expect(res.status).toBe(500);
    expect(service.getChain("org_invites").delete).toHaveBeenCalled();
  });

  it("adds the account another org created in the meantime", async () => {
    signedInAs("owner", { admin: true });
    service.client.rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: "raced-1", error: null });
    createUser.mockResolvedValue({ data: { user: null }, error: { message: "already registered" } });
    const res = await addMember(req({ email: "new@example.com" }), params());
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ status: "added" });
    expect(service.getChain("organization_members").insert).toHaveBeenCalledWith({
      org_id: ORG,
      user_id: "raced-1",
      role: "editor",
    });
  });
});

describe("member role changes and removal", () => {
  const members = [
    { user_id: "owner-1", role: "owner" },
    { user_id: "user-2", role: "editor" },
  ];
  const memberParams = (userId: string) => ({ params: Promise.resolve({ id: ORG, userId }) });

  it("keeps the last owner", async () => {
    signedInAs("owner");
    service.setTable("organization_members", { data: members });
    const demote = await changeRole(
      makeRequest("http://x", { method: "PATCH", body: { role: "editor" } }),
      memberParams("owner-1"),
    );
    expect(demote.status).toBe(409);
    const remove = await removeMember(makeRequest("http://x", { method: "DELETE" }), memberParams("owner-1"));
    expect(remove.status).toBe(409);
  });

  it("changes a role and removes a member", async () => {
    signedInAs("owner");
    service.setTable("organization_members", { data: members });
    const promote = await changeRole(
      makeRequest("http://x", { method: "PATCH", body: { role: "owner" } }),
      memberParams("user-2"),
    );
    expect(promote.status).toBe(200);
    expect(service.getChain("organization_members").update).toHaveBeenCalledWith({ role: "owner" });
    const remove = await removeMember(makeRequest("http://x", { method: "DELETE" }), memberParams("user-2"));
    expect(remove.status).toBe(200);
    expect(service.getChain("organization_members").delete).toHaveBeenCalled();
  });

  it("maps the database last-owner guard to 409", async () => {
    signedInAs("owner");
    service.setTable("organization_members", {
      data: [
        { user_id: "owner-1", role: "owner" },
        { user_id: "user-2", role: "owner" },
      ],
      error: null,
    });
    // Both owners pass the check in the route; the trigger refuses the write.
    const chain = service.getChain("organization_members");
    const failing: Record<string, unknown> = {
      then: (r: (v: unknown) => unknown) => r({ data: null, error: { message: "org_needs_owner" } }),
    };
    failing.eq = vi.fn(() => failing);
    chain.update = vi.fn(() => failing);
    chain.delete = vi.fn(() => failing);
    const demote = await changeRole(
      makeRequest("http://x", { method: "PATCH", body: { role: "editor" } }),
      memberParams("user-2"),
    );
    expect(demote.status).toBe(409);
    const remove = await removeMember(makeRequest("http://x", { method: "DELETE" }), memberParams("user-2"));
    expect(remove.status).toBe(409);
  });

  it("rejects an unknown role", async () => {
    signedInAs("owner");
    const res = await changeRole(
      makeRequest("http://x", { method: "PATCH", body: { role: "viewer" } }),
      memberParams("user-2"),
    );
    expect(res.status).toBe(422);
  });

  it("returns 404 for someone outside the org and 403 for editors", async () => {
    signedInAs("owner");
    service.setTable("organization_members", { data: members });
    expect((await removeMember(makeRequest("http://x", { method: "DELETE" }), memberParams("ghost"))).status).toBe(404);
    signedInAs("editor");
    expect((await removeMember(makeRequest("http://x", { method: "DELETE" }), memberParams("user-2"))).status).toBe(403);
  });
});

describe("POST /api/orgs", () => {
  const req = (body: unknown) => makeRequest("http://x/api/orgs", { method: "POST", body });

  it("returns 401 when signed out and 422 for a bad name", async () => {
    session.client.auth.getUser = vi.fn().mockResolvedValue({ data: { user: null }, error: null });
    expect((await createOrg(req({ name: "X" }))).status).toBe(401);
    signedInAs(null);
    expect((await createOrg(req({ name: "  " }))).status).toBe(422);
  });

  it("creates the org, makes the caller owner and switches to it", async () => {
    signedInAs(null);
    service.setTable("organizations", { data: { id: "org-new", name: "Sandbox" } });
    const res = await createOrg(req({ name: " Sandbox " }));
    expect(res.status).toBe(201);
    expect(service.getChain("organizations").insert).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Sandbox" }),
    );
    expect(service.getChain("organization_members").insert).toHaveBeenCalledWith({
      org_id: "org-new",
      user_id: "owner-1",
      role: "owner",
    });
    expect(res.headers.get("set-cookie")).toContain("recap-active-org=org-new");
  });

  it("deletes the org again when the membership cannot be written", async () => {
    signedInAs(null);
    service.setTable("organizations", { data: { id: "org-new", name: "Sandbox" } });
    service.setTable("organization_members", { error: { message: "boom" } });
    const res = await createOrg(req({ name: "Sandbox" }));
    expect(res.status).toBe(500);
    expect(service.getChain("organizations").delete).toHaveBeenCalled();
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

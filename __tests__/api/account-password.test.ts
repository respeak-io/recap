import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockSupabase, makeRequest } from "../helpers/mock-supabase";

const session = mockSupabase();
const updateUser = vi.fn();
const verifierSignIn = vi.fn();
const verifierSignOut = vi.fn().mockResolvedValue({ error: null });

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => session.client),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({ auth: { signInWithPassword: verifierSignIn, signOut: verifierSignOut } })),
}));

const { POST } = await import("@/app/api/account/password/route");
const { resetRateLimits } = await import("@/lib/rate-limit");

const req = (body: unknown) => makeRequest("http://x/api/account/password", { method: "POST", body });

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  session.client.auth.getUser = vi.fn().mockResolvedValue({
    data: { user: { id: "u1", email: "freddy@respeak.io" } },
    error: null,
  });
  (session.client.auth as unknown as { updateUser: typeof updateUser }).updateUser = updateUser;
  updateUser.mockResolvedValue({ data: {}, error: null });
});

describe("POST /api/account/password", () => {
  it("returns 401 when signed out", async () => {
    session.client.auth.getUser = vi.fn().mockResolvedValue({ data: { user: null }, error: null });
    expect((await POST(req({ currentPassword: "a", newPassword: "long-enough-pw" }))).status).toBe(401);
  });

  it("rejects short or unchanged passwords before checking the current one", async () => {
    expect((await POST(req({ currentPassword: "old", newPassword: "short" }))).status).toBe(422);
    expect((await POST(req({ currentPassword: "same-password!", newPassword: "same-password!" }))).status).toBe(422);
    expect(verifierSignIn).not.toHaveBeenCalled();
  });

  it("refuses a wrong current password", async () => {
    verifierSignIn.mockResolvedValue({ error: { message: "Invalid login credentials" } });
    const res = await POST(req({ currentPassword: "wrong", newPassword: "long-enough-pw" }));
    expect(res.status).toBe(403);
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("changes the password and clears the temporary-password flag", async () => {
    verifierSignIn.mockResolvedValue({ error: null });
    const res = await POST(req({ currentPassword: "temp-pw", newPassword: "long-enough-pw" }));
    expect(res.status).toBe(200);
    expect(verifierSignIn).toHaveBeenCalledWith({ email: "freddy@respeak.io", password: "temp-pw" });
    expect(verifierSignOut).toHaveBeenCalledWith({ scope: "local" });
    expect(updateUser).toHaveBeenCalledWith({
      password: "long-enough-pw",
      data: { must_change_password: false },
    });
  });

  it("reports a failed update", async () => {
    verifierSignIn.mockResolvedValue({ error: null });
    updateUser.mockResolvedValue({ data: {}, error: { message: "Password is known to be weak" } });
    const res = await POST(req({ currentPassword: "temp-pw", newPassword: "long-enough-pw" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Password is known to be weak" });
  });

  it("limits current-password guesses per user", async () => {
    verifierSignIn.mockResolvedValue({ error: { message: "Invalid login credentials" } });
    for (let i = 0; i < 5; i++) {
      expect((await POST(req({ currentPassword: `guess-${i}`, newPassword: "long-enough-pw" }))).status).toBe(403);
    }
    const res = await POST(req({ currentPassword: "guess-6", newPassword: "long-enough-pw" }));
    expect(res.status).toBe(429);
    expect(verifierSignIn).toHaveBeenCalledTimes(5);
  });
});

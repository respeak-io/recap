import { describe, it, expect } from "vitest";
import { pickActiveMembership, type Membership } from "@/lib/orgs/active";
import {
  isAssignableRole,
  isLastOwnerError,
  isRecapAdmin,
  normalizeEmail,
  validateNewPassword,
  validateOrgName,
  wouldRemoveLastOwner,
} from "@/lib/orgs/roles";

const m = (orgId: string, joinedAt: string, role: Membership["role"] = "editor"): Membership => ({
  orgId,
  orgName: orgId,
  role,
  joinedAt,
});

describe("pickActiveMembership", () => {
  const memberships = [m("b", "2026-05-01"), m("a", "2026-01-01"), m("c", "2026-09-01")];

  it("returns null without memberships", () => {
    expect(pickActiveMembership([], "a")).toBeNull();
  });

  it("uses the cookie org when the user is a member", () => {
    expect(pickActiveMembership(memberships, "c")?.orgId).toBe("c");
  });

  it("falls back to the oldest membership for an unknown or missing cookie", () => {
    expect(pickActiveMembership(memberships, "removed-org")?.orgId).toBe("a");
    expect(pickActiveMembership(memberships, undefined)?.orgId).toBe("a");
  });
});

describe("wouldRemoveLastOwner", () => {
  const members = [
    { user_id: "u1", role: "owner" },
    { user_id: "u2", role: "editor" },
  ];

  it("blocks demoting or removing the only owner", () => {
    expect(wouldRemoveLastOwner(members, "u1", "editor")).toBe(true);
    expect(wouldRemoveLastOwner(members, "u1", null)).toBe(true);
  });

  it("allows it when another owner remains", () => {
    const two = [...members, { user_id: "u3", role: "owner" }];
    expect(wouldRemoveLastOwner(two, "u1", "editor")).toBe(false);
    expect(wouldRemoveLastOwner(two, "u1", null)).toBe(false);
  });

  it("ignores non-owners and owner-to-owner changes", () => {
    expect(wouldRemoveLastOwner(members, "u2", null)).toBe(false);
    expect(wouldRemoveLastOwner(members, "u1", "owner")).toBe(false);
  });
});

describe("validation", () => {
  it("assignable roles are owner and editor", () => {
    expect(isAssignableRole("owner")).toBe(true);
    expect(isAssignableRole("editor")).toBe(true);
    expect(isAssignableRole("viewer")).toBe(false);
    expect(isAssignableRole(undefined)).toBe(false);
  });

  it("normalizes e-mail addresses", () => {
    expect(normalizeEmail("  Freddy@Respeak.IO ")).toBe("freddy@respeak.io");
    expect(normalizeEmail("no-at-sign")).toBeNull();
    expect(normalizeEmail(42)).toBeNull();
  });

  it("checks password length", () => {
    expect(validateNewPassword("short")).toMatch(/at least/);
    expect(validateNewPassword("x".repeat(73))).toMatch(/at most/);
    expect(validateNewPassword("long-enough-pw")).toBeNull();
  });

  it("trims and limits org names", () => {
    expect(validateOrgName("  Respeak ")).toBe("Respeak");
    expect(validateOrgName("   ")).toBeNull();
    expect(validateOrgName("x".repeat(81))).toBeNull();
  });
});

describe("isRecapAdmin", () => {
  it("needs recap_admin: true in app_metadata", () => {
    expect(isRecapAdmin({ app_metadata: { recap_admin: true } })).toBe(true);
    expect(isRecapAdmin({ app_metadata: { recap_admin: "true" } })).toBe(false);
    expect(isRecapAdmin({ app_metadata: {} })).toBe(false);
    expect(isRecapAdmin(null)).toBe(false);
  });
});

describe("isLastOwnerError", () => {
  it("recognises the trigger's exception", () => {
    expect(isLastOwnerError({ message: "org_needs_owner" })).toBe(true);
    expect(isLastOwnerError({ message: "duplicate key" })).toBe(false);
    expect(isLastOwnerError(null)).toBe(false);
  });
});

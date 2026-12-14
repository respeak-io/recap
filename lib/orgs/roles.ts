import type { OrgRole } from "./active";

/** Roles an owner can hand out in the dashboard. Viewer exists in the schema, but the editor UI does not hide edit controls for it yet. */
export const ASSIGNABLE_ROLES = ["owner", "editor"] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export function isAssignableRole(value: unknown): value is AssignableRole {
  return typeof value === "string" && (ASSIGNABLE_ROLES as readonly string[]).includes(value);
}

export function canManageMembers(role: OrgRole | null | undefined): boolean {
  return role === "owner";
}

/**
 * Whether changing `targetUserId` to `nextRole` (or removing them, `nextRole =
 * null`) would leave the org without an owner.
 */
export function wouldRemoveLastOwner(
  members: { user_id: string; role: string }[],
  targetUserId: string,
  nextRole: string | null,
): boolean {
  const target = members.find((m) => m.user_id === targetUserId);
  if (!target || target.role !== "owner") return false;
  if (nextRole === "owner") return false;
  return members.filter((m) => m.role === "owner").length <= 1;
}

/**
 * Whether a Postgres error is the `org_needs_owner` exception from the
 * `organization_members_keep_owner` trigger (two owners demoting each other at
 * the same time get past the check in the route; the trigger catches it).
 */
export function isLastOwnerError(error: { message?: string } | null | undefined): boolean {
  return !!error?.message?.includes("org_needs_owner");
}

/**
 * Recap admins may create new accounts. The flag lives in `app_metadata`, which
 * only the service role can write, so a user cannot grant it to themselves.
 * Without it anyone who owns an org (every user can create one) could create
 * confirmed accounts for other people's addresses and keep the password.
 */
export function isRecapAdmin(user: { app_metadata?: Record<string, unknown> } | null | undefined): boolean {
  return user?.app_metadata?.recap_admin === true;
}

export const MIN_PASSWORD_LENGTH = 10;

export function validateNewPassword(password: unknown): string | null {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (password.length > 72) return "Password must be at most 72 characters.";
  return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return EMAIL_RE.test(email) && email.length <= 254 ? email : null;
}

export function validateOrgName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length >= 1 && name.length <= 80 ? name : null;
}

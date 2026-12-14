/** Cookie holding the org the dashboard works in. Validated against memberships on every read. */
export const ACTIVE_ORG_COOKIE = "recap-active-org";

export const ACTIVE_ORG_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: 60 * 60 * 24 * 365,
};

export type OrgRole = "owner" | "editor" | "viewer";

export interface Membership {
  orgId: string;
  orgName: string;
  role: OrgRole;
  joinedAt: string;
}

/**
 * The org the dashboard should use: the cookie's org while the user is still a
 * member of it, otherwise the membership they have had longest. `null` when the
 * user belongs to no org (e.g. after being removed from their only one).
 */
export function pickActiveMembership(
  memberships: Membership[],
  cookieOrgId: string | undefined,
): Membership | null {
  if (memberships.length === 0) return null;
  const fromCookie = cookieOrgId
    ? memberships.find((m) => m.orgId === cookieOrgId)
    : undefined;
  if (fromCookie) return fromCookie;
  return [...memberships].sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))[0];
}

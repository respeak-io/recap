import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { OrgRole } from "./active";

export interface OrgCaller {
  user: User;
  role: OrgRole;
}

/**
 * Resolve the signed-in user's role in `orgId` with the session client (RLS).
 * Returns a Response to send back when the caller is signed out (401), not a
 * member (404, so org ids are not confirmed to outsiders) or lacks a role in
 * `allowed` (403).
 */
export async function requireOrgRole(
  orgId: string,
  allowed: readonly OrgRole[],
): Promise<OrgCaller | Response> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const { data: membership } = await supabase
    .from("organization_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!membership) return NextResponse.json({ error: "Organization not found" }, { status: 404 });
  if (!allowed.includes(membership.role as OrgRole)) {
    return NextResponse.json({ error: "Only owners can do this" }, { status: 403 });
  }
  return { user, role: membership.role as OrgRole };
}

/** Temporary password for an account an owner creates: 16 random bytes, URL-safe. */
export function generateTempPassword(): string {
  return randomBytes(16).toString("base64url");
}

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

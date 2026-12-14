import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { isAssignableRole, isRecapAdmin, normalizeEmail } from "@/lib/orgs/roles";
import { generateTempPassword, readJson, requireOrgRole } from "@/lib/orgs/server";
import { checkRateLimit, RATE_LIMITS, tooManyRequests } from "@/lib/rate-limit";

const ALREADY_MEMBER = { error: "This person is already a member" };

/** Add an existing account to the org; 409 if it is already a member. */
async function addExisting(db: SupabaseClient, orgId: string, userId: string, email: string, role: string) {
  const { error } = await db
    .from("organization_members")
    .insert({ org_id: orgId, user_id: userId, role });
  if (error?.code === "23505") return NextResponse.json(ALREADY_MEMBER, { status: 409 });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ status: "added", email, role }, { status: 201 });
}

/**
 * Add a member (owners only). An existing account joins the org. For a new
 * e-mail address a Recap admin can create an account with a temporary password,
 * returned once so they can hand it over. An `org_invites` row written just
 * before the user makes the `handle_new_user` trigger add the membership
 * instead of creating a personal org.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: orgId } = await params;
  const caller = await requireOrgRole(orgId, ["owner"]);
  if (caller instanceof Response) return caller;

  const limited = checkRateLimit(`add-member:${caller.user.id}`, RATE_LIMITS.addMemberPerHour);
  if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);

  const body = await readJson(request);
  const email = normalizeEmail(body?.email);
  if (!email) return NextResponse.json({ error: "A valid e-mail address is required" }, { status: 422 });
  const role = body?.role ?? "editor";
  if (!isAssignableRole(role)) {
    return NextResponse.json({ error: "Role must be owner or editor" }, { status: 422 });
  }

  const db = createServiceClient();
  const { data: existingId, error: lookupError } = await db.rpc("find_user_id_by_email", {
    p_email: email,
  });
  if (lookupError) return NextResponse.json({ error: lookupError.message }, { status: 500 });
  if (existingId) return addExisting(db, orgId, existingId, email, role);

  if (!isRecapAdmin(caller.user)) {
    return NextResponse.json(
      { error: "There is no Recap account for this address yet. A Recap admin has to create it first." },
      { status: 403 },
    );
  }

  const { error: inviteError } = await db
    .from("org_invites")
    .upsert(
      { org_id: orgId, email, role, created_by: caller.user.id },
      { onConflict: "org_id,email" },
    );
  if (inviteError) return NextResponse.json({ error: inviteError.message }, { status: 500 });

  const tempPassword = generateTempPassword();
  const { data: created, error: createError } = await db.auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
    user_metadata: { must_change_password: true },
  });
  if (createError || !created.user) {
    await db.from("org_invites").delete().eq("org_id", orgId).eq("email", email);
    // Someone created the account in the meantime (e.g. another org added the
    // same address): add that account instead. If their signup already used our
    // invite too, the person is in the org, which is what was asked for.
    const { data: raceId } = await db.rpc("find_user_id_by_email", { p_email: email });
    if (raceId) {
      const res = await addExisting(db, orgId, raceId, email, role);
      if (res.status !== 409) return res;
      return NextResponse.json({ status: "added", email, role }, { status: 201 });
    }
    return NextResponse.json(
      { error: createError?.message ?? "Could not create the account" },
      { status: 500 },
    );
  }

  // The trigger adds the membership; make sure it is there before reporting success.
  const { data: membership } = await db
    .from("organization_members")
    .select("id")
    .eq("org_id", orgId)
    .eq("user_id", created.user.id)
    .maybeSingle();
  if (!membership) {
    const { error } = await db
      .from("organization_members")
      .insert({ org_id: orgId, user_id: created.user.id, role });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ status: "created", email, role, tempPassword }, { status: 201 });
}

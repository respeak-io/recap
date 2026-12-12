import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { isAssignableRole, isLastOwnerError, wouldRemoveLastOwner } from "@/lib/orgs/roles";
import { readJson, requireOrgRole } from "@/lib/orgs/server";

type Params = { params: Promise<{ id: string; userId: string }> };

const NEEDS_OWNER = { error: "The organization needs at least one owner" };

async function loadMembers(orgId: string) {
  return createServiceClient()
    .from("organization_members")
    .select("user_id, role")
    .eq("org_id", orgId);
}

/** Change a member's role (owners only). The org always keeps one owner. */
export async function PATCH(request: Request, { params }: Params) {
  const { id: orgId, userId } = await params;
  const caller = await requireOrgRole(orgId, ["owner"]);
  if (caller instanceof Response) return caller;

  const body = await readJson(request);
  const role = body?.role;
  if (!isAssignableRole(role)) {
    return NextResponse.json({ error: "Role must be owner or editor" }, { status: 422 });
  }

  const { data: members, error } = await loadMembers(orgId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!members?.some((m) => m.user_id === userId)) {
    return NextResponse.json({ error: "Member not found" }, { status: 404 });
  }
  if (wouldRemoveLastOwner(members, userId, role)) {
    return NextResponse.json(NEEDS_OWNER, { status: 409 });
  }

  const { error: updateError } = await createServiceClient()
    .from("organization_members")
    .update({ role })
    .eq("org_id", orgId)
    .eq("user_id", userId);
  if (isLastOwnerError(updateError)) return NextResponse.json(NEEDS_OWNER, { status: 409 });
  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });

  return NextResponse.json({ userId, role });
}

/** Remove a member (owners only). Their account stays; only the membership goes. */
export async function DELETE(_request: Request, { params }: Params) {
  const { id: orgId, userId } = await params;
  const caller = await requireOrgRole(orgId, ["owner"]);
  if (caller instanceof Response) return caller;

  const { data: members, error } = await loadMembers(orgId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!members?.some((m) => m.user_id === userId)) {
    return NextResponse.json({ error: "Member not found" }, { status: 404 });
  }
  if (wouldRemoveLastOwner(members, userId, null)) {
    return NextResponse.json(NEEDS_OWNER, { status: 409 });
  }

  const { error: deleteError } = await createServiceClient()
    .from("organization_members")
    .delete()
    .eq("org_id", orgId)
    .eq("user_id", userId);
  if (isLastOwnerError(deleteError)) return NextResponse.json(NEEDS_OWNER, { status: 409 });
  if (deleteError) return NextResponse.json({ error: deleteError.message }, { status: 500 });

  return NextResponse.json({ success: true });
}

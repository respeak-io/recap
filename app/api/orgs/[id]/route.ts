import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { validateOrgName } from "@/lib/orgs/roles";
import { readJson, requireOrgRole } from "@/lib/orgs/server";

/** Rename an organization (owners only). */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const caller = await requireOrgRole(id, ["owner"]);
  if (caller instanceof Response) return caller;

  const body = await readJson(request);
  const name = validateOrgName(body?.name);
  if (!name) return NextResponse.json({ error: "Name must be 1 to 80 characters" }, { status: 422 });

  const { error } = await createServiceClient()
    .from("organizations")
    .update({ name })
    .eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ id, name });
}

import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { ACTIVE_ORG_COOKIE, ACTIVE_ORG_COOKIE_OPTIONS } from "@/lib/orgs/active";
import { validateOrgName } from "@/lib/orgs/roles";
import { readJson } from "@/lib/orgs/server";

/** Create an organization owned by the caller and make it the active one. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const body = await readJson(request);
  const name = validateOrgName(body?.name);
  if (!name) return NextResponse.json({ error: "Name must be 1 to 80 characters" }, { status: 422 });

  // No RLS insert policy on organizations: the service client writes after the auth check.
  const db = createServiceClient();
  const { data: org, error } = await db
    .from("organizations")
    .insert({ name, slug: randomUUID() })
    .select("id, name")
    .single();
  if (error || !org) {
    return NextResponse.json({ error: error?.message ?? "Could not create organization" }, { status: 500 });
  }

  const { error: memberError } = await db
    .from("organization_members")
    .insert({ org_id: org.id, user_id: user.id, role: "owner" });
  if (memberError) {
    await db.from("organizations").delete().eq("id", org.id);
    return NextResponse.json({ error: memberError.message }, { status: 500 });
  }

  const res = NextResponse.json(org, { status: 201 });
  res.cookies.set(ACTIVE_ORG_COOKIE, org.id, ACTIVE_ORG_COOKIE_OPTIONS);
  return res;
}

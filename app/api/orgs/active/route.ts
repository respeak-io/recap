import { NextResponse } from "next/server";
import { ACTIVE_ORG_COOKIE, ACTIVE_ORG_COOKIE_OPTIONS } from "@/lib/orgs/active";
import { readJson, requireOrgRole } from "@/lib/orgs/server";

/** Switch the dashboard to another org the caller belongs to. POST only, so a link cannot switch it. */
export async function POST(request: Request) {
  const body = await readJson(request);
  const orgId = typeof body?.orgId === "string" ? body.orgId : null;
  if (!orgId) return NextResponse.json({ error: "orgId is required" }, { status: 422 });

  const caller = await requireOrgRole(orgId, ["owner", "editor", "viewer"]);
  if (caller instanceof Response) return caller;

  const res = NextResponse.json({ orgId });
  res.cookies.set(ACTIVE_ORG_COOKIE, orgId, ACTIVE_ORG_COOKIE_OPTIONS);
  return res;
}

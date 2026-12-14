import { cache } from "react";
import { cookies } from "next/headers";
import { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { isReservedDocsSlug } from "@/lib/docs-locale";
import {
  ACTIVE_ORG_COOKIE,
  pickActiveMembership,
  type Membership,
  type OrgRole,
} from "@/lib/orgs/active";

/*
 * Server-component helpers. Called without a `client`, they are memoised per
 * request with React `cache()`, so the dashboard layout, nested layouts and the
 * page share one auth check and one lookup each instead of repeating the same
 * Supabase round trips. Passing a `client` bypasses the memo (API routes, tests).
 */

/** The signed-in user for this request (verified with Supabase Auth), or `null`. */
export const getCurrentUser = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
});

async function readActiveOrgCookie(): Promise<string | undefined> {
  try {
    return (await cookies()).get(ACTIVE_ORG_COOKIE)?.value;
  } catch {
    // Outside a request scope (tests, scripts): fall back to the oldest membership.
    return undefined;
  }
}

async function fetchMemberships(supabase: SupabaseClient, userId: string): Promise<Membership[]> {
  const { data } = await supabase
    .from("organization_members")
    .select("org_id, role, created_at, organizations(name)")
    .eq("user_id", userId);
  return (data ?? []).map((m) => {
    const org = m.organizations as unknown as { name: string } | { name: string }[] | null;
    const orgName = (Array.isArray(org) ? org[0]?.name : org?.name) ?? "";
    return {
      orgId: m.org_id as string,
      orgName,
      role: m.role as OrgRole,
      joinedAt: m.created_at as string,
    };
  });
}

async function fetchActiveMembership(supabase: SupabaseClient, userId: string) {
  const memberships = await fetchMemberships(supabase, userId);
  return pickActiveMembership(memberships, await readActiveOrgCookie());
}

/** All orgs the signed-in user belongs to (for the org switcher). */
export const getMemberships = cache(async () => {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not authenticated");
  return fetchMemberships(await createClient(), user.id);
});

/** The org the dashboard works in, with the user's role there, or `null` without any membership. */
export const getActiveMembership = cache(async () => {
  const memberships = await getMemberships();
  return pickActiveMembership(memberships, await readActiveOrgCookie());
});

const getUserOrgCached = cache(async () => (await getActiveMembership())?.orgId);

export async function getUserOrg(client?: SupabaseClient) {
  if (!client) return getUserOrgCached();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return (await fetchActiveMembership(client, user.id))?.orgId;
}

async function fetchProjects(supabase: SupabaseClient, orgId: string | undefined) {
  if (!orgId) return [];
  const { data } = await supabase
    .from("projects")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });
  return data ?? [];
}

const getProjectsCached = cache(async () =>
  fetchProjects(await createClient(), await getUserOrgCached()),
);

export async function getProjects(client?: SupabaseClient) {
  if (!client) return getProjectsCached();
  return fetchProjects(client, await getUserOrg(client));
}

/**
 * Project slugs are unique per org only, and a user can belong to several orgs,
 * so the dashboard resolves a slug inside the active org. RLS limits the rows to
 * the user's orgs.
 */
async function fetchProject(supabase: SupabaseClient, slug: string, orgId: string | undefined) {
  if (!orgId) return null;
  const { data } = await supabase
    .from("projects")
    .select("*")
    .eq("slug", slug)
    .eq("org_id", orgId)
    .maybeSingle();
  return data;
}

const getProjectCached = cache(async (slug: string) =>
  fetchProject(await createClient(), slug, await getUserOrgCached()),
);

export async function getProject(slug: string, client?: SupabaseClient) {
  if (!client) return getProjectCached(slug);
  return fetchProject(client, slug, await getUserOrg(client));
}

/**
 * When `slug` is not in the active org: the user's other org that has a project
 * with this slug, so the page can offer to switch instead of a bare 404.
 */
export async function findProjectInOtherOrg(slug: string) {
  const [memberships, active] = await Promise.all([getMemberships(), getActiveMembership()]);
  const others = memberships.filter((m) => m.orgId !== active?.orgId);
  if (others.length === 0) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("projects")
    .select("name, org_id")
    .eq("slug", slug)
    .in("org_id", others.map((m) => m.orgId))
    .limit(1);
  const hit = data?.[0];
  if (!hit) return null;
  const org = others.find((m) => m.orgId === hit.org_id)!;
  return { projectName: hit.name as string, orgId: org.orgId, orgName: org.orgName };
}

export async function createProject(name: string, slug: string, client?: SupabaseClient) {
  if (isReservedDocsSlug(slug)) {
    throw new Error(`Project slug "${slug}" is reserved (a language code or route segment).`);
  }
  const supabase = client ?? (await createClient());
  const orgId = await getUserOrg(supabase);
  if (!orgId) throw new Error("No organization");

  const { data, error } = await supabase
    .from("projects")
    .insert({ org_id: orgId, name, slug })
    .select()
    .single();

  if (error) throw error;
  return data;
}

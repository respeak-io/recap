import { createClient } from "@/lib/supabase/server";
import { getUserOrg } from "@/lib/queries/projects";
import { BreadcrumbNav } from "@/components/dashboard/breadcrumb-nav";
import { ApiKeyTable } from "@/components/dashboard/api-key-table";

export default async function ApiKeysPage() {
  const supabase = await createClient();
  const orgId = await getUserOrg();

  if (!orgId) {
    return (
      <>
        <BreadcrumbNav items={[{ label: "API Keys" }]} />
        <div className="p-6 text-muted-foreground">
          API keys belong to an organization. Create one from the menu at the top of the sidebar.
        </div>
      </>
    );
  }

  const { data: keys } = await supabase
    .from("api_keys")
    .select("id, name, key_prefix, created_at, last_used_at, revoked_at")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  return (
    <>
      <BreadcrumbNav items={[{ label: "API Keys" }]} />
      <div className="p-6">
        <ApiKeyTable key={orgId} keys={keys ?? []} />
      </div>
    </>
  );
}

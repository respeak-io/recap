import { createClient } from "@/lib/supabase/server";
import { getActiveMembership, getCurrentUser } from "@/lib/queries/projects";
import { BreadcrumbNav } from "@/components/dashboard/breadcrumb-nav";
import { OrgSettings, type OrgMember } from "@/components/dashboard/org-settings";
import { isRecapAdmin } from "@/lib/orgs/roles";

export default async function OrganizationPage() {
  const [user, active] = await Promise.all([getCurrentUser(), getActiveMembership()]);

  if (!active) {
    return (
      <>
        <BreadcrumbNav items={[{ label: "Organization" }]} />
        <div className="p-6 text-muted-foreground">
          You are not a member of any organization. Create one from the menu at the top of the sidebar.
        </div>
      </>
    );
  }

  const supabase = await createClient();
  const { data: members } = await supabase.rpc("get_org_members", { p_org: active.orgId });

  return (
    <>
      <BreadcrumbNav items={[{ label: "Organization" }]} />
      <div className="p-6 max-w-3xl">
        {/* key: a fresh form when the active org changes, or the old name could be saved onto the new org */}
        <OrgSettings
          key={active.orgId}
          orgId={active.orgId}
          orgName={active.orgName}
          isOwner={active.role === "owner"}
          canCreateAccounts={isRecapAdmin(user)}
          currentUserId={user?.id ?? ""}
          members={(members ?? []) as OrgMember[]}
        />
      </div>
    </>
  );
}

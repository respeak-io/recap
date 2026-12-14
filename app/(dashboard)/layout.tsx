import { redirect } from "next/navigation";
import { createPublicClient } from "@/lib/supabase/public";
import Link from "next/link";
import { getActiveMembership, getCurrentUser, getMemberships, getProjects } from "@/lib/queries/projects";
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/dashboard/app-sidebar";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Both memoised per request (React cache), so the page below reuses them.
  // getProjects() awaits the same auth check; it throws when signed out, which
  // the redirect below handles.
  const [user, projects, memberships, active] = await Promise.all([
    getCurrentUser(),
    getProjects().catch(() => []),
    getMemberships().catch(() => []),
    getActiveMembership().catch(() => null),
  ]);

  if (!user) redirect("/login");

  const orgs = memberships
    .map((m) => ({ id: m.orgId, name: m.orgName, role: m.role }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const mustChangePassword = user.user_metadata?.must_change_password === true;

  const storage = createPublicClient().storage.from("assets");

  // Resolve favicon URLs from theme data for each project (logo as fallback)
  const projectsWithLogos = projects.map((p) => {
    const theme = p.theme as Record<string, unknown> | null;
    const assetPath = (theme?.favicon_path ?? theme?.logo_path) as string | undefined;
    let logoUrl: string | null = null;
    if (assetPath) {
      const { data } = storage.getPublicUrl(assetPath);
      logoUrl = data.publicUrl;
    }
    return { id: p.id, name: p.name, slug: p.slug, logoUrl };
  });

  return (
    <SidebarProvider>
      <AppSidebar
        projects={projectsWithLogos}
        userEmail={user.email ?? ""}
        orgs={orgs}
        activeOrgId={active?.orgId ?? null}
      />
      <SidebarInset>
        {mustChangePassword && (
          <div className="border-b bg-amber-50 px-6 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
            You are signed in with a temporary password.{" "}
            <Link href="/dashboard/account" className="font-medium underline">
              Set your own password
            </Link>
          </div>
        )}
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}

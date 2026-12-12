import { notFound } from "next/navigation";
import { findProjectInOtherOrg, getProject } from "@/lib/queries/projects";
import { BreadcrumbNav } from "@/components/dashboard/breadcrumb-nav";
import { SwitchOrgButton } from "@/components/dashboard/switch-org-button";

export default async function ProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  // Memoised per request: pages under this layout call getProject(slug) too.
  const project = await getProject(slug);

  if (!project) {
    // The project may live in another of the user's orgs (shared link, bookmark).
    const elsewhere = await findProjectInOtherOrg(slug);
    if (!elsewhere) notFound();
    return (
      <>
        <BreadcrumbNav items={[{ label: elsewhere.projectName }]} />
        <div className="p-6 grid gap-4 max-w-xl">
          <p>
            <strong>{elsewhere.projectName}</strong> belongs to the organization{" "}
            <strong>{elsewhere.orgName}</strong>.
          </p>
          <SwitchOrgButton orgId={elsewhere.orgId} label={`Switch to ${elsewhere.orgName}`} />
        </div>
      </>
    );
  }

  return <>{children}</>;
}

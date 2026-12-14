"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, FileText, Upload, Settings, Globe, BarChart3, Key, ImageIcon, Users } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { ProjectSwitcher } from "./project-switcher";
import { UserNav } from "./user-nav";
import { OrgSwitcher, type OrgOption } from "./org-switcher";

interface Project {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string | null;
}

interface AppSidebarProps {
  projects: Project[];
  userEmail: string;
  orgs: OrgOption[];
  activeOrgId: string | null;
}

export function AppSidebar({ projects, userEmail, orgs, activeOrgId }: AppSidebarProps) {
  const pathname = usePathname();
  const projectSlugMatch = pathname.match(/^\/project\/([^/]+)/);
  const currentProjectSlug = projectSlugMatch?.[1];

  const projectNav = currentProjectSlug
    ? [
        {
          title: "Overview",
          href: `/project/${currentProjectSlug}`,
          icon: LayoutDashboard,
        },
        {
          title: "Articles",
          href: `/project/${currentProjectSlug}/articles`,
          icon: FileText,
        },
        {
          title: "Upload Video",
          href: `/project/${currentProjectSlug}/upload`,
          icon: Upload,
        },
        {
          title: "Media",
          href: `/project/${currentProjectSlug}/media`,
          icon: ImageIcon,
        },
        {
          title: "Analytics",
          href: `/project/${currentProjectSlug}/analytics`,
          icon: BarChart3,
        },
        {
          title: "Public Site",
          href: `/${currentProjectSlug}`,
          icon: Globe,
          external: true,
        },
        {
          title: "Settings",
          href: `/project/${currentProjectSlug}/settings`,
          icon: Settings,
        },
      ]
    : [];

  return (
    <Sidebar>
      <SidebarHeader>
        <OrgSwitcher orgs={orgs} activeOrgId={activeOrgId} />
        <ProjectSwitcher projects={projects} />
      </SidebarHeader>

      <SidebarContent>
        {currentProjectSlug && (
          <SidebarGroup>
            <SidebarGroupLabel>Project</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {projectNav.map((item) => (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      asChild
                      isActive={pathname === item.href || pathname.startsWith(item.href + "/")}
                    >
                      <Link
                        href={item.href}
                        target={"external" in item && item.external ? "_blank" : undefined}
                      >
                        <item.icon className="size-4" />
                        <span>{item.title}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        {!currentProjectSlug && (
          <SidebarGroup>
            <SidebarGroupLabel>Navigation</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={pathname === "/dashboard"}>
                    <Link href="/dashboard">
                      <LayoutDashboard className="size-4" />
                      <span>All Projects</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={pathname === "/dashboard/api-keys"}>
                    <Link href="/dashboard/api-keys">
                      <Key className="size-4" />
                      <span>API Keys</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={pathname === "/dashboard/organization"}>
                    <Link href="/dashboard/organization">
                      <Users className="size-4" />
                      <span>Organization</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter>
        <UserNav email={userEmail} />
      </SidebarFooter>
    </Sidebar>
  );
}

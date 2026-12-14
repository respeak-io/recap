import { createClient } from "@/lib/supabase/server";
import { getUserOrg } from "@/lib/queries/projects";
import { BreadcrumbNav } from "@/components/dashboard/breadcrumb-nav";
import { ProjectDetailsEditor } from "@/components/dashboard/project-details-editor";
import { ThemeEditor } from "@/components/dashboard/theme-editor";
import { resolveTheme } from "@/lib/theme";
import { notFound } from "next/navigation";

export default async function SettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [supabase, orgId] = await Promise.all([createClient(), getUserOrg()]);
  if (!orgId) notFound();

  const { data: project } = await supabase
    .from("projects")
    .select("id, name, slug, subtitle, translations, theme, website_url, chapters(articles(language, status))")
    .eq("slug", slug)
    .eq("org_id", orgId)
    .single();

  if (!project) notFound();

  // Derive available languages from published articles
  type ArticleInfo = { language: string; status: string };
  const allArticles = (project.chapters ?? []).flatMap(
    (ch: { articles: ArticleInfo[] }) =>
      ch.articles.filter((a) => a.status === "published")
  );
  const languages = [...new Set(allArticles.map((a: ArticleInfo) => a.language))].filter(
    (l) => l !== "en"
  );

  const theme = resolveTheme(project.theme as Record<string, unknown>);

  // Get public URLs for existing assets
  let logoUrl: string | null = null;
  let faviconUrl: string | null = null;

  if (theme.logo_path) {
    const { data } = supabase.storage.from("assets").getPublicUrl(theme.logo_path);
    logoUrl = data.publicUrl;
  }
  if (theme.favicon_path) {
    const { data } = supabase.storage.from("assets").getPublicUrl(theme.favicon_path);
    faviconUrl = data.publicUrl;
  }

  return (
    <>
      <BreadcrumbNav
        projectName={project.name}
        projectSlug={slug}
        items={[{ label: "Settings" }]}
      />
      <div className="p-6 max-w-3xl space-y-10">
        <div>
          <h1 className="text-2xl font-bold mb-2">Project Settings</h1>
          <p className="text-muted-foreground mb-8">
            Configure your public documentation details and appearance.
          </p>
          <ProjectDetailsEditor
            projectId={project.id}
            name={project.name}
            subtitle={project.subtitle ?? ""}
            translations={(project.translations as Record<string, { name?: string; subtitle?: string }>) ?? {}}
            languages={languages}
            websiteUrl={project.website_url ?? ""}
          />
        </div>

        <div>
          <h2 className="text-xl font-bold mb-6">Branding & Theme</h2>
          <ThemeEditor
          projectId={project.id}
          theme={theme}
          logoUrl={logoUrl}
          faviconUrl={faviconUrl}
          supabaseUrl={process.env.NEXT_PUBLIC_SUPABASE_URL!}
        />
        </div>
      </div>
    </>
  );
}

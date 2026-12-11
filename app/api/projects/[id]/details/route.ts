import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import { parseWebsiteUrl } from "@/lib/website-url";
import { withDocsRevalidation } from "@/lib/docs/cache";

async function handlePut(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { name, subtitle, translations, website_url } = await request.json();
  const supabase = await createClient();

  const { data: project } = await supabase
    .from("projects")
    .select("id")
    .eq("id", id)
    .single();

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const update: Record<string, unknown> = {};
  if (typeof name === "string") update.name = name;
  if (typeof subtitle === "string") update.subtitle = subtitle;
  if (translations !== undefined) update.translations = translations;
  if (website_url !== undefined) {
    const website = parseWebsiteUrl(website_url);
    if (!website.ok) return NextResponse.json({ error: website.error }, { status: 422 });
    update.website_url = website.value;
  }

  const { error } = await supabase
    .from("projects")
    .update(update)
    .eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}

export const PUT = withDocsRevalidation(handlePut);

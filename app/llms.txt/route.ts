import { generateRootLlmsTxt } from "@/lib/llms-txt";

// Projects change without a redeploy; the data itself is cached under the docs tag.
export const dynamic = "force-dynamic";

export async function GET() {
  return new Response(await generateRootLlmsTxt(), {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
}

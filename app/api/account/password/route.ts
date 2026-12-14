import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { validateNewPassword } from "@/lib/orgs/roles";
import { readJson } from "@/lib/orgs/server";
import { checkRateLimit, RATE_LIMITS, tooManyRequests } from "@/lib/rate-limit";

/**
 * Change the signed-in user's password. The current password is checked first
 * with a throwaway client, so a hijacked session alone cannot change it.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const body = await readJson(request);
  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = body?.newPassword;

  const invalid = validateNewPassword(newPassword);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 422 });
  if (newPassword === currentPassword) {
    return NextResponse.json({ error: "The new password must differ from the current one" }, { status: 422 });
  }

  // Each try checks the current password against GoTrue from the server's IP:
  // limit per user so a stolen session cannot guess it, nor trip GoTrue's
  // per-IP limit for everyone.
  const limited = checkRateLimit(`password-change:${user.id}`, RATE_LIMITS.passwordChangePerQuarterHour);
  if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds, { error: "Too many attempts. Try again later." });

  const verifier = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
  const { error: verifyError } = await verifier.auth.signInWithPassword({
    email: user.email,
    password: currentPassword,
  });
  if (verifyError) {
    return NextResponse.json({ error: "Current password is wrong" }, { status: 403 });
  }
  // Drop the extra session the check created.
  await verifier.auth.signOut({ scope: "local" });

  const { error } = await supabase.auth.updateUser({
    password: newPassword as string,
    data: { must_change_password: false },
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  return NextResponse.json({ success: true });
}

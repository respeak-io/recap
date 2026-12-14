import { getCurrentUser } from "@/lib/queries/projects";
import { BreadcrumbNav } from "@/components/dashboard/breadcrumb-nav";
import { PasswordForm } from "@/components/dashboard/password-form";

export default async function AccountSettingsPage() {
  const user = await getCurrentUser();
  const hasPassword = user?.identities?.some((i) => i.provider === "email") ?? false;

  return (
    <>
      <BreadcrumbNav items={[{ label: "Account" }]} />
      <div className="p-6 max-w-xl grid gap-6">
        <div>
          <h1 className="text-2xl font-bold">Account</h1>
          <p className="text-sm text-muted-foreground">{user?.email}</p>
        </div>
        {hasPassword ? (
          <PasswordForm />
        ) : (
          <p className="text-sm text-muted-foreground">
            You sign in with GitHub, so there is no password to change here.
          </p>
        )}
      </div>
    </>
  );
}

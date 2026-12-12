"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { switchOrg } from "./org-switcher";

export function SwitchOrgButton({ orgId, label }: { orgId: string; label: string }) {
  const router = useRouter();
  return (
    <Button
      className="justify-self-start"
      onClick={async () => {
        if (await switchOrg(orgId)) router.refresh();
      }}
    >
      {label}
    </Button>
  );
}

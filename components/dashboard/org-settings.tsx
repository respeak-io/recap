"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

export interface OrgMember {
  user_id: string;
  email: string;
  role: string;
  joined_at: string;
  last_sign_in_at: string | null;
}

// Fixed locale and zone, so server and client render the same text (no hydration mismatch).
const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Europe/Berlin" });

const ROLE_LABELS: Record<string, string> = { owner: "Owner", editor: "Editor", viewer: "Viewer" };

async function errorFrom(res: Response, fallback: string) {
  return (await res.json().catch(() => null))?.error ?? fallback;
}

interface OrgSettingsProps {
  orgId: string;
  orgName: string;
  isOwner: boolean;
  /** Recap admin: may create accounts for addresses without one. */
  canCreateAccounts: boolean;
  currentUserId: string;
  members: OrgMember[];
}

export function OrgSettings({ orgId, orgName, isOwner, canCreateAccounts, currentUserId, members }: OrgSettingsProps) {
  const router = useRouter();
  const [name, setName] = useState(orgName);
  const [nameStatus, setNameStatus] = useState<string | null>(null);
  const [memberError, setMemberError] = useState<string | null>(null);

  async function handleRename(e: React.FormEvent) {
    e.preventDefault();
    setNameStatus(null);
    const res = await fetch(`/api/orgs/${orgId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    setNameStatus(res.ok ? "Saved" : await errorFrom(res, "Could not rename"));
    if (res.ok) router.refresh();
  }

  async function handleRoleChange(userId: string, role: string) {
    setMemberError(null);
    const res = await fetch(`/api/orgs/${orgId}/members/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
    });
    if (!res.ok) setMemberError(await errorFrom(res, "Could not change the role"));
    router.refresh();
  }

  async function handleRemove(userId: string) {
    setMemberError(null);
    const res = await fetch(`/api/orgs/${orgId}/members/${userId}`, { method: "DELETE" });
    if (!res.ok) setMemberError(await errorFrom(res, "Could not remove the member"));
    router.refresh();
  }

  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-bold">Organization</h1>

      <Card>
        <CardHeader>
          <CardTitle>Name</CardTitle>
          <CardDescription>Shown in the organization switcher. Docs sites do not show it.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleRename} className="flex items-end gap-3">
            <div className="grid flex-1 gap-2">
              <Label htmlFor="org-name-edit" className="sr-only">Name</Label>
              <Input
                id="org-name-edit"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                disabled={!isOwner}
              />
            </div>
            {isOwner && (
              <Button type="submit" disabled={!name.trim() || name.trim() === orgName}>
                Save
              </Button>
            )}
          </form>
          {nameStatus && <p className="mt-2 text-sm text-muted-foreground">{nameStatus}</p>}
          {!isOwner && <p className="mt-2 text-sm text-muted-foreground">Only owners can rename the organization.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div className="grid gap-1.5">
            <CardTitle>Members</CardTitle>
            <CardDescription>
              Owners manage members and settings. Editors can edit all projects and create API keys.
            </CardDescription>
          </div>
          {isOwner && (
            <AddMemberDialog
              orgId={orgId}
              canCreateAccounts={canCreateAccounts}
              onAdded={() => router.refresh()}
            />
          )}
        </CardHeader>
        <CardContent>
          {memberError && <p className="mb-3 text-sm text-destructive">{memberError}</p>}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>E-mail</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Last sign-in</TableHead>
                {isOwner && <TableHead></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((m) => (
                <TableRow key={m.user_id}>
                  <TableCell className="font-medium">
                    {m.email}
                    {m.user_id === currentUserId && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}
                  </TableCell>
                  <TableCell>
                    {isOwner && m.role !== "viewer" ? (
                      <Select value={m.role} onValueChange={(role) => handleRoleChange(m.user_id, role)}>
                        <SelectTrigger className="w-32" aria-label={`Role of ${m.email}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="owner">Owner</SelectItem>
                          <SelectItem value="editor">Editor</SelectItem>
                        </SelectContent>
                      </Select>
                    ) : (
                      <Badge variant="secondary">{ROLE_LABELS[m.role] ?? m.role}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {m.last_sign_in_at ? DATE_FORMAT.format(new Date(m.last_sign_in_at)) : "Never"}
                  </TableCell>
                  {isOwner && (
                    <TableCell className="text-right">
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="ghost" size="sm" className="text-destructive">
                            Remove
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Remove {m.email}?</AlertDialogTitle>
                            <AlertDialogDescription>
                              They lose access to all projects of this organization. Their account and any API keys
                              they created stay; revoke keys under API Keys if needed.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={() => handleRemove(m.user_id)}>Remove</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

function AddMemberDialog({
  orgId,
  canCreateAccounts,
  onAdded,
}: {
  orgId: string;
  canCreateAccounts: boolean;
  onAdded: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("editor");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ email: string; tempPassword?: string } | null>(null);
  const [copied, setCopied] = useState(false);

  function reset(next: boolean) {
    if (!next) {
      setEmail("");
      setRole("editor");
      setError(null);
      setResult(null);
      setCopied(false);
    }
    setOpen(next);
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/orgs/${orgId}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, role }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(await errorFrom(res, "Could not add the member"));
      return;
    }
    const data = await res.json();
    setResult({ email: data.email, tempPassword: data.tempPassword });
    onAdded();
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogTrigger asChild>
        <Button size="sm">
          <UserPlus className="mr-2 size-4" />
          Add member
        </Button>
      </DialogTrigger>
      <DialogContent>
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle>{result.tempPassword ? "Account created" : "Member added"}</DialogTitle>
              <DialogDescription>
                {result.tempPassword
                  ? `Send ${result.email} this temporary password. It is shown only once. They will be asked to set their own after signing in.`
                  : `${result.email} already had an account and can now switch to this organization.`}
              </DialogDescription>
            </DialogHeader>
            {result.tempPassword && (
              <div className="flex items-center gap-2 rounded-md bg-muted p-3 font-mono text-sm break-all">
                <span data-testid="temp-password">{result.tempPassword}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="shrink-0"
                  aria-label="Copy password"
                  onClick={() => {
                    navigator.clipboard.writeText(result.tempPassword!);
                    setCopied(true);
                  }}
                >
                  <Copy className="size-4" />
                </Button>
              </div>
            )}
            {copied && <p className="text-sm text-green-600">Copied</p>}
            <DialogFooter>
              <Button onClick={() => reset(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Add member</DialogTitle>
              <DialogDescription>
                {canCreateAccounts
                  ? "Without an account yet, one is created with a temporary password. No e-mail is sent."
                  : "The person needs a Recap account already. A Recap admin can create one."}
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleAdd} className="grid gap-4">
              <div className="grid gap-2">
                <Label htmlFor="member-email">E-mail</Label>
                <Input
                  id="member-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="member-role">Role</Label>
                <Select value={role} onValueChange={setRole}>
                  <SelectTrigger id="member-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="editor">Editor</SelectItem>
                    <SelectItem value="owner">Owner</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
              <DialogFooter>
                <Button type="submit" disabled={busy || !email.trim()}>
                  {busy ? "Adding..." : "Add member"}
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

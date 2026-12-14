# Organizations: members, switching, settings, password change

Date: 2026-12-12 · Branch `feat/org-members`

## Why

Adding a teammate (Freddy, 2026-12-12) took SQL against production: create the
user with the Auth admin API, delete the personal org the signup trigger made,
insert a membership by hand. Recap had no way to change a password, and
`fetchUserOrg()` used `.single()`, so a user in two orgs broke the dashboard.

## Scope

1. **Active org.** A user can belong to several orgs. The active one lives in
   the `recap-active-org` cookie (httpOnly, lax). `getUserOrg()` returns it when
   the user is still a member, otherwise the oldest membership. Everything that
   used the single org (projects, API keys, create project) uses the active org.
2. **Org switcher** in the sidebar header above the project switcher, with
   "New organization". Switching is a POST (`/api/orgs/active`), never a GET.
3. **Org settings** at `/dashboard/organization`: rename (owner), member list
   (all members), add / change role / remove (owner only). Guard: an org always
   keeps at least one owner, checked in the route and enforced by the trigger
   `organization_members_keep_owner`, which locks the org row so two owners
   demoting each other at the same moment cannot both succeed.
4. **Add member without a personal org.** Existing user: insert a membership.
   New user: the server writes an `org_invites` row (service role only), then
   creates the user with the Auth admin API (`email_confirm: true`, a generated
   temporary password shown once to the owner, `user_metadata.must_change_password`).
   The `handle_new_user` trigger consumes matching invites and adds the
   memberships instead of creating a personal org. Public signup and GitHub
   OAuth keep the old behaviour.

   Only Recap admins (`app_metadata.recap_admin = true`, writable by the
   service role only) may create accounts; other owners can add existing
   accounts only. Every user can create an org and so become an owner: without
   this gate anyone could create a confirmed account for someone else's address
   and keep the password. Set the flag with the Auth admin API
   (`PUT /auth/v1/admin/users/<id>` with `{"app_metadata": {"recap_admin": true}}`).
   Adding members is limited to 30 per owner per hour.

   An invite counts for 5 minutes only, so a row left behind by a crash between
   the two calls cannot give a membership to whoever registers that address
   later. The trigger cannot require a confirmed address: GoTrue sets
   `email_confirmed_at` after the INSERT, like app_metadata (tested locally).

   Tried first and dropped: passing the invite in `app_metadata`. GoTrue writes
   app_metadata after the INSERT, so the trigger never sees it (tested locally
   with CLI 3.1.0). `user_metadata` is present at INSERT but anyone can set it
   at public signup.
5. **Account settings** at `/dashboard/account` (the user menu linked to `/settings`, which the docs routing treats as a project slug and 404s):
   change password (current password checked first, at most 5 tries per user
   in 15 minutes). Users flagged
   `must_change_password` see a banner in the dashboard until they change it.

## Not in scope

- Invite e-mails / magic links: they need working SMTP for production, which is
  not set up for Recap yet (not checked). The owner hands over the temporary
  password.
- "Forgot password" on the login page (needs SMTP, same reason).
- Viewer role in the UI: the dashboard does not hide edit controls for viewers,
  so the UI offers owner and editor only. Existing viewer rows still display.
- Deleting orgs, leaving orgs, transferring projects between orgs.

## Data

- Migration `20261212120000_org_members.sql`:
  - `org_invites` table (RLS on, no policies) and `handle_new_user()` consuming it.
  - `get_org_members(p_org uuid)`: security definer, returns user id, email,
    role, joined, last sign-in; only for members of that org.
  - `ensure_org_keeps_owner()` trigger on `organization_members` (raises
    `org_needs_owner`, mapped to 409). Deleting the org or the owner's account
    still cascades.
  - `find_user_id_by_email(text)`: service role only.
- Writes to `organizations` / `organization_members` go through route handlers
  that check the caller's role with the session client, then write with the
  service client (no new RLS write policies).

## Testing

Unit: active-org resolution, role guards (last owner), input validation.
Route tests for `/api/orgs/*` following `__tests__/api/` patterns. Manual run
against local Supabase with Playwright: add member, log in as them, change
password, switch org.

Review by Gemini 4 Neon (2026-12-12) led to: the `recap_admin` gate, the owner
trigger, the 5-minute invite lifetime, rate limits on adding members and on the
password check, 409 instead of 500 for duplicate memberships, the API keys page
for users without an org, a `key` on the settings form so a stale org name
cannot be saved onto another org, and the same oldest-project pick for duplicate
slugs in `middleware.ts` as in `lib/docs/data.ts`.

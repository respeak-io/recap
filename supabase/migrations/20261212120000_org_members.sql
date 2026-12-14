-- Org member management (docs/plans/2026-12-12-org-members.md)

-- 1. Pending invites. An owner adding someone without an account creates a row
--    here (service role only: RLS on, no policies) right before creating the
--    user, and the signup trigger turns it into a membership instead of a
--    personal org. app_metadata cannot carry this: GoTrue writes it after the
--    INSERT, and user_metadata is writable by anyone at public signup.
create table org_invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  email text not null,
  role text not null default 'editor' check (role in ('owner', 'editor', 'viewer')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, email)
);

create index org_invites_email_idx on org_invites (lower(email));

alter table org_invites enable row level security;

create or replace function handle_new_user()
returns trigger as $$
declare
  new_org_id uuid;
begin
  -- Invites live for minutes: the API writes one right before createUser. A
  -- leftover row (crash between the two calls) must not hand a membership to
  -- whoever registers that address later. (email_confirmed_at cannot be
  -- checked here: like app_metadata, GoTrue sets it after the INSERT.)
  delete from public.org_invites where created_at < now() - interval '5 minutes';

  with consumed as (
    delete from public.org_invites
    where lower(email) = lower(new.email)
    returning org_id, role
  )
  insert into public.organization_members (org_id, user_id, role)
  select org_id, new.id, role from consumed
  on conflict (org_id, user_id) do nothing;

  if found then
    return new;
  end if;

  insert into public.organizations (name, slug)
  values (
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    new.id::text
  )
  returning id into new_org_id;

  insert into public.organization_members (org_id, user_id, role)
  values (new_org_id, new.id, 'owner');

  return new;
end;
$$ language plpgsql security definer set search_path = public;

-- 2. Member list with e-mail addresses. auth.users is not readable through the
--    API, so this runs as definer and checks membership itself.
create or replace function get_org_members(p_org uuid)
returns table (
  user_id uuid,
  email text,
  role text,
  joined_at timestamptz,
  last_sign_in_at timestamptz
) as $$
  select m.user_id, u.email::text, m.role, m.created_at, u.last_sign_in_at
  from public.organization_members m
  join auth.users u on u.id = m.user_id
  where m.org_id = p_org
    and public.is_org_member(p_org)
  order by m.created_at;
$$ language sql stable security definer set search_path = public, auth;

revoke execute on function get_org_members(uuid) from public, anon;
grant execute on function get_org_members(uuid) to authenticated;

-- 3. Look up an existing account by e-mail when an owner adds a member. Service
--    role only: it would otherwise reveal which addresses have accounts.
create or replace function find_user_id_by_email(p_email text)
returns uuid as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1;
$$ language sql stable security definer set search_path = public, auth;

revoke execute on function find_user_id_by_email(text) from public, anon, authenticated;
grant execute on function find_user_id_by_email(text) to service_role;

-- 4. Every organization keeps at least one owner. The API checks this too, but
--    two owners demoting each other at the same moment would both pass that
--    check; locking the org row here serializes them. Deleting the org itself or
--    the owner's account (cascades) is not blocked.
create or replace function ensure_org_keeps_owner()
returns trigger as $$
begin
  if old.role = 'owner'
     and (tg_op = 'DELETE' or new.role <> 'owner' or new.org_id <> old.org_id) then
    perform 1 from public.organizations where id = old.org_id for update;
    if found
       and exists (select 1 from auth.users where id = old.user_id)
       and not exists (
         select 1 from public.organization_members
         where org_id = old.org_id and role = 'owner' and user_id <> old.user_id
       ) then
      raise exception 'org_needs_owner'
        using hint = 'An organization must keep at least one owner';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$ language plpgsql security definer set search_path = public, auth;

revoke execute on function ensure_org_keeps_owner() from public, anon, authenticated;

create trigger organization_members_keep_owner
  before update or delete on organization_members
  for each row execute function ensure_org_keeps_owner();

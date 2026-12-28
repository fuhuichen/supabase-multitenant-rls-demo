-- RequestDesk: multi-tenant base schema with row-level security.
--
-- Model
--   organizations  one workspace per customer; all business data hangs off org_id
--   memberships    who belongs to which organization, and with which role
--   requests       the sample business module (swap this for the real domain)
--   comments       replies on a request; "internal" ones are staff-only
--   audit_log      append-only record of sensitive changes, written by triggers
--
-- Roles inside an organization
--   owner   everything, including deleting the organization and managing owners
--   admin   manage members (except owners) and all requests
--   member  create requests, edit own requests, comment
--   viewer  read-only

create schema if not exists private;

create type public.org_role as enum ('owner', 'admin', 'member', 'viewer');
create type public.request_status as enum ('open', 'in_progress', 'done', 'closed');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text,
  created_at timestamptz not null default now()
);

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  public_board boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.memberships (
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.org_role not null default 'member',
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index memberships_user_id_idx on public.memberships (user_id);

create table public.requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  contact_email text,
  title text not null check (char_length(title) between 3 and 200),
  body text not null default '' check (char_length(body) <= 5000),
  status public.request_status not null default 'open',
  is_public boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index requests_org_id_created_at_idx on public.requests (org_id, created_at desc);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  body text not null check (char_length(body) between 1 and 5000),
  is_internal boolean not null default false,
  created_at timestamptz not null default now()
);
create index comments_request_id_idx on public.comments (request_id, created_at);

create table public.audit_log (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations (id) on delete cascade,
  actor_id uuid,
  action text not null,
  entity text not null,
  entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_org_id_created_at_idx on public.audit_log (org_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helper functions used by policies.
-- SECURITY DEFINER so they can read memberships without recursing into its
-- own policies. They live in a schema the API does not expose.
-- ---------------------------------------------------------------------------

create function private.is_member(target_org uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.org_id = target_org and m.user_id = (select auth.uid())
  );
$$;

create function private.has_role(target_org uuid, allowed public.org_role[])
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.org_id = target_org
      and m.user_id = (select auth.uid())
      and m.role = any (allowed)
  );
$$;

create function private.shares_org(other_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships mine
    join public.memberships theirs on theirs.org_id = mine.org_id
    where mine.user_id = (select auth.uid()) and theirs.user_id = other_user
  );
$$;

create function private.request_is_public(target_request uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.requests r
    join public.organizations o on o.id = r.org_id
    where r.id = target_request and r.is_public and o.public_board
  );
$$;

grant usage on schema private to anon, authenticated;
grant execute on all functions in schema private to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- A profile row for every new auth user.
create function private.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, new.raw_user_meta_data ->> 'full_name');
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- An organization must always keep at least one owner.
create function private.guard_last_owner()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  remaining_owners int;
begin
  if old.role <> 'owner' then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.role = 'owner' then
    return new;
  end if;
  -- The organization itself is being deleted: let the cascade through.
  if not exists (select 1 from public.organizations o where o.id = old.org_id) then
    return coalesce(new, old);
  end if;
  select count(*) into remaining_owners
  from public.memberships m
  where m.org_id = old.org_id and m.role = 'owner' and m.user_id <> old.user_id;
  if remaining_owners = 0 then
    raise exception 'An organization must keep at least one owner'
      using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger memberships_guard_last_owner
  before update or delete on public.memberships
  for each row execute function private.guard_last_owner();

-- Members may edit the text of their own request, but only admins may change
-- its status, visibility, author or organization.
create function private.guard_request_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.updated_at := now();
  if new.org_id <> old.org_id or new.author_id is distinct from old.author_id then
    raise exception 'org_id and author_id cannot be changed'
      using errcode = 'insufficient_privilege';
  end if;
  if (new.status <> old.status or new.is_public <> old.is_public)
     and (select auth.uid()) is not null
     and not private.has_role(old.org_id, array['owner', 'admin']::public.org_role[]) then
    raise exception 'Only owners and admins can change status or visibility'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger requests_guard_update
  before update on public.requests
  for each row execute function private.guard_request_update();

-- Audit trail.
create function private.audit_requests()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.organizations o where o.id = old.org_id) then
      insert into public.audit_log (org_id, actor_id, action, entity, entity_id, detail)
      values (old.org_id, (select auth.uid()), 'request.deleted', 'request', old.id::text,
              jsonb_build_object('title', old.title));
    end if;
    return old;
  end if;
  if new.status <> old.status then
    insert into public.audit_log (org_id, actor_id, action, entity, entity_id, detail)
    values (new.org_id, (select auth.uid()), 'request.status_changed', 'request', new.id::text,
            jsonb_build_object('from', old.status, 'to', new.status));
  end if;
  if new.is_public <> old.is_public then
    insert into public.audit_log (org_id, actor_id, action, entity, entity_id, detail)
    values (new.org_id, (select auth.uid()), 'request.visibility_changed', 'request', new.id::text,
            jsonb_build_object('is_public', new.is_public));
  end if;
  return new;
end;
$$;

create trigger requests_audit
  after update or delete on public.requests
  for each row execute function private.audit_requests();

create function private.audit_memberships()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  row_org uuid := coalesce(new.org_id, old.org_id);
  row_user uuid := coalesce(new.user_id, old.user_id);
begin
  if not exists (select 1 from public.organizations o where o.id = row_org) then
    return coalesce(new, old);
  end if;
  insert into public.audit_log (org_id, actor_id, action, entity, entity_id, detail)
  values (
    row_org,
    (select auth.uid()),
    case tg_op
      when 'INSERT' then 'member.added'
      when 'UPDATE' then 'member.role_changed'
      else 'member.removed'
    end,
    'membership',
    row_user::text,
    case tg_op
      when 'INSERT' then jsonb_build_object('role', new.role)
      when 'UPDATE' then jsonb_build_object('from', old.role, 'to', new.role)
      else jsonb_build_object('role', old.role)
    end
  );
  return coalesce(new, old);
end;
$$;

create trigger memberships_audit
  after insert or update or delete on public.memberships
  for each row execute function private.audit_memberships();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.requests enable row level security;
alter table public.comments enable row level security;
alter table public.audit_log enable row level security;

-- profiles: yourself, and people you share an organization with.
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or private.shares_org(id));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- organizations: members always; everyone when the public board is on.
-- Creation goes through create_organization() so the creator becomes owner
-- in the same transaction.
create policy organizations_select on public.organizations
  for select to anon, authenticated
  using (public_board or private.is_member(id));

create policy organizations_update on public.organizations
  for update to authenticated
  using (private.has_role(id, array['owner', 'admin']::public.org_role[]))
  with check (private.has_role(id, array['owner', 'admin']::public.org_role[]));

create policy organizations_delete on public.organizations
  for delete to authenticated
  using (private.has_role(id, array['owner']::public.org_role[]));

-- memberships: visible to fellow members. Owners manage everyone; admins
-- manage everyone except owners and cannot hand out the owner role.
create policy memberships_select on public.memberships
  for select to authenticated
  using (private.is_member(org_id));

create policy memberships_insert on public.memberships
  for insert to authenticated
  with check (
    private.has_role(org_id, array['owner']::public.org_role[])
    or (private.has_role(org_id, array['admin']::public.org_role[]) and role <> 'owner')
  );

create policy memberships_update on public.memberships
  for update to authenticated
  using (
    private.has_role(org_id, array['owner']::public.org_role[])
    or (private.has_role(org_id, array['admin']::public.org_role[]) and role <> 'owner')
  )
  with check (
    private.has_role(org_id, array['owner']::public.org_role[])
    or (private.has_role(org_id, array['admin']::public.org_role[]) and role <> 'owner')
  );

create policy memberships_delete on public.memberships
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    or private.has_role(org_id, array['owner']::public.org_role[])
    or (private.has_role(org_id, array['admin']::public.org_role[]) and role <> 'owner')
  );

-- requests: members see everything in their organization; everyone else sees
-- only published requests of organizations with a public board.
create policy requests_select on public.requests
  for select to anon, authenticated
  using (private.is_member(org_id) or private.request_is_public(id));

create policy requests_insert on public.requests
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and private.has_role(org_id, array['owner', 'admin', 'member']::public.org_role[])
    and (
      (status = 'open' and not is_public)
      or private.has_role(org_id, array['owner', 'admin']::public.org_role[])
    )
  );

create policy requests_update on public.requests
  for update to authenticated
  using (
    private.has_role(org_id, array['owner', 'admin']::public.org_role[])
    or (author_id = (select auth.uid())
        and private.has_role(org_id, array['member']::public.org_role[]))
  )
  with check (
    private.has_role(org_id, array['owner', 'admin']::public.org_role[])
    or (author_id = (select auth.uid())
        and private.has_role(org_id, array['member']::public.org_role[]))
  );

create policy requests_delete on public.requests
  for delete to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));

-- comments: internal ones are members-only; the rest follow the request.
create policy comments_select on public.comments
  for select to anon, authenticated
  using (
    private.is_member(org_id)
    or (not is_internal and private.request_is_public(request_id))
  );

create policy comments_insert on public.comments
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and private.has_role(org_id, array['owner', 'admin', 'member']::public.org_role[])
    and exists (
      select 1 from public.requests r
      where r.id = request_id and r.org_id = comments.org_id
    )
  );

create policy comments_delete on public.comments
  for delete to authenticated
  using (
    private.has_role(org_id, array['owner', 'admin']::public.org_role[])
    or (author_id = (select auth.uid())
        and private.has_role(org_id, array['member']::public.org_role[]))
  );

-- audit_log: read-only for owners and admins. Rows are written by triggers.
create policy audit_log_select on public.audit_log
  for select to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));

-- ---------------------------------------------------------------------------
-- RPC functions (the only entry points that bypass table policies)
-- ---------------------------------------------------------------------------

-- Create an organization and make the caller its owner.
create function public.create_organization(org_name text, org_slug text)
returns public.organizations
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  created public.organizations;
begin
  if caller is null then
    raise exception 'Sign in to create an organization'
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.organizations (name, slug, created_by)
  values (trim(org_name), lower(trim(org_slug)), caller)
  returning * into created;
  insert into public.memberships (org_id, user_id, role)
  values (created.id, caller, 'owner');
  return created;
end;
$$;

-- Add an existing user to an organization by email.
create function public.add_member(target_org uuid, member_email text, member_role public.org_role)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  target_user uuid;
begin
  if not (
    private.has_role(target_org, array['owner']::public.org_role[])
    or (private.has_role(target_org, array['admin']::public.org_role[]) and member_role <> 'owner')
  ) then
    raise exception 'You are not allowed to add members with this role'
      using errcode = 'insufficient_privilege';
  end if;
  select p.id into target_user
  from public.profiles p
  where lower(p.email) = lower(trim(member_email));
  if target_user is null then
    raise exception 'No account uses that email yet' using errcode = 'no_data_found';
  end if;
  insert into public.memberships (org_id, user_id, role)
  values (target_org, target_user, member_role);
end;
$$;

-- Public submission form: anyone may file a request against an organization
-- that has its public board switched on. It starts unpublished.
create function public.submit_public_request(
  org_slug text,
  request_title text,
  request_body text,
  submitter_email text default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  target_org uuid;
  created_id uuid;
begin
  select o.id into target_org
  from public.organizations o
  where o.slug = org_slug and o.public_board;
  if target_org is null then
    raise exception 'This board does not accept public requests'
      using errcode = 'no_data_found';
  end if;
  if submitter_email is not null and submitter_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Invalid email address' using errcode = 'check_violation';
  end if;
  insert into public.requests (org_id, author_id, contact_email, title, body)
  values (target_org, (select auth.uid()), nullif(trim(submitter_email), ''),
          trim(request_title), coalesce(trim(request_body), ''))
  returning id into created_id;
  return created_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants. RLS decides which rows; these decide which verbs are possible.
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

grant usage on schema public to anon, authenticated;

grant select on public.organizations, public.requests, public.comments to anon;

grant select, update on public.profiles to authenticated;
grant select, update, delete on public.organizations to authenticated;
grant select, insert, update, delete on public.memberships to authenticated;
grant select, insert, update, delete on public.requests to authenticated;
grant select, insert, delete on public.comments to authenticated;
grant select on public.audit_log to authenticated;

grant execute on function public.create_organization(text, text) to authenticated;
grant execute on function public.add_member(uuid, text, public.org_role) to authenticated;
grant execute on function public.submit_public_request(text, text, text, text) to anon, authenticated;

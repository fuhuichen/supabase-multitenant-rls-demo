-- Fixes for the findings in docs/audit/2026-12-sample-audit.md.
-- Regression tests: tests/audit-regressions.test.ts

-- ---------------------------------------------------------------------------
-- F-01 (High): a submitter's email became readable by anyone once staff
-- published the request, because the row policy on `requests` exposes whole
-- rows and `contact_email` lived in that row.
--
-- Row-level security cannot hide a single column, so the email moves to its
-- own table that only members of the organization can read.
-- ---------------------------------------------------------------------------

create table public.request_contacts (
  request_id uuid primary key references public.requests (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  contact_email text not null,
  created_at timestamptz not null default now()
);
create index request_contacts_org_id_idx on public.request_contacts (org_id);

insert into public.request_contacts (request_id, org_id, contact_email)
select id, org_id, contact_email
from public.requests
where contact_email is not null;

alter table public.requests drop column contact_email;

alter table public.request_contacts enable row level security;

create policy request_contacts_select on public.request_contacts
  for select to authenticated
  using (private.is_member(org_id));

revoke all on public.request_contacts from anon, authenticated;
grant select on public.request_contacts to authenticated;

create or replace function public.submit_public_request(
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
  clean_email text := nullif(trim(submitter_email), '');
begin
  select o.id into target_org
  from public.organizations o
  where o.slug = org_slug and o.public_board;
  if target_org is null then
    raise exception 'This board does not accept public requests'
      using errcode = 'no_data_found';
  end if;
  if clean_email is not null and clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Invalid email address' using errcode = 'check_violation';
  end if;
  insert into public.requests (org_id, author_id, title, body)
  values (target_org, (select auth.uid()), trim(request_title), coalesce(trim(request_body), ''))
  returning id into created_id;
  if clean_email is not null then
    insert into public.request_contacts (request_id, org_id, contact_email)
    values (created_id, target_org, clean_email);
  end if;
  return created_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- F-02 (Medium): a member could rewrite the title and body of their own
-- request after staff had published it, so unreviewed text reached the
-- public board. Published requests are now editable by owners and admins only.
-- ---------------------------------------------------------------------------

create or replace function private.guard_request_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  is_staff boolean := (select auth.uid()) is null
    or private.has_role(old.org_id, array['owner', 'admin']::public.org_role[]);
begin
  new.updated_at := now();
  if new.org_id <> old.org_id or new.author_id is distinct from old.author_id then
    raise exception 'org_id and author_id cannot be changed'
      using errcode = 'insufficient_privilege';
  end if;
  if (new.status <> old.status or new.is_public <> old.is_public) and not is_staff then
    raise exception 'Only owners and admins can change status or visibility'
      using errcode = 'insufficient_privilege';
  end if;
  if old.is_public and not is_staff then
    raise exception 'A published request can only be edited by owners and admins'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- F-03 (Low): signed-out visitors could read internal user ids
-- (requests.author_id, comments.author_id, organizations.created_by) from
-- published rows. They now get only the columns the public board shows.
-- ---------------------------------------------------------------------------

revoke select on public.organizations, public.requests, public.comments from anon;

grant select (id, name, slug, public_board) on public.organizations to anon;
grant select (id, org_id, title, body, status, is_public, created_at) on public.requests to anon;
grant select (id, request_id, org_id, body, is_internal, created_at) on public.comments to anon;

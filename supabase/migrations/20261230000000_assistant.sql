-- AI assistant: a knowledge base it can search, and a record of what it did.
--
-- The assistant has no database role of its own. Every query it makes goes
-- through the signed-in user's session, so the policies below (and the ones
-- on requests, comments and the rest) decide what it can read and change.
-- A fully compromised model is therefore limited to what its user could
-- already do by hand.
--
--   documents       knowledge-base articles; "managers" ones are owner/admin only
--   assistant_runs  one row per question: who asked, which tools ran, how it ended

create type public.doc_visibility as enum ('members', 'managers');

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  title text not null check (char_length(title) between 3 and 200),
  body text not null check (char_length(body) between 1 and 20000),
  visibility public.doc_visibility not null default 'members',
  fts tsvector generated always as (
    to_tsvector('english', title || ' ' || body)
  ) stored,
  created_at timestamptz not null default now()
);
create index documents_org_id_idx on public.documents (org_id, created_at desc);
create index documents_fts_idx on public.documents using gin (fts);

create table public.assistant_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  question text not null check (char_length(question) between 1 and 2000),
  outcome text not null check (outcome in ('answered', 'step_limit', 'model_stopped', 'error')),
  steps integer not null check (steps >= 0),
  tool_calls jsonb not null default '[]'::jsonb,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  created_at timestamptz not null default now()
);
create index assistant_runs_org_id_created_at_idx on public.assistant_runs (org_id, created_at desc);
create index assistant_runs_user_id_created_at_idx on public.assistant_runs (user_id, created_at desc);

alter table public.documents enable row level security;
alter table public.assistant_runs enable row level security;

-- documents: members read "members" articles; only owners and admins read
-- "managers" articles or write anything.
create policy documents_select on public.documents
  for select to authenticated
  using (
    (visibility = 'members' and private.is_member(org_id))
    or private.has_role(org_id, array['owner', 'admin']::public.org_role[])
  );

create policy documents_insert on public.documents
  for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and private.has_role(org_id, array['owner', 'admin']::public.org_role[])
  );

create policy documents_update on public.documents
  for update to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]))
  with check (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));

create policy documents_delete on public.documents
  for delete to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));

-- assistant_runs: you see your own runs; owners and admins see the whole
-- organization's. Rows are append-only: there is no update or delete grant.
create policy assistant_runs_select on public.assistant_runs
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or private.has_role(org_id, array['owner', 'admin']::public.org_role[])
  );

create policy assistant_runs_insert on public.assistant_runs
  for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_member(org_id));

-- Moving a document to another organization would hand it to that tenant.
create function private.guard_document_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.org_id <> old.org_id then
    raise exception 'org_id cannot be changed' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger documents_guard_update
  before update on public.documents
  for each row execute function private.guard_document_update();

grant select, insert, update, delete on public.documents to authenticated;
grant select, insert on public.assistant_runs to authenticated;

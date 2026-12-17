begin;
alter table public.manual_documents add column revision integer not null default 1 check (revision > 0);
create table public.manual_document_revisions (
  document_id uuid not null references public.manual_documents(id),
  revision integer not null,
  changed_by uuid not null,
  changed_at timestamptz not null default now(),
  previous_document jsonb not null,
  primary key (document_id, revision)
);
alter table public.manual_document_revisions enable row level security;
revoke all on public.manual_document_revisions from public, anon, authenticated, service_role;
create function public.revise_manual_document(p_id uuid, p_revision integer, p_actor uuid, p_document jsonb)
returns public.manual_documents
language plpgsql security definer set search_path = ''
as $$
declare
  prior public.manual_documents;
  result public.manual_documents;
begin
  select * into prior from public.manual_documents where id = p_id for update;
  if not found or prior.revision <> p_revision then return null; end if;
  if prior.document->>'kind' is distinct from p_document->>'kind'
     or left(prior.document->>'issueDate', 4) is distinct from left(p_document->>'issueDate', 4) then
    raise exception 'Document type and issue year cannot change';
  end if;
  insert into public.manual_document_revisions(document_id, revision, changed_by, previous_document)
  values (p_id, prior.revision, p_actor, prior.document);
  update public.manual_documents set document = p_document, revision = prior.revision + 1
    where id = p_id returning * into result;
  return result;
end;
$$;
revoke all on function public.revise_manual_document(uuid, integer, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.revise_manual_document(uuid, integer, uuid, jsonb) to service_role;
commit;

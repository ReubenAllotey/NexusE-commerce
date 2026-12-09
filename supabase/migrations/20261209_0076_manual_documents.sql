begin;
create sequence public.manual_document_number_seq;
create table public.manual_documents (
  id uuid primary key,
  document_number bigint not null unique default nextval('public.manual_document_number_seq'),
  -- Retain issuer identity even if an administrator account is later deleted.
  created_by uuid not null,
  created_at timestamptz not null default now(),
  document jsonb not null check (jsonb_typeof(document) = 'object' and document->>'kind' in ('invoice', 'receipt'))
);
alter table public.manual_documents enable row level security;
revoke all on public.manual_documents from public, anon, authenticated, service_role;
revoke all on sequence public.manual_document_number_seq from public, anon, authenticated, service_role;
grant select, insert on public.manual_documents to service_role;
grant usage on sequence public.manual_document_number_seq to service_role;
commit;

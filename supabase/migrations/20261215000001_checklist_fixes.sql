begin;

alter table lessor add column if not exists address text;
alter table lessor add column if not exists pic_name text;
alter table lessor add column if not exists pic_email text;

create table leasing_agreement (
  id                    uuid primary key default gen_random_uuid(),
  lessor_id             uuid not null references lessor(id),
  agreement_number      text not null unique check (btrim(agreement_number) <> ''),
  currency_code         text not null check (currency_code in ('IDR','USD')),
  plafond_amount        numeric(23,4) not null check (plafond_amount > 0),
  start_date            date not null,
  end_date              date not null,
  borrowing_approval_ok boolean not null default false,
  boc_approval_ok       boolean not null default false,
  status                text not null default 'DRAFT' check (status in ('DRAFT','ACTIVE','CLOSED')),
  created_at            timestamptz not null default now(),
  created_by            uuid,
  updated_at            timestamptz,
  updated_by            uuid,
  check (end_date > start_date),
  check (status = 'DRAFT' or (borrowing_approval_ok and boc_approval_ok))
);

alter table leasing_contract add column if not exists agreement_id uuid references leasing_agreement(id);
alter table leasing_contract add column if not exists po_number text;
alter table leasing_contract add column if not exists unit_count int;
alter table leasing_contract add column if not exists ppn_amount numeric(23,4);
alter table leasing_contract add column if not exists deposit_amount numeric(23,4);
alter table leasing_contract add column if not exists pjb_number text;
alter table leasing_contract add column if not exists bast_date date;
alter table leasing_contract add column if not exists location text;

create table noncash_usage (
  id              uuid primary key default gen_random_uuid(),
  agreement_id    uuid not null references bank_noncash_agreement(id),
  instrument_no   text not null check (btrim(instrument_no) <> ''),
  beneficiary     text not null,
  amount          numeric(23,4) not null check (amount > 0),
  issue_date      date not null,
  expiry_date     date not null,
  opening_fee     numeric(23,4) not null default 0 check (opening_fee >= 0),
  acceptance_fee  numeric(23,4) not null default 0 check (acceptance_fee >= 0),
  closed_date     date,
  created_at      timestamptz not null default now(),
  created_by      uuid,
  updated_at      timestamptz,
  updated_by      uuid,
  check (expiry_date >= issue_date)
);

alter table subsidiary_loan_summary add column if not exists loan_type text check (loan_type in ('REVOLVING','TERM_LOAN'));
alter table subsidiary_loan_summary add column if not exists margin_pct numeric(8,4) check (margin_pct >= 0);

create table subsidiary_loan_history (
  id           uuid primary key default gen_random_uuid(),
  summary_id   uuid not null references subsidiary_loan_summary(id),
  recorded_at  timestamptz not null default now(),
  snapshot     jsonb not null
);

create or replace function fn_subsidiary_history() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into subsidiary_loan_history (summary_id, snapshot) values (new.id, to_jsonb(new));
  return new;
end $$;
revoke execute on function fn_subsidiary_history() from public;
create trigger trg_subsidiary_history after insert or update on subsidiary_loan_summary
  for each row execute function fn_subsidiary_history();
insert into subsidiary_loan_history (summary_id, snapshot) select id, to_jsonb(s) from subsidiary_loan_summary s;

create table sap_posting (
  id              uuid primary key default gen_random_uuid(),
  ref_key         text not null unique,
  kind            text not null,
  payload         jsonb not null,
  journal_number  text not null check (btrim(journal_number) <> ''),
  created_at      timestamptz not null default now(),
  created_by      uuid
);

create trigger trg_audit_leasing_agreement after insert or update on leasing_agreement for each row execute function fn_audit();
create trigger trg_audit_noncash_usage after insert or update on noncash_usage for each row execute function fn_audit();
create trigger trg_audit_sap_posting after insert or update on sap_posting for each row execute function fn_audit();

alter table leasing_agreement enable row level security;
alter table noncash_usage enable row level security;
alter table subsidiary_loan_history enable row level security;
alter table sap_posting enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on leasing_agreement, noncash_usage, subsidiary_loan_history, sap_posting from anon, authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on leasing_agreement, noncash_usage, subsidiary_loan_history, sap_posting from service_role';
    execute 'grant select, insert, update on leasing_agreement, noncash_usage, sap_posting to service_role';
    execute 'grant select on subsidiary_loan_history to service_role';
  end if;
end $$;

commit;

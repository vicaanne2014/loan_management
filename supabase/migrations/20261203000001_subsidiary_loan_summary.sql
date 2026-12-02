begin;

create table subsidiary_loan_summary (
  id                 uuid primary key default gen_random_uuid(),
  lender_name        text not null check (btrim(lender_name) <> '' and length(lender_name) <= 200),
  borrower_name      text not null check (btrim(borrower_name) <> '' and length(borrower_name) <= 200),
  lender_key         text not null,
  borrower_key       text not null,
  currency_code      text not null check (currency_code in ('IDR','USD')),
  plafond_amount     numeric(23,4) not null check (plafond_amount > 0 and plafond_amount <> 'NaN'::numeric),
  outstanding_amount numeric(23,4) not null check (outstanding_amount >= 0 and outstanding_amount <> 'NaN'::numeric),
  maturity_date      date not null check (isfinite(maturity_date)),
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz,
  updated_by         uuid,
  constraint ck_subsidiary_keys check (lender_key = lower(btrim(lender_name)) and borrower_key = lower(btrim(borrower_name))),
  constraint ck_subsidiary_outstanding check (outstanding_amount <= plafond_amount),
  constraint ux_subsidiary_key unique (lender_key, borrower_key, currency_code)
);

create or replace function fn_subsidiary_no_delete() returns trigger language plpgsql as $$
begin
  raise exception 'Rekap antar anak perusahaan tidak dapat dihapus.';
end $$;

create or replace function fn_subsidiary_keep_key() returns trigger language plpgsql as $$
begin
  if new.lender_key is distinct from old.lender_key
    or new.borrower_key is distinct from old.borrower_key
    or new.currency_code is distinct from old.currency_code then
    raise exception 'Pemberi, penerima, dan mata uang tidak dapat diubah. Tambahkan baris baru.';
  end if;
  return new;
end $$;

create trigger trg_subsidiary_no_delete before delete on subsidiary_loan_summary
  for each row execute function fn_subsidiary_no_delete();
create trigger trg_subsidiary_no_truncate before truncate on subsidiary_loan_summary
  for each statement execute function fn_subsidiary_no_delete();
create trigger trg_subsidiary_keep_key before update on subsidiary_loan_summary
  for each row execute function fn_subsidiary_keep_key();
create trigger trg_audit_subsidiary_loan_summary after insert or update on subsidiary_loan_summary
  for each row execute function fn_audit();

alter table subsidiary_loan_summary enable row level security;

revoke execute on function fn_subsidiary_no_delete() from public;
revoke execute on function fn_subsidiary_keep_key() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on subsidiary_loan_summary from anon, authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on subsidiary_loan_summary from service_role';
    execute 'grant select, insert, update on subsidiary_loan_summary to service_role';
  end if;
end $$;

commit;

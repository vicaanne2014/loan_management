begin;

create table bank_noncash_agreement (
  id                    uuid primary key default gen_random_uuid(),
  bank_id               uuid not null references bank(id),
  agreement_number      text not null check (btrim(agreement_number) <> '' and length(agreement_number) <= 100 and agreement_number = btrim(agreement_number)),
  facility_type         text not null check (facility_type in ('SKBDN_LC','BANK_GARANSI','FX_LINE')),
  currency_code         text not null check (currency_code in ('IDR','USD')),
  plafond_amount        numeric(23,4) not null check (plafond_amount > 0 and plafond_amount <> 'NaN'::numeric),
  start_date            date not null check (isfinite(start_date)),
  end_date              date not null check (isfinite(end_date)),
  borrowing_approval_ok boolean not null default false,
  boc_approval_ok       boolean not null default false,
  status                text not null default 'DRAFT' check (status in ('DRAFT','ACTIVE','CLOSED','CANCELLED')),
  notes                 text,
  is_deleted            boolean not null default false,
  created_at            timestamptz not null default now(),
  created_by            uuid,
  updated_at            timestamptz,
  updated_by            uuid,
  constraint ck_noncash_agreement_period check (end_date > start_date),
  constraint ck_noncash_agreement_approval check (status in ('DRAFT','CANCELLED') or (borrowing_approval_ok and boc_approval_ok))
);
create unique index ux_bank_noncash_agreement on bank_noncash_agreement (lower(btrim(agreement_number))) where not is_deleted;

create or replace function fn_noncash_agreement_no_delete() returns trigger language plpgsql as $$
begin
  raise exception 'Fasilitas non-cash tidak dapat dihapus.';
end $$;

create or replace function fn_noncash_agreement_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.status not in ('DRAFT','ACTIVE') then
      raise exception 'Fasilitas non-cash baru harus berstatus DRAFT atau ACTIVE.';
    end if;
    return new;
  end if;
  if old.status = 'DRAFT' then
    if new.status not in ('DRAFT','ACTIVE') then
      raise exception 'Fasilitas non-cash DRAFT hanya dapat tetap DRAFT atau menjadi ACTIVE.';
    end if;
    return new;
  end if;
  if old.status = 'ACTIVE' and new.status = 'CLOSED'
    and (to_jsonb(new) - 'status' - 'updated_at' - 'updated_by') = (to_jsonb(old) - 'status' - 'updated_at' - 'updated_by') then
    return new;
  end if;
  raise exception 'Fasilitas non-cash yang sudah dikonfirmasi atau ditutup hanya dapat ditutup, tanpa mengubah syaratnya.';
end $$;

create trigger trg_noncash_agreement_no_delete before delete on bank_noncash_agreement
  for each row execute function fn_noncash_agreement_no_delete();
create trigger trg_noncash_agreement_no_truncate before truncate on bank_noncash_agreement
  for each statement execute function fn_noncash_agreement_no_delete();
create trigger trg_noncash_agreement_guard before insert or update on bank_noncash_agreement
  for each row execute function fn_noncash_agreement_guard();
create trigger trg_audit_bank_noncash_agreement after insert or update on bank_noncash_agreement
  for each row execute function fn_audit();

alter table bank_noncash_agreement enable row level security;

revoke execute on function fn_noncash_agreement_no_delete() from public;
revoke execute on function fn_noncash_agreement_guard() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on bank_noncash_agreement from anon, authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on bank_noncash_agreement from service_role';
    execute 'grant select, insert, update on bank_noncash_agreement to service_role';
  end if;
end $$;

commit;

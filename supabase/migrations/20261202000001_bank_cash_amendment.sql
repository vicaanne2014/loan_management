begin;

create table bank_cash_amendment (
  id                    uuid primary key default gen_random_uuid(),
  facility_id           uuid not null references bank_cash_facility(id),
  amendment_no          int not null check (amendment_no > 0),
  effective_from        date not null check (isfinite(effective_from)),
  amendment_types       text[] not null,
  new_plafond           numeric(23,4) check (new_plafond > 0 and new_plafond <> 'NaN'::numeric),
  new_end_date          date check (isfinite(new_end_date)),
  new_margin_1m         numeric(12,8) check (new_margin_1m > 0 and new_margin_1m <= 0.5),
  new_margin_3m         numeric(12,8) check (new_margin_3m > 0 and new_margin_3m <= 0.5),
  new_margin_6m         numeric(12,8) check (new_margin_6m > 0 and new_margin_6m <= 0.5),
  borrowing_approval_ok boolean not null default false,
  boc_approval_ok       boolean not null default false,
  notes                 text,
  created_at            timestamptz not null default now(),
  created_by            uuid,
  unique (facility_id, amendment_no),
  unique (facility_id, effective_from),
  constraint ck_bank_cash_amendment_change check (
    new_plafond is not null or new_end_date is not null
    or new_margin_1m is not null or new_margin_3m is not null or new_margin_6m is not null
  ),
  constraint ck_bank_cash_amendment_types check (
    cardinality(amendment_types) > 0
    and amendment_types <@ array['PLAFOND','END_DATE','MARGIN']::text[]
    and (new_plafond is not null) = ('PLAFOND' = any(amendment_types))
    and (new_end_date is not null) = ('END_DATE' = any(amendment_types))
    and (new_margin_1m is not null or new_margin_3m is not null or new_margin_6m is not null) = ('MARGIN' = any(amendment_types))
  ),
  constraint ck_bank_cash_amendment_approval check (
    (new_plafond is null and new_end_date is null) or (borrowing_approval_ok and boc_approval_ok)
  )
);

create or replace function fn_bank_cash_amendment_check() returns trigger language plpgsql as $$
declare
  f bank_cash_facility;
begin
  select * into f from bank_cash_facility where id = new.facility_id;
  if f.status is distinct from 'ACTIVE' then
    raise exception 'Hanya fasilitas aktif yang dapat diamandemen.';
  end if;
  if new.effective_from < f.start_date then
    raise exception 'Tanggal berlaku sebelum fasilitas mulai.';
  end if;
  if new.new_end_date is not null and new.new_end_date <= f.start_date then
    raise exception 'Tanggal akhir baru harus sesudah mulai fasilitas.';
  end if;
  if new.new_end_date is not null and new.new_end_date < new.effective_from then
    raise exception 'Tanggal akhir baru tidak boleh sebelum tanggal berlaku.';
  end if;
  if new.effective_from > coalesce(
    (select a.new_end_date from bank_cash_amendment a
      where a.facility_id = new.facility_id and a.new_end_date is not null and a.effective_from < new.effective_from
      order by a.effective_from desc limit 1),
    f.end_date) then
    raise exception 'Tanggal berlaku sesudah akhir fasilitas yang berlaku.';
  end if;
  if exists (select 1 from bank_cash_amendment where facility_id = new.facility_id and effective_from > new.effective_from) then
    raise exception 'Tanggal berlaku harus sesudah amandemen sebelumnya.';
  end if;
  return new;
end $$;

create trigger trg_bank_cash_amendment_check before insert on bank_cash_amendment
  for each row execute function fn_bank_cash_amendment_check();
create trigger trg_bank_cash_amendment_immutable before update or delete on bank_cash_amendment
  for each row execute function fn_bank_cash_immutable();
create trigger trg_bank_cash_amendment_no_truncate before truncate on bank_cash_amendment
  for each statement execute function fn_bank_cash_immutable();
create trigger trg_audit_bank_cash_amendment after insert on bank_cash_amendment
  for each row execute function fn_audit();

alter table bank_cash_amendment enable row level security;

revoke execute on function fn_bank_cash_amendment_check() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on bank_cash_amendment from anon, authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on bank_cash_amendment from service_role';
    execute 'grant select, insert on bank_cash_amendment to service_role';
  end if;
end $$;

commit;

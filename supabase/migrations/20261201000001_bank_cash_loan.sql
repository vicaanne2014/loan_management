begin;

alter table bank add column address text;
alter table bank add column pic_name text;
alter table bank add column pic_email text;

create table bank_cash_facility (
  id                    uuid primary key default gen_random_uuid(),
  bank_id               uuid not null references bank(id),
  agreement_number      text not null,
  currency_code         text not null check (currency_code in ('IDR','USD')),
  facility_type         text not null check (facility_type in ('REVOLVING','TERM_LOAN')),
  plafond_amount        numeric(23,4) not null check (plafond_amount > 0 and plafond_amount <> 'NaN'::numeric),
  start_date            date not null check (isfinite(start_date)),
  end_date              date not null check (isfinite(end_date)),
  margin_1m             numeric(12,8) check (margin_1m between 0 and 0.5),
  margin_3m             numeric(12,8) check (margin_3m between 0 and 0.5),
  margin_6m             numeric(12,8) check (margin_6m between 0 and 0.5),
  arrangement_fee       numeric(23,4) not null default 0 check (arrangement_fee >= 0 and arrangement_fee <> 'NaN'::numeric),
  fee_basis             text check (fee_basis in ('UTILIZATION','UNDRAWN')),
  fee_tiers             jsonb not null check (jsonb_typeof(fee_tiers) = 'object'),
  fee_payment_days      text[] not null default '{}',
  borrowing_approval_ok boolean not null default false,
  boc_approval_ok       boolean not null default false,
  status                text not null default 'DRAFT' check (status in ('DRAFT','ACTIVE','CLOSED','CANCELLED')),
  notes                 text,
  is_deleted            boolean not null default false,
  created_at            timestamptz not null default now(),
  created_by            uuid,
  updated_at            timestamptz,
  updated_by            uuid,
  constraint ck_bank_cash_period check (end_date > start_date),
  constraint ck_bank_cash_margin check (coalesce(margin_1m, margin_3m, margin_6m) is not null),
  constraint ck_bank_cash_approval check (status in ('DRAFT','CANCELLED') or (borrowing_approval_ok and boc_approval_ok))
);
create unique index ux_bank_cash_agreement on bank_cash_facility (agreement_number) where not is_deleted;

create table bank_cash_event (
  id                uuid primary key default gen_random_uuid(),
  facility_id       uuid not null references bank_cash_facility(id),
  seq               int not null check (seq > 0),
  event_type        text not null check (event_type in ('DRAWDOWN','ROLLOVER','RATE','REPAYMENT','REVERSAL')),
  event_date        date not null check (isfinite(event_date)),
  drawdown_id       uuid,
  amount            numeric(23,4) check (amount > 0 and amount <> 'NaN'::numeric),
  tenor             text check (tenor in ('1M','3M','6M')),
  benchmark_rate    numeric(12,8) check (benchmark_rate between 0 and 0.5),
  rate_based_date   date check (isfinite(rate_based_date)),
  reverses_event_id uuid,
  notes             text,
  created_at        timestamptz not null default now(),
  created_by        uuid,
  unique (facility_id, seq),
  unique (id, facility_id),
  foreign key (drawdown_id, facility_id) references bank_cash_event (id, facility_id),
  foreign key (reverses_event_id, facility_id) references bank_cash_event (id, facility_id),
  constraint ck_bank_cash_event_shape check (
    case event_type
      when 'DRAWDOWN'  then drawdown_id is null and amount is not null and tenor is not null and reverses_event_id is null
      when 'ROLLOVER'  then drawdown_id is not null and amount is null and tenor is null and reverses_event_id is null
      when 'RATE'      then drawdown_id is not null and benchmark_rate is not null and amount is null and tenor is null and reverses_event_id is null
      when 'REPAYMENT' then drawdown_id is not null and amount is not null and tenor is null and benchmark_rate is null and reverses_event_id is null
      else reverses_event_id is not null and drawdown_id is null and amount is null and tenor is null and benchmark_rate is null
    end
  )
);
create unique index ux_bank_cash_reversal on bank_cash_event (reverses_event_id) where reverses_event_id is not null;

create table bank_cash_fee_month (
  id                uuid primary key default gen_random_uuid(),
  facility_id       uuid not null references bank_cash_facility(id),
  month_end         date not null check (isfinite(month_end) and extract(day from month_end + 1) = 1),
  period_from       date not null check (isfinite(period_from)),
  fee_basis         text check (fee_basis in ('UTILIZATION','UNDRAWN')),
  fee_undrawn       numeric(23,4) check (fee_undrawn >= 0 and fee_undrawn <> 'NaN'::numeric),
  fee_utilization   numeric(23,4) check (fee_utilization >= 0 and fee_utilization <> 'NaN'::numeric),
  official_amount   numeric(23,4) check (official_amount >= 0 and official_amount <> 'NaN'::numeric),
  adjustment_amount numeric(23,4) not null default 0 check (adjustment_amount <> 'NaN'::numeric),
  segments          jsonb not null,
  created_at        timestamptz not null default now(),
  created_by        uuid,
  unique (facility_id, month_end),
  constraint ck_bank_cash_official check ((fee_basis is null) = (official_amount is null)),
  constraint ck_bank_cash_fee_period check (period_from <= month_end),
  constraint ck_bank_cash_fee_segments check (jsonb_typeof(segments) = 'array'),
  constraint ck_bank_cash_fee_values check (
    case
      when fee_basis is null then fee_undrawn is not null and fee_utilization is not null
      else official_amount is not null and official_amount is not distinct from
        (case fee_basis when 'UNDRAWN' then fee_undrawn else fee_utilization end)
    end
  )
);

create or replace function fn_bank_cash_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'Catatan % tidak dapat diubah atau dihapus. Koreksi lewat baris pembalik.', tg_table_name;
end $$;

create or replace function fn_bank_cash_event_target() returns trigger language plpgsql as $$
declare
  v_type text;
begin
  if new.drawdown_id is not null then
    select event_type into v_type from bank_cash_event where id = new.drawdown_id;
    if v_type is distinct from 'DRAWDOWN' then
      raise exception 'drawdown_id harus merujuk baris DRAWDOWN.';
    end if;
  end if;
  if new.reverses_event_id is not null then
    select event_type into v_type from bank_cash_event where id = new.reverses_event_id;
    if new.reverses_event_id = new.id or v_type is null or v_type = 'REVERSAL' then
      raise exception 'Baris ini tidak dapat dibalik: rujukan harus baris transaksi lain yang sudah tercatat.';
    end if;
  end if;
  return new;
end $$;

create trigger trg_bank_cash_event_target before insert on bank_cash_event
  for each row execute function fn_bank_cash_event_target();
create trigger trg_bank_cash_event_immutable before update or delete on bank_cash_event
  for each row execute function fn_bank_cash_immutable();
create trigger trg_bank_cash_event_no_truncate before truncate on bank_cash_event
  for each statement execute function fn_bank_cash_immutable();
create trigger trg_bank_cash_fee_month_immutable before update or delete on bank_cash_fee_month
  for each row execute function fn_bank_cash_immutable();
create trigger trg_bank_cash_fee_month_no_truncate before truncate on bank_cash_fee_month
  for each statement execute function fn_bank_cash_immutable();

create trigger trg_audit_bank_cash_facility after insert or update or delete on bank_cash_facility
  for each row execute function fn_audit();

alter table bank_cash_facility  enable row level security;
alter table bank_cash_event     enable row level security;
alter table bank_cash_fee_month enable row level security;

revoke execute on function fn_bank_cash_immutable() from public;
revoke execute on function fn_bank_cash_event_target() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on bank_cash_facility, bank_cash_event, bank_cash_fee_month from anon, authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on bank_cash_facility, bank_cash_event, bank_cash_fee_month from service_role';
    execute 'grant select, insert, update on bank_cash_facility to service_role';
    execute 'grant select, insert on bank_cash_event, bank_cash_fee_month to service_role';
  end if;
end $$;

commit;

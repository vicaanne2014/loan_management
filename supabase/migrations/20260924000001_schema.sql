-- =============================================================================
-- LMS PamaFix Funding — Skema Database
-- -----------------------------------------------------------------------------
-- Prinsip:
--   * Uang DECIMAL(23,4), rate DECIMAL(12,8) — tidak ada FLOAT (AM-1)
--   * Outstanding & undrawn DIHITUNG di view, tidak disimpan (AM-4)
--   * Tidak ada hapus fisik — kolom is_deleted (AM-5)
--   * Transaksi POSTED tidak diubah; koreksi lewat reversal (AM-6/AM-7)
--   * RLS aktif TANPA policy: klien browser tidak dapat membaca tabel langsung.
--     Seluruh akses lewat server Next.js (service role) setelah pemeriksaan
--     permission di lapisan aplikasi (AM-16).
--   * Tabel ext_* = SIMULASI sistem sumber (PamaFix PTP/OTC/Auth, SAP) untuk
--     demo integrasi. Di produksi diganti panggilan API sungguhan.
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. PENGGUNA (hasil sync PamaFix — AM-20)
-- -----------------------------------------------------------------------------
create table app_user (
  id                uuid primary key,              -- = auth.users.id
  pamafix_user_id   text not null unique,
  nik               text not null,
  full_name         text not null,
  email             text not null unique,
  position          text,
  group_name        text,                          -- grup PamaFix, mis. "Treasury HO"
  is_active         boolean not null default true,
  last_synced_at    timestamptz not null default now(),
  last_login_at     timestamptz,
  created_at        timestamptz not null default now()
);

-- Satu user PamaFix dapat memegang beberapa role; role aktif dipilih saat masuk
-- (modal "Select Role" PamaFix). Pemisahan tugas tetap diperiksa PER RECORD.
create table app_user_role (
  user_id  uuid not null references app_user(id),
  role     text not null check (role in
             ('TREASURY_ADMIN','TREASURY_MANAGER','PIC_INVOICE','AUDITOR','SYSTEM_ADMIN')),
  primary key (user_id, role)
);

-- Simulasi sumber: daftar user & role modul Funding di PamaFix
create table ext_pamafix_user (
  pamafix_user_id   text primary key,
  nik               text not null,
  full_name         text not null,
  email             text not null unique,
  position          text,
  group_name        text,
  funding_roles     text[] not null,
  is_active         boolean not null default true,
  updated_at        timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 2. MASTER DATA
-- -----------------------------------------------------------------------------
create table related_party (
  id                          uuid primary key default gen_random_uuid(),
  sap_party_number            text not null,
  party_name                  text not null,          -- milik SAP
  tax_id                      text,                   -- milik SAP
  address                     text,                   -- milik SAP
  currency_code               text not null default 'USD', -- milik SAP
  short_name                  text,                   -- milik LMS
  segment                     text check (segment in ('MINING_CONTRACTOR','COAL_TRADER')),
  party_type                  text check (party_type in ('SUBSIDIARY','ASSOCIATE')),
  ownership_pct               numeric(7,4),
  acquisition_year            int,
  pic_emails                  text[] not null default '{}',
  requires_settlement_invoice boolean not null default false,
  is_active                   boolean not null default true,
  missing_in_sap              boolean not null default false,
  last_synced_at              timestamptz,
  is_deleted                  boolean not null default false,
  created_at                  timestamptz not null default now(),
  created_by                  uuid,
  updated_at                  timestamptz,
  updated_by                  uuid
);
create unique index ux_related_party_sap on related_party (sap_party_number) where not is_deleted;

-- Simulasi sumber: SAP Business Partner (LFA1/KNA1)
create table ext_sap_business_partner (
  sap_party_number  text primary key,
  party_name        text not null,
  tax_id            text,
  address           text,
  currency_code     text not null default 'USD',
  updated_at        timestamptz not null default now()
);

create table reference_rate (
  id               uuid primary key default gen_random_uuid(),
  benchmark_type   text not null check (benchmark_type in ('TERM_SOFR','INDONIA','LIBOR')),
  rate_based_date  date not null,
  tenor_1m         numeric(12,8),   -- NULL = belum tersedia (BUKAN nol)
  tenor_3m         numeric(12,8),
  tenor_6m         numeric(12,8),
  tenor_1y         numeric(12,8),
  source_note      text,
  is_deleted       boolean not null default false,
  created_at       timestamptz not null default now(),
  created_by       uuid,
  updated_at       timestamptz,
  updated_by       uuid
);
create unique index ux_reference_rate on reference_rate (benchmark_type, rate_based_date) where not is_deleted;
create index ix_reference_rate_lookup on reference_rate (benchmark_type, rate_based_date desc);

create table system_configuration (
  id              uuid primary key default gen_random_uuid(),
  config_key      text not null,
  config_value    text not null,
  data_type       text not null check (data_type in ('Decimal','Int','String')),
  category        text not null,
  description     text not null,
  effective_from  date not null,
  reason          text,
  created_at      timestamptz not null default now(),
  created_by      uuid
);
create unique index ux_system_configuration on system_configuration (config_key, effective_from);

create table bank (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  is_active   boolean not null default true,
  is_deleted  boolean not null default false,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  updated_at  timestamptz,
  updated_by  uuid
);

create table lessor (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  is_active   boolean not null default true,
  is_deleted  boolean not null default false,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  updated_at  timestamptz,
  updated_by  uuid
);

-- -----------------------------------------------------------------------------
-- 3. FASILITAS INTERCOMPANY
-- -----------------------------------------------------------------------------
create table loan_facility (
  id                      uuid primary key default gen_random_uuid(),
  agreement_number        text not null,
  related_party_id        uuid not null references related_party(id),
  facility_type           text not null check (facility_type in ('REVOLVING','TERM_LOAN')),
  currency_code           text not null check (currency_code in ('USD','IDR')),
  plafond_amount          numeric(23,4) not null check (plafond_amount > 0),
  initial_plafond_amount  numeric(23,4) not null,
  start_date              date not null,
  end_date                date not null,
  initial_end_date        date not null,
  benchmark_type          text not null check (benchmark_type in ('TERM_SOFR','INDONIA','LIBOR')),
  margin_rate             numeric(12,8) not null,
  initial_margin_rate     numeric(12,8) not null,
  interest_period_months  int not null default 3,
  day_count_basis         text not null default 'ACT/360',
  status                  text not null default 'DRAFT'
                            check (status in ('DRAFT','ACTIVE','EXPIRED','CLOSED','CANCELLED')),
  current_amendment_no    int not null default 0,
  notes                   text,
  is_deleted              boolean not null default false,
  created_at              timestamptz not null default now(),
  created_by              uuid,
  updated_at              timestamptz,
  updated_by              uuid,
  constraint ck_facility_period check (end_date > start_date)
);
create unique index ux_facility_agreement on loan_facility (agreement_number) where not is_deleted;

-- Gate Borrowing / BoC Approval: BUKAN workflow — checklist + lampiran + log
create table facility_approval (
  id             uuid primary key default gen_random_uuid(),
  facility_id    uuid not null references loan_facility(id),
  amendment_id   uuid,
  gate_type      text not null check (gate_type in ('BORROWING','BOC')),
  is_fulfilled   boolean not null default false,
  policy_ack     boolean not null default false,  -- dialog AD PAMA sudah diakui
  notes          text,
  fulfilled_by   uuid,
  fulfilled_at   timestamptz,
  created_at     timestamptz not null default now()
);
create unique index ux_facility_gate on facility_approval (facility_id, gate_type, coalesce(amendment_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table facility_amendment (
  id                    uuid primary key default gen_random_uuid(),
  facility_id           uuid not null references loan_facility(id),
  amendment_no          int not null check (amendment_no > 0),
  amendment_type        text not null check (amendment_type in ('TENOR','AMOUNT','MARGIN_RATE','BENCHMARK','OTHER')),
  amendment_date        date not null,
  effective_from        date not null,
  old_plafond_amount    numeric(23,4),
  new_plafond_amount    numeric(23,4),
  old_end_date          date,
  new_end_date          date,
  old_margin_rate       numeric(12,8),
  new_margin_rate       numeric(12,8),
  old_benchmark_type    text,
  new_benchmark_type    text,
  narrative             text,
  created_at            timestamptz not null default now(),
  created_by            uuid,
  unique (facility_id, amendment_no)
);

create table attachment (
  id            uuid primary key default gen_random_uuid(),
  entity_type   text not null,       -- FACILITY | FACILITY_APPROVAL | AMENDMENT | TRANSACTION | BANK_LOAN | LEASING
  entity_id     uuid not null,
  category      text not null,       -- AGREEMENT | BORROWING_APPROVAL | BOC_APPROVAL | AMENDMENT | SUPPORTING
  file_name     text not null,
  file_size     bigint not null default 0,
  mime_type     text,
  storage_path  text,                -- NULL = berkas contoh hasil seeder (tanpa isi)
  is_locked     boolean not null default false,
  is_deleted    boolean not null default false,
  uploaded_at   timestamptz not null default now(),
  uploaded_by   uuid
);
create index ix_attachment_entity on attachment (entity_type, entity_id);

-- Intercompany di luar PAMA (mis. TTA–ABB): posisi saja (OI-17 menunggu)
create table external_facility (
  id                uuid primary key default gen_random_uuid(),
  lender_name       text not null,
  borrower_name     text not null,
  agreement_number  text not null,
  currency_code     text not null,
  plafond_amount    numeric(23,4) not null,
  outstanding_amount numeric(23,4) not null default 0,
  start_date        date,
  end_date          date,
  margin_rate       numeric(12,8),
  as_of_date        date not null,
  source            text not null default 'UPLOAD' check (source in ('UPLOAD','MANUAL')),
  is_deleted        boolean not null default false,
  created_at        timestamptz not null default now(),
  created_by        uuid,
  updated_at        timestamptz,
  updated_by        uuid
);
create unique index ux_external_facility on external_facility (lender_name, borrower_name, agreement_number) where not is_deleted;

-- -----------------------------------------------------------------------------
-- 4. TRANCHE & TRANSAKSI (kertas kerja)
-- -----------------------------------------------------------------------------
create table loan_tranche (
  id                  uuid primary key default gen_random_uuid(),
  facility_id         uuid not null references loan_facility(id),
  tranche_no          int not null,
  drawdown_amount     numeric(23,4) not null check (drawdown_amount > 0),
  disbursement_date   date not null,
  benchmark_type      text not null,           -- snapshot
  margin_rate         numeric(12,8) not null,  -- snapshot (AM-8)
  amendment_no        int not null default 0,
  drawdown_transaction_id uuid,
  created_at          timestamptz not null default now(),
  unique (facility_id, tranche_no)
);

create table loan_transaction (
  id                        uuid primary key default gen_random_uuid(),
  facility_id               uuid not null references loan_facility(id),
  tranche_id                uuid references loan_tranche(id),
  line_no                   int not null,
  txn_type                  text not null check (txn_type in ('DRAWDOWN','SETTLEMENT','INTEREST','ROLLOVER','REVERSAL')),
  is_period_row             boolean not null default false, -- baris periode bunga (basis = outstanding awal periode − pelunasan tengah periode)
  notice_date               date,
  disbursement_date         date not null,
  days                      int not null check (days >= 0),
  due_date                  date not null,
  drawdown_amount           numeric(23,4) not null default 0,
  settlement_principal      numeric(23,4) not null default 0,
  interest_base_amount      numeric(23,4) not null default 0,
  interest_base_mode        text,
  interest_base_formula     text,
  benchmark_type            text,
  rate_tenor                text,
  rate_based_date           date,
  benchmark_rate            numeric(12,8),   -- snapshot
  margin_rate               numeric(12,8),   -- snapshot
  effective_rate            numeric(12,8),
  interest_amount           numeric(23,4) not null default 0,
  wht_amount                numeric(23,4) not null default 0,  -- SELALU negatif (AM-3); baris REVERSAL membaliknya
  total_settlement          numeric(23,4) not null default 0,
  currency_code             text not null,
  source_flag               text not null default 'MANUAL'
                              check (source_flag in ('AUTO_PAMAFIX','AUTO_SAP','AUTO_OTC','MANUAL','MIGRATION','SYSTEM')),
  external_ref              text,
  otc_invoice_number        text,
  manual_reason             text,
  status                    text not null default 'DRAFT'
                              check (status in ('DRAFT','VERIFIED','POSTED','REVERSED')),
  reversal_of_id            uuid references loan_transaction(id),
  preceding_transaction_id  uuid references loan_transaction(id),
  calc_trace                jsonb,
  remarks                   text,
  return_note               text,
  created_at                timestamptz not null default now(),
  created_by                uuid,
  verified_at               timestamptz,
  verified_by               uuid,
  posted_at                 timestamptz,
  posted_by                 uuid,
  reversed_at               timestamptz,
  reversed_by               uuid,
  reversal_reason           text,
  is_deleted                boolean not null default false,
  updated_at                timestamptz,
  updated_by                uuid,
  constraint ck_due_after_disb check (due_date >= disbursement_date),
  constraint ck_wht_negative check (wht_amount <= 0 or txn_type = 'REVERSAL')
);
create unique index ux_txn_line on loan_transaction (facility_id, line_no) where not is_deleted;
create unique index ux_txn_external_ref on loan_transaction (external_ref) where external_ref is not null and not is_deleted; -- AM-13
create index ix_txn_facility_due on loan_transaction (facility_id, due_date);
create index ix_txn_tranche on loan_transaction (tranche_id);

-- Alokasi pokok pelunasan ke tranche (satu pembayaran bisa melunasi >1 tranche — AM-12)
create table transaction_allocation (
  id                uuid primary key default gen_random_uuid(),
  transaction_id    uuid not null references loan_transaction(id),
  tranche_id        uuid not null references loan_tranche(id),
  principal_amount  numeric(23,4) not null check (principal_amount > 0)
);
create index ix_alloc_tranche on transaction_allocation (tranche_id);

-- Log approval generik (transaksi, tagihan bunga, gate fasilitas)
create table approval_log (
  id            uuid primary key default gen_random_uuid(),
  entity_type   text not null,
  entity_id     uuid not null,
  action        text not null,
  from_status   text,
  to_status     text,
  actor_id      uuid,
  actor_name    text,
  actor_role    text,
  notes         text,
  created_at    timestamptz not null default now()
);
create index ix_approval_log_entity on approval_log (entity_type, entity_id, created_at);

-- -----------------------------------------------------------------------------
-- 5. MONITORING — tagihan bunga & pengingat
-- -----------------------------------------------------------------------------
create table invoice_interest_queue (
  id                  uuid primary key default gen_random_uuid(),
  facility_id         uuid not null references loan_facility(id),
  transaction_id      uuid not null references loan_transaction(id),
  period_start        date not null,
  period_end          date not null,
  gross_amount        numeric(23,4) not null,
  wht_amount          numeric(23,4) not null,
  net_amount          numeric(23,4) not null,
  currency_code       text not null,
  status              text not null default 'PENDING_APPROVAL'
                        check (status in ('PENDING_APPROVAL','APPROVED','SUBMITTED','POSTED','REJECTED','FAILED')),
  otc_invoice_number  text,
  reject_reason       text,
  failure_reason      text,
  approved_by         uuid,
  approved_at         timestamptz,
  submitted_at        timestamptz,
  is_deleted          boolean not null default false,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz,
  updated_by          uuid
);
create unique index ux_invoice_queue_txn on invoice_interest_queue (transaction_id) where not is_deleted and status <> 'REJECTED';

create table reminder_rule (
  code           text primary key,          -- R1..R8
  name           text not null,
  description    text not null,
  lead_days_min  int not null,
  lead_days_max  int,
  notify_pama    boolean not null default true,
  notify_party   boolean not null default false,
  is_active      boolean not null default true,
  source_status  text not null,             -- TERKONFIRMASI | ASUMSI
  updated_at     timestamptz,
  updated_by     uuid
);

create table reminder_log (
  id            uuid primary key default gen_random_uuid(),
  rule_code     text not null references reminder_rule(code),
  dedupe_key    text not null unique,
  facility_id   uuid references loan_facility(id),
  entity_type   text not null,
  entity_id     uuid,
  subject       text not null,
  body          text not null,
  recipients    text[] not null,
  status        text not null check (status in ('SENT','FAILED','QUEUED')),
  attempt       int not null default 1,
  error         text,
  sent_at       timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 6. BANK LOAN & LEASING (requirement belum final — ASUMSI)
-- -----------------------------------------------------------------------------
create table bank_loan (
  id                uuid primary key default gen_random_uuid(),
  bank_id           uuid not null references bank(id),
  agreement_number  text not null,
  currency_code     text not null,
  limit_amount      numeric(23,4) not null check (limit_amount > 0),
  interest_type     text not null check (interest_type in ('FIXED','FLOATING')),
  rate_description  text,
  start_date        date not null,
  end_date          date not null,
  boc_fulfilled     boolean not null default false,
  status            text not null default 'ACTIVE' check (status in ('DRAFT','ACTIVE','PAID_OFF','CANCELLED')),
  notes             text,
  is_deleted        boolean not null default false,
  created_at        timestamptz not null default now(),
  created_by        uuid,
  updated_at        timestamptz,
  updated_by        uuid
);
create unique index ux_bank_loan on bank_loan (agreement_number) where not is_deleted;

create table bank_repayment_schedule (
  id              uuid primary key default gen_random_uuid(),
  bank_loan_id    uuid not null references bank_loan(id),
  installment_no  int not null,
  due_date        date not null,
  principal       numeric(23,4) not null default 0,
  interest        numeric(23,4) not null default 0,
  paid_date       date,
  paid_principal  numeric(23,4),
  paid_interest   numeric(23,4),
  payment_ref     text,
  unique (bank_loan_id, installment_no)
);

create table leasing_contract (
  id                   uuid primary key default gen_random_uuid(),
  lessor_id            uuid not null references lessor(id),
  contract_number      text not null,
  asset_description    text not null,
  asset_serial         text,
  fixed_asset_number   text,
  currency_code        text not null,
  acquisition_value    numeric(23,4) not null,
  down_payment         numeric(23,4) not null default 0,
  financed_amount      numeric(23,4) not null,
  tenor_months         int not null,
  interest_rate        numeric(12,8) not null,
  start_date           date not null,
  status               text not null default 'ACTIVE' check (status in ('DRAFT','ACTIVE','PAID_OFF','CANCELLED')),
  is_deleted           boolean not null default false,
  created_at           timestamptz not null default now(),
  created_by           uuid,
  updated_at           timestamptz,
  updated_by           uuid
);
create unique index ux_leasing_contract on leasing_contract (contract_number) where not is_deleted;

create table leasing_installment (
  id                   uuid primary key default gen_random_uuid(),
  leasing_contract_id  uuid not null references leasing_contract(id),
  installment_no       int not null,
  due_date             date not null,
  principal            numeric(23,4) not null default 0,
  interest             numeric(23,4) not null default 0,
  paid_date            date,
  paid_amount          numeric(23,4),
  payment_ref          text,
  unique (leasing_contract_id, installment_no)
);

-- -----------------------------------------------------------------------------
-- 7. SIMULASI SISTEM SUMBER INTEGRASI
-- -----------------------------------------------------------------------------
-- PamaFix PTP — NOI (Non Order Invoice) drawdown dari related party
create table ext_pamafix_noi (
  noi_number        text primary key,
  sap_party_number  text not null,
  agreement_number  text not null,
  amount            numeric(23,4) not null,
  currency_code     text not null,
  notice_date       date not null,
  disbursement_date date not null,
  status            text not null check (status in ('DRAFT','VERIFIED_WAITING_PAYMENT','PAID','CANCELLED')),
  updated_at        timestamptz not null default now()
);

-- SAP FI/GL — clearing document pelunasan
create table ext_sap_clearing (
  clearing_number   text primary key,
  sap_party_number  text not null,
  agreement_number  text not null,
  amount            numeric(23,4) not null,
  currency_code     text not null,
  document_date     date not null,
  updated_at        timestamptz not null default now()
);

-- PamaFix OTC — invoice bunga (dua arah)
create table ext_otc_invoice (
  invoice_number    text primary key,
  queue_id          uuid,
  sap_party_number  text not null,
  amount            numeric(23,4) not null,
  currency_code     text not null,
  status            text not null check (status in ('SUBMITTED','POSTED','CANCELLED')),
  submitted_at      timestamptz not null default now(),
  posted_at         timestamptz
);

-- -----------------------------------------------------------------------------
-- 8. ADMINISTRASI
-- -----------------------------------------------------------------------------
create table audit_log (
  id           bigint generated always as identity primary key,
  entity_type  text not null,
  entity_id    text not null,
  action       text not null,
  actor_id     uuid,
  actor_name   text,
  changes      jsonb,
  created_at   timestamptz not null default now()
);
create index ix_audit_entity on audit_log (entity_type, entity_id, created_at desc);
create index ix_audit_created on audit_log (created_at desc);

create table integration_log (
  id            bigint generated always as identity primary key,
  system        text not null,     -- PAMAFIX_PTP | PAMAFIX_OTC | PAMAFIX_AUTH | SAP_BP | SAP_FI | SAP_TCURR | SMTP
  endpoint      text not null,
  direction     text not null check (direction in ('IN','OUT')),
  status_code   int,
  success       boolean not null,
  duration_ms   int,
  records       int,
  request       jsonb,
  response      jsonb,
  error         text,
  triggered_by  uuid,
  created_at    timestamptz not null default now()
);
create index ix_integration_created on integration_log (created_at desc);

create table job_definition (
  job_name     text primary key,
  cron         text not null,
  description  text not null,
  module       text not null,
  is_active    boolean not null default true
);

create table job_run (
  id            bigint generated always as identity primary key,
  job_name      text not null references job_definition(job_name),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  status        text not null check (status in ('RUNNING','SUCCESS','FAILED')),
  message       text,
  triggered_by  uuid
);
create index ix_job_run on job_run (job_name, started_at desc);

-- =============================================================================
-- 9. VIEW POSISI (AM-4: dihitung, bukan disimpan)
-- =============================================================================
create view v_tranche_position with (security_invoker = true) as
with settled as (
  select a.tranche_id, sum(a.principal_amount) as settled_principal
  from transaction_allocation a
  join loan_transaction x on x.id = a.transaction_id
  where x.status = 'POSTED' and not x.is_deleted
  group by a.tranche_id
),
last_period as (
  select distinct on (x.tranche_id)
         x.tranche_id, x.id as transaction_id, x.disbursement_date as period_start,
         x.due_date as period_end, x.status as period_status
  from loan_transaction x
  where x.is_period_row and not x.is_deleted and x.status <> 'REVERSED' and x.tranche_id is not null
  order by x.tranche_id, x.due_date desc, x.line_no desc
)
select t.id, t.facility_id, t.tranche_no, t.drawdown_amount, t.disbursement_date,
       t.benchmark_type, t.margin_rate, t.amendment_no,
       coalesce(s.settled_principal, 0)                          as settled_principal,
       t.drawdown_amount - coalesce(s.settled_principal, 0)      as outstanding_principal,
       case when t.drawdown_amount - coalesce(s.settled_principal, 0) <= 0
            then 'CLOSED' else 'OPEN' end                        as status,
       lp.transaction_id as last_period_transaction_id,
       lp.period_start   as last_period_start,
       lp.period_end     as last_period_end,
       lp.period_status  as last_period_status
from loan_tranche t
left join settled s      on s.tranche_id = t.id
left join last_period lp on lp.tranche_id = t.id
where not exists (select 1 from loan_transaction d
                  where d.id = t.drawdown_transaction_id and d.status = 'REVERSED');

create view v_facility_position with (security_invoker = true) as
with tp as (
  select facility_id,
         sum(outstanding_principal)                             as outstanding,
         sum(drawdown_amount)                                   as total_drawn,
         count(*) filter (where status = 'OPEN')                as open_tranches,
         min(last_period_end) filter (where status = 'OPEN')    as next_due_date
  from v_tranche_position group by facility_id
)
select f.*,
       rp.party_name, rp.short_name, rp.sap_party_number, rp.party_type, rp.segment,
       coalesce(tp.outstanding, 0)  as outstanding_amount,
       coalesce(tp.total_drawn, 0)  as total_drawn_amount,
       case when f.facility_type = 'REVOLVING'
            then f.plafond_amount - coalesce(tp.outstanding, 0)
            else f.plafond_amount - coalesce(tp.total_drawn, 0) end as undrawn_amount,
       case when f.plafond_amount > 0
            then round(coalesce(tp.outstanding, 0) / f.plafond_amount * 100, 4) else 0 end as utilization_pct,
       coalesce(tp.open_tranches, 0) as open_tranches,
       tp.next_due_date,
       (f.end_date - current_date)   as days_to_expiry
from loan_facility f
join related_party rp on rp.id = f.related_party_id
left join tp on tp.facility_id = f.id
where not f.is_deleted;

-- =============================================================================
-- 10. AUDIT TRAIL OTOMATIS (AM-9: lewat trigger, bukan kode manual)
-- =============================================================================
create or replace function fn_audit() returns trigger language plpgsql as $$
declare
  v_old jsonb; v_new jsonb; v_changes jsonb := '{}'::jsonb; v_actor uuid; k text;
begin
  if tg_op = 'DELETE' then
    v_old := to_jsonb(old);
    insert into audit_log(entity_type, entity_id, action, changes)
    values (tg_table_name, v_old->>'id', 'DELETE', v_old);
    return old;
  end if;
  v_new := to_jsonb(new);
  if tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
    for k in select jsonb_object_keys(v_new) loop
      if k in ('updated_at','updated_by') then continue; end if;
      if (v_old->k) is distinct from (v_new->k) then
        v_changes := v_changes || jsonb_build_object(k, jsonb_build_object('old', v_old->k, 'new', v_new->k));
      end if;
    end loop;
    if v_changes = '{}'::jsonb then return new; end if;
  else
    v_changes := v_new;
  end if;
  begin
    v_actor := coalesce((v_new->>'updated_by')::uuid, (v_new->>'posted_by')::uuid,
                        (v_new->>'created_by')::uuid, (v_new->>'uploaded_by')::uuid);
  exception when others then v_actor := null; end;
  insert into audit_log(entity_type, entity_id, action, actor_id, actor_name, changes)
  values (tg_table_name, v_new->>'id', tg_op, v_actor,
          (select full_name from app_user where id = v_actor), v_changes);
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['related_party','reference_rate','system_configuration','bank','lessor',
                           'loan_facility','facility_approval','facility_amendment','attachment',
                           'external_facility','loan_transaction','invoice_interest_queue',
                           'reminder_rule','bank_loan','bank_repayment_schedule',
                           'leasing_contract','leasing_installment'] loop
    execute format('create trigger trg_audit_%1$s after insert or update or delete on %1$s
                    for each row execute function fn_audit()', t);
  end loop;
end $$;

-- =============================================================================
-- 11. OPERASI ATOMIK (dipanggil server setelah cek permission)
-- =============================================================================

-- Posting transaksi: VERIFIED -> POSTED. Membuka tranche untuk drawdown.
create or replace function fn_post_transaction(p_txn uuid, p_actor uuid, p_role text, p_notes text default null)
returns jsonb language plpgsql as $$
declare
  x loan_transaction; f loan_facility; v_tranche uuid; v_no int; v_actor app_user;
begin
  select * into x from loan_transaction where id = p_txn and not is_deleted for update;
  if not found then raise exception 'Transaksi tidak ditemukan.'; end if;
  if x.status <> 'VERIFIED' then
    raise exception 'Hanya transaksi berstatus VERIFIED yang dapat diposting (status saat ini: %).', x.status;
  end if;
  if x.created_by = p_actor or x.verified_by = p_actor then
    raise exception 'Transaksi ini Anda input/verifikasi sendiri. Posting harus dilakukan orang lain (pemisahan tugas).';
  end if;
  select * into v_actor from app_user where id = p_actor;
  select * into f from loan_facility where id = x.facility_id;

  if x.txn_type = 'DRAWDOWN' and x.tranche_id is null then
    select coalesce(max(tranche_no), 0) + 1 into v_no from loan_tranche where facility_id = x.facility_id;
    insert into loan_tranche(facility_id, tranche_no, drawdown_amount, disbursement_date,
                             benchmark_type, margin_rate, amendment_no, drawdown_transaction_id)
    values (x.facility_id, v_no, x.drawdown_amount, x.disbursement_date,
            coalesce(x.benchmark_type, f.benchmark_type), coalesce(x.margin_rate, f.margin_rate),
            f.current_amendment_no, p_txn)
    returning id into v_tranche;
    update loan_transaction set tranche_id = v_tranche where id = p_txn;
    if x.settlement_principal > 0 then
      insert into transaction_allocation(transaction_id, tranche_id, principal_amount)
      values (p_txn, v_tranche, x.settlement_principal);
    end if;
  end if;

  update loan_transaction
     set status = 'POSTED', posted_at = now(), posted_by = p_actor, updated_at = now(), updated_by = p_actor
   where id = p_txn;

  insert into approval_log(entity_type, entity_id, action, from_status, to_status,
                           actor_id, actor_name, actor_role, notes)
  values ('TRANSACTION', p_txn, 'POST', 'VERIFIED', 'POSTED', p_actor, v_actor.full_name, p_role, p_notes);

  return jsonb_build_object('ok', true, 'tranche_id', coalesce(v_tranche, x.tranche_id));
end $$;

-- Reversal: baris pembalik, asli -> REVERSED. Tidak ada edit (AM-6/AM-7).
create or replace function fn_reverse_transaction(p_txn uuid, p_actor uuid, p_role text, p_reason text)
returns jsonb language plpgsql as $$
declare
  x loan_transaction; v_new uuid; v_line int; v_actor app_user; v_has_children int;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'Alasan reversal wajib diisi.'; end if;
  select * into x from loan_transaction where id = p_txn and not is_deleted for update;
  if not found then raise exception 'Transaksi tidak ditemukan.'; end if;
  if x.status <> 'POSTED' then raise exception 'Hanya transaksi POSTED yang dapat di-reversal.'; end if;
  if x.txn_type = 'REVERSAL' then raise exception 'Baris pembalik tidak dapat di-reversal.'; end if;
  if x.txn_type = 'DRAWDOWN' and x.tranche_id is not null then
    select count(*) into v_has_children
      from transaction_allocation a join loan_transaction y on y.id = a.transaction_id
     where a.tranche_id = x.tranche_id and y.id <> x.id and y.status = 'POSTED' and not y.is_deleted;
    if v_has_children > 0 then
      raise exception 'Tranche #% sudah memiliki pelunasan terposting. Reversal pelunasannya lebih dulu.',
        (select tranche_no from loan_tranche where id = x.tranche_id);
    end if;
  end if;
  select * into v_actor from app_user where id = p_actor;
  select coalesce(max(line_no), 0) + 1 into v_line from loan_transaction where facility_id = x.facility_id and not is_deleted;

  insert into loan_transaction(facility_id, tranche_id, line_no, txn_type, is_period_row, notice_date,
      disbursement_date, days, due_date, drawdown_amount, settlement_principal, interest_base_amount,
      interest_base_mode, benchmark_type, rate_tenor, rate_based_date, benchmark_rate, margin_rate,
      effective_rate, interest_amount, wht_amount, total_settlement, currency_code, source_flag,
      status, reversal_of_id, remarks, created_by, posted_at, posted_by)
  values (x.facility_id, x.tranche_id, v_line, 'REVERSAL', false, current_date,
      x.disbursement_date, x.days, x.due_date, -x.drawdown_amount, -x.settlement_principal, x.interest_base_amount,
      x.interest_base_mode, x.benchmark_type, x.rate_tenor, x.rate_based_date, x.benchmark_rate, x.margin_rate,
      x.effective_rate, -x.interest_amount, -x.wht_amount, -x.total_settlement, x.currency_code, 'SYSTEM',
      'POSTED', x.id, 'Pembalik baris ' || x.line_no || ': ' || p_reason, p_actor, now(), p_actor)
  returning id into v_new;

  update loan_transaction
     set status = 'REVERSED', reversed_at = now(), reversed_by = p_actor, reversal_reason = p_reason,
         updated_at = now(), updated_by = p_actor
   where id = p_txn;

  insert into approval_log(entity_type, entity_id, action, from_status, to_status,
                           actor_id, actor_name, actor_role, notes)
  values ('TRANSACTION', p_txn, 'REVERSE', 'POSTED', 'REVERSED', p_actor, v_actor.full_name, p_role, p_reason);

  return jsonb_build_object('ok', true, 'reversal_id', v_new);
end $$;

-- =============================================================================
-- 12. RLS — aktif tanpa policy: hanya service role (server) yang dapat mengakses
-- =============================================================================
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Fungsi SQL secara default dapat dieksekusi PUBLIC — termasuk lewat RPC Supabase.
-- Cabut agar klien tidak bisa memanggil posting/reversal dengan ID aktor palsu.
revoke execute on function fn_post_transaction(uuid, uuid, text, text) from public;
revoke execute on function fn_reverse_transaction(uuid, uuid, text, text) from public;
revoke execute on function fn_audit() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon, authenticated';
    execute 'revoke execute on function fn_post_transaction(uuid, uuid, text, text) from anon, authenticated';
    execute 'revoke execute on function fn_reverse_transaction(uuid, uuid, text, text) from anon, authenticated';
    execute 'revoke execute on function fn_audit() from anon, authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function fn_post_transaction(uuid, uuid, text, text) to service_role';
    execute 'grant execute on function fn_reverse_transaction(uuid, uuid, text, text) to service_role';
  end if;
end $$;

-- =============================================================================
-- Bank Loan Non-Cash (Bank Garansi, LC) — OQ-27, docs/transcribe2.md 25 Sep 2026
-- =============================================================================
-- Berbeda dari `bank_loan` (cash loan, PAMA sebagai peminjam dana tunai — §12 PRD):
-- instrumen non-cash TIDAK mencairkan dana, TIDAK ada approval (BoC/Borrowing), dan
-- TIDAK menghitung bunga. Murni monitoring: nilai jaminan + tanggal jatuh tempo.
--
-- > "Kalau ini kan bank loan terkait cash loan... tapi kita mau ada monitoring
-- >  untuk non-cash loan-nya. Jadi kayak misalnya kita ngasih bank garansi ke
-- >  customer, fasilitas bank garansi, fasilitas LC kayak gitu... lebih ke arah
-- >  monitoring aja."
-- > "Berarti enggak ada approval sama sekali ya sampai ininya?" — "Enggak ada.
-- >  Lebih ke arah monitoring, kita working paper, mencatat gitu aja."
--
-- Field & requirement ini masih ASUMSI AWAL — lihat OQ-27 di docs/OPEN-QUESTIONS.md.
-- Menunggu DP-15 (contoh dokumen bank garansi/LC dari Treasury) untuk finalisasi.

create table bank_noncash_facility (
  id                uuid primary key default gen_random_uuid(),
  bank_id           uuid not null references bank(id),
  instrument_type   text not null check (instrument_type in ('BANK_GARANSI', 'LC')),
  instrument_number text not null,
  beneficiary_name  text not null,          -- customer / pihak ketiga penerima jaminan
  guarantee_amount  numeric(23,4) not null check (guarantee_amount > 0),
  currency_code     text not null,
  issue_date        date not null,
  expiry_date       date not null check (expiry_date > issue_date),
  status            text not null default 'ACTIVE' check (status in ('ACTIVE', 'RELEASED', 'EXPIRED', 'CANCELLED')),
  released_date     date,
  released_reason   text,
  notes             text,
  is_deleted        boolean not null default false,
  created_at        timestamptz not null default now(),
  created_by        uuid,
  updated_at        timestamptz,
  updated_by        uuid
);
create unique index ux_bank_noncash_facility on bank_noncash_facility (instrument_number) where not is_deleted;
create index ix_bank_noncash_facility_expiry on bank_noncash_facility (expiry_date) where not is_deleted and status = 'ACTIVE';

-- Audit trail — pola sama seperti seluruh tabel lain (fn_audit sudah didefinisikan di 0001)
create trigger trg_audit_bank_noncash_facility after insert or update or delete on bank_noncash_facility
  for each row execute function fn_audit();

-- RLS aktif tanpa policy — konsisten dengan seluruh tabel lain (AM-16, akses hanya lewat server/service role)
alter table bank_noncash_facility enable row level security;

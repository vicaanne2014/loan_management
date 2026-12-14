# LMS PamaFix Funding — Loan Management System

Aplikasi pencatatan **intercompany loan, bank loan, dan leasing** PT Pamapersada Nusantara — modul *Funding* di dalam PamaFix.
Dibangun dengan **Next.js 16 + Supabase**, tampilan mengikuti PamaFix (login → PAMA Featured Apps → Select Role → aplikasi).

> LMS adalah **kertas kerja (working paper)**, bukan sistem persetujuan. Persetujuan Borrowing/BoC sudah selesai di luar sistem;
> LMS mencatat buktinya, menghitung bunga & WHT per tranche, dan menagihkan bunga lewat PamaFix OTC.

---

## Menjalankan

### 1. Siapkan Supabase

1. Buat project di [supabase.com](https://supabase.com).
2. Buka **SQL Editor**, jalankan berurutan:
   - `supabase/migrations/20260924000001_schema.sql` — tabel, view posisi, trigger audit, fungsi posting/reversal, RLS
   - `supabase/migrations/20260924000002_storage.sql` — bucket privat `documents` untuk lampiran
   - `supabase/migrations/20260925000001_noncash_bank_loan.sql` — tabel Bank Loan Non-Cash (bank garansi/LC, OQ-27)
   - `supabase/migrations/20261201000001_bank_cash_loan.sql` — Bank Loan Tunai: fasilitas, transaksi (append-only), tutup bulan commitment fee
   - `supabase/migrations/20261201000002_bank_cash_interest_payment.sql` — pembayaran bunga periode rollover dan pembalik
   - `supabase/migrations/20261202000001_bank_cash_amendment.sql` — amandemen fasilitas bank cash (plafon, tanggal akhir, margin; append-only)
   - `supabase/migrations/20261203000001_subsidiary_loan_summary.sql` — Rekap Antar Anak Perusahaan (kunci pemberi + penerima + mata uang; tanpa hapus)
   - `supabase/migrations/20261204000001_bank_noncash_agreement.sql` — Fasilitas Non-Cash (SKBDN/LC, bank garansi, Fx Line; aktif bila centang Borrowing dan BOC lengkap; tanpa hapus)
   - `supabase/migrations/20261205000001_draft_edit_discard.sql` — draf bank cash dan non-cash bisa diubah atau dibuang; bank cash yang sudah dikonfirmasi terkunci di database
   - `supabase/migrations/20261215000001_checklist_fixes.sql` — master agreement leasing, pemakaian non-cash, histori rekap antar anak, nomor jurnal SAP, alamat dan PIC vendor leasing
   - `supabase/seed.sql` — user demo, master, rate historis, kertas kerja 234004, data demo lain (termasuk dua fasilitas bank cash)

   Urutan menjalankan di SQL Editor: semua migrasi menurut nomor file, lalu `seed.sql`. Setelah `reset-public-schema.sql` jalankan juga `fix-grants.sql`. `diagnose-app-user.sql` hanya untuk diagnosa login; query 6 harus menjawab `true, 1, 8, true` (tabel bank cash ada, kolom `period_start` ada, 8 trigger bank cash, tabel amandemen ada) dan query 7 menunjukkan bank cash event, tutup bulan, dan amandemen hanya `INSERT, SELECT`, sedangkan rekap antar anak dan fasilitas non-cash `INSERT, SELECT, UPDATE`.

   Atau dengan Supabase CLI: `supabase link --project-ref <ref>` lalu `supabase db reset --linked` (menjalankan migrasi + seed).

### 2. Isi variabel lingkungan

```bash
cp .env.example .env.local
# isi NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
# opsional: LMS_TODAY=2026-09-24 agar "hari ini" sama dengan tanggal acuan seed
```

### 3. Jalankan

```bash
npm install
npm run dev        # http://localhost:3000
```

---

## Akun demo

Seluruh akun meniru user hasil sinkronisasi PamaFix. Password semua akun: **`Pama@2026!`**

| Nama | Email | Role | Untuk mencoba |
|---|---|---|---|
| Rina Kartikasari | rina.admin@pama-demo.id | Treasury Admin | Buat fasilitas, catat drawdown/settlement, verifikasi, sync NOI/SAP |
| Budi Santoso | budi.admin@pama-demo.id | Treasury Admin | Draft SPR (gate BoC belum), transaksi SJR |
| Hendra Wijaya | hendra.manager@pama-demo.id | Treasury Manager | Posting (Approve), Revise, Reversal, tutup fasilitas, ubah parameter |
| Dewi Lestari | dewi.lead@pama-demo.id | Treasury Admin **+** Manager | Modal *Select Role* & pemisahan tugas per record |
| Sari Puspitasari | sari.invoice@pama-demo.id | PIC Invoice | Approve / Revise / Reject tagihan bunga, kirim ke OTC |
| Andi Pratama | andi.auditor@pama-demo.id | Auditor | Baca semua, laporan, jejak audit |
| Admin Sistem LMS | admin.lms@pama-demo.id | System Admin **+** Auditor | Sync user PamaFix |

**Skenario cepat (±10 menit):**
1. Login **Rina** → Fasilitas → *Sync NOI PamaFix* → 2 drawdown masuk sebagai **DRAFT** → buka → **Verifikasi**.
2. Login **Hendra** → Monitoring → Jatuh Tempo → tab *Menunggu posting* → buka → **Approve**. Tranche baru terbentuk, posisi berubah.
3. Login **Dewi** sebagai Manager → coba posting transaksi yang ia verifikasi sendiri → **ditolak** (pemisahan tugas).
4. Login **Sari** → Antrean Tagihan Bunga → tagihan TTA → **Approve** → **Kirim ke PamaFix OTC** → *Sync status OTC*.
5. Fasilitas 234004 → tab *Tranche* → tranche #6 overdue → **Rollover** (tanpa penalti).

---

## Menu & role

| Menu | Isi | Approval |
|---|---|---|
| Dashboard | 9 widget, **disaring per role** | — |
| Master Data | Related Party (milik SAP: **tanpa Tambah/Hapus**), Reference Rate (NULL ≠ 0), Konfigurasi (berlaku prospektif) | — |
| Intercompany Loan | Ringkasan, Fasilitas (wizard gate Borrowing → BoC → Detail), Kertas Kerja, Tranche, Amandemen, Di luar PAMA | **Posting transaksi** — Treasury Manager |
| Bank Loan (Cash) / Leasing | Agreement/kontrak + jadwal + realisasi (**ASUMSI** — requirement belum final) | — |
| Bank Loan Non-Cash *(baru)* | Bank garansi & LC — **murni monitoring**: nilai jaminan + jatuh tempo, tanpa pencairan dana (**ASUMSI**, lihat OQ-27) | **Tidak ada** |
| Monitoring | Jatuh tempo & overdue (termasuk instrumen non-cash), **Antrean Tagihan Bunga**, Log Pengingat R1–R8 | **Tagihan bunga** — PIC Invoice |
| Laporan | 14 laporan berkolom tetap (RPT-11 Penalty dicoret, **RPT-15 Bank Loan Non-Cash baru**) — Excel & PDF | — |
| Administrasi | User & Role (**baca-saja**, sync PamaFix), Jejak Audit | — |

Hanya ada **dua titik approval**. Gate Borrowing/BoC pada fasilitas adalah *gerbang kelengkapan* (ceklis + lampiran + log), bukan workflow.

---

## Arsitektur singkat

```
Browser ──► Next.js (App Router, server components & server actions)
               │  proxy.ts        : segarkan sesi Supabase, arahkan ke /login
               │  lib/session.ts  : user + role aktif (cookie) + permission
               │  lib/calc/       : mesin kalkulasi murni (decimal.js)
               │  lib/jobs.ts     : sinkronisasi & job (simulasi integrasi)
               ▼
         Supabase ── Auth (login)          ── Postgres (RLS aktif TANPA policy)
                                              ── Storage (bucket privat)
```

- **Otorisasi di server (AM-16).** RLS aktif tanpa policy: klien browser tidak bisa membaca tabel. Semua akses lewat server
  (service role) **setelah** permission role aktif diperiksa. Menyembunyikan tombol hanyalah UX.
- **Uang presisi.** `DECIMAL(23,4)` / `DECIMAL(12,8)` di basis data, dibaca sebagai teks (`::text`), dihitung dengan `decimal.js`.
- **Posisi dihitung, bukan disimpan (AM-4).** `v_tranche_position` & `v_facility_position`.
- **Buku besar immutable.** Transaksi POSTED tidak diubah; koreksi lewat `fn_reverse_transaction` (baris pembalik).
- **Audit otomatis (AM-9).** Trigger `fn_audit` pada 17 tabel mencatat nilai sebelum → sesudah.
- **Pemisahan tugas per record (AM-15).** `fn_post_transaction` menolak bila penginput/pemverifikasi = pemosting.

## Mesin kalkulasi

```
Bunga = Basis × (Benchmark + Margin) × Days ÷ 360      Days = INPUT, Due Date = Disbursement + Days
WHT   = −(Bunga × 15%)   (disimpan negatif)             Total = Pokok + Bunga + WHT (penjumlahan)
Basis baris periode = outstanding tranche awal periode − pelunasan tengah periode
Basis pelunasan tengah periode = pokoknya sendiri; pelunasan penutup = sisa tranche
```

**Uji emas:** `npm test` menghitung ulang **31 baris kertas kerja fasilitas 234004** (`scripts/golden-kpp-234004.tsv`) —
selisih maksimum USD 0,000044 (pembulatan 4 desimal). Satu baris ditandai **ANOMALI**: baris Excel 25 memakai basis
3.000.000 yang ditanam di rumus, padahal pokok dilunasi 1.000.000 — nilai tertagih dipertahankan, perlu konfirmasi Treasury.

## Integrasi (disimulasikan)

Sistem sumber disimulasikan tabel `ext_*` yang ikut di-seed. Tombol Sync dan job membaca tabel ini persis seperti API sungguhan,
menulis `integration_log`, dan memasukkan data sebagai **DRAFT**.

| Tabel simulasi | Sistem nyata | Endpoint (belum dikonfirmasi) |
|---|---|---|
| `ext_pamafix_user` | PamaFix Auth | validasi token + `m_user` |
| `ext_sap_business_partner` | SAP BP | `LFA1` / `KNA1` |
| `ext_pamafix_noi` | PamaFix PTP | `GET /noi?status=VERIFIED_WAITING_PAYMENT` |
| `ext_sap_clearing` | SAP FI/GL | `BSAK` / `BKPF` |
| `ext_otc_invoice` | PamaFix OTC | `POST /invoice`, `GET /invoice/{id}/status` |

Untuk produksi, ganti isi fungsi di `src/lib/jobs.ts` dengan panggilan API sungguhan; alur lain tetap.

## Perlu diketahui

- **Data seeder**: rate Term SOFR & LIBOR dan kertas kerja 234004 diambil dari `perhitungan_loan.xlsx` (tidak ikut repo).
  **INDONIA adalah data dummy.** Tanggal akhir fasilitas 234004 tidak ada di kertas kerja — diasumsikan 30 Jun 2027.
- **Email** pengingat disimulasikan (tercatat di log, tidak dikirim).
- **Bank Loan & Leasing** berbasis asumsi — workshop dulu sebelum dipakai.
- **Bank Loan Non-Cash (bank garansi/LC)** — ditambahkan dari demo prototype 25 Sep 2026 (`docs/transcribe2.md`, OQ-27). Field masih asumsi awal, menunggu contoh dokumen dari Treasury (DP-15). Migrasi: `supabase/migrations/20260925000001_noncash_bank_loan.sql`.
- **Logo & foto** dibuat ulang sementara; letakkan aset resmi di `public/brand/` (lihat `src/components/brand.tsx`).
- Warna & font PamaFix dikumpulkan di `src/app/globals.css` (token `--pama-*`).

## Skrip

| Perintah | Fungsi |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm test` | Uji mesin kalkulasi + data emas 31 baris |
| `npm run db:check` | Validasi migrasi + seed + fungsi posting/reversal di PGlite (tanpa Docker) |
| `npm run seed:generate` | Bangun ulang `supabase/seed.sql` dari `../perhitungan_loan.xlsx` |

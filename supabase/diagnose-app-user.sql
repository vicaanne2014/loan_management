-- Diagnosa: kenapa login berhasil di Supabase Auth tapi ditolak dengan pesan
-- "Akun ini belum memiliki akses modul Funding" (app_user tidak ditemukan/tidak aktif).
-- Jalankan seluruh blok ini di SQL Editor dan lihat hasil tiap query.

-- 1. Berapa banyak akun demo yang berhasil dibuat di Supabase Auth?
select count(*) as total_auth_users, array_agg(email order by email) as emails
from auth.users
where email like '%@pama-demo.id';

-- 2. Berapa banyak baris di app_user (tabel milik aplikasi, diisi oleh seed.sql)?
select count(*) as total_app_user from app_user;

-- 3. Detail tiap app_user yang ada
select id, full_name, email, is_active from app_user order by full_name;

-- 4. Auth user yang TIDAK punya pasangan di app_user (ini akar masalahnya)
select u.email, u.id
from auth.users u
left join app_user a on a.id = u.id
where u.email like '%@pama-demo.id' and a.id is null;

-- 5. Apakah tabel-tabel inti lain juga kosong? (indikasi seed.sql berhenti sangat awal)
select
  (select count(*) from related_party) as related_party,
  (select count(*) from bank) as bank,
  (select count(*) from loan_facility) as loan_facility,
  (select count(*) from bank_noncash_facility) as bank_noncash_facility;

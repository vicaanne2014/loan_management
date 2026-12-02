begin;

create or replace function fn_bank_cash_facility_guard() returns trigger language plpgsql as $$
begin
  if old.status <> 'DRAFT' then
    raise exception 'Fasilitas bank cash yang sudah dikonfirmasi atau dibatalkan tidak dapat diubah.';
  end if;
  if new.status not in ('DRAFT','ACTIVE','CANCELLED') then
    raise exception 'Fasilitas DRAFT hanya dapat tetap DRAFT, menjadi ACTIVE, atau dibatalkan.';
  end if;
  if new.is_deleted is distinct from (new.status = 'CANCELLED') then
    raise exception 'Pembatalan draf harus berstatus CANCELLED sekaligus ditandai terhapus.';
  end if;
  return new;
end $$;

create or replace function fn_bank_cash_facility_no_delete() returns trigger language plpgsql as $$
begin
  raise exception 'Fasilitas bank cash tidak dapat dihapus. Draf yang salah dibatalkan, bukan dihapus.';
end $$;

create trigger trg_bank_cash_facility_guard before update on bank_cash_facility
  for each row execute function fn_bank_cash_facility_guard();
create trigger trg_bank_cash_facility_no_delete before delete on bank_cash_facility
  for each row execute function fn_bank_cash_facility_no_delete();
create trigger trg_bank_cash_facility_no_truncate before truncate on bank_cash_facility
  for each statement execute function fn_bank_cash_facility_no_delete();

create or replace function fn_noncash_agreement_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.status not in ('DRAFT','ACTIVE') or new.is_deleted then
      raise exception 'Fasilitas non-cash baru harus berstatus DRAFT atau ACTIVE.';
    end if;
    return new;
  end if;
  if old.status = 'DRAFT' then
    if new.status not in ('DRAFT','ACTIVE','CANCELLED') then
      raise exception 'Fasilitas non-cash DRAFT hanya dapat tetap DRAFT, menjadi ACTIVE, atau dibatalkan.';
    end if;
    if new.is_deleted is distinct from (new.status = 'CANCELLED') then
      raise exception 'Pembatalan draf harus berstatus CANCELLED sekaligus ditandai terhapus.';
    end if;
    return new;
  end if;
  if old.status = 'ACTIVE' and new.status = 'CLOSED'
    and (to_jsonb(new) - 'status' - 'updated_at' - 'updated_by') = (to_jsonb(old) - 'status' - 'updated_at' - 'updated_by') then
    return new;
  end if;
  raise exception 'Fasilitas non-cash yang sudah dikonfirmasi atau ditutup hanya dapat ditutup, tanpa mengubah syaratnya.';
end $$;

revoke execute on function fn_bank_cash_facility_guard() from public;
revoke execute on function fn_bank_cash_facility_no_delete() from public;

commit;

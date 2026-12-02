"use client";

import { Card, cx, inputCls, Label, LinkButton, Notice, SectionTitle } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { useKeptForm } from "@/components/ui/use-kept-form";
import { NONCASH_TYPES, NONCASH_TYPE_LABEL } from "@/lib/noncash-input";
import type { FormState } from "@/lib/action";
import { createNonCashAgreement, updateNonCashDraft } from "./actions";

const num = cx(inputCls, "num text-right");

export function NonCashAgreementForm({ banks, edit }: { banks: { id: string; name: string }[]; edit?: { id: string; seen: string; values: Record<string, string> } }) {
  const { state, pending, onSubmit } = useKeptForm<FormState>(edit ? updateNonCashDraft : createNonCashAgreement, undefined);
  const v: Record<string, string | undefined> = edit?.values ?? {};
  return (
    <form onSubmit={onSubmit} className="max-w-[900px] space-y-5">
      {edit && <><input type="hidden" name="id" value={edit.id} /><input type="hidden" name="seen" value={edit.seen} /></>}
      <Card className="p-6">
        <SectionTitle sub="Fasilitas non-cash dicatat dan dipantau saja: tidak ada transaksi dan tidak ada perhitungan biaya.">Fasilitas</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><Label required>Bank</Label><select name="bank_id" defaultValue={v.bank_id} className={inputCls}><option value="">— pilih —</option>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
          <div><Label required>Jenis</Label><select name="facility_type" defaultValue={v.facility_type} className={inputCls}>{NONCASH_TYPES.map((t) => <option key={t} value={t}>{NONCASH_TYPE_LABEL[t]}</option>)}</select></div>
          <div><Label required>Nomor perjanjian</Label><input name="agreement_number" defaultValue={v.agreement_number} className={inputCls} /></div>
          <div><Label required>Mata uang</Label><select name="currency_code" defaultValue={v.currency_code} className={inputCls}><option>IDR</option><option>USD</option></select></div>
          <div><Label required hint="angka, titik untuk desimal">Plafon</Label><input name="plafond_amount" inputMode="decimal" defaultValue={v.plafond_amount} className={num} /></div>
          <div />
          <div><Label required>Mulai</Label><input type="date" name="start_date" defaultValue={v.start_date} className={inputCls} /></div>
          <div><Label required>Akhir</Label><input type="date" name="end_date" defaultValue={v.end_date} className={inputCls} /></div>
        </div>
      </Card>
      <Card className="p-6">
        <SectionTitle sub="Fasilitas baru menjadi aktif bila kedua persetujuan dicentang. Bila tidak, tersimpan sebagai DRAFT dan bisa dikonfirmasi nanti.">Persetujuan (pencatatan)</SectionTitle>
        <div className="flex flex-wrap gap-6 text-[14px]">
          <label className="flex items-center gap-2"><input type="checkbox" name="borrowing_ok" /> Borrowing Approval sudah dipenuhi</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="boc_ok" /> BOC Approval sudah dipenuhi</label>
        </div>
        <div className="mt-4"><Label>Catatan</Label><textarea name="notes" defaultValue={v.notes} rows={2} className={cx(inputCls, "h-auto py-2")} /></div>
      </Card>
      {state?.error && <Notice tone="red" title="Fasilitas belum disimpan">{state.error}</Notice>}
      <div className="flex justify-end gap-2"><LinkButton href={edit ? `/bank-loans/noncash-agreements/${edit.id}` : "/bank-loans/noncash-agreements"} variant="outline">Batal</LinkButton><SubmitButton pending={pending}>Simpan</SubmitButton></div>
    </form>
  );
}

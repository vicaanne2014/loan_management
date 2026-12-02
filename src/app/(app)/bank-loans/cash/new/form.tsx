"use client";

import { Card, cx, inputCls, Label, LinkButton, Notice, SectionTitle } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { useKeptForm } from "@/components/ui/use-kept-form";
import { createCashFacility, updateCashDraft } from "../actions";

const num = cx(inputCls, "num text-right");

export function CashFacilityForm({ banks, edit }: { banks: { id: string; name: string }[]; edit?: { id: string; seen: string; values: Record<string, string> } }) {
  const { state, pending, onSubmit } = useKeptForm(edit ? updateCashDraft : createCashFacility, undefined);
  const v: Record<string, string | undefined> = edit?.values ?? {};
  return (
    <form onSubmit={onSubmit} className="max-w-[900px] space-y-5">
      {edit && <><input type="hidden" name="id" value={edit.id} /><input type="hidden" name="seen" value={edit.seen} /></>}
      <Card className="p-6">
        <SectionTitle>Perjanjian</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><Label required>Bank</Label><select name="bank_id" defaultValue={v.bank_id} className={inputCls}><option value="">— pilih —</option>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
          <div><Label required>Nomor perjanjian</Label><input name="agreement_number" defaultValue={v.agreement_number} className={inputCls} /></div>
          <div><Label required>Mata uang</Label><select name="currency_code" defaultValue={v.currency_code} className={inputCls}><option>IDR</option><option>USD</option></select></div>
          <div><Label required>Jenis</Label><select name="facility_type" defaultValue={v.facility_type} className={inputCls}><option value="REVOLVING">Revolving</option><option value="TERM_LOAN">Term Loan</option></select></div>
          <div><Label required hint="angka, titik untuk desimal">Plafon</Label><input name="plafond_amount" inputMode="decimal" defaultValue={v.plafond_amount} className={num} /></div>
          <div><Label hint="angka, titik untuk desimal">Arrangement fee</Label><input name="arrangement_fee" inputMode="decimal" defaultValue={v.arrangement_fee ?? "0"} className={num} /></div>
          <div><Label required>Mulai</Label><input type="date" name="start_date" defaultValue={v.start_date} className={inputCls} /></div>
          <div><Label required>Akhir</Label><input type="date" name="end_date" defaultValue={v.end_date} className={inputCls} /></div>
        </div>
        <SectionTitle sub="Persen per tahun di atas rate acuan, mis. 1.5 untuk 1,5%. Isi minimal satu tenor. Tenor dipilih tiap drawdown.">Margin per tenor</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><Label>Margin 1M (%)</Label><input name="margin_1m_pct" inputMode="decimal" defaultValue={v.margin_1m_pct} className={num} /></div>
          <div><Label>Margin 3M (%)</Label><input name="margin_3m_pct" inputMode="decimal" defaultValue={v.margin_3m_pct} className={num} /></div>
          <div><Label>Margin 6M (%)</Label><input name="margin_6m_pct" inputMode="decimal" defaultValue={v.margin_6m_pct} className={num} /></div>
        </div>
      </Card>
      <Card className="p-6">
        <SectionTitle sub="Satu baris per tingkat: batas rasio % ; tarif % per tahun. Urutkan dari batas tertinggi, baris terakhir harus 0. Contoh: 0 ; 0.10">Commitment fee</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label hint="Kosongkan bila belum diputuskan Treasury. Maka kedua tabel wajib diisi dan hasilnya tampil berdampingan.">Dasar tarif</Label>
            <select name="fee_basis" defaultValue={v.fee_basis} className={inputCls}><option value="">Belum ditetapkan</option><option value="UNDRAWN">Undrawn</option><option value="UTILIZATION">Utilisasi</option></select>
          </div>
          <div><Label>Tarif berdasar undrawn</Label><textarea name="tiers_undrawn" defaultValue={v.tiers_undrawn} rows={3} className={cx(inputCls, "h-auto py-2 font-mono")} placeholder="0 ; 0.10" /></div>
          <div><Label>Tarif berdasar utilisasi</Label><textarea name="tiers_utilization" defaultValue={v.tiers_utilization} rows={3} className={cx(inputCls, "h-auto py-2 font-mono")} placeholder="0 ; 0.10" /></div>
          <div className="sm:col-span-2"><Label hint="Bulan-tanggal, pisahkan dengan koma">Tanggal bayar fee</Label><input name="fee_payment_days" defaultValue={v.fee_payment_days} className={inputCls} placeholder="05-25, 11-25" /></div>
        </div>
      </Card>
      <Card className="p-6">
        <SectionTitle sub="Fasilitas baru aktif dan menerima transaksi hanya bila kedua persetujuan sudah ada. Tanpa keduanya, fasilitas disimpan sebagai DRAFT.">Persetujuan</SectionTitle>
        <div className="space-y-2 text-[14px]">
          <label className="flex items-center gap-2"><input type="checkbox" name="borrowing_ok" /> Borrowing Approval sudah dipenuhi</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="boc_ok" /> BOC Approval sudah dipenuhi</label>
        </div>
        <div className="mt-4"><Notice tone="gray">Lampiran dokumen dan amandemen menyusul di tahap berikutnya.</Notice></div>
        <div className="mt-4"><Label>Catatan</Label><textarea name="notes" defaultValue={v.notes} rows={2} className={cx(inputCls, "h-auto py-2")} /></div>
      </Card>
      {state?.error && <div role="alert" className="rounded-lg border border-[#f5c2c5] bg-pama-red-50 px-4 py-3 text-[14px] text-pama-red">{state.error}</div>}
      <div className="flex justify-end gap-2"><LinkButton href={edit ? `/bank-loans/cash/${edit.id}` : "/bank-loans/cash"} variant="outline">Batal</LinkButton><SubmitButton pending={pending}>Simpan</SubmitButton></div>
    </form>
  );
}

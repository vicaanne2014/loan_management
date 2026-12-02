"use client";

import Decimal from "decimal.js";
import { Card, cx, inputCls, Label, LinkButton, Notice, SectionTitle } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { useKeptForm } from "@/components/ui/use-kept-form";
import { amendCashFacility } from "../../actions";

const num = cx(inputCls, "num text-right");
const pctOf = (v: string | undefined) => (v === undefined ? "" : new Decimal(v).times(100).toFixed());

type Terms = { plafond: string; end: string; margins: Partial<Record<"1M" | "3M" | "6M", string>> };

export function AmendForm({ facilityId, seen, currency, terms, today, closedThrough }: {
  facilityId: string; seen: number; currency: string; terms: Terms; today: string; closedThrough: string | null;
}) {
  const { state, pending, onSubmit } = useKeptForm(amendCashFacility, undefined);
  return (
    <form onSubmit={onSubmit} className="max-w-[900px] space-y-5">
      <input type="hidden" name="facility_id" value={facilityId} />
      <input type="hidden" name="seen" value={seen} />
      {closedThrough && <Notice tone="blue">Bulan sampai {closedThrough} sudah ditutup. Tanggal berlaku harus sesudah tanggal itu.</Notice>}
      <Card className="p-6">
        <SectionTitle>Berlaku mulai</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><Label required>Tanggal berlaku</Label><input type="date" name="effective_from" defaultValue={today} className={inputCls} /></div>
        </div>
        <p className="mt-2 text-[13px] text-muted">Syarat baru berlaku untuk transaksi dan periode bunga yang mulai pada atau sesudah tanggal ini. Periode yang sudah berjalan tidak dihitung ulang.</p>
      </Card>
      <Card className="p-6">
        <SectionTitle>Syarat yang berlaku sekarang (ubah yang perlu saja)</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><Label hint={`angka, titik untuk desimal · ${currency}`}>Plafon</Label><input name="plafond_amount" inputMode="decimal" defaultValue={terms.plafond} className={num} /></div>
          <div><Label>Tanggal akhir</Label><input type="date" name="end_date" defaultValue={terms.end} className={inputCls} /></div>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div><Label>Margin 1M (%)</Label><input name="margin_1m_pct" inputMode="decimal" defaultValue={pctOf(terms.margins["1M"])} className={num} /></div>
          <div><Label>Margin 3M (%)</Label><input name="margin_3m_pct" inputMode="decimal" defaultValue={pctOf(terms.margins["3M"])} className={num} /></div>
          <div><Label>Margin 6M (%)</Label><input name="margin_6m_pct" inputMode="decimal" defaultValue={pctOf(terms.margins["6M"])} className={num} /></div>
        </div>
      </Card>
      <Card className="p-6">
        <SectionTitle>Persetujuan (pencatatan)</SectionTitle>
        <p className="mb-3 text-[13px] text-muted">Perubahan plafon atau tanggal akhir butuh kedua centang. Perubahan margin saja tidak.</p>
        <div className="flex flex-wrap gap-6 text-[14px]">
          <label className="flex items-center gap-2"><input type="checkbox" name="borrowing_ok" /> Borrowing Approval sudah dipenuhi</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="boc_ok" /> BOC Approval sudah dipenuhi</label>
        </div>
        <div className="mt-4"><Label>Catatan</Label><textarea name="notes" rows={2} className={cx(inputCls, "h-auto py-2")} /></div>
      </Card>
      {state?.error && <Notice tone="red" title="Amandemen belum disimpan">{state.error}</Notice>}
      <div className="flex justify-end gap-2"><LinkButton href={`/bank-loans/cash/${facilityId}`} variant="outline">Batal</LinkButton><SubmitButton pending={pending}>Simpan amandemen</SubmitButton></div>
    </form>
  );
}

"use client";

import { Card, cx, inputCls, Label, LinkButton, Notice, SectionTitle } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { useKeptForm } from "@/components/ui/use-kept-form";
import { createLeasing } from "../../bank-loans/actions";

export function LeasingForm({ lessors, agreements }: { lessors: { id: string; name: string }[]; agreements: { id: string; label: string }[] | null }) {
  const { state, pending, onSubmit } = useKeptForm(createLeasing, undefined);
  return (
    <form onSubmit={onSubmit} className="max-w-[900px] space-y-5">
      <Card className="p-6">
        <SectionTitle>Kontrak</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><Label required>Lembaga Leasing</Label><select name="lessor_id" className={inputCls}><option value="">— pilih —</option>{lessors.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
          <div><Label required>Nomor Kontrak</Label><input name="contract_number" className={inputCls} /></div>
          <div><Label required>Mata Uang</Label><select name="currency_code" className={inputCls}><option>USD</option><option>IDR</option></select></div>
        </div>
        {agreements && (
          <div className="mt-4">
            <Label required>Master agreement</Label>
            <select name="agreement_id" className={inputCls}><option value="">— pilih —</option>{agreements.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
            {!agreements.length && <p className="mt-1 text-[13px] text-pama-red">Belum ada master agreement aktif. Buat dan setujui dulu di menu Leasing → Master Agreement.</p>}
          </div>
        )}
        <SectionTitle>Aset / CAPEX</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-3"><Label required>Deskripsi unit</Label><input name="asset_description" className={inputCls} placeholder="Komatsu HD785-7 Dump Truck (2 unit)" /></div>
          <div><Label hint="satu per baris">Nomor seri unit</Label><textarea name="asset_serial" rows={2} className={cx(inputCls, "h-auto py-1.5")} /></div>
          <div><Label>No. Fixed Asset SAP</Label><input name="fixed_asset_number" className={inputCls} /></div>
        </div>
        {agreements && (
          <div className="mt-4 grid gap-4 sm:grid-cols-4">
            <div><Label>Jumlah unit</Label><input name="unit_count" inputMode="numeric" className={inputCls} /></div>
            <div><Label>No. PO</Label><input name="po_number" className={inputCls} /></div>
            <div><Label>PPN</Label><input name="ppn_amount" inputMode="decimal" className={cx(inputCls, "num text-right")} /></div>
            <div><Label>Deposit</Label><input name="deposit_amount" inputMode="decimal" className={cx(inputCls, "num text-right")} /></div>
            <div><Label>No. PJB</Label><input name="pjb_number" className={inputCls} /></div>
            <div><Label>Tanggal BAST</Label><input type="date" name="bast_date" className={inputCls} /></div>
            <div className="sm:col-span-2"><Label>Lokasi unit</Label><input name="location" className={inputCls} /></div>
          </div>
        )}
        <SectionTitle>Pembiayaan</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><Label required>Nilai perolehan</Label><input name="acquisition_value" className={cx(inputCls, "num text-right")} /></div>
          <div><Label>Uang muka</Label><input name="down_payment" className={cx(inputCls, "num text-right")} /></div>
          <div><Label required>Tenor (bulan)</Label><input name="tenor_months" className={inputCls} placeholder="36" /></div>
          <div><Label required hint="% p.a.">Rate</Label><input name="rate_pct" className={inputCls} placeholder="6.90" /></div>
          <div><Label required>Mulai</Label><input type="date" name="start_date" className={inputCls} /></div>
          <div><Label>Metode jadwal</Label><select name="method" className={inputCls}><option value="QUARTERLY">Per 3 bulan, pokok tetap</option><option value="ANNUITY">Anuitas</option><option value="FLAT">Flat</option></select></div>
          <div><Label hint="khusus per 3 bulan">Jatuh tempo pertama</Label><input type="date" name="first_due" className={inputCls} /></div>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div><Label>atau unggah jadwal dari lembaga (Excel)</Label><input type="file" name="schedule_file" accept=".xlsx" className={cx(inputCls, "py-1.5")} /></div>
          <div><Label>Dokumen kontrak</Label><input type="file" name="file_agreement" className={cx(inputCls, "py-1.5")} /></div>
        </div>
        <div className="mt-4"><Notice tone="gray">Generator anuitas/flat hanya alat bantu. Jadwal resmi dari lembaga leasing dapat diunggah dan akan menggantikan hasil generator.</Notice></div>
      </Card>
      {state?.error && <div role="alert" className="rounded-lg border border-pama-red-100 bg-pama-red-50 px-4 py-3 text-[14px] text-pama-red">{state.error}</div>}
      <div className="flex justify-end gap-2"><LinkButton href="/leasing" variant="outline">Batal</LinkButton><SubmitButton pending={pending}>Simpan</SubmitButton></div>
    </form>
  );
}

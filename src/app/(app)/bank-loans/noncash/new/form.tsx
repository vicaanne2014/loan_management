"use client";

import { Card, cx, inputCls, Label, LinkButton, Notice, SectionTitle } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { useKeptForm } from "@/components/ui/use-kept-form";
import { createNonCash } from "../../actions";

export function NonCashForm({ banks }: { banks: { id: string; name: string }[] }) {
  const { state, pending, onSubmit } = useKeptForm(createNonCash, undefined);
  return (
    <form onSubmit={onSubmit} className="max-w-[900px] space-y-5">
      <Card className="p-6">
        <SectionTitle sub="Tidak ada approval gate untuk instrumen non-cash — dikonfirmasi di demo 25 Sep 2026 (OQ-27). Cukup catat dan lampirkan dokumennya.">
          Instrumen
        </SectionTitle>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><Label required>Bank</Label><select name="bank_id" className={inputCls}><option value="">— pilih —</option>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
          <div><Label required>Jenis Instrumen</Label><select name="instrument_type" className={inputCls}><option value="BANK_GARANSI">Bank Garansi</option><option value="LC">Letter of Credit (LC)</option></select></div>
          <div><Label required>Nomor Instrumen</Label><input name="instrument_number" className={inputCls} /></div>
          <div className="sm:col-span-2"><Label required hint="Pihak ketiga penerima jaminan — bukan related party">Customer / Beneficiary</Label><input name="beneficiary_name" className={inputCls} /></div>
          <div><Label required>Mata Uang</Label><select name="currency_code" className={inputCls}><option>IDR</option><option>USD</option></select></div>
          <div><Label required>Nilai Jaminan</Label><input name="guarantee_amount" className={cx(inputCls, "num text-right")} /></div>
          <div><Label required>Tanggal Terbit</Label><input type="date" name="issue_date" className={inputCls} /></div>
          <div><Label required>Tanggal Jatuh Tempo</Label><input type="date" name="expiry_date" className={inputCls} /></div>
        </div>
        <div className="mt-4">
          <Label>Dokumen Instrumen</Label>
          <input type="file" name="file_instrument" className={cx(inputCls, "py-1.5")} />
        </div>
        <div className="mt-4"><Label>Catatan</Label><textarea name="notes" rows={2} className={cx(inputCls, "h-auto py-2")} /></div>
        <div className="mt-3">
          <Notice tone="gray">
            Tidak ada perhitungan bunga atau provisi berjalan untuk instrumen ini — murni monitoring nilai jaminan dan tanggal jatuh
            tempo. Bila ternyata ada biaya provisi/komisi yang perlu dimonitor, perlu dikonfirmasi ke Treasury (lihat OQ-27).
          </Notice>
        </div>
      </Card>
      {state?.error && <div role="alert" className="rounded-lg border border-pama-red-100 bg-pama-red-50 px-4 py-3 text-[14px] text-pama-red">{state.error}</div>}
      <div className="flex justify-end gap-2"><LinkButton href="/bank-loans/noncash" variant="outline">Batal</LinkButton><SubmitButton pending={pending}>Simpan</SubmitButton></div>
    </form>
  );
}

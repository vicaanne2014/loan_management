"use client";

import { useActionState } from "react";
import { Card, cx, inputCls, Label, LinkButton, Notice, SectionTitle } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { createBankLoan } from "../actions";

export function BankLoanForm({ banks }: { banks: { id: string; name: string }[] }) {
  const [state, action] = useActionState(createBankLoan, undefined);
  return (
    <form action={action} className="max-w-[900px] space-y-5">
      <Card className="p-6">
        <SectionTitle>Agreement</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><Label required>Bank</Label><select name="bank_id" className={inputCls}><option value="">— pilih —</option>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
          <div><Label required>Nomor Agreement</Label><input name="agreement_number" className={inputCls} /></div>
          <div><Label required>Mata Uang</Label><select name="currency_code" className={inputCls}><option>USD</option><option>IDR</option></select></div>
          <div><Label required>Limit</Label><input name="limit_amount" className={cx(inputCls, "num text-right")} /></div>
          <div><Label required>Jenis bunga</Label><select name="interest_type" className={inputCls}><option value="FLOATING">Floating</option><option value="FIXED">Fixed</option></select></div>
          <div><Label>Deskripsi rate</Label><input name="rate_description" className={inputCls} placeholder="Term SOFR 3M + 2,10%" /></div>
          <div><Label required>Mulai</Label><input type="date" name="start_date" className={inputCls} /></div>
          <div><Label required>Akhir</Label><input type="date" name="end_date" className={inputCls} /></div>
        </div>
        <SectionTitle sub="Borrowing Approval of Commissioner — paper BERBEDA dari intercompany. Hanya dicatat, bukan workflow.">Persetujuan BoC</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Label required>Dokumen BoC</Label><input type="file" name="file_boc" className={cx(inputCls, "py-1.5")} /></div>
          <div><Label>Dokumen agreement</Label><input type="file" name="file_agreement" className={cx(inputCls, "py-1.5")} /></div>
          <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" name="boc_ok" /> BoC Approval sudah dipenuhi</label>
        </div>
      </Card>
      <Card className="p-6">
        <SectionTitle sub="Jadwal diambil dari dokumen bank. Unggah Excel (kolom No, Jatuh Tempo, Pokok, Bunga) — atau buat jadwal pokok rata sebagai alat bantu.">Jadwal Angsuran</SectionTitle>
        <div><Label>Unggah jadwal (Excel)</Label><input type="file" name="schedule_file" accept=".xlsx" className={cx(inputCls, "py-1.5")} /></div>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div><Label>atau: jumlah angsuran</Label><input name="installments" className={inputCls} placeholder="12" /></div>
          <div><Label>setiap (bulan)</Label><input name="every_months" defaultValue="3" className={inputCls} /></div>
          <div><Label hint="% p.a. — estimasi">Rate</Label><input name="rate" className={inputCls} placeholder="6.45" /></div>
        </div>
        <div className="mt-3"><Notice tone="gray">Bunga pada jadwal otomatis hanya perkiraan. Angka resmi tetap mengikuti dokumen bank — sistem tidak menghitung ulang bunga bank loan.</Notice></div>
        <div className="mt-4"><Label>Catatan</Label><textarea name="notes" rows={2} className={cx(inputCls, "h-auto py-2")} /></div>
      </Card>
      {state?.error && <div role="alert" className="rounded-lg border border-[#f5c2c5] bg-pama-red-50 px-4 py-3 text-[14px] text-pama-red">{state.error}</div>}
      <div className="flex justify-end gap-2"><LinkButton href="/bank-loans" variant="outline">Batal</LinkButton><SubmitButton>Simpan</SubmitButton></div>
    </form>
  );
}

"use client";

import { useActionState, useRef, useState } from "react";
import Decimal from "decimal.js";
import { ShieldAlert } from "lucide-react";
import { btn, Card, cx, inputCls, Label, LinkButton, Notice, SectionTitle } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { date, money, pct } from "@/lib/format";
import { createAmendment } from "../../../../actions";

const TYPES = [
  { v: "AMOUNT", l: "Amount (plafon)", gate: true },
  { v: "TENOR", l: "Jangka waktu", gate: true },
  { v: "MARGIN_RATE", l: "Margin rate", gate: false },
  { v: "BENCHMARK", l: "Benchmark", gate: false },
  { v: "OTHER", l: "Lain-lain", gate: false },
];

export function AmendmentForm({ facility, policyText, todayIso }: {
  facility: { id: string; ccy: string; plafond: string; outstanding: string; end: string; margin: string; benchmark: string; status: string };
  policyText: string; todayIso: string;
}) {
  const [type, setType] = useState("MARGIN_RATE");
  const [plafond, setPlafond] = useState("");
  const [bocOk, setBocOk] = useState(false);
  const [state, action] = useActionState(createAmendment, undefined);
  const dlg = useRef<HTMLDialogElement>(null);
  const gate = TYPES.find((t) => t.v === type)?.gate;
  const below = type === "AMOUNT" && plafond && new Decimal(plafond.replace(/,/g, "") || 0).lt(facility.outstanding);

  if (facility.status !== "ACTIVE") return <Notice tone="yellow">Amandemen hanya untuk fasilitas aktif.</Notice>;
  return (
    <form action={action} className="max-w-[900px] space-y-5">
      <input type="hidden" name="facilityId" value={facility.id} />
      <Card className="p-6">
        <SectionTitle sub="Nilai lama tetap tersimpan. Transaksi yang sudah ada tidak berubah — tranche memakai margin snapshot (AM-8).">Jenis amandemen</SectionTitle>
        <div className="grid gap-2 sm:grid-cols-5">
          {TYPES.map((t) => (
            <label key={t.v} className={cx("cursor-pointer rounded-xl border p-3 text-center text-[14px]", type === t.v ? "border-pama-blue bg-pama-blue-50 font-semibold" : "border-line hover:bg-canvas")}>
              <input type="radio" name="amendment_type" value={t.v} checked={type === t.v} onChange={() => setType(t.v)} className="sr-only" />
              {t.l}{t.gate && <span className="block text-[11px] font-normal text-pama-purple">perlu gate</span>}
            </label>
          ))}
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          <div><Label required>Tanggal amandemen</Label><input type="date" name="amendment_date" required defaultValue={todayIso} className={inputCls} /></div>
          <div><Label>Berlaku sejak</Label><input type="date" name="effective_from" defaultValue={todayIso} className={inputCls} /></div>
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {type === "AMOUNT" && (
            <>
              <div><Label>Plafon saat ini</Label><input readOnly className={inputCls} value={`${facility.ccy} ${money(facility.plafond)}`} /></div>
              <div><Label required>Plafon baru</Label><input name="new_plafond" value={plafond} onChange={(e) => setPlafond(e.target.value)} inputMode="decimal" className={cx(inputCls, "num text-right")} /></div>
              {below && (
                <label className="sm:col-span-2 flex items-start gap-2 rounded-lg border border-[#f1dd8e] bg-pama-yellow-50 p-3 text-[13.5px] text-[#6f5500]">
                  <input type="checkbox" name="confirm_below" className="mt-0.5" />
                  Plafon baru lebih kecil dari outstanding {facility.ccy} {money(facility.outstanding)} (VR-11). Centang bila memang disengaja.
                </label>
              )}
            </>
          )}
          {type === "TENOR" && (
            <>
              <div><Label>Tanggal akhir saat ini</Label><input readOnly className={inputCls} value={date(facility.end)} /></div>
              <div><Label required>Tanggal akhir baru</Label><input type="date" name="new_end_date" min={facility.end} className={inputCls} /></div>
            </>
          )}
          {type === "MARGIN_RATE" && (
            <>
              <div><Label>Margin saat ini</Label><input readOnly className={inputCls} value={pct(facility.margin, 4)} /></div>
              <div><Label required hint="persen">Margin baru</Label><input name="new_margin_pct" inputMode="decimal" className={cx(inputCls, "num text-right")} placeholder="1.10" /></div>
            </>
          )}
          {type === "BENCHMARK" && (
            <>
              <div><Label>Benchmark saat ini</Label><input readOnly className={inputCls} value={facility.benchmark} /></div>
              <div><Label required>Benchmark baru</Label>
                <select name="new_benchmark" className={inputCls}><option value="TERM_SOFR">Term SOFR</option><option value="INDONIA">INDONIA</option><option value="LIBOR">LIBOR</option></select></div>
            </>
          )}
          <div className="sm:col-span-2"><Label required={type === "OTHER"}>Narasi</Label><textarea name="narrative" rows={3} className={cx(inputCls, "h-auto py-2")} /></div>
          <div className="sm:col-span-2"><Label required>Dokumen amandemen</Label><input type="file" name="file_amendment" required accept=".pdf,.docx" className={cx(inputCls, "py-1.5")} /></div>
        </div>
      </Card>

      {gate && (
        <Card className="p-6">
          <SectionTitle sub="Anggaran Dasar PAMA mensyaratkan persetujuan berlapis untuk perubahan jangka waktu & jumlah pinjaman.">Gate persetujuan (wajib)</SectionTitle>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-line p-4">
              <Label required>Borrowing Approval</Label>
              <input type="file" name="file_borrowing" accept=".pdf,.docx,.png,.jpg" className={cx(inputCls, "py-1.5")} />
              <label className="mt-2 flex items-center gap-2 text-[14px]"><input type="checkbox" name="borrowing_ok" /> Sudah dipenuhi</label>
            </div>
            <div className="rounded-lg border border-line p-4">
              <Label required>BoC Approval</Label>
              <input type="file" name="file_boc" accept=".pdf,.docx,.png,.jpg" className={cx(inputCls, "py-1.5")} />
              <input type="hidden" name="policy_ack" value={bocOk ? "on" : ""} />
              <label className="mt-2 flex items-center gap-2 text-[14px]">
                <input type="checkbox" name="boc_ok" checked={bocOk} onChange={(e) => { if (e.target.checked) dlg.current?.showModal(); else setBocOk(false); }} /> Sudah dipenuhi
              </label>
            </div>
          </div>
          <dialog ref={dlg} className="m-auto w-[min(540px,calc(100vw-32px))] rounded-2xl border-0 p-6 shadow-2xl backdrop:bg-[#0b1a3a]/45">
            <div className="mb-3 flex items-center gap-3"><ShieldAlert className="text-pama-yellow-600" /><h2 className="text-[18px] font-semibold">Ketentuan Anggaran Dasar PAMA</h2></div>
            <p className="text-[14.5px] leading-relaxed text-ink-2">{policyText}</p>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" className={btn("outline")} onClick={() => { setBocOk(false); dlg.current?.close(); }}>Batal</button>
              <button type="button" className={btn("primary")} onClick={() => { setBocOk(true); dlg.current?.close(); }}>Saya memahami</button>
            </div>
          </dialog>
        </Card>
      )}

      {state?.error && <div role="alert" className="rounded-lg border border-[#f5c2c5] bg-pama-red-50 px-4 py-3 text-[14px] text-pama-red">{state.error}</div>}
      <div className="flex justify-end gap-2">
        <LinkButton href={`/intercompany/facilities/${facility.id}?tab=amandemen`} variant="outline">Batal</LinkButton>
        <SubmitButton variant="warning">Simpan Amandemen</SubmitButton>
      </div>
    </form>
  );
}

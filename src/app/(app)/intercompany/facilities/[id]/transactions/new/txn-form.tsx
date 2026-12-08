"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Calculator, Loader2, Wand2 } from "lucide-react";
import { btn, Card, cx, inputCls, Label, LinkButton, SectionTitle } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { addMonths, BASE_MODE_LABEL, daysBetween, type TraceStep } from "@/lib/calc/engine";
import { money, pct } from "@/lib/format";
import { CalcTape } from "@/components/calc-tape";
import { createTxnAction } from "../../../../actions";

type Tr = { id: string; label?: string; no: number; outstanding: string; periodStart: string | null; periodEnd: string | null; margin: string };
type Preview = {
  ok: boolean; errors: string[]; warnings: string[];
  facility?: { available: string };
  tranche?: { no: number; outstanding: string; remainingBefore: string };
  rate?: { rate: string; rateBasedDate: string; tenor: string; staleDays: number; backfilled: boolean; manual: boolean };
  base?: { amount: string; mode: keyof typeof BASE_MODE_LABEL; formula: string; isPeriodRow: boolean; closes: boolean };
  marginRate?: string;
  calc?: { dueDate: string; effectiveRate: string; interest: string; wht: string; total: string; trace: TraceStep[] };
};

const TYPES = [
  { v: "DRAWDOWN", l: "Drawdown", d: "Penarikan dana baru" },
  { v: "SETTLEMENT", l: "Settlement", d: "Pelunasan pokok (+ bunga bagiannya)" },
  { v: "INTEREST", l: "Bunga periode", d: "Bunga satu periode tanpa pelunasan pokok" },
  { v: "ROLLOVER", l: "Rollover", d: "Pokok belum lunas dibungakan kembali — tanpa penalti" },
];

function trancheStartFor(type: string, tranche: Tr | undefined) {
  if (type === "DRAWDOWN") return null;
  return (type === "SETTLEMENT" ? tranche?.periodStart : tranche?.periodEnd) ?? null;
}

export function TxnForm({ facility, tranches, todayIso, initialType, initialTranche }: {
  facility: { id: string; agreement: string; ccy: string; period: number; undrawn: string; benchmark: string };
  tranches: Tr[]; todayIso: string; initialType: string; initialTranche?: string;
}) {
  const [type, setType] = useState(initialType);
  const [trancheId, setTrancheId] = useState(initialTranche ?? tranches[0]?.id ?? "");
  const initialStart = trancheStartFor(initialType, tranches.find((x) => x.id === trancheId)) ?? todayIso;
  const [disb, setDisb] = useState(initialStart);
  const [days, setDays] = useState(() => String(daysBetween(initialStart, addMonths(initialStart, facility.period))));
  const [drawdown, setDrawdown] = useState("");
  const [principal, setPrincipal] = useState("");
  const [periodRow, setPeriodRow] = useState(false);
  const [rateMode, setRateMode] = useState<"auto" | "manual">("auto");
  const [manualRate, setManualRate] = useState("");
  const [manualDate, setManualDate] = useState("");
  const [override, setOverride] = useState(false);
  const [overrideAmt, setOverrideAmt] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [source, setSource] = useState("MANUAL");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [state, action] = useActionState(createTxnAction, undefined);
  const suggested = useMemo(() => daysBetween(disb || todayIso, addMonths(disb || todayIso, facility.period)), [disb, todayIso, facility.period]);

  // tipe selain drawdown: default disbursement = awal periode tranche berjalan (settlement)
  // atau akhir periode terakhir (bunga/rollover). Dipanggil dari handler, bukan effect.
  const applyDefaults = (nextType: string, nextTranche: string) => {
    const d = trancheStartFor(nextType, tranches.find((x) => x.id === nextTranche));
    if (!d) return;
    setDisb(d);
    if (nextType !== "SETTLEMENT") setDays(String(daysBetween(d, addMonths(d, facility.period))));
  };

  useEffect(() => {
    const n = Number(days);
    if (!disb || !Number.isInteger(n)) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch("/api/calc/preview", {
          method: "POST", signal: ctl.signal, headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            facilityId: facility.id, txnType: type, trancheId: type === "DRAWDOWN" ? null : trancheId, disbursementDate: disb, days: n,
            drawdownAmount: drawdown.replace(/,/g, ""), settlementPrincipal: principal.replace(/,/g, ""), isPeriodRow: periodRow,
            manualRate: rateMode === "manual" && manualRate ? { rate: manualRate, rateBasedDate: manualDate } : null,
            baseOverride: override && overrideAmt ? { amount: overrideAmt.replace(/,/g, ""), reason: overrideReason } : null,
          }),
        });
        setPreview(await res.json());
      } catch { /* dibatalkan */ } finally { setLoading(false); }
    }, 400); // debounce 400 ms
    return () => { clearTimeout(t); ctl.abort(); };
  }, [facility.id, type, trancheId, disb, days, drawdown, principal, periodRow, rateMode, manualRate, manualDate, override, overrideAmt, overrideReason]);

  const c = preview?.calc;
  return (
    <form action={action} className="grid gap-5 xl:grid-cols-[1.15fr_1fr]">
      <input type="hidden" name="facilityId" value={facility.id} />
      <Card className="p-6">
        <SectionTitle>Jenis transaksi</SectionTitle>
        <div className="mb-6 grid gap-2 sm:grid-cols-2">
          {TYPES.map((t) => (
            <label key={t.v} className={cx("cursor-pointer rounded-xl border p-3.5 transition-colors", type === t.v ? "border-pama-blue bg-pama-blue-50" : "border-line hover:bg-canvas",
              t.v !== "DRAWDOWN" && !tranches.length && "pointer-events-none opacity-40")}>
              <input type="radio" name="txn_type" value={t.v} checked={type === t.v} onChange={() => { setType(t.v); applyDefaults(t.v, trancheId); }} className="sr-only" />
              <div className="font-semibold">{t.l}</div><div className="text-[12.5px] text-muted">{t.d}</div>
            </label>
          ))}
        </div>

        {type !== "DRAWDOWN" && (
          <div className="mb-5">
            <Label required hint="setiap pelunasan/bunga wajib menunjuk penarikan (AM-12)">Penarikan</Label>
            <select name="tranche_id" value={trancheId} onChange={(e) => { setTrancheId(e.target.value); applyDefaults(type, e.target.value); }} className={inputCls}>
              {tranches.map((t) => <option key={t.id} value={t.id}>{t.label ?? `Penarikan ${t.no}`} — sisa {money(t.outstanding, 0)} · margin awal {pct(t.margin, 2)} · periode {t.periodStart ?? "—"} s.d. {t.periodEnd ?? "—"}</option>)}
            </select>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          <div><Label>Notice Date</Label><input type="date" name="notice_date" className={inputCls} /></div>
          <div>
            <Label required hint={type === "SETTLEMENT" ? "awal periode bunga" : undefined}>Disbursement Date</Label>
            <input type="date" name="disbursement_date" required value={disb} onChange={(e) => setDisb(e.target.value)} className={inputCls} />
          </div>
          <div>
            <Label required hint="INPUT — due date dihitung">Days</Label>
            <div className="flex gap-1.5">
              <input name="days" required inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} className={cx(inputCls, "num text-right")} />
              <button type="button" title={`Pakai saran ${suggested} hari (${facility.period} bulan)`} onClick={() => setDays(String(suggested))} className={btn("outline", "md")}><Wand2 size={15} /></button>
            </div>
            <p className="mt-1 text-[12px] text-muted">Saran {suggested} hari ({facility.period} bln kalender). Isi sesuai perjanjian — 90/91/92 bisa berbeda.</p>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {type === "DRAWDOWN" && (
            <div>
              <Label required>Drawdown ({facility.ccy})</Label>
              <input name="drawdown_amount" inputMode="decimal" value={drawdown} onChange={(e) => setDrawdown(e.target.value)} className={cx(inputCls, "num text-right")} placeholder="5,000,000.00" />
              <p className="mt-1 text-[12px] text-muted">Tersedia {money(preview?.facility?.available ?? facility.undrawn)} (undrawn − drawdown tertunda)</p>
            </div>
          )}
          {type === "SETTLEMENT" && (
            <>
              <div>
                <Label required>Pokok dilunasi ({facility.ccy})</Label>
                <input name="settlement_principal" inputMode="decimal" value={principal} onChange={(e) => setPrincipal(e.target.value)} className={cx(inputCls, "num text-right")} placeholder="2,000,000.00" />
              </div>
              <label className="mt-7 flex items-start gap-2 text-[13.5px]">
                <input type="checkbox" name="is_period_row" checked={periodRow} onChange={(e) => setPeriodRow(e.target.checked)} className="mt-0.5" />
                <span>Pelunasan di <b>akhir periode</b> (baris periode)<span className="block text-[12px] text-muted">Basis = outstanding awal periode − pelunasan tengah periode. Kosongkan untuk pelunasan tengah periode.</span></span>
              </label>
            </>
          )}
        </div>

        <SectionTitle sub={`Default: benchmark yang berlaku pada tanggal awal periode, dari Master Reference Rate, tenor dari jumlah hari, 2 hari kerja sebelum disbursement.`}>Rate acuan</SectionTitle>
        <div className="mb-3 flex gap-4 text-[14px]">
          <label className="flex items-center gap-2"><input type="radio" name="rate_mode" value="auto" checked={rateMode === "auto"} onChange={() => setRateMode("auto")} /> Ambil otomatis</label>
          <label className="flex items-center gap-2"><input type="radio" name="rate_mode" value="manual" checked={rateMode === "manual"} onChange={() => setRateMode("manual")} /> Isi manual</label>
        </div>
        {rateMode === "manual" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div><Label required hint="desimal">Benchmark rate</Label><input name="manual_rate" value={manualRate} onChange={(e) => setManualRate(e.target.value)} className={cx(inputCls, "font-mono")} placeholder="0.0533352" /></div>
            <div><Label>Rate Based Date</Label><input type="date" name="manual_rate_date" value={manualDate} onChange={(e) => setManualDate(e.target.value)} className={inputCls} /></div>
          </div>
        )}

        <details className="mt-5 rounded-lg border border-line px-4 py-3" open={override}>
          <summary className="cursor-pointer text-[14px] font-medium text-ink-2">Basis bunga manual (pengecualian)</summary>
          <label className="mt-3 flex items-center gap-2 text-[13.5px]"><input type="checkbox" name="base_override_on" checked={override} onChange={(e) => setOverride(e.target.checked)} /> Timpa basis bunga hasil sistem</label>
          {override && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div><Label required>Basis</Label><input name="base_override" value={overrideAmt} onChange={(e) => setOverrideAmt(e.target.value)} className={cx(inputCls, "num text-right")} /></div>
              <div><Label required>Alasan</Label><input name="base_override_reason" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} className={inputCls} placeholder="mis. sesuai surat konfirmasi Treasury" /></div>
            </div>
          )}
        </details>

        <SectionTitle>Sumber data</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label>Sumber</Label>
            <select name="source_flag" value={source} onChange={(e) => setSource(e.target.value)} className={inputCls}>
              <option value="MANUAL">Manual (email notice)</option>
              <option value="AUTO_PAMAFIX">PamaFix PTP — nomor NOI</option>
              <option value="AUTO_SAP">SAP — nomor clearing</option>
            </select>
          </div>
          <div><Label hint="unik — AM-13">No. referensi (NOI / clearing / invoice)</Label><input name="external_ref" className={cx(inputCls, "font-mono")} /></div>
          {source === "MANUAL" && (
            <div className="sm:col-span-2"><Label required hint="bila tanpa no. referensi">Alasan input manual</Label><input name="manual_reason" className={inputCls} placeholder="mis. NOI belum tersedia; nilai dari email notice KPP tanggal 22 Sep 2026" /></div>
          )}
          <div className="sm:col-span-2"><Label>Catatan</Label><input name="remarks" className={inputCls} /></div>
        </div>

        {state?.error && <div role="alert" className="mt-5 rounded-lg border border-pama-red-100 bg-pama-red-50 px-4 py-3 text-[14px] text-pama-red">{state.error}</div>}
        <div className="mt-6 flex justify-end gap-2 border-t border-line pt-5">
          <LinkButton href={`/intercompany/facilities/${facility.id}?tab=kertas-kerja`} variant="outline">Batal</LinkButton>
          <SubmitButton disabled={!preview?.ok} pendingText="Menyimpan…">Simpan Draft</SubmitButton>
        </div>
      </Card>

      <div className="xl:sticky xl:top-[104px] xl:self-start">
        <div className="rounded-t-lg border border-line bg-white px-5 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold"><Calculator size={18} className="text-pama-blue" /> Hasil Perhitungan</div>
            {loading && <Loader2 size={16} className="animate-spin text-muted" />}
          </div>
          {preview?.errors?.length ? (
            <ul className="mt-3 space-y-1.5">{preview.errors.map((e) => <li key={e} className="rounded-md bg-pama-red-50 px-3 py-2 text-[13px] text-pama-red">{e}</li>)}</ul>
          ) : null}
          {preview?.warnings?.length ? (
            <ul className="mt-3 space-y-1.5">{preview.warnings.map((w) => <li key={w} className="flex gap-2 rounded-md bg-pama-yellow-50 px-3 py-2 text-[13px] text-pama-yellow-700"><AlertTriangle size={15} className="mt-0.5 shrink-0" />{w}</li>)}</ul>
          ) : null}
          {c && preview?.base && preview.rate && (
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-[13.5px]">
              <dt className="text-muted">Due Date</dt><dd className="num text-right font-medium">{c.dueDate}</dd>
              <dt className="text-muted">Tenor · rate based</dt><dd className="text-right">{preview.rate.tenor} · {preview.rate.rateBasedDate}{preview.rate.manual && " (manual)"}</dd>
              <dt className="text-muted">Benchmark</dt><dd className="num text-right">{pct(preview.rate.rate)}</dd>
              <dt className="text-muted">Margin berlaku</dt><dd className="num text-right">{pct(preview.marginRate)}</dd>
              <dt className="text-muted">Suku bunga efektif</dt><dd className="num text-right font-medium">{pct(c.effectiveRate)}</dd>
              <dt className="text-muted">Basis bunga</dt><dd className="num text-right font-medium">{money(preview.base.amount)}</dd>
              <dt className="col-span-2 text-[12px] text-muted">{BASE_MODE_LABEL[preview.base.mode]} — {preview.base.formula}</dt>
              <dt className="border-t border-line pt-2 text-muted">Bunga</dt><dd className="num border-t border-line pt-2 text-right">{money(c.interest, 4)}</dd>
              <dt className="text-muted">WHT</dt><dd className="num text-right text-pama-red">{money(c.wht, 4)}</dd>
              <dt className="border-t-2 border-ink pt-2 font-semibold">TOTAL</dt><dd className="num border-t-2 border-ink pt-2 text-right text-[17px] font-semibold text-pama-blue">{facility.ccy} {money(c.total, 4)}</dd>
            </dl>
          )}
          {!preview && <p className="mt-3 text-[13px] text-muted">Isi form — angka dihitung otomatis tanpa disimpan.</p>}
        </div>
        {c && <CalcTape trace={c.trace} ccy={facility.ccy} />}
      </div>
    </form>
  );
}

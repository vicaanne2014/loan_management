import type { TraceStep } from "@/lib/calc/engine";
import { money } from "@/lib/format";

/** Struk jejak perhitungan 9 langkah — elemen khas LMS: angka bisa ditelusuri seperti rumus Excel. */
export function CalcTape({ trace, ccy, title = "Jejak Perhitungan" }: { trace: TraceStep[]; ccy: string; title?: string }) {
  const isMoney = (s: TraceStep) => s.step >= 6;
  return (
    <div className="tape rounded-b-lg border border-t-0 border-line px-5 pb-5 pt-6 text-[12.5px] text-ink">
      <div className="mb-3 text-center text-[11px] uppercase tracking-[0.25em] text-muted">{title}</div>
      <ol className="space-y-2.5">
        {trace.map((t) => (
          <li key={t.step} className={t.step === 9 ? "border-t border-dashed border-line-strong pt-2.5" : ""}>
            <div className="flex items-end">
              <span className="text-muted">{String(t.step).padStart(2, "0")}</span>
              <span className="ml-2 font-medium">{t.label}</span>
              <span className="leader" />
              <span className={t.step === 9 ? "text-[14px] font-semibold text-pama-blue" : "font-medium"}>
                {isMoney(t) && /^-?\d/.test(t.value) ? `${t.step === 9 ? ccy + " " : ""}${money(t.value, t.step === 6 ? 2 : 4)}` : t.value}
              </span>
            </div>
            <div className="ml-6 break-all text-[11.5px] text-muted">{t.formula}</div>
          </li>
        ))}
      </ol>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useRef, type ReactNode } from "react";
import Decimal from "decimal.js";
import { X } from "lucide-react";
import { BASE_MODE_LABEL, type BaseMode } from "@/lib/calc/engine";
import type { Txn } from "@/lib/data/cols";
import { money, pct } from "@/lib/format";
import { Notice } from "@/components/ui";

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-line py-2">
      <dt className="text-ink-2">{label}</dt>
      <dd className="num text-right text-ink">{children}</dd>
    </div>
  );
}

const localNumbers = (text: string) => text.replace(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d+/g, (n) => money(n.replaceAll(",", "")));

export function InterestFormula({ txn, drawdown, href }: { txn: Txn; drawdown?: string; href: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = `Rumus bunga baris ${txn.line_no}`;
  const rate = txn.effective_rate;
  const reversal = txn.txn_type === "REVERSAL";
  const recomputed = rate ? new Decimal(txn.interest_base_amount).times(rate).times(txn.days).div(360).times(reversal ? -1 : 1) : null;
  const differs = recomputed !== null && recomputed.minus(txn.interest_amount).abs().greaterThan("0.01");
  const added = new Decimal(txn.settlement_principal).plus(txn.interest_amount).plus(txn.wht_amount);
  const totalDiffers = added.minus(txn.total_settlement).abs().greaterThan("0.01");
  const mode = txn.interest_base_mode as BaseMode | null;

  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} aria-label={`Lihat rumus bunga baris ${txn.line_no}`} className="underline decoration-dotted underline-offset-2 hover:text-pama-blue">
        {money(txn.interest_amount)}
      </button>
      <dialog ref={ref} aria-label={title} className="m-auto w-[min(520px,calc(100vw-32px))] whitespace-normal rounded-2xl border-0 p-0 text-left text-[14px] not-italic leading-[22px] text-ink shadow-2xl backdrop:bg-black/45">
        <div className="p-6">
          <div className="mb-3 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-[16px] font-semibold leading-6">{title}</h2>
              {drawdown && <p className="text-[12px] leading-5 text-muted">{drawdown}</p>}
            </div>
            <button type="button" onClick={() => ref.current?.close()} aria-label="Tutup" className="rounded p-1 text-muted hover:bg-canvas">
              <X size={20} />
            </button>
          </div>
          <dl>
            <Line label="Basis bunga">{txn.currency_code} {money(txn.interest_base_amount)}</Line>
            {rate ? (
              <Line label="Benchmark + margin">{pct(txn.benchmark_rate, 6)} + {pct(txn.margin_rate, 6)} = {pct(rate, 6)}</Line>
            ) : (
              <Line label="Benchmark + margin">Suku bunga tidak tersimpan</Line>
            )}
            <Line label="Hari">{txn.days} ÷ 360</Line>
            <Line label={reversal ? "Bunga pembalik = −(basis × suku bunga × hari ÷ 360)" : "Bunga = basis × suku bunga × hari ÷ 360"}><b>{money(txn.interest_amount)}</b></Line>
            <Line label="Pajak (WHT)">{money(txn.wht_amount)}</Line>
            <Line label="Pokok dilunasi">{money(txn.settlement_principal)}</Line>
            <Line label="Total = pokok + bunga + WHT"><b>{money(txn.total_settlement)}</b></Line>
          </dl>
          <p className="mt-3 text-[12px] leading-5 text-muted">
            {mode && <>Asal basis: {BASE_MODE_LABEL[mode] ?? mode}. </>}
            {mode !== "MANUAL_OVERRIDE" && txn.interest_base_formula && localNumbers(txn.interest_base_formula)}
          </p>
          {mode === "MANUAL_OVERRIDE" && <div className="mt-3"><Notice tone="yellow">Basis diisi manual: {txn.manual_reason ?? "tanpa catatan"}</Notice></div>}
          {differs && <div className="mt-3"><Notice tone="red">Angka tersimpan berbeda dari hasil rumus ({money(recomputed.toFixed(4))}). Periksa transaksi ini.</Notice></div>}
          {totalDiffers && <div className="mt-3"><Notice tone="red">Total tersimpan berbeda dari pokok + bunga + WHT ({money(added.toFixed(4))}). Periksa transaksi ini.</Notice></div>}
          <div className="mt-4 text-right">
            <Link href={href} className="font-medium text-pama-blue hover:underline">Buka detail transaksi</Link>
          </div>
        </div>
      </dialog>
    </>
  );
}

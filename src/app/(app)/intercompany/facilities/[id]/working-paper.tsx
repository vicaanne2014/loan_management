import Link from "next/link";
import Decimal from "decimal.js";
import type { Txn } from "@/lib/data/cols";
import { date, money, pct, SOURCE_LABEL, TXN_TYPE_LABEL } from "@/lib/format";
import { Badge, cx, Empty, StatusBadge } from "@/components/ui";
import { InterestFormula } from "@/components/interest-formula";

const SRC_TONE: Record<string, "blue" | "purple" | "green" | "gray" | "yellow" | "orange"> = {
  AUTO_PAMAFIX: "purple", AUTO_SAP: "blue", AUTO_OTC: "green", MANUAL: "yellow", MIGRATION: "gray", SYSTEM: "orange",
};

export function WorkingPaperGrid({ facilityId, txns, ccy, drawdowns }: { facilityId: string; txns: Txn[]; ccy: string; drawdowns?: Map<string, string> }) {
  // Total dari RECORD, bukan rentang sel (BR-44a); baris reversed & pembaliknya saling meniadakan → dikecualikan
  const live = txns.filter((t) => t.status !== "REVERSED" && t.txn_type !== "REVERSAL");
  const sum = (k: keyof Txn) => live.reduce((a, t) => a.plus(new Decimal((t[k] as string) || 0)), new Decimal(0)).toFixed(4);
  if (!txns.length) return <Empty title="Belum ada transaksi">Catat drawdown pertama atau tarik NOI dari PamaFix PTP.</Empty>;

  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-white">
      <table className="tbl wp">
        <thead>
          <tr className="grp">
            <th className="blank" colSpan={6} />
            <th colSpan={1} className="blank" />
            <th colSpan={3}>Settlement</th>
            <th className="blank" />
            <th colSpan={2}>Interest Rate</th>
            <th className="blank" colSpan={5} />
          </tr>
          <tr>
            <th>Ln</th><th>Jenis</th><th>Notice Date</th><th>Disbursement</th><th>Due Date</th><th className="r">Days</th>
            <th className="r">Drawdown Loan</th>
            <th className="r">Principal</th>
            <th className="r" title="Basis × (Benchmark + Margin) × Days ÷ 360">Interest</th>
            <th className="r" title="−(Interest × 15%) — disimpan negatif">WHT Tax</th>
            <th className="r" title="Principal + Interest + WHT (penjumlahan)">Total Settlement</th>
            <th className="r">Benchmark</th>
            <th className="r" title="Benchmark + margin">+ Spread</th>
            <th>Rate Based</th><th className="r" title="Basis bunga">Basis</th><th>Sumber</th><th>Status</th><th />
          </tr>
        </thead>
        <tbody>
          {txns.map((t) => {
            const href = `/intercompany/facilities/${facilityId}/transactions/${t.id}`;
            const drawdown = t.tranche_id ? drawdowns?.get(t.tranche_id) : undefined;
            return (
              <tr key={t.id} className={cx(t.status === "REVERSED" && "reversed", (t.status === "DRAFT" || t.status === "VERIFIED") && "draft")}>
                <td className="num">{t.line_no}</td>
                <td>
                  {TXN_TYPE_LABEL[t.txn_type]}
                  {t.interest_base_mode === "MANUAL_OVERRIDE" && <Badge tone="red" className="ml-1">!</Badge>}
                  {drawdown && <div className="text-muted">{drawdown}</div>}
                </td>
                <td>{date(t.notice_date)}</td>
                <td>{date(t.disbursement_date)}</td>
                <td className="calc" title="Disbursement + Days">{date(t.due_date)}</td>
                <td className="r num">{t.days}</td>
                <td className="r num">{new Decimal(t.drawdown_amount).isZero() ? "—" : money(t.drawdown_amount)}</td>
                <td className="r num">{new Decimal(t.settlement_principal).isZero() ? "—" : money(t.settlement_principal)}</td>
                <td className="r num calc">
                  {drawdowns && !new Decimal(t.interest_amount).isZero() ? <InterestFormula txn={t} drawdown={drawdown} href={href} /> : money(t.interest_amount)}
                </td>
                <td className="r num calc">{money(t.wht_amount)}</td>
                <td className="r num calc font-semibold not-italic">{money(t.total_settlement)}</td>
                <td className="r num">{pct(t.benchmark_rate, 5)}</td>
                <td className="r num calc">{pct(t.effective_rate, 5)}</td>
                <td>{date(t.rate_based_date)} <span className="text-muted">{t.rate_tenor}</span></td>
                <td className="r num text-ink-2" title={t.interest_base_formula ?? ""}>{money(t.interest_base_amount, 0)}</td>
                <td><Badge tone={SRC_TONE[t.source_flag] ?? "gray"}>{SOURCE_LABEL[t.source_flag]}</Badge></td>
                <td><StatusBadge status={t.status} /></td>
                <td><Link href={href} className="text-[12.5px] font-medium text-pama-blue hover:underline">Detail</Link></td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={6}>TOTAL {ccy} <span className="font-normal text-muted">(tanpa baris reversed)</span></td>
            <td className="r num">{money(sum("drawdown_amount"))}</td>
            <td className="r num">{money(sum("settlement_principal"))}</td>
            <td className="r num">{money(sum("interest_amount"))}</td>
            <td className="r num">{money(sum("wht_amount"))}</td>
            <td className="r num">{money(sum("total_settlement"))}</td>
            <td colSpan={7} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

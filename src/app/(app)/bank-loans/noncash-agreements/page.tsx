import type { Metadata } from "next";
import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { today } from "@/lib/today";
import { date, money } from "@/lib/format";
import { Card, cx, Empty, LinkButton, Notice, PageHeader, TableWrap } from "@/components/ui";
import { PrintButton } from "@/components/ui/client";
import { DueStatus, groupSummary, LIST_WRAP, ListFilters, singleParams, STICKY_HEAD } from "@/components/facility-list";
import { agreementView, filterAgreements, plafondTotals } from "@/lib/data/noncash";
import { NONCASH_TYPE_LABEL, type NonCashType } from "@/lib/noncash-input";
import { CompanyGroup } from "../../intercompany/facilities/company-group";
import { loadAgreements } from "./store";
import { guaranteeSummary } from "./summary";

export const metadata: Metadata = { title: "Fasilitas Non-Cash" };

const typeLabel = (type: string) => NONCASH_TYPE_LABEL[type as NonCashType] ?? type;

export default async function NonCashAgreements({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await pageGuard("facility.read");
  const sp = singleParams(await searchParams);
  const asOf = today();
  const rows = filterAgreements((await loadAgreements()).map((r) => agreementView(r, asOf)), sp);
  const totals = plafondTotals(rows);
  const summaryCard = await guaranteeSummary(rows);
  const banks = [...new Set(rows.map((r) => r.bank))].sort((a, b) => a.localeCompare(b)).map((bank) => {
    const own = rows.filter((r) => r.bank === bank);
    return { bank, own, totals: plafondTotals(own), summary: groupSummary(own.map((r) => ({ type: typeLabel(r.type), status: r.status, end: r.end }))) };
  });
  const query = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "ok" && k !== "err") as [string, string][]).toString();

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Fasilitas Non-Cash" }]}
        title="Fasilitas Non-Cash"
        actions={
          <>
            <a href={`/api/export/bank-noncash?${query}`} className="inline-flex h-8 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas"><Download size={16} /> Excel</a>
            <PrintButton label="PDF" />
            {hasPerm(s, "facility.write") && <LinkButton href="/bank-loans/noncash-agreements/new"><Plus size={16} /> Fasilitas Baru</LinkButton>}
          </>
        }
      />
      <div className="mb-5">
        <Notice tone="blue" title="Dicatat dan dipantau, tidak dihitung">
          SKBDN / LC, bank garansi, dan Fx Line. Tidak ada transaksi dan tidak ada perhitungan biaya pada versi ini. Total plafon hanya menghitung fasilitas aktif dan tidak pernah menjumlahkan USD dengan IDR.
        </Notice>
      </div>
      {summaryCard}
      <Card className="p-5">
        <ListFilters placeholder="Cari bank atau nomor perjanjian" statuses={["DRAFT", "ACTIVE", "CLOSED"]} />
        <TableWrap className={LIST_WRAP}>
          <table className="tbl tbl-tight">
            <thead>
              <tr>
                <th className={STICKY_HEAD}>No. Perjanjian</th><th className={STICKY_HEAD}>Jenis</th><th className={cx("r", STICKY_HEAD)}>Plafon</th>
                <th className={STICKY_HEAD}>Jatuh Tempo</th><th className={STICKY_HEAD}>Status</th>
              </tr>
            </thead>
            {banks.map(({ bank, own, totals: active, summary }) => (
              <CompanyGroup key={`${bank}|${query}`} name={bank} sub={`${own.length} fasilitas`} defaultOpen={Boolean(sp.q)}
                totals={
                  <>
                    <td className="font-semibold">{summary.types}</td>
                    <td className="r font-semibold">{active.length ? active.map((t) => <div key={t.currency}>{`${t.currency} ${money(t.plafond)}`}</div>) : "—"}</td>
                    <td className="whitespace-nowrap font-semibold">{date(summary.nearest)}</td>
                    <td className="font-semibold">{summary.statuses}</td>
                  </>
                }>
                {own.map((r) => (
                  <tr key={r.id} className={cx(r.status === "DRAFT" && "[&>td]:bg-head text-ink-2")}>
                    <td className="pl-9"><Link href={`/bank-loans/noncash-agreements/${r.id}`} className="font-semibold text-pama-blue hover:underline">{r.agreementNumber}</Link></td>
                    <td>{typeLabel(r.type)}</td>
                    <td className="r">{`${r.currency} ${money(r.plafond)}`}</td>
                    <td className="whitespace-nowrap">{date(r.end)}</td>
                    <DueStatus status={r.status} days={r.daysLeft} />
                  </tr>
                ))}
              </CompanyGroup>
            ))}
            {totals.length > 0 && (
              <tfoot>
                {totals.map((t) => (
                  <tr key={t.currency}><td colSpan={2}>{`Total plafon aktif ${t.currency} (${t.count} fasilitas)`}</td><td className="r">{`${t.currency} ${money(t.plafond)}`}</td><td colSpan={2} /></tr>
                ))}
              </tfoot>
            )}
          </table>
          {!rows.length && <Empty title="Belum ada fasilitas non-cash">{query && "Ubah filter pencarian."}</Empty>}
        </TableWrap>
        <p className="mt-3 text-[12.5px] text-muted">Klik nama bank untuk melihat fasilitasnya. Plafon pada baris bank hanya yang aktif.</p>
      </Card>
    </>
  );
}

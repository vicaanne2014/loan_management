import type { Metadata } from "next";
import Link from "next/link";
import Decimal from "decimal.js";
import { Download, Plus } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { today } from "@/lib/today";
import { daysBetween } from "@/lib/calc/engine";
import { date, money } from "@/lib/format";
import { filterAgreements } from "@/lib/data/noncash";
import { byLessor, type LeasingView } from "@/lib/data/leasing";
import { listLeasing } from "@/lib/data/leasing-store";
import { Badge, Card, cx, Empty, LinkButton, Notice, PageHeader, TableWrap } from "@/components/ui";
import { PrintButton } from "@/components/ui/client";
import { DueStatus, groupSummary, LIST_WRAP, ListFilters, singleParams, STICKY_HEAD } from "@/components/facility-list";
import { CompanyGroup } from "../intercompany/facilities/company-group";

export const metadata: Metadata = { title: "Fasilitas Leasing" };

const KEYS = ["financed", "outstanding"] as const;

function totalsByCurrency(rows: LeasingView[]) {
  return [...new Set(rows.map((r) => r.currency))].sort().reverse().map((currency) => {
    const sum = (k: (typeof KEYS)[number]) => rows.filter((r) => r.currency === currency).reduce((a, r) => a.plus(r[k]), new Decimal(0)).toFixed(4);
    return { currency, financed: sum("financed"), outstanding: sum("outstanding") };
  });
}

export default async function Leasing({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await pageGuard("facility.read");
  const sp = singleParams(await searchParams);
  const asOf = today();
  const rows = filterAgreements(await listLeasing(asOf), sp).sort(byLessor);
  const lessors = [...new Set(rows.map((r) => r.bank))].map((lessor) => {
    const own = rows.filter((r) => r.bank === lessor);
    return { lessor, own, totals: totalsByCurrency(own), summary: groupSummary(own.map((r) => ({ type: "", status: r.status, end: r.end }))) };
  });
  const query = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "ok" && k !== "err") as [string, string][]).toString();

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Leasing" }]}
        title="Fasilitas Leasing"
        actions={
          <>
            <a href={`/api/export/leasing?${query}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas"><Download size={16} /> Excel</a>
            <PrintButton label="PDF" />
            {hasPerm(s, "facility.write") && <LinkButton href="/leasing/new"><Plus size={16} /> Kontrak Baru</LinkButton>}
          </>
        }
      />
      <div className="mb-5 no-print">
        <Notice tone="yellow" title="Seluruh flow leasing berbasis ASUMSI">
          Dokumen sumber menyatakan flow leasing disusun dari pola umum pembiayaan cicilan dan <b>belum divalidasi user</b>. Tidak ada penalti.
          Jangan dijadikan dasar komitmen sebelum workshop.
        </Notice>
      </div>
      <Card className="p-5">
        <ListFilters placeholder="Cari lembaga atau nomor kontrak" statuses={["DRAFT", "ACTIVE", "PAID_OFF", "CANCELLED"]} />
        <TableWrap className={LIST_WRAP}>
          <table className="tbl tbl-tight">
            <thead>
              <tr>
                <th className={STICKY_HEAD}>No. Kontrak</th><th className={STICKY_HEAD}>Aset</th><th className={cx("r", STICKY_HEAD)}>Pembiayaan</th>
                <th className={cx("r", STICKY_HEAD)}>Sisa Pokok</th><th className={STICKY_HEAD}>Cicilan Terdekat</th><th className={STICKY_HEAD}>Jatuh Tempo</th><th className={STICKY_HEAD}>Status</th>
              </tr>
            </thead>
            {lessors.map(({ lessor, own, totals, summary }) => (
              <CompanyGroup key={`${lessor}|${query}`} name={lessor} sub={`${own.length} kontrak`} defaultOpen={Boolean(sp.q)}
                totals={
                  <>
                    <td />
                    {KEYS.map((k) => <td key={k} className="r whitespace-nowrap font-semibold print:whitespace-normal">{totals.map((t) => <div key={t.currency}>{`${t.currency} ${money(t[k])}`}</div>)}</td>)}
                    <td />
                    <td className="whitespace-nowrap font-semibold">{date(summary.nearest)}</td>
                    <td className="font-semibold">{summary.statuses}</td>
                  </>
                }>
                {own.map((l) => (
                  <tr key={l.id} className={cx(l.status === "DRAFT" && "[&>td]:bg-[#fafafa] text-ink-2")}>
                    <td className="pl-9"><Link href={`/leasing/${l.id}`} className="font-semibold text-pama-blue hover:underline">{l.agreementNumber}</Link></td>
                    <td>{l.asset}</td>
                    <td className="r whitespace-nowrap print:whitespace-normal">{`${l.currency} ${money(l.financed)}`}</td>
                    <td className="r">{money(l.outstanding)}</td>
                    <td>
                      {l.nextDue ? <><span className="block whitespace-nowrap">{date(l.nextDue)}</span><span className="block whitespace-nowrap text-[12px] text-muted">{money(l.nextAmount)}</span></> : "—"}
                      {l.late && <Badge tone="red">Terlambat</Badge>}
                    </td>
                    <td className="whitespace-nowrap">{date(l.end)}</td>
                    <DueStatus status={l.status} days={l.nextDue && l.end ? daysBetween(asOf, l.end) : Infinity} />
                  </tr>
                ))}
              </CompanyGroup>
            ))}
            {rows.length > 0 && (
              <tfoot>
                {totalsByCurrency(rows).map((t) => (
                  <tr key={t.currency}>
                    <td colSpan={2}>{`TOTAL ${t.currency}`}</td>
                    <td className="r whitespace-nowrap print:whitespace-normal">{`${t.currency} ${money(t.financed)}`}</td>
                    <td className="r">{money(t.outstanding)}</td>
                    <td colSpan={3} />
                  </tr>
                ))}
              </tfoot>
            )}
          </table>
          {!rows.length && <Empty title="Belum ada kontrak leasing">{query && "Ubah filter pencarian."}</Empty>}
        </TableWrap>
        <p className="mt-3 text-[12.5px] text-muted">Klik nama lembaga untuk melihat kontraknya. Baris lembaga menampilkan jatuh tempo terdekat.</p>
      </Card>
    </>
  );
}

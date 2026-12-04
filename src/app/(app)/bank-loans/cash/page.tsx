import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import Decimal from "decimal.js";
import { Download, Plus } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { today } from "@/lib/today";
import { daysBetween } from "@/lib/calc/engine";
import { date, FACILITY_TYPE_LABEL, money } from "@/lib/format";
import { filterAgreements } from "@/lib/data/noncash";
import { BANK_FIELD_LABEL, showBankChange } from "@/lib/bank-amendment-text";
import { Card, cx, Empty, LinkButton, PageHeader, TableWrap } from "@/components/ui";
import { PrintButton } from "@/components/ui/client";
import { DueStatus, groupSummary, LIST_WRAP, ListFilters, singleParams, STICKY_HEAD } from "@/components/facility-list";
import { CompanyGroup } from "../../intercompany/facilities/company-group";
import { listFacilities } from "./store";

export const metadata: Metadata = { title: "Fasilitas Cash" };

type Row = Awaited<ReturnType<typeof listFacilities>>[number];

const KEYS = ["plafond", "outstanding", "undrawn"] as const;

function totalsByCurrency(rows: Row[]) {
  return [...new Set(rows.map((r) => r.currency))].sort().reverse().map((currency) => {
    const sum = (k: (typeof KEYS)[number]) => rows.filter((r) => r.currency === currency).reduce((a, r) => a.plus(r[k]), new Decimal(0)).toFixed(4);
    return { currency, plafond: sum("plafond"), outstanding: sum("outstanding"), undrawn: sum("undrawn") };
  });
}

export default async function CashFacilities({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await pageGuard("facility.read");
  const sp = singleParams(await searchParams);
  const asOf = today();
  const rows = filterAgreements(await listFacilities(asOf), sp);
  const banks = [...new Set(rows.map((r) => r.bank))].sort((a, b) => a.localeCompare(b)).map((bank) => {
    const own = rows.filter((r) => r.bank === bank);
    return { bank, own, totals: totalsByCurrency(own), summary: groupSummary(own.map((f) => ({ type: FACILITY_TYPE_LABEL[f.facilityType] ?? f.facilityType, status: f.status, end: f.end }))) };
  });
  const query = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "ok" && k !== "err") as [string, string][]).toString();

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Cash" }]}
        title="Fasilitas Cash"
        actions={
          <>
            <a href={`/api/export/bank-cash?${query}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas"><Download size={16} /> Excel</a>
            <PrintButton label="PDF" />
            {hasPerm(s, "facility.write") && <LinkButton href="/bank-loans/cash/new"><Plus size={16} /> Fasilitas Baru</LinkButton>}
          </>
        }
      />
      <Card className="p-5">
        <ListFilters placeholder="Cari bank atau nomor perjanjian" statuses={["DRAFT", "ACTIVE", "CLOSED"]} />
        <TableWrap className={LIST_WRAP}>
          <table className="tbl tbl-tight">
            <thead>
              <tr>
                <th className={STICKY_HEAD}>No. Perjanjian</th><th className={STICKY_HEAD}>Jenis</th><th className={cx("r", STICKY_HEAD)}>Plafon</th>
                <th className={cx("r", STICKY_HEAD)}>Outstanding</th><th className={cx("r", STICKY_HEAD)}>Undrawn</th><th className={STICKY_HEAD}>Jatuh Tempo</th><th className={STICKY_HEAD}>Status</th>
              </tr>
            </thead>
            {banks.map(({ bank, own, totals, summary }) => (
              <CompanyGroup key={`${bank}|${query}`} name={bank} sub={`${own.length} fasilitas`} defaultOpen={Boolean(sp.q)}
                totals={
                  <>
                    <td className="font-semibold">{summary.types}</td>
                    {KEYS.map((k) => <td key={k} className="r font-semibold">{totals.map((t) => <div key={t.currency}>{`${t.currency} ${money(t[k])}`}</div>)}</td>)}
                    <td className="whitespace-nowrap font-semibold">{date(summary.nearest)}</td>
                    <td className="font-semibold">{summary.statuses}</td>
                  </>
                }>
                {own.map((f) => (
                  <Fragment key={f.id}>
                    <tr className={cx(f.status === "DRAFT" && "[&>td]:bg-[#fafafa] text-ink-2")}>
                      <td className="pl-9"><Link href={`/bank-loans/cash/${f.id}`} className="font-semibold text-pama-blue hover:underline">{f.agreementNumber}</Link></td>
                      <td>{FACILITY_TYPE_LABEL[f.facilityType] ?? f.facilityType}</td>
                      <td className="r">{`${f.currency} ${money(f.plafond)}`}</td>
                      <td className="r">{money(f.outstanding)}</td>
                      <td className="r">{money(f.undrawn)}</td>
                      <td className="whitespace-nowrap">{date(f.end)}</td>
                      <DueStatus status={f.status} days={daysBetween(asOf, f.end)} />
                    </tr>
                    {f.versions.map((v) => (
                      <tr key={v.no} className="text-[13px] text-ink-2">
                        <td className="pl-14">└ <Link href={`/bank-loans/cash/${f.id}`} className="hover:text-pama-blue">{`Amandemen ${v.no}`}</Link></td>
                        <td colSpan={6}>{v.changes.map((c) => `${BANK_FIELD_LABEL[c.field]} ${showBankChange(c.field, c.from)} → ${showBankChange(c.field, c.to)}`).join(" · ")} · {date(v.effectiveFrom)}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </CompanyGroup>
            ))}
            {rows.length > 0 && (
              <tfoot>
                {totalsByCurrency(rows).map((t) => (
                  <tr key={t.currency}>
                    <td colSpan={2}>{`TOTAL ${t.currency}`}</td>
                    <td className="r">{`${t.currency} ${money(t.plafond)}`}</td>
                    <td className="r">{money(t.outstanding)}</td>
                    <td className="r">{money(t.undrawn)}</td>
                    <td colSpan={2} />
                  </tr>
                ))}
              </tfoot>
            )}
          </table>
          {!rows.length && <Empty title="Belum ada fasilitas bank loan cash">{query && "Ubah filter pencarian."}</Empty>}
        </TableWrap>
        <p className="mt-3 text-[12.5px] text-muted">Klik nama bank untuk melihat fasilitasnya. Baris bank menampilkan jatuh tempo terdekat.</p>
      </Card>
    </>
  );
}

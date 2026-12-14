import type { Metadata } from "next";
import Decimal from "decimal.js";
import { Download } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { today } from "@/lib/today";
import { date, money } from "@/lib/format";
import { ACCOUNTS, journalOf, type AccrualType } from "@/lib/calc/accrual";
import { accrualLines, monthEndOf } from "@/lib/data/accrual";
import { payload } from "@/lib/integration";
import { btn, Card, CardBody, CardHead, cx, Empty, inputCls, Label, Notice, PageHeader, TableWrap } from "@/components/ui";
import { JsonDocument, loadPostings } from "@/components/json-document";
import { MigrationNotice } from "@/components/migration-notice";

export const metadata: Metadata = { title: "Akrual & SAP" };

export default async function AccrualPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await pageGuard("facility.read");
  const sp = await searchParams;
  const month = /^20\d\d-(0[1-9]|1[0-2])$/.test(sp.month ?? "") ? sp.month! : today().slice(0, 7);
  const monthEnd = monthEndOf(month);
  const [{ lines, notes }, postings] = await Promise.all([accrualLines(monthEnd), loadPostings()]);
  const types = Object.keys(ACCOUNTS) as AccrualType[];
  const total = (xs: typeof lines) => [...new Set(xs.map((l) => l.currency))].map((c) => `${c} ${money(xs.filter((l) => l.currency === c).reduce((a, l) => a.plus(l.amount), new Decimal(0)).toFixed(2))}`).join(" · ");

  return (
    <>
      <PageHeader crumbs={[{ label: "Akrual & SAP" }]} title="Akrual Akhir Bulan"
        actions={<a href={`/api/export/accrual?month=${month}`} className="inline-flex h-8 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas"><Download size={16} /> Laporan Excel</a>} />
      <form action="/accrual" className="mb-5 flex flex-wrap items-end gap-3">
        <div><Label htmlFor="month">Bulan</Label><input id="month" type="month" name="month" defaultValue={month} className={cx(inputCls, "w-auto!")} /></div>
        <button className={btn("outline")}>Tampilkan</button>
        <p className="pb-1.5 text-[13px] text-muted">Posisi per {date(monthEnd)}. Angka kumulatif sejak awal periode; pokok tidak diakru.</p>
      </form>
      {!postings.ready && <MigrationNotice what="Penyimpanan nomor jurnal" />}
      {notes.length > 0 && <div className="mb-5"><Notice tone="yellow" title="Belum masuk akrual"><ul className="list-disc pl-5">{notes.map((n) => <li key={n}>{n}</li>)}</ul></Notice></div>}
      {types.map((type) => {
        const own = lines.filter((l) => l.type === type);
        return (
          <Card key={type} className="mb-5">
            <CardHead title={ACCOUNTS[type].label} sub={own.length ? `Total ${total(own)} · debit ${ACCOUNTS[type].debit} / kredit ${ACCOUNTS[type].credit}` : "Tidak ada yang diakru"} />
            {own.length > 0 && (
              <CardBody>
                <TableWrap>
                  <table className="tbl">
                    <thead><tr><th>Trading partner</th><th>Agreement</th><th>Sejak</th><th>Sampai</th><th className="r">Hari</th><th>Mata uang</th><th className="r">Nilai akrual</th></tr></thead>
                    <tbody>{own.map((l, i) => <tr key={i}><td>{l.partnerName} <span className="text-muted">({l.partner})</span></td><td>{l.agreement}</td><td>{date(l.from)}</td><td>{date(l.to)}</td><td className="r">{l.days}</td><td>{l.currency}</td><td className="r font-medium">{money(l.amount)}</td></tr>)}</tbody>
                  </table>
                </TableWrap>
              </CardBody>
            )}
          </Card>
        );
      })}
      {lines.length ? (
        <JsonDocument title={`Jurnal akrual ${month}`} refKey={`ACCRUAL:${month}`} kind="ACCRUAL" back={`/accrual?month=${month}`} canPost={postings.ready && hasPerm(s, "facility.write")}
          posting={postings.rows.find((p) => p.ref_key === `ACCRUAL:${month}`)} data={payload("sapJournal", { posting_date: monthEnd, journals: journalOf(lines) })} />
      ) : <Empty title="Tidak ada akrual untuk bulan ini" />}
    </>
  );
}

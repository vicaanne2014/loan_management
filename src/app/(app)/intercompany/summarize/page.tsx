import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import Decimal from "decimal.js";
import { Download, Link2 } from "lucide-react";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { FACILITY_COLS, type Facility } from "@/lib/data/cols";
import { date, FACILITY_TYPE_LABEL, money, pct, PARTY_TYPE_LABEL } from "@/lib/format";
import { Badge, Card, Empty, PageHeader, StatusBadge, TableWrap } from "@/components/ui";
import { today } from "@/lib/today";
import { daysBetween } from "@/lib/calc/engine";
import { FilterSelect, PrintButton, SearchBox } from "@/components/ui/client";
import { UtilBar } from "@/components/charts";

export const metadata: Metadata = { title: "Ringkasan Fasilitas" };

type Row = {
  key: string; href?: string; party: string; short: string; sap: string; agreement: string; type: string; ccy: string;
  plafond: string; outstanding: string; undrawn: string; util: number; margin: string | null; start: string | null; end: string | null;
  amend: number | null; status: string; days: number | null; ext: boolean; partyType: string | null;
};

export default async function SummarizePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await pageGuard("facility.read");
  const sp = await searchParams;
  const status = sp.status ?? "ACTIVE";
  const t = today();
  let q = db().from("v_facility_position").select(FACILITY_COLS).neq("status", "CANCELLED");
  if (status !== "all") q = q.eq("status", status);
  if (sp.ptype) q = q.eq("party_type", sp.ptype);
  if (sp.segment) q = q.eq("segment", sp.segment);
  if (sp.ftype) q = q.eq("facility_type", sp.ftype);
  if (sp.ccy) q = q.eq("currency_code", sp.ccy);
  if (sp.q) q = q.or(`party_name.ilike.%${sp.q}%,agreement_number.ilike.%${sp.q}%,short_name.ilike.%${sp.q}%`);
  const { data } = await q;
  const facs = (data ?? []) as unknown as Facility[];
  const rows: Row[] = facs.map((f) => ({
    key: f.id, href: `/intercompany/facilities/${f.id}?tab=kertas-kerja`, party: f.party_name, short: f.short_name ?? "", sap: f.sap_party_number,
    agreement: f.agreement_number, type: FACILITY_TYPE_LABEL[f.facility_type], ccy: f.currency_code, plafond: f.plafond_amount,
    outstanding: f.outstanding_amount, undrawn: f.undrawn_amount, util: Number(f.utilization_pct), margin: f.margin_rate,
    start: f.start_date, end: f.end_date, amend: f.current_amendment_no, status: f.status, days: f.days_to_expiry, ext: false, partyType: f.party_type,
  }));
  if (sp.ext !== "0" && !sp.ptype && !sp.segment && !sp.ftype) {
    let e = db().from("external_facility").select("*, plafond_amount::text, outstanding_amount::text, margin_rate::text").eq("is_deleted", false);
    if (sp.ccy) e = e.eq("currency_code", sp.ccy);
    const { data: ext } = await e;
    for (const x of ext ?? []) {
      if (sp.q && !`${x.lender_name} ${x.borrower_name} ${x.agreement_number}`.toLowerCase().includes(sp.q.toLowerCase())) continue;
      const out = new Decimal(x.outstanding_amount);
      rows.push({
        key: x.id, party: `${x.lender_name} → ${x.borrower_name}`, short: "", sap: "—", agreement: x.agreement_number, type: "Di luar PAMA",
        ccy: x.currency_code, plafond: x.plafond_amount, outstanding: x.outstanding_amount,
        undrawn: new Decimal(x.plafond_amount).minus(out).toFixed(4), util: out.div(x.plafond_amount).times(100).toNumber(),
        margin: x.margin_rate, start: x.start_date, end: x.end_date, amend: null, status: "ACTIVE",
        days: x.end_date ? daysBetween(t, x.end_date) : null, ext: true, partyType: null,
      });
    }
  }
  const sortKey = sp.sort ?? "outstanding";
  rows.sort((a, b) => sortKey === "party" ? a.party.localeCompare(b.party) : new Decimal(b[sortKey as "outstanding"] ?? 0).comparedTo(new Decimal(a[sortKey as "outstanding"] ?? 0)));
  const ccys = [...new Set(rows.map((r) => r.ccy))].sort().reverse();
  const tot = (c: string, k: "plafond" | "outstanding" | "undrawn") => rows.filter((r) => r.ccy === c).reduce((a, r) => a.plus(r[k]), new Decimal(0)).toFixed(4);
  const exportQs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "ok" && k !== "err") as [string, string][]).toString();
  const sortLink = (k: string, l: string, cls = "") => (
    <th className={cls}><Link href={`/intercompany/summarize?${new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([, v]) => v) as [string, string][]), sort: k })}`} className="hover:text-pama-blue">{l}{sortKey === k ? " ↓" : ""}</Link></th>
  );

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Intercompany Loan" }, { label: "Ringkasan Fasilitas" }]}
        title="Ringkasan Fasilitas Intercompany"
        actions={
          <>
            <a href={`/api/export/summarize?${exportQs}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas"><Download size={16} /> Excel</a>
            <PrintButton label="PDF" />
          </>
        }
      />
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3 no-print">
          <Suspense><SearchBox placeholder="Cari perusahaan atau nomor agreement" /></Suspense>
          <Suspense>
            <FilterSelect name="ptype" label="Tipe" options={[{ value: "SUBSIDIARY", label: "Subsidiary" }, { value: "ASSOCIATE", label: "Associate" }]} />
            <FilterSelect name="segment" label="Segmen" options={[{ value: "MINING_CONTRACTOR", label: "Mining Contractor" }, { value: "COAL_TRADER", label: "Coal Trader" }]} />
            <FilterSelect name="ftype" label="Jenis" options={[{ value: "REVOLVING", label: "Revolving" }, { value: "TERM_LOAN", label: "Term Loan" }]} />
            <FilterSelect name="status" label="Status" allLabel="Aktif" options={[{ value: "DRAFT", label: "Draft" }, { value: "EXPIRED", label: "Kadaluarsa" }, { value: "CLOSED", label: "Ditutup" }, { value: "all", label: "Semua" }]} />
            <FilterSelect name="ccy" label="Mata uang" options={[{ value: "USD", label: "USD" }, { value: "IDR", label: "IDR" }]} />
            <FilterSelect name="ext" label="Non-PAMA" allLabel="Termasuk" options={[{ value: "0", label: "Tidak termasuk" }]} />
          </Suspense>
        </div>
        <TableWrap className="border-0">
          <table className="tbl">
            <thead>
              <tr>
                {sortLink("party", "Perusahaan")}
                <th>Nomor SAP</th><th>Agreement</th><th>Jenis</th>
                {sortLink("plafond", "Plafon", "r")}
                {sortLink("outstanding", "Outstanding", "r")}
                {sortLink("undrawn", "Undrawn", "r")}
                <th>Utilisasi</th><th className="r">Margin</th><th>Periode</th><th className="c">Amd.</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    {r.href ? <Link href={r.href} className="font-semibold text-ink hover:text-pama-blue">{r.party} ▸</Link> : <span className="font-semibold">{r.party}</span>}
                    {r.partyType && <span className="block text-[12px] text-muted">{PARTY_TYPE_LABEL[r.partyType]}</span>}
                  </td>
                  <td className="font-mono text-[12.5px]">{r.sap}</td>
                  <td>{r.agreement}</td>
                  <td>{r.ext ? <Badge tone="purple"><Link2 size={12} /> Ext</Badge> : r.type}</td>
                  <td className="r">{r.ccy} {money(r.plafond)}</td>
                  <td className="r">{money(r.outstanding)}</td>
                  <td className="r">{money(r.undrawn)}</td>
                  <td><UtilBar pct={r.util} /></td>
                  <td className="r">{r.margin ? pct(r.margin, 2) : "—"}</td>
                  <td className="whitespace-nowrap text-[13px]">{date(r.start)} – {date(r.end)}</td>
                  <td className="c">{r.amend ?? "—"}</td>
                  <td className="space-y-1">
                    <StatusBadge status={r.status} />
                    {r.days !== null && r.status === "ACTIVE" && r.days < 0 && <Badge tone="red">Kadaluarsa</Badge>}
                    {r.days !== null && r.status === "ACTIVE" && r.days >= 0 && r.days < 90 && <Badge tone="yellow">⚠️ {r.days} hari</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                {ccys.map((c) => (
                  <tr key={c}>
                    <td colSpan={4}>TOTAL {c} ({rows.filter((r) => r.ccy === c).length} fasilitas)</td>
                    <td className="r">{c} {money(tot(c, "plafond"))}</td>
                    <td className="r">{money(tot(c, "outstanding"))}</td>
                    <td className="r">{money(tot(c, "undrawn"))}</td>
                    <td colSpan={5} />
                  </tr>
                ))}
              </tfoot>
            )}
          </table>
          {rows.length === 0 && <Empty title="Tidak ada fasilitas yang cocok dengan filter" />}
        </TableWrap>
        <p className="mt-3 text-[12.5px] text-muted">
          Outstanding & undrawn dihitung dari transaksi terposting (AM-4) — tidak pernah diketik. Undrawn revolving = plafon − outstanding; term loan = plafon − total penarikan.
          Bar utilisasi: <span className="text-pama-green">hijau &lt; 60%</span>, <span className="text-pama-yellow-600">kuning 60–80%</span>, <span className="text-pama-red">merah &gt; 80%</span>.
        </p>
      </Card>
    </>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import Decimal from "decimal.js";
import { Download, Plus, RefreshCw } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { FACILITY_COLS, type Facility } from "@/lib/data/cols";
import { pendingNoi } from "@/lib/data/tasks";
import { BENCHMARK_LABEL, date, FACILITY_TYPE_LABEL, money, pct } from "@/lib/format";
import { Badge, Card, cx, Empty, LinkButton, Notice, PageHeader, StatusBadge, TableWrap } from "@/components/ui";
import { FilterSelect, SearchBox, SubmitButton } from "@/components/ui/client";
import { UtilBar } from "@/components/charts";
import { syncClearingAction, syncNoiAction } from "../actions";

export const metadata: Metadata = { title: "Fasilitas Intercompany" };

export default async function FacilitiesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await pageGuard("facility.read");
  const sp = await searchParams;
  let q = db().from("v_facility_position").select(FACILITY_COLS);
  if (sp.status) q = q.eq("status", sp.status); else q = q.neq("status", "CANCELLED");
  if (sp.ftype) q = q.eq("facility_type", sp.ftype);
  if (sp.ccy) q = q.eq("currency_code", sp.ccy);
  if (sp.party) q = q.eq("related_party_id", sp.party);
  if (sp.q) q = q.or(`party_name.ilike.%${sp.q}%,agreement_number.ilike.%${sp.q}%,short_name.ilike.%${sp.q}%`);
  if (sp.closable) q = q.eq("status", "ACTIVE").eq("outstanding_amount", 0).gt("total_drawn_amount", 0);
  const { data } = await q.order("agreement_number");
  const rows = (data ?? []) as unknown as Facility[];
  const { data: parties } = await db().from("related_party").select("id, short_name, party_name").eq("is_deleted", false).order("party_name");
  const canWrite = hasPerm(s, "facility.write");
  const canTxn = hasPerm(s, "transaction.write");
  const noi = canTxn ? await pendingNoi() : 0;
  const ccys = [...new Set(rows.map((r) => r.currency_code))].sort().reverse();
  const tot = (c: string, k: "plafond_amount" | "outstanding_amount" | "undrawn_amount") =>
    rows.filter((r) => r.currency_code === c).reduce((a, r) => a.plus(r[k]), new Decimal(0)).toFixed(4);

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Intercompany Loan" }, { label: "Fasilitas" }]}
        title="Fasilitas Intercompany"
        actions={
          <>
            <a href={`/api/export/facilities?${new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][])}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas"><Download size={16} /> Download</a>
            {canTxn && (
              <>
                <form action={syncClearingAction}><input type="hidden" name="back" value="/intercompany/facilities" /><SubmitButton variant="outline" pendingText="Menarik…"><RefreshCw size={15} /> Sync SAP Clearing</SubmitButton></form>
                <form action={syncNoiAction}><input type="hidden" name="back" value="/intercompany/facilities" /><SubmitButton variant="warning" pendingText="Menarik…"><RefreshCw size={15} /> Sync NOI PamaFix{noi > 0 ? ` (${noi})` : ""}</SubmitButton></form>
              </>
            )}
            {canWrite && <LinkButton href="/intercompany/facilities/new"><Plus size={16} /> Fasilitas Baru</LinkButton>}
          </>
        }
      />
      {noi > 0 && (
        <div className="mb-5">
          <Notice tone="purple" title={`${noi} NOI dari PamaFix PTP siap ditarik`}>
            NOI berstatus <i>verified waiting payment</i> akan masuk sebagai transaksi drawdown <b>DRAFT</b> — tidak langsung final. Periksa angkanya lalu verifikasi.
          </Notice>
        </div>
      )}
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Suspense><SearchBox placeholder="Cari nomor agreement atau perusahaan" /></Suspense>
          <Suspense>
            <FilterSelect name="status" label="Status" allLabel="Semua" options={["DRAFT", "ACTIVE", "EXPIRED", "CLOSED", "CANCELLED"].map((v) => ({ value: v, label: v }))} />
            <FilterSelect name="party" label="Perusahaan" options={(parties ?? []).map((p) => ({ value: p.id, label: p.short_name ?? p.party_name }))} />
            <FilterSelect name="ftype" label="Jenis" options={[{ value: "REVOLVING", label: "Revolving" }, { value: "TERM_LOAN", label: "Term Loan" }]} />
            <FilterSelect name="ccy" label="Mata uang" options={[{ value: "USD", label: "USD" }, { value: "IDR", label: "IDR" }]} />
          </Suspense>
        </div>
        <TableWrap className="border-0">
          <table className="tbl">
            <thead>
              <tr>
                <th>No. Agreement</th><th>Perusahaan</th><th>Jenis</th><th className="r">Plafon</th><th className="r">Outstanding</th>
                <th className="r">Undrawn</th><th>Utilisasi</th><th>Benchmark + Margin</th><th>Periode</th><th>Status</th><th className="c">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id} className={cx(f.status === "DRAFT" && "[&>td]:bg-[#fafafa] text-ink-2")}>
                  <td><Link href={`/intercompany/facilities/${f.id}`} className="font-semibold text-pama-blue hover:underline">{f.agreement_number}</Link></td>
                  <td>{f.short_name ?? f.party_name}<span className="block text-[12px] text-muted">{f.party_name}</span></td>
                  <td>{FACILITY_TYPE_LABEL[f.facility_type]}</td>
                  <td className="r">{f.currency_code} {money(f.plafond_amount)}</td>
                  <td className="r">{money(f.outstanding_amount)}</td>
                  <td className="r">{money(f.undrawn_amount)}</td>
                  <td><UtilBar pct={Number(f.utilization_pct)} /></td>
                  <td className="whitespace-nowrap">{BENCHMARK_LABEL[f.benchmark_type]} + {pct(f.margin_rate, 2)}</td>
                  <td className="whitespace-nowrap text-[13px]">{date(f.start_date)} – {date(f.end_date)}</td>
                  <td className="space-y-1">
                    <StatusBadge status={f.status} />
                    {f.status === "ACTIVE" && f.days_to_expiry < 90 && f.days_to_expiry >= 0 && <Badge tone="yellow">Jatuh tempo {f.days_to_expiry} hari</Badge>}
                    {f.status === "ACTIVE" && f.days_to_expiry < 0 && <Badge tone="red">Kadaluarsa</Badge>}
                  </td>
                  <td className="c whitespace-nowrap text-[13px]">
                    <Link href={`/intercompany/facilities/${f.id}`} className="text-pama-blue hover:underline">Detail</Link>
                    {f.status !== "DRAFT" && <> · <Link href={`/intercompany/facilities/${f.id}?tab=kertas-kerja`} className="text-pama-blue hover:underline">Kertas Kerja</Link></>}
                  </td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                {ccys.map((c) => (
                  <tr key={c}>
                    <td colSpan={3}>TOTAL {c}</td>
                    <td className="r">{c} {money(tot(c, "plafond_amount"))}</td>
                    <td className="r">{money(tot(c, "outstanding_amount"))}</td>
                    <td className="r">{money(tot(c, "undrawn_amount"))}</td>
                    <td colSpan={5} />
                  </tr>
                ))}
              </tfoot>
            )}
          </table>
          {rows.length === 0 && <Empty title="Belum ada fasilitas">{canWrite ? "Buat fasilitas baru — gate Borrowing & BoC Approval dilalui lebih dulu." : "Ubah filter pencarian."}</Empty>}
        </TableWrap>
      </Card>
    </>
  );
}

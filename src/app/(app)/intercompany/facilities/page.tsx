import type { Metadata } from "next";
import Link from "next/link";
import { Fragment, Suspense } from "react";
import Decimal from "decimal.js";
import { Download, Link2, Plus, RefreshCw } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { FACILITY_COLS, type Facility } from "@/lib/data/cols";
import { pendingNoi } from "@/lib/data/tasks";
import { today } from "@/lib/today";
import { BENCHMARK_LABEL, date, FACILITY_TYPE_LABEL, money, pct, PARTY_TYPE_LABEL } from "@/lib/format";
import { Badge, Card, cx, Empty, LinkButton, Notice, PageHeader, StatusBadge, TableWrap } from "@/components/ui";
import { FilterSelect, PrintButton, SearchBox, SubmitButton } from "@/components/ui/client";
import { UtilBar } from "@/components/charts";
import { syncClearingAction, syncNoiAction } from "../actions";
import { loadOutsideRows, showsOutsideRows } from "../summarize/outside";
import { CompanyGroup } from "./company-group";
import { AMENDMENT_COLS, amendmentChange, type Amendment } from "./amendment-change";

export const metadata: Metadata = { title: "Fasilitas" };

type Amounts = { currency: string; plafond: string; outstanding: string; undrawn: string };

const KEYS = ["plafond", "outstanding", "undrawn"] as const;

function totalsByCurrency(rows: Amounts[]): Amounts[] {
  return [...new Set(rows.map((r) => r.currency))].sort().reverse().map((currency) => {
    const sum = (k: (typeof KEYS)[number]) => rows.filter((r) => r.currency === currency).reduce((a, r) => a.plus(r[k]), new Decimal(0)).toFixed(4);
    return { currency, plafond: sum("plafond"), outstanding: sum("outstanding"), undrawn: sum("undrawn") };
  });
}

function TotalCells({ rows }: { rows: Amounts[] }) {
  const totals = totalsByCurrency(rows);
  return (
    <>
      {KEYS.map((k) => (
        <td key={k} className="r font-semibold">{totals.map((t) => <div key={t.currency}>{`${t.currency} ${money(t[k])}`}</div>)}</td>
      ))}
      <td colSpan={4} />
    </>
  );
}

const amountsOf = (f: Facility): Amounts => ({ currency: f.currency_code, plafond: f.plafond_amount, outstanding: f.outstanding_amount, undrawn: f.undrawn_amount });

export default async function FacilitiesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await pageGuard("facility.read");
  const sp = await searchParams;
  const status = sp.status === "all" ? undefined : sp.status;
  let q = db().from("v_facility_position").select(FACILITY_COLS);
  if (status) q = q.eq("status", status); else q = q.neq("status", "CANCELLED");
  if (sp.ftype) q = q.eq("facility_type", sp.ftype);
  if (sp.ccy) q = q.eq("currency_code", sp.ccy);
  if (sp.party) q = q.eq("related_party_id", sp.party);
  if (sp.ptype) q = q.eq("party_type", sp.ptype);
  if (sp.segment) q = q.eq("segment", sp.segment);
  if (sp.q) q = q.or(`party_name.ilike.%${sp.q}%,agreement_number.ilike.%${sp.q}%,short_name.ilike.%${sp.q}%`);
  if (sp.closable) q = q.eq("status", "ACTIVE").eq("outstanding_amount", 0).gt("total_drawn_amount", 0);
  const { data } = await q.order("agreement_number");
  const rows = (data ?? []) as unknown as Facility[];
  const [{ data: parties }, amendments] = await Promise.all([
    db().from("related_party").select("id, short_name, party_name").eq("is_deleted", false).order("party_name"),
    db().from("facility_amendment").select(AMENDMENT_COLS).in("facility_id", rows.map((f) => f.id)).order("amendment_no"),
  ]);
  const amendmentsOf = (id: string) => ((amendments.data ?? []) as unknown as (Amendment & { facility_id: string })[]).filter((a) => a.facility_id === id);
  const outside = showsOutsideRows(sp) ? await loadOutsideRows(s.role, { ccy: sp.ccy, q: sp.q }, today()) : [];
  const companies = [...new Set(rows.map((f) => f.related_party_id))]
    .map((id) => ({ id, facilities: rows.filter((f) => f.related_party_id === id) }))
    .sort((a, b) => a.facilities[0].party_name.localeCompare(b.facilities[0].party_name));
  const opened = Boolean(sp.q || sp.party);
  const groupKey = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "ok" && k !== "err") as [string, string][]).toString();
  const canWrite = hasPerm(s, "facility.write");
  const canTxn = hasPerm(s, "transaction.write");
  const noi = canTxn ? await pendingNoi() : 0;
  const all: Amounts[] = [...rows.map(amountsOf), ...outside];

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Intercompany Loan" }, { label: "Fasilitas" }]}
        title="Fasilitas Intercompany"
        actions={
          <>
            <a href={`/api/export/facilities?${groupKey}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas"><Download size={16} /> Excel</a>
            <PrintButton label="PDF" />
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
        <div className="mb-4 flex flex-wrap items-center gap-3 no-print">
          <Suspense><SearchBox placeholder="Cari perusahaan atau nomor agreement" /></Suspense>
          <Suspense>
            <FilterSelect name="party" label="Perusahaan" options={(parties ?? []).map((p) => ({ value: p.id, label: p.short_name ?? p.party_name }))} />
            <FilterSelect name="ptype" label="Tipe" options={[{ value: "SUBSIDIARY", label: "Subsidiary" }, { value: "ASSOCIATE", label: "Associate" }]} />
            <FilterSelect name="segment" label="Segmen" options={[{ value: "MINING_CONTRACTOR", label: "Mining Contractor" }, { value: "COAL_TRADER", label: "Coal Trader" }]} />
            <FilterSelect name="ftype" label="Jenis" options={[{ value: "REVOLVING", label: "Revolving" }, { value: "TERM_LOAN", label: "Term Loan" }]} />
            <FilterSelect name="status" label="Status" allLabel="Semua" options={["DRAFT", "ACTIVE", "EXPIRED", "CLOSED", "CANCELLED"].map((v) => ({ value: v, label: v }))} />
            <FilterSelect name="ccy" label="Mata uang" options={[{ value: "USD", label: "USD" }, { value: "IDR", label: "IDR" }]} />
            <FilterSelect name="ext" label="Non-PAMA" allLabel="Termasuk" options={[{ value: "0", label: "Tidak termasuk" }]} />
          </Suspense>
        </div>
        <TableWrap className="border-0">
          <table className="tbl">
            <thead>
              <tr>
                <th>No. Agreement</th><th>Jenis</th><th className="r">Plafon</th><th className="r">Outstanding</th>
                <th className="r">Undrawn</th><th>Utilisasi</th><th>Benchmark + Margin</th><th>Periode</th><th>Status</th>
              </tr>
            </thead>
            {companies.map(({ id, facilities }) => (
              <CompanyGroup key={`${id}|${groupKey}`} name={facilities[0].party_name} defaultOpen={opened}
                sub={`BP ${facilities[0].sap_party_number} · ${PARTY_TYPE_LABEL[facilities[0].party_type ?? ""] ?? "—"} · ${facilities.length} agreement`}
                totals={<TotalCells rows={facilities.map(amountsOf)} />}>
                {facilities.map((f) => (
                  <Fragment key={f.id}>
                    <tr className={cx(f.status === "DRAFT" && "[&>td]:bg-[#fafafa] text-ink-2")}>
                      <td className="pl-9"><Link href={`/intercompany/facilities/${f.id}`} className="font-semibold text-pama-blue hover:underline">{f.agreement_number}</Link></td>
                      <td>{FACILITY_TYPE_LABEL[f.facility_type]}</td>
                      <td className="r">{`${f.currency_code} ${money(f.plafond_amount)}`}</td>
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
                    </tr>
                    {amendmentsOf(f.id).map((a) => (
                      <tr key={a.id} className="text-[13px] text-ink-2">
                        <td className="pl-14">└ <Link href={`/intercompany/facilities/${f.id}?tab=riwayat`} className="hover:text-pama-blue">{`Amandemen ${a.amendment_no}`}</Link></td>
                        <td colSpan={8}>{amendmentChange(a)} · {date(a.amendment_date)}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </CompanyGroup>
            ))}
            {outside.length > 0 && (
              <CompanyGroup key={`outside|${groupKey}`} name="Di luar PAMA" sub={`${outside.length} pinjaman antar anak perusahaan`} defaultOpen={opened}
                totals={<TotalCells rows={outside} />}>
                {outside.map((x) => (
                  <tr key={x.id}>
                    <td className="pl-9">{`${x.lender} → ${x.borrower}`}</td>
                    <td><Badge tone="purple"><Link2 size={12} /> Ext</Badge></td>
                    <td className="r">{`${x.currency} ${money(x.plafond)}`}</td>
                    <td className="r">{money(x.outstanding)}</td>
                    <td className="r">{money(x.undrawn)}</td>
                    <td><UtilBar pct={x.utilization} /></td>
                    <td>—</td>
                    <td className="whitespace-nowrap text-[13px]">s.d. {date(x.maturity)}</td>
                    <td className="space-y-1">
                      <StatusBadge status="ACTIVE" />
                      {x.days !== null && x.days < 0 && <Badge tone="red">Kadaluarsa</Badge>}
                      {x.days !== null && x.days >= 0 && x.days < 90 && <Badge tone="yellow">Jatuh tempo {x.days} hari</Badge>}
                    </td>
                  </tr>
                ))}
              </CompanyGroup>
            )}
            {all.length > 0 && (
              <tfoot>
                {totalsByCurrency(all).map((t) => (
                  <tr key={t.currency}>
                    <td colSpan={2}>{`TOTAL ${t.currency}`}</td>
                    <td className="r">{`${t.currency} ${money(t.plafond)}`}</td>
                    <td className="r">{money(t.outstanding)}</td>
                    <td className="r">{money(t.undrawn)}</td>
                    <td colSpan={4} />
                  </tr>
                ))}
              </tfoot>
            )}
          </table>
          {all.length === 0 && <Empty title="Belum ada fasilitas">{canWrite ? "Buat fasilitas baru — gate Borrowing & BoC Approval dilalui lebih dulu." : "Ubah filter pencarian."}</Empty>}
        </TableWrap>
        <p className="mt-3 text-[12.5px] text-muted">
          Klik nama perusahaan untuk melihat agreement-nya. Outstanding dan undrawn dihitung dari transaksi terposting.
        </p>
      </Card>
    </>
  );
}

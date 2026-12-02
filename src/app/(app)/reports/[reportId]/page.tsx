import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Decimal from "decimal.js";
import { Download } from "lucide-react";
import { pageGuard } from "@/lib/session";
import { reportById, type ReportFilter } from "@/lib/reports";
import { db } from "@/lib/supabase/server";
import { today } from "@/lib/today";
import { date, money, pct } from "@/lib/format";
import { Card, cx, Empty, inputCls, Label, Notice, PageHeader, TableWrap } from "@/components/ui";
import { PrintButton } from "@/components/ui/client";

export const metadata: Metadata = { title: "Laporan" };

export default async function ReportPage({ params, searchParams }: { params: Promise<{ reportId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await pageGuard("facility.read");
  const { reportId } = await params;
  const sp = await searchParams;
  const def = reportById(reportId);
  if (!def) notFound();
  const f: ReportFilter = { from: sp.from, to: sp.to, party: sp.party, ccy: sp.ccy, facility: sp.facility, asOf: sp.asOf, status: sp.status };
  const missing = (def.required ?? []).filter((k) => !f[k]);
  const run = sp.run === "1" && missing.length === 0;
  const res = run ? await def.run(f) : null;
  const [{ data: parties }, { data: facs }] = await Promise.all([
    db().from("related_party").select("id, party_name").eq("is_deleted", false).order("party_name"),
    db().from("loan_facility").select("id, agreement_number").eq("is_deleted", false).neq("status", "CANCELLED").order("agreement_number"),
  ]);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
  const cell = (type: string | undefined, v: unknown) => {
    if (v === null || v === undefined || v === "") return "—";
    if (type === "money") return money(String(v));
    if (type === "rate") return pct(String(v));
    if (type === "pct") return `${Number(v).toLocaleString("id-ID", { maximumFractionDigits: 2 })}%`;
    if (type === "date") return date(String(v).slice(0, 10));
    return String(v);
  };

  return (
    <>
      <PageHeader crumbs={[{ label: "Laporan", href: "/reports" }, { label: def.id }]} back="/reports" title={`${def.id} — ${def.name}`}
        actions={res && (
          <>
            {def.formats.includes("xlsx") && <a href={`/api/export/report/${def.id}?${qs}`} className="inline-flex h-10 items-center gap-2 rounded-lg bg-pama-green px-4 text-[14px] font-medium text-white hover:brightness-95"><Download size={16} /> Excel</a>}
            {def.formats.includes("pdf") && <PrintButton label="PDF" />}
          </>
        )} />
      <p className="mb-4 max-w-3xl text-[14px] text-ink-2 no-print">{def.desc} Pemakai utama: {def.audience}.</p>
      <Card className="mb-5 p-5 no-print">
        <form className="flex flex-wrap items-end gap-4">
          <input type="hidden" name="run" value="1" />
          {def.filters.includes("facility") && (
            <div className="min-w-[220px]"><Label required={def.required?.includes("facility")}>Fasilitas</Label>
              <select name="facility" defaultValue={sp.facility} className={inputCls}><option value="">— pilih —</option>{(facs ?? []).map((x) => <option key={x.id} value={x.id}>{x.agreement_number}</option>)}</select></div>
          )}
          {def.filters.includes("from") && <div><Label required={def.required?.includes("from")}>Dari</Label><input type="date" name="from" defaultValue={sp.from} className={cx(inputCls, "w-auto")} /></div>}
          {def.filters.includes("to") && <div><Label required={def.required?.includes("to")}>Sampai</Label><input type="date" name="to" defaultValue={sp.to} className={cx(inputCls, "w-auto")} /></div>}
          {def.filters.includes("asOf") && <div><Label>Posisi per</Label><input type="date" name="asOf" defaultValue={sp.asOf ?? today()} className={cx(inputCls, "w-auto")} /></div>}
          {def.filters.includes("party") && (
            <div className="min-w-[220px]"><Label>Related party</Label>
              <select name="party" defaultValue={sp.party} className={inputCls}><option value="">Semua</option>{(parties ?? []).map((p) => <option key={p.id} value={p.id}>{p.party_name}</option>)}</select></div>
          )}
          {def.filters.includes("ccy") && <div><Label required={def.required?.includes("ccy")}>Mata uang</Label><select name="ccy" defaultValue={sp.ccy} className={cx(inputCls, "w-auto")}><option value="">Semua</option><option>USD</option><option>IDR</option></select></div>}
          {def.filters.includes("status") && <div><Label>Status</Label><select name="status" defaultValue={sp.status} className={cx(inputCls, "w-auto")}><option value="">Semua</option><option value="ACTIVE">Aktif</option><option value="DRAFT">Draft</option><option value="CLOSED">Ditutup</option></select></div>}
          <button className="h-10 rounded-lg bg-pama-blue px-5 text-[14px] font-medium text-white hover:bg-pama-blue-700">Jalankan</button>
        </form>
        {sp.run === "1" && missing.length > 0 && <p className="mt-3 text-[13px] text-pama-red">Isi filter wajib: {missing.join(", ")}.</p>}
      </Card>

      {res && (
        <>
          <div className="mb-3 hidden print:block">
            <h1 className="text-[18px] font-bold">{def.id} — {def.name}</h1>
            <p className="text-[12px]">Filter: {qs || "—"} · dicetak {new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</p>
          </div>
          {res.note && <div className="mb-4"><Notice tone="yellow">{res.note}</Notice></div>}
          <Card className="p-5">
            <div className="mb-3 text-[13px] text-muted no-print">{res.rows.length.toLocaleString("id-ID")} baris · pratinjau menampilkan maksimal 200 baris; unduhan memuat seluruhnya.</div>
            <TableWrap className="border-0">
              <table className="tbl text-[12.5px]">
                <thead><tr>{res.columns.map((c) => <th key={c.key} className={["money", "rate", "pct", "int"].includes(c.type ?? "") ? "r" : ""}>{c.group ? `${c.group} · ` : ""}{c.header}</th>)}</tr></thead>
                <tbody>
                  {res.rows.slice(0, 200).map((r, i) => (
                    <tr key={i}>{res.columns.map((c) => <td key={c.key} className={["money", "rate", "pct", "int"].includes(c.type ?? "") ? "r" : "max-w-[380px] truncate"}>{cell(c.type, r[c.key])}</td>)}</tr>
                  ))}
                </tbody>
                {res.totals && res.rows.length > 0 && (
                  <tfoot><tr>{res.columns.map((c, i) => (
                    <td key={c.key} className={res.totals!.includes(c.key) ? "r" : ""}>
                      {i === 0 ? "TOTAL" : res.totals!.includes(c.key) ? money(res.rows.reduce((a, r) => a.plus(r[c.key] ? String(r[c.key]) : 0), new Decimal(0)).toFixed(4)) : ""}
                    </td>
                  ))}</tr></tfoot>
                )}
              </table>
              {!res.rows.length && <Empty title="Tidak ada data untuk filter ini" />}
            </TableWrap>
            {res.totals && ccyMixed(res.rows) && <p className="mt-2 text-[12.5px] text-pama-red">Baris memuat lebih dari satu mata uang — filter mata uang agar total bermakna.</p>}
          </Card>
        </>
      )}
      {!res && sp.run !== "1" && <Empty title="Isi filter lalu klik Jalankan" />}
    </>
  );
}

function ccyMixed(rows: Record<string, unknown>[]) {
  return new Set(rows.map((r) => r.ccy).filter(Boolean)).size > 1;
}

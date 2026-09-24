import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Download, Plus, Trash2 } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { RATE_COLS } from "@/lib/data/cols";
import { BENCHMARK_LABEL, date, pct } from "@/lib/format";
import { Badge, Card, cx, Empty, inputCls, Label, Notice, PageHeader, Pager, TableWrap } from "@/components/ui";
import { ActionDialog, FilterSelect } from "@/components/ui/client";
import { deleteRate, saveRate } from "../actions";
import { RateImportDialog } from "./import-dialog";

export const metadata: Metadata = { title: "Reference Rate" };
const PAGE = 50;

type Rate = { id: string; benchmark_type: string; rate_based_date: string; source_note: string | null; tenor_1m: string | null; tenor_3m: string | null; tenor_6m: string | null; tenor_1y: string | null };

export default async function RatesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await pageGuard("rate.read");
  const sp = await searchParams;
  const bench = sp.benchmark ?? "TERM_SOFR";
  const page = Math.max(1, Number(sp.page) || 1);
  let q = db().from("reference_rate").select(RATE_COLS, { count: "exact" }).eq("is_deleted", false).eq("benchmark_type", bench);
  if (sp.from) q = q.gte("rate_based_date", sp.from);
  if (sp.to) q = q.lte("rate_based_date", sp.to);
  if (sp.gaps) q = q.or("tenor_1m.is.null,tenor_3m.is.null,tenor_6m.is.null,tenor_1y.is.null");
  const { data, count } = await q.order("rate_based_date", { ascending: sp.dir === "asc" }).range((page - 1) * PAGE, page * PAGE - 1);
  const rows = (data ?? []) as unknown as Rate[];
  const canWrite = hasPerm(s, "rate.write");
  const qs = (patch: Record<string, string | undefined>) =>
    "/master/reference-rates?" + new URLSearchParams(Object.entries({ ...sp, ...patch }).filter(([k, v]) => v && k !== "ok" && k !== "err") as [string, string][]).toString();
  const cell = (v: string | null) => v === null ? <span className="text-line-strong" title="NULL — belum tersedia (bukan nol)">—</span> : pct(v);

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Master Data" }, { label: "Reference Rate" }]}
        title="Reference Rate"
        actions={
          <>
            <a href={`/api/export/reference-rates?${new URLSearchParams({ benchmark: bench, ...(sp.from ? { from: sp.from } : {}), ...(sp.to ? { to: sp.to } : {}) })}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas">
              <Download size={16} /> Download
            </a>
            {canWrite && <RateImportDialog />}
            {canWrite && (
              <ActionDialog trigger={<><Plus size={16} /> Tambah Rate</>} title="Tambah Rate" confirmLabel="Simpan" action={saveRate}
                description="Isi dalam DESIMAL (5,33352% → 0.0533352). Tenor yang belum tersedia dikosongkan — kosong berarti NULL, bukan nol.">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label required>Benchmark</Label>
                    <select name="benchmark_type" defaultValue={bench} className={inputCls}>
                      <option value="TERM_SOFR">Term SOFR (USD)</option>
                      <option value="INDONIA">INDONIA (IDR)</option>
                      <option value="LIBOR">LIBOR (historis)</option>
                    </select>
                  </div>
                  <div><Label required>Rate Based Date</Label><input type="date" name="rate_based_date" required className={inputCls} /></div>
                  {["1m", "3m", "6m", "1y"].map((t) => (
                    <div key={t}><Label>Tenor {t.toUpperCase()}</Label><input name={`tenor_${t}`} inputMode="decimal" placeholder="0.0533352" className={cx(inputCls, "font-mono")} /></div>
                  ))}
                  <div className="sm:col-span-2"><Label>Sumber kutipan</Label><input name="source_note" className={inputCls} placeholder="CME Term SOFR — screenshot Bloomberg 24 Sep 2026" /></div>
                </div>
              </ActionDialog>
            )}
          </>
        }
      />

      <div className="mb-5 grid gap-3 lg:grid-cols-2">
        <Notice tone="blue" title="NULL ≠ 0">
          Sel “—” berarti rate <b>belum tersedia</b>; sistem mencari mundur ke tanggal sebelumnya (backward-fill). Angka 0 berarti rate memang nol.
          Menyamakan keduanya menghasilkan bunga nol pada hari libur bursa.
        </Notice>
        <Notice tone="gray" title="Aturan pemakaian rate">
          Tenor dipilih dari jumlah hari transaksi (≤ 31 hari → 1M; ≤ 92 → 3M; ≤ 183 → 6M; selebihnya 1Y). Rate Based Date = 2 hari kerja sebelum pencairan.
          {bench === "INDONIA" && <b className="mt-1 block text-pama-red">Data INDONIA di seeder adalah DUMMY — ganti dengan kutipan resmi Bank Indonesia.</b>}
        </Notice>
      </div>

      <Card className="p-5">
        <form className="mb-4 flex flex-wrap items-end gap-3" action="/master/reference-rates">
          <Suspense>
            <FilterSelect name="benchmark" label="Benchmark" allLabel="Term SOFR" options={[{ value: "INDONIA", label: "INDONIA" }, { value: "LIBOR", label: "LIBOR" }]} />
          </Suspense>
          <input type="hidden" name="benchmark" value={bench} />
          <label className="text-[13.5px] text-ink-2">Dari <input type="date" name="from" defaultValue={sp.from} className={cx(inputCls, "w-auto")} /></label>
          <label className="text-[13.5px] text-ink-2">Sampai <input type="date" name="to" defaultValue={sp.to} className={cx(inputCls, "w-auto")} /></label>
          <button className="h-10 rounded-lg border border-line-strong px-4 text-[14px] hover:bg-canvas">Terapkan</button>
          <Link href={qs({ gaps: sp.gaps ? undefined : "1", page: undefined })} className={cx("rounded-lg border px-3 py-2 text-[13.5px]", sp.gaps ? "border-pama-yellow bg-pama-yellow-50" : "border-line-strong text-ink-2 hover:bg-canvas")}>
            {sp.gaps ? "✓ " : ""}Hanya yang ada tenor kosong
          </Link>
        </form>
        <TableWrap className="border-0">
          <table className="tbl">
            <thead>
              <tr>
                <th>Benchmark</th>
                <th><Link href={qs({ dir: sp.dir === "asc" ? "desc" : "asc" })}>Rate Based Date {sp.dir === "asc" ? "↑" : "↓"}</Link></th>
                <th className="r">1M</th><th className="r">3M</th><th className="r">6M</th><th className="r">1Y</th>
                <th>Sumber</th>
                {canWrite && <th className="c">Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><Badge tone={r.benchmark_type === "LIBOR" ? "gray" : r.benchmark_type === "INDONIA" ? "orange" : "blue"}>{BENCHMARK_LABEL[r.benchmark_type]}</Badge></td>
                  <td>{date(r.rate_based_date)}</td>
                  <td className="r font-mono text-[13px]">{cell(r.tenor_1m)}</td>
                  <td className="r font-mono text-[13px]">{cell(r.tenor_3m)}</td>
                  <td className="r font-mono text-[13px]">{cell(r.tenor_6m)}</td>
                  <td className="r font-mono text-[13px]">{cell(r.tenor_1y)}</td>
                  <td className="max-w-[260px] truncate text-[12.5px] text-muted">{r.source_note}</td>
                  {canWrite && (
                    <td className="c">
                      <ActionDialog trigger={<Trash2 size={14} />} triggerVariant="ghost" triggerSize="sm" variant="danger" title="Hapus rate?"
                        description={`Rate ${BENCHMARK_LABEL[r.benchmark_type]} ${date(r.rate_based_date)} akan di-soft delete. Ditolak bila sudah dipakai transaksi.`}
                        action={deleteRate} hidden={{ id: r.id, back: qs({}) }} confirmLabel="Hapus" />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <Empty title="Tidak ada rate pada rentang ini" />}
        </TableWrap>
        <Pager page={page} pageSize={PAGE} total={count ?? 0} hrefFor={(p) => qs({ page: String(p) })} />
      </Card>
    </>
  );
}

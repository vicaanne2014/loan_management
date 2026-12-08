import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Download, Pencil, RefreshCw, Upload } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { dateTime, PARTY_TYPE_LABEL, SEGMENT_LABEL } from "@/lib/format";
import { Badge, Card, cx, Empty, LinkButton, Notice, PageHeader, Pager, TableWrap } from "@/components/ui";
import { FilterSelect, SearchBox, SubmitButton } from "@/components/ui/client";
import { syncSap } from "../actions";

export const metadata: Metadata = { title: "Related Party" };
const PAGE = 50;

export default async function RelatedPartiesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await pageGuard("master.read");
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const sort = ["party_name", "sap_party_number", "segment", "party_type", "ownership_pct"].includes(sp.sort ?? "") ? sp.sort! : "party_name";
  const asc = sp.dir !== "desc";

  let q = db().from("related_party").select("*, loan_facility(count)", { count: "exact" }).eq("is_deleted", false);
  if (sp.q) q = q.or(`party_name.ilike.%${sp.q}%,sap_party_number.ilike.%${sp.q}%,short_name.ilike.%${sp.q}%`);
  if (sp.type) q = q.eq("party_type", sp.type);
  if (sp.segment) q = q.eq("segment", sp.segment);
  if (sp.status !== "all") q = q.eq("is_active", sp.status !== "inactive");
  if (sp.incomplete) q = q.or("segment.is.null,party_type.is.null");
  const { data, count } = await q.order(sort, { ascending: asc }).range((page - 1) * PAGE, page * PAGE - 1);
  const rows = data ?? [];
  const { data: lastSync } = await db().from("job_run").select("finished_at, message, status").eq("job_name", "SyncSapRelatedPartyJob").order("started_at", { ascending: false }).limit(1).maybeSingle();
  const canWrite = hasPerm(s, "master.write");

  const qs = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ ...sp, ...patch }).filter(([k, v]) => v && k !== "ok" && k !== "err") as [string, string][]);
    return `/master/related-parties?${p.toString()}`;
  };
  const th = (key: string, label: string, cls = "") => (
    <th className={cls}>
      <Link href={qs({ sort: key, dir: sort === key && asc ? "desc" : "asc", page: undefined })} className="hover:text-pama-blue">
        {label} {sort === key ? (asc ? "↑" : "↓") : ""}
      </Link>
    </th>
  );

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Master Data" }, { label: "Related Party" }]}
        title="Related Party"
        actions={
          <>
            <a href={`/api/export/related-parties?${new URLSearchParams(sp as Record<string, string>).toString()}`} className="inline-flex h-8 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas">
              <Download size={16} /> Download
            </a>
            {canWrite && (
              <>
                <LinkButton href="/master/related-parties/upload" variant="warning"><Upload size={16} /> Lengkapi Massal</LinkButton>
                <form action={syncSap}>
                  <SubmitButton pendingText="Menyinkronkan…"><RefreshCw size={16} /> Sync SAP</SubmitButton>
                </form>
              </>
            )}
          </>
        }
      />

      <div className="mb-5">
        <Notice tone="blue">
          <b>Data berasal dari SAP.</b> Related party baru didaftarkan di SAP, lalu masuk ke LMS lewat sinkronisasi — tidak ada tombol Tambah atau Hapus di sini.
          LMS hanya melengkapi atribut yang tidak ada di SAP (segmen, tipe, kepemilikan, email PIC).
          {lastSync && (
            <span className="mt-1 block text-[13px]">
              Sinkronisasi terakhir: {dateTime(lastSync.finished_at)} · {lastSync.status === "SUCCESS" ? "✓" : "✗"} {lastSync.message}
            </span>
          )}
        </Notice>
      </div>

      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Suspense><SearchBox placeholder="Cari nama, singkatan, atau BP Number" /></Suspense>
          <Suspense>
            <FilterSelect name="type" label="Tipe" options={[{ value: "SUBSIDIARY", label: "Subsidiary" }, { value: "ASSOCIATE", label: "Associate" }]} />
            <FilterSelect name="segment" label="Segmen" options={[{ value: "MINING_CONTRACTOR", label: "Mining Contractor" }, { value: "COAL_TRADER", label: "Coal Trader" }]} />
            <FilterSelect name="status" label="Status" allLabel="Aktif" options={[{ value: "inactive", label: "Nonaktif" }, { value: "all", label: "Semua" }]} />
          </Suspense>
          <Link href={qs({ incomplete: sp.incomplete ? undefined : "1", page: undefined })} className={cx("inline-flex h-8 items-center rounded-lg border px-3 text-[13.5px]", sp.incomplete ? "border-pama-yellow bg-pama-yellow-50 text-pama-yellow-700" : "border-line-strong text-ink-2 hover:bg-canvas")}>
            {sp.incomplete ? "✓ " : ""}Hanya atribut belum lengkap
          </Link>
        </div>

        <TableWrap className="border-0">
          <table className="tbl">
            <thead>
              <tr>
                {th("sap_party_number", "BP Number")}
                {th("party_name", "Nama Related Party")}
                {th("segment", "Segmen")}
                {th("party_type", "Tipe")}
                {th("ownership_pct", "Kepemilikan", "r")}
                <th>Mata Uang</th>
                <th className="c">Fasilitas</th>
                <th>Status</th>
                <th className="c">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const fc = (r.loan_facility as { count: number }[])?.[0]?.count ?? 0;
                return (
                  <tr key={r.id} className={cx(!r.is_active && "text-muted")}>
                    <td className="font-mono text-[13px]">{r.sap_party_number}</td>
                    <td>
                      <Link href={`/master/related-parties/${r.id}`} className="font-medium text-ink hover:text-pama-blue">{r.party_name}</Link>
                      {r.short_name && <span className="ml-1.5 text-muted">({r.short_name})</span>}
                    </td>
                    <td>{r.segment ? SEGMENT_LABEL[r.segment] : <Badge tone="yellow">⚠ Belum lengkap</Badge>}</td>
                    <td>{r.party_type ? PARTY_TYPE_LABEL[r.party_type] : <Badge tone="yellow">⚠ Belum lengkap</Badge>}</td>
                    <td className="r">{r.ownership_pct !== null ? `${Number(r.ownership_pct).toLocaleString("id-ID")}%` : "—"}</td>
                    <td>{r.currency_code}</td>
                    <td className="c">{fc}</td>
                    <td className="space-x-1">
                      {r.is_active ? <Badge tone="green">Aktif</Badge> : <Badge>Nonaktif</Badge>}
                      {r.missing_in_sap && <Badge tone="red">Tidak ada di SAP</Badge>}
                    </td>
                    <td className="c">
                      {canWrite ? (
                        <Link href={`/master/related-parties/${r.id}/edit`} className="inline-flex items-center gap-1 text-[13px] text-pama-blue hover:underline">
                          <Pencil size={14} /> Lengkapi
                        </Link>
                      ) : (
                        <Link href={`/master/related-parties/${r.id}`} className="text-[13px] text-pama-blue hover:underline">Detail</Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && (
            <Empty title="Tidak ada related party yang cocok">Ubah kata kunci atau filter. Party baru didaftarkan di SAP lalu jalankan Sync SAP.</Empty>
          )}
        </TableWrap>
        <Pager page={page} pageSize={PAGE} total={count ?? 0} hrefFor={(p) => qs({ page: String(p) })} />
      </Card>
    </>
  );
}

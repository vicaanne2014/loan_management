import type { Metadata } from "next";
import { Suspense } from "react";
import { RefreshCw } from "lucide-react";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { dateTime } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, cx, Empty, Notice, PageHeader, TableWrap } from "@/components/ui";
import { FilterSelect, SubmitButton } from "@/components/ui/client";
import { retryIntegration } from "../actions";

export const metadata: Metadata = { title: "Monitoring Integrasi" };

const CONTRACTS = [
  { system: "PAMAFIX_PTP", name: "PamaFix PTP — NOI", endpoint: "GET /noi?status=VERIFIED_WAITING_PAYMENT", dir: "Masuk", freq: "15 menit", ok: false },
  { system: "PAMAFIX_OTC", name: "PamaFix OTC — invoice", endpoint: "POST /invoice · GET /invoice/{id}/status", dir: "Dua arah", freq: "Saat perlu · 2 jam", ok: false },
  { system: "PAMAFIX_AUTH", name: "PamaFix Auth — user & role", endpoint: "validasi token + m_user", dir: "Masuk", freq: "Per sesi · harian", ok: false },
  { system: "SAP_FI", name: "SAP FI/GL — clearing", endpoint: "BSAK / BKPF", dir: "Masuk", freq: "2 jam", ok: false },
  { system: "SAP_BP", name: "SAP BP — related party", endpoint: "LFA1 / KNA1", dir: "Masuk", freq: "Harian", ok: false },
  { system: "SAP_TCURR", name: "SAP — kurs", endpoint: "TCURR", dir: "Masuk", freq: "Harian", ok: false },
  { system: "SAP_ANLA", name: "SAP — fixed asset", endpoint: "ANLA", dir: "Masuk", freq: "Mingguan", ok: false },
  { system: "SMTP", name: "Email korporat", endpoint: "SMTP / Exchange relay", dir: "Keluar", freq: "Harian", ok: true },
];

export default async function Integrations({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await pageGuard("audit.read", ["TREASURY_ADMIN", "TREASURY_MANAGER", "AUDITOR", "SYSTEM_ADMIN"]);
  const sp = await searchParams;
  let q = db().from("integration_log").select("*").order("created_at", { ascending: false }).limit(200);
  if (sp.system) q = q.eq("system", sp.system);
  if (sp.status === "failed") q = q.eq("success", false);
  const { data } = await q;
  const { data: all } = await db().from("integration_log").select("system, success, created_at, duration_ms").order("created_at", { ascending: false }).limit(500);
  const latest = new Map<string, { success: boolean; created_at: string; duration_ms: number | null }>();
  for (const l of all ?? []) if (!latest.has(l.system)) latest.set(l.system, l);
  const isAdmin = s.role === "SYSTEM_ADMIN";

  return (
    <>
      <PageHeader crumbs={[{ label: "Administrasi" }, { label: "Monitoring Integrasi" }]} title="Monitoring Integrasi" />
      <div className="mb-5 grid gap-3 lg:grid-cols-2">
        <Notice tone="red" title="7 dari 8 kontrak integrasi belum dikonfirmasi">Nama tabel SAP (LFA1, TCURR, BSAK, ANLA) adalah asumsi pola standar; API PamaFix PTP/OTC belum ada dokumentasinya. Di aplikasi demo ini sistem sumber disimulasikan tabel ext_*.</Notice>
        <Notice tone="blue" title="Kegagalan integrasi tidak menghentikan aplikasi (AM-14)">Retry 2s → 4s → 8s, circuit breaker, lalu jalur input manual tetap tersedia dengan sumber MANUAL + alasan wajib.</Notice>
      </div>
      <Card className="mb-5">
        <CardHead title="Kesehatan Koneksi" />
        <CardBody>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {CONTRACTS.map((c) => {
              const l = latest.get(c.system);
              return (
                <div key={c.system} className={cx("rounded-xl border p-4", l && !l.success ? "border-[#f5c2c5] bg-pama-red-50/40" : "border-line")}>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 font-medium"><span className={cx("size-2.5 rounded-full", !l ? "bg-line-strong" : l.success ? "bg-pama-green" : "bg-pama-red")} />{c.name}</span>
                  </div>
                  <div className="mt-1 font-mono text-[11.5px] text-muted">{c.endpoint}</div>
                  <div className="mt-2 flex flex-wrap gap-1 text-[11.5px]"><Badge>{c.dir}</Badge><Badge>{c.freq}</Badge><Badge tone={c.ok ? "green" : "orange"}>{c.ok ? "Kontrak standar" : "Belum dikonfirmasi"}</Badge></div>
                  <div className="mt-2 text-[12px] text-ink-2">{l ? `Terakhir ${dateTime(l.created_at)} · ${l.duration_ms ?? "—"} ms` : "Belum pernah dipanggil"}</div>
                </div>
              );
            })}
          </div>
        </CardBody>
      </Card>
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap gap-3">
          <Suspense>
            <FilterSelect name="system" label="Sistem" options={CONTRACTS.map((c) => ({ value: c.system, label: c.name }))} />
            <FilterSelect name="status" label="Status" options={[{ value: "failed", label: "Hanya gagal" }]} />
          </Suspense>
        </div>
        <TableWrap className="border-0">
          <table className="tbl text-[13px]">
            <thead><tr><th>Waktu</th><th>Sistem</th><th>Endpoint</th><th>Arah</th><th>HTTP</th><th className="r">Durasi</th><th className="r">Record</th><th>Hasil</th>{isAdmin && <th />}</tr></thead>
            <tbody>
              {(data ?? []).map((l) => (
                <tr key={l.id}>
                  <td className="whitespace-nowrap">{dateTime(l.created_at)}</td>
                  <td>{l.system}</td>
                  <td className="font-mono text-[11.5px]">{l.endpoint}</td>
                  <td>{l.direction === "IN" ? "Masuk" : "Keluar"}</td>
                  <td>{l.status_code}</td>
                  <td className="r">{l.duration_ms ?? "—"} ms</td>
                  <td className="r">{l.records ?? "—"}</td>
                  <td>{l.success ? <Badge tone="green">Sukses</Badge> : <><Badge tone="red">Gagal</Badge><span className="block max-w-[360px] text-[11.5px] text-pama-red">{l.error}</span></>}</td>
                  {isAdmin && <td>{!l.success && <form action={retryIntegration}><input type="hidden" name="system" value={l.system} /><SubmitButton size="sm" variant="outline"><RefreshCw size={13} /> Retry</SubmitButton></form>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {!(data ?? []).length && <Empty title="Belum ada log integrasi" />}
        </TableWrap>
        <p className="mt-3 text-[12.5px] text-muted">Payload disimpan dengan masking data sensitif. Log berumur &gt; 12 bulan diarsipkan otomatis.</p>
      </Card>
    </>
  );
}

import type { Metadata } from "next";
import { Play } from "lucide-react";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { dateTime } from "@/lib/format";
import { Badge, Card, Notice, PageHeader, StatusBadge, TableWrap } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { runJobNow } from "../actions";

export const metadata: Metadata = { title: "Job Terjadwal" };

export default async function Jobs() {
  const s = await pageGuard("audit.read", ["AUDITOR", "SYSTEM_ADMIN"]);
  const [{ data: defs }, { data: runs }] = await Promise.all([
    db().from("job_definition").select("*").order("module").order("job_name"),
    db().from("job_run").select("*").order("started_at", { ascending: false }).limit(300),
  ]);
  const last = (n: string) => (runs ?? []).find((r) => r.job_name === n);
  const isAdmin = s.role === "SYSTEM_ADMIN";
  return (
    <>
      <PageHeader crumbs={[{ label: "Administrasi" }, { label: "Job Terjadwal" }]} title="Job Terjadwal" />
      <div className="mb-5">
        <Notice tone="blue">
          Jadwal dalam zona waktu WIB. Pada demo ini job dijalankan manual lewat tombol; di produksi dipicu scheduler (mis. Supabase Cron / pg_cron memanggil endpoint yang sama).
          <b className="ml-1">DailyPenaltyCalculationJob tidak dibangun</b> — tidak ada mekanisme penalti.
        </Notice>
      </div>
      <Card className="p-5">
        <TableWrap className="border-0">
          <table className="tbl text-[13.5px]">
            <thead><tr><th>Job</th><th>Modul</th><th>Cron</th><th>Fungsi</th><th>Terakhir jalan</th><th>Hasil</th>{isAdmin && <th />}</tr></thead>
            <tbody>
              {(defs ?? []).map((d) => {
                const r = last(d.job_name);
                return (
                  <tr key={d.job_name}>
                    <td className="font-mono text-[12.5px] font-medium">{d.job_name}</td>
                    <td><Badge>{d.module}</Badge></td>
                    <td className="font-mono text-[12px]">{d.cron}</td>
                    <td className="max-w-[300px] text-ink-2">{d.description}</td>
                    <td className="whitespace-nowrap">{r ? dateTime(r.started_at) : "—"}</td>
                    <td>{r ? <><StatusBadge status={r.status} /><span className="block max-w-[320px] text-[12px] text-muted">{r.message}</span></> : "—"}</td>
                    {isAdmin && <td><form action={runJobNow}><input type="hidden" name="job" value={d.job_name} /><SubmitButton size="sm" variant="outline" pendingText="Berjalan…"><Play size={13} /> Jalankan</SubmitButton></form></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      </Card>
    </>
  );
}

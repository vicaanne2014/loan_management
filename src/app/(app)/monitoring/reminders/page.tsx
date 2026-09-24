import type { Metadata } from "next";
import { Suspense } from "react";
import { Play, RefreshCw } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { dateTime } from "@/lib/format";
import { Badge, Card, cx, Empty, inputCls, Label, Notice, PageHeader, StatusBadge, TableWrap, Tabs } from "@/components/ui";
import { ActionDialog, FilterSelect, SubmitButton } from "@/components/ui/client";
import { resendReminder, runReminders, updateRule } from "../actions";

export const metadata: Metadata = { title: "Log Pengingat" };

export default async function Reminders({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await pageGuard("transaction.read");
  const sp = await searchParams;
  const tab = sp.tab ?? "log";
  const canCfg = hasPerm(s, "config.write");
  const { data: rules } = await db().from("reminder_rule").select("*").order("code");
  let q = db().from("reminder_log").select("*, loan_facility(agreement_number)").order("sent_at", { ascending: false }).limit(200);
  if (sp.rule) q = q.eq("rule_code", sp.rule);
  if (sp.status) q = q.eq("status", sp.status);
  const { data: logs } = await q;

  return (
    <>
      <PageHeader crumbs={[{ label: "Monitoring" }, { label: "Log Pengingat" }]} title="Pengingat"
        actions={<form action={runReminders}><SubmitButton pendingText="Mengirim…"><Play size={15} /> Jalankan pengingat sekarang</SubmitButton></form>} />
      <div className="mb-5">
        <Notice tone="blue">
          R1, R2, R3 dikirim ke <b>PAMA dan related party</b> lewat email (alamat dari Email PIC di Master Related Party) — anak perusahaan tidak punya akses login ke LMS.
          Pengiriman ganda dicegah kunci deduplikasi. <i>Email pada demo ini disimulasikan (tidak benar-benar terkirim).</i>
        </Notice>
      </div>
      <Tabs active={tab} tabs={[{ key: "log", label: "Riwayat Pengiriman", href: "/monitoring/reminders?tab=log" }, { key: "rules", label: "Aturan R1–R8", href: "/monitoring/reminders?tab=rules" }]} />

      {tab === "rules" && (
        <Card className="p-5">
          <TableWrap className="border-0">
            <table className="tbl">
              <thead><tr><th>Kode</th><th>Aturan</th><th>Lead time</th><th>Penerima</th><th>Sumber</th><th>Status</th>{canCfg && <th />}</tr></thead>
              <tbody>
                {(rules ?? []).map((r) => (
                  <tr key={r.code}>
                    <td className="font-semibold">{r.code}</td>
                    <td><div className="font-medium">{r.name}</div><div className="text-[12.5px] text-muted">{r.description}</div></td>
                    <td className="whitespace-nowrap">{r.lead_days_max ? `${r.lead_days_min}–${r.lead_days_max} hari` : r.lead_days_min === 0 ? "Saat terjadi" : `${r.lead_days_min} hari`}</td>
                    <td className="space-x-1">{r.notify_pama && <Badge tone="blue">PAMA</Badge>}{r.notify_party && <Badge tone="purple">Related party</Badge>}</td>
                    <td><Badge tone={r.source_status === "TERKONFIRMASI" ? "green" : "yellow"}>{r.source_status === "TERKONFIRMASI" ? "Terkonfirmasi" : "Asumsi"}</Badge></td>
                    <td>{r.is_active ? <Badge tone="green">Aktif</Badge> : <Badge>Nonaktif</Badge>}</td>
                    {canCfg && (
                      <td>
                        <ActionDialog trigger="Ubah" triggerVariant="outline" triggerSize="sm" title={`Ubah ${r.code} — ${r.name}`} confirmLabel="Simpan" action={updateRule} hidden={{ code: r.code }}>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div><Label required>Lead minimum (hari)</Label><input name="lead_days_min" defaultValue={r.lead_days_min} className={inputCls} /></div>
                            <div><Label>Lead maksimum (hari)</Label><input name="lead_days_max" defaultValue={r.lead_days_max ?? ""} className={inputCls} /></div>
                          </div>
                          <div className="mt-3 space-y-2 text-[14px]">
                            <label className="flex gap-2"><input type="checkbox" name="is_active" defaultChecked={r.is_active} /> Aktif</label>
                            <label className="flex gap-2"><input type="checkbox" name="notify_pama" defaultChecked={r.notify_pama} /> Kirim ke Treasury PAMA</label>
                            <label className="flex gap-2"><input type="checkbox" name="notify_party" defaultChecked={r.notify_party} /> Kirim ke related party</label>
                          </div>
                        </ActionDialog>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          {!canCfg && <p className="mt-3 text-[12.5px] text-muted">Perubahan aturan: Treasury Manager atau System Admin.</p>}
        </Card>
      )}

      {tab === "log" && (
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap gap-3">
            <Suspense>
              <FilterSelect name="rule" label="Aturan" options={(rules ?? []).map((r) => ({ value: r.code, label: `${r.code} ${r.name}` }))} />
              <FilterSelect name="status" label="Status" options={[{ value: "SENT", label: "Terkirim" }, { value: "FAILED", label: "Gagal" }, { value: "QUEUED", label: "Antre" }]} />
            </Suspense>
          </div>
          <TableWrap className="border-0">
            <table className="tbl">
              <thead><tr><th>Waktu</th><th>Aturan</th><th>Subjek</th><th>Penerima</th><th>Percobaan</th><th>Status</th><th /></tr></thead>
              <tbody>
                {(logs ?? []).map((l) => (
                  <tr key={l.id}>
                    <td className="whitespace-nowrap text-[13px]">{dateTime(l.sent_at)}</td>
                    <td><Badge tone="blue">{l.rule_code}</Badge></td>
                    <td>
                      <details><summary className="cursor-pointer">{l.subject}</summary><p className="mt-1 max-w-[520px] text-[13px] text-ink-2">{l.body}</p></details>
                    </td>
                    <td className="text-[12.5px]">{(l.recipients as string[]).map((r) => <span key={r} className={cx("mr-1 inline-block", r.includes("pama-demo") ? "text-pama-blue" : "text-pama-purple")}>{r}</span>)}</td>
                    <td className="c">{l.attempt}</td>
                    <td><StatusBadge status={l.status} />{l.error && <span className="block text-[11.5px] text-pama-red">{l.error}</span>}</td>
                    <td>{l.status === "FAILED" && <form action={resendReminder}><input type="hidden" name="id" value={l.id} /><SubmitButton size="sm" variant="outline"><RefreshCw size={13} /> Kirim ulang</SubmitButton></form>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!(logs ?? []).length && <Empty title="Belum ada pengingat terkirim" />}
          </TableWrap>
        </Card>
      )}
    </>
  );
}

import type { Metadata } from "next";
import { Download } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { listConfig } from "@/lib/data/config";
import { db } from "@/lib/supabase/server";
import { date, dateTime } from "@/lib/format";
import { today } from "@/lib/today";
import { Badge, Card, CardBody, CardHead, cx, inputCls, Label, Notice, PageHeader, TableWrap , DownloadLink } from "@/components/ui";
import { ActionDialog } from "@/components/ui/client";
import { changeConfig } from "../actions";
import { ReminderByCategory } from "./reminders";

export const metadata: Metadata = { title: "Konfigurasi Sistem" };

const CRITICAL: Record<string, string> = {
  WHT_RATE_INTEREST: "Seluruh perhitungan pajak",
  DAYS_INCLUSIVE_MODE: "Setiap baris meleset 1 hari bunga bila salah",
  INTEREST_BASE_MODE: "Satu baris dapat meleset USD 174.634 bila salah",
  RATE_TENOR_THRESHOLD_DAYS: "Tenor rate salah dipilih",
  AD_PAMA_POPUP_TEXT: "Dialog BoC Approval kehilangan dasar hukum",
};

export default async function ConfigPage() {
  const s = await pageGuard("master.read", ["TREASURY_ADMIN", "TREASURY_MANAGER", "AUDITOR", "SYSTEM_ADMIN"]);
  const { rows, current, upcoming } = await listConfig();
  const { data: users } = await db().from("app_user").select("id, full_name");
  const who = new Map((users ?? []).map((u) => [u.id, u.full_name]));
  const canWrite = hasPerm(s, "config.write");
  const cats = [...new Set(current.map((c) => c.category))];

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Master Data" }, { label: "Konfigurasi Sistem" }]}
        title="Konfigurasi Sistem"
        actions={<DownloadLink href="/api/export/configuration"><Download size={16} /> Download</DownloadLink>}
      />
      <div className="mb-5">
        <Notice tone="blue" title="Perubahan berlaku prospektif">
          Mengubah nilai membuat <b>baris baru</b> dengan tanggal berlaku baru — baris lama tidak diubah. Transaksi lama tetap dihitung dengan nilai yang berlaku saat itu,
          sehingga perhitungan ulang bertahun-tahun kemudian menghasilkan angka yang sama persis.
          {!canWrite && <span className="mt-1 block">Role {s.roleLabel} hanya dapat melihat. Perubahan dilakukan Treasury Manager atau System Admin.</span>}
        </Notice>
      </div>
      <div className="space-y-5">
        <ReminderByCategory canWrite={canWrite} />
        {cats.map((cat) => (
          <Card key={cat}>
            <CardHead title={cat} />
            <CardBody>
              <TableWrap>
                <table className="tbl">
                  <thead><tr><th>Kunci</th><th>Nilai berlaku</th><th>Berlaku sejak</th><th>Deskripsi</th><th>Riwayat</th>{canWrite && <th className="c">Aksi</th>}</tr></thead>
                  <tbody>
                    {current.filter((c) => c.category === cat).map((c) => {
                      const hist = rows.filter((r) => r.config_key === c.config_key);
                      const next = upcoming.get(c.config_key);
                      return (
                        <tr key={c.config_key}>
                          <td>
                            <div className="font-mono text-[12.5px] font-medium">{c.config_key}</div>
                            {CRITICAL[c.config_key] && <div className="mt-0.5 text-[11.5px] text-pama-red">Dampak bila salah: {CRITICAL[c.config_key]}</div>}
                          </td>
                          <td className={cx("max-w-[340px]", c.data_type === "String" && c.config_value.length > 40 ? "text-[12.5px]" : "font-mono")}>
                            {c.config_value}
                            {next && <div className="mt-1"><Badge tone="purple">Mulai {date(next.effective_from)}: {next.config_value}</Badge></div>}
                          </td>
                          <td className="whitespace-nowrap">{date(c.effective_from)}</td>
                          <td className="text-[13px] text-ink-2">{c.description}</td>
                          <td>
                            <details>
                              <summary className="cursor-pointer text-[13px] text-pama-blue">{hist.length} versi</summary>
                              <ul className="mt-2 space-y-1.5 text-[12px]">
                                {hist.map((h) => (
                                  <li key={h.id} className="rounded bg-canvas px-2 py-1">
                                    <b className="font-mono">{h.config_value.slice(0, 40)}</b> · sejak {date(h.effective_from)}
                                    <div className="text-muted">{h.reason ?? "—"} · {h.created_by ? who.get(h.created_by) : "Seed"} · {dateTime(h.created_at)}</div>
                                  </li>
                                ))}
                              </ul>
                            </details>
                          </td>
                          {canWrite && (
                            <td className="c">
                              <ActionDialog trigger="Ubah" triggerVariant="outline" triggerSize="sm" title={`Ubah ${c.config_key}`} confirmLabel="Simpan"
                                action={changeConfig} hidden={{ config_key: c.config_key }} reason reasonLabel="Alasan perubahan"
                                description={<>Nilai saat ini <b className="font-mono">{c.config_value.slice(0, 80)}</b> (berlaku sejak {date(c.effective_from)}). Perubahan <b>tidak</b> mengubah transaksi yang sudah ada.</>}>
                                <div className="mb-3 grid gap-3 sm:grid-cols-2">
                                  <div className="sm:col-span-2">
                                    <Label required>Nilai baru</Label>
                                    {c.data_type === "String" && c.config_value.length > 40
                                      ? <textarea name="config_value" rows={3} defaultValue={c.config_value} className={cx(inputCls, "h-auto py-2")} />
                                      : <input name="config_value" defaultValue={c.config_value} required className={cx(inputCls, "font-mono")} />}
                                  </div>
                                  <div><Label required>Berlaku sejak</Label><input type="date" name="effective_from" min={today()} defaultValue={today()} required className={inputCls} /></div>
                                </div>
                              </ActionDialog>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrap>
            </CardBody>
          </Card>
        ))}
      </div>
    </>
  );
}

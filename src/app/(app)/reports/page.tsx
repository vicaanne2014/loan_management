import type { Metadata } from "next";
import Link from "next/link";
import { FileSpreadsheet, FileText } from "lucide-react";
import { pageGuard } from "@/lib/session";
import { REPORTS } from "@/lib/reports";
import { Badge, Card, Notice, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Laporan" };

const SRC = { ok: ["green", "Ada di sumber"], sebagian: ["blue", "Struktur di sumber"], asumsi: ["yellow", "Asumsi"], turunan: ["gray", "Turunan PRD"] } as const;

export default async function Reports() {
  await pageGuard("facility.read");
  const cats = [...new Set(REPORTS.map((r) => r.category))];
  return (
    <>
      <PageHeader crumbs={[{ label: "Laporan" }]} title="Laporan" />
      <div className="mb-6 grid gap-3 lg:grid-cols-2">
        <Notice tone="blue" title={`${REPORTS.length} laporan berkolom tetap — bukan report builder`}>
          Laporan keuangan harus sama bentuknya setiap periode agar dapat dibandingkan dan diaudit. Anda cukup mengisi filter, lalu mengunduh.
          Angka laporan dihitung dari record yang sama dengan dashboard & kertas kerja.
        </Notice>
        <Notice tone="gray" title="RPT-11 Penalty Report dicoret">Tidak ada mekanisme penalti pada intercompany loan PAMA (rapat B.Proses 22 Sep 2026) — keterlambatan diselesaikan lewat rollover bunga.</Notice>
      </div>
      {cats.map((c) => (
        <section key={c} className="mb-7">
          <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wider text-pama-blue">{c}</h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {REPORTS.filter((r) => r.category === c).map((r) => (
              <Link key={r.id} href={`/reports/${r.id}`} className="group">
                <Card className="h-full p-5 transition-shadow group-hover:shadow-md">
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-mono text-[12px] text-muted">{r.id}</span>
                    <Badge tone={SRC[r.source][0]}>{SRC[r.source][1]}</Badge>
                  </div>
                  <h3 className="mt-1 text-[16.5px] font-semibold text-ink group-hover:text-pama-blue">{r.name}</h3>
                  <p className="mt-1 text-[13.5px] text-ink-2">{r.desc}</p>
                  <div className="mt-4 flex items-center justify-between text-[12.5px] text-muted">
                    <span>Pemakai: {r.audience}</span>
                    <span className="flex gap-1">
                      {r.formats.includes("xlsx") && <FileSpreadsheet size={16} className="text-pama-green" aria-label="Excel" />}
                      {r.formats.includes("pdf") && <FileText size={16} className="text-pama-red" aria-label="PDF" />}
                    </span>
                  </div>
                </Card>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

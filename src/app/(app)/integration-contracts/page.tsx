import type { Metadata } from "next";
import Link from "next/link";
import { pageGuard } from "@/lib/session";
import { buildJournal } from "@/lib/calc/journal";
import { listJournalContracts, loadJournalSource } from "@/lib/data/journal-sources";
import { INTEGRATION_EXAMPLES } from "@/lib/integration-examples";
import { bapiJournalSchema, INTEGRATION_CONTRACTS } from "@/lib/schemas/integration";
import { Badge, Button, Card, CardBody, CardHead, cx, inputCls, Notice, PageHeader, TableWrap } from "@/components/ui";

export const metadata: Metadata = { title: "Kontrak & Integrasi Service" };

const ENDPOINTS = [
  { code: "E1", name: "NOI Pamafix", dir: "Ambil", data: "Nomor NOI, nilai, jatuh tempo, status", usedBy: "Penarikan" },
  { code: "E2", name: "Status bayar NOI (SAP)", dir: "Ambil", data: "Tanggal pembayaran", usedBy: "Penarikan" },
  { code: "E3", name: "Invoice OTC Pamafix", dir: "Ambil", data: "Nomor invoice bunga", usedBy: "Settlement" },
  { code: "E4", name: "Status clearing (SAP)", dir: "Ambil", data: "Nomor clearing, tanggal settlement", usedBy: "Settlement" },
  { code: "E5", name: "Jurnal BAPI (SAP)", dir: "Kirim", data: "Jurnal kontrak baru dan amandemen", usedBy: "Fasilitas baru, amandemen" },
  { code: "E6", name: "Master SAP", dir: "Ambil", data: "Nomor related party, kode bank", usedBy: "Master" },
  { code: "E7", name: "Email pengingat (SMTP)", dir: "Kirim", data: "Pengingat jatuh tempo", usedBy: "Pengingat" },
];

function Json({ value }: { value: unknown }) {
  return <pre className="max-h-[420px] overflow-auto rounded-lg border border-line bg-canvas p-4 text-[12.5px] leading-relaxed">{JSON.stringify(value, null, 2)}</pre>;
}

export default async function IntegrationContracts({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await pageGuard("facility.read");
  const sp = await searchParams;
  const key = typeof sp.contract === "string" ? sp.contract : "";
  const version = sp.amendment === undefined ? "" : String(sp.amendment);

  const contracts = await listJournalContracts();
  const source = key ? await loadJournalSource(key) : null;
  const amendmentNo = version === "" ? null : /^[1-9]\d{0,8}$/.test(version) ? Number(version) : 0;
  const built = source ? buildJournal(source, amendmentNo) : null;
  const checked = built ? bapiJournalSchema.safeParse(built) : null;
  const versions = source
    ? [{ no: null as number | null, label: "Kontrak baru" }, ...source.amendments.map((a) => ({ no: a.amendmentNo as number | null, label: `Amandemen ${a.amendmentNo}` }))]
    : [];

  return (
    <>
      <PageHeader crumbs={[{ label: "Kontrak & Integrasi Service" }]} title="Kontrak & Integrasi Service" />
      <div className="mb-5">
        <Notice tone="yellow" title="Hanya usulan kontrak data">
          Semua JSON di halaman ini adalah contoh. Tidak ada yang dikirim ke Pamafix, SAP, atau email, dan tidak ada yang disimpan. Akun GL, jenis dokumen, tanggal posting, dan nilai jurnal masih asumsi sampai diputuskan.
        </Notice>
      </div>

      <Card className="mb-5">
        <CardHead title="Katalog endpoint service" sub="Usulan. Belum ada endpoint yang aktif." />
        <CardBody>
          <TableWrap>
            <table className="tbl">
              <thead><tr><th>#</th><th>Endpoint</th><th>Arah</th><th>Data</th><th>Dipakai oleh</th></tr></thead>
              <tbody>
                {ENDPOINTS.map((e) => (
                  <tr key={e.code}>
                    <td>{e.code}</td><td>{e.name}</td>
                    <td><Badge tone={e.dir === "Kirim" ? "orange" : "blue"}>{e.dir}</Badge></td>
                    <td>{e.data}</td><td>{e.usedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </CardBody>
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        {INTEGRATION_CONTRACTS.map((c) => (
          <Card key={c.key} className={c.key === "bapiJournal" ? "min-w-0 xl:col-span-2" : "min-w-0"}>
            <CardHead title={c.title} sub={c.note} right={<Badge tone="gray">{c.source}</Badge>} />
            <CardBody>
              {c.key !== "bapiJournal" ? (
                <Json value={INTEGRATION_EXAMPLES[c.key]} />
              ) : (
                <div id="jurnal">
                  <form method="get" action="/integration-contracts#jurnal" className="mb-4 flex flex-wrap items-end gap-3">
                    <label className="flex flex-col gap-1 text-[13.5px] text-ink-2">
                      Kontrak terkonfirmasi
                      <select key={key} name="contract" defaultValue={source ? key : ""} className={cx(inputCls, "h-10 w-auto min-w-[280px] pr-8")}>
                        <option value="">Contoh tetap</option>
                        {contracts.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                      </select>
                    </label>
                    <Button type="submit" variant="outline">Tampilkan</Button>
                    {!contracts.length && <span className="text-[13.5px] text-muted">Belum ada kontrak terkonfirmasi.</span>}
                  </form>
                  {versions.length > 1 && (
                    <nav className="mb-3 flex flex-wrap gap-2" aria-label="Versi jurnal">
                      {versions.map((v) => (
                        <Link
                          key={v.label}
                          href={`/integration-contracts?contract=${encodeURIComponent(key)}${v.no === null ? "" : `&amendment=${v.no}`}#jurnal`}
                          aria-current={v.no === amendmentNo ? "page" : undefined}
                          className={cx("rounded-lg border px-3 py-1.5 text-[13.5px]", v.no === amendmentNo ? "border-pama-blue bg-pama-blue-50 font-semibold text-pama-blue" : "border-line text-ink-2")}
                        >
                          {v.label}
                        </Link>
                      ))}
                    </nav>
                  )}
                  {!key ? (
                    <>
                      <p className="mb-2 text-[13.5px] text-muted">Contoh tetap, bukan dari data fasilitas.</p>
                      <Json value={INTEGRATION_EXAMPLES.bapiJournal} />
                    </>
                  ) : !source ? (
                    <Notice tone="red" title="Kontrak tidak ditemukan">Jurnal hanya untuk kontrak yang sudah dikonfirmasi dan tidak dihapus atau dibatalkan.</Notice>
                  ) : !built ? (
                    <Notice tone="red" title="Amandemen tidak ditemukan">Pilih versi yang tersedia untuk kontrak ini.</Notice>
                  ) : !checked?.success ? (
                    <Notice tone="red" title="Jurnal tidak dapat dibentuk">Data kontrak ini tidak memenuhi skema jurnal.</Notice>
                  ) : (
                    <>
                      <p className="mb-2 text-[13.5px] text-muted">Contoh jurnal dari data kontrak. Belum diposting.</p>
                      <Json value={checked.data} />
                    </>
                  )}
                </div>
              )}
            </CardBody>
          </Card>
        ))}
      </div>
    </>
  );
}

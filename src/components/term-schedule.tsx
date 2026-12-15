import Link from "next/link";
import Decimal from "decimal.js";
import { addMonths } from "@/lib/calc/engine";
import { periodStarts, termSchedule, type TermInput, type TermRate, type TermSchedule } from "@/lib/calc/term-loan";
import { rateBasedDate } from "@/lib/calc/engine";
import { resolveRate } from "@/lib/data/rates";
import type { Facility, Tranche, Txn } from "@/lib/data/cols";
import { BENCHMARK_LABEL, date, money, pct } from "@/lib/format";
import { Badge, btn, cx, Empty, inputCls, Label, Notice, TableWrap } from "@/components/ui";

type Query = Record<string, string | undefined>;

export type TermSettings = { pouringDate: string; firstDue: string; installments: number; paid: string[]; corrected: boolean };

const DEFAULT_POURING = "2028-01-01";
const DEFAULT_COUNT = 5;

const isDay = (v: string) => /^20\d\d-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

export function termSettings(query: Query): TermSettings {
  let corrected = false;
  const pick = <T,>(raw: string | undefined, valid: (v: string) => boolean, read: (v: string) => T, fallback: T): T => {
    if (!raw) return fallback;
    if (valid(raw)) return read(raw);
    corrected = true;
    return fallback;
  };
  const pouringDate = pick(query.pouring, isDay, String, DEFAULT_POURING);
  const firstDue = pick(query.first, (v) => isDay(v) && v >= pouringDate, String, addMonths(pouringDate, 12));
  const installments = pick(query.n, (v) => /^\d{1,2}$/.test(v) && Number(v) >= 1 && Number(v) <= 40, Number, DEFAULT_COUNT);
  return { pouringDate, firstDue, installments, paid: [...new Set(String(query.paid ?? "").split(",").filter((k) => /^[^:]+:\d{4}-\d\d-\d\d$/.test(k)))], corrected };
}

export type TermView = { settings: TermSettings; result: TermSchedule; draws: number; mismatched: string[] };

export async function loadTermSchedule({ facility, tranches, txns, query, today }: {
  facility: Facility; tranches: Tranche[]; txns: Txn[]; query: Query; today: string;
}): Promise<TermView> {
  const settings = termSettings(query);
  const posted = txns.filter((x) => x.status === "POSTED" && x.txn_type !== "REVERSAL" && x.tranche_id !== null);
  const drawdowns = posted.filter((x) => new Decimal(x.drawdown_amount).greaterThan(0)).map((x) => ({
    id: x.tranche_id!, date: x.disbursement_date, amount: x.drawdown_amount,
    margin: tranches.find((t) => t.id === x.tranche_id)?.margin_rate ?? facility.margin_rate,
  })).sort((a, b) => a.date.localeCompare(b.date));
  const repayments = posted.filter((x) => new Decimal(x.settlement_principal).greaterThan(0))
    .map((x) => ({ drawdownId: x.tranche_id, date: x.due_date, amount: x.settlement_principal }));
  const mismatched = tranches.filter((t) => drawdowns.some((d) => d.id === t.id) && !repayments
    .filter((r) => r.drawdownId === t.id)
    .reduce((a, r) => a.plus(r.amount), new Decimal(0))
    .equals(t.settled_principal)).map((t) => t.id);

  const input: TermInput = {
    drawdowns, repayments, pouringDate: settings.pouringDate, firstDue: settings.firstDue, installments: settings.installments,
    facilityMargin: facility.margin_rate, paid: new Set(settings.paid), rateFor: () => null,
  };
  const rates = new Map<string, TermRate | null>(drawdowns.length ? await Promise.all(periodStarts(input).map(async (start) => {
    const found = await resolveRate(facility.benchmark_type, rateBasedDate(start), 365);
    return [start, found && { base: found.rate, rateDate: found.rateBasedDate, projected: start > today }] as const;
  })) : []);
  const result = termSchedule({ ...input, rateFor: (start) => rates.get(start) ?? null });
  return { settings, result, draws: drawdowns.length, mismatched };
}

const span = (from: string, to: string) => `${date(from)} – ${date(to)}`;
const sum = (values: string[]) => values.reduce((a, v) => a.plus(v), new Decimal(0)).toFixed(4);

function Parts({ segments }: { segments: { principal: string; days: number }[] }) {
  if (segments.length < 2) return null;
  return <>{segments.map((s, i) => <span key={i} className="block whitespace-nowrap text-muted">{money(s.principal)} × {s.days} hari</span>)}</>;
}

function Rate({ row }: { row: { base: string | null; margin: string; rate: string | null; rateDate: string | null; projected: boolean } }) {
  if (!row.rate) return <>—</>;
  return (
    <>
      <span className="whitespace-nowrap">{pct(row.base, 6)} + {pct(row.margin, 6)} = {pct(row.rate, 6)}</span>
      <span className="block whitespace-nowrap text-muted">
        data {date(row.rateDate)} {row.projected && <Badge tone="yellow">proyeksi</Badge>}
      </span>
    </>
  );
}

export function TermScheduleView({ view, base, labels, ccy, benchmark, endDate }: {
  view: TermView; base: string; labels: Map<string, string>; ccy: string; benchmark: string; endDate: string;
}) {
  const { settings, result, draws, mismatched } = view;
  const known = result.drawdowns.flatMap((d) => d.periods.map((p) => p.key));
  const marked = settings.paid;
  const stale = result.complete ? marked.filter((k) => !known.includes(k)).length : 0;
  const href = (paid: string[]) => {
    const p = new URLSearchParams({ tab: "jadwal", pouring: settings.pouringDate, first: settings.firstDue, n: String(settings.installments) });
    if (paid.length) p.set("paid", paid.join(","));
    return `${base}?${p}`;
  };
  const lastDue = result.installments.at(-1)?.due;

  return (
    <div className="space-y-4">
      <Notice tone="yellow" title="Belum divalidasi — jangan dipakai untuk penagihan">
        <ul className="list-disc space-y-0.5 pl-5">
          <li>Bunga per penarikan = pokok × (suku bunga acuan 1 tahun {BENCHMARK_LABEL[benchmark] ?? benchmark} + margin) × hari ÷ 360.</li>
          <li>Periode tahunan sejak tanggal penarikan; suku bunga acuan diambil dua hari kerja sebelum tiap periode.</li>
          <li>Bunga yang tidak ditandai dibayar, setelah dipotong PPh 15%, menjadi pokok di akhir periode dan pada pouring date.</li>
          <li>Pada pouring date semua penarikan dijumlahkan, pokok dibagi rata per angsuran tahunan; bunga setelahnya dibayar bersama angsuran dengan margin fasilitas.</li>
          <li>Kolom Bunga bruto, sebelum PPh. Pelunasan dipercepat tanpa penalti. Angsuran pertama bawaan: setahun setelah pouring date.</li>
          <li>Pelunasan pokok terposting dihitung sebagai pengurang pokok, bukan sebagai pembayaran angsuran.</li>
          <li>Pembayaran bunga yang sudah tercatat tidak dibaca; tandai sendiri periode yang bunganya dibayar penuh.</li>
          <li>Tanda &quot;proyeksi&quot; = periode belum mulai, memakai suku bunga terakhir yang ada.</li>
        </ul>
      </Notice>

      <form action={base} aria-label="Pengaturan jadwal" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="tab" value="jadwal" />
        {marked.length > 0 && <input type="hidden" name="paid" value={marked.join(",")} />}
        <div><Label htmlFor="pouring">Pouring date</Label><input id="pouring" type="date" name="pouring" required defaultValue={settings.pouringDate} className={cx(inputCls, "w-auto!")} /></div>
        <div><Label htmlFor="first">Angsuran pertama</Label><input id="first" type="date" name="first" required defaultValue={settings.firstDue} className={cx(inputCls, "w-auto!")} /></div>
        <div><Label htmlFor="n">Jumlah angsuran</Label><input id="n" type="number" name="n" min={1} max={40} required defaultValue={settings.installments} className={cx(inputCls, "w-24!")} /></div>
        <button className={btn("outline")}>Hitung ulang</button>
        <p className="pb-1.5 text-[12px] text-muted">Pengaturan hanya untuk tampilan, tidak disimpan.</p>
      </form>

      {stale > 0 && <Notice tone="yellow">{stale} tanda dibayar tidak cocok dengan periode yang tampil (misalnya pouring date berubah); bunga periode itu digulung ke pokok.</Notice>}
      {settings.corrected && <Notice tone="red">Isian tidak sah diganti dengan nilai bawaan. Periksa kembali pengaturan di atas.</Notice>}
      {result.problems.map((p) => <Notice key={p} tone="red">{p}</Notice>)}
      {mismatched.map((id) => <Notice key={id} tone="red">Pelunasan pada {labels.get(id)} tidak sama dengan posisi penarikan. Periksa transaksinya.</Notice>)}
      {result.excluded.map((id) => <Notice key={id} tone="yellow">{labels.get(id)} tidak ikut jadwal: tanggalnya pada atau setelah pouring date.</Notice>)}
      {lastDue && lastDue > endDate && <Notice tone="red">Angsuran terakhir ({date(lastDue)}) melewati akhir fasilitas ({date(endDate)}). Perlu amandemen atau jumlah angsuran lain.</Notice>}

      {!draws && <Empty title="Belum ada penarikan terposting" />}

      {result.drawdowns.map((d) => (
        <section key={d.id} aria-label={labels.get(d.id)}>
          <h3 className="mb-2 font-semibold">{labels.get(d.id)} <span className="font-normal text-muted">· {ccy} {money(d.amount)}</span></h3>
          <TableWrap>
            <table className="tbl">
              <thead>
                <tr><th>Periode</th><th className="r">Hari</th><th className="r">Pokok awal</th><th className="r">Dilunasi</th><th>Suku bunga</th><th className="r">Bunga</th><th>Perlakuan bunga</th><th className="r">Pokok akhir</th></tr>
              </thead>
              <tbody>
                {d.periods.map((p) => (
                  <tr key={p.key}>
                    <td>{span(p.start, p.end)}</td>
                    <td className="r">{p.days}<Parts segments={p.segments} /></td>
                    <td className="r">{money(p.opening)}</td>
                    <td className="r">{money(p.repaid)}</td>
                    <td><Rate row={p} /></td>
                    <td className="r">{money(p.interest)}</td>
                    <td>
                      <span className="block">{p.paid ? "Dibayar" : `Ditambahkan ke pokok ${money(p.capitalized)}`}</span>
                      <Link
                        scroll={false}
                        href={href(p.paid ? marked.filter((k) => k !== p.key) : [...marked, p.key])}
                        aria-label={p.paid ? `Batalkan tanda dibayar ${span(p.start, p.end)} ${labels.get(d.id)}` : `Tandai bunga ${span(p.start, p.end)} ${labels.get(d.id)} sudah dibayar`}
                        className="text-pama-blue underline underline-offset-2"
                      >
                        {p.paid ? "Batalkan" : "Tandai dibayar"}
                      </Link>
                    </td>
                    <td className="r">{money(p.closing)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </section>
      ))}

      {result.complete && draws > 0 && (
        <p className="text-[16px] font-semibold">Total pokok pada {date(settings.pouringDate)} <span className="num">{ccy} {money(result.totalAtPouring)}</span></p>
      )}

      {result.installments.length > 0 && (
        <section aria-label="Jadwal angsuran">
          <h3 className="mb-2 font-semibold">Jadwal angsuran</h3>
          <TableWrap>
            <table className="tbl">
              <thead>
                <tr><th>Ke-</th><th>Jatuh tempo</th><th className="r">Hari bunga</th><th className="r">Pokok awal</th><th className="r">Dilunasi</th><th>Suku bunga</th><th className="r">Angsuran pokok</th><th className="r">Bunga</th><th className="r">Total bayar</th><th className="r">Sisa pokok</th></tr>
              </thead>
              <tbody>
                {result.installments.map((i) => (
                  <tr key={i.no}>
                    <td>{i.no}</td>
                    <td className="whitespace-nowrap">{date(i.due)}</td>
                    <td className="r">{i.days}<Parts segments={i.segments} /></td>
                    <td className="r">{money(i.opening)}</td>
                    <td className="r">{money(i.repaid)}</td>
                    <td><Rate row={i} /></td>
                    <td className="r">{money(i.principal)}</td>
                    <td className="r">{money(i.interest)}</td>
                    <td className="r font-semibold">{money(i.total)}</td>
                    <td className="r">{money(i.closing)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4}>Total</td>
                  <td className="r">{money(sum(result.installments.map((i) => i.repaid)))}</td>
                  <td />
                  <td className="r">{money(sum(result.installments.map((i) => i.principal)))}</td>
                  <td className="r">{money(sum(result.installments.map((i) => i.interest)))}</td>
                  <td className="r">{money(sum(result.installments.map((i) => i.total)))}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </TableWrap>
        </section>
      )}
    </div>
  );
}

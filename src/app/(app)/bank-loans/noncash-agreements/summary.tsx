import Decimal from "decimal.js";
import { money } from "@/lib/format";
import { Card, CardBody, CardHead, Empty, TableWrap } from "@/components/ui";
import { loadUsage, usedAmount } from "./usage";

/** Ringkasan bank garansi per bank: plafon aktif, terpakai, sisa. */
export async function guaranteeSummary(agreements: { id: string; bank: string; type: string; currency: string; plafond: string; status: string }[]) {
  const { ready, rows } = await loadUsage();
  if (!ready || !rows.length) return null;
  const active = agreements.filter((a) => a.type === "BANK_GARANSI" && a.status === "ACTIVE");
  const groups = [...new Set(active.map((a) => `${a.bank}|${a.currency}`))].map((key) => {
    const [bank, currency] = key.split("|");
    const own = active.filter((a) => a.bank === bank && a.currency === currency);
    const ids = new Set(own.map((a) => a.id));
    const open = rows.filter((u) => ids.has(u.agreement_id) && !u.closed_date);
    const plafond = own.reduce((t, a) => t.plus(a.plafond), new Decimal(0));
    const used = usedAmount(open);
    return { bank, currency, count: open.length, plafond: plafond.toFixed(4), used: used.toFixed(4), left: plafond.minus(used).toFixed(4) };
  });
  return (
    <Card className="mb-5">
      <CardHead title="Ringkasan bank garansi" sub="Fasilitas aktif per bank dan mata uang" />
      <CardBody>
        <TableWrap>
          <table className="tbl">
            <thead><tr><th>Bank</th><th>Mata uang</th><th className="r">Instrumen berjalan</th><th className="r">Plafon</th><th className="r">Terpakai</th><th className="r">Sisa</th></tr></thead>
            <tbody>{groups.map((g) => <tr key={g.bank + g.currency}><td className="font-medium">{g.bank}</td><td>{g.currency}</td><td className="r">{g.count}</td><td className="r">{money(g.plafond)}</td><td className="r">{money(g.used)}</td><td className="r">{money(g.left)}</td></tr>)}</tbody>
          </table>
          {!groups.length && <Empty title="Belum ada fasilitas bank garansi aktif" />}
        </TableWrap>
      </CardBody>
    </Card>
  );
}

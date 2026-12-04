import { date } from "@/lib/format";

export type Drawdown = { id: string; tranche_no: number; disbursement_date: string };

export function drawdownLabels(draws: Drawdown[]): Map<string, string> {
  return new Map([...draws].sort((a, b) => a.tranche_no - b.tranche_no).map((d) => {
    const group = draws.filter((o) => o.disbursement_date === d.disbursement_date);
    const order = group.filter((o) => o.tranche_no <= d.tranche_no).length;
    return [d.id, `Penarikan ${date(d.disbursement_date)}${group.length > 1 ? ` (${order})` : ""}`];
  }));
}

export function facilityDrawdownLabels(draws: (Drawdown & { facility_id: string })[]): Map<string, string> {
  const facilities = [...new Set(draws.map((d) => d.facility_id))];
  return new Map(facilities.flatMap((id) => [...drawdownLabels(draws.filter((d) => d.facility_id === id))]));
}

export function drawdownMessage(databaseMessage: string, draws: Drawdown[]): string {
  return databaseMessage.replace(/^Tranche #(\d+)/, (_, no) => {
    const found = draws.find((d) => d.tranche_no === Number(no));
    return (found && drawdownLabels(draws).get(found.id)) || "Penarikan";
  });
}

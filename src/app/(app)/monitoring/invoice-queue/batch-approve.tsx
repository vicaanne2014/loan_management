"use client";

import { useMemo, useState } from "react";
import Decimal from "decimal.js";
import { CheckCircle2 } from "lucide-react";
import { ActionDialog } from "@/components/ui/client";
import { money } from "@/lib/format";
import { approveInvoice } from "../actions";

/** Batch approve: dialog WAJIB menampilkan total nilai yang akan disetujui. */
export function BatchApprove({ items }: { items: { id: string; label: string; net: string; ccy: string }[] }) {
  const [sel, setSel] = useState<string[]>([]);
  const totals = useMemo(() => {
    const m = new Map<string, Decimal>();
    for (const i of items.filter((x) => sel.includes(x.id))) m.set(i.ccy, (m.get(i.ccy) ?? new Decimal(0)).plus(i.net));
    return [...m.entries()];
  }, [sel, items]);
  return (
    <ActionDialog
      trigger={<><CheckCircle2 size={16} /> Setujui beberapa</>}
      title="Setujui tagihan terpilih"
      confirmLabel={`Setujui ${sel.length} tagihan`}
      action={approveInvoice}
      hidden={{ ids: sel.join(","), back: "/monitoring/invoice-queue" }}
      description="Menyetujui satu per satu memaksa pemeriksaan tiap angka — gunakan batch hanya untuk tagihan yang sudah Anda cocokkan dengan kertas kerja."
    >
      <ul className="mb-4 max-h-[260px] space-y-1.5 overflow-y-auto">
        {items.map((i) => (
          <li key={i.id}>
            <label className="flex items-center gap-2 text-[14px]">
              <input type="checkbox" checked={sel.includes(i.id)} onChange={(e) => setSel((s) => e.target.checked ? [...s, i.id] : s.filter((x) => x !== i.id))} />
              {i.label}
            </label>
          </li>
        ))}
      </ul>
      <div className="rounded-lg bg-pama-blue-50 px-4 py-3 text-[14px] text-pama-blue-700">
        Total netto yang disetujui: {totals.length ? totals.map(([c, v]) => <b key={c} className="ml-1">{c} {money(v.toString())}</b>) : <b className="ml-1">—</b>}
      </div>
    </ActionDialog>
  );
}

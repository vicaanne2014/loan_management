"use client";

import { useState } from "react";
import { inputCls, Label } from "@/components/ui";

/** VR-10: peringatan real-time kepemilikan vs tipe — TIDAK memblokir. */
export function OwnershipFields({ initial, subMin, ascMin }: {
  initial: { segment: string; party_type: string; ownership_pct: string }; subMin: number; ascMin: number;
}) {
  const [type, setType] = useState(initial.party_type);
  const [own, setOwn] = useState(initial.ownership_pct);
  const o = Number(own);
  let warn = "";
  if (own && !isNaN(o) && type) {
    if (o > subMin && type === "ASSOCIATE") warn = `Kepemilikan ${o}% biasanya dikategorikan Subsidiary (> ${subMin}%).`;
    if (o >= ascMin && o <= subMin && type === "SUBSIDIARY") warn = `Kepemilikan ${o}% biasanya dikategorikan Associate (${ascMin}–${subMin}%).`;
    if (o < ascMin) warn = `Kepemilikan ${o}% di bawah ambang Associate (${ascMin}%).`;
  }
  return (
    <div className="space-y-3">
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <Label htmlFor="segment" required>Segmen</Label>
          <select id="segment" name="segment" className={inputCls} defaultValue={initial.segment}>
            <option value="">— pilih —</option>
            <option value="MINING_CONTRACTOR">Mining Contractor</option>
            <option value="COAL_TRADER">Coal Trader</option>
          </select>
          <p className="mt-1 text-[12px] text-muted">Nantinya dari SAP (GET /api/sap/business-partner/&#123;bp_number&#125;). Belum tersambung, pilih manual.</p>
        </div>
        <div>
          <Label htmlFor="party_type" required>Tipe</Label>
          <select id="party_type" name="party_type" className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">— pilih —</option>
            <option value="SUBSIDIARY">Subsidiary (&gt; {subMin}%)</option>
            <option value="ASSOCIATE">Associate ({ascMin}–{subMin}%)</option>
          </select>
        </div>
        <div>
          <Label htmlFor="ownership_pct">Kepemilikan (%)</Label>
          <input id="ownership_pct" name="ownership_pct" inputMode="decimal" className={inputCls} value={own} onChange={(e) => setOwn(e.target.value)} placeholder="99.99" />
        </div>
      </div>
      {warn && <div className="rounded-lg border border-pama-yellow-100 bg-pama-yellow-50 px-3 py-2 text-[13px] text-pama-yellow-700">⚠️ {warn} Peringatan ini tidak memblokir penyimpanan.</div>}
    </div>
  );
}

"use client";

import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useRouter } from "next/navigation";

const fmt = (n: number) =>
  Math.abs(n) >= 1e9 ? `${(n / 1e9).toLocaleString("id-ID", { maximumFractionDigits: 1 })} M`
  : Math.abs(n) >= 1e6 ? `${(n / 1e6).toLocaleString("id-ID", { maximumFractionDigits: 1 })} jt`
  : n.toLocaleString("id-ID");

/** Outstanding per perusahaan — bar horizontal, klik menuju kertas kerja. */
export function OutstandingByParty({ data, ccy }: { data: { party: string; amount: number; util: number; facilityId: string }[]; ccy: string }) {
  const router = useRouter();
  if (!data.length) return <div className="py-10 text-center text-[13px] text-muted">Belum ada fasilitas {ccy}.</div>;
  return (
    <div style={{ height: Math.max(180, data.length * 54) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 36, top: 4, bottom: 4 }}>
          <CartesianGrid horizontal={false} stroke="#e6e8ec" />
          <XAxis type="number" tickFormatter={fmt} tick={{ fontSize: 12, fill: "#7b8394" }} axisLine={false} tickLine={false} />
          <YAxis type="category" dataKey="party" width={64} tick={{ fontSize: 13, fill: "#1d2433", fontWeight: 600 }} axisLine={false} tickLine={false} />
          <Tooltip
            cursor={{ fill: "#eaf0fb" }}
            formatter={(v) => [`${ccy} ${Number(v).toLocaleString("id-ID", { minimumFractionDigits: 2 })}`, "Outstanding"]}
            contentStyle={{ borderRadius: 10, border: "1px solid #e6e8ec", fontSize: 13 }}
          />
          <Bar dataKey="amount" radius={[0, 6, 6, 0]} barSize={24} onClick={(d) => router.push(`/intercompany/facilities/${(d as unknown as { facilityId: string }).facilityId}?tab=kertas-kerja`)} className="cursor-pointer">
            {data.map((d) => (
              <Cell key={d.party} fill={d.util > 80 ? "#c0161f" : d.util > 60 ? "#e5b200" : "#0b3d91"} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Bar utilisasi (hijau < 60%, kuning 60–80%, merah > 80%) */
export function UtilBar({ pct }: { pct: number }) {
  const color = pct > 80 ? "#c0161f" : pct > 60 ? "#e5b200" : "#2e9e4f";
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-20 overflow-hidden rounded-full bg-[#eceef1]">
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, pct)}%`, background: color }} />
      </div>
      <span className="num text-[12.5px] text-ink-2">{pct.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%</span>
    </div>
  );
}

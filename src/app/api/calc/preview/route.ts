import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { can } from "@/lib/rbac";
import { previewTransaction, type TxnInput } from "@/lib/data/txn";

/** POST /api/calc/preview — menghitung TANPA menyimpan; mengembalikan jejak 9 langkah. */
export async function POST(req: Request) {
  const s = await getSession();
  if (!s?.role || !can(s.role, "transaction.read")) return NextResponse.json({ error: "Tidak diizinkan" }, { status: 403 });
  const body = (await req.json()) as TxnInput;
  try {
    return NextResponse.json(await previewTransaction(body));
  } catch (e) {
    return NextResponse.json({ ok: false, errors: [e instanceof Error ? e.message : String(e)], warnings: [] });
  }
}

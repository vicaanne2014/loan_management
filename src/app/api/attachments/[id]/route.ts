import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { can } from "@/lib/rbac";
import { db } from "@/lib/supabase/server";

/** Unduh lampiran: cek sesi + permission, lalu redirect ke signed URL berumur 60 detik. */
export async function GET(_: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (!s || !s.role || !can(s.role, "facility.read")) return new NextResponse("Tidak diizinkan", { status: 403 });
  const { id } = await ctx.params;
  const { data: a } = await db().from("attachment").select("storage_path, file_name").eq("id", id).eq("is_deleted", false).maybeSingle();
  if (!a) return new NextResponse("Lampiran tidak ditemukan", { status: 404 });
  if (!a.storage_path) {
    return new NextResponse(
      `Berkas "${a.file_name}" adalah contoh dari seeder — tidak ada isi berkas. Unggah dokumen asli untuk menggantikannya.`,
      { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } },
    );
  }
  const { data, error } = await db().storage.from("documents").createSignedUrl(a.storage_path, 60, { download: a.file_name });
  if (error || !data) return new NextResponse(`Gagal membuat tautan unduh: ${error?.message}`, { status: 500 });
  return NextResponse.redirect(data.signedUrl);
}

import "server-only";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

function withParam(url: string, key: string, value: string) {
  const [path, qs = ""] = url.split("?");
  const p = new URLSearchParams(qs);
  p.delete("ok");
  p.delete("err");
  p.set(key, value);
  return `${path}?${p.toString()}`;
}

/**
 * Jalankan tindakan server lalu kembali ke `back` dengan pesan ?ok= / ?err=.
 * Pesan galat ditulis dalam bahasa pengguna, menyebut angka & tindakan.
 */
export async function act(back: string, fn: () => Promise<string | void>): Promise<never> {
  let msg: string | void;
  try {
    msg = await fn();
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    redirect(withParam(back, "err", m.replace(/^.*?ERROR:\s*/i, "")));
  }
  revalidatePath("/", "layout");
  redirect(withParam(back, "ok", msg || "Perubahan disimpan."));
}

export type FormState = { error?: string; ok?: string } | undefined;

export function str(fd: FormData, k: string): string {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
}

/** Angka dari input: buang pemisah ribuan (koma/spasi). */
export function num(fd: FormData, k: string): string {
  return str(fd, k).replace(/[,\s]/g, "");
}

export function errMsg(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.replace(/^.*?ERROR:\s*/i, "");
}

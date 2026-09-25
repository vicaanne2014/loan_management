"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createAuthClient, db } from "@/lib/supabase/server";
import { getSession, ROLE_COOKIE } from "@/lib/session";
import { isRole, ROLE_LABEL } from "@/lib/rbac";
import type { FormState } from "@/lib/action";

async function loginLog(action: string, actorId: string | null, actorName: string | null, changes: object) {
  await db().from("audit_log").insert({
    entity_type: "LOGIN",
    entity_id: actorId ?? "-",
    action,
    actor_id: actorId,
    actor_name: actorName,
    changes,
  });
}

export async function signIn(_: FormState, fd: FormData): Promise<FormState> {
  const email = String(fd.get("email") ?? "").trim().toLowerCase();
  const password = String(fd.get("password") ?? "");
  if (!email || !password) return { error: "Isi email dan password akun PamaFix Anda." };

  let supabase;
  try {
    supabase = await createAuthClient();
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Konfigurasi Supabase belum lengkap." };
  }
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    await loginLog("LOGIN_FAILED", null, email, { email, reason: error?.message ?? "unknown" }).catch(() => {});
    return { error: "Email atau password salah. Periksa kembali akun PamaFix Anda." };
  }
  const { data: user, error: userErr } = await db().from("app_user").select("id, full_name, is_active").eq("id", data.user.id).maybeSingle();
  if (userErr) {
    // Galat basis data (mis. hak akses service_role hilang) — jangan disamarkan sebagai "belum punya akses".
    console.error("Login: query app_user gagal", userErr);
    await supabase.auth.signOut();
    return { error: `Gagal membaca data pengguna dari basis data: ${userErr.message}. Hubungi admin sistem.` };
  }
  if (!user || !user.is_active) {
    await supabase.auth.signOut();
    return {
      error: "Akun ini belum memiliki akses modul Funding. Minta admin PamaFix menambahkan role Funding, lalu tunggu sinkronisasi.",
    };
  }
  await db().from("app_user").update({ last_login_at: new Date().toISOString() }).eq("id", user.id);
  await loginLog("LOGIN_SUCCESS", user.id, user.full_name, { email, via: "PamaFix SSO (simulasi)" });
  (await cookies()).delete(ROLE_COOKIE);
  redirect("/apps");
}

export async function selectRole(fd: FormData) {
  const s = await getSession();
  if (!s) redirect("/login");
  const role = fd.get("role");
  if (!isRole(role) || !s.roles.includes(role)) redirect("/apps?err=Role tidak valid untuk akun ini.");
  (await cookies()).set(ROLE_COOKIE, role, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 12,
  });
  await loginLog("ROLE_SELECTED", s.user.id, s.user.full_name, { role, label: ROLE_LABEL[role] });
  redirect("/dashboard");
}

export async function signOut() {
  const s = await getSession();
  const supabase = await createAuthClient();
  await supabase.auth.signOut();
  (await cookies()).delete(ROLE_COOKIE);
  if (s) await loginLog("LOGOUT", s.user.id, s.user.full_name, {});
  redirect("/login");
}

export async function switchRole() {
  (await cookies()).delete(ROLE_COOKIE);
  redirect("/apps?select=1");
}

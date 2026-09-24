import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createAuthClient, db } from "@/lib/supabase/server";
import { can, isRole, permissionsOf, ROLE_LABEL, type Permission, type Role } from "@/lib/rbac";

export const ROLE_COOKIE = "lms_role";

export type AppUser = {
  id: string;
  pamafix_user_id: string;
  nik: string;
  full_name: string;
  email: string;
  position: string | null;
  group_name: string | null;
  is_active: boolean;
};

export type Session = {
  user: AppUser;
  roles: Role[];
  role: Role | null; // role aktif (dipilih di modal "Select Role")
  roleLabel: string;
  permissions: Permission[];
};

/** Sesi aktif — di-cache per request. `null` bila belum login atau user tidak tersinkron. */
export const getSession = cache(async (): Promise<Session | null> => {
  const auth = await createAuthClient();
  const { data } = await auth.auth.getUser();
  if (!data.user) return null;

  const { data: user } = await db().from("app_user").select("*").eq("id", data.user.id).maybeSingle();
  if (!user || !user.is_active) return null;
  const { data: roleRows } = await db().from("app_user_role").select("role").eq("user_id", user.id);
  const roles = (roleRows ?? []).map((r) => r.role).filter(isRole);

  const jar = await cookies();
  const picked = jar.get(ROLE_COOKIE)?.value;
  const role = isRole(picked) && roles.includes(picked) ? picked : null;
  return {
    user: user as AppUser,
    roles,
    role,
    roleLabel: role ? ROLE_LABEL[role] : "",
    permissions: role ? permissionsOf(role) : [],
  };
});

/** Wajib login + sudah memilih role. */
export async function requireSession(): Promise<Session & { role: Role }> {
  const s = await getSession();
  if (!s) redirect("/login");
  if (!s.role) redirect("/apps");
  return s as Session & { role: Role };
}

/** Wajib permission tertentu — dipakai di halaman & server action (AM-16). */
export async function requirePermission(perm: Permission): Promise<Session & { role: Role }> {
  const s = await requireSession();
  if (!can(s.role, perm)) {
    throw new Error(`Role ${s.roleLabel} tidak memiliki izin "${perm}" untuk tindakan ini.`);
  }
  return s;
}

export function hasPerm(s: Session, perm: Permission) {
  return can(s.role, perm);
}

/** Guard halaman: tanpa izin → kembali ke dashboard dengan pesan (bukan galat). */
export async function pageGuard(perm: Permission, roles?: Role[]): Promise<Session & { role: Role }> {
  const s = await requireSession();
  if (!can(s.role, perm) || (roles && !roles.includes(s.role))) {
    redirect(`/dashboard?denied=${encodeURIComponent(perm)}`);
  }
  return s;
}

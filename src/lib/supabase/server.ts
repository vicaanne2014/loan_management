import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

function env(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new Error(
      `Variabel lingkungan ${name} belum diisi. Salin .env.example menjadi .env.local lalu isi kunci Supabase.`,
    );
  }
  return v;
}

/**
 * Klien untuk AUTENTIKASI saja (anon key + cookie sesi).
 * Data bisnis TIDAK dibaca lewat klien ini — RLS menolak seluruh akses anon/authenticated.
 */
export async function createAuthClient() {
  const cookieStore = await cookies();
  return createServerClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("NEXT_PUBLIC_SUPABASE_ANON_KEY"), {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        try {
          toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // dipanggil dari Server Component — penyegaran sesi ditangani proxy.ts
        }
      },
    },
  });
}

let admin: SupabaseClient | null = null;

/**
 * Klien service role — hanya di server, SETELAH permission diperiksa (AM-16).
 */
export function db(): SupabaseClient {
  if (!admin) {
    admin = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return admin;
}

/** Lempar galat berbahasa Indonesia bila query Supabase gagal. */
export function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`Gagal memuat ${what}: ${res.error.message}`);
  return res.data as T;
}

export const MIGRATION_FILE = "supabase/migrations/20261215000001_checklist_fixes.sql";

type Result = { data: unknown; error: { message: string; code?: string } | null };

const MISSING = /could not find the .*(table|column|relationship)|(relation|column) .* does not exist|schema cache/i;

export function isMissing(error: { message: string; code?: string }) {
  return ["PGRST204", "PGRST205", "PGRST200", "42P01", "42703"].includes(error.code ?? "") || MISSING.test(error.message);
}

export async function optional<T>(query: PromiseLike<Result>): Promise<{ ready: boolean; rows: T[] }> {
  const res = await query;
  if (res.error) {
    if (isMissing(res.error)) return { ready: false, rows: [] };
    throw new Error(res.error.message);
  }
  return { ready: true, rows: (res.data ?? []) as T[] };
}

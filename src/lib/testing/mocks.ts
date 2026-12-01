import type { FakeDb } from "./fake-supabase";

export const holder: { db: FakeDb | null } = { db: null };

export const supabaseMock = {
  db: () => holder.db,
  must: <T>(res: { data: T; error: { message: string } | null }) => {
    if (res.error) throw new Error(res.error.message);
    return res.data;
  },
};

const session = { user: { id: "u1", full_name: "Penguji" }, role: "TREASURY_ADMIN", roleLabel: "Treasury Admin" };

export const sessionMock = { requirePermission: async () => session };

export const navigationMock = {
  redirect: (url: string): never => {
    throw new Error(`REDIRECT ${url}`);
  },
};

export const configRows = [
  ["WHT_RATE_INTEREST", "0.15"],
  ["RATE_TENOR_THRESHOLD_DAYS", "31"],
  ["RATE_LOOKBACK_BUSINESS_DAYS", "2"],
  ["MAX_ATTACHMENT_SIZE_MB", "10"],
].map(([config_key, config_value]) => ({ config_key, config_value, effective_from: "2000-01-01" }));

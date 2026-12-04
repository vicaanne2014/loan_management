type Row = Record<string, unknown>;
type Result = { data: unknown; error: { message: string } | null; count?: number };

export type FakeDb = ReturnType<typeof createFakeDb>;

export function createFakeDb(seed: Record<string, Row[]> = {}) {
  const tables: Record<string, Row[]> = structuredClone(seed);
  const files = new Set<string>();
  const unique: Record<string, string[]> = {
    facility_amendment: ["facility_id", "amendment_no"], bank_loan: ["agreement_number"], bank_cash_facility: ["agreement_number"],
    bank_cash_event: ["facility_id", "seq"], bank_cash_fee_month: ["facility_id", "month_end"], bank_cash_amendment: ["facility_id", "amendment_no"],
    subsidiary_loan_summary: ["lender_key", "borrower_key", "currency_code"], bank_noncash_agreement: ["agreement_number"],
  };
  const liveOnly = new Set(["bank_cash_facility", "bank_noncash_agreement"]);
  const faults: { table: string; op: string; message: string }[] = [];
  const notNull: Record<string, Record<string, unknown>> = { facility_approval: { policy_ack: false } };
  let serial = 0;

  const rowsOf = (table: string) => (tables[table] ??= []);

  function from(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    const orders: { col: string; asc: boolean }[] = [];
    let op = "select";
    let payload: Row[] = [];
    let patch: Row = {};
    let max: number | undefined;
    let offset = 0;
    let ranged = false;
    let shape: "many" | "single" | "maybe" = "many";
    let counting = false;

    function run(): Result {
      const fault = faults.find((f) => f.table === table && f.op === op);
      if (fault) {
        faults.splice(faults.indexOf(fault), 1);
        return { data: null, error: { message: fault.message } };
      }
      let out: Row[];
      if (op === "insert") {
        const keys = unique[table];
        for (const p of payload) {
          if (keys && rowsOf(table).some((r) => !(liveOnly.has(table) && r.is_deleted) && keys.every((k) => r[k] === p[k]))) {
            return { data: null, error: { message: `duplicate key ux_${table}` } };
          }
        }
        const columns = [...new Set(payload.flatMap((p) => Object.keys(p)))];
        const sent = payload.map((p) => Object.fromEntries(columns.map((c) => [c, p[c] ?? null])));
        for (const [column] of Object.entries(notNull[table] ?? {})) {
          if (sent.some((p) => column in p && p[column] === null)) {
            return { data: null, error: { message: `null value in column "${column}" of relation "${table}" violates not-null constraint` } };
          }
        }
        out = sent.map((p) => ({ id: `${table}-${++serial}`, is_deleted: false, ...notNull[table], ...p }));
        rowsOf(table).push(...out);
      } else {
        out = rowsOf(table).filter((r) => filters.every((f) => f(r)));
        if (op === "update") {
          const keys = liveOnly.has(table) ? unique[table] : undefined;
          const clash = keys && out.some((r) => rowsOf(table).some((o) => o !== r && !o.is_deleted && keys.every((k) => o[k] === ({ ...r, ...patch })[k])));
          if (clash && !patch.is_deleted) return { data: null, error: { message: `duplicate key ux_${table}` } };
          out.forEach((r) => Object.assign(r, patch));
        }
        if (op === "delete") tables[table] = rowsOf(table).filter((r) => !out.includes(r));
      }
      for (const o of [...orders].reverse()) {
        out = [...out].sort((a, b) => (String(a[o.col]) < String(b[o.col]) ? -1 : String(a[o.col]) > String(b[o.col]) ? 1 : 0) * (o.asc ? 1 : -1));
      }
      out = out.slice(offset, max === undefined ? undefined : offset + max);
      if (!ranged && max === undefined && !counting && shape === "many") out = out.slice(0, 1000);
      if (counting) return { data: null, error: null, count: out.length };
      if (shape === "many") return { data: structuredClone(out), error: null };
      if (!out.length && shape === "single") return { data: null, error: { message: "no rows" } };
      return { data: out.length ? structuredClone(out[0]) : null, error: null };
    }

    const add = (f: (r: Row) => boolean) => {
      filters.push(f);
      return q;
    };
    const q = {
      select: (_cols?: string, opts?: { head?: boolean }) => {
        if (opts?.head) counting = true;
        return q;
      },
      insert: (p: Row | Row[]) => {
        op = "insert";
        payload = Array.isArray(p) ? p : [p];
        return q;
      },
      update: (p: Row) => {
        op = "update";
        patch = p;
        return q;
      },
      delete: () => {
        op = "delete";
        return q;
      },
      eq: (c: string, v: unknown) => add((r) => r[c] === v),
      or: (expression: string) => {
        const parts = expression.split(",").map((part) => /^(\w+)\.ilike\.%(.*)%$/.exec(part)).filter((m) => m !== null);
        return add((r) => parts.some((m) => String(r[m[1]] ?? "").toLowerCase().includes(m[2].toLowerCase())));
      },
      neq: (c: string, v: unknown) => add((r) => r[c] !== v),
      in: (c: string, v: unknown[]) => add((r) => v.includes(r[c])),
      is: (c: string, v: unknown) => add((r) => (r[c] ?? null) === v),
      lte: (c: string, v: string) => add((r) => String(r[c]) <= v),
      gte: (c: string, v: string) => add((r) => String(r[c]) >= v),
      lt: (c: string, v: string) => add((r) => String(r[c]) < v),
      gt: (c: string, v: number) => add((r) => Number(r[c]) > v),
      not: (c: string) => add((r) => (r[c] ?? null) !== null),
      order: (col: string, o?: { ascending?: boolean }) => {
        orders.push({ col, asc: o?.ascending ?? true });
        return q;
      },
      range: (from: number, to: number) => {
        offset = from;
        max = to - from + 1;
        ranged = true;
        return q;
      },
      limit: (n: number) => {
        max = n;
        return q;
      },
      single: () => {
        shape = "single";
        return q;
      },
      maybeSingle: () => {
        shape = "maybe";
        return q;
      },
      then: <A, B>(ok?: (r: Result) => A, bad?: (e: unknown) => B) => Promise.resolve().then(run).then(ok, bad),
    };
    return q;
  }

  return {
    tables,
    files,
    from,
    storage: {
      from: () => ({
        upload: async (path: string) => {
          files.add(path);
          return { error: null };
        },
        remove: async (paths: string[]) => {
          paths.forEach((p) => files.delete(p));
          return { error: null };
        },
      }),
    },
    failNext(table: string, op: "select" | "insert" | "update" | "delete", message: string) {
      faults.push({ table, op, message });
    },
  };
}

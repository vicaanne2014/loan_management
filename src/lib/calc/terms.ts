export type AmendmentTerms = {
  amendment_no: number;
  effective_from: string;
  old_plafond_amount?: string | null;
  new_plafond_amount?: string | null;
  old_margin_rate?: string | null;
  new_margin_rate?: string | null;
  old_benchmark_type?: string | null;
  new_benchmark_type?: string | null;
};

export type Terms = { plafond: string; margin: string; benchmark: string };

type Change = { from: string; no: number; before: string; after: string };

function valueOn(date: string, latest: string, changes: Change[]): string {
  if (!changes.length) return latest;
  const ordered = [...changes].sort((a, b) => a.from.localeCompare(b.from) || a.no - b.no);
  const applied = ordered.filter((c) => c.from <= date).at(-1);
  return applied ? applied.after : ordered[0].before;
}

export function termsInEffect(latest: Terms, amendments: AmendmentTerms[], date: string): Terms {
  const changes = (before: keyof AmendmentTerms, after: keyof AmendmentTerms): Change[] =>
    amendments.flatMap((a) => {
      const from = a[before];
      const to = a[after];
      return from != null && to != null ? [{ from: a.effective_from, no: a.amendment_no, before: String(from), after: String(to) }] : [];
    });
  return {
    plafond: valueOn(date, latest.plafond, changes("old_plafond_amount", "new_plafond_amount")),
    margin: valueOn(date, latest.margin, changes("old_margin_rate", "new_margin_rate")),
    benchmark: valueOn(date, latest.benchmark, changes("old_benchmark_type", "new_benchmark_type")),
  };
}

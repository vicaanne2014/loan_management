import { redirect } from "next/navigation";

export default async function SummarizePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const kept = Object.entries(sp).filter(([k, v]) => v && k !== "sort" && !(k === "status" && v === "all")) as [string, string][];
  const query = new URLSearchParams(kept).toString();
  redirect(`/intercompany/facilities${query ? `?${query}` : ""}`);
}

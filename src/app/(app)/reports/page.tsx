import { redirect } from "next/navigation";
import { REPORTS } from "@/lib/reports";

export default function Reports() {
  redirect(`/reports/${REPORTS[0].id}`);
}

import type { Metadata } from "next";
import { pageGuard } from "@/lib/session";
import { PageHeader } from "@/components/ui";
import { PartyUpload } from "./upload-client";

export const metadata: Metadata = { title: "Lengkapi Massal Related Party" };

export default async function UploadPage() {
  await pageGuard("master.write");
  return (
    <>
      <PageHeader crumbs={[{ label: "Related Party", href: "/master/related-parties" }, { label: "Lengkapi Massal" }]} back="/master/related-parties" title="Lengkapi Massal" />
      <PartyUpload />
    </>
  );
}

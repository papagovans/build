import type { Metadata } from "next";
import { LayoutPreview } from "@/components/Configurator";
import { loadCatalog } from "@/lib/cms";

/* A sample of the proposed layout for the owner to review (2026-12-21). Not
 * linked from anywhere and kept out of search. */
export const metadata: Metadata = { title: "Layout preview | Camper Van Designer", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function Page() {
  return <LayoutPreview catalog={await loadCatalog()} />;
}

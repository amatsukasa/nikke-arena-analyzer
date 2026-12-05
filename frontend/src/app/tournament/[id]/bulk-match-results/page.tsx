import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { BULK_MATCH_ENABLED } from "@/lib/bulkMatchTypes";
import BulkMatchLab from "./BulkMatchLab";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  if (!BULK_MATCH_ENABLED) notFound();
  const { id } = await params;
  const tournamentId = Number(id);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(tournamentId) || tournamentId > 2_147_483_647) notFound();
  return <BulkMatchLab tournamentId={tournamentId} />;
}

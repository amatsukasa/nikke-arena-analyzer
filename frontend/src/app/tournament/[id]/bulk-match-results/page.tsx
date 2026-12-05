import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { BULK_MATCH_ENABLED } from "@/lib/bulkMatchTypes";
import { MATCH_STAGES } from "@/lib/bulkMatchBracket";
import BulkMatchLab from "./BulkMatchLab";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function Page({ params,searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ group?:string|string[]; stage?:string|string[] }>;
}) {
  if (!BULK_MATCH_ENABLED) notFound();
  const { id } = await params;
  const tournamentId = Number(id);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(tournamentId) || tournamentId > 2_147_483_647) notFound();
  const {group,stage}=await searchParams;
  const initialGroup=typeof group==="string" && /^[1-8]$/.test(group) ? Number(group) : null;
  const initialStage=MATCH_STAGES.find(value=>String(value)===stage) ?? null;
  return <BulkMatchLab tournamentId={tournamentId} initialGroup={initialGroup} initialStage={initialStage} />;
}

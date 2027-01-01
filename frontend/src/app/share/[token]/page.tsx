import { cache } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { shareImage, sharePath, shareRate, validTeamToken, type ResolvedTeam } from "@/lib/teamShare";
import SharedTeamPage from "@/components/SharedTeamPage";

type Props = { params: Promise<{ token: string }> };
export const dynamic = "force-dynamic";

const getTeam = cache(async (token: string): Promise<ResolvedTeam> => {
  if (!validTeamToken(token)) notFound();
  const api = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const response = await fetch(api + "/api/team-share/" + token, { cache: "no-store" });
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error("Team share unavailable");
  return response.json();
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const data = await getTeam(token);
  const host = (await headers()).get("host") ?? "";
  const origin = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http://" + host
    : new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://nikkeari.cc").origin;
  const url = origin + sharePath(token);
  const title = ["にけあり！", data.server, data.season, shareRate(data.winRate), data.wins + "W / " + (data.total - data.wins) + "L"].filter(Boolean).join(" · ");
  const description = data.characters.map(c => c.id === 9999 ? "—" : c.name).join(" / ");
  const image = { url: origin + shareImage(token), alt: description, width: 1200, height: 630 };
  return { title, description, robots: { index: false }, alternates: { canonical: url },
    openGraph: { type: "website", url, title, description, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] } };
}

export default async function Page({ params }: Props) {
  return <SharedTeamPage data={await getTeam((await params).token)}/>;
}

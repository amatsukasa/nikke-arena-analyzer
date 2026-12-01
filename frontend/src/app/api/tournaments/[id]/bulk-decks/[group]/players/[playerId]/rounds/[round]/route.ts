import { NextRequest } from "next/server";
import { proxyBackend } from "@/lib/backendProxy";

type Params = { id: string; group: string; playerId: string; round: string };

export async function POST(request: NextRequest, { params }: { params: Promise<Params> }) {
  const { id, group, playerId, round } = await params;
  if (!/^[1-9]\d{0,9}$/.test(id) || !/^[1-9]\d{0,9}$/.test(playerId)
    || !/^[1-8]$/.test(group) || !/^[1-5]$/.test(round)) {
    return Response.json({ detail: "大会・指揮官・ROUNDの指定を確認してください。" }, { status: 422 });
  }
  const preCropped = request.nextUrl.searchParams.get("pre_cropped");
  if (preCropped !== null && preCropped !== "true" && preCropped !== "false") {
    return Response.json({ detail: "画像の切り出し指定を確認してください。" }, { status: 422 });
  }
  if (!request.cookies.get("auth_token")?.value && !request.headers.get("authorization")?.startsWith("Bearer ")) {
    return Response.json({ detail: "ログインしてください。" }, { status: 401 });
  }
  const path = `/api/tournaments/${id}/bulk-decks/${group}/players/${playerId}/rounds/${round}`;
  const query = new URLSearchParams({ pre_cropped: preCropped ?? "false" });
  for (const key of ["positions", "template_character_id", "phase", "revision"]) {
    const value = request.nextUrl.searchParams.get(key);
    if (value !== null) query.set(key, value);
  }
  return proxyBackend(request, path + "?" + query, 20 * 1024 * 1024, request.signal);
}

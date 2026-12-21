import { NextRequest } from "next/server";
import { proxyBackend } from "@/lib/backendProxy";
import { parsePositiveInteger, parseChampionSlot } from "@/lib/championProxyPolicy";

type Context = { params: Promise<{ id: string; group: string; action?: string[] }> };

async function forward(request: NextRequest, context: Context) {
  const { id, group, action = [] } = await context.params;
  const tournament = parsePositiveInteger(id);
  const tab = parseChampionSlot(group);
  if (tournament == null || tab == null) return new Response(null, { status: 422 });
  const analyze = action.length === 1 && action[0] === "analyze";
  if (action.length && !analyze) return new Response(null, { status: 404 });
  if (analyze ? request.method !== "POST" : request.method !== "GET" && request.method !== "PUT") {
    return new Response(null, { status: 405 });
  }
  const iconsOnly = request.method !== "PUT" && request.nextUrl.searchParams.get("icons_only") === "1";
  const result = await proxyBackend(request, "/api/tournaments/" + tournament + "/bulk-players/" + tab + (analyze ? "/analyze" : "") + (iconsOnly ? "?icons_only=1" : ""),
    (analyze ? 10 : 3) * 1024 * 1024);
  result.headers.set("Cache-Control", "private, no-store");
  return result;
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;

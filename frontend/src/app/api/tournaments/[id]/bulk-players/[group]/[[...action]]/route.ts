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
  const language = request.nextUrl.searchParams.get("language") ?? "jpn+eng";
  const suffix = analyze ? "/analyze?language=" + encodeURIComponent(language) : "";
  const result = await proxyBackend(request, "/api/tournaments/" + tournament + "/bulk-players/" + tab + suffix,
    analyze ? 10 * 1024 * 1024 : 3 * 1024 * 1024);
  result.headers.set("Cache-Control", "private, no-store");
  return result;
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;

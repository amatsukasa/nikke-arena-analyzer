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
  const nameOnly = action.length === 1 && action[0] === "ocr-name";
  const runsOcr = analyze || nameOnly;
  if (action.length && !runsOcr) return new Response(null, { status: 404 });
  if (runsOcr ? request.method !== "POST" : request.method !== "GET" && request.method !== "PUT") {
    return new Response(null, { status: 405 });
  }
  const language = request.nextUrl.searchParams.get("language") ?? "jpn+eng";
  const suffix = runsOcr ? "/" + action[0] + "?language=" + encodeURIComponent(language) : "";
  const result = await proxyBackend(request, "/api/tournaments/" + tournament + "/bulk-players/" + tab + suffix,
    (analyze ? 10 : nameOnly ? 1 : 3) * 1024 * 1024);
  result.headers.set("Cache-Control", "private, no-store");
  return result;
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;

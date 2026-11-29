import { NextRequest } from "next/server";
import { proxyBackend } from "@/lib/backendProxy";

type Context = { params: Promise<{ id: string; group: string }> };

async function handle(request: NextRequest, { params }: Context) {
  const { id, group } = await params;
  if (!/^[1-9]\d{0,9}$/.test(id) || !/^[1-8]$/.test(group)) {
    return Response.json({ detail: "大会とタブを確認してください。" }, { status: 422 });
  }
  return proxyBackend(request, `/api/tournaments/${id}/bulk-decks/${group}`, 128 * 1024, request.signal);
}

export const GET = handle;
export const PUT = handle;

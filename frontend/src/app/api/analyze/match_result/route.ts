import { NextRequest } from "next/server";
import { proxyBackend } from "@/lib/backendProxy";

export async function POST(request: NextRequest) {
  if (!request.cookies.get("auth_token")?.value && !request.headers.get("authorization")?.startsWith("Bearer ")) {
    return Response.json({ detail: "ログインしてください。" }, { status: 401 });
  }
  return proxyBackend(request, "/api/analyze/match_result", 20 * 1024 * 1024 + 256 * 1024, request.signal);
}

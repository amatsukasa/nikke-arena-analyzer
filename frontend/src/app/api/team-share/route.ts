import { validTeamToken } from "@/lib/teamShare";

const endpoint = (process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000") + "/api/team-share";
export const dynamic = "force-dynamic";

// No cookies, user credentials, notes or arbitrary query strings are forwarded.
export async function POST(request: Request) {
  const size = Number(request.headers.get("content-length"));
  if (size > 4096) return new Response(null, { status: 413 });
  const body = await request.text();
  if (body.length > 4096) return new Response(null, { status: 413 });
  const result = await fetch(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" }, body, cache: "no-store",
  });
  return new Response(result.ok ? result.body : null, {
    status: result.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!validTeamToken(token)) return new Response(null, { status: 404 });
  const result = await fetch(endpoint + "/" + token + "/card.png", { cache: "no-store" });
  if (!result.ok) return new Response(null, { status: result.status });
  return new Response(result.body, { headers: {
    "Content-Type": "image/png", "Cache-Control": "public, max-age=300",
    "Content-Disposition": 'inline; filename="nikkeari-team.png"',
  } });
}

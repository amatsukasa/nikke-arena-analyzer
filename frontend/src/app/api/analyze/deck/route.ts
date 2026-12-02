import { NextRequest, NextResponse } from 'next/server';

const BACKEND_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export async function POST(request: NextRequest) {
  try {
    const token = request.cookies.get('auth_token')?.value;
    const authorization = token ? `Bearer ${token}` : request.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return NextResponse.json({ detail: "ログインしてください。" }, { status: 401 });
    }

    // request.formData() はNext.jsの内部でボディをパースするため、
    // 大きなファイル（>1MB）を含む場合にサイズ制限エラーが発生する。
    // ボディを一切パースせず、生のストリームをそのままバックエンドに転送することで回避する。
    // duplex:'half' はNode.js fetchでストリーミングbodyを使う際に必要だが
    // TypeScriptのRequestInit型に含まれないため、as anyで型チェックを回避する。
    const fetchOptions: RequestInit & { duplex?: string } = {
      method: 'POST',
      headers: {
        'content-type': request.headers.get('content-type') || '',
        Authorization: authorization,
      },
      body: request.body as unknown as BodyInit,
      duplex: 'half',
      signal: request.signal,
      cache: "no-store",
    };

    const res = await fetch(`${BACKEND_URL}/api/analyze/deck`, fetchOptions as RequestInit);
    const data = await res.json();
    return NextResponse.json(data, { status: res.status, headers: { "Cache-Control": "no-store" } });
  } catch {
    if (request.signal.aborted) return new NextResponse(null, { status: 499 });
    return NextResponse.json({ detail: "バックエンドへ接続できませんでした。" }, { status: 502 });
  }
}

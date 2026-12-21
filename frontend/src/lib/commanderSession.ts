// The proxy authenticates with the Cookie. Bind a reviewed operation to the
// exact access token that was active when the editor opened.
export function commanderHeaders(token: string, initial?: HeadersInit) {
  const headers = new Headers(initial);
  headers.set("X-Commander-Session", "required");
  headers.set("Authorization", "Bearer " + token);
  return headers;
}

export function commanderSessionMismatch(headers: Headers, cookieToken?: string) {
  return headers.has("X-Commander-Session") &&
    (!cookieToken || headers.get("authorization") !== "Bearer " + cookieToken);
}

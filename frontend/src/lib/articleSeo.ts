import type { ArticleNode, ArticlePreview, ArticleSummary } from "./articles";

export const origin = (process.env.NEXT_PUBLIC_SITE_URL || "https://nikkeari.cc").replace(/\/+$/, "");

export function descriptionOf(body: ArticleNode) {
  function plain(node: ArticleNode): string {
    if (node.type === "text") return node.text ?? "";
    if (node.type === "hardBreak") return " ";
    return (node.content ?? []).map(plain).join("");
  }
  const text = (body.content ?? []).filter(n => n.type === "paragraph" || n.type === "bulletList")
    .map(plain).join(" ").replace(/\s+/g, " ").trim();
  return Array.from(text).slice(0, 140).join("");
}

export function articleCover(body?: ArticleNode) {
  const id = body?.content?.find(n=>n.type === "articleImage")?.attrs?.imageId;
  return origin + (typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id)
    ? "/api/articles/images/" + id : "/article-cover");
}

export function relatedTo(current: ArticleSummary, index: ArticlePreview[]) {
  const score = (row: ArticlePreview) => current.championship_id && row.championship_id === current.championship_id
    ? 2 : Number(current.kind === row.kind);
  return index.filter(item=>item.id!==current.id).sort((a,b)=>score(b)-score(a)).slice(0,3);
}

export function safeJsonLd(data: unknown) {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

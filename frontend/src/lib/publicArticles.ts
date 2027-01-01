import "server-only";
import { connection } from "next/server";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import type { ArticlePreview, PublishedArticle } from "./articles";

const backend = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export const readPublishedArticle = cache(async (id: string): Promise<PublishedArticle | null> => {
  const response = await fetch(`${backend}/api/articles/${id}`, { cache: "no-store" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Published article lookup failed");
  return response.json();
});

export const indexTag = "published-articles-v1";

// All locales, the dashboard, related links and the sitemap share one public-only cache.
// Keep authenticated requests and full article bodies outside this cache.
export const publishedIndex = unstable_cache(async (): Promise<ArticlePreview[]> => {
  const response = await fetch(`${backend}/api/articles/index`, {
    cache: "no-store", signal: AbortSignal.timeout(3500),
  });
  if (!response.ok) throw new Error("Article index HTTP " + response.status);
  return response.json();
}, [indexTag, backend], { tags: [indexTag], revalidate: 600 });

export async function optionalIndex() {
  await connection();
  try { return await publishedIndex(); }
  catch (error) {
    console.error("Article recommendations unavailable", error);
    return null;
  }
}

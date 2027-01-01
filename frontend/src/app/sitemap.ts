import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { publishedIndex } from "@/lib/publicArticles";
import { origin } from "@/lib/articleSeo";
import { articleHref } from "@/lib/articles";
import { locales, localizePath } from "@/i18n/config";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const index = await publishedIndex();
  const paths = ["/", "/about", "/guide", "/guides", "/privacy", "/contact", "/updates", "/links"];
  const pages = paths.map(path=>({
    url: origin + path,
    alternates: {languages: Object.fromEntries(locales.map(lang=>[lang,origin+localizePath(path,lang)]))},
  }));
  return [...pages, ...index.map(row=>({
    url: origin + articleHref(row.id), lastModified: new Date(row.updated_at || row.published_at),
  }))];
}

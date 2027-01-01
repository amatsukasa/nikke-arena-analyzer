import type { MetadataRoute } from "next";
import { origin } from "@/lib/articleSeo";

export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  return {rules: {userAgent:"*", allow:"/"}, sitemap: origin + "/sitemap.xml"};
}

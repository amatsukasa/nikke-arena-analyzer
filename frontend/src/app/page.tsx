import Dashboard from "./Dashboard";
import { articleContext } from "@/lib/articleMetadata";
import { articleCover } from "@/lib/articleSeo";
import { optionalIndex } from "@/lib/publicArticles";
import { LatestReport } from "@/components/articles/ArticleDiscovery";

export async function generateMetadata() {
  const {labels, absolute} = await articleContext();
  const title = labels["site.title"];
  const description = labels["articles.intro"];
  return {title,description,openGraph:{title,description,url:absolute("/"),images:[articleCover()]}};
}

// Keep the editorial entry point outside the dashboard's loading / search-param boundary.
export default async function HomePage() {
  const articles = await optionalIndex();
  return <>
    <LatestReport article={articles?.[0]} />
    <Dashboard />
  </>;
}

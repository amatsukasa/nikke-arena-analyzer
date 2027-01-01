import { Archive } from "@/components/articles/ArticleDiscovery";
import { optionalIndex } from "@/lib/publicArticles";
import { articleContext } from "@/lib/articleMetadata";
import { articleCover } from "@/lib/articleSeo";

export async function generateMetadata() {
  const {labels, absolute} = await articleContext();
  const title = labels["articles.index"] + " | " + labels["site.title"];
  const description = labels["articles.archiveIntro"];
  return {title, description, openGraph: {title, description, url:absolute("/guides"), images:[articleCover()]}};
}

export default async function GuidesPage() {
  return <Archive articles={await optionalIndex()} />;
}

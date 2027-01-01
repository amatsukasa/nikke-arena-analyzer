import { notFound } from "next/navigation";
import { PublishedArticleView } from "@/components/articles/PublishedArticles";
import type { Metadata } from "next";
import { articleHref, articleIdPattern } from "@/lib/articles";
import { optionalIndex, readPublishedArticle } from "@/lib/publicArticles";
import { articleCover, descriptionOf, relatedTo, safeJsonLd } from "@/lib/articleSeo";
import { articleContext } from "@/lib/articleMetadata";
import { Breadcrumbs, RelatedArticles } from "@/components/articles/ArticleDiscovery";
import { ContentAds } from "@/components/ContentAds";

export async function generateMetadata({params}: {params:Promise<{id:string}>}): Promise<Metadata> {
  const {id} = await params;
  if (!articleIdPattern.test(id)) notFound();
  const article = await readPublishedArticle(id);
  if (!article) notFound();
  const {labels, absolute} = await articleContext();
  const title = article.title;
  const description = descriptionOf(article.body) || title;
  const images = [articleCover(article.body)];
  return {
    title: title + " | " + labels["site.title"], description,
    openGraph: { type: "article", title, description, url: absolute(articleHref(id)), images,
      publishedTime: article.published_at, modifiedTime: article.updated_at, siteName: labels["site.title"] },
    twitter: {card:"summary_large_image", title, description, images},
  };
}

export default async function ArticlePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!articleIdPattern.test(id)) notFound();
  const article = await readPublishedArticle(id);
  if (!article) notFound();
  const [index, {absolute, labels}] = await Promise.all([optionalIndex(), articleContext()]);
  const url = absolute(articleHref(id));
  const schema = {
    "@context":"https://schema.org", "@graph":[
      { "@type":"Article", headline: article.title, inLanguage:"ja", mainEntityOfPage:url,
        datePublished: article.published_at, dateModified: article.updated_at,
        description:descriptionOf(article.body), image: articleCover(article.body),
        publisher: {"@type":"Organization", name:"にけあり！", url:absolute("/")} },
      { "@type":"BreadcrumbList", itemListElement: [
        {"@type":"ListItem",position:1,name:"TOP",item:absolute("/")},
        {"@type":"ListItem",position:2,name:labels["articles.index"],item:absolute("/guides")},
        {"@type":"ListItem",position:3,name:article.title,item:url},
      ]},
    ],
  };
  return (
    <main className="min-h-[calc(100dvh-4rem)] bg-surface-inset px-4 py-8 text-content">
      <script type="application/ld+json" dangerouslySetInnerHTML={{__html:safeJsonLd(schema)}} />
      <div className="mx-auto max-w-3xl space-y-7">
        <Breadcrumbs title={article.title}/>
        <PublishedArticleView article={article} />
        <RelatedArticles articles={relatedTo(article,index??[])}/>
        <ContentAds />
      </div>
    </main>
  );
}

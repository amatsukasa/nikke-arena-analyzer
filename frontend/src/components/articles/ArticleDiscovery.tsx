"use client";

import { useState, useSyncExternalStore } from "react";
import { ArrowRight, BookOpen, ChevronDown, ChevronRight, Newspaper } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { readBrowserStorage, writeBrowserStorage } from "@/lib/browserStorage";
import { articleHref, type ArticleKind, type ArticlePreview } from "@/lib/articles";
import LocalizedLink from "../LocalizedLink";
import { ContentAds } from "../ContentAds";

const foldKey = "nikkeari.latestArticle.hidden";
function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(foldKey, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(foldKey, update);
  };
}

function Label({article}: {article: ArticlePreview}) {
  const {t,locale} = useI18n();
  const season = article.kind === "season";
  return <span className="inline-flex flex-wrap items-center gap-2 text-xs">
    <span className={"rounded-md px-2 py-1 font-bold " + (season ? "bg-sky-500/10 text-info-bright" : "bg-violet-500/10 text-analysis-bright")}>
      {t(season ? "articles.season" : "articles.guide")}
    </span>
    <time className="tabular-nums text-subtle" dateTime={article.published_at}>
      {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Asia/Tokyo" }).format(new Date(article.published_at))}
    </time>
  </span>;
}

export function LatestReport({article}: {article?: ArticlePreview}) {
  const {t} = useI18n();
  const stored = useSyncExternalStore(subscribe, () => readBrowserStorage(foldKey) === "1", () => false);
  const [override, setOverride] = useState<boolean>();
  const folded = override ?? stored;
  function toggle() {
    writeBrowserStorage(foldKey, folded ? "0" : "1");
    setOverride(!folded);
    window.dispatchEvent(new Event(foldKey));
  }
  return <section aria-label={t("articles.latest")} className="mx-auto max-w-[1400px] px-3 pt-3 sm:px-4 sm:pt-4 md:px-8 md:pt-6">
    <div className="relative overflow-hidden rounded-2xl bg-surface-raised/70 shadow-sm ring-1 ring-tint/10">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-r from-cyan-500/10 via-transparent to-violet-500/10"/>
      <div aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-cyan-400 to-violet-500"/>
      <div className="relative px-4 sm:px-6">
        <div className="flex min-h-12 items-center justify-between gap-2">
          <button type="button" aria-expanded={!folded} aria-controls="latest-report"
            onClick={toggle} className="control-focus inline-flex min-h-11 min-w-0 items-center gap-2 rounded-md text-xs font-bold text-heading sm:text-sm">
            <Newspaper size={17} className="shrink-0 text-info-bright"/>{t("articles.latest")}
            <ChevronDown size={15} className={folded ? "" : "rotate-180"}/>
          </button>
          <LocalizedLink prefetch={false} href="/guides" className="control-focus inline-flex min-h-11 shrink-0 items-center gap-1 rounded text-xs font-bold text-info-bright hover:underline sm:text-sm">
            {t("articles.index")}<ChevronRight size={15}/>
          </LocalizedLink>
        </div>
        <div id="latest-report" hidden={folded} className="pb-4 sm:pb-5">
          <p className="mb-3 text-xs leading-relaxed text-subtle sm:text-sm">{t("articles.intro")}</p>
          {article ? <LocalizedLink href={articleHref(article.id)} prefetch={false}
            className="control-focus group flex items-center gap-3 rounded-lg border-t border-tint/10 pt-3 sm:gap-5">
            <div className="min-w-0 flex-1">
              <Label article={article}/>
              <h2 lang="ja" className="mt-1.5 break-words text-base font-extrabold leading-snug text-heading group-hover:text-info-bright sm:text-xl">{article.title}</h2>
              {article.excerpt && <p lang="ja" className="mt-1 line-clamp-2 break-words text-xs leading-relaxed text-subtle md:line-clamp-1 md:text-sm">{article.excerpt}</p>}
            </div>
            <span className="hidden size-10 shrink-0 place-items-center rounded-full bg-surface/70 text-info-bright ring-1 ring-tint/10 group-hover:bg-sky-500/15 sm:grid"><ArrowRight size={20}/></span>
          </LocalizedLink> : <LocalizedLink className="font-bold text-info-bright hover:underline" prefetch={false} href="/guide">{t("articles.howTo")} →</LocalizedLink>}
        </div>
      </div>
    </div>
  </section>;
}

export function ArticleLinks({articles}: {articles: ArticlePreview[]}) {
  return <ul className="grid gap-3">
    {articles.map(article => <li key={article.id}>
      <LocalizedLink href={articleHref(article.id)} prefetch={false} className="control-focus group flex items-center gap-3 rounded-2xl bg-surface-raised/60 p-4 ring-1 ring-tint/10 hover:ring-sky-500/60 sm:p-5">
        <div className="min-w-0 flex-1">
          <Label article={article}/>
          <h2 lang="ja" className="mt-2 break-words font-bold leading-snug text-heading group-hover:text-info-bright sm:text-lg">{article.title}</h2>
          {article.excerpt && <p lang="ja" className="mt-2 line-clamp-2 break-words text-sm leading-relaxed text-subtle">{article.excerpt}</p>}
        </div>
        <ChevronRight size={18} className="shrink-0 text-info-bright"/>
      </LocalizedLink>
    </li>)}
  </ul>;
}

export function Breadcrumbs({title}: {title?: string}) {
  const {t} = useI18n();
  return <nav aria-label={t("articles.path")} className="flex min-w-0 items-center gap-1.5 text-sm text-subtle">
    <LocalizedLink href="/" prefetch={false} className="shrink-0 hover:underline">TOP</LocalizedLink>
    <ChevronRight size={14} className="shrink-0"/>
    {title ? <>
      <LocalizedLink href="/guides" prefetch={false} className="shrink-0 hover:underline">{t("articles.index")}</LocalizedLink>
      <ChevronRight size={14} className="shrink-0"/>
      <span lang="ja" className="truncate" aria-current="page">{title}</span>
    </> : <span aria-current="page">{t("articles.index")}</span>}
  </nav>;
}

export function Archive({articles}: {articles: ArticlePreview[]|null}) {
  const {t} = useI18n();
  const [kind, select] = useState<ArticleKind|"all">("all");
  const rows = articles ?? [];
  const filtered = (type: ArticleKind|"all") => type === "all" ? rows : rows.filter(row=>row.kind===type);
  const shown = filtered(kind);
  return <main className="mx-auto min-h-[calc(100dvh-4rem)] max-w-4xl space-y-6 px-4 py-6 text-content sm:py-10">
    <Breadcrumbs/>
    <header className="space-y-3">
      <h1 className="flex items-center gap-3 text-2xl font-black text-heading sm:text-3xl"><BookOpen className="text-info-bright"/>{t("articles.index")}</h1>
      <p className="text-sm leading-relaxed text-subtle">{t("articles.archiveIntro")}</p>
    </header>
    {!!rows.length && <div className="flex flex-wrap gap-2">
      {(["all","season","guide"] as const).map(type => {
        const count=filtered(type).length;
        return <button key={type} type="button" disabled={!count} aria-pressed={kind===type} onClick={()=>select(type)}
          className="control-focus min-h-11 rounded-xl bg-surface-raised/70 px-3 text-xs font-bold text-subtle ring-1 ring-tint/10 aria-pressed:bg-blue-700 aria-pressed:text-white disabled:opacity-50 sm:text-sm">
          {type==="all"?t("common.all"):t("articles."+type)}　{count}
        </button>;
      })}
    </div>}
    {shown.length ? <><ArticleLinks articles={shown}/><ContentAds /></> :
      <div className="space-y-3 rounded-2xl bg-surface-raised/60 p-5">
        <p>{t(articles ? "articles.noPublicArticles" : "articles.loadError")}</p>
        <LocalizedLink href="/guide" className="font-bold text-info-bright hover:underline">{t("articles.howTo")} →</LocalizedLink>
      </div>}
  </main>;
}

export function RelatedArticles({articles}: {articles: ArticlePreview[]}) {
  const {t}=useI18n();
  return <section className="space-y-4 border-t border-tint/10 pt-6">
    {!!articles.length && <><h2 className="text-lg font-bold text-heading">{t("articles.related")}</h2><ArticleLinks articles={articles}/></>}
    <LocalizedLink href="/guides" prefetch={false} className="inline-flex min-h-11 items-center gap-2 font-bold text-info-bright hover:underline">
      {t("articles.index")}<ArrowRight size={16}/>
    </LocalizedLink>
  </section>;
}

import type { ComponentProps } from "react";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/config";
import { getMessages } from "@/i18n/messages";
import { I18nProvider } from "@/i18n/I18nProvider";
import BulkMatchPage from "../../../../tournament/[id]/bulk-match-results/page";

export const metadata = { robots: { index: false, follow: false } };

export default async function Page({params,searchParams}:{
  params:Promise<{locale:string;id:string}>;
  searchParams:ComponentProps<typeof BulkMatchPage>["searchParams"];
}) {
  const {locale,id}=await params;
  if (!isLocale(locale)) notFound();
  const [messages,content]=await Promise.all([
    getMessages(locale),BulkMatchPage({params:Promise.resolve({id}),searchParams}),
  ]);
  return <I18nProvider locale={locale} messages={messages}>{content}</I18nProvider>;
}

import "server-only";
import { headers } from "next/headers";
import { defaultLocale, isLocale, localizePath } from "@/i18n/config";
import { getMessages } from "@/i18n/messages";
import { origin } from "./articleSeo";

export async function articleContext() {
  const lang = (await headers()).get("x-nikke-locale");
  const locale = isLocale(lang) ? lang : defaultLocale;
  const labels = await getMessages(locale);
  return {labels, absolute: (path: string) => origin + localizePath(path,locale)};
}

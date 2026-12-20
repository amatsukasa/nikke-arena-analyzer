"use client";

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { BulkPlayerReview } from "@/components/BulkPlayerRegistration";
import { useI18n } from "@/i18n/I18nProvider";
import { localizePath } from "@/i18n/config";

export default function BulkPlayerPage() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const rawGroup = search.get("group") ?? "";
  const group = Number(rawGroup);
  const { locale } = useI18n();
  const [champion, setChampion] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const valid = /^[1-9]\d*$/.test(id) && /^[1-8]$/.test(rawGroup);
  const back = localizePath("/tournament/" + id, locale) + (champion ? "" : "?tab=" + group);

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    fetch("/api/tournaments/" + id, { signal: controller.signal, cache: "no-store" })
      .then(async result => {
        if (!result.ok) throw new Error("大会を開けませんでした。");
        const data = await result.json();
        setChampion(data.registration_scope === "champion_8");
      }).catch(caught => { if (!controller.signal.aborted) setError(caught.message); });
    return () => controller.abort();
  }, [id, valid]);

  return <main className="mx-auto max-w-3xl p-6">
    <a href={back} className="text-info-bright underline">大会画面に戻る</a>
    {!valid || error ? <p role="alert">{error || "対象の大会とタブを指定してください。"}</p>
      : champion === null ? <p role="status">大会情報を取得中…</p>
      : <BulkPlayerReview key={id+":"+group+":"+search.get("icons")} tournamentId={Number(id)} group={group} champion={champion} iconsOnly={search.get("icons") === "1"}
          close={() => window.location.assign(back)} />}
  </main>;
}

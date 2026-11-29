"use client";

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { BulkDeckReview, type RegisteredDeckTarget } from "@/components/BulkDeckRegistration";
import { useI18n } from "@/i18n/I18nProvider";
import { localizePath } from "@/i18n/config";

type TargetResponse = {
  format: "full_64" | "champion_8";
  revision: string;
  targets: { position: number; number: number; player: Omit<RegisteredDeckTarget, "number" | "position"> | null }[];
};

export default function BulkDeckPage() {
  const { id } = useParams<{ id: string }>();
  const group = useSearchParams().get("group") ?? "";
  const { locale } = useI18n();
  const scope = id + ":" + group;
  const [loaded, setLoaded] = useState<{ scope: string; data: TargetResponse } | null>(null);
  const context = loaded?.scope === scope ? loaded.data : null;
  const [error, setError] = useState("");
  const valid = /^[1-9]\d*$/.test(id) && /^[1-8]$/.test(group);
  const champion = context?.format === "champion_8";
  const path = localizePath("/tournament/" + id, locale);
  const back = path + (champion || !valid ? "" : "?tab=" + group);
  const players = (context?.targets ?? []).flatMap(({ number, position, player }) => player ? [{ number, position, ...player }] : []);

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    setLoaded(null);
    setError("");
    fetch("/api/tournaments/" + id + "/bulk-decks/" + group, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error(response.status === 409 ? "公開状態を確認してください。" : "大会の登録対象を取得できませんでした。");
        const data = await response.json();
        if (!controller.signal.aborted) setLoaded({ scope, data });
      })
      .catch(caught => { if (!controller.signal.aborted) setError(caught.message); });
    return () => controller.abort();
  }, [id, group, scope, valid]);

  return <main className="mx-auto max-w-7xl space-y-5 p-4 pb-24 md:p-8">
    <a href={back} className="text-sm text-blue-300 underline">大会画面に戻る</a>
    <h1 className="text-2xl font-bold">編成一括登録</h1>
    {context && <p className="text-sm text-slate-300">{champion ? "チャンピオン対抗戦" : "タブ " + group.padStart(2, "0")}</p>}
    {!valid || error ? <p role="alert">{error || "対象の大会とタブを指定してください。"}</p>
      : !context ? <p role="status">大会情報を取得中…</p>
      : players.length !== 8 ? <section className="rounded-lg border border-slate-700 p-4">
        <p>指揮官の登録状況は {players.length}/8 です。先に対象の8人を登録してください。</p>
        <a href={path + "/bulk-players?group=" + group} className="text-blue-300 underline">指揮官一括登録を開く</a>
      </section> : <BulkDeckReview key={scope} tournamentId={Number(id)} group={Number(group)}
        targets={players} champion={champion} revision={context.revision} back={back} />}
  </main>;
}

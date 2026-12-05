"use client";

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { BulkDeckReview, type RegisteredDeckTarget } from "@/components/BulkDeckRegistration";
import { useI18n } from "@/i18n/I18nProvider";
import { localizePath } from "@/i18n/config";
import { bulkDeckPhaseLabel, bulkDeckQuery, type BulkDeckPhase } from "@/lib/bulkDeckScope";
import { bulkDeckError } from "@/hooks/useBulkDeckAnalysis";
import BulkMatchRegistrationLink from "@/components/BulkMatchRegistrationLink";

type TargetResponse = {
  format: "full_64" | "champion_8";
  revision: string;
  phase: BulkDeckPhase;
  required_players: number;
  blocked_reason?: string | null;
  targets: { position: number; number: number; player: Omit<RegisteredDeckTarget, "number" | "position"> | null }[];
};

export default function BulkDeckPage() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const group = search.get("group") ?? "";
  const requestedPhase = search.get("phase") ?? "initial";
  const phase = requestedPhase === "initial" || requestedPhase === "best8" || requestedPhase === "final" ? requestedPhase : null;
  const { locale } = useI18n();
  const scope = id + ":" + group + ":" + requestedPhase;
  const [loaded, setLoaded] = useState<{ scope: string; data: TargetResponse } | null>(null);
  const context = loaded?.scope === scope ? loaded.data : null;
  const [error, setError] = useState("");
  const valid = /^[1-9]\d*$/.test(id) && (phase === "initial" ? /^[1-8]$/.test(group) : phase !== null && group === "1");
  const champion = context?.format === "champion_8";
  const path = localizePath("/tournament/" + id, locale);
  const back = path + (champion || !valid ? "" : "?tab=" + (phase === "initial" ? group : "champion"));
  const players = (context?.targets ?? []).flatMap(({ number, position, player }) => player ? [{ number, position, ...player }] : []);

  useEffect(() => {
    if (!valid || phase === null) return;
    const controller = new AbortController();
    setLoaded(null);
    setError("");
    const query = bulkDeckQuery(phase);
    fetch("/api/tournaments/" + id + "/bulk-decks/" + group + (query.size ? "?" + query : ""),
      { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(bulkDeckError(data, "大会の登録対象を取得できませんでした。"));
        if (data?.phase !== phase || ![2, 8].includes(data.required_players)) throw new Error("登録段階を確認できませんでした。");
        if (!controller.signal.aborted) setLoaded({ scope, data });
      })
      .catch(caught => { if (!controller.signal.aborted) setError(caught.message); });
    return () => controller.abort();
  }, [id, group, phase, scope, valid]);

  return <main className="mx-auto max-w-7xl space-y-5 p-4 pb-24 md:p-8">
    <a href={back} className="text-sm text-info-bright underline">大会画面に戻る</a>
    {context && <BulkMatchRegistrationLink tournamentId={Number(id)}
      group={!champion && phase==="initial" ? Number(group) : undefined}
      stage={phase==="final" ? 2 : champion || phase==="best8" ? 8 : 64} />}
    <h1 className="text-2xl font-bold">{phase && (phase !== "initial" || context) && bulkDeckPhaseLabel(phase, champion)}編成一括登録</h1>
    {context && <p className="text-sm text-muted">{champion ? "チャンピオン対抗戦" : phase === "initial"
      ? "タブ " + group.padStart(2, "0") : "チャンピオン対抗戦"} · {context.required_players}人・{context.required_players * 5}枚</p>}
    {!valid || error ? <p role="alert">{error || "対象の大会・タブ・登録段階を確認してください。"}</p>
      : !context ? <p role="status">大会情報を取得中…</p>
      : context.blocked_reason ? <section className="rounded-lg border border-line p-4">
        <p role="alert">{context.blocked_reason}</p>
        {!!players.length && <ul className="mt-2 text-sm text-muted">{players.map(player => <li key={player.id}>
          {champion ? "対抗戦枠 " : "シード "}{player.number}{player.private_name && <> · <bdi>{player.private_name}</bdi></>}
          {" · "}{player.has_deck ? "登録済み" : "未登録"}
        </li>)}</ul>}
      </section>
      : players.length !== context.required_players ? <section className="rounded-lg border border-line p-4">
        <p>指揮官の登録状況は {players.length}/8 です。先に対象の8人を登録してください。</p>
        <a href={path + "/bulk-players?group=" + group} className="text-info-bright underline">指揮官一括登録を開く</a>
      </section> : <BulkDeckReview key={scope} tournamentId={Number(id)} group={Number(group)}
        targets={players} champion={champion} phase={context.phase} revision={context.revision} back={back} />}
  </main>;
}

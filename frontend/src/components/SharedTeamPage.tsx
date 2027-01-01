"use client";

import { useState } from "react";
import { ChevronDown, Star } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { useCharacterCatalog } from "@/hooks/useCharacterCatalog";
import { detailsKey } from "@/lib/teamBookmarks";
import type { ResolvedTeam, SharedCharacter } from "@/lib/teamShare";
import { BookmarkProvider, BookmarkStar } from "./TeamBookmarks";
import { ShareCard } from "./TeamShare";
import CompositionDetails from "./CompositionDetails";
import TeamDisplay from "./TeamDisplay";

export default function SharedTeamPage({ data }: { data: ResolvedTeam }) {
  const { t, href } = useI18n();
  const [show, setShow] = useState(false);
  return <BookmarkProvider>
    <main className="mx-auto max-w-5xl space-y-5 px-3 py-6 sm:px-6 sm:py-10">
      <section className="mx-auto max-w-xl space-y-4 rounded-2xl bg-surface p-4 shadow-xl ring-1 ring-tint/10 sm:p-6">
        <h1 className="text-xl font-black text-heading">{t("share.heading")}</h1>
        <ShareCard data={data}/>
        <div className="flex flex-wrap items-center justify-between gap-1 border-t border-tint/10 pt-4">
          <TeamDisplay charIds={[...data.slots]} allCharacters={data.characters}/>
          <BookmarkStar ids={[...data.slots]} characters={data.characters}/>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-muted">{t("share.bookmark")}</span>
          <a className="control-focus inline-flex items-center gap-1 font-bold text-warning" href={href("/?tab=bookmarks")}>
            <Star size={16}/> Bookmarks
          </a>
        </div>
        <button type="button" aria-expanded={show} className="theme-secondary control-focus flex min-h-11 w-full items-center justify-center gap-2 font-bold"
          onClick={() => setShow(!show)}>{t("share.latest")}<ChevronDown size={17} className={show ? "rotate-180" : ""}/></button>
      </section>
      {show && <CurrentDetails data={data}/>}
    </main>
  </BookmarkProvider>;
}

function CurrentDetails({ data }: { data: ResolvedTeam }) {
  const { href } = useI18n();
  const { characters } = useCharacterCatalog<SharedCharacter>();
  const [team, setTeam] = useState(detailsKey(data.slots));
  const [phase, setPhase] = useState(data.phase);
  return <CompositionDetails savedLineup={data.slots} tournamentIds={data.tournaments}
    formal={data.phase !== "legacy"} legacyOnly={data.phase === "legacy"} phase={phase}
    canonicalId={team} onTeamChange={setTeam} onPhaseChange={setPhase}
    allCharacters={characters.length ? characters : data.characters}
    onSelectCharacter={id => location.assign(href("/character/" + id + "?tournaments=" + data.tournaments.join(",") + "&registration_phase=" + phase))}
    registrationScopeByTournamentId={{}}/>;
}
